// PowerPoint (.pptx) → the deck model (docs/MODEL.md). Runs in the browser (an admin uploads a deck) and in Node (tests,
// scripts). Google Slides, Keynote and PowerPoint all save .pptx. What it keeps: slide backgrounds, the layout's and
// master's own shapes (logos, footers), shapes with solid/gradient fills and outlines, custom shapes, pictures with
// crops, text with its fonts, sizes, colours, alignment, spacing and bullets, tables, groups (flattened), speaker notes,
// hidden slides. It also finds the areas each deck must customise (fields) and marks rep-only slides as internal.
import { unzip } from './unzip.js';
import { parseXml, child, children, attr, num } from './xml.js';

const EMU = 12700; // per point
const pt = (v) => (v == null ? null : Number(v) / EMU);
const r2 = (v) => Math.round(v * 100) / 100;

export async function importPptx(bytes, { idPrefix = '' } = {}) {
  const zip = await unzip(bytes);
  const xml = async (path) => { const t = await zip.text(path); return t ? parseXml(t) : null; };
  const relsOf = async (path) => {
    const dir = path.slice(0, path.lastIndexOf('/'));
    const file = path.slice(path.lastIndexOf('/') + 1);
    const r = await xml(`${dir}/_rels/${file}.rels`);
    const map = {};
    for (const rel of children(r, 'Relationship')) {
      const target = rel.attrs.TargetMode === 'External' ? rel.attrs.Target : resolve(dir, rel.attrs.Target);
      map[rel.attrs.Id] = { type: rel.attrs.Type.split('/').pop(), target, external: rel.attrs.TargetMode === 'External' };
    }
    return map;
  };

  const pres = await xml('ppt/presentation.xml');
  const presRels = await relsOf('ppt/presentation.xml');
  const sz = child(pres, 'p:sldSz');
  const size = { w: r2(pt(attr(sz, 'cx'))), h: r2(pt(attr(sz, 'cy'))) };

  // Theme (colours, fonts) from the first master's theme.
  const masterIds = children(child(pres, 'p:sldMasterIdLst'), 'p:sldMasterId');
  const firstMaster = presRels[masterIds[0].attrs['r:id']].target;
  const masterRels0 = await relsOf(firstMaster);
  const themePath = Object.values(masterRels0).find((r) => r.type === 'theme').target;
  const theme = await xml(themePath);
  const scheme = {};
  for (const c of child(theme, 'a:themeElements/a:clrScheme').kids) {
    const v = child(c, 'a:srgbClr') ? attr(child(c, 'a:srgbClr'), 'val') : attr(child(c, 'a:sysClr'), 'lastClr', '000000');
    scheme[c.name.slice(2)] = `#${v.toUpperCase()}`;
  }
  const fontScheme = child(theme, 'a:themeElements/a:fontScheme');
  const majorFont = attr(child(fontScheme, 'a:majorFont/a:latin'), 'typeface', 'Inter Tight');
  const minorFont = attr(child(fontScheme, 'a:minorFont/a:latin'), 'typeface', 'Inter Tight');

  const media = {};
  const mediaBytes = {};
  const mediaByPath = new Map();
  let mediaSeq = 0;
  async function mediaFor(path) {
    if (mediaByPath.has(path)) return mediaByPath.get(path);
    const bytes = await zip.bytes(path);
    if (!bytes) return null;
    const ext = path.split('.').pop().toLowerCase();
    const mime = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', svg: 'image/svg+xml', webp: 'image/webp' }[ext];
    if (!mime) return null; // emf/wmf etc: skipped
    const id = `${idPrefix}m${(++mediaSeq).toString(36)}`;
    const dim = imageSize(bytes, mime);
    media[id] = { w: dim.w, h: dim.h, mime, bytes: bytes.length };
    mediaBytes[id] = bytes;
    mediaByPath.set(path, id);
    return id;
  }

  const layoutCache = new Map();
  async function loadPart(path) {
    if (layoutCache.has(path)) return layoutCache.get(path);
    const doc = await xml(path);
    const rels = await relsOf(path);
    const part = { path, doc, rels };
    layoutCache.set(path, part);
    return part;
  }

  const sldIds = children(child(pres, 'p:sldIdLst'), 'p:sldId');
  const slides = [];
  let elSeq = 0;
  const newId = (p) => `${idPrefix}${p}${(++elSeq).toString(36)}`;

  for (let si = 0; si < sldIds.length; si++) {
    const slidePath = presRels[sldIds[si].attrs['r:id']].target;
    const slide = await loadPart(slidePath);
    const layoutPath = Object.values(slide.rels).find((r) => r.type === 'slideLayout')?.target;
    const layout = layoutPath ? await loadPart(layoutPath) : null;
    const masterPath = layout ? Object.values(layout.rels).find((r) => r.type === 'slideMaster')?.target : firstMaster;
    const master = await loadPart(masterPath);
    const ctx = { scheme, majorFont, minorFont, slide, layout, master, mediaFor, newId, clrMap: clrMapOf(master.doc, layout?.doc, slide.doc) };

    const bg = await background(ctx, [slide, layout, master]);
    const elements = [];
    // The master's and layout's own shapes (not placeholders) sit behind the slide's, unless the slide hides them.
    const showMaster = attr(slide.doc, 'showMasterSp', '1') !== '0';
    if (showMaster && layout && attr(layout.doc, 'showMasterSp', '1') !== '0') elements.push(...await shapesOf(ctx, master, { design: true, skipPlaceholders: true }));
    if (showMaster && layout) elements.push(...await shapesOf(ctx, layout, { design: true, skipPlaceholders: true }));
    elements.push(...await shapesOf(ctx, slide, { design: null }));

    // Notes
    let notes = '';
    const notesRel = Object.values(slide.rels).find((r) => r.type === 'notesSlide');
    if (notesRel) {
      const nd = await xml(notesRel.target);
      const bodies = [];
      for (const sp of findAll(nd, 'p:sp')) {
        const ph = child(sp, 'p:nvSpPr/p:nvPr/p:ph');
        if (!ph || attr(ph, 'type') !== 'body') continue;
        bodies.push(children(child(sp, 'p:txBody'), 'a:p').map((p) => paraText(p)).join('\n'));
      }
      notes = bodies.join('\n').replace(/\n{3,}/g, '\n\n').trim();
    }
    const hidden = attr(slide.doc, 'show', '1') === '0';
    const allText = elements.map(elText).join(' ');
    // Rep-only pages (the guide, section dividers) are internal: never shown. Hidden slides are optional alternatives: they
    // start skipped in a new deck and can be switched on.
    const internal = /DELETE BEFORE PRESENTING|DO NOT PRESENT|INTERNAL REP GUIDE|\bINTERNAL ONLY\b/i.test(allText);
    slides.push({ id: `${idPrefix}s${(si + 1).toString(36)}`, name: slideName(elements) || `Slide ${si + 1}`, internal, skip: hidden && !internal, notes, bg, elements });
  }
  for (const s of slides) s.source = s.id;

  const deck = { v: 1, size, fonts: [], palette: [], fields: [], slides, media };
  finishDeck(deck, scheme);
  return { deck, mediaBytes };
}

