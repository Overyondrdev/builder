// The API's route registry. Feature modules import { route } from HERE (not from ./api.js, which imports them: that
// would be a circular import) and ./api.js imports each feature module once for its side effect.
//
//   route('GET', '/decks/:id', async ({ request, env, ctx, user, params, url }) => ({ deck }));
//
// `path` is relative to /api (so '/decks/:id' answers /api/decks/abc123); `:name` matches one path segment, decoded,
// into params.name. A handler returns a Response (passed through) or a plain value (sent as JSON, 200); throwing an
// HttpError (./http.js: bad, forbidden, notFound, conflict) answers { error } with its status. The sign-in, the
// person's role (user.role) and the CSRF rule have already been checked when a handler runs.
export const ROUTES = [];

export function route(method, path, handler) {
  const keys = [];
  const pattern = String(path).replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/:(\w+)/g, (m, k) => { keys.push(k); return '([^/]+)'; });
  ROUTES.push({ method: method.toUpperCase(), path, re: new RegExp(`^${pattern}$`), keys, handler });
}

/** The route for this method and path: { handler, params }, or { allowed: [methods] } when only the method differs, or null. */
export function match(method, path) {
  const allowed = [];
  for (const r of ROUTES) {
    const m = r.re.exec(path);
    if (!m) continue;
    if (r.method !== method && !(method === 'HEAD' && r.method === 'GET')) { allowed.push(r.method); continue; }
    const params = {};
    r.keys.forEach((k, i) => { try { params[k] = decodeURIComponent(m[i + 1]); } catch { params[k] = m[i + 1]; } });
    return { handler: r.handler, params };
  }
  return allowed.length ? { allowed } : null;
}

// Who may join a live room (GET /api/live/:room, WebSocket). The app sets this once (e.g. "the room is a deck id and
// the person may open that deck"): setLiveGuard(async (env, user, room) => boolean). Until it is set, nobody joins.
let liveGuard = null;
export function setLiveGuard(fn) { liveGuard = typeof fn === 'function' ? fn : null; }
export async function mayJoinLive(env, user, room) {
  if (!liveGuard) return false;
  try { return !!(await liveGuard(env, user, room)); } catch (e) { console.error('live guard failed', e); return false; }
}
