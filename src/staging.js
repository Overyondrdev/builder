// The staging twin (https://staging-builder.overyondrdev.com, `wrangler deploy --env staging`). Everything here is OFF
// unless the Worker runs with STAGING = "1", which only `env.staging` in wrangler.jsonc sets (scripts/check-staging.mjs
// fails the build if the production config ever gets it). In production every /__staging/ path is a plain 404 and the
// test sign-in below never runs.
//
// What staging adds:
//   - A test sign-in for the fictional people in ./test-people.js: a `yondr_test_session` cookie (this host only), signed
//     with a staging-only key pair and verified by the UNCHANGED ./yondr-session.js, given the staging PUBLIC key
//     (STAGING_TEST_JWK) instead of the real one. Production has no STAGING_TEST_JWK, so it can't accept one, and the
//     test key's kid never matches the real key's.
//   - Test sign-ins are handed out by POST /__staging/test-login to (a) the end-to-end tests, holding a CI key (the
//     GitHub secret STAGING_TEST_SESSION_KEY; only its SHA-256 is stored here), or (b) an owner signed in for real
//     (OWNER_EMAILS), who wants to try the builder as another person ("Try it as someone else").
//   - POST /__staging/reset (CI key): empties the staging database and bucket, then recreates the test people's roles.
//   - POST /__staging/fixture (CI key): loads sample rows and files (fictional; never production data).
//   - A "STAGING · test data" ribbon on every page, and [STAGING] in the tab title.
// Staging-only tables (staging_test_keys) are created here, never in production's database.
import { json } from './http.js';
import { TEST_EMAILS, TEST_PEOPLE } from './test-people.js';
import { sha256Hex, trimSlashes } from './util.js';
import { loginUrl, readCookie, SESSION_AUDIENCE, SESSION_ISSUER, verifySession, yondrUser } from './yondr-session.js';

export const TEST_COOKIE = 'yondr_test_session';
const TEST_SESSION_SECONDS = 2 * 3600;
const KEY_HEADER = 'x-staging-key';
const REPO = 'Overyondrdev/builder';

export const isStaging = (env) => !!env && env.STAGING === '1';

// ------------------------------------------------------------------ test sign-in

/** The fictional test person signed in on staging, or null (always null in production). */
export async function stagingTestUser(request, env) {
  if (!isStaging(env) || !env.STAGING_TEST_JWK) return null;
  const token = readCookie(request, TEST_COOKIE);
  if (!token) return null;
  // The same verification as a real session, against the staging test key instead of the Yondr sign-in's key.
  const user = await verifySession(token, { YONDR_AUTH_PUBLIC_JWK: env.STAGING_TEST_JWK, ALLOWED_EMAIL_DOMAINS: env.ALLOWED_EMAIL_DOMAINS });
  if (!user || !TEST_EMAILS.includes(user.email)) return null;
  const person = Object.values(TEST_PEOPLE).find((p) => p.email === user.email);
  return { email: user.email, name: person ? person.name : null, test: true };
}

const b64u = (b) => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const enc = (o) => b64u(new TextEncoder().encode(JSON.stringify(o)));

