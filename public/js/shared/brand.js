// The deck's brand kit, worked out from its template, and the brand check (owner, 20 Dec 2026: blank off-white and
// off-black slides with an eyebrow and a headline; add the elements the other slides use; "Brand check" corrects a
// slide to the branding already in place). Pure functions, shared by the editor and the tests.
//
//   brandKit(template)            → { bg: { light, dark }, styles, scale, fonts, margin, palette, text: { light, dark } }
//   blankSlide(kit, tone, size)   → a slide on off-white ('light') or off-black ('dark') with an eyebrow and a headline
//   styledText(kit, style, tone, box, text) → a text element in one of the deck's styles, coloured for the background
//   brandCheck(slide, kit, deck, isLocked) → { slide, fixes: [string] }: fonts, sizes, weights, colours (readable on the
//                                   background), margins and overlaps; template content (isLocked) is never touched

import { roles } from './infographics.js';
// The Yondr wordmark (public/brand/yondr-*.svg), as a path in 0..1 coordinates (864 × 203.54) for shape elements.
export const YONDR_PATH = 'M0.55051 0.48944L0.47865 0.01921L0.4135 0.01921L0.4135 0.39997C0.40309 0.16306 0.35574 0 0.2937 0C0.25117 0 0.21553 0.07669 0.19397 0.20129L0.21648 0.01921L0.14313 0.01921L0.10824 0.35403L0.07336 0.01921L0 0.01921L0.07564 0.63113L0.07564 0.98069L0.14083 0.98069L0.14083 0.63113L0.17851 0.32642C0.17413 0.37978 0.17177 0.43805 0.17177 0.49995C0.17177 0.78982 0.22329 1 0.29372 1C0.35574 1 0.4031 0.83694 0.41351 0.59998L0.41351 0.98079L0.4787 0.98079L0.4787 0.51081L0.55052 0.98079L0.61572 0.98079L0.61572 0.01921L0.55052 0.01921L0.55052 0.48934L0.55052 0.48934ZM0.2937 0.73902C0.2624 0.73902 0.23958 0.6387 0.23958 0.5C0.23958 0.3613 0.26241 0.26098 0.2937 0.26098C0.325 0.26098 0.34782 0.3613 0.34782 0.5C0.34782 0.6387 0.325 0.73902 0.2937 0.73902ZM0.95497 0.57281C0.97876 0.53297 0.99214 0.44645 0.99214 0.32691C0.99214 0.13879 0.95954 0.01926 0.90836 0.01926L0.82554 0.01926L0.82554 0.40945C0.81655 0.17294 0.77192 0.01926 0.70919 0.01926L0.63133 0.01926L0.63133 0.98079L0.70919 0.98079C0.77193 0.98079 0.81655 0.82706 0.82554 0.5905L0.82554 0.98079L0.89075 0.98079L0.89075 0.67314C0.9188 0.6978 0.93608 0.81183 0.93477 0.98079L0.99997 0.98079C1.00095 0.78849 0.98564 0.64567 0.95499 0.57286L0.95499 0.57286ZM0.70525 0.73902L0.6965 0.73902L0.6965 0.26098L0.70525 0.26098C0.73753 0.26098 0.75938 0.35718 0.75938 0.5C0.75938 0.64282 0.73752 0.73902 0.70525 0.73902ZM0.90388 0.40994L0.89073 0.40994L0.89073 0.24379L0.90388 0.24379C0.91477 0.24379 0.9236 0.28098 0.9236 0.32686C0.9236 0.37275 0.91477 0.40994 0.90388 0.40994L0.90388 0.40994Z';
const WORDMARK_RATIO = 203.54 / 864;