// ------------------------------------------------------------------ parts

function resolve(dir, target) {
  if (target.startsWith('/')) return target.slice(1);
  const parts = dir.split('/');
  for (const seg of target.split('/')) { if (seg === '..') parts.pop(); else if (seg !== '.') parts.push(seg); }
  return parts.join('/');
}
function findAll(node, name, out = []) { if (!node) return out; for (const k of node.kids) { if (k.name === name) out.push(k); findAll(k, name, out); } return out; }

function clrMapOf(master, layout, slide) {
  const base = child(master, 'p:clrMap')?.attrs || { bg1: 'lt1', tx1: 'dk1', bg2: 'lt2', tx2: 'dk2' };
  const ov = child(slide, 'p:clrMapOvr/a:overrideClrMapping')?.attrs || child(layout, 'p:clrMapOvr/a:overrideClrMapping')?.attrs;
  return { ...base, ...(ov || {}) };
}

async function background(ctx, parts) {
  for (const part of parts) {
    if (!part) continue;
    const bg = child(part.doc, 'p:cSld/p:bg');
    if (!bg) continue;
    const pr = child(bg, 'p:bgPr');
    if (pr) {
      const f = await fillOf(ctx, pr, part);
      if (f && f.image) return { color: null, image: f.image };
      if (f && f.color) return { color: f.color, image: null, gradient: f.gradient || null };
      if (f === 'none') return { color: '#FFFFFF', image: null };
    }
    const ref = child(bg, 'p:bgRef');
    if (ref) { const c = colorOf(ctx, ref); if (c) return { color: c.color, image: null }; }
  }
  return { color: '#FFFFFF', image: null };
}

// ------------------------------------------------------------------ colours and fills

const MOD_NAMES = new Set(['a:lumMod', 'a:lumOff', 'a:tint', 'a:shade', 'a:alpha', 'a:satMod']);
export function colorOf(ctx, node) {
  if (!node) return null;
  const c = node.kids.find((k) => ['a:srgbClr', 'a:schemeClr', 'a:sysClr', 'a:prstClr', 'a:scrgbClr'].includes(k.name));
  if (!c) return null;
  let hex;
  if (c.name === 'a:srgbClr') hex = `#${c.attrs.val}`;
  else if (c.name === 'a:sysClr') hex = `#${c.attrs.lastClr || '000000'}`;
  else if (c.name === 'a:prstClr') hex = PRESET[c.attrs.val] || '#000000';
  else if (c.name === 'a:scrgbClr') hex = rgbHex([c.attrs.r, c.attrs.g, c.attrs.b].map((v) => Math.round((Number(v) / 100000) * 255)));
  else {
    let key = c.attrs.val;
    if (ctx.clrMap && ctx.clrMap[key]) key = ctx.clrMap[key];
    hex = ctx.scheme[key] || ctx.scheme[{ bg1: 'lt1', tx1: 'dk1', bg2: 'lt2', tx2: 'dk2' }[key]] || '#000000';
  }
  let alpha = 1;
  let [h, s, l] = rgbToHsl(hexRgb(hex));
  let rgb = hexRgb(hex);
  for (const m of c.kids.filter((k) => MOD_NAMES.has(k.name))) {
    const v = Number(m.attrs.val) / 100000;
    if (m.name === 'a:alpha') alpha = v;
    else if (m.name === 'a:lumMod') { [h, s, l] = rgbToHsl(rgb); l *= v; rgb = hslToRgb(h, s, l); }
    else if (m.name === 'a:lumOff') { [h, s, l] = rgbToHsl(rgb); l = Math.min(1, l + v); rgb = hslToRgb(h, s, l); }
    else if (m.name === 'a:satMod') { [h, s, l] = rgbToHsl(rgb); s = Math.min(1, s * v); rgb = hslToRgb(h, s, l); }
    else if (m.name === 'a:tint') rgb = rgb.map((x) => Math.round(x + (255 - x) * (1 - v)));
    else if (m.name === 'a:shade') rgb = rgb.map((x) => Math.round(x * v));
  }
  return { color: rgbHex(rgb).toUpperCase(), alpha: r2(alpha) };
}
const PRESET = { black: '#000000', white: '#FFFFFF', red: '#FF0000', green: '#008000', blue: '#0000FF', yellow: '#FFFF00', gray: '#808080' };
const hexRgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) || 0);
const rgbHex = (a) => `#${a.map((x) => Math.max(0, Math.min(255, Math.round(x))).toString(16).padStart(2, '0')).join('')}`;
function rgbToHsl([r, g, b]) {
  r /= 255; g /= 255; b /= 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
  let h = 0, s = 0; const l = (mx + mn) / 2;
  if (mx !== mn) {
    const d = mx - mn;
    s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn);
    h = mx === r ? (g - b) / d + (g < b ? 6 : 0) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
    h /= 6;
  }
  return [h, s, l];
}
function hslToRgb(h, s, l) {
  if (s === 0) return [l * 255, l * 255, l * 255];
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s, p = 2 * l - q;
  const f = (t) => { if (t < 0) t += 1; if (t > 1) t -= 1; if (t < 1 / 6) return p + (q - p) * 6 * t; if (t < 1 / 2) return q; if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6; return p; };
  return [f(h + 1 / 3) * 255, f(h) * 255, f(h - 1 / 3) * 255];
}

