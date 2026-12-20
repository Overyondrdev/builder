// Templates (uploaded by admins), decks (each person's copy, shared with colleagues), sharing, copies, profiles,
// presence and the field check before export/present. Slide JSON lives in R2; the index and permissions in D1.
//   R2  templates/<id>/v<version>.json   a template's deck body, one file per published version
//       decks/<id>/current.json           a deck's body
//       decks/<id>/history/<iso>.json     snapshots (at most one per 10 minutes of editing)
//       media/<mediaId>                   pictures (see src/media.js)
import { HttpError, bad, cleanDeck, cleanField, conflict, enforceDesign, forbidden, missingFields, newId, notFound, now } from './model.js';
import { logEvent } from './events.js';

const isAdmin = (user) => user.role === 'owner' || user.role === 'admin';
const parse = (s, d) => { try { return s ? JSON.parse(s) : d; } catch { return d; } };

async function getJson(env, key) {
  const o = await env.FILES.get(key);
  return o ? JSON.parse(new TextDecoder().decode(await o.arrayBuffer())) : null;
}
const putJson = (env, key, value) => env.FILES.put(key, JSON.stringify(value), { httpMetadata: { contentType: 'application/json' } });

// ------------------------------------------------------------------ templates

export async function listTemplates(env, user) {
  const where = isAdmin(user) ? "status != 'archived'" : "status = 'published'";
  const { results } = await env.DB.prepare(`SELECT * FROM templates WHERE ${where} ORDER BY updated_at DESC`).all();
  const used = new Map((await env.DB.prepare('SELECT template_id, COUNT(*) AS n FROM decks WHERE trashed_at IS NULL GROUP BY template_id').all()).results.map((r) => [r.template_id, r.n]));
  return results.map((t) => ({ ...t, decks: used.get(t.id) || 0 }));
}

export async function getTemplate(env, user, id) {
  const t = await env.DB.prepare('SELECT * FROM templates WHERE id = ?').bind(id).first();
  if (!t || (t.status !== 'published' && !isAdmin(user))) throw notFound('That template doesn’t exist.');
  if (t.conversion === 'pending') throw new HttpError(409, 'This template is still being made editable from its PDF.', { pending: true });
  const body = await getJson(env, `templates/${id}/v${t.version}.json`);
  if (!body) throw notFound('That template’s slides are missing.');
  return { template: t, deck: body };
}

/** An admin uploads a converted deck (the browser converts the .pptx and uploads its pictures first). */
export async function createTemplate(env, user, b) {
  if (!isAdmin(user)) throw forbidden('Only template managers can add templates.');
  const deck = cleanDeck(b.deck);
  const id = newId('t', 10);
  const name = String(b.name || 'Untitled template').trim().slice(0, 120);
  await putJson(env, `templates/${id}/v1.json`, deck);
  const ts = now();
  await env.DB.prepare(`INSERT INTO templates (id, name, description, vertical, status, version, slide_count, field_count, source_name, created_by, created_at, updated_by, updated_at)
    VALUES (?, ?, ?, ?, 'draft', 1, ?, ?, ?, ?, ?, ?, ?)`).bind(id, name, String(b.description || '').slice(0, 500), String(b.vertical || '').slice(0, 40), deck.slides.length, deck.fields.length, String(b.source_name || '').slice(0, 200), user.email, ts, user.email, ts).run();
  await claimMedia(env, Object.keys(deck.media), 'template', id);
  await audit(env, user, 'template.create', id, { name, slides: deck.slides.length });
  return { id };
}

/**
 * An owner or template manager uploads a master deck as a PDF (body = the file, up to 95 MB). A PDF holds no text
 * boxes, so it can't be converted in the browser: it waits (conversion 'pending') until it's converted into a locked
 * design layer per slide plus editable text where the PDF had it (README "Templates from a PDF"), then reviewed.
 */
