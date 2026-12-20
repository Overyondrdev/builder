// The picture library is the Yondr Asset Library (assets.overyondrdev.com). This Worker asks it AS THE PERSON over the
// ASSETS service binding: only their yondr_session cookie is forwarded, so they see exactly the published pictures the
// library would show them. Nothing is cached across people. When a picture is inserted into a slide it is copied into
// this tool's storage (src/media.js), so a deck never changes or breaks if the library does.
import { bad, HttpError, newId, notFound, now } from './model.js';

const PICTURE_TYPES = new Set(['photo', 'photography', 'image', 'illustration', 'logo', 'icon', 'graphic', 'social']);

function asPerson(request, env, path) {
  const base = env.ASSETS_URL || 'https://assets.overyondrdev.com';
  const cookie = (request.headers.get('cookie') || '').split(/;\s*/).filter((c) => /^yondr_session=|^dev_as=|^yondr_test_session=/.test(c)).join('; ');
  return env.ASSETS.fetch(new Request(`${base}${path}`, { headers: { cookie, accept: 'application/json, image/*' } }));
}

/** Published pictures the person may use. ?q= filters by title/tag; ?type= photo | logo | all. */
export async function listLibrary(request, env, url) {
  if (!env.ASSETS) throw new HttpError(503, 'The picture library isn’t connected.');
  const res = await asPerson(request, env, '/api/catalog');
  if (res.status === 401) throw new HttpError(401, 'Sign in again to use the picture library.');
  if (!res.ok) throw new HttpError(502, 'The picture library didn’t answer. Try again in a moment.');
  const data = await res.json();
  const q = String(url.searchParams.get('q') || '').trim().toLowerCase();
  const type = String(url.searchParams.get('type') || 'photo');
  const items = (data.assets || [])
    .filter((a) => a.status === 'published' || a.status == null)
    .filter((a) => !a.expired)
    .filter((a) => (type === 'all' ? PICTURE_TYPES.has(String(a.type)) : type === 'logo' ? /logo|icon/.test(String(a.type)) : /photo|image|illustration|graphic|social/.test(String(a.type))))
    .filter((a) => !q || `${a.title} ${(a.tags || []).join(' ')} ${a.description || ''}`.toLowerCase().includes(q))
    .slice(0, 300)
    .map((a) => ({ id: a.id, title: a.title, type: a.type, tags: (a.tags || []).slice(0, 8), w: a.width || a.meta?.width || null, h: a.height || a.meta?.height || null, minors: !!a.contains_minors, thumb: `/api/library/thumb/${encodeURIComponent(a.id)}` }));
  return { items, total: items.length, library: env.ASSETS_URL || 'https://assets.overyondrdev.com' };
}

/** A library thumbnail, fetched as the person. */
export async function libraryThumb(request, env, id) {
  if (!/^[a-z0-9_-]{2,60}$/i.test(id)) throw notFound();
  const res = await asPerson(request, env, `/files/a/${encodeURIComponent(id)}/thumb`);
  if (!res.ok) throw notFound();
  return new Response(res.body, { headers: { 'content-type': res.headers.get('content-type') || 'image/jpeg', 'cache-control': 'private, max-age=3600', 'x-content-type-options': 'nosniff' } });
}

/** Copy a library picture into this tool (its web preview: big enough for a slide). → { id, mime, w, h, title } */
export async function importFromLibrary(request, env, user, b) {
  const id = String(b.asset_id || '');
  if (!/^[a-z0-9_-]{2,60}$/i.test(id)) throw bad('Pick a picture from the library.');
  let res = await asPerson(request, env, `/files/a/${encodeURIComponent(id)}/preview`);
  if (!res.ok) res = await asPerson(request, env, `/files/a/${encodeURIComponent(id)}/thumb`);
  if (!res.ok) throw new HttpError(404, 'That picture isn’t available to you in the library.');
  const type = (res.headers.get('content-type') || 'image/jpeg').split(';')[0];
  if (!/^image\/(png|jpeg|webp|gif|svg\+xml)$/.test(type)) throw bad('That library item isn’t a picture that can go on a slide.');
  const bytes = new Uint8Array(await res.arrayBuffer());
  const mid = newId('m', 14);
  await env.FILES.put(`media/${mid}`, bytes, { httpMetadata: { contentType: type } });
  const w = Number(b.w) || 0, h = Number(b.h) || 0;
  await env.DB.prepare('INSERT INTO media (id, mime, w, h, bytes, source, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .bind(mid, type, w, h, bytes.length, `library:${id}`, user.email, now()).run();
  return { id: mid, mime: type, w, h, source: id };
}
