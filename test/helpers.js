// Test doubles: D1 over node:sqlite (in memory), an R2 bucket, a Durable Object namespace for the live rooms, and a
// signed Yondr session. People are fictional (scripts/check.mjs).
import { DatabaseSync } from 'node:sqlite';
import { resetSchemaCache } from '../src/schema.js';
import { resetStagingCache } from '../src/staging.js';
import { setLiveGuard } from '../src/router.js';

export function fakeD1(sqlite = new DatabaseSync(':memory:')) {
  const plain = (r) => (r == null ? null : { ...r });
  class Stmt {
    constructor(sql, args = []) { this.sql = sql; this.args = args; }
    bind(...args) { return new Stmt(this.sql, args.map((a) => (a === undefined ? null : typeof a === 'boolean' ? Number(a) : a))); }
    async first() { return plain(sqlite.prepare(this.sql).get(...this.args)); }
    async all() { return { results: sqlite.prepare(this.sql).all(...this.args).map(plain), success: true }; }
    async run() { const r = sqlite.prepare(this.sql).run(...this.args); return { success: true, meta: { changes: Number(r.changes) } }; }
  }
  return {
    sqlite,
    prepare: (sql) => new Stmt(sql),
    async batch(stmts) {
      sqlite.exec('BEGIN');
      try { const out = []; for (const s of stmts) out.push(await s.all()); sqlite.exec('COMMIT'); return out; }
      catch (e) { sqlite.exec('ROLLBACK'); throw e; }
    },
  };
}

export function fakeR2() {
  const m = new Map();
  const uploads = new Map();
  const toBytes = async (v) => (v instanceof Uint8Array ? v : v instanceof ArrayBuffer ? new Uint8Array(v) : new Uint8Array(await new Response(v).arrayBuffer()));
  return {
    map: m,
    async put(key, value, opts = {}) { const bytes = await toBytes(value); m.set(key, { bytes, opts }); return { key, size: bytes.byteLength }; },
    async get(key) {
      const o = m.get(key);
      if (!o) return null;
      return { size: o.bytes.byteLength, body: new Response(o.bytes).body, httpMetadata: o.opts.httpMetadata || {}, httpEtag: `"${key.length}-${o.bytes.byteLength}"`, async arrayBuffer() { return o.bytes.buffer; } };
    },
    async delete(keys) { for (const k of [].concat(keys)) m.delete(k); }, // only the staging reset deletes (scripts/check.mjs)
    async list({ prefix = '' } = {}) { return { objects: [...m.keys()].filter((k) => k.startsWith(prefix)).sort().map((key) => ({ key })), truncated: false }; },
    async createMultipartUpload(key, opts = {}) { const uploadId = `mp-${uploads.size + 1}`; uploads.set(uploadId, { key, opts, parts: new Map() }); return { key, uploadId }; },
    resumeMultipartUpload(key, uploadId) {
      const u = uploads.get(uploadId);
      return {
        async uploadPart(n, value) { const bytes = await toBytes(value); u.parts.set(n, bytes); return { partNumber: n, etag: `etag-${n}` }; },
        async complete(parts) {
          const chunks = parts.map((p) => { const b = u.parts.get(p.partNumber); if (!b) throw new Error('missing part'); return b; });
          const all = new Uint8Array(chunks.reduce((n, c) => n + c.byteLength, 0));
          let o = 0; for (const c of chunks) { all.set(c, o); o += c.byteLength; }
          m.set(key, { bytes: all, opts: u.opts }); uploads.delete(uploadId);
          return { key };
        },
        async abort() { uploads.delete(uploadId); },
      };
    },
  };
}

/** The LIVE Durable Object namespace: records what reaches each room (by name) and answers 200 (Node has no 101). */
export function fakeLive() {
  const calls = [];
  return {
    calls,
    idFromName: (name) => ({ name }),
    get: (id) => ({ fetch: async (req) => { calls.push({ room: id.name, headers: Object.fromEntries(req.headers) }); return new Response('room', { status: 200 }); } }),
  };
}

export const OWNER = 'ada.owner@overyondr.com';
export const ADMIN = 'ben.admin@overyondr.com';
export const STAFF = 'cy.staff@overyondr.com';
export const NEWBIE = 'dee.new@overyondr.com';
export const BASE = 'https://builder.overyondrdev.com';