/** The fill of a spPr / bgPr / tcPr: { color, alpha } | { gradient } | { image } | 'none' | null (not said). */
async function fillOf(ctx, pr, part) {
  if (!pr) return null;
  if (child(pr, 'a:noFill')) return 'none';
  const solid = child(pr, 'a:solidFill');
  if (solid) return colorOf(ctx, solid);
  const grad = child(pr, 'a:gradFill');
  if (grad) {
    const stops = children(child(grad, 'a:gsLst'), 'a:gs').map((gs) => ({ at: Number(gs.attrs.pos) / 100000, ...colorOf(ctx, gs) }));
    const lin = child(grad, 'a:lin');
    const angle = lin ? Number(lin.attrs.ang || 0) / 60000 : 90;
    if (!stops.length) return null;
    return { color: stops[0].color, alpha: stops[0].alpha, gradient: { angle, stops } };
  }
  const blip = child(pr, 'a:blipFill');
  if (blip && part) {
    const id = attr(child(blip, 'a:blip'), 'r:embed');
    const rel = id && part.rels[id];
    if (rel) { const m = await ctx.mediaFor(rel.target); if (m) return { image: { media: m, crop: cropOf(child(blip, 'a:srcRect')) } }; }
  }
  return null;
}
function cropOf(src) {
  const c = { l: 0, t: 0, r: 0, b: 0 };
  if (src) for (const k of ['l', 't', 'r', 'b']) c[k] = r2((Number(src.attrs[k] || 0) / 100000) * 10000) / 10000;
  return c;
}
function strokeOf(ctx, ln) {
  if (!ln || child(ln, 'a:noFill')) return null;
  const solid = child(ln, 'a:solidFill');
  if (!solid) return null;
  const c = colorOf(ctx, solid);
  const dash = attr(child(ln, 'a:prstDash'), 'val');
  return { color: c.color, alpha: c.alpha, width: r2(Math.max(0.25, pt(attr(ln, 'w', 12700)))), dash: !dash || dash === 'solid' ? null : /dot/.test(dash) && !/dash/i.test(dash) ? 'dot' : 'dash' };
}

// ------------------------------------------------------------------ shapes

async function shapesOf(ctx, part, { design, skipPlaceholders }) {
  const tree = child(part.doc, 'p:cSld/p:spTree');
  const out = [];
  await walkTree(ctx, part, tree, null, out, { design, skipPlaceholders });
  return out;
}

/** Group transform: maps child coordinates to slide coordinates. */
function groupXf(grpSpPr, parent) {
  const x = child(grpSpPr, 'a:xfrm');
  if (!x) return parent;
  const off = child(x, 'a:off'), ext = child(x, 'a:ext'), chOff = child(x, 'a:chOff'), chExt = child(x, 'a:chExt');
  const sx = num(chExt, 'cx') ? num(ext, 'cx') / num(chExt, 'cx') : 1;
  const sy = num(chExt, 'cy') ? num(ext, 'cy') / num(chExt, 'cy') : 1;
  const me = (px, py) => [num(off, 'x', 0) + (px - num(chOff, 'x', 0)) * sx, num(off, 'y', 0) + (py - num(chOff, 'y', 0)) * sy];
  const map = parent ? (px, py) => parent.map(...me(px, py)) : me;
  return { map, sx: (parent ? parent.sx : 1) * sx, sy: (parent ? parent.sy : 1) * sy };
}

async function walkTree(ctx, part, tree, xf, out, opts) {
  for (const node of tree.kids) {
    if (node.name === 'p:grpSp') await walkTree(ctx, part, node, groupXf(child(node, 'p:grpSpPr'), xf), out, opts);
    else if (node.name === 'p:sp' || node.name === 'p:cxnSp') { const el = await shapeEl(ctx, part, node, xf, opts); if (el) out.push(el); }
    else if (node.name === 'p:pic') { const el = await picEl(ctx, part, node, xf, opts); if (el) out.push(el); }
    else if (node.name === 'p:graphicFrame') { const el = await frameEl(ctx, part, node, xf, opts); if (el) out.push(el); }
    else if (node.name === 'mc:AlternateContent') { const fb = child(node, 'mc:Fallback') || child(node, 'mc:Choice'); if (fb) await walkTree(ctx, part, fb, xf, out, opts); }
  }
}

function placeholderOf(node) {
  const ph = child(node, 'p:nvSpPr/p:nvPr/p:ph') || child(node, 'p:nvPicPr/p:nvPr/p:ph') || child(node, 'p:nvGraphicFramePr/p:nvPr/p:ph');
  return ph ? { type: attr(ph, 'type', 'body'), idx: attr(ph, 'idx', '0') } : null;
}
function findPlaceholder(part, ph) {
  if (!part) return null;
  const tree = child(part.doc, 'p:cSld/p:spTree');
  const all = findAll(tree, 'p:sp');
  const norm = (t) => (t === 'ctrTitle' ? 'title' : t === 'subTitle' ? 'body' : t);
  return all.find((sp) => { const p = placeholderOf(sp); return p && p.idx === ph.idx && ph.idx !== '0'; })
    || all.find((sp) => { const p = placeholderOf(sp); return p && norm(p.type) === norm(ph.type); }) || null;
}

function boxOf(spPr, xf, fallbackNodes = []) {
  let x = child(spPr, 'a:xfrm');
  for (const fb of fallbackNodes) { if (x) break; x = fb && child(child(fb, 'p:spPr'), 'a:xfrm'); }
  if (!x) return null;
  const off = child(x, 'a:off'), ext = child(x, 'a:ext');
  let X = num(off, 'x', 0), Y = num(off, 'y', 0), W = num(ext, 'cx', 0), H = num(ext, 'cy', 0);
  if (xf) { const [a, b] = xf.map(X, Y); X = a; Y = b; W *= xf.sx; H *= xf.sy; }
  return { x: r2(pt(X)), y: r2(pt(Y)), w: r2(pt(W)), h: r2(pt(H)), rot: r2(num(x, 'rot', 0) / 60000), flipH: attr(x, 'flipH') === '1', flipV: attr(x, 'flipV') === '1' };
}

