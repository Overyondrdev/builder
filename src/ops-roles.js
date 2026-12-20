// Yondr Ops.
//   GET /api/ops/health  token-only deep check (X-Ops-Token = the OPS_HEALTH_TOKEN secret): one `SELECT 1`, answers
//                        { ok, db_ms } and nothing else (no personal data). 401 without the right token. Routed in
//                        src/index.js BEFORE the sign-in check (Ops has no session).
//   GET /api/ops/roles   the builder's roles and who holds them (owners from OWNER_EMAILS are listed, locked)
//   PUT /api/ops/roles   { email, role }  role: 'admin' | 'owner' | null (= Member, no role)
// Roles: owner's decision (4 Dec 2026), "ops should have control over the entire site and all portals and profiles".
// Ops forwards only the signed-in person's own yondr_session over its service binding; only an OWNER of the builder may
// read or change roles here (admins and members get 403). CSRF: PUT needs X-Yondr-Builder: 1 and Origin
// https://ops.overyondrdev.com (./http.js accepts that origin on this path only). Never locks out: OWNER_EMAILS owners
// can't be changed, nobody changes their own role from Ops, the last owner stays. Every change is audited with
// "via": "ops". Removing a role sets the row back to 'member' (rows are never deleted).
import { ownerList } from './auth.js';
import { forbidden, HttpError, json } from './http.js';
import { audit, isColleague, nowIso, safeEqual, str } from './util.js';

export async function opsHealth(request, env) {
  if (!env.OPS_HEALTH_TOKEN || !safeEqual(request.headers.get('x-ops-token') || '', env.OPS_HEALTH_TOKEN)) {
    return json({ error: 'Missing or wrong X-Ops-Token.' }, 401);
  }
  const t = Date.now();
  try {
    await env.DB.prepare('SELECT 1').first();
    return json({ ok: true, db_ms: Date.now() - t });
  } catch {
    return json({ ok: false, db_ms: Date.now() - t }, 503);
  }
}

export const ROLES = [
  { id: 'admin', label: 'Template admin', admin: true },
  { id: 'owner', label: 'Owner', admin: true },
];
const HINT = 'Everyone signed in is a Member: they make decks from published templates and share them. Template admins manage templates and see Insights; owners can do everything. Owners set in the site’s settings can’t be changed here.';

async function people(env) {
  const owners = ownerList(env);
  const { results } = await env.DB.prepare("SELECT email, role, updated_by, updated_at FROM roles WHERE role != 'member' ORDER BY role DESC, email").all();
  const list = results.filter((r) => !owners.includes(r.email))
    .map((r) => ({ email: r.email, name: null, role: r.role, locked: null, granted_by: r.updated_by || null, granted_at: r.updated_at || null }));
  return [...owners.map((e) => ({ email: e, name: null, role: 'owner', locked: 'secret', granted_by: null, granted_at: null })), ...list];
}

/** Why this change may not happen, as [status, message], or null. Pure (tests). */
export function opsRoleProblem({ actorEmail, targetEmail, secretOwner, current, next, owners }) {
  if (secretOwner) return [409, 'This owner is set in the site’s settings (OWNER_EMAILS) and can’t be changed here.'];
  if (targetEmail === actorEmail) return [403, 'You can’t change your own role from Ops. Ask another owner.'];
  if (next !== null && !ROLES.some((r) => r.id === next)) return [400, 'Choose Template admin, Owner or No role.'];
  if (current === 'owner' && next !== 'owner' && owners <= 1) return [409, 'This is the last owner. Make someone else an owner first.'];
  return null;
}

export async function opsRoles(request, env, user) {
  if (user.role !== 'owner') throw forbidden('Only owners of the Deck Builder can manage its roles from Ops.');
  if (request.method === 'GET') return { portal: 'builder', roles: ROLES, none_label: 'Member (no role)', hint: HINT, people: await people(env) };
  if (request.method !== 'PUT') throw new HttpError(405, 'Method not allowed');

  const b = await request.json().catch(() => ({}));
  const email = str(b && b.email, 200).toLowerCase();
  const next = !b || b.role === null || b.role === '' || b.role === undefined ? null : str(b.role, 20);
  if (!isColleague(env, email)) throw new HttpError(400, 'Pick a Yondr colleague (an @overyondr.com address).');
  const secret = ownerList(env);
  const row = await env.DB.prepare('SELECT role FROM roles WHERE email = ?').bind(email).first();
  const current = row && row.role !== 'member' ? row.role : null;
  const owners = secret.length + (await env.DB.prepare("SELECT COUNT(*) AS n FROM roles WHERE role = 'owner'").first()).n;
  const problem = opsRoleProblem({ actorEmail: user.email, targetEmail: email, secretOwner: secret.includes(email), current, next, owners });
  if (problem) throw new HttpError(problem[0], problem[1]);
  if (current === next) return { ok: true, changed: false, people: await people(env) };

  await env.DB.prepare('INSERT INTO roles (email, role, updated_by, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(email) DO UPDATE SET role = excluded.role, updated_by = excluded.updated_by, updated_at = excluded.updated_at')
    .bind(email, next || 'member', user.email, nowIso()).run();
  await audit(env.DB, user.email, next ? 'role.set' : 'role.remove', email, { from: current || 'member', to: next || 'member', via: 'ops' });
  return { ok: true, changed: true, people: await people(env) };
}
