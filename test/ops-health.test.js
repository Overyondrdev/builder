// Yondr Ops' deep check (GET /api/ops/health): token only, one SELECT 1, { ok, db_ms } and nothing else.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import worker from '../src/index.js';
import { call, makeEnv } from './helpers.js';

const TOKEN = 'ops-health-token-for-tests-0123456789';

test('the right X-Ops-Token: { ok, db_ms } only, no session needed, no personal data', async () => {
  const env = await makeEnv({ OPS_HEALTH_TOKEN: TOKEN });
  const r = await call(env, worker, '/api/ops/health', { as: null, headers: { 'x-ops-token': TOKEN } });
  assert.equal(r.status, 200);
  assert.deepEqual(Object.keys(r.data).sort(), ['db_ms', 'ok']);
  assert.equal(r.data.ok, true);
  assert.equal(typeof r.data.db_ms, 'number');
  assert.equal(r.res.headers.get('cache-control'), 'no-store');
});

test('a missing or wrong token is 401, even signed in; no token configured is 401 too', async () => {
  const env = await makeEnv({ OPS_HEALTH_TOKEN: TOKEN });
  assert.equal((await call(env, worker, '/api/ops/health', { as: null })).status, 401);
  assert.equal((await call(env, worker, '/api/ops/health', { as: null, headers: { 'x-ops-token': TOKEN.slice(1) + 'x' } })).status, 401);
  assert.equal((await call(env, worker, '/api/ops/health')).status, 401, 'a session is not a token');
  const none = await makeEnv();
  assert.equal((await call(none, worker, '/api/ops/health', { as: null, headers: { 'x-ops-token': '' } })).status, 401);
});

test('the database failing: 503 { ok: false }', async () => {
  const env = await makeEnv({ OPS_HEALTH_TOKEN: TOKEN });
  env.DB = { prepare() { return { first: async () => { throw new Error('D1 down'); } }; } };
  const r = await call(env, worker, '/api/ops/health', { as: null, headers: { 'x-ops-token': TOKEN } });
  assert.equal(r.status, 503);
  assert.equal(r.data.ok, false);
});