async function shapeEl(ctx, part, node, xf, { design, skipPlaceholders }) {
  const ph = placeholderOf(node);
  if (ph && skipPlaceholders) return null;
  const spPr = child(node, 'p:spPr');
  const layoutPh = ph ? findPlaceholder(ctx.layout, ph) : null;
  const masterPh = ph ? findPlaceholder(ctx.master, ph) : null;
  const box = boxOf(spPr, xf, [layoutPh, masterPh]);
  if (!box) return null;
  const geom = child(spPr, 'a:prstGeom');
  const prst = attr(geom, 'prst', child(spPr, 'a:custGeom') ? 'custom' : 'rect');
  let fill = await fillOf(ctx, spPr, part);
  let stroke = strokeOf(ctx, child(spPr, 'a:ln'));
  // Theme style refs (shapes drawn with "style" instead of explicit fill/line)
  const style = child(node, 'p:style');
  if (fill == null && style) { const ref = child(style, 'a:fillRef'); if (ref && attr(ref, 'idx') !== '0') { const c = colorOf(ctx, ref); if (c) fill = c; } }
  if (!child(spPr, 'a:ln') && style) { const ref = child(style, 'a:lnRef'); if (ref && attr(ref, 'idx') !== '0') { const c = colorOf(ctx, ref); if (c) stroke = { ...c, width: 0.75, dash: null }; } }
  if (fill === 'none') fill = null;

  const el = { id: ctx.newId('e'), type: 'shape', x: box.x, y: box.y, w: box.w, h: box.h, rot: box.rot, alpha: 1, design: design ?? true };
  if (box.flipH) el.flipH = true;
  if (box.flipV) el.flipV = true;
  if (fill && fill.image) { // a shape filled with a picture = a picture
    return { ...el, type: 'image', media: fill.image.media, crop: fill.image.crop, radius: prst === 'roundRect' ? roundness(geom) : prst === 'ellipse' ? 0.5 : 0 };
  }
  el.shape = { rect: 'rect', roundRect: 'roundRect', ellipse: 'ellipse', straightConnector1: 'line', line: 'line', triangle: 'triangle', chevron: 'chevron', custom: 'path' }[prst] || 'rect';
  if (el.shape === 'roundRect') el.radius = roundness(geom);
  if (el.shape === 'path') el.paths = customPaths(child(spPr, 'a:custGeom'));
  el.fill = fill && fill.color ? { color: fill.color, alpha: fill.alpha ?? 1, ...(fill.gradient ? { gradient: fill.gradient } : {}) } : null;
  el.stroke = stroke;
  if (el.shape === 'line') { el.fill = null; if (!el.stroke) el.stroke = { color: '#000000', alpha: 1, width: 0.75, dash: null }; }
  const tx = child(node, 'p:txBody');
  if (tx) {
    const text = textOf(ctx, tx, { ph, layoutPh, masterPh, isTitle: ph && /title/i.test(ph.type) });
    if (text.paras.some((p) => p.runs.some((r) => r.t && r.t.trim()))) el.text = text;
  }
  if (!el.fill && !el.stroke && !el.text) return null; // invisible
  if (!el.fill && !el.stroke && el.text) el.type = 'text';
  // Content blocks (text boxes on the slide itself) may be moved; the design (backgrounds, decor, layout shapes) may not.
  if (design == null) {
    const t = el.text ? el.text.paras.map((p) => p.runs.map((r) => r.t).join('')).join(' ') : '';
    const maxSize = el.text ? Math.max(...el.text.paras.flatMap((p) => p.runs.map((r) => r.size || 0))) : 0;
    const footer = /©|all rights reserved/i.test(t) || (maxSize <= 9 && box.y > 340);
    el.design = !(el.type === 'text' && box.w < 700 && !footer);
  }
  return el;
}
function roundness(geom) {
  const gd = children(child(geom, 'a:avLst'), 'a:gd').find((g) => g.attrs.name === 'adj');
  const v = gd ? Number(String(gd.attrs.fmla).replace(/\D/g, '')) / 100000 : 0.16667;
  return r2(Math.min(0.5, v) * 100) / 100;
}
function customPaths(cg) {
  const out = [];
  for (const p of children(child(cg, 'a:pathLst'), 'a:path')) {
    const w = num(p, 'w', 1) || 1, h = num(p, 'h', 1) || 1;
    let d = '';
    for (const c of p.kids) {
      const pts = children(c, 'a:pt').map((q) => `${r2(num(q, 'x', 0) / w * 1000) / 1000} ${r2(num(q, 'y', 0) / h * 1000) / 1000}`);
      if (c.name === 'a:moveTo') d += `M${pts[0]}`;
      else if (c.name === 'a:lnTo') d += `L${pts[0]}`;
      else if (c.name === 'a:cubicBezTo') d += `C${pts.join(' ')}`;
      else if (c.name === 'a:quadBezTo') d += `Q${pts.join(' ')}`;
      else if (c.name === 'a:close') d += 'Z';
    }
    out.push({ d, fill: attr(p, 'fill') !== 'none', stroke: attr(p, 'stroke') !== '0' });
  }
  return out;
}

