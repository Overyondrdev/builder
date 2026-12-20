// The JSON API: every /api/* path after the sign-in and the CSRF check (src/index.js). Routes are registered with
// route() (./router.js; re-exported here). Feature modules register their own routes: add one `import './<feature>.js';`
// line below for each.
import { HttpError, json } from './http.js';
import { opsRoles } from './ops-roles.js';
import { match, route } from './router.js';
import { isStaging } from './staging.js';

export { route } from './router.js';

// ---- feature modules (each calls route(...) when imported)
import './routes.js';

// ---- platform routes
// Who is signed in, and their app role (the UI hides what the role can't do; the API enforces it).
route('GET', '/me', ({ env, user }) => ({ email: user.email, name: user.name || null, role: user.role, ...(isStaging(env) ? { staging: true } : {}) }));
// Roles from Yondr Ops (./ops-roles.js).
route('GET', '/ops/roles', ({ request, env, user }) => opsRoles(request, env, user));
route('PUT', '/ops/roles', ({ request, env, user }) => opsRoles(request, env, user));

/** Answer one /api/* request for a signed-in `user` ({ email, name, role }). */
export async function handleApi(request, env, ctx, user) {
  const url = new URL(request.url);
  const path = url.pathname.slice('/api'.length) || '/';
  const found = match(request.method, path);
  if (!found) return json({ error: 'Not found.' }, 404);
  if (found.allowed) return json({ error: 'Method not allowed.' }, 405, { allow: [...new Set(found.allowed)].join(', ') });
  try {
    const out = await found.handler({ request, env, ctx, user, params: found.params, url });
    return out instanceof Response ? out : json(out === undefined ? { ok: true } : out);
  } catch (e) {
    if (e instanceof HttpError) return json({ error: e.message, ...e.extra }, e.status);
    throw e;
  }
}