/** A session token for a test person, signed with the staging-only private key (Worker secret STAGING_TEST_PRIVATE_JWK). */
export async function mintTestSession(env, email) {
  if (!isStaging(env) || !env.STAGING_TEST_PRIVATE_JWK || !env.STAGING_TEST_JWK) throw new Error('test sign-in is not set up');
  const pub = JSON.parse(env.STAGING_TEST_JWK);
  const priv = JSON.parse(env.STAGING_TEST_PRIVATE_JWK);
  const key = await crypto.subtle.importKey('jwk', { kty: priv.kty, crv: priv.crv, x: priv.x, y: priv.y, d: priv.d },
    { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const person = Object.values(TEST_PEOPLE).find((p) => p.email === email);
  const now = Math.floor(Date.now() / 1000);
  const h = enc({ alg: 'ES256', typ: 'JWT', kid: pub.kid });
  const p = enc({ typ: 'session', iss: SESSION_ISSUER, aud: SESSION_AUDIENCE, email, name: person ? person.name : null, staging_test: true,
    iat: now, nbf: now, exp: now + TEST_SESSION_SECONDS });
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, new TextEncoder().encode(`${h}.${p}`));
  return `${h}.${p}.${b64u(sig)}`;
}

/** Is this request carrying a valid (unrevoked) CI key? */
async function hasCiKey(request, env) {
  const key = request.headers.get(KEY_HEADER) || '';
  if (key.length < 32) return false;
  const hash = await sha256Hex(key);
  const row = await env.DB.prepare('SELECT hash FROM staging_test_keys WHERE hash = ? AND revoked_at IS NULL').bind(hash).first();
  if (!row) return false;
  await env.DB.prepare('UPDATE staging_test_keys SET last_used_at = ? WHERE hash = ?').bind(new Date().toISOString(), hash).run();
  return true;
}

const owners = (env) => String(env.OWNER_EMAILS || '').split(',').map((e) => e.trim().toLowerCase()).filter(Boolean);
/** An owner signed in with their real Yondr account (never a test session). */
async function realOwner(request, env) {
  const user = await yondrUser(request, env).catch(() => null);
  return user && owners(env).includes(user.email) ? user.email : null;
}

function sameOrigin(request, url) {
  const origin = request.headers.get('origin');
  try { return !!origin && new URL(origin).host === url.host; } catch { return false; }
}

// ------------------------------------------------------------------ staging-only tables (never in production)

let tablesReady = false;
export async function stagingTables(env) {
  if (tablesReady) return;
  await env.DB.prepare(`CREATE TABLE IF NOT EXISTS staging_test_keys (hash TEXT PRIMARY KEY, label TEXT NOT NULL, created_by TEXT NOT NULL,
      created_at TEXT NOT NULL, last_used_at TEXT, revoked_at TEXT)`).run();
  tablesReady = true;
}
/** For tests: forget that the staging tables exist (each test uses a fresh database). */
export function resetStagingCache() { tablesReady = false; }

// ------------------------------------------------------------------ reset and sample data

/** Empty every table (not the CI keys) and the bucket, then give the test people their roles. Staging only. */
export async function resetStaging(env) {
  if (!isStaging(env)) throw new Error('not staging');
  await stagingTables(env);
  const { results } = await env.DB.prepare(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' AND name NOT IN ('d1_migrations', 'staging_test_keys', 'schema_meta')",
  ).all();
  // sqlite_sequence (AUTOINCREMENT counters) only exists once such a table has had a row.
  const seq = await env.DB.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'sqlite_sequence'").first();
  // Staging only (checked above): the one place that empties tables and the bucket (scripts/check.mjs allows it here).
  await env.DB.batch([
    ...results.map((t) => env.DB.prepare(`DELETE FROM "${t.name.replace(/"/g, '')}"`)),
    ...(seq ? [env.DB.prepare('DELETE FROM sqlite_sequence')] : []),
  ]);
  let cursor;
  let files = 0;
  do {
    const page = await env.FILES.list({ cursor, limit: 1000 });
    if (page.objects.length) { await env.FILES.delete(page.objects.map((o) => o.key)); files += page.objects.length; }
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  const ts = new Date().toISOString();
  const withRole = Object.values(TEST_PEOPLE).filter((p) => p.role !== 'member');
  await env.DB.batch(withRole.map((p) => env.DB.prepare('INSERT INTO roles (email, role, updated_by, updated_at) VALUES (?, ?, ?, ?)')
    .bind(p.email, p.role, 'staging-reset', ts)));
  return { people: TEST_EMAILS.length, files_removed: files };
}

// Tables the sample data may fill, and where its files may go.
const FIXTURE_TABLES = ['templates', 'decks', 'deck_shares', 'profiles', 'deck_outcomes'];
const KEY_RE = /^(seed|sample)\/[a-z0-9][\w./-]*$/i;

/**
 * Load sample data (multipart: `data` = JSON { <table>: [rows] }, plus one part per R2 key with the file's bytes).
 * Rows are written as given (fictional data), only into FIXTURE_TABLES and only known columns; existing rows with the
 * same key are replaced.
 */
export async function loadFixture(request, env) {
  if (!isStaging(env)) throw new Error('not staging');
  const form = await request.formData();
  const data = JSON.parse(String(form.get('data') || '{}'));
  const stmts = [];
  const counts = {};
  for (const table of FIXTURE_TABLES) {
    const rows = Array.isArray(data[table]) ? data[table] : [];
    if (!rows.length) continue;
    const known = new Set((await env.DB.prepare(`PRAGMA table_info(${table})`).all()).results.map((c) => c.name));
    for (const row of rows) {
      const cols = Object.keys(row).filter((k) => known.has(k));
      stmts.push(env.DB.prepare(`INSERT OR REPLACE INTO ${table} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`)
        .bind(...cols.map((c) => (row[c] !== null && typeof row[c] === 'object' ? JSON.stringify(row[c]) : row[c] ?? null))));
    }
    counts[table] = rows.length;
  }
  let files = 0;
  for (const [key, value] of form.entries()) {
    if (key === 'data' || typeof value === 'string') continue;
    if (!KEY_RE.test(key) || key.includes('..')) throw new Error(`bad file key ${key}`);
    await env.FILES.put(key, await value.arrayBuffer(), { httpMetadata: { contentType: value.type || 'application/octet-stream' } });
    files++;
  }
  for (let i = 0; i < stmts.length; i += 50) await env.DB.batch(stmts.slice(i, i + 50));
  return { ...counts, files };
}

// ------------------------------------------------------------------ pages and endpoints

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const PAGE_CSP = "default-src 'none'; style-src 'self'; img-src 'self'; font-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'";
const NO_STORE = { 'cache-control': 'no-store', 'x-robots-tag': 'noindex, nofollow', 'x-content-type-options': 'nosniff' };

/** Styles for the ribbon and the staging pages (a file, so the strict CSP needs no inline styles). */
export const STAGING_CSS = `.stg-ribbon{position:fixed;z-index:2147483646;left:50%;bottom:10px;transform:translateX(-50%);max-width:calc(100% - 24px);box-sizing:border-box;background:#B3261E;color:#fff;font:700 13px/1.3 Arial,sans-serif;letter-spacing:.04em;padding:7px 14px;border-radius:999px;box-shadow:0 2px 10px rgba(0,0,0,.25);text-align:center}html.y-presenting .stg-ribbon{display:none}
.stg-ribbon a{color:#fff}
.stg-page{margin:0;background:#FCFDF8;color:#3B3F36;font:16px/1.5 Arial,sans-serif}
.stg-page main{max-width:880px;margin:0 auto;padding:24px 16px 96px}
.stg-page h1{font:500 30px/1.2 Georgia,serif;color:#1C300B;margin:8px 0 12px}
.stg-page h2{font:500 21px/1.3 Georgia,serif;color:#1C300B;margin:28px 0 8px}
.stg-page a{color:#1C300B}
.stg-page .card{background:#fff;border:1px solid #E1E6D5;border-radius:12px;padding:14px 16px;margin:10px 0;overflow-wrap:anywhere}
.stg-page .muted{color:#62675A;font-size:14px}
.stg-page button{font:600 15px/1 Arial,sans-serif;background:#1C300B;color:#F4F9D1;border:0;border-radius:999px;padding:11px 18px;cursor:pointer}
.stg-page button.alt{background:#DAFF6B;color:#1C300B}
.stg-page button:focus-visible,.stg-page a:focus-visible,.stg-page input:focus-visible{outline:3px solid #9DAE7E;outline-offset:2px}
.stg-page input{font:inherit;padding:9px 12px;border:1px solid #9DAE7E;border-radius:8px;max-width:100%}
.stg-page code.key{display:block;padding:12px;background:#F4F9D1;border-radius:8px;font-size:15px;user-select:all;overflow-wrap:anywhere}
.stg-page .row{display:flex;flex-wrap:wrap;gap:8px;align-items:center}
.stg-page form{margin:0}
`;

/** The ribbon on every staging page, so nobody mistakes it for the live Deck Builder. */
export const RIBBON = '<div class="stg-ribbon" role="note" aria-label="Staging">STAGING · test data, not the live Deck Builder · <a href="/__staging/">Staging tools</a></div>';

function page(title, body, status = 200) {
  return new Response(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex, nofollow"><title>${esc(title)} · Staging · Deck Builder</title><link rel="stylesheet" href="/__staging/staging.css"></head>
<body class="stg-page">${RIBBON}<main><p class="muted"><a href="/">← Deck Builder (staging)</a> · <a href="/__staging/">Staging tools</a></p>${body}</main></body></html>`,
  { status, headers: { ...NO_STORE, 'content-type': 'text/html; charset=utf-8', 'content-security-policy': PAGE_CSP, 'x-frame-options': 'DENY' } });
}

/** Add the ribbon (and its stylesheet) to an HTML response. Staging only. */
export async function withRibbon(res) {
  if (res.status !== 200 || !(res.headers.get('content-type') || '').includes('text/html') || !res.body) return res;
  const html = await res.text();
  if (html.includes('class="stg-ribbon"')) return new Response(html, res);
  const out = html.replace(/<title>/i, '<title>[STAGING] ')
    .replace(/<\/head>/i, '<link rel="stylesheet" href="/__staging/staging.css" />\n</head>')
    .replace(/<body([^>]*)>/i, (m) => m + RIBBON);
  const headers = new Headers(res.headers);
  headers.delete('etag');
  headers.delete('content-length');
  // no-transform: Cloudflare then doesn't add its Web Analytics beacon to staging pages, so test runs never count as
  // visits in the overyondrdev.com analytics (owner, 2 Jan 2027).
  headers.set('cache-control', 'private, no-cache, no-transform');
  return new Response(out, { status: res.status, headers });
}

const testCookie = (value, maxAge) => `${TEST_COOKIE}=${value}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=${maxAge}`;
const notFoundText = () => new Response('Not found', { status: 404, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' } });

/** Every /__staging/ path. `signedIn` is who is signed in (a test or a real person), or null. A plain 404 in production. */
export async function stagingRoute(request, env, url, signedIn) {
  if (!isStaging(env)) return notFoundText();
  const path = trimSlashes(url.pathname) || '/';
  const method = request.method;
  if (path === '/__staging/staging.css' && (method === 'GET' || method === 'HEAD')) {
    return new Response(method === 'HEAD' ? null : STAGING_CSS, { headers: { 'content-type': 'text/css; charset=utf-8', 'cache-control': 'public, max-age=300', 'x-content-type-options': 'nosniff' } });
  }
  await stagingTables(env);

  // ---- CI endpoints (CI key in the X-Staging-Key header) and the owner's "act as" form.
  if (path === '/__staging/test-login' && method === 'POST') {
    const form = (request.headers.get('content-type') || '').includes('application/x-www-form-urlencoded');
    const b = form ? Object.fromEntries(await request.formData()) : await request.json().catch(() => ({}));
    const as = String(b.as || '').trim().toLowerCase();
    const allowed = (await hasCiKey(request, env)) || (sameOrigin(request, url) && !!(await realOwner(request, env)));
    if (!allowed) return json({ error: 'A CI key (X-Staging-Key) or an owner signed in with their own account is required.' }, 403);
    if (!TEST_EMAILS.includes(as)) return json({ error: 'Not a staging test person.', people: TEST_EMAILS }, 400);
    const cookie = testCookie(await mintTestSession(env, as), TEST_SESSION_SECONDS);
    if (form) return new Response(null, { status: 303, headers: { location: '/', 'set-cookie': cookie, 'cache-control': 'no-store' } });
    return json({ ok: true, email: as, expires_in: TEST_SESSION_SECONDS }, 200, { 'set-cookie': cookie });
  }
  if (path === '/__staging/test-logout' && method === 'POST') {
    if (!sameOrigin(request, url) && !(await hasCiKey(request, env))) return json({ error: 'Request blocked.' }, 403);
    return new Response(null, { status: 303, headers: { location: '/__staging/', 'set-cookie': testCookie('', 0), 'cache-control': 'no-store' } });
  }
  if (path === '/__staging/reset' && method === 'POST') {
    if (!(await hasCiKey(request, env))) return json({ error: 'A CI key (X-Staging-Key) is required.' }, 403);
    return json({ ok: true, ...(await resetStaging(env)) });
  }
  if (path === '/__staging/fixture' && method === 'POST') {
    if (!(await hasCiKey(request, env))) return json({ error: 'A CI key (X-Staging-Key) is required.' }, 403);
    try { return json({ ok: true, ...(await loadFixture(request, env)) }); } catch (e) { return json({ error: e.message }, 400); }
  }

  // ---- Everything else needs a sign-in (real or test), like the rest of the builder.
  if (!signedIn) {
    return method === 'GET'
      ? new Response(null, { status: 302, headers: { location: loginUrl(request), 'cache-control': 'no-store' } })
      : json({ error: 'Please sign in.' }, 401);
  }

  // ---- Owner tools: CI keys and "act as" (a real owner session only, never a test session).
  const owner = await realOwner(request, env);
  if (path === '/__staging/keys' && method === 'POST') {
    if (!owner || !sameOrigin(request, url)) return json({ error: 'Only an owner, signed in with their own account, can do this.' }, 403);
    const b = Object.fromEntries(await request.formData());
    if (b.revoke) {
      await env.DB.prepare('UPDATE staging_test_keys SET revoked_at = ? WHERE hash = ? AND revoked_at IS NULL').bind(new Date().toISOString(), String(b.revoke)).run();
      return new Response(null, { status: 303, headers: { location: '/__staging/' } });
    }
    const raw = crypto.getRandomValues(new Uint8Array(32));
    const key = `stgkey_${b64u(raw)}`;
    const label = String(b.label || 'GitHub Actions').slice(0, 80);
    await env.DB.prepare('INSERT INTO staging_test_keys (hash, label, created_by, created_at) VALUES (?, ?, ?, ?)')
      .bind(await sha256Hex(key), label, owner, new Date().toISOString()).run();
    return page('New CI key', `<h1>Your new CI key</h1>
<p>Copy it now: it is shown <strong>only once</strong> and only its fingerprint is stored. Don't paste it into chat or email.</p>
<code class="key">${esc(key)}</code>
<h2>Add it to GitHub (one time)</h2>
<ol><li>Open <a href="https://github.com/${REPO}/settings/secrets/actions/new" rel="noreferrer" target="_blank">github.com/${REPO} → Settings → Secrets and variables → Actions → New repository secret</a>.</li>
<li>Name: <strong>STAGING_TEST_SESSION_KEY</strong></li><li>Secret: paste the key above, then <strong>Add secret</strong>.</li></ol>
<p>The end-to-end tests run against staging from then on. Revoke a key any time on the <a href="/__staging/">staging tools</a> page.</p>`);
  }
  if (path === '/__staging' && method === 'GET') {
    const keys = owner ? (await env.DB.prepare('SELECT hash, label, created_at, last_used_at FROM staging_test_keys WHERE revoked_at IS NULL ORDER BY created_at DESC').all()).results : [];
    const acting = !!(await stagingTestUser(request, env));
    return page('Staging tools', `<h1>Staging: Deck Builder</h1>
<p>This is the <strong>staging twin</strong> of the Deck Builder: the next version of the code, with fictional people and sample data.
Try changes here before they go live. Nothing you do here touches the live builder.</p>
<p class="muted">You are signed in as <strong>${esc(signedIn)}</strong>${acting ? ' (a staging test person)' : ''}.</p>
${acting ? `<form method="post" action="/__staging/test-logout"><button type="submit" class="alt">Stop acting as ${esc(signedIn)}</button></form>` : ''}
${owner ? `<h2>Try it as someone else</h2><p>Sign in as one of the fictional test people to see the builder as they do (for 2 hours, on staging only).</p>
<div class="row">${Object.values(TEST_PEOPLE).map((p) => `<form method="post" action="/__staging/test-login"><input type="hidden" name="as" value="${esc(p.email)}"><button type="submit">${esc(p.name)} · ${esc(p.role)}</button></form>`).join('')}</div>
<h2>CI keys for the end-to-end tests</h2>
<p>The automatic tests sign in as the test people with a CI key, kept as the GitHub secret <strong>STAGING_TEST_SESSION_KEY</strong>.</p>
${keys.map((k) => `<div class="card row"><span><strong>${esc(k.label)}</strong> · created ${esc(k.created_at.slice(0, 10))} · last used ${esc(k.last_used_at ? k.last_used_at.replace('T', ' ').slice(0, 16) : 'never')}</span><form method="post" action="/__staging/keys"><input type="hidden" name="revoke" value="${esc(k.hash)}"><button type="submit" class="alt">Revoke</button></form></div>`).join('')}
<form method="post" action="/__staging/keys" class="row"><label for="label">Label</label><input id="label" name="label" value="GitHub Actions" maxlength="80"><button type="submit">Create a CI key</button></form>`
    : '<p class="muted">Owners signed in with their own account also see the test sign-in and CI key tools here.</p>'}`);
  }
  return json({ error: 'Not found' }, 404);
}