async function picEl(ctx, part, node, xf, { design, skipPlaceholders }) {
  if (skipPlaceholders && placeholderOf(node)) return null;
  const spPr = child(node, 'p:spPr');
  const box = boxOf(spPr, xf);
  if (!box) return null;
  const blipFill = child(node, 'p:blipFill');
  const id = attr(child(blipFill, 'a:blip'), 'r:embed');
  const rel = id && part.rels[id];
  const m = rel ? await ctx.mediaFor(rel.target) : null;
  if (!m) return null;
  const geom = child(spPr, 'a:prstGeom');
  const prst = attr(geom, 'prst', 'rect');
  const alphaFix = child(child(blipFill, 'a:blip'), 'a:alphaModFix');
  return {
    id: ctx.newId('e'), type: 'image', x: box.x, y: box.y, w: box.w, h: box.h, rot: box.rot, alpha: alphaFix && alphaFix.attrs.amt ? r2(Number(alphaFix.attrs.amt) / 100000) : 1,
    // Logos and icons (small) and full-bleed backgrounds stay put; content photos can move.
    design: design ?? ((box.w >= 700 && box.h >= 390) || (box.w < 90 && box.h < 90) || /logo|wordmark/i.test(attr(child(node, 'p:nvPicPr/p:cNvPr'), 'descr', ''))), media: m, crop: cropOf(child(blipFill, 'a:srcRect')),
    radius: prst === 'roundRect' ? roundness(geom) : prst === 'ellipse' ? 0.5 : 0,
    ...(box.flipH ? { flipH: true } : {}), name: attr(child(node, 'p:nvPicPr/p:cNvPr'), 'descr', ''),
  };
}

async function frameEl(ctx, part, node, xf, { design }) {
  const tbl = child(node, 'a:graphic/a:graphicData/a:tbl');
  if (!tbl) return null; // charts/diagrams from other tools: not imported
  const x = child(node, 'p:xfrm');
  const fake = { kids: [{ name: 'a:xfrm', attrs: {}, kids: x ? x.kids : [] }] };
  const box = boxOf(fake, xf);
  if (!box) return null;
  const cols = children(child(tbl, 'a:tblGrid'), 'a:gridCol').map((c) => r2(pt(c.attrs.w) * (xf ? xf.sx : 1)));
  const rows = [];
  for (const tr of children(tbl, 'a:tr')) {
    const cells = [];
    for (const tc of children(tr, 'a:tc')) {
      if (attr(tc, 'hMerge') === '1' || attr(tc, 'vMerge') === '1') { cells.push({ hidden: true }); continue; }
      const tcPr = child(tc, 'a:tcPr');
      const f = await fillOf(ctx, tcPr, part);
      const border = (n) => { const ln = child(tcPr, n); return strokeOf(ctx, ln); };
      const tx = child(tc, 'a:txBody');
      const text = tx ? textOf(ctx, tx, {}) : { paras: [] };
      text.inset = [pt(attr(tcPr, 'marL', 91440)), pt(attr(tcPr, 'marT', 45720)), pt(attr(tcPr, 'marR', 91440)), pt(attr(tcPr, 'marB', 45720))].map(r2);
      text.anchor = { ctr: 'm', b: 'b' }[attr(tcPr, 'anchor')] || 't';
      const cell = { text, fill: f && f.color ? { color: f.color, alpha: f.alpha ?? 1 } : null, borders: { t: border('a:lnT'), r: border('a:lnR'), b: border('a:lnB'), l: border('a:lnL') } };
      const gs = num(tc, 'gridSpan', 1), rs = num(tc, 'rowSpan', 1);
      if (gs > 1 || rs > 1) cell.span = { c: gs, r: rs };
      cells.push(cell);
    }
    rows.push({ h: r2(pt(tr.attrs.h) * (xf ? xf.sy : 1)), cells });
  }
  // The frame's own size is unreliable (Google Slides writes a placeholder 3,000,000 EMU square): use the grid's.
  const w = r2(cols.reduce((a, b) => a + b, 0)), h = r2(rows.reduce((a, r) => a + r.h, 0));
  return { id: ctx.newId('e'), type: 'table', x: box.x, y: box.y, w, h, rot: 0, alpha: 1, design: design ?? false, cols, rows };
}

// ------------------------------------------------------------------ text

function lstLevel(lst, lvl) { return lst ? child(lst, `a:lvl${lvl + 1}pPr`) : null; }

/** Defaults for a level, from the most general (master text styles) to the most specific (the shape's own list style). */
function inheritedLevel(ctx, { ph, layoutPh, masterPh, lstStyle, isTitle }, lvl) {
  const chain = [];
  const tx = child(ctx.master.doc, 'p:txStyles');
  chain.push(lstLevel(child(tx, isTitle ? 'p:titleStyle' : ph ? 'p:bodyStyle' : 'p:otherStyle'), lvl));
  if (masterPh) chain.push(lstLevel(child(child(masterPh, 'p:txBody'), 'a:lstStyle'), lvl));
  if (layoutPh) chain.push(lstLevel(child(child(layoutPh, 'p:txBody'), 'a:lstStyle'), lvl));
  chain.push(lstLevel(lstStyle, lvl));
  return chain.filter(Boolean);
}

