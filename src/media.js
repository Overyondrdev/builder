// Pictures: template images (uploaded with a template), pictures inserted from the Asset Library (copied here when
// inserted, so a deck never changes when the library does), and people's own logos in their profiles.
//   POST /api/media   body = the image bytes; Content-Type image/png|jpeg|webp|gif|svg+xml; ?w=&h=  → { id }
//   GET  /media/:id   the bytes (signed in; ids are random and unguessable; immutable)
import { bad, newId, notFound, now } from './model.js';

const TYPES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/svg+xml']);
export const MAX_MEDIA_BYTES = 15 * 1024 * 1024;

export async function uploadMedia(env, user, request, url) {
  const type = (request.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
  if (!TYPES.has(type)) throw bad('Upload a PNG, JPEG, WebP, GIF or SVG picture.');
  const len = Number(request.headers.get('content-length') || 0);
  if (len > MAX_MEDIA_BYTES) throw bad('That picture is too large (15 MB at most).');
  const bytes = new Uint8Array(await request.arrayBuffer());
  if (bytes.length > MAX_MEDIA_BYTES) throw bad('That picture is too large (15 MB at most).');
  if (!bytes.length) throw bad('The picture is empty.');
  if (type === 'image/svg+xml' && /<script|on\w+\s*=|javascript:/i.test(new TextDecoder().decode(bytes))) throw bad('That SVG has scripts in it; export it again without them.');
  const id = newId('m', 14);
  await env.FILES.put(`media/${id}`, bytes, { httpMetadata: { contentType: type } });
  const w = Math.min(100000, Number(url.searchParams.get('w')) || 0), h = Math.min(100000, Number(url.searchParams.get('h')) || 0);
  await env.DB.prepare('INSERT INTO media (id, mime, w, h, bytes, source, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .bind(id, type, w, h, bytes.length, String(url.searchParams.get('source') || 'upload').slice(0, 80), user.email, now()).run();
  return { id, mime: type, w, h };
}

export async function serveMedia(env, id) {
  if (!/^[a-z0-9_-]{2,40}$/i.test(id)) throw notFound();
  const o = await env.FILES.get(`media/${id}`);
  if (!o) throw notFound();
  const type = o.httpMetadata?.contentType || 'application/octet-stream';
  return new Response(o.body, {
    headers: {
      'content-type': type, 'cache-control': 'private, max-age=31536000, immutable', 'x-content-type-options': 'nosniff',
      'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox", 'cross-origin-resource-policy': 'same-origin',
    },
  });
}
