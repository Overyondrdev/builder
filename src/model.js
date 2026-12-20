// Checks on decks and templates sent by the browser (docs/MODEL.md). The editor is trusted to build the right shape,
// but the Worker still bounds sizes, strips anything unexpected at the top level and enforces the design locks:
// a person can't move, resize, restyle or delete a template's design elements.
import { HttpError, bad, conflict, forbidden, notFound } from './http.js';

export { HttpError, bad, conflict, forbidden, notFound };
export const MAX_DECK_BYTES = 4_000_000;
export const MAX_SLIDES = 200;


export const newId = (prefix = '', n = 12) => {
  const a = new Uint8Array(n);
  crypto.getRandomValues(a);
  return prefix + [...a].map((b) => 'abcdefghijkmnpqrstuvwxyz23456789'[b % 32]).join('');
};
export const now = () => new Date().toISOString();

const SLIDE_KEYS = ['id', 'source', 'name', 'internal', 'skip', 'notes', 'bg', 'elements', 'rev', 'added', 'blank'];
/** A deck/template body as stored: only known keys, bounded. */
export function cleanDeck(d) {
  if (!d || typeof d !== 'object' || !Array.isArray(d.slides)) throw bad('That isn’t a deck.');
  if (d.slides.length > MAX_SLIDES) throw bad(`A deck can have at most ${MAX_SLIDES} slides.`);
  const out = {
    v: 1,
    size: { w: Number(d.size?.w) || 720, h: Number(d.size?.h) || 405 },
    fonts: Array.isArray(d.fonts) ? d.fonts.slice(0, 20).map(String) : [],
    palette: Array.isArray(d.palette) ? d.palette.slice(0, 24).filter((c) => /^#[0-9A-F]{6}$/i.test(c)) : [],
    fields: Array.isArray(d.fields) ? d.fields.slice(0, 200).map(cleanField) : [],
    slides: d.slides.map(cleanSlide),
    media: d.media && typeof d.media === 'object' ? Object.fromEntries(Object.entries(d.media).slice(0, 2000).map(([k, v]) => [String(k).slice(0, 40), { w: Number(v.w) || 0, h: Number(v.h) || 0, mime: String(v.mime || '').slice(0, 40) }])) : {},
  };
  const size = JSON.stringify(out).length;
  if (size > MAX_DECK_BYTES) throw bad('This deck is too large to save. Remove some slides or tables and try again.');
  return out;
}
export function cleanField(f) {
  return {
    key: String(f.key || '').replace(/[^a-z0-9_]/g, '').slice(0, 60) || 'field',
    label: String(f.label || f.key || 'Field').slice(0, 100),
    type: ['text', 'image', 'logo'].includes(f.type) ? f.type : 'text',
    hint: f.hint ? String(f.hint).slice(0, 200) : '',
    sample: f.sample ? String(f.sample).slice(0, 200) : '',
    ...(f.multiline ? { multiline: true } : {}),
  };
}
export function cleanSlide(s) {
  if (!s || typeof s !== 'object' || !Array.isArray(s.elements)) throw bad('A slide is damaged.');
  const o = {};
  for (const k of SLIDE_KEYS) if (s[k] !== undefined) o[k] = s[k];
  o.id = String(o.id || newId('s', 8)).slice(0, 40);
  o.name = String(o.name || '').slice(0, 120);
  o.notes = String(o.notes || '').slice(0, 20000);
  o.internal = !!o.internal;
  o.skip = !!o.skip;
  if (o.blank !== undefined) { if (o.blank === 'light' || o.blank === 'dark') o.bg = { color: /^#[0-9A-F]{6}$/i.test(o.bg?.color || '') ? o.bg.color : o.blank === 'dark' ? '#1E1E1E' : '#F5F6EE' }; else delete o.blank; }
  if (o.elements.length > 400) throw bad('A slide has too many items.');
  return o;
}

/**
 * Apply the design locks: compare an edited slide with the template slide it came from. Design elements must keep
 * their geometry and styling (their text may change); missing design elements are put back.
 */
export function enforceDesign(slide, templateSlide, saved = null) {
  if (!templateSlide) return slide;
  // Every element that comes from the template keeps its place and style (brand protection, owner 20 Dec 2026):
  // only its words change. People add pictures, tables and charts, never free text boxes over the design; a text box
  // already saved in the deck before this rule is kept.
  const tEls = new Map(templateSlide.elements.map((e) => [e.id, e]));
  const had = new Set((saved?.elements || []).map((e) => e.id));
  const seen = new Set();
  const out = [];
  for (const el of slide.elements) {
    const t = tEls.get(el.id);
    if (!t) { if (el.type === 'text' && !had.has(el.id)) continue; out.push({ ...el, design: false }); continue; }
    if (seen.has(el.id)) continue;
    seen.add(el.id);
    // Geometry and style from the template; only text content (run text) may differ.
    const keep = { ...t };
    if (t.text && el.text) keep.text = mergeText(t.text, el.text);
    if (t.type === 'table' && el.type === 'table') keep.rows = t.rows.map((r, ri) => ({ ...r, cells: r.cells.map((c, ci) => (c.text && el.rows?.[ri]?.cells?.[ci]?.text ? { ...c, text: mergeText(c.text, el.rows[ri].cells[ci].text) } : c)) }));
    out.push(keep);
  }
  // Put back template elements that were removed, at their original depth.
  templateSlide.elements.forEach((t, i) => { if (!seen.has(t.id)) out.splice(Math.min(i, out.length), 0, t); });
  return { ...slide, elements: out, bg: templateSlide.bg };
}
/** Keep the template's paragraph/run styling; take the edited text (and field markers). */
function mergeText(tpl, edited) {
  const base = tpl.paras[0]?.runs[0] || {};
  return {
    ...tpl,
    paras: (edited.paras || []).slice(0, 200).map((p, i) => {
      const tp = tpl.paras[Math.min(i, tpl.paras.length - 1)] || tpl.paras[0];
      return {
        ...tp,
        runs: (p.runs || []).slice(0, 400).map((r, j) => {
          const tr = tp?.runs[Math.min(j, tp.runs.length - 1)] || base;
          return { ...tr, t: String(r.t ?? '').slice(0, 5000), ...(r.field ? { field: String(r.field).slice(0, 60) } : { field: undefined }), ...(r.br ? { br: true } : {}), bold: r.bold ?? tr.bold, italic: r.italic ?? tr.italic };
        }),
      };
    }),
  };
}

/** Fields used on the slides that will be shown (not internal, not skipped). */
export function fieldsInUse(deck) {
  const used = new Set();
  const visit = (text) => text?.paras?.forEach((p) => p.runs.forEach((r) => r.field && used.add(r.field)));
  for (const s of deck.slides) {
    if (s.internal || s.skip) continue;
    for (const el of s.elements) {
      visit(el.text);
      if (el.type === 'image' && el.field) used.add(el.field);
      if (el.type === 'table') el.rows.forEach((r) => r.cells.forEach((c) => visit(c.text)));
    }
  }
  return used;
}
export function missingFields(deck, values = {}) {
  const missing = [];
  for (const key of fieldsInUse(deck)) {
    const v = values[key];
    const ok = typeof v === 'string' ? v.trim() !== '' : v && v.media;
    if (!ok) missing.push(key);
  }
  return missing;
}
