// Roles from Yondr Ops (src/ops-roles.js) through the Worker, as Ops sends them: the person's own session,
// X-Yondr-Builder: 1 and Origin https://ops.overyondrdev.com.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import worker from '../src/index.js';
import { opsRoleProblem } from '../src/ops-roles.js';
import { ADMIN, call, makeEnv, NEWBIE, OWNER, STAFF } from './helpers.js';

const OPS = { origin: 'https://ops.overyondrdev.com' };
const ops = (env, as, method = 'GET', body) => call(env, worker, '/api/ops/roles', { as, method, body, headers: method === 'GET' ? {} : OPS });
const auditRows = (env) => env.DB.sqlite.prepare("SELECT email, action, target, detail FROM audit WHERE action LIKE 'role.%' ORDER BY id").all().map((r) => ({ ...r, detail: JSON.parse(r.detail) }));

test('signed out: 401', async () => {
  const env = await makeEnv();
  assert.equal((await ops(env, null)).status, 401);
  assert.equal((await ops(env, null, 'PUT', { email: STAFF, role: 'admin' })).status, 401);
});

test('only owners: a template admin and a member get 403 through the Ops path', async () => {
  const env = await makeEnv();
  assert.equal((await ops(env, OWNER, 'PUT', { email: ADMIN, role: 'admin' })).status, 200);
  for (const as of [ADMIN, STAFF]) {
    assert.equal((await ops(env, as)).status, 403, as);
    assert.equal((await ops(env, as, 'PUT', { email: NEWBIE, role: 'admin' })).status, 403, as);
  }
  assert.equal(env.DB.sqlite.prepare('SELECT COUNT(*) AS n FROM roles WHERE email = ?').get(NEWBIE).n, 0);
});

test('an owner sets and removes roles (rows kept as member); audited "via ops"; the secret owner is listed, locked', async () => {
  const env = await makeEnv();
  const list = await ops(env, OWNER);
  assert.equal(list.status, 200);
  assert.equal(list.data.portal, 'builder');
  assert.deepEqual(list.data.roles.map((r) => r.id), ['admin', 'owner']);
  assert.equal(list.data.none_label, 'Member (no role)');
  assert.deepEqual(list.data.people[0], { email: OWNER, name: null, role: 'owner', locked: 'secret', granted_by: null, granted_at: null });
  let r = await ops(env, OWNER, 'PUT', { email: STAFF, role: 'admin' });
  assert.equal(r.status, 200);
  assert.equal(r.data.changed, true);
  assert.equal(r.data.people.find((p) => p.email === STAFF).granted_by, OWNER);
  assert.equal((await call(env, worker, '/api/me', { as: STAFF })).data.role, 'admin');
  assert.equal((await ops(env, OWNER, 'PUT', { email: STAFF, role: 'admin' })).data.changed, false);
  r = await ops(env, OWNER, 'PUT', { email: STAFF, role: null });
  assert.equal(r.status, 200);
  assert.ok(!r.data.people.some((p) => p.email === STAFF), 'members are not listed');
  assert.equal((await call(env, worker, '/api/me', { as: STAFF })).data.role, 'member');
  assert.equal(env.DB.sqlite.prepare('SELECT role FROM roles WHERE email = ?').get(STAFF).role, 'member', 'never deleted');
  assert.deepEqual(auditRows(env).map((a) => [a.email, a.action, a.target, a.detail.via]), [[OWNER, 'role.set', STAFF, 'ops'], [OWNER, 'role.remove', STAFF, 'ops']]);
});

test('secret owners are immutable; no changing your own role; the last owner stays; bad input is refused', async () => {
  const env = await makeEnv();
  await ops(env, OWNER, 'PUT', { email: ADMIN, role: 'owner' });
  let r = await ops(env, ADMIN, 'PUT', { email: OWNER, role: 'admin' });
  assert.equal(r.status, 409);
  assert.match(r.data.error, /site’s settings/);
  r = await ops(env, ADMIN, 'PUT', { email: ADMIN, role: 'admin' });
  assert.equal(r.status, 403);
  assert.deepEqual(opsRoleProblem({ actorEmail: STAFF, targetEmail: ADMIN, secretOwner: false, current: 'owner', next: 'admin', owners: 1 })[0], 409);
  assert.equal(opsRoleProblem({ actorEmail: STAFF, targetEmail: ADMIN, secretOwner: false, current: 'owner', next: 'admin', owners: 2 }), null);
  assert.equal((await ops(env, OWNER, 'PUT', { email: 'x@gmail.com', role: 'admin' })).status, 400);
  assert.equal((await ops(env, OWNER, 'PUT', { email: STAFF, role: 'boss' })).status, 400);
  assert.equal((await ops(env, OWNER, 'PUT', { email: STAFF, role: 'member' })).status, 400, "'member' is spelled null");
});

test('CSRF: the header is required, and only Ops or the builder itself may send the change; no CORS', async () => {
  const env = await makeEnv();
  assert.equal((await call(env, worker, '/api/ops/roles', { as: OWNER, method: 'PUT', body: { email: STAFF, role: 'admin' }, csrf: false, headers: OPS })).status, 403);
  assert.equal((await call(env, worker, '/api/ops/roles', { as: OWNER, method: 'PUT', body: { email: STAFF, role: 'admin' }, headers: { origin: 'https://evil.example' } })).status, 403);
  assert.equal((await call(env, worker, '/api/ops/roles', { as: OWNER, method: 'PUT', body: { email: STAFF, role: 'admin' } })).status, 200, 'own origin');
  const r = await ops(env, OWNER, 'PUT', { email: NEWBIE, role: 'admin' });
  assert.equal(r.status, 200);
  assert.equal(r.res.headers.get('access-control-allow-origin'), null);
});