const keys = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
export const PUBLIC_JWK = JSON.stringify({ ...(await crypto.subtle.exportKey('jwk', keys.publicKey)), kid: 'test-key' });
const b64u = (b) => Buffer.from(b).toString('base64url');
export async function session(email, { exp = Date.now() / 1000 + 3600, name = 'Test Person' } = {}) {
  const h = b64u(JSON.stringify({ alg: 'ES256', kid: 'test-key', typ: 'JWT' }));
  const p = b64u(JSON.stringify({ typ: 'session', iss: 'https://auth.overyondrdev.com', aud: 'overyondrdev.com', exp, email, name }));
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, keys.privateKey, new TextEncoder().encode(`${h}.${p}`));
  return `${h}.${p}.${b64u(sig)}`;
}

export async function makeEnv(extra = {}) {
  resetSchemaCache(); resetStagingCache(); setLiveGuard(null);
  return { DB: fakeD1(), FILES: fakeR2(), LIVE: fakeLive(), YONDR_AUTH_PUBLIC_JWK: PUBLIC_JWK, ALLOWED_EMAIL_DOMAINS: 'overyondr.com', AI_DAILY_CAP: '400', OWNER_EMAILS: OWNER, ...extra };
}

/** One request through the Worker as a signed-in person (CSRF header and Origin on changes). */
export async function call(env, worker, path, { method = 'GET', as = STAFF, body, raw, csrf = true, headers = {}, base = BASE } = {}) {
  const h = { ...headers };
  if (as) h.cookie = `other=1; yondr_session=${await session(as)}`;
  if (method !== 'GET' && method !== 'HEAD') { h.origin = h.origin || base; if (csrf) h['x-yondr-builder'] = '1'; }
  if (body !== undefined) h['content-type'] = 'application/json';
  const pending = [];
  const res = await worker.fetch(new Request(base + path, { method, headers: h, body: raw !== undefined ? raw : body !== undefined ? JSON.stringify(body) : undefined, redirect: 'manual' }), env, { waitUntil: (p) => pending.push(p) });
  while (pending.length) await Promise.all(pending.splice(0));
  const type = res.headers.get('content-type') || '';
  const isJson = type.includes('json');
  return { res, status: res.status, data: isJson ? await res.json() : null, text: isJson ? null : await res.text() };
}

// ---------- staging ----------
// A staging-only test key pair (like STAGING_TEST_JWK / STAGING_TEST_PRIVATE_JWK), with its own kid.
const stagingKeys = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
const stPub = await crypto.subtle.exportKey('jwk', stagingKeys.publicKey);
const stPriv = await crypto.subtle.exportKey('jwk', stagingKeys.privateKey);
export const STAGING_TEST_JWK = JSON.stringify({ kty: stPub.kty, crv: stPub.crv, x: stPub.x, y: stPub.y, kid: 'staging-test-key' });
export const STAGING_TEST_PRIVATE_JWK = JSON.stringify({ kty: stPriv.kty, crv: stPriv.crv, x: stPriv.x, y: stPriv.y, d: stPriv.d, kid: 'staging-test-key' }); // secret-scan: allow
export const STAGING_BASE = 'https://staging-builder.overyondrdev.com';

/** An env like the staging twin's (STAGING = "1", the test keys). */
export async function makeStagingEnv(extra = {}) {
  return makeEnv({ STAGING: '1', STAGING_TEST_JWK, STAGING_TEST_PRIVATE_JWK, APP_URL: STAGING_BASE, AI_DAILY_CAP: '50', ...extra });
}

/** Store a CI key's SHA-256 in the staging database (as an owner would from the Staging tools page). */
export async function ciKey(env, key = 'stgkey_' + 'k'.repeat(40)) {
  const { stagingTables } = await import('../src/staging.js');
  await stagingTables(env);
  const hash = Buffer.from(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key))).toString('hex');
  env.DB.sqlite.prepare('INSERT INTO staging_test_keys (hash, label, created_by, created_at) VALUES (?, ?, ?, ?)').run(hash, 'test', OWNER, new Date().toISOString());
  return key;
}