export async function uploadTemplateSource(env, user, request, url) {
  if (!isAdmin(user)) throw forbidden('Only template managers can add templates.');
  const type = (request.headers.get('content-type') || '').split(';')[0].trim();
  if (type !== 'application/pdf') throw bad('Upload the deck as a PDF here (PowerPoint files are converted in your browser instead).');
  const len = Number(request.headers.get('content-length') || 0);
  if (!len) throw bad('The file is empty.');
  if (len > 95 * 1024 * 1024) throw bad('That PDF is larger than 95 MB. Export it with smaller images and try again.');
  const id = newId('t', 10);
  const key = `sources/${id}.pdf`;
  await env.FILES.put(key, request.body, { httpMetadata: { contentType: 'application/pdf' } });
  const name = String(url.searchParams.get('name') || 'Untitled template').trim().slice(0, 120);
  const ts = now();
  await env.DB.prepare(`INSERT INTO templates (id, name, description, vertical, status, version, slide_count, field_count, source_name, created_by, created_at, updated_by, updated_at, source_key, conversion)
    VALUES (?, ?, '', '', 'draft', 0, 0, 0, ?, ?, ?, ?, ?, ?, 'pending')`).bind(id, name, String(url.searchParams.get('file') || '').slice(0, 200), user.email, ts, user.email, ts, key).run();
  await audit(env, user, 'template.upload_pdf', id, { name, bytes: len });
  return { id, pending: true };
}

/** Change a template: details, its fields (labels, types, merges), slide flags, or a whole new body (new version). */
export async function updateTemplate(env, user, id, b) {
  if (!isAdmin(user)) throw forbidden();
  const t = await env.DB.prepare('SELECT * FROM templates WHERE id = ?').bind(id).first();
  if (!t) throw notFound();
  let version = t.version;
  let deck = null;
  if (b.deck || b.fields || b.slides || b.merge) {
    deck = b.deck ? cleanDeck(b.deck) : await getJson(env, `templates/${id}/v${t.version}.json`);
    if (b.fields) deck.fields = b.fields.map(cleanField);
    if (b.merge) for (const [from, to] of Object.entries(b.merge)) renameField(deck, from, to);
    if (b.slides) for (const s of deck.slides) { const f = b.slides[s.id]; if (f) { if ('internal' in f) s.internal = !!f.internal; if ('skip' in f) s.skip = !!f.skip; if (f.name) s.name = String(f.name).slice(0, 120); } }
    // Fields no slide uses any more are dropped.
    const used = new Set();
    const visit = (text) => text?.paras?.forEach((p) => p.runs.forEach((r) => r.field && used.add(r.field)));
    deck.slides.forEach((s) => s.elements.forEach((el) => { visit(el.text); if (el.field) used.add(el.field); el.rows?.forEach((r) => r.cells.forEach((c) => visit(c.text))); }));
    deck.fields = deck.fields.filter((f) => used.has(f.key));
    version = t.version + 1;
    await putJson(env, `templates/${id}/v${version}.json`, deck);
    await claimMedia(env, Object.keys(deck.media), 'template', id);
  }
  await env.DB.prepare('UPDATE templates SET name = ?, description = ?, vertical = ?, version = ?, slide_count = ?, field_count = ?, updated_by = ?, updated_at = ? WHERE id = ?')
    .bind(b.name != null ? String(b.name).slice(0, 120) : t.name, b.description != null ? String(b.description).slice(0, 500) : t.description, b.vertical != null ? String(b.vertical).slice(0, 40) : t.vertical,
      version, deck ? deck.slides.length : t.slide_count, deck ? deck.fields.length : t.field_count, user.email, now(), id).run();
  await audit(env, user, 'template.update', id, { version });
  return { id, version };
}
function renameField(deck, from, to) {
  const visit = (text) => text?.paras?.forEach((p) => p.runs.forEach((r) => { if (r.field === from) r.field = to; }));
  deck.slides.forEach((s) => s.elements.forEach((el) => { visit(el.text); if (el.field === from) el.field = to; el.rows?.forEach((r) => r.cells.forEach((c) => visit(c.text))); }));
  deck.fields = deck.fields.filter((f) => f.key !== from);
}

export async function setTemplateStatus(env, user, id, status) {
  if (!isAdmin(user)) throw forbidden();
  if (!['draft', 'published', 'archived'].includes(status)) throw bad('Unknown status.');
  const t = await env.DB.prepare('SELECT id FROM templates WHERE id = ?').bind(id).first();
  if (!t) throw notFound();
  await env.DB.prepare(`UPDATE templates SET status = ?, ${status === 'published' ? 'published_at = ?,' : ''} updated_by = ?, updated_at = ? WHERE id = ?`)
    .bind(...(status === 'published' ? [status, now(), user.email, now(), id] : [status, user.email, now(), id])).run();
  await audit(env, user, `template.${status}`, id, {});
  return { id, status };
}

