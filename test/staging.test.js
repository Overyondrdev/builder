// The staging twin (src/staging.js): off in production, the test sign-in, CI keys, reset, sample data, the ribbon,
// the feedback twin, and the config guard rails (scripts/staging-rules.mjs).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { experimental_readRawConfig } from 'wrangler';
import { stagingProblems } from '../scripts/staging-rules.mjs';
import worker from '../src/index.js';
import { TEST_PEOPLE } from '../src/test-people.js';
import { call, ciKey, makeEnv, makeStagingEnv, OWNER, STAFF, STAGING_BASE, STAGING_TEST_JWK } from './helpers.js';

const st = (env, path, opts = {}) => call(env, worker, path, { base: STAGING_BASE, ...opts });

async function testLogin(env, as, key) {
  const r = await st(env, '/__staging/test-login', { method: 'POST', as: null, body: { as }, headers: { 'x-staging-key': key } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const cookie = r.res.headers.get('set-cookie');
  assert.match(cookie, /^yondr_test_session=[^;]+; Path=\/; Secure; HttpOnly; SameSite=Lax/);
  return cookie.split(';')[0];
}

test('production: every /__staging/ path is a 404, signed in or not; a test session is never accepted; no ribbon', async () => {
  const env = await makeEnv();
  for (const [path, method] of [['/__staging/', 'GET'], ['/__staging/reset', 'POST'], ['/__staging/test-login', 'POST'], ['/__staging/fixture', 'POST'], ['/__staging/staging.css', 'GET']]) {
    assert.equal((await call(env, worker, path, { method, as: null })).status, 404, path);
    assert.equal((await call(env, worker, path, { method, as: OWNER })).status, 404, path);
  }
  const stagingEnv = await makeStagingEnv();
  const key = await ciKey(stagingEnv);
  const cookie = await testLogin(stagingEnv, TEST_PEOPLE.admin.email, key);
  const prod = await makeEnv({ STAGING_TEST_JWK });
  assert.equal((await call(prod, worker, '/api/me', { as: null, headers: { cookie } })).status, 401);
  assert.equal((await call(prod, worker, '/api/me', { as: null, headers: { cookie: cookie.replace('yondr_test_session', 'yondr_session') } })).status, 401);
  const page = await call(prod, worker, '/', { as: STAFF });
  assert.ok(!page.text.includes('stg-ribbon'));
});

test('staging: the test sign-in needs a CI key (or a real owner) and only accepts the fictional people', async () => {
  const env = await makeStagingEnv();
  assert.equal((await st(env, '/__staging/test-login', { method: 'POST', as: null, body: { as: TEST_PEOPLE.viewer.email } })).status, 403);
  assert.equal((await st(env, '/__staging/test-login', { method: 'POST', as: null, body: { as: TEST_PEOPLE.viewer.email }, headers: { 'x-staging-key': 'stgkey_' + 'x'.repeat(40) } })).status, 403);
  const key = await ciKey(env);
  assert.equal((await st(env, '/__staging/test-login', { method: 'POST', as: null, body: { as: STAFF }, headers: { 'x-staging-key': key } })).status, 400);
  await st(env, '/__staging/reset', { method: 'POST', as: null, headers: { 'x-staging-key': key } });
  const cookie = await testLogin(env, TEST_PEOPLE.admin.email, key);
  const me = await st(env, '/api/me', { as: null, headers: { cookie } });
  assert.equal(me.status, 200);
  assert.deepEqual(me.data, { email: TEST_PEOPLE.admin.email, name: TEST_PEOPLE.admin.name, role: 'admin', staging: true });
  const seller = await testLogin(env, TEST_PEOPLE.seller.email, key);
  assert.equal((await st(env, '/api/me', { as: null, headers: { cookie: seller } })).data.role, 'member');
  // A real owner (OWNER_EMAILS, real session) may act as a test person from the Staging tools page (same origin only).
  const ownerForm = await st(env, '/__staging/test-login', { method: 'POST', as: OWNER, raw: new URLSearchParams({ as: TEST_PEOPLE.viewer.email }).toString(), headers: { 'content-type': 'application/x-www-form-urlencoded', origin: STAGING_BASE } });
  assert.equal(ownerForm.status, 303);
  // A test person can't use the owner tools (they need a REAL owner session), even the test owner.
  const testOwner = await testLogin(env, TEST_PEOPLE.owner.email, key);
  const keys = await st(env, '/__staging/keys', { method: 'POST', as: null, raw: 'label=x', headers: { cookie: testOwner, 'content-type': 'application/x-www-form-urlencoded', origin: STAGING_BASE } });
  assert.equal(keys.status, 403);
  // A real owner creates a key; it is shown once and only its hash is stored.
  const made = await st(env, '/__staging/keys', { method: 'POST', as: OWNER, raw: 'label=CI', headers: { 'content-type': 'application/x-www-form-urlencoded', origin: STAGING_BASE } });
  assert.equal(made.status, 200);
  const shown = made.text.match(/stgkey_[\w-]+/)[0];
  assert.ok(!env.DB.sqlite.prepare('SELECT * FROM staging_test_keys').all().some((r) => JSON.stringify(r).includes(shown)));
  assert.equal((await st(env, '/__staging/test-login', { method: 'POST', as: null, body: { as: TEST_PEOPLE.viewer.email }, headers: { 'x-staging-key': shown } })).status, 200);
});

test('staging: reset empties the database and bucket (not the CI keys) and recreates the roles; sample data loads', async () => {
  const env = await makeStagingEnv();
  const key = await ciKey(env);
  await st(env, '/api/me', { as: STAFF }); // applies the schema
  env.DB.sqlite.prepare("INSERT INTO decks (id, owner_email, title, created_at, updated_at) VALUES ('d1', ?, 'Old', 't', 't')").run(STAFF);
  await env.FILES.put('decks/d1.json', new Uint8Array(3));
  assert.equal((await st(env, '/__staging/reset', { method: 'POST', as: null })).status, 403);
  const r = await st(env, '/__staging/reset', { method: 'POST', as: null, headers: { 'x-staging-key': key } });
  assert.equal(r.status, 200);
  assert.equal(env.DB.sqlite.prepare('SELECT COUNT(*) AS n FROM decks').get().n, 0);
  assert.equal(env.FILES.map.size, 0);
  assert.equal(env.DB.sqlite.prepare('SELECT COUNT(*) AS n FROM staging_test_keys').get().n, 1);
  assert.deepEqual(env.DB.sqlite.prepare('SELECT email, role FROM roles ORDER BY email').all().map((x) => [x.email, x.role]),
    [[TEST_PEOPLE.owner.email, 'owner'], [TEST_PEOPLE.admin.email, 'admin']]);

  const form = new FormData();
  form.append('data', JSON.stringify({ templates: [{ id: 't1', name: 'Education pitch', status: 'published', created_by: TEST_PEOPLE.admin.email, created_at: 't', updated_at: 't', nope: 1 }] }));
  form.append('sample/t1.json', new Blob(['{}'], { type: 'application/json' }), 't1.json');
  const fx = await st(env, '/__staging/fixture', { method: 'POST', as: null, raw: form, headers: { 'x-staging-key': key } });
  assert.equal(fx.status, 200, JSON.stringify(fx.data));
  assert.deepEqual(fx.data, { ok: true, templates: 1, files: 1 });
  assert.equal(env.DB.sqlite.prepare('SELECT name FROM templates').get().name, 'Education pitch');
  const bad = new FormData();
  bad.append('data', '{}');
  bad.append('../u/x', new Blob([new Uint8Array(2)]), 'x');
  assert.equal((await st(env, '/__staging/fixture', { method: 'POST', as: null, raw: bad, headers: { 'x-staging-key': key } })).status, 400);
});

test('staging: the ribbon, [STAGING] title and the feedback twin on pages; tools need a sign-in', async () => {
  const env = await makeStagingEnv();
  const page = await st(env, '/', { as: STAFF });
  assert.match(page.text, /<title>\[STAGING\] /);
  assert.match(page.text, /class="stg-ribbon"/);
  assert.match(page.text, /href="\/__staging\/staging\.css"/);
  assert.match(page.text, /<script src="https:\/\/staging-feedback\.overyondrdev\.com\/widget\.js" data-project="builder" defer>/);
  assert.doesNotMatch(page.text, /https:\/\/feedback\.overyondrdev\.com/);
  const policy = page.res.headers.get('content-security-policy');
  assert.match(policy, /staging-feedback\.overyondrdev\.com/);
  assert.doesNotMatch(policy, /https:\/\/feedback\.overyondrdev\.com/);
  assert.match(policy, /wss:\/\/staging-builder\.overyondrdev\.com/);
  assert.equal((await st(env, '/__staging/staging.css', { as: null })).status, 200);
  assert.equal((await st(env, '/__staging/', { as: null })).status, 302);
  const tools = await st(env, '/__staging/', { as: OWNER });
  assert.equal(tools.status, 200);
  assert.match(tools.text, /Create a CI key/);
  assert.doesNotMatch((await st(env, '/__staging/', { as: STAFF })).text, /Create a CI key/);
});

test('config guard rails: the real wrangler.jsonc passes; staging settings in production, shared resources or a high AI cap fail', () => {
  const { rawConfig } = experimental_readRawConfig({ config: new URL('../wrangler.jsonc', import.meta.url).pathname });
  assert.deepEqual(stagingProblems(rawConfig), []);
  const clone = () => JSON.parse(JSON.stringify(rawConfig));
  let c = clone(); c.vars.STAGING = '1';
  assert.ok(stagingProblems(c).some((p) => /production vars must not contain STAGING/.test(p)));
  c = clone(); c.vars.STAGING_TEST_JWK = '{}';
  assert.ok(stagingProblems(c).some((p) => /STAGING_TEST_JWK/.test(p)));
  c = clone(); c.env.staging.d1_databases[0].database_id = rawConfig.d1_databases[0].database_id;
  assert.ok(stagingProblems(c).some((p) => /production database/.test(p)));
  c = clone(); c.env.staging.r2_buckets[0].bucket_name = 'yondr-builder';
  assert.ok(stagingProblems(c).some((p) => /production bucket/.test(p)));
  c = clone(); c.env.staging.vars.AI_DAILY_CAP = '400';
  assert.ok(stagingProblems(c).some((p) => /AI_DAILY_CAP/.test(p)));
  c = clone(); c.env.staging.services = [{ binding: 'ASSETS', service: 'yondr-asset-library' }];
  assert.ok(stagingProblems(c).some((p) => /staging twins only/.test(p)));
  c = clone(); delete c.env.staging.durable_objects;
  assert.ok(stagingProblems(c).some((p) => /durable_objects binding LIVE/.test(p)));
  c = clone(); c.env.staging.routes = [{ pattern: 'builder.overyondrdev.com', custom_domain: true }];
  assert.ok(stagingProblems(c).some((p) => /production host/.test(p)));
  c = clone(); c.workers_dev = true;
  assert.ok(stagingProblems(c).some((p) => /workers_dev/.test(p)));
});
