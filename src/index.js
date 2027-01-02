// yondr-builder: the Yondr Deck Builder on https://builder.overyondrdev.com.
//   /, /decks/*, /templates/*, /profiles, /insights, /present/*, /settings, /help
//                        the app (one page, public/index.html + app.js); every path needs the Yondr sign-in
//   /api/*               the JSON API (./api.js, routes registered with ./router.js; CSRF rule in ./http.js)
//   /api/live/:room      WebSocket to the room's Durable Object (./live.js), after the sign-in, Origin and room checks
//   GET /api/ops/health  Yondr Ops' deep check, with the X-Ops-Token header (no session, no personal data)
//   /robots.txt, /brand/*  public static files (wordmarks)
//   /fonts/open/*        the open (OFL) slide fonts, bundled, signed in only
//   /fonts/*             the licensed brand fonts (Exposure, Milling) from R2, signed in only (./yondr-fonts.js)
//   /__staging/*         the staging twin's tools (src/staging.js); a plain 404 in production
// Static files are bundled into the script (src/static.generated.js, from public/), so the sign-in check runs first.
import { handleApi } from './api.js';
import { currentUser, roleOf } from './auth.js';
import { COMMON, csrfProblem, etagMatches, isAllowedOrigin, json } from './http.js';
import { APP_ROUTE, csp, widgetTag } from './pages.js';
import { opsHealth } from './ops-roles.js';
import { mayJoinLive } from './router.js';
import { ensureSchema, ensureSchemaSoft } from './schema.js';
import { isStaging, stagingRoute, withRibbon } from './staging.js';
import { FILES } from './static.generated.js';
import { retry } from './util.js';
import { serveFont } from './yondr-fonts.js';
import { loginUrl } from './yondr-session.js';



// The live rooms' Durable Object class (binding LIVE in wrangler.jsonc). Only entrypoints may be exported from this
// module (workerd treats every named export as one): helpers live in ./pages.js.
export { LiveRoom } from './live.js';

const PUBLIC_FILE = /^\/(robots\.txt|brand\/[\w./-]+)$/;
const LIVE_ROUTE = /^\/api\/live\/([A-Za-z0-9_-]{1,80})$/;

function cacheControl(path, versioned) {
  if (path.startsWith('/brand/') || path === '/robots.txt') return 'public, max-age=86400';
  if (path.startsWith('/fonts/')) return 'private, max-age=2592000';
  // Files referenced with ?v=<hash> (index.html) are immutable; everything else is revalidated (ETag → 304).
  if (/\.(js|css|json|html)$/.test(path)) return versioned ? 'private, max-age=31536000, immutable' : 'private, no-cache';
  return 'private, max-age=86400';
}

const bytesCache = new Map();
function fileBody(path, f) {
  if (f.text != null) return f.text;
  if (!bytesCache.has(path)) bytesCache.set(path, Uint8Array.from(atob(f.base64), (c) => c.charCodeAt(0)));
  return bytesCache.get(path);
}

/** A bundled file from public/ (looked up by its exact path in FILES), with its type, ETag and caching. */
function serveStatic(request, path) {
  const f = FILES[path];
  if (!f) return notFound();
  const headers = { ...COMMON, 'content-type': f.type, 'cache-control': cacheControl(path, new URL(request.url).searchParams.has('v')), etag: f.etag };
  if (path.startsWith('/fonts/')) headers['cross-origin-resource-policy'] = 'same-origin';
  if (etagMatches(request.headers.get('if-none-match'), f.etag)) return new Response(null, { status: 304, headers });
  return new Response(request.method === 'HEAD' ? null : fileBody(path, f), { headers });
}

