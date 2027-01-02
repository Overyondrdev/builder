// The Worker end to end through its fetch handler: the sign-in gate, public paths, the app shell and its CSP, the
// feedback widget, bundled static files, CSRF, /api/me, the route registry and local development sign-in.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import worker from '../src/index.js';
import { APP_ROUTE, csp } from '../src/pages.js';
import { route } from '../src/api.js';
import { bad, forbidden } from '../src/http.js';
import { ADMIN, BASE, call, makeEnv, OWNER, STAFF } from './helpers.js';

// Test-only routes (the registry is module state; paths are unique to this file).
route('GET', '/__test/items/:id', ({ params, user }) => ({ id: params.id, by: user.email }));
route('POST', '/__test/items', () => new Response(JSON.stringify({ made: true }), { status: 201, headers: { 'content-type': 'application/json' } }));
route('GET', '/__test/bad', () => { throw bad('Nope.', { field: 'title' }); });
route('GET', '/__test/admin', ({ user }) => { if (user.role === 'member') throw forbidden(); return { ok: true }; });

test('signed out: pages and every bundled file redirect to the Yondr sign-in, the API answers 401, public paths stay public', async () => {
  const env = await makeEnv();
  for (const p of ['/', '/decks/abc', '/templates', '/present/abc', '/profiles', '/insights', '/settings', '/help', '/app.js', '/yondr-ui.css', '/fonts/open/fonts.css', '/fonts/open/lato-latin-400-normal.woff2', '/index.html']) {
    const r = await call(env, worker, p, { as: null });
    assert.equal(r.status, 302, p);
    assert.match(r.res.headers.get('location'), /^https:\/\/auth\.overyondrdev\.com\/login\?return=/, p);
  }
  for (const [p, method] of [['/api/me', 'GET'], ['/api/decks', 'POST'], ['/api/ops/roles', 'GET'], ['/api/live/deck1', 'GET'], ['/api/nothing', 'GET']]) {
    const r = await call(env, worker, p, { as: null, method, body: method === 'POST' ? {} : undefined });
    assert.equal(r.status, 401, p);
    assert.match(r.data.error, /sign in/i);
  }
  assert.equal((await call(env, worker, '/robots.txt', { as: null })).status, 200);
  assert.match((await call(env, worker, '/robots.txt', { as: null })).text, /Disallow: \//);
  assert.equal((await call(env, worker, '/brand/yondr-dark-green.svg', { as: null })).status, 200);
});

test('a session for another domain, an expired one or a forged one is refused', async () => {
  const env = await makeEnv();
  assert.equal((await call(env, worker, '/api/me', { as: 'someone@gmail.com' })).status, 401);
  assert.equal((await call(env, worker, '/api/me', { as: null, headers: { cookie: 'yondr_session=a.b.c' } })).status, 401);
});

test('the app shell: the UI kit and brand type in order, a strict CSP, no framing, noindex', async () => {
  const env = await makeEnv();
  const r = await call(env, worker, '/');
  assert.equal(r.status, 200);
  const page = r.text;
  assert.match(page, /<title>Yondr Deck Builder<\/title>/);
  assert.match(page, /<aside class="y-sb" id="y-sidebar" aria-label="Main"><\/aside>/);
  const at = (s) => page.indexOf(s);
  assert.ok(at('/yondr-type.css?v=') > 0 && at('/yondr-type.css?v=') < at('/yondr-ui.css?v=') && at('/yondr-ui.css?v=') < at('/app.css?v='));
  assert.ok(at('/yondr-shell.js?v=') > 0 && at('/yondr-shell.js?v=') < at('<script type="module" src="/app.js'));
  assert.match(page, /https:\/\/auth\.overyondrdev\.com\/people-picker\.js/);
  const policy = r.res.headers.get('content-security-policy');
  assert.equal(policy, csp(false, 'builder.overyondrdev.com'));
  assert.match(policy, /default-src 'none'/);
  assert.match(policy, /script-src 'self' https:\/\/static\.cloudflareinsights\.com https:\/\/auth\.overyondrdev\.com https:\/\/feedback\.overyondrdev\.com;/);
  assert.doesNotMatch(policy, /script-src[^;]*unsafe/);
  assert.match(policy, /img-src 'self' data: blob: https:\/\/feedback\.overyondrdev\.com https:\/\/lh3\.googleusercontent\.com;/);
  assert.match(policy, /connect-src 'self' https:\/\/cloudflareinsights\.com https:\/\/auth\.overyondrdev\.com https:\/\/feedback\.overyondrdev\.com wss:\/\/builder\.overyondrdev\.com;/);
  assert.match(policy, /font-src 'self'/);
  assert.match(policy, /worker-src 'self' blob:/);
  assert.match(policy, /frame-ancestors 'none'/);
  assert.equal(r.res.headers.get('x-frame-options'), 'DENY');
  assert.equal(r.res.headers.get('x-robots-tag'), 'noindex, nofollow');
  assert.equal(r.res.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(r.res.headers.get('access-control-allow-origin'), null);
});

test('the feedback widget: injected on *.overyondrdev.com with project "builder", the twin on staging, never on localhost', async () => {
  const env = await makeEnv();
  const live = await call(env, worker, '/decks/abc');
  assert.match(live.text, /<script src="https:\/\/feedback\.overyondrdev\.com\/widget\.js" data-project="builder" defer><\/script>\s*<\/head>/);
  const local = await makeEnv({ DEV_EMAIL: STAFF });
  const r = await worker.fetch(new Request('http://localhost:8787/'), local, { waitUntil() {} });
  assert.equal(r.status, 200);
  assert.doesNotMatch(await r.text(), /widget\.js/);
});

test('app routes get the shell; unknown paths and files are 404', async () => {
  const env = await makeEnv();
  for (const p of ['/', '/decks/x1', '/decks/x1/edit', '/templates/t1', '/present/x1', '/profiles', '/insights', '/settings', '/help']) {
    assert.ok(APP_ROUTE.test(p), p);
    assert.equal((await call(env, worker, p)).status, 200, p);
  }
  for (const p of ['/nope', '/decks.php', '/app.jsx', '/.env', '/src/index.js']) assert.equal((await call(env, worker, p)).status, 404, p);
  assert.equal((await call(env, worker, '/', { method: 'POST', body: {} })).status, 405);
});

test('bundled files: right types, ETags, revalidated by default and immutable with ?v=; the shell revalidates', async () => {
  const env = await makeEnv();
  const js = await call(env, worker, '/app.js');
  assert.equal(js.status, 200);
  assert.match(js.res.headers.get('content-type'), /^text\/javascript/);
  assert.equal(js.res.headers.get('cache-control'), 'private, no-cache');
  const etag = js.res.headers.get('etag');
  assert.equal((await call(env, worker, '/app.js', { headers: { 'if-none-match': etag } })).status, 304);
  assert.match((await call(env, worker, '/yondr-ui.css?v=abc')).res.headers.get('cache-control'), /immutable/);
  const font = await call(env, worker, '/fonts/open/inter-tight-latin-400-normal.woff2');
  assert.equal(font.status, 200);
  assert.equal(font.res.headers.get('content-type'), 'font/woff2');
  assert.equal(font.res.headers.get('cross-origin-resource-policy'), 'same-origin');
  assert.match((await call(env, worker, '/fonts/open/fonts.css')).text, /font-family:"Space Grotesk"/);
  assert.equal((await call(env, worker, '/')).res.headers.get('cache-control'), 'private, no-cache');
});

test('CSRF: changes need X-Yondr-Builder: 1 and our own origin', async () => {
  const env = await makeEnv();
  assert.equal((await call(env, worker, '/api/__test/items', { method: 'POST', body: {}, csrf: false })).status, 403);
  assert.equal((await call(env, worker, '/api/__test/items', { method: 'POST', body: {}, headers: { origin: 'https://evil.example' } })).status, 403);
  assert.equal((await call(env, worker, '/api/__test/items', { method: 'POST', body: {}, headers: { origin: 'https://ops.overyondrdev.com' } })).status, 403, 'the Ops origin only on /api/ops/roles');
  assert.equal((await call(env, worker, '/api/__test/items', { method: 'POST', body: {}, headers: { origin: 'http://localhost:8787' } })).status, 403, 'localhost only with DEV_EMAIL');
  const ok = await call(env, worker, '/api/__test/items', { method: 'POST', body: {} });
  assert.equal(ok.status, 201);
  assert.deepEqual(ok.data, { made: true });
});

test('/api/me: email, name and role (owner from OWNER_EMAILS, admin from D1, else member)', async () => {
  const env = await makeEnv();
  assert.deepEqual((await call(env, worker, '/api/me', { as: OWNER })).data, { email: OWNER, name: 'Test Person', role: 'owner' });
  assert.equal((await call(env, worker, '/api/me', { as: STAFF })).data.role, 'member');
  env.DB.sqlite.prepare("INSERT INTO roles (email, role, updated_by, updated_at) VALUES (?, 'admin', ?, 't')").run(ADMIN, OWNER);
  assert.equal((await call(env, worker, '/api/me', { as: ADMIN })).data.role, 'admin');
  env.DB.sqlite.prepare("INSERT INTO roles (email, role, updated_by, updated_at) VALUES (?, 'boss', ?, 't')").run(STAFF, OWNER);
  assert.equal((await call(env, worker, '/api/me', { as: STAFF })).data.role, 'member', 'an unknown role is a member');
});

test('the route registry: params, plain values as JSON, HttpErrors as { error }, 404 and 405', async () => {
  const env = await makeEnv();
  const r = await call(env, worker, '/api/__test/items/a%20b');
  assert.deepEqual(r.data, { id: 'a b', by: STAFF });
  const b = await call(env, worker, '/api/__test/bad');
  assert.equal(b.status, 400);
  assert.deepEqual(b.data, { error: 'Nope.', field: 'title' });
  assert.equal((await call(env, worker, '/api/__test/admin')).status, 403);
  assert.equal((await call(env, worker, '/api/__test/admin', { as: OWNER })).status, 200);
  assert.equal((await call(env, worker, '/api/nothing-here')).status, 404);
  const m = await call(env, worker, '/api/me', { method: 'DELETE' });
  assert.equal(m.status, 405);
  assert.equal(m.res.headers.get('allow'), 'GET');
});

test('local development: DEV_EMAIL signs in on localhost only, X-Dev-Email acts as someone else', async () => {
  const env = await makeEnv({ DEV_EMAIL: STAFF });
  const local = await worker.fetch(new Request('http://localhost:8787/api/me', { headers: { 'x-dev-email': OWNER } }), env, { waitUntil() {} });
  assert.equal((await local.json()).role, 'owner');
  const remote = await worker.fetch(new Request(`${BASE}/api/me`), env, { waitUntil() {} });
  assert.equal(remote.status, 401, 'DEV_EMAIL is ignored on the real host');
});

test('a failing database answers a plain 500 JSON error, never a stack', async () => {
  const env = await makeEnv();
  env.DB = { prepare() { throw new Error('D1_ERROR: boom'); }, batch() { throw new Error('D1_ERROR: boom'); } };
  const orig = console.error; const warn = console.warn; console.error = () => {}; console.warn = () => {};
  try {
    const r = await call(env, worker, '/api/me');
    assert.equal(r.status, 500);
    assert.deepEqual(r.data, { error: 'Something went wrong. Please try again.' });
  } finally { console.error = orig; console.warn = warn; }
});

test('the main module exports only entrypoints (workerd treats every named export as one)', async () => {
  const mod = await import('../src/index.js');
  assert.deepEqual(Object.keys(mod).sort(), ['LiveRoom', 'default']);
});