function textOf(ctx, tx, phInfo) {
  const bodyPr = child(tx, 'a:bodyPr');
  const layoutBody = phInfo.layoutPh ? child(child(phInfo.layoutPh, 'p:txBody'), 'a:bodyPr') : null;
  const bp = (name, dflt) => attr(bodyPr, name) ?? attr(layoutBody, name) ?? dflt;
  const inset = [pt(bp('lIns', 91440)), pt(bp('tIns', 45720)), pt(bp('rIns', 91440)), pt(bp('bIns', 45720))].map(r2);
  const anchor = { ctr: 'm', b: 'b', t: 't' }[bp('anchor', 't')] || 't';
  const norm = child(bodyPr, 'a:normAutofit');
  const fontScale = norm ? num(norm, 'fontScale', 100000) / 100000 : 1;
  const lnRed = norm ? num(norm, 'lnSpcReduction', 0) / 100000 : 0;
  const lstStyle = child(tx, 'a:lstStyle');
  const info = { ...phInfo, lstStyle };
  const paras = [];
  for (const p of children(tx, 'a:p')) {
    const pPr = child(p, 'a:pPr');
    const lvl = num(pPr, 'lvl', 0);
    const chain = [...inheritedLevel(ctx, info, lvl), pPr].filter(Boolean);
    const pick = (fn) => { let v = null; for (const n of chain) { const r = fn(n); if (r != null) v = r; } return v; };
    const align = { ctr: 'c', r: 'r', just: 'j', dist: 'j' }[pick((n) => attr(n, 'algn'))] || 'l';
    const spacing = (name) => pick((n) => { const s = child(n, name); if (!s) return null; const pts = child(s, 'a:spcPts'); if (pts) return { pts: num(pts, 'val', 0) / 100 }; const pc = child(s, 'a:spcPct'); return pc ? { pct: num(pc, 'val', 100000) / 100000 } : null; });
    const ln = spacing('a:lnSpc');
    const before = spacing('a:spcBef'), after = spacing('a:spcAft');
    const defRPr = (n) => child(n, 'a:defRPr');
    const baseRun = {};
    for (const n of chain) Object.assign(baseRun, runProps(ctx, defRPr(n)));
    const runs = [];
    for (const k of p.kids) {
      if (k.name === 'a:r' || k.name === 'a:fld') {
        const props = { ...baseRun, ...runProps(ctx, child(k, 'a:rPr')) };
        let t = child(k, 'a:t')?.text ?? '';
        if (k.name === 'a:fld' && /slidenum/i.test(k.attrs.type || '')) props.slideNumber = true;
        if (!t) continue;
        runs.push(finishRun(ctx, props, t, fontScale));
      } else if (k.name === 'a:br') runs.push({ br: true, ...finishRun(ctx, { ...baseRun, ...runProps(ctx, child(k, 'a:rPr')) }, '', fontScale), t: '' });
    }
    const endProps = finishRun(ctx, { ...baseRun, ...runProps(ctx, child(p, 'a:endParaRPr')) }, '', fontScale);
    const buNone = pick((n) => (child(n, 'a:buNone') ? true : child(n, 'a:buChar') || child(n, 'a:buAutoNum') ? false : null));
    const buChar = pick((n) => attr(child(n, 'a:buChar'), 'char'));
    const buAuto = pick((n) => attr(child(n, 'a:buAutoNum'), 'type'));
    const buClr = pick((n) => (child(n, 'a:buClr') ? colorOf(ctx, child(n, 'a:buClr'))?.color : null));
    const size = runs[0]?.size || endProps.size;
    paras.push({
      align, level: lvl,
      bullet: buNone !== false ? null : buAuto ? { auto: buAuto } : buChar ? { char: buChar, ...(buClr ? { color: buClr } : {}) } : null,
      marL: r2(pt(pick((n) => attr(n, 'marL')) ?? 0)), indent: r2(pt(pick((n) => attr(n, 'indent')) ?? 0)),
      lineHeight: ln && ln.pct ? r2(ln.pct * (1 - lnRed) * 100) / 100 : 1, ...(ln && ln.pts ? { linePts: r2(ln.pts) } : {}),
      spaceBefore: r2(before ? (before.pts ?? (before.pct || 0) * size) : 0), spaceAfter: r2(after ? (after.pts ?? (after.pct || 0) * size) : 0),
      runs: runs.length ? runs : [{ ...endProps, t: '' }],
    });
  }
  return { anchor, inset, wrap: bp('wrap', 'square') !== 'none', fit: norm ? 'shrink' : 'none', paras };
}

function runProps(ctx, rPr) {
  if (!rPr) return {};
  const o = {};
  if (rPr.attrs.sz) o.size = Number(rPr.attrs.sz) / 100;
  if (rPr.attrs.b != null) o.bold = rPr.attrs.b === '1' || rPr.attrs.b === 'true';
  if (rPr.attrs.i != null) o.italic = rPr.attrs.i === '1' || rPr.attrs.i === 'true';
  if (rPr.attrs.u != null) o.underline = rPr.attrs.u !== 'none';
  if (rPr.attrs.cap != null) o.caps = rPr.attrs.cap === 'all';
  if (rPr.attrs.spc != null) o.tracking = Number(rPr.attrs.spc) / 100; // pt
  if (rPr.attrs.baseline != null) o.baseline = Number(rPr.attrs.baseline) / 100000;
  const solid = child(rPr, 'a:solidFill');
  if (solid) { const c = colorOf(ctx, solid); o.color = c.color; o.alpha = c.alpha; }
  const hl = child(rPr, 'a:highlight');
  if (hl) { const c = colorOf(ctx, hl); if (c) o.highlight = c.color; }
  const latin = child(rPr, 'a:latin');
  if (latin && latin.attrs.typeface) o.font = latin.attrs.typeface;
  const link = child(rPr, 'a:hlinkClick');
  if (link) o.linkRid = link.attrs['r:id'];
  return o;
}

// Font names in Office files often carry the weight ("Inter Tight Medium"); split it into family + weight.
const WEIGHTS = [['Thin', 100], ['ExtraLight', 200], ['Extra Light', 200], ['Light', 300], ['Medium', 500], ['SemiBold', 600], ['Semi Bold', 600], ['ExtraBold', 800], ['Extra Bold', 800], ['Black', 900], ['Bold', 700], ['Regular', 400]];
export function splitFont(name) {
  for (const [w, n] of WEIGHTS) { if (name.endsWith(` ${w}`)) return { family: name.slice(0, -w.length - 1), weight: n }; }
  return { family: name, weight: null };
}
function finishRun(ctx, p, t, fontScale) {
  let font = p.font || ctx.minorFont;
  if (font === '+mj-lt') font = ctx.majorFont;
  if (font === '+mn-lt') font = ctx.minorFont;
  const { family, weight } = splitFont(font);
  const run = { t: t.replace(/\u000b/g, ' '), font: family, size: r2((p.size || 18) * fontScale), bold: !!p.bold, italic: !!p.italic, color: p.color || '#000000' };
  if (weight && weight !== 400 && weight !== 700) run.weight = weight;
  if (weight === 700) run.bold = true;
  if (p.alpha != null && p.alpha !== 1) run.alpha = p.alpha;
  if (p.underline) run.underline = true;
  if (p.caps) run.caps = true;
  if (p.tracking) run.tracking = p.tracking;
  if (p.baseline) run.baseline = p.baseline;
  if (p.highlight) run.highlight = p.highlight;
  if (p.slideNumber) run.slideNumber = true;
  return run;
}
const paraText = (p) => p.kids.map((k) => (k.name === 'a:r' || k.name === 'a:fld' ? child(k, 'a:t')?.text || '' : k.name === 'a:br' ? '\n' : '')).join('');