// ------------------------------------------------------------------ decks: access

/** The person's role on a deck: 'owner' | 'edit' | 'view' | null. Admins can view every deck (support, insights). */
export async function deckRole(env, user, deck) {
  if (!deck || deck.trashed_at && deck.owner_email !== user.email) return null;
  if (deck.owner_email === user.email) return 'owner';
  const s = await env.DB.prepare('SELECT role FROM deck_shares WHERE deck_id = ? AND email = ?').bind(deck.id, user.email).first();
  if (s) return s.role;
  return isAdmin(user) ? 'view' : null;
}
async function loadDeckRow(env, user, id, need = 'view') {
  const d = await env.DB.prepare('SELECT * FROM decks WHERE id = ?').bind(id).first();
  const role = await deckRole(env, user, d);
  if (!role) throw notFound('That deck doesn’t exist, or it hasn’t been shared with you.');
  if (need === 'edit' && role === 'view') throw forbidden('You can view this deck but not edit it. Make a copy to edit your own.');
  if (need === 'owner' && role !== 'owner') throw forbidden('Only the deck’s owner can do that.');
  return { row: d, role };
}

export async function listDecks(env, user) {
  const mine = (await env.DB.prepare('SELECT d.*, t.name AS template_name FROM decks d LEFT JOIN templates t ON t.id = d.template_id WHERE d.owner_email = ? ORDER BY d.trashed_at IS NOT NULL, d.updated_at DESC').bind(user.email).all()).results;
  const shared = (await env.DB.prepare('SELECT d.*, t.name AS template_name, s.role AS my_role FROM deck_shares s JOIN decks d ON d.id = s.deck_id LEFT JOIN templates t ON t.id = d.template_id WHERE s.email = ? AND d.trashed_at IS NULL ORDER BY d.updated_at DESC').bind(user.email).all()).results;
  const ids = [...mine, ...shared].map((d) => d.id);
  const shares = new Map();
  for (let i = 0; i < ids.length; i += 80) {
    const chunk = ids.slice(i, i + 80);
    if (!chunk.length) break;
    for (const r of (await env.DB.prepare(`SELECT deck_id, email, role FROM deck_shares WHERE deck_id IN (${chunk.map(() => '?').join(',')})`).bind(...chunk).all()).results) (shares.get(r.deck_id) || shares.set(r.deck_id, []).get(r.deck_id)).push({ email: r.email, role: r.role });
  }
  const shape = (d, role) => ({ id: d.id, title: d.title, owner: d.owner_email, template_id: d.template_id, template_name: d.template_name, role, updated_at: d.updated_at, updated_by: d.updated_by, created_at: d.created_at, trashed_at: d.trashed_at, last_exported_at: d.last_exported_at, shares: shares.get(d.id) || [] });
  return { mine: mine.map((d) => shape(d, 'owner')), shared: shared.map((d) => shape(d, d.my_role)) };
}

// ------------------------------------------------------------------ decks: create, read, save

/** A new deck from a template: every slide copied (rep-only slides kept but internal), values from a profile or typed. */
export async function createDeck(env, user, b) {
  const { template, deck: tpl } = await getTemplate(env, user, String(b.template_id || ''));
  if (template.status !== 'published' && !isAdmin(user)) throw notFound();
  let values = {};
  let profileId = null;
  if (b.profile_id) {
    const p = await env.DB.prepare('SELECT * FROM profiles WHERE id = ? AND owner_email = ? AND trashed_at IS NULL').bind(b.profile_id, user.email).first();
    if (p) { values = parse(p.values_json, {}); profileId = p.id; }
  }
  if (b.values && typeof b.values === 'object') values = { ...values, ...cleanValues(b.values) };
  const id = newId('d', 10);
  const body = { ...tpl, slides: tpl.slides.map((s) => ({ ...s, source: s.source || s.id, rev: 1 })) };
  await putJson(env, `decks/${id}/current.json`, body);
  const ts = now();
  const who = [values.school_district_name, values.school, values.district_name_1].find((v) => typeof v === 'string' && v.trim());
  const title = String(b.title || `${template.name}${who ? ` · ${who}` : ''}`).trim().slice(0, 140);
  await env.DB.prepare(`INSERT INTO decks (id, owner_email, title, template_id, template_version, profile_id, values_json, version, created_at, updated_at, updated_by)
    VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`).bind(id, user.email, title, template.id, template.version, profileId, JSON.stringify(values), ts, ts, user.email).run();
  await logEvent(env, { email: user.email, deck_id: id, template_id: template.id, kind: 'deck.create', detail: { profile: !!profileId, fields_filled: Object.keys(values).length } });
  return { id };
}