/** The app shell: index.html with the feedback widget for this host, the CSP and no framing. */
async function serveShell(request, env) {
  const f = FILES['/index.html'];
  if (!f) return notFound();
  const url = new URL(request.url);
  const tag = widgetTag(env, url.hostname);
  const etag = tag ? f.etag.replace(/"$/, isStaging(env) ? '-fs"' : '-f"') : f.etag;
  const headers = {
    ...COMMON, 'content-type': f.type, 'cache-control': 'private, no-cache', etag,
    'content-security-policy': csp(isStaging(env), url.host, url.protocol === 'https:'), 'x-frame-options': 'DENY',
  };
  if (etagMatches(request.headers.get('if-none-match'), etag) && !isStaging(env)) return new Response(null, { status: 304, headers });
  const html = tag ? f.text.replace(/<\/head>/i, `    ${tag}\n  </head>`) : f.text;
  const page = new Response(request.method === 'HEAD' ? null : html, { headers });
  return isStaging(env) && request.method !== 'HEAD' ? withRibbon(page) : page; // staging: the "STAGING · test data" ribbon
}

function notFound() {
  return new Response('Not found', { status: 404, headers: { ...COMMON, 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' } });
}

/** GET /api/live/:room (WebSocket): same-origin, allowed into the room, then handed to the room's Durable Object. */
async function live(request, env, user, room) {
  if ((request.headers.get('upgrade') || '').toLowerCase() !== 'websocket') return json({ error: 'Expected a WebSocket upgrade.' }, 426);
  if (!isAllowedOrigin(request.headers.get('origin'), request, env)) return json({ error: 'Origin not allowed.' }, 403);
  if (!env.LIVE) return json({ error: 'Live editing is not available.' }, 503);
  if (!(await mayJoinLive(env, user, room))) return json({ error: 'You can’t join this room.' }, 403);
  const headers = new Headers(request.headers);
  for (const k of [...headers.keys()]) if (k.startsWith('x-live-')) headers.delete(k);
  headers.set('x-live-email', user.email);
  if (user.name) headers.set('x-live-name', String(user.name).slice(0, 120));
  const stub = env.LIVE.get(env.LIVE.idFromName(room));
  return stub.fetch(new Request(request.url, { method: 'GET', headers }));
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const path = url.pathname;
    const method = request.method;
    const isApi = path.startsWith('/api/');
    try {
      if ((method === 'GET' || method === 'HEAD') && PUBLIC_FILE.test(path)) return serveStatic(request, path);
      // Server-to-server, read-only, no personal data: Yondr Ops' deep check with a shared token.
      if (method === 'GET' && path === '/api/ops/health') return await opsHealth(request, env);

      const user = await currentUser(request, env).catch(() => null);

      // The staging twin's tools (test sign-in, reset, sample data). A plain 404 in production.
      if (path === '/__staging' || path.startsWith('/__staging/')) {
        if (isStaging(env)) await ensureSchema(env.DB);
        return await stagingRoute(request, env, url, user ? user.email : null);
      }

      if (!user) {
        if (!isApi && (method === 'GET' || method === 'HEAD')) return new Response(null, { status: 302, headers: { location: loginUrl(request), 'cache-control': 'no-store' } });
        return json({ error: 'Please sign in with your Yondr Google account.' }, 401);
      }

      if (isApi) {
        await ensureSchemaSoft(env.DB);
        user.role = await roleOf(env, user.email);
        const room = LIVE_ROUTE.exec(path);
        if (room && method === 'GET') return await live(request, env, user, room[1]);
        const problem = csrfProblem(request, env);
        if (problem) return json({ error: problem }, 403);
        // Reads only read, so a passing D1 or R2 hiccup is tried again (3 tries, src/util.js). Changes run once.
        const read = method === 'GET' || method === 'HEAD';
        return await (read ? retry(() => handleApi(request, env, ctx, user), { label: `${method} ${path}` }) : handleApi(request, env, ctx, user));
      }
      if (method !== 'GET' && method !== 'HEAD') return json({ error: 'Method not allowed' }, 405);
      // The brand fonts: only here, after the sign-in; never public, never a download (handbook 13 "Brand type").
      if (path.startsWith('/fonts/') && !path.startsWith('/fonts/open/')) return (await serveFont(request, env, { signedIn: true })) || notFound();
      if (path !== '/index.html' && FILES[path]) return serveStatic(request, path);
      if (path === '/index.html' || APP_ROUTE.test(path)) return await serveShell(request, env);
      return notFound();
    } catch (e) {
      console.error('request failed', method, path, e && e.stack);
      return json({ error: 'Something went wrong. Please try again.' }, 500);
    }
  },
};