const hex = (c) => String(c || '').toUpperCase();
function rgb(c) { const m = /^#?([0-9a-f]{6})$/i.exec(String(c || '')); if (!m) return [0, 0, 0]; const n = parseInt(m[1], 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; }
export function luminance(c) {
  const [r, g, b] = rgb(c).map((v) => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
export function contrast(a, b) { const x = luminance(a), y = luminance(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); }
const dist = (a, b) => { const p = rgb(a), q = rgb(b); return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]); };
const nearest = (v, list) => list.reduce((best, x) => (Math.abs(x - v) < Math.abs(best - v) ? x : best), list[0]);
const isCaps = (t) => /[A-Z]/.test(t) && t === t.toUpperCase();
const runsOf = (el) => (el.text ? el.text.paras.flatMap((p) => p.runs.filter((r) => !r.br && (r.t || '').trim())) : []);

/** The colour behind an element: the panel of its own infographic under it, else the slide's background. */
export function colorBehind(slide, el, kit) {
  let under = slide.bg?.color && !slide.bg?.image ? hex(slide.bg.color) : hex(kit.bg[toneOf(slide)]);
  if (el?.group) {
    const cx = el.x + el.w / 2, cy = el.y + el.h / 2;
    for (const o of slide.elements) { if (o === el) break; if (o.group === el.group && o.type === 'shape' && o.fill?.color && o.shape !== 'line' && cx >= o.x && cx <= o.x + o.w && cy >= o.y && cy <= o.y + o.h) under = hex(o.fill.color); }
  }
  return under;
}

/**
 * The few text colours a person can pick for words on `under` (owner, 21 Dec 2026: "more simple and not clash or make
 * combos that are unreadable"): the deck's own colours that read at 4.5:1 there (3:1 for large type), without
 * near-duplicates, the main text colour first; at most four.
 */
export function readableColors(kit, palette, under, size = 12) {
  const need = size >= 18 ? 3 : 4.5;
  const tone = luminance(under) < 0.4 ? 'dark' : 'light';
  const out = [];
  for (const c of [kit.text[tone], ...(palette || []).map(hex)]) {
    if (!/^#[0-9A-F]{6}$/.test(hex(c)) || contrast(c, under) < need) continue;
    if (out.some((x) => dist(x, c) < 60)) continue;
    out.push(hex(c));
    if (out.length === 4) break;
  }
  return out.length ? out : [kit.text[tone]];
}

/** Is a template slide dark? Judged by its text: mostly light text means a dark background. */
function toneOf(slide) {
  if (slide.bg?.color && !slide.bg?.image) return luminance(slide.bg.color) < 0.4 ? 'dark' : 'light';
  const runs = slide.elements.flatMap(runsOf);
  if (!runs.length) return 'light';
  const light = runs.filter((r) => luminance(r.color || '#000000') > 0.45).length;
  return light > runs.length / 2 ? 'dark' : 'light';
}

function styleName(s) {
  if (s.caps && s.size <= 12) return 'Label';
  if (s.figure && s.size >= 20) return 'Big figure';
  if (s.size >= 40) return 'Display';
  if (s.size >= 22) return 'Headline';
  if (s.size >= 15) return 'Sub-headline';
  if (s.size <= 9.5) return 'Source note';
  return 'Body';
}

export function brandKit(tpl) {
  const slides = (tpl?.slides || []).filter((s) => !s.internal);
  const palette = (tpl?.palette || []).map(hex).filter(Boolean);
  const byLum = [...palette].sort((a, b) => luminance(a) - luminance(b));
  const dark = byLum.find((c) => luminance(c) < 0.05) || '#1E1E1E';
  let light = [...byLum].reverse().find((c) => luminance(c) > 0.75 && c !== '#FFFFFF') || '#F5F6EE';
  // Clusters of text styles: family, weight, size (1 pt), capitals.
  const clusters = new Map();
  const copyright = {};
  const leftEdges = [];
  const headlineTops = [];
  for (const s of slides) {
    const tone = toneOf(s);
    if (!copyright[tone]) { const c = s.elements.find((e) => e.text && runsOf(e).some((r) => r.t.includes('©'))); if (c) copyright[tone] = JSON.parse(JSON.stringify(c)); }
    const texts = s.elements.filter((e) => e.text && !e.design);
    if (texts.length) leftEdges.push(Math.min(...texts.map((e) => e.x)));
    for (const el of s.elements) {
      for (const r of runsOf(el)) {
        const size = Math.round((r.size || 12) * 2) / 2;
        const weight = r.weight || (r.bold ? 700 : 400);
        const caps = isCaps(r.t);
        const key = `${r.font}|${weight}|${Math.round(size)}|${caps ? 1 : 0}`;
        if (!clusters.has(key)) clusters.set(key, { font: r.font, weight, bold: weight >= 700, size, caps, count: 0, colors: { light: new Map(), dark: new Map() }, sample: r.t.trim().slice(0, 44), figure: /^[\d$%+.,\s→kKmM/-]+$/.test(r.t.trim()) && /\d/.test(r.t) });
        const c = clusters.get(key);
        c.count++;
        const m = c.colors[tone];
        m.set(hex(r.color), (m.get(hex(r.color)) || 0) + 1);
      }
    }
    const heads = s.elements.filter((el) => runsOf(el).some((r) => (r.size || 0) >= 22) && !runsOf(el).every((r) => /^[\d$%+.,\s]+$/.test(r.t)));
    if (heads.length) headlineTops.push(Math.min(...heads.map((el) => el.y)));
  }
  const top = (m) => [...m.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
  const textOn = { dark: light, light: dark };
  let styles = [...clusters.values()].filter((c) => c.count >= 2).sort((a, b) => b.count - a.count).slice(0, 12).map((c) => ({
    font: c.font, weight: c.weight, bold: c.bold, size: c.size, caps: c.caps, figure: c.figure, sample: c.sample, count: c.count,
    color: { light: top(c.colors.light) || null, dark: top(c.colors.dark) || null },
  }));
  // Fill a missing tone's colour from the other tone's choice when it reads well, else the plain text colour.
  for (const s of styles) for (const tone of ['light', 'dark']) {
    const bg = tone === 'light' ? light : dark;
    const other = s.color[tone === 'light' ? 'dark' : 'light'];
    if (!s.color[tone]) s.color[tone] = other && contrast(other, bg) >= 4.5 ? other : textOn[tone];
  }
  // One style per name: the most used.
  const seen = new Set();
  styles = styles.map((s) => ({ ...s, name: styleName(s) })).filter((s) => { if (seen.has(s.name)) return false; seen.add(s.name); return true; })
    .sort((a, b) => b.size - a.size).map((s, i) => ({ ...s, id: `st${i}` }));
  const fonts = [...new Set(styles.map((s) => s.font))];
  const pick = (name) => styles.find((s) => s.name === name);
  const headline = pick('Headline') || pick('Display') || styles[0] || { font: fonts[0] || 'Inter Tight', weight: 500, size: 28, caps: false, color: textOn };
  const body = pick('Body') || styles.find((s) => s.size >= 10 && s.size <= 14) || { font: fonts[fonts.length - 1] || 'Inter Tight', weight: 400, size: 12, color: textOn };
  const label = pick('Label') || { ...body, size: Math.max(8, Math.round(body.size * 0.75)), caps: true, name: 'Label' };
  const median = (a, d) => (a.length ? [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)] : d);
  const W = tpl?.size?.w || 720;
  const mx = Math.max(24, Math.round(median(leftEdges, 48)));
  return {
    bg: { light, dark }, text: textOn, palette, fonts, styles, headline, body, label, copyright,
    headTop: Math.round(median(headlineTops, 64)),
    scale: [...new Set(styles.map((s) => s.size))].sort((a, b) => a - b),
    weights: Object.fromEntries(fonts.map((f) => [f, [...new Set(styles.filter((s) => s.font === f).map((s) => s.weight))].sort()])),
    margin: { x: mx, right: W - mx, top: Math.max(20, Math.round(median(headlineTops, 64) - label.size * 1.5 - 8)) },
  };
}

const para = (runs, align = 'l') => ({ align, level: 0, bullet: null, marL: 0, indent: 0, lineHeight: 1, spaceBefore: 0, spaceAfter: 0, runs });
const uid = (p) => p + Math.random().toString(36).slice(2, 9);

/** A text element in a brand style, coloured for the slide's background. box: { x, y, w, h }. */
export function styledText(kit, style, tone, box, text, extra = {}) {
  let color = style.color?.[tone] || kit.text[tone];
  const need = style.size >= 18 ? 3 : 4.5;
  if (kit.bg?.[tone] && contrast(color, kit.bg[tone]) < need) color = kit.text[tone]; // readable on this background, as Brand check wants
  const t = style.caps ? String(text).toUpperCase() : String(text);
  return {
    id: uid('e'), type: 'text', x: box.x, y: box.y, w: box.w, h: box.h, rot: 0, alpha: 1, design: false, ...extra,
    text: { anchor: 't', inset: [0, 0, 0, 0], wrap: true, fit: 'none', paras: [para([{ t, ph: t, font: style.font, size: style.size, bold: style.weight >= 700, italic: false, color, ...(style.weight && style.weight !== 400 && style.weight !== 700 ? { weight: style.weight } : {}) }])] },
  };
}

/** The brand furniture every slide carries: the copyright line and top rule (from the template) and the wordmark. */
export function brandFurniture(kit, tone, size = { w: 720, h: 405 }) {
  const { x, right } = kit.margin;
  const color = kit.text[tone];
  const out = [];
  const c = kit.copyright[tone] || kit.copyright[tone === 'dark' ? 'light' : 'dark'];
  let ruleY = 38;
  if (c) {
    const el = JSON.parse(JSON.stringify(c));
    el.id = uid('e'); el.role = 'brand'; el.design = false;
    el.text.paras.forEach((p) => p.runs.forEach((r) => { r.color = color; delete r.field; }));
    out.push(el);
    ruleY = Math.round((el.y + el.h + 2) * 10) / 10;
  }
  out.push({ id: uid('e'), type: 'shape', shape: 'rect', role: 'brand', x, y: ruleY, w: right - x, h: 0.75, rot: 0, alpha: 0.6, design: false, fill: { color, alpha: 1 }, stroke: null });
  const w = 42;
  out.push({ id: uid('e'), type: 'shape', shape: 'path', role: 'brand', name: 'Yondr wordmark', x, y: size.h - 31, w, h: Math.round(w * WORDMARK_RATIO * 10) / 10, rot: 0, alpha: 1, design: false, paths: [{ d: YONDR_PATH, fill: true, stroke: false }], fill: { color: kit.headline.color?.[tone] || color, alpha: 1 }, stroke: null });
  return out;
}

/** A blank slide in the deck's look: off-white or off-black, an eyebrow and a headline to write. */
export function blankSlide(kit, tone, size = { w: 720, h: 405 }) {
  const { x, right } = kit.margin;
  const furniture = brandFurniture(kit, tone, size);
  const top = furniture[0]?.text ? furniture[0].y : 26;
  const lh = kit.label.size * 1.5;
  return {
    id: uid('s'), name: tone === 'dark' ? 'Blank (off-black)' : 'Blank (off-white)', blank: tone, added: true, skip: false, internal: false, rev: 0, notes: '',
    bg: { color: kit.bg[tone] },
    elements: [
      ...furniture,
      styledText(kit, kit.label, tone, { x, y: top, w: Math.min(300, right - x), h: lh }, 'Eyebrow', { role: 'eyebrow' }),
      styledText(kit, kit.headline, tone, { x, y: Math.max(top + 30, kit.headTop || 64), w: Math.min(right - x, size.w * 0.8), h: kit.headline.size * 1.25 }, 'Add your headline', { role: 'headline' }),
    ],
  };
}

/** Correct a slide to the brand. Template content (isLocked(el) true) is left alone. */
export function brandCheck(slide, kit, deck, isLocked = () => false) {
  const out = JSON.parse(JSON.stringify(slide));
  const fixes = [];
  const W = deck.size.w, H = deck.size.h;
  const bg = slide.bg?.color && !slide.bg?.image ? slide.bg.color : toneOf(slide) === 'dark' ? kit.bg.dark : kit.bg.light;
  const tone = luminance(bg) < 0.4 ? 'dark' : 'light';
  const palette = kit.palette.length ? kit.palette : [kit.text.light, kit.text.dark];
  const count = { font: 0, size: 0, color: 0, place: 0, chart: 0, table: 0 };
  const own = out.elements.filter((el) => !isLocked(el));
  // An infographic (elements sharing a `group`) is built from the kit: its tints and its type sizes are part of it.
  const schemeColors = (el) => new Set([...Object.values(roles(kit, tone)), ...Object.values(roles(kit, tone, el.scheme))].map(hex));
  for (const el of own) {
    const inGroup = !!el.group;
    const groupColors = inGroup ? schemeColors(el) : new Set();
    // Words in an infographic sit on its own panels: judge them against the panel behind them.
    const under = inGroup ? colorBehind({ ...out, bg: { color: bg } }, el, kit) : bg;
    const fixRun = (r) => {
      const big = (r.size || 12) >= 20;
      if (kit.fonts.length && !kit.fonts.includes(r.font)) { r.font = big ? kit.headline.font : kit.body.font; count.font++; }
      if (kit.scale.length && !inGroup) { const s = nearest(r.size || 12, kit.scale); if (Math.abs(s - (r.size || 12)) > 0.6) { r.size = s; count.size++; } }
      const ws = kit.weights[r.font];
      if (ws && ws.length) { const w = r.weight || (r.bold ? 700 : 400); const n = nearest(w, ws); if (n !== w) { r.weight = n === 400 || n === 700 ? undefined : n; r.bold = n >= 700; count.font++; } }
      let c = hex(r.color || kit.text[tone]);
      if (!palette.includes(c) && !(inGroup && groupColors.has(c))) { c = palette.reduce((b, x) => (dist(x, c) < dist(b, c) ? x : b), palette[0]); }
      const need = (r.size || 12) >= 18 || ((r.size || 12) >= 14 && r.bold) ? 3 : 4.5;
      if (contrast(c, under) < need) {
        const style = kit.styles.find((s) => s.font === r.font && Math.abs(s.size - (r.size || 12)) < 1) || (big ? kit.headline : kit.body);
        const t2 = luminance(under) < 0.4 ? 'dark' : 'light';
        c = contrast(style.color[t2], under) >= need ? style.color[t2] : kit.text[t2];
      }
      if (c !== hex(r.color)) { r.color = c; count.color++; }
    };
    if (el.text) el.text.paras.forEach((p) => p.runs.forEach(fixRun));
    if (el.type === 'table') {
      // Tables are words straight on the slide (owner, 21 Dec 2026): no cell fills; then the words read on the background.
      el.rows.forEach((row) => row.cells.forEach((cell) => { if (cell.fill) { cell.fill = null; count.table++; } }));
      el.rows.forEach((row) => row.cells.forEach((cell) => cell.text?.paras.forEach((p) => p.runs.forEach(fixRun))));
    }
    if (el.type === 'chart') {
      const ok = [...palette.filter((c) => contrast(c, bg) >= 1.8), ...(inGroup ? groupColors : [])];
      const colors = (el.colors || []).map((c) => (ok.includes(hex(c)) ? hex(c) : null));
      if (colors.some((c) => !c) || !colors.length) { el.colors = (ok.length ? ok : [kit.text[tone]]).slice(0, Math.max(2, (el.colors || []).length)); count.chart++; }
      const tc = kit.text[tone];
      if (hex(el.textColor) !== hex(tc) && contrast(el.textColor || '#000000', bg) < 4.5) { el.textColor = tc; count.chart++; }
      if (kit.fonts.length && !kit.fonts.includes(el.font)) { el.font = kit.body.font; count.chart++; }
    }
  }
  // Margins and overlaps work on units: one element, or a whole infographic (its group) moved together.
  const units = [];
  for (const el of own) {
    const u = el.group && units.find((x) => x.group === el.group);
    if (u) u.els.push(el); else units.push({ group: el.group || null, els: [el] });
  }
  const box = (u) => { const x = Math.min(...u.els.map((e) => e.x)), y = Math.min(...u.els.map((e) => e.y)); return { x, y, w: Math.max(...u.els.map((e) => e.x + e.w)) - x, h: Math.max(...u.els.map((e) => e.y + e.h)) - y }; };
  const shift = (u, dx, dy) => { if (!dx && !dy) return; u.els.forEach((e) => { e.x = Math.round((e.x + dx) * 10) / 10; e.y = Math.round((e.y + dy) * 10) / 10; }); count.place++; };
  const { x: mx, right: mr } = kit.margin;
  for (const u of units) {
    if (!u.group) { const el = u.els[0]; if (el.w > mr - mx) { el.w = mr - mx; count.place++; } }
    const b = box(u);
    let nx = b.x, ny = b.y;
    if (Math.abs(nx - mx) <= 16) nx = mx;
    if (nx < mx) nx = mx;
    if (nx + b.w > mr) nx = Math.max(mx, mr - b.w);
    if (ny < 14) ny = 14;
    if (ny + b.h > H - 24) ny = Math.max(14, H - 24 - b.h);
    shift(u, nx - b.x, ny - b.y);
  }
  // Overlaps: what a person added moves down below whatever it covers, while it fits on the slide.
  const solid = (e) => !(e.type === 'shape' && !e.text);
  const placed = out.elements.filter((e) => solid(e) && isLocked(e)).map((e) => ({ x: e.x, y: e.y, w: e.w, h: e.h }));
  for (const u of units.filter((x) => x.els.some(solid)).sort((a, b) => box(a).y - box(b).y)) {
    for (let guard = 0; guard < 20; guard++) {
      const b = box(u);
      const hit = placed.find((o) => b.x < o.x + o.w - 1 && b.x + b.w > o.x + 1 && b.y < o.y + o.h - 1 && b.y + b.h > o.y + 1);
      if (!hit) break;
      const ny = hit.y + hit.h + 10;
      if (ny + b.h > H - 24) break;
      shift(u, 0, ny - b.y);
    }
    placed.push(box(u));
  }
  if (slide.blank) {
    const furniture = brandFurniture(kit, slide.blank, deck.size);
    const has = (kind) => out.elements.some((e) => e.role === 'brand' && (kind === 'mark' ? e.shape === 'path' : kind === 'rule' ? e.shape === 'rect' : !!e.text));
    const missing = furniture.filter((f) => !has(f.shape === 'path' ? 'mark' : f.shape === 'rect' ? 'rule' : 'copy'));
    if (missing.length) { out.elements.unshift(...missing); fixes.push(`put back the ${missing.map((f) => (f.shape === 'path' ? 'Yondr wordmark' : f.shape === 'rect' ? 'top rule' : 'copyright line')).join(' and ')}`); }
  }
  if (count.font) fixes.push(`${count.font} font${count.font === 1 ? '' : 's'} set to the brand type`);
  if (count.size) fixes.push(`${count.size} text size${count.size === 1 ? '' : 's'} matched to the deck’s scale`);
  if (count.color) fixes.push(`${count.color} colour${count.color === 1 ? '' : 's'} changed to brand colours that read well on this background`);
  if (count.table) fixes.push('table cell backgrounds removed so the words sit on the slide');
  if (count.chart) fixes.push('chart colours and type matched to the brand');
  if (count.place) fixes.push('spacing and margins lined up');
  return { slide: out, fixes, changed: fixes.length > 0 };
}