export async function getDeck(env, user, id) {
  const { row, role } = await loadDeckRow(env, user, id);
  const body = await getJson(env, `decks/${id}/current.json`);
  if (!body) throw notFound('This deck’s slides are missing.');
  const shares = (await env.DB.prepare('SELECT email, role, added_by, added_at FROM deck_shares WHERE deck_id = ? ORDER BY added_at').bind(id).all()).results;
  const outcome = await env.DB.prepare('SELECT * FROM deck_outcomes WHERE deck_id = ?').bind(id).first();
  const presence = await presenceOf(env, id, user.email);
  return {
    meta: { id, title: row.title, owner: row.owner_email, template_id: row.template_id, template_version: row.template_version, version: row.version, updated_at: row.updated_at, updated_by: row.updated_by, created_at: row.created_at, trashed_at: row.trashed_at, last_exported_at: row.last_exported_at, copied_from: row.copied_from, profile_id: row.profile_id },
    role, deck: body, values: parse(row.values_json, {}), shares, outcome: outcome || null, presence,
  };
}

const cleanValues = (v) => Object.fromEntries(Object.entries(v).slice(0, 300).map(([k, x]) => [String(k).replace(/[^a-z0-9_]/g, '').slice(0, 60),
  typeof x === 'string' ? x.slice(0, 2000) : x && typeof x === 'object' && x.media ? { media: String(x.media).slice(0, 40), w: Number(x.w) || 0, h: Number(x.h) || 0 } : '']).filter(([k]) => k));

/**
 * Save changes. body = { base: version, title?, values?, order?: [slideId], slides?: { [id]: slide | null }, events?: [...] }.
 * Slides carry `rev`; a slide someone else changed since the editor loaded it comes back as a conflict (nothing of it
 * is written), everything else is applied. Design locks are enforced against the template.
 */