// ------------------------------------------------------------------ deck-level passes

export function elText(el) {
  if (el.text) return el.text.paras.map((p) => p.runs.map((r) => r.t).join('')).join('\n');
  if (el.type === 'table') return el.rows.flatMap((r) => r.cells.map((c) => (c.text ? elText(c) : ''))).join(' ');
  return '';
}
/**
 * The deck-level passes, shared by every importer (PowerPoint here; PDFs via scripts/pdf-template): slide names,
 * rep-only slides, the areas to customise, the fonts used and the palette.
 */
export function finishDeck(deck, scheme = {}) {
  for (const s of deck.slides) {
    if (!s.name) s.name = slideName(s.elements) || 'Slide';
    if (s.internal == null) s.internal = /DELETE BEFORE PRESENTING|DO NOT PRESENT|INTERNAL REP GUIDE|\bINTERNAL ONLY\b/i.test(s.elements.map(elText).join(' '));
    if (!s.source) s.source = s.id;
  }
  detectFields(deck);
  deck.fonts = fontsOf(deck);
  deck.palette = paletteOf(deck, scheme);
  return deck;
}
export function slideName(elements) {
  let best = null;
  for (const el of elements) {
    if (!el.text || el.y > 300) continue;
    for (const p of el.text.paras) {
      const t = p.runs.map((r) => r.t).join('').trim();
      const size = Math.max(0, ...p.runs.map((r) => r.size || 0));
      if (t.length < 3 || /DO NOT PRESENT|DELETE BEFORE|INTERNAL/i.test(t)) continue;
      if (!best || size > best.size + 0.5 || (Math.abs(size - best.size) <= 0.5 && el.y < best.y)) best = { t, size, y: el.y };
    }
  }
  return best ? best.t.replace(/\s+/g, ' ').slice(0, 80) : '';
}
function fontsOf(deck) {
  const set = new Set();
  const visit = (text) => text && text.paras.forEach((p) => p.runs.forEach((r) => r.font && set.add(r.font)));
  for (const s of deck.slides) for (const el of s.elements) { visit(el.text); if (el.type === 'table') el.rows.forEach((r) => r.cells.forEach((c) => visit(c.text))); }
  return [...set];
}
function paletteOf(deck, scheme) {
  const count = new Map();
  const add = (c, w = 1) => { if (c) count.set(c, (count.get(c) || 0) + w); };
  for (const s of deck.slides) {
    add(s.bg.color, 20);
    for (const el of s.elements) {
      if (el.fill) add(el.fill.color, el.w * el.h > 20000 ? 5 : 1);
      if (el.text) el.text.paras.forEach((p) => p.runs.forEach((r) => add(r.color, 0.2)));
    }
  }
  const top = [...count.entries()].sort((a, b) => b[1] - a[1]).map(([c]) => c);
  const out = [];
  for (const c of [...top, ...Object.values(scheme)]) if (!out.includes(c) && out.length < 12) out.push(c);
  return out;
}

// ------------------------------------------------------------------ customisable areas

const slug = (s) => s.toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 48) || 'field';
const titleCase = (s) => s.replace(/\s+/g, ' ').trim().replace(/^./, (c) => c.toUpperCase());

/**
 * Find the areas each deck must customise and turn them into fields:
 *  - bracketed text: "[School]", "[State Name]", "[INSERT XX: School / District Name]", "[District Name 1]"
 *  - "INSERT XX: confirm the office unlock process…" instructions (to the end of the run)
 *  - filler: "XXXXXX", "[XX]"
 *  - photo boxes: a shape whose text says "INSERT … photo: …" becomes a picture slot.
 * Each occurrence becomes its own run with `field`; the fields list is deck.fields.
 */
export function detectFields(deck) {
  const fields = new Map();
  const addField = (label, type, sample, slide) => {
    const key = slug(label);
    if (!fields.has(key)) fields.set(key, { key, label: titleCase(label), type, sample, slides: [] });
    const f = fields.get(key);
    if (!f.slides.includes(slide.id)) f.slides.push(slide.id);
    return key;
  };
  for (const slide of deck.slides) {
    if (slide.internal) continue;
    for (let i = 0; i < slide.elements.length; i++) {
      const el = slide.elements[i];
      const all = elText(el).replace(/\s*\n\s*/g, ' ');
      // Photo slots
      const photo = all.match(/INSERT\s+XX\s+photo:?\s*([^\n]*)/i) || all.match(/^\s*(?:INSERT|ADD)\s+(?:a\s+)?(photo|image|logo)\b[:\s]*([^\n]*)/i);
      if (photo && el.type === 'shape' || photo && el.type === 'text') {
        const desc = (photo[1] || photo[2] || 'Photo').trim();
        const isLogo = /logo/i.test(all);
        const label = isLogo ? 'Logo' : `Photo: ${desc.replace(/[.,;]+$/, '')}`;
        const key = addField(label.slice(0, 70), isLogo ? 'logo' : 'image', all.trim(), slide);
        slide.elements[i] = { id: el.id, type: 'image', x: el.x, y: el.y, w: el.w, h: el.h, rot: el.rot || 0, alpha: 1, design: false, media: null, crop: { l: 0, t: 0, r: 0, b: 0 }, radius: el.radius || 0, field: key, hint: desc };
        continue;
      }
      const texts = [];
      if (el.text) texts.push(el.text);
      if (el.type === 'table') el.rows.forEach((r) => r.cells.forEach((c) => c.text && texts.push(c.text)));
      const heading = headingAbove(slide.elements, el);
      const above = numberedAbove(slide.elements, el);
      for (const text of texts) splitFieldRuns(text, slide, addField, heading, above);
    }
  }
  deck.fields = [...fields.values()];
  return deck.fields;
}

