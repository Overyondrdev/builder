// The schema (src/schema.js): applied once per isolate when the database is older than the code, idempotent,
// additive, retried through D1 hiccups, and SCHEMA_VERSION moves with it (fingerprints in test/schema-fingerprint.json).
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { beforeEach, test } from 'node:test';
import worker from '../src/index.js';
import { ADDED_COLUMNS, applySchema, applyWithRetry, ensureSchema, ensureSchemaSoft, resetSchemaCache, SCHEMA, SCHEMA_VERSION, storedVersion, upgradeIfNeeded } from '../src/schema.js';
import { call, fakeD1, makeEnv } from './helpers.js';

const noWait = { wait: async () => {} };
beforeEach(() => resetSchemaCache());

test('SCHEMA_VERSION moves with the schema: changing SCHEMA or ADDED_COLUMNS needs a bump and a new fingerprint', () => {
  const fp = createHash('sha256').update(JSON.stringify({ SCHEMA, ADDED_COLUMNS })).digest('hex').slice(0, 12);
  const known = JSON.parse(readFileSync(new URL('./schema-fingerprint.json', import.meta.url), 'utf8'));
  assert.equal(known[SCHEMA_VERSION], fp, `SCHEMA changed: bump SCHEMA_VERSION to ${SCHEMA_VERSION + 1} and record "${SCHEMA_VERSION + 1}": "${fp}" in test/schema-fingerprint.json`);
  // Versions only go up, and every earlier version keeps its fingerprint.
  assert.equal(Math.max(...Object.keys(known).map(Number)), SCHEMA_VERSION);
});

test('every table the app needs exists, with its key columns', async () => {
  const db = fakeD1();
  await applySchema(db);
  const cols = (t) => db.sqlite.prepare(`PRAGMA table_info(${t})`).all().map((c) => c.name);
  const want = {
    roles: ['email', 'role', 'updated_by', 'updated_at'],
    templates: ['id', 'name', 'description', 'vertical', 'status', 'version', 'slide_count', 'field_count', 'source_name', 'created_by', 'created_at', 'updated_by', 'updated_at', 'published_at', 'source_key', 'conversion'],
    decks: ['id', 'owner_email', 'title', 'template_id', 'template_version', 'profile_id', 'values_json', 'version', 'created_at', 'updated_at', 'updated_by', 'trashed_at', 'copied_from', 'last_exported_at', 'last_presented_at'],
    deck_shares: ['deck_id', 'email', 'role', 'added_by', 'added_at'],
    profiles: ['id', 'owner_email', 'name', 'values_json', 'created_at', 'updated_at', 'trashed_at'],
    deck_outcomes: ['deck_id', 'stage', 'amount', 'currency', 'crm_id', 'closed_at', 'note', 'updated_by', 'updated_at'],
    events: ['id', 'at', 'email', 'deck_id', 'template_id', 'kind', 'slide_source', 'element', 'detail_json'],
    presence: ['deck_id', 'email', 'at', 'slide'],
    voice_cache: ['hash', 'result_json', 'at'],
    ai_usage: ['day', 'count'],
    audit: ['id', 'at', 'email', 'action', 'target', 'detail'],
  };
  for (const [t, c] of Object.entries(want)) assert.deepEqual(cols(t), c, t);
  const idx = db.sqlite.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'events'").all().map((r) => r.name);
  for (const i of ['events_template_kind', 'events_deck', 'events_email', 'events_at']) assert.ok(idx.includes(i), i);
  assert.equal(await storedVersion(db), SCHEMA_VERSION);
});

test('applying twice changes nothing and keeps the data (idempotent, additive)', async () => {
  const db = fakeD1();
  await applySchema(db);
  db.sqlite.prepare("INSERT INTO decks (id, owner_email, title, created_at, updated_at) VALUES ('d1', 'cy.staff@overyondr.com', 'Pitch', 't', 't')").run();
  await applySchema(db);
  assert.equal(db.sqlite.prepare('SELECT COUNT(*) AS n FROM decks').get().n, 1);
  for (const s of SCHEMA) assert.match(s, /IF NOT EXISTS/);
});

test('one cheap read when the database is current; the DDL only when it is older; the version never goes down', async () => {
  const db = fakeD1();
  assert.deepEqual(await upgradeIfNeeded(db, noWait), { applied: true, version: SCHEMA_VERSION });
  assert.deepEqual(await upgradeIfNeeded(db, noWait), { applied: false, version: SCHEMA_VERSION });
  await applySchema(db, SCHEMA_VERSION + 5);
  await applySchema(db, SCHEMA_VERSION);
  assert.equal(await storedVersion(db), SCHEMA_VERSION + 5, 'a rollback never lowers it');
});

test('concurrent first requests both succeed (no shared promise); the schema is applied once per isolate', async () => {
  const env = await makeEnv();
  const [a, b] = await Promise.all([call(env, worker, '/api/me'), call(env, worker, '/api/me')]);
  assert.equal(a.status, 200);
  assert.equal(b.status, 200);
  assert.equal(await storedVersion(env.DB), SCHEMA_VERSION);
  await ensureSchema(env.DB); // remembered: no error, nothing to do
});

function flaky(db, failures) {
  let left = failures;
  return new Proxy(db, {
    get(t, k) {
      if (k === 'batch') return async (...a) => { if (left > 0) { left--; throw new Error('D1_ERROR: internal error'); } return t.batch(...a); };
      const v = t[k]; return typeof v === 'function' ? v.bind(t) : v;
    },
  });
}

test('a passing D1 hiccup is retried; three failures give up; an ordinary request is served anyway', async () => {
  const db = flaky(fakeD1(), 2);
  await applyWithRetry(db, noWait);
  assert.equal((await db.prepare("SELECT name FROM sqlite_master WHERE name = 'decks'").first()).name, 'decks');
  await assert.rejects(applyWithRetry(flaky(fakeD1(), 5), noWait), /internal error/);
  const orig = console.error; console.error = () => {};
  try { await ensureSchemaSoft(flaky(fakeD1(), 99)); } finally { console.error = orig; resetSchemaCache(); }
});