export async function saveDeck(env, user, id, b) {
  const { row } = await loadDeckRow(env, user, id, 'edit');
  if (row.trashed_at) throw bad('This deck is in the trash. Restore it to edit.');
  const body = await getJson(env, `decks/${id}/current.json`);
  const tplRow = await env.DB.prepare('SELECT version FROM templates WHERE id = ?').bind(row.template_id).first();
  const tpl = tplRow ? await getJson(env, `templates/${row.template_id}/v${row.template_version}.json`) : null;
  const tplSlides = new Map((tpl?.slides || []).map((s) => [s.id, s]));
  const conflicts = [];
  const slides = new Map(body.slides.map((s) => [s.id, s]));
  if (b.slides && typeof b.slides === 'object') {
    const incoming = Object.entries(b.slides).slice(0, 400);
    for (const [sid, s] of incoming) {
      const cur = slides.get(sid);
      if (s === null) { if (cur) slides.delete(sid); continue; }
      const clean = cleanDeck({ slides: [s] }).slides[0];
      if (cur && Number(s.rev || 0) !== Number(cur.rev || 0)) { conflicts.push({ id: sid, theirs: cur }); continue; }
      const tplSlide = tplSlides.get(clean.source || sid);
      // A slide that isn't from the template can't borrow the template's artwork as its background (it would be an
      // unlocked copy of a designed page).
      if (!tplSlide && clean.bg?.image && tpl?.media?.[clean.bg.image.media]) clean.bg = { color: clean.bg.color || '#FFFFFF' };
      const locked = enforceDesign(clean, tplSlide, cur);
      locked.rev = (cur?.rev || 0) + 1;
      slides.set(sid, locked);
    }
  }
  let order = body.slides.map((s) => s.id);
  if (Array.isArray(b.order)) order = b.order.filter((sid) => slides.has(sid));
  for (const sid of slides.keys()) if (!order.includes(sid)) order.push(sid);
  const next = { ...body, slides: order.map((sid) => slides.get(sid)) };
  if (b.media && typeof b.media === 'object') for (const [k, v] of Object.entries(b.media).slice(0, 200)) next.media[k] = { w: Number(v.w) || 0, h: Number(v.h) || 0, mime: String(v.mime || '').slice(0, 40) };
  if (next.slides.length > 200) throw bad('A deck can have at most 200 slides.');
  const checked = cleanDeck(next);
  for (const s of checked.slides) { const src = next.slides.find((x) => x.id === s.id); s.rev = src.rev || 1; }
  const values = b.values ? { ...parse(row.values_json, {}), ...cleanValues(b.values) } : parse(row.values_json, {});
  const title = b.title != null ? String(b.title).trim().slice(0, 140) || row.title : row.title;
  const version = row.version + 1;
  await putJson(env, `decks/${id}/current.json`, checked);
  // Snapshot for history (at most one every 10 minutes).
  const last = await env.FILES.list({ prefix: `decks/${id}/history/`, limit: 1000 });
  const newest = last.objects.map((o) => o.key).sort().pop();
  if (!newest || Date.now() - Date.parse(newest.split('/').pop().replace('.json', '')) > 10 * 60 * 1000) await putJson(env, `decks/${id}/history/${now()}.json`, { ...checked, values, title, by: user.email });
  await env.DB.prepare('UPDATE decks SET title = ?, values_json = ?, version = ?, updated_at = ?, updated_by = ? WHERE id = ?').bind(title, JSON.stringify(values), version, now(), user.email, id).run();
  if (b.media) await claimMedia(env, Object.keys(b.media), 'deck', id);
  for (const ev of (Array.isArray(b.events) ? b.events.slice(0, 100) : [])) await logEvent(env, { email: user.email, deck_id: id, template_id: row.template_id, kind: String(ev.kind || 'edit').slice(0, 40), slide_source: ev.slide ? String(ev.slide).slice(0, 40) : null, element: ev.element ? String(ev.element).slice(0, 40) : null, detail: ev.detail || null });
  return { version, conflicts, slides: conflicts.length ? undefined : undefined, revs: Object.fromEntries(checked.slides.map((s) => [s.id, s.rev])) };
}

/** What changed since `since` (for collaborators' editors), plus who else is here. */
export async function deckState(env, user, id, since) {
  const { row } = await loadDeckRow(env, user, id);
  const presence = await presenceOf(env, id, user.email);
  if (Number(since) >= row.version) return { version: row.version, presence };
  const body = await getJson(env, `decks/${id}/current.json`);
  return { version: row.version, updated_by: row.updated_by, title: row.title, values: parse(row.values_json, {}), order: body.slides.map((s) => s.id), revs: Object.fromEntries(body.slides.map((s) => [s.id, s.rev || 1])), slides: body.slides, media: body.media, presence };
}

export async function setPresence(env, user, id, b) {
  await loadDeckRow(env, user, id);
  await env.DB.prepare('INSERT INTO presence (deck_id, email, at, slide) VALUES (?, ?, ?, ?) ON CONFLICT(deck_id, email) DO UPDATE SET at = excluded.at, slide = excluded.slide')
    .bind(id, user.email, now(), b.slide ? String(b.slide).slice(0, 40) : null).run();
  return { presence: await presenceOf(env, id, user.email) };
}
async function presenceOf(env, id, me) {
  const cutoff = new Date(Date.now() - 45 * 1000).toISOString();
  return (await env.DB.prepare('SELECT email, slide, at FROM presence WHERE deck_id = ? AND at > ? AND email != ?').bind(id, cutoff, me).all()).results;
}

// ------------------------------------------------------------------ copy, trash, share