const FIELD_RE = /\[([^\]\n]{1,80})\]|INSERT\s+XX\s*:\s*([^\n]+)|\b(X{4,})\b/g;
function splitFieldRuns(text, slide, addField, heading, above = null) {
  const texts = text.paras.map((p) => p.runs.map((r) => r.t || '').join(''));
  const NUM = /\[([^\]\n]*?\b(\d+))\]/;
  text.paras.forEach((para, pi) => {
    const paraText = texts[pi];
    // A numbered token on the same line or the line before ("[Middle School Name 2]") names the others
    // ("[City/Region]" → that school's city).
    const numbered = paraText.match(NUM) || (pi > 0 ? texts[pi - 1].match(NUM) : null) || (pi === 0 ? above : null);
    const matches = [];
    let m;
    FIELD_RE.lastIndex = 0;
    while ((m = FIELD_RE.exec(paraText))) {
      let label;
      if (m[1] != null) {
        label = m[1].replace(/^\s*INSERT\s+XX\s*:?\s*/i, '').trim();
        if (/^X+$/i.test(label) || label === '' || /^\d+$/.test(label)) label = contextLabel(paraText, m.index, m[0]) || 'Number';
        else if (numbered && !/\d/.test(label)) label = `${numbered[1].replace(/\s*\d+$/, '')} ${numbered[2]} ${label}`;
      } else if (m[2] != null) {
        label = m[2].replace(/^(confirm|add|insert|enter)\s+(the\s+)?/i, '').replace(/[.!]+$/, '').trim().split(/\s+/).slice(0, 8).join(' ');
      } else {
        label = contextLabel(paraText, m.index, m[0]) || (heading ? `${heading}: details` : 'Details');
      }
      if (!label || /^(insert|xx)$/i.test(label)) continue;
      matches.push({ start: m.index, end: m.index + m[0].length, label, sample: m[0] });
    }
    if (!matches.length) return;
    // Rebuild the runs: text outside matches keeps its run; each match becomes one run styled like its first character.
    const out = [];
    let pos = 0;
    const runAt = [];
    for (const r of para.runs) { runAt.push({ r, start: pos, end: pos + (r.t || '').length }); pos += (r.t || '').length; }
    let mi = 0;
    for (const { r, start, end } of runAt) {
      if (r.br) { out.push(r); continue; }
      let cur = start;
      while (cur < end) {
        const mm = matches[mi];
        if (mm && cur >= mm.start && cur < mm.end) {
          if (cur === mm.start) out.push({ ...r, t: mm.sample, field: addField(mm.label, 'text', mm.sample, slide) });
          cur = Math.min(end, mm.end);
          if (cur >= mm.end) mi++;
        } else {
          const stop = mm && mm.start < end ? Math.max(cur, mm.start) : end;
          if (stop > cur) out.push({ ...r, t: r.t.slice(cur - start, stop - start) });
          cur = stop;
          if (mm && cur >= mm.end) mi++;
        }
      }
    }
    para.runs = out.filter((r) => r.br || r.t !== '');
    if (!para.runs.length) para.runs = [{ t: '', size: 12 }];
  });
}
/** A numbered placeholder ("[Middle School Name 2]") in the box just above this one (PDF decks put each line in its own box). */
function numberedAbove(elements, el) {
  let best = null;
  for (const o of elements) {
    if (o === el || !o.text) continue;
    const m = elText(o).match(/\[([^\]\n]*?\b(\d+))\]/);
    if (!m) continue;
    const gap = el.y - (o.y + o.h);
    if (gap < -2 || gap > 12 || Math.abs(o.x - el.x) > 6) continue;
    if (!best || o.y > best.o.y) best = { o, m };
  }
  return best ? best.m : null;
}
/** The nearest short text above an element that overlaps it horizontally (a card's heading). */
function headingAbove(elements, el) {
  let best = null;
  for (const o of elements) {
    if (o === el || !o.text) continue;
    const t = elText(o).trim().split('\n')[0];
    if (!t || t.length > 50 || /X{4,}|\[/.test(t)) continue;
    const overlap = Math.min(o.x + o.w, el.x + el.w) - Math.max(o.x, el.x);
    if (overlap < Math.min(o.w, el.w) * 0.5) continue;
    const gap = el.y - (o.y + o.h);
    if (o.y >= el.y || gap > 60) continue;
    if (!best || o.y > best.o.y) best = { o, t };
  }
  return best ? best.t : null;
}
/** A label for filler from nearby words: "[XX] more middle schools" → "More middle schools"; "Training XXXXXX" → "Training". */
function contextLabel(text, at, token) {
  const after = text.slice(at + token.length).replace(/^[\s:–-]+/, '').split(/[\n.;]/)[0].trim();
  const before = text.slice(0, at).split('\n').filter((l) => l.trim()).pop()?.replace(/[+:\s–-]+$/, '').trim() || '';
  if (after && after.split(/\s+/).length <= 6) return `${before && before.length < 24 ? `${before} ` : ''}${after}`.replace(/^\+\s*/, '').slice(0, 60);
  if (before) return `${before.split(/\s+/).slice(-6).join(' ')} details`;
  return null;
}

// ------------------------------------------------------------------ images

/** Width/height from the file header (PNG, JPEG, GIF, WebP). */
export function imageSize(b, mime) {
  try {
    if (mime === 'image/png') return { w: (b[16] << 24 | b[17] << 16 | b[18] << 8 | b[19]) >>> 0, h: (b[20] << 24 | b[21] << 16 | b[22] << 8 | b[23]) >>> 0 };
    if (mime === 'image/gif') return { w: b[6] | b[7] << 8, h: b[8] | b[9] << 8 };
    if (mime === 'image/jpeg') {
      let i = 2;
      while (i < b.length) {
        if (b[i] !== 0xff) { i++; continue; }
        const m = b[i + 1];
        if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { h: b[i + 5] << 8 | b[i + 6], w: b[i + 7] << 8 | b[i + 8] };
        i += 2 + (b[i + 2] << 8 | b[i + 3]);
      }
    }
    if (mime === 'image/webp' && b[12] === 0x56 && b[15] === 0x20) return { w: (b[26] | b[27] << 8) & 0x3fff, h: (b[28] | b[29] << 8) & 0x3fff };
  } catch { /* fall through */ }
  return { w: 0, h: 0 };
}