export async function copyDeck(env, user, id, b = {}) {
  const { row } = await loadDeckRow(env, user, id);
  const body = await getJson(env, `decks/${id}/current.json`);
  const nid = newId('d', 10);
  await putJson(env, `decks/${nid}/current.json`, { ...body, slides: body.slides.map((s) => ({ ...s, rev: 1 })) });
  const ts = now();
  const title = String(b.title || `Copy of ${row.title}`).slice(0, 140);
  await env.DB.prepare(`INSERT INTO decks (id, owner_email, title, template_id, template_version, profile_id, values_json, version, created_at, updated_at, updated_by, copied_from)
    VALUES (?, ?, ?, ?, ?, NULL, ?, 1, ?, ?, ?, ?)`).bind(nid, user.email, title, row.template_id, row.template_version, row.owner_email === user.email ? row.values_json : row.values_json, ts, ts, user.email, id).run();
  await logEvent(env, { email: user.email, deck_id: nid, template_id: row.template_id, kind: 'deck.copy', detail: { from: id, from_owner_is_me: row.owner_email === user.email } });
  return { id: nid };
}

export async function trashDeck(env, user, id, restore = false) {
  const { row } = await loadDeckRow(env, user, id, 'owner');
  await env.DB.prepare('UPDATE decks SET trashed_at = ?, updated_at = ? WHERE id = ?').bind(restore ? null : now(), now(), id).run();
  await logEvent(env, { email: user.email, deck_id: id, template_id: row.template_id, kind: restore ? 'deck.restore' : 'deck.trash' });
  return { ok: true };
}

const EMAIL_RE = /^[a-z0-9._%+-]+@([a-z0-9.-]+\.[a-z]{2,})$/;
export async function shareDeck(env, user, id, b) {
  const { row } = await loadDeckRow(env, user, id, 'owner');
  const email = String(b.email || '').trim().toLowerCase();
  const m = email.match(EMAIL_RE);
  const domains = String(env.ALLOWED_EMAIL_DOMAINS || 'overyondr.com').split(',').map((d) => d.trim());
  if (!m || !domains.includes(m[1])) throw bad('Share with a Yondr colleague’s @overyondr.com address.');
  if (email === row.owner_email) throw bad('That’s the deck’s owner.');
  if (b.role === null || b.role === 'remove') {
    await env.DB.prepare('DELETE FROM deck_shares WHERE deck_id = ? AND email = ?').bind(id, email).run();
  } else {
    const role = b.role === 'edit' ? 'edit' : 'view';
    await env.DB.prepare('INSERT INTO deck_shares (deck_id, email, role, added_by, added_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(deck_id, email) DO UPDATE SET role = excluded.role')
      .bind(id, email, role, user.email, now()).run();
  }
  await logEvent(env, { email: user.email, deck_id: id, template_id: row.template_id, kind: 'deck.share', detail: { role: b.role || 'view' } });
  return { shares: (await env.DB.prepare('SELECT email, role, added_by, added_at FROM deck_shares WHERE deck_id = ? ORDER BY added_at').bind(id).all()).results };
}

// ------------------------------------------------------------------ export / present gate, outcomes

/**
 * Before an export or a presentation: every customisable area on a slide that will be shown must be filled.
 * Returns { ok, missing: [{ key, label }] }; on ok, records the event.
 */
/** The shown slides that use a field: [{ id, n (position among shown slides), name }]. */
function slidesUsing(deck, key) {
  const out = [];
  let n = 0;
  for (const s of deck.slides) {
    if (s.internal || s.skip) continue;
    n++;
    if (JSON.stringify(s.elements).includes(`"field":${JSON.stringify(key)}`)) out.push({ id: s.id, n, name: s.name || '' });
  }
  return out;
}

export async function gate(env, user, id, kind, b = {}) {
  const { row } = await loadDeckRow(env, user, id);
  const body = await getJson(env, `decks/${id}/current.json`);
  const values = parse(row.values_json, {});
  const missing = missingFields(body, values).map((key) => ({ key, label: body.fields.find((f) => f.key === key)?.label || key, slides: slidesUsing(body, key) }));
  if (missing.length) throw new HttpError(422, `${missing.length === 1 ? 'One detail' : `${missing.length} details`} still to fill in, or leave out the slides that need ${missing.length === 1 ? 'it' : 'them'}.`, { missing });
  if (kind === 'export') await env.DB.prepare('UPDATE decks SET last_exported_at = ? WHERE id = ?').bind(now(), id).run();
  if (kind === 'present') await env.DB.prepare('UPDATE decks SET last_presented_at = ? WHERE id = ?').bind(now(), id).run();
  const shown = body.slides.filter((s) => !s.internal && !s.skip);
  await logEvent(env, { email: user.email, deck_id: id, template_id: row.template_id, kind, detail: { format: b.format || null, slides: shown.length, sources: shown.map((s) => s.source || s.id) } });
  return { ok: true, slides: shown.length };
}

export async function setOutcome(env, user, id, b) {
  const { row } = await loadDeckRow(env, user, id, 'edit');
  const stage = ['open', 'won', 'lost'].includes(b.stage) ? b.stage : 'open';
  await env.DB.prepare(`INSERT INTO deck_outcomes (deck_id, stage, amount, currency, crm_id, closed_at, note, updated_by, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(deck_id) DO UPDATE SET stage = excluded.stage, amount = excluded.amount, currency = excluded.currency, crm_id = excluded.crm_id, closed_at = excluded.closed_at, note = excluded.note, updated_by = excluded.updated_by, updated_at = excluded.updated_at`)
    .bind(id, stage, b.amount != null && b.amount !== '' ? Number(b.amount) || 0 : null, String(b.currency || 'USD').slice(0, 3).toUpperCase(), b.crm_id ? String(b.crm_id).slice(0, 80) : null, b.closed_at ? String(b.closed_at).slice(0, 10) : null, b.note ? String(b.note).slice(0, 1000) : null, user.email, now()).run();
  await logEvent(env, { email: user.email, deck_id: id, template_id: row.template_id, kind: 'deck.outcome', detail: { stage } });
  return { outcome: await env.DB.prepare('SELECT * FROM deck_outcomes WHERE deck_id = ?').bind(id).first() };
}

// ------------------------------------------------------------------ profiles (per person)

export async function listProfiles(env, user) {
  const { results } = await env.DB.prepare('SELECT * FROM profiles WHERE owner_email = ? AND trashed_at IS NULL ORDER BY updated_at DESC').bind(user.email).all();
  return results.map((p) => ({ id: p.id, name: p.name, values: parse(p.values_json, {}), updated_at: p.updated_at }));
}
export async function saveProfile(env, user, id, b) {
  const name = String(b.name || '').trim().slice(0, 120) || 'Untitled profile';
  const values = cleanValues(b.values || {});
  if (id) {
    const p = await env.DB.prepare('SELECT id FROM profiles WHERE id = ? AND owner_email = ? AND trashed_at IS NULL').bind(id, user.email).first();
    if (!p) throw notFound('That profile doesn’t exist.');
    await env.DB.prepare('UPDATE profiles SET name = ?, values_json = ?, updated_at = ? WHERE id = ?').bind(name, JSON.stringify(values), now(), id).run();
  } else {
    id = newId('p', 10);
    await env.DB.prepare('INSERT INTO profiles (id, owner_email, name, values_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)').bind(id, user.email, name, JSON.stringify(values), now(), now()).run();
  }
  const media = Object.values(values).filter((v) => v && v.media).map((v) => v.media);
  if (media.length) await claimMedia(env, media, 'profile', id);
  return { id, name, values };
}
export async function trashProfile(env, user, id) {
  const r = await env.DB.prepare('UPDATE profiles SET trashed_at = ? WHERE id = ? AND owner_email = ? AND trashed_at IS NULL').bind(now(), id, user.email).run();
  if (!r.meta?.changes) throw notFound();
  return { ok: true };
}

// ------------------------------------------------------------------ helpers

async function claimMedia(env, ids, ownerType, ownerId) {
  for (const mid of ids.slice(0, 500)) await env.DB.prepare('UPDATE media SET owner_type = COALESCE(owner_type, ?), owner_id = COALESCE(owner_id, ?) WHERE id = ?').bind(ownerType, ownerId, mid).run();
}
export async function audit(env, user, action, target, detail) {
  await env.DB.prepare('INSERT INTO audit (at, email, action, target, detail) VALUES (?, ?, ?, ?, ?)').bind(now(), user.email, action, target, JSON.stringify(detail || {})).run();
}
export { conflict };
