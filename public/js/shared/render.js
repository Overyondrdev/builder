// One renderer for every surface: a slide (docs/MODEL.md) becomes a display list of simple primitives (paths, images,
// text pieces placed line by line), which is drawn as SVG (editor, thumbnails, presenting) or onto a canvas (export
// images). Text is laid out here, once, with the browser's own font metrics, so what is exported is what was seen.

// ------------------------------------------------------------------ text measurement
let measureCtx = null;
const widthCache = new Map();
export function fontCss(run, size = run.size) {
  const weight = run.weight || (run.bold ? 700 : 400);
  return `${run.italic ? 'italic ' : ''}${weight} ${size}px "${run.font || 'Inter Tight'}"`;
}
/** Width of `str` in pt for this run's font (canvas metrics in browsers; an approximation elsewhere, for tests). */
export function measure(str, run, size = run.size) {
  const key = `${fontCss(run, 100)}|${str}`;
  let w100 = widthCache.get(key);
  if (w100 == null) {
    if (measureCtx === null) {
      try { measureCtx = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(8, 8).getContext('2d') : typeof document !== 'undefined' ? document.createElement('canvas').getContext('2d') : false; } catch { measureCtx = false; }
    }
    if (measureCtx) { measureCtx.font = fontCss(run, 100); w100 = measureCtx.measureText(str).width; } else w100 = approx(str, run) * 100;
    if (widthCache.size > 20000) widthCache.clear();
    widthCache.set(key, w100);
  }
  return (w100 * size) / 100 + (run.tracking || 0) * str.length;
}
function approx(str, run) {
  let w = 0;
  for (const ch of str) w += ch === ' ' ? 0.27 : /[il.,:;'!|]/.test(ch) ? 0.25 : /[mwMW]/.test(ch) ? 0.85 : /[A-Z0-9]/.test(ch) ? 0.64 : 0.53;
  return w * (run.bold ? 1.05 : 1);
}
/** Forget measured widths (after fonts finish loading). */
export function resetMeasure() { widthCache.clear(); }

// ------------------------------------------------------------------ text layout
const ASC = 0.93; // baseline position as a share of the font size, from the top of a single line
const LINE = 1.2; // a single line's height as a multiple of the font size (PowerPoint "single" spacing)

function runText(run, opts) {
  if (run.slideNumber) return String(opts.slideNumber || '');
  let t = run.t || '';
  if (run.field) { const v = opts.values && opts.values[run.field]; if (typeof v === 'string' && v.trim()) t = v; }
  return run.caps ? t.toUpperCase() : t;
}

/**
 * Lay out a Text inside a box (w × h, pt). Returns { lines: [{ y, h, pieces: [{ x, baseline, str, run, w }] }],
 * height, scale, bullets: [...] }. `scale` < 1 when the text was shrunk to fit (fit: 'shrink').
 */
export function layoutText(text, w, h, opts = {}) {
  if (!text || !text.paras) return { lines: [], height: 0, scale: 1 };
  let scale = 1;
  let res = flow(text, w, scale, opts);
  let overflow = false;
  if (text.fit === 'shrink') {
    const avail = h - text.inset[1] - text.inset[3];
    while (res.height > avail + 0.5 && scale > 0.4) { scale -= 0.05; res = flow(text, w, scale, opts); }
  } else if (opts.room) {
    // Brand protection: text may use the free space below its box (opts.room, from textRoom), then shrinks a little
    // (to 80 % at most); if it still doesn't fit it is flagged, never spread over the design.
    const avail = opts.room - (text.inset || [0, 3.6, 0, 3.6])[1] - (text.inset || [0, 3.6, 0, 3.6])[3];
    while (res.height > avail + 0.5 && scale > 0.8) { scale = Math.round((scale - 0.025) * 1000) / 1000; res = flow(text, w, scale, opts); }
    overflow = res.height > avail + 0.5;
    // Never drawn over the design: lines past the room are left out (the editor flags it; export waits for a fix).
    if (overflow) res = { ...res, lines: res.lines.filter((l) => l.y + l.h <= avail + 0.5) };
  }
  const [, top, , bottom] = text.inset || [7.2, 3.6, 7.2, 3.6];
  const free = h - top - bottom - res.height;
  const dy = text.anchor === 'm' ? top + free / 2 : text.anchor === 'b' ? top + free : top;
  for (const line of res.lines) { line.y += dy; for (const p of line.pieces) p.baseline += dy; for (const d of line.deco) d.y += dy; }
  return { ...res, scale, overflow };
}

function flow(text, boxW, scale, opts) {
  const [left, , right] = text.inset || [7.2, 3.6, 7.2, 3.6];
  const lines = [];
  let y = 0;
  let autoNum = 0;
  text.paras.forEach((para, pi) => {
    const runs = para.runs.map((r) => ({ ...r, size: (r.size || 18) * scale, _t: runText(r, opts) }));
    const maxSize = Math.max(...runs.map((r) => r.size), 1);
    if (pi > 0) y += (para.spaceBefore || 0) * scale;
    const marL = para.marL || 0;
    const indent = para.indent || 0;
    const width = Math.max(4, boxW - left - right - marL);
    const lineH = para.linePts ? para.linePts * scale : maxSize * LINE * (para.lineHeight || 1);
    // Tokens: words and spaces with their run; breaks
    const tokens = [];
    for (const r of runs) {
      if (r.br) { tokens.push({ br: true, run: r }); continue; }
      const parts = r._t.split(/(\s+)/);
      for (const part of parts) if (part) tokens.push({ str: part, run: r, space: /^\s+$/.test(part) });
    }
    // Greedy wrap
    const paraLines = [];
    let cur = [];
    let curW = 0;
    const firstW = width - Math.max(0, indent);
    const push = () => { paraLines.push(cur); cur = []; curW = 0; };
    for (const tok of tokens) {
      if (tok.br) { push(); continue; }
      const tw = measure(tok.str, tok.run);
      const limit = paraLines.length === 0 ? firstW : width;
      if (!tok.space && curW + tw > limit + 0.01 && cur.some((c) => !c.space) && text.wrap !== false) {
        while (cur.length && cur[cur.length - 1].space) cur.pop();
        push();
      }
      if (tok.space && cur.length === 0 && paraLines.length > 0) continue;
      if (!tok.space && tw > limit && text.wrap !== false) { // a word longer than the line: break it
        let s = '';
        for (const ch of tok.str) {
          if (measure(s + ch, tok.run) > limit && s) { cur.push({ ...tok, str: s, w: measure(s, tok.run) }); push(); s = ''; }
          s += ch;
        }
        tok.str = s;
      }
      const w = measure(tok.str, tok.run);
      cur.push({ ...tok, w });
      curW += w;
    }
    if (cur.length || !paraLines.length) push();
    // Place lines
    paraLines.forEach((ln, li) => {
      while (ln.length && ln[ln.length - 1].space) ln.pop();
      const lineMax = Math.max(maxSize * (ln.length ? 0 : 1), ...ln.map((t) => t.run.size));
      const lh = para.linePts ? para.linePts * scale : Math.max(lineH, lineMax * LINE * (para.lineHeight || 1));
      const textW = ln.reduce((a, t) => a + t.w, 0);
      const x0 = left + marL + (li === 0 ? Math.max(0, indent) : 0);
      const avail = (li === 0 ? firstW : width);
      let x = para.align === 'c' ? x0 + (avail - textW) / 2 : para.align === 'r' ? x0 + avail - textW : x0;
      const baseline = y + lh - lineMax * (LINE - ASC) - (lh - lineMax * LINE) * 0;
      const pieces = [];
      const deco = [];
      // merge adjacent tokens with the same run into one piece
      for (const t of ln) {
        const last = pieces[pieces.length - 1];
        if (last && last.run === t.run) { last.str += t.str; last.w += t.w; } else pieces.push({ x, baseline: baseline - (t.run.baseline ? t.run.baseline * t.run.size : 0), str: t.str, run: t.run, w: t.w });
        x += t.w;
      }
      for (const p of pieces) {
        if (p.run.highlight) deco.push({ kind: 'hl', x: p.x, y: baseline - p.run.size * ASC, w: p.w, h: p.run.size * LINE, color: p.run.highlight });
        if (p.run.underline) deco.push({ kind: 'ul', x: p.x, y: baseline + p.run.size * 0.12, w: p.w, h: Math.max(0.5, p.run.size * 0.06), color: p.run.color });
        if (p.run.field && opts.markFields) deco.push({ kind: 'field', x: p.x - 1, y: baseline - p.run.size * ASC - 1, w: p.w + 2, h: p.run.size * LINE + 2, filled: !!(opts.values && typeof opts.values[p.run.field] === 'string' && opts.values[p.run.field].trim()), field: p.run.field });
      }
      const bullet = li === 0 && para.bullet ? bulletFor(para, runs[0] || { size: 12, font: 'Inter Tight', color: '#000' }, ++autoNum, left + marL + indent, baseline) : null;
      if (!para.bullet) autoNum = 0;
      lines.push({ y, h: lh, pieces, deco, bullet, para: pi });
      y += lh;
    });
    y += (para.spaceAfter || 0) * scale;
  });
  return { lines, height: y };
}
function bulletFor(para, run, n, x, baseline) {
  const str = para.bullet.char || (/alpha/i.test(para.bullet.auto || '') ? `${String.fromCharCode(96 + n)}.` : `${n}.`);
  const r = { ...run, bold: false, italic: false, color: para.bullet.color || run.color, size: run.size * (para.bullet.char === '■' ? 0.7 : 1) };
  return { x, baseline, str, run: r };
}

// ------------------------------------------------------------------ geometry

const f = (n) => Math.round(n * 100) / 100;
export function shapePath(el) {
  const { w, h } = el;
  switch (el.shape) {
    case 'ellipse': { const rx = w / 2, ry = h / 2; return `M${f(w)} ${f(ry)}A${f(rx)} ${f(ry)} 0 1 1 0 ${f(ry)}A${f(rx)} ${f(ry)} 0 1 1 ${f(w)} ${f(ry)}Z`; }
    case 'roundRect': { const r = Math.min(w, h) * (el.radius ?? 0.17); return roundRect(w, h, r); }
    case 'line': return `M0 0L${f(w)} ${f(h)}`;
    case 'triangle': return `M${f(w / 2)} 0L${f(w)} ${f(h)}L0 ${f(h)}Z`;
    case 'chevron': { const k = Math.min(w, h) * 0.5; return `M0 0L${f(w - k)} 0L${f(w)} ${f(h / 2)}L${f(w - k)} ${f(h)}L0 ${f(h)}L${f(k)} ${f(h / 2)}Z`; }
    case 'path': return (el.paths || []).map((p) => scalePath(p.d, w, h)).join('');
    default: return `M0 0H${f(w)}V${f(h)}H0Z`;
  }
}
export function roundRect(w, h, r) {
  r = Math.max(0, Math.min(r, w / 2, h / 2));
  if (!r) return `M0 0H${f(w)}V${f(h)}H0Z`;
  return `M${f(r)} 0H${f(w - r)}A${f(r)} ${f(r)} 0 0 1 ${f(w)} ${f(r)}V${f(h - r)}A${f(r)} ${f(r)} 0 0 1 ${f(w - r)} ${f(h)}H${f(r)}A${f(r)} ${f(r)} 0 0 1 0 ${f(h - r)}V${f(r)}A${f(r)} ${f(r)} 0 0 1 ${f(r)} 0Z`;
}
function scalePath(d, w, h) {
  // d uses 0..1 coordinates (pptx-import customPaths); scale x by w and y by h.
  let i = 0;
  return d.replace(/-?\d*\.?\d+(?:e-?\d+)?/g, (m) => f(Number(m) * (i++ % 2 === 0 ? w : h)));
}

// ------------------------------------------------------------------ display list

/**
 * The display list of a slide. opts: { values, slideNumber, markFields (editor), showPlaceholders, media (deck.media) }.
 * Every item: { kind, el (element id or null), tf: { x, y, w, h, rot, flipH, flipV } | null, ... }.
 */
const untouched = (r) => r.ph != null && r.t === r.ph;
function dropPlaceholders(el) {
  if (!el.text || !el.text.paras.some((p) => p.runs.some(untouched))) return el;
  return { ...el, text: { ...el.text, paras: el.text.paras.map((p) => ({ ...p, bullet: p.runs.every((r) => untouched(r) || !r.t) ? null : p.bullet, runs: p.runs.map((r) => (untouched(r) ? { ...r, t: '' } : r)) })) } };
}
export function displayList(slide, deck, opts = {}) {
  const items = [];
  const bg = slide.bg || {};
  items.push({ kind: 'path', d: `M0 0H${deck.size.w}V${deck.size.h}H0Z`, fill: { color: bg.color || '#FFFFFF', alpha: 1, gradient: bg.gradient || null }, el: null, tf: null });
  if (bg.image) items.push({ kind: 'image', media: bg.image.media, crop: bg.image.crop, x: 0, y: 0, w: deck.size.w, h: deck.size.h, radius: 0, alpha: 1, el: null, tf: null });
  const dark = luminance(bg.color || '#FFFFFF') < 0.45 || !!bg.image;
  // Untouched placeholder words (a run whose text is still its `ph`, e.g. "EYEBROW") are blank on export and when presenting.
  const els = opts.showPlaceholders === false ? slide.elements.map(dropPlaceholders) : slide.elements;
  for (const el of els) items.push(...elementItems(el, deck, { ...opts, dark, room: textRoom(slide, el, deck) }));
  return items;
}

/**
 * How tall a top-anchored text box may grow: down to the next element below it that it overlaps horizontally (or
 * the slide's bottom margin). Boxes anchored to the middle or bottom, and text inside shapes with a fill, keep their
 * own height. Used by every renderer, so the editor, presenting and exports agree.
 */
export function textRoom(slide, el, deck) {
  if (!el.text || (el.text.anchor && el.text.anchor !== 't') || el.fill || el.rot) return 0;
  let limit = deck.size.h - 14;
  const bottom = el.y + el.h;
  for (const o of slide.elements) {
    if (o === el || o.type === 'shape' && !o.text) continue;
    if (o.x >= el.x + el.w - 1 || o.x + o.w <= el.x + 1) continue;
    if (o.y < bottom - 1) continue;
    limit = Math.min(limit, o.y - 4);
  }
  return Math.max(el.h, limit - el.y);
}

export function elementItems(el, deck, opts = {}) {
  const tf = { x: el.x, y: el.y, w: el.w, h: el.h, rot: el.rot || 0, flipH: !!el.flipH, flipV: !!el.flipV };
  const out = [];
  const alpha = el.alpha ?? 1;
  if (el.type === 'shape' || el.type === 'text') {
    if (el.fill || el.stroke) {
      if (el.shape === 'path') {
        for (const p of el.paths || []) out.push({ kind: 'path', d: scalePath(p.d, el.w, el.h), fill: p.fill ? el.fill : null, stroke: p.stroke ? el.stroke : null, alpha, el: el.id, tf });
      } else out.push({ kind: 'path', d: shapePath(el), fill: el.shape === 'line' ? null : el.fill, stroke: el.stroke, alpha, el: el.id, tf });
    }
    if (el.text) out.push({ kind: 'text', layout: layoutText(el.text, el.w, el.h, el.type === 'text' ? opts : { ...opts, room: 0 }), alpha, el: el.id, tf });
  } else if (el.type === 'image') {
    const userImage = el.field && opts.values && opts.values[el.field] && opts.values[el.field].media;
    const media = userImage || el.media;
    if (media) out.push({ kind: 'image', media, crop: userImage ? coverCrop(opts.values[el.field], el) : el.crop, x: 0, y: 0, w: el.w, h: el.h, radius: el.radius || 0, alpha, el: el.id, tf, contain: el.field && /logo/i.test(el.field) && !!userImage });
    else if (opts.showPlaceholders !== false) out.push({ kind: 'slot', w: el.w, h: el.h, radius: el.radius || 0, label: el.hint || 'Picture', field: el.field, dark: !!opts.dark, el: el.id, tf });
  } else if (el.type === 'table') out.push(...tableItems(el, opts, tf));
  else if (el.type === 'chart') out.push(...chartItems(el, deck, tf));
  return out;
}

/** Crop a person's picture so it covers the slot without stretching. */
function coverCrop(v, el) {
  if (!v.w || !v.h) return { l: 0, t: 0, r: 0, b: 0 };
  const ir = v.w / v.h, br = el.w / el.h;
  if (ir > br) { const cut = (1 - br / ir) / 2; return { l: cut, r: cut, t: 0, b: 0 }; }
  const cut = (1 - ir / br) / 2; return { l: 0, r: 0, t: cut, b: cut };
}

function tableItems(el, opts, tf) {
  const out = [];
  const scaleX = el.w / Math.max(1, el.cols.reduce((a, b) => a + b, 0));
  const colX = [0];
  for (const c of el.cols) colX.push(colX[colX.length - 1] + c * scaleX);
  // Row heights grow to fit their text, as in PowerPoint.
  const heights = el.rows.map((row) => {
    let hmax = row.h;
    row.cells.forEach((cell, ci) => {
      if (cell.hidden || !cell.text || (cell.span && cell.span.r > 1)) return;
      const w = colX[Math.min(el.cols.length, ci + (cell.span?.c || 1))] - colX[ci];
      const lay = layoutText({ ...cell.text, fit: 'none' }, w, 0, opts);
      hmax = Math.max(hmax, lay.height + cell.text.inset[1] + cell.text.inset[3]);
    });
    return hmax;
  });
  const rowY = [0];
  for (const h of heights) rowY.push(rowY[rowY.length - 1] + h);
  const borders = [];
  el.rows.forEach((row, ri) => row.cells.forEach((cell, ci) => {
    if (cell.hidden) return;
    const x = colX[ci], y = rowY[ri];
    const w = colX[Math.min(el.cols.length, ci + (cell.span?.c || 1))] - x;
    const h = rowY[Math.min(el.rows.length, ri + (cell.span?.r || 1))] - y;
    const ctf = { ...tf, cx: x, cy: y };
    if (cell.fill) out.push({ kind: 'path', d: `M${f(x)} ${f(y)}H${f(x + w)}V${f(y + h)}H${f(x)}Z`, fill: cell.fill, stroke: null, alpha: 1, el: el.id, tf });
    if (cell.text) out.push({ kind: 'text', layout: layoutText(cell.text, w, h, opts), alpha: 1, el: el.id, tf: ctf, cell: [ri, ci] });
    const b = cell.borders || {};
    if (b.t) borders.push([x, y, x + w, y, b.t]);
    if (b.b) borders.push([x, y + h, x + w, y + h, b.b]);
    if (b.l) borders.push([x, y, x, y + h, b.l]);
    if (b.r) borders.push([x + w, y, x + w, y + h, b.r]);
  }));
  for (const [x1, y1, x2, y2, s] of borders) out.push({ kind: 'path', d: `M${f(x1)} ${f(y1)}L${f(x2)} ${f(y2)}`, fill: null, stroke: s, alpha: 1, el: el.id, tf });
  return out;
}

function chartItems(el, deck, tf) {
  const out = [];
  const { kind = 'column', data = { labels: [], series: [] } } = el;
  const colors = el.colors && el.colors.length ? el.colors : deck.palette.slice(2, 8);
  const font = { font: el.font || 'Inter Tight', size: el.fontSize || 10, color: el.textColor || '#1C300B', bold: false };
  const txt = (str, x, y, align = 'l', run = font) => { const w = measure(str, run); out.push({ kind: 'label', x: align === 'c' ? x - w / 2 : align === 'r' ? x - w : x, y, str, run, el: el.id, tf }); };
  const series = data.series.filter((s) => s.values && s.values.length);
  const legendH = el.legend !== false && series.length > 1 && kind !== 'pie' && kind !== 'donut' ? font.size * 1.8 : 0;
  if (kind === 'pie' || kind === 'donut') {
    const vals = (series[0]?.values || []).map((v) => Math.max(0, Number(v) || 0));
    const total = vals.reduce((a, b) => a + b, 0) || 1;
    const r = Math.min(el.w * 0.5, el.h) / 2 - 4;
    const cx = r + 4, cy = el.h / 2;
    let a0 = -Math.PI / 2;
    vals.forEach((v, i) => {
      const a1 = a0 + (v / total) * Math.PI * 2;
      const large = a1 - a0 > Math.PI ? 1 : 0;
      const p = (a, rr) => `${f(cx + rr * Math.cos(a))} ${f(cy + rr * Math.sin(a))}`;
      const inner = kind === 'donut' ? r * 0.58 : 0;
      const d = vals.length === 1 ? `M${f(cx - r)} ${f(cy)}A${f(r)} ${f(r)} 0 1 1 ${f(cx + r)} ${f(cy)}A${f(r)} ${f(r)} 0 1 1 ${f(cx - r)} ${f(cy)}Z`
        : inner ? `M${p(a0, r)}A${f(r)} ${f(r)} 0 ${large} 1 ${p(a1, r)}L${p(a1, inner)}A${f(inner)} ${f(inner)} 0 ${large} 0 ${p(a0, inner)}Z` : `M${f(cx)} ${f(cy)}L${p(a0, r)}A${f(r)} ${f(r)} 0 ${large} 1 ${p(a1, r)}Z`;
      out.push({ kind: 'path', d, fill: { color: colors[i % colors.length], alpha: 1 }, stroke: { color: '#FFFFFF', width: 1, alpha: 1 }, alpha: 1, el: el.id, tf });
      a0 = a1;
    });
    // legend at the right
    const lx = cx + r + 16;
    (data.labels || []).forEach((l, i) => {
      const y = el.h / 2 - (data.labels.length * font.size * 1.6) / 2 + i * font.size * 1.6;
      out.push({ kind: 'path', d: `M${f(lx)} ${f(y)}h${font.size}v${font.size}h-${font.size}Z`, fill: { color: colors[i % colors.length], alpha: 1 }, stroke: null, alpha: 1, el: el.id, tf });
      const pct = el.labels !== false ? ` · ${Math.round((vals[i] / total) * 100)}%` : '';
      txt(`${l}${pct}`, lx + font.size * 1.5, y + font.size * 0.85);
    });
    return out;
  }
  if (el.style === 'brand' || kind === 'stacked' || kind === 'bar') return brandChartItems(el, colors, font, series, data, out, txt);
  const n = Math.max(0, ...series.map((s) => s.values.length));
  const max = Math.max(1, ...series.flatMap((s) => s.values.map((v) => Number(v) || 0)));
  const nice = niceMax(max);
  const padL = measure(String(nice), font) + 8, padB = font.size * 1.8, padT = font.size + legendH;
  const W = el.w - padL - 4, H = el.h - padB - padT;
  // gridlines
  for (let g = 0; g <= 4; g++) {
    const y = padT + H - (H * g) / 4;
    out.push({ kind: 'path', d: `M${f(padL)} ${f(y)}H${f(padL + W)}`, fill: null, stroke: { color: '#D9DCCF', width: 0.5, alpha: 1 }, alpha: 1, el: el.id, tf });
    txt(fmtNum((nice * g) / 4), padL - 4, y + font.size * 0.35, 'r');
  }
  const group = W / Math.max(1, n);
  if (kind === 'line') {
    series.forEach((s, si) => {
      const pts = s.values.map((v, i) => [padL + group * (i + 0.5), padT + H - (H * (Number(v) || 0)) / nice]);
      out.push({ kind: 'path', d: pts.map((p, i) => `${i ? 'L' : 'M'}${f(p[0])} ${f(p[1])}`).join(''), fill: null, stroke: { color: colors[si % colors.length], width: 2, alpha: 1 }, alpha: 1, el: el.id, tf });
      for (const p of pts) out.push({ kind: 'path', d: `M${f(p[0] + 2.5)} ${f(p[1])}A2.5 2.5 0 1 1 ${f(p[0] - 2.5)} ${f(p[1])}A2.5 2.5 0 1 1 ${f(p[0] + 2.5)} ${f(p[1])}Z`, fill: { color: colors[si % colors.length], alpha: 1 }, stroke: null, alpha: 1, el: el.id, tf });
    });
  } else {
    const bw = (group * 0.7) / Math.max(1, series.length);
    series.forEach((s, si) => s.values.forEach((v, i) => {
      const val = Number(v) || 0;
      const bh = (H * val) / nice;
      const x = padL + group * i + group * 0.15 + bw * si;
      out.push({ kind: 'path', d: `M${f(x)} ${f(padT + H - bh)}h${f(bw)}v${f(bh)}h-${f(bw)}Z`, fill: { color: colors[si % colors.length], alpha: 1 }, stroke: null, alpha: 1, el: el.id, tf });
      if (el.labels !== false && bh > font.size) txt(fmtNum(val), x + bw / 2, padT + H - bh - 3, 'c');
    }));
  }
  (data.labels || []).forEach((l, i) => txt(String(l).slice(0, 18), padL + group * (i + 0.5), padT + H + font.size * 1.3, 'c'));
  if (legendH) {
    let lx = padL;
    series.forEach((s, si) => {
      out.push({ kind: 'path', d: `M${f(lx)} 2h${font.size}v${font.size}h-${font.size}Z`, fill: { color: colors[si % colors.length], alpha: 1 }, stroke: null, alpha: 1, el: el.id, tf });
      txt(s.name || `Series ${si + 1}`, lx + font.size * 1.4, font.size * 0.9 + 2);
      lx += font.size * 2.4 + measure(s.name || `Series ${si + 1}`, font);
    });
  }
  return out;
}
/**
 * Charts in the deck's style (style 'brand'; the 'stacked' and 'bar' kinds always): no gridlines or value axis, one
 * baseline hairline, values written on the bars, small square legend keys, the deck's dark and accent colours.
 */
function brandChartItems(el, colors, font, series, data, out, txt) {
  const { kind = 'column' } = el;
  const n = Math.max(0, ...series.map((s) => s.values.length));
  const val = (v) => Number(v) || 0;
  const tf = { x: el.x, y: el.y, w: el.w, h: el.h, rot: el.rot || 0, flipH: false, flipV: false };
  const rect = (x, y, w, h, color) => out.push({ kind: 'path', d: `M${f(x)} ${f(y)}h${f(w)}v${f(h)}h-${f(w)}Z`, fill: { color, alpha: 1 }, stroke: null, alpha: 1, el: el.id, tf });
  const on = (color) => (luminance(color) < 0.45 ? '#F5F6EE' : '#1E1E1E');
  const bold = { ...font, bold: true };
  const legendH = el.legend !== false && series.length > 1 ? font.size * 2 : 0;
  if (legendH) {
    let lx = 0;
    series.forEach((s, si) => {
      rect(lx, 2, font.size * 0.8, font.size * 0.8, colors[si % colors.length]);
      txt(s.name || `Series ${si + 1}`, lx + font.size * 1.2, font.size * 0.85 + 2);
      lx += font.size * 2.2 + measure(s.name || `Series ${si + 1}`, font);
    });
  }
  if (kind === 'bar') {
    const labelW = Math.min(el.w * 0.32, Math.max(...(data.labels || ['']).map((l) => measure(String(l), font))) + 10);
    const max = Math.max(1, ...series.flatMap((s) => s.values.map(val)));
    const top = legendH, rowH = (el.h - top) / Math.max(1, n), barW = el.w - labelW - measure(fmtNum(max), bold) - 10;
    for (let i = 0; i < n; i++) {
      const y = top + i * rowH, bh = Math.min(rowH * 0.5, 18) / Math.max(1, series.length);
      txt(String((data.labels || [])[i] ?? '').slice(0, 28), 0, y + rowH / 2 + font.size * 0.35);
      series.forEach((s, si) => {
        const v = val(s.values[i]), w = (barW * v) / max, by = y + rowH / 2 - (bh * series.length) / 2 + si * bh;
        rect(labelW, by, Math.max(1, w), bh - 1, colors[si % colors.length]);
        if (el.labels !== false) txt(fmtNum(v), labelW + w + 5, by + bh / 2 + font.size * 0.35, 'l', bold);
      });
    }
    return out;
  }
  const padB = font.size * 2, top = legendH + font.size * 1.6, H = el.h - padB - top, W = el.w;
  const totals = Array.from({ length: n }, (_, i) => series.reduce((a, s) => a + val(s.values[i]), 0));
  const max = Math.max(1, ...(kind === 'stacked' ? totals : series.flatMap((s) => s.values.map(val))));
  const group = W / Math.max(1, n);
  out.push({ kind: 'path', d: `M0 ${f(top + H)}H${f(W)}`, fill: null, stroke: { color: font.color, width: 0.75, alpha: 0.35 }, alpha: 1, el: el.id, tf });
  for (let i = 0; i < n; i++) {
    if (kind === 'stacked') {
      const bw = Math.min(group * 0.56, 120), bx = group * i + (group - bw) / 2;
      let yy = top + H;
      series.forEach((s, si) => {
        const v = val(s.values[i]), bh = (H * v) / max, color = colors[si % colors.length];
        yy -= bh;
        rect(bx, yy, bw, bh, color);
        if (el.labels !== false && bh > font.size * 1.6) txt(fmtNum(v), bx + bw / 2, yy + bh / 2 + font.size * 0.35, 'c', { ...bold, color: on(color) });
      });
      if (el.labels !== false) txt(fmtNum(totals[i]), bx + bw / 2, yy - 5, 'c', { ...bold, size: font.size * 1.3 });
    } else {
      const bw = Math.min((group * 0.62) / Math.max(1, series.length), 70);
      series.forEach((s, si) => {
        const v = val(s.values[i]), bh = (H * v) / max, bx = group * i + (group - bw * series.length) / 2 + bw * si;
        rect(bx, top + H - bh, bw - 2, bh, colors[si % colors.length]);
        if (el.labels !== false) txt(fmtNum(v), bx + bw / 2 - 1, top + H - bh - 4, 'c', bold);
      });
    }
    txt(String((data.labels || [])[i] ?? '').slice(0, 18), group * (i + 0.5), top + H + font.size * 1.4, 'c');
  }
  return out;
}
function luminance(hex) { if (!hex || hex[0] !== '#') return 1; const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255); return 0.2126 * r + 0.7152 * g + 0.0722 * b; }
function niceMax(v) { const p = 10 ** Math.floor(Math.log10(v)); const m = v / p; return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 2.5 ? 2.5 : m <= 5 ? 5 : 10) * p; }
const fmtNum = (v) => (Math.abs(v) >= 1000 ? `${Math.round(v / 100) / 10}k` : String(Math.round(v * 10) / 10));

// ------------------------------------------------------------------ SVG

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const tfAttr = (tf) => {
  if (!tf) return '';
  let t = `translate(${f(tf.x)} ${f(tf.y)})`;
  if (tf.rot) t += ` rotate(${f(tf.rot)} ${f(tf.w / 2)} ${f(tf.h / 2)})`;
  if (tf.flipH || tf.flipV) t += ` translate(${tf.flipH ? f(tf.w) : 0} ${tf.flipV ? f(tf.h) : 0}) scale(${tf.flipH ? -1 : 1} ${tf.flipV ? -1 : 1})`;
  return t;
};

/**
 * SVG markup for a slide. opts: { mediaUrl(id) → url, values, slideNumber, markFields, idPrefix, title }.
 * The SVG is 720×405 user units (pt) and scales to its container.
 */
export function slideSvg(slide, deck, opts = {}) {
  const items = displayList(slide, deck, opts);
  return listSvg(items, deck, opts);
}
export function listSvg(items, deck, opts = {}) {
  const defs = [];
  let n = 0;
  const pre = opts.idPrefix || `r${Math.random().toString(36).slice(2, 7)}`;
  const paint = (p) => {
    if (!p) return 'none';
    if (p.gradient && p.gradient.stops && p.gradient.stops.length > 1) {
      const id = `${pre}g${n++}`;
      const a = ((p.gradient.angle || 0) * Math.PI) / 180;
      const x2 = 0.5 + Math.cos(a) / 2, y2 = 0.5 + Math.sin(a) / 2;
      defs.push(`<linearGradient id="${id}" x1="${f(1 - x2)}" y1="${f(1 - y2)}" x2="${f(x2)}" y2="${f(y2)}">${p.gradient.stops.map((s) => `<stop offset="${f(s.at)}" stop-color="${s.color}" stop-opacity="${s.alpha ?? 1}"/>`).join('')}</linearGradient>`);
      return `url(#${id})`;
    }
    return p.color;
  };
  const body = items.map((it) => {
    const g = it.tf ? `<g transform="${tfAttr(it.tf)}"${it.alpha != null && it.alpha < 1 ? ` opacity="${it.alpha}"` : ''}${it.el ? ` data-el="${esc(it.el)}"` : ''}>` : '<g>';
    if (it.kind === 'path') {
      const s = it.stroke;
      return `${g}<path d="${it.d}" fill="${paint(it.fill)}"${it.fill && it.fill.alpha != null && it.fill.alpha < 1 ? ` fill-opacity="${it.fill.alpha}"` : ''}${s ? ` stroke="${s.color}" stroke-width="${s.width}"${s.alpha != null && s.alpha < 1 ? ` stroke-opacity="${s.alpha}"` : ''}${s.dash ? ` stroke-dasharray="${s.dash === 'dot' ? `${s.width} ${s.width * 2}` : `${s.width * 4} ${s.width * 3}`}"` : ''}` : ''}/></g>`;
    }
    if (it.kind === 'image') {
      const m = deck.media[it.media] || opts.extraMedia?.[it.media] || {};
      const url = opts.mediaUrl ? opts.mediaUrl(it.media) : '';
      const c = it.crop || { l: 0, t: 0, r: 0, b: 0 };
      const vw = Math.max(0.0001, 1 - c.l - c.r), vh = Math.max(0.0001, 1 - c.t - c.b);
      const id = `${pre}c${n++}`;
      defs.push(`<clipPath id="${id}"><path d="${it.radius ? roundRect(it.w, it.h, Math.min(it.w, it.h) * it.radius) : `M0 0H${f(it.w)}V${f(it.h)}H0Z`}"/></clipPath>`);
      let iw = it.w / vw, ih = it.h / vh, ix = -c.l * iw, iy = -c.t * ih;
      if (it.contain && m.w && m.h) { const s = Math.min(it.w / m.w, it.h / m.h); iw = m.w * s; ih = m.h * s; ix = (it.w - iw) / 2; iy = (it.h - ih) / 2; }
      return `${g}<g clip-path="url(#${id})"><image href="${esc(url)}" x="${f(ix)}" y="${f(iy)}" width="${f(iw)}" height="${f(ih)}" preserveAspectRatio="none"/></g></g>`;
    }
    if (it.kind === 'slot') {
      const fs = f(Math.max(6, Math.min(10, it.w / 16)));
      return `${g}<path class="slot" data-field="${esc(it.field || '')}" d="${roundRect(it.w, it.h, Math.min(it.w, it.h) * (it.radius || 0))}" fill="${it.dark ? '#FFFFFF' : '#1C300B'}" fill-opacity="0.06"/><text x="${f(it.w / 2)}" y="${f(it.h / 2 - 2)}" text-anchor="middle" font-family="Inter Tight" font-weight="600" font-size="${fs}" fill="${it.dark ? '#F5F6EE' : '#1C300B'}">Add a photo</text><text x="${f(it.w / 2)}" y="${f(it.h / 2 + Number(fs) + 2)}" text-anchor="middle" font-family="Inter Tight" font-size="${fs}" fill="${it.dark ? '#F5F6EE' : '#1C300B'}" fill-opacity="0.75">${esc(it.label.slice(0, 48))}</text></g>`;
    }
    if (it.kind === 'label') return `${g}${textEl(it.x, it.y, it.str, it.run)}</g>`;
    if (it.kind === 'text') {
      const ox = it.tf.cx || 0, oy = it.tf.cy || 0;
      let s = '';
      for (const line of it.layout.lines) {
        for (const d of line.deco) {
          if (d.kind === 'hl') s += `<rect x="${f(ox + d.x)}" y="${f(oy + d.y)}" width="${f(d.w)}" height="${f(d.h)}" fill="${d.color}"/>`;
          else if (d.kind === 'ul') s += `<rect x="${f(ox + d.x)}" y="${f(oy + d.y)}" width="${f(d.w)}" height="${f(d.h)}" fill="${d.color}"/>`;
          else if (d.kind === 'field') s += `<rect class="fld${d.filled ? ' ok' : ''}" data-field="${esc(d.field)}" x="${f(ox + d.x)}" y="${f(oy + d.y)}" width="${f(d.w)}" height="${f(d.h)}" rx="2" fill="${d.filled ? '#DAFF6B' : '#FFD54A'}" fill-opacity="${d.filled ? 0 : 0.55}"/>`; // a filled detail is no longer marked (still clickable to change)
        }
        if (line.bullet) s += textEl(ox + line.bullet.x, oy + line.bullet.baseline, line.bullet.str, line.bullet.run);
        for (const p of line.pieces) if (p.str.trim()) s += textEl(ox + p.x, oy + p.baseline, p.str, p.run);
      }
      return `${g}${s}</g>`;
    }
    return '';
  }).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${deck.size.w} ${deck.size.h}" ${opts.title ? `role="img" aria-label="${esc(opts.title)}"` : 'aria-hidden="true"'} preserveAspectRatio="xMidYMid meet"><defs>${defs.join('')}</defs>${body}</svg>`;
}
function textEl(x, y, str, run) {
  return `<text x="${f(x)}" y="${f(y)}" font-family="${esc(run.font || 'Inter Tight')}" font-size="${f(run.size)}" font-weight="${run.weight || (run.bold ? 700 : 400)}"${run.italic ? ' font-style="italic"' : ''} fill="${run.color || '#000'}"${run.alpha != null && run.alpha < 1 ? ` fill-opacity="${run.alpha}"` : ''}${run.tracking ? ` letter-spacing="${f(run.tracking)}"` : ''} xml:space="preserve">${esc(str)}</text>`;
}

// ------------------------------------------------------------------ canvas

/**
 * Draw a slide onto a 2D context at `scale` px per pt. `images` maps media id → a drawable (HTMLImageElement /
 * ImageBitmap), already loaded. Fonts must be loaded first (document.fonts.load).
 */
export function drawSlide(ctx, slide, deck, { scale = 2, images = {}, values, slideNumber } = {}) {
  const items = displayList(slide, deck, { values, slideNumber, showPlaceholders: false });
  ctx.save();
  ctx.scale(scale, scale);
  for (const it of items) {
    ctx.save();
    if (it.tf) {
      ctx.translate(it.tf.x, it.tf.y);
      if (it.tf.rot) { ctx.translate(it.tf.w / 2, it.tf.h / 2); ctx.rotate((it.tf.rot * Math.PI) / 180); ctx.translate(-it.tf.w / 2, -it.tf.h / 2); }
      if (it.tf.flipH || it.tf.flipV) { ctx.translate(it.tf.flipH ? it.tf.w : 0, it.tf.flipV ? it.tf.h : 0); ctx.scale(it.tf.flipH ? -1 : 1, it.tf.flipV ? -1 : 1); }
    }
    ctx.globalAlpha = it.alpha ?? 1;
    if (it.kind === 'path') {
      const p = new Path2D(it.d);
      if (it.fill) {
        if (it.fill.gradient && it.fill.gradient.stops?.length > 1) {
          const box = it.tf ? { w: it.tf.w, h: it.tf.h } : deck.size;
          const a = ((it.fill.gradient.angle || 0) * Math.PI) / 180;
          const gr = ctx.createLinearGradient(box.w * (0.5 - Math.cos(a) / 2), box.h * (0.5 - Math.sin(a) / 2), box.w * (0.5 + Math.cos(a) / 2), box.h * (0.5 + Math.sin(a) / 2));
          for (const s of it.fill.gradient.stops) gr.addColorStop(Math.max(0, Math.min(1, s.at)), withAlpha(s.color, s.alpha ?? 1));
          ctx.fillStyle = gr;
        } else ctx.fillStyle = withAlpha(it.fill.color, it.fill.alpha ?? 1);
        ctx.fill(p);
      }
      if (it.stroke) {
        ctx.strokeStyle = withAlpha(it.stroke.color, it.stroke.alpha ?? 1);
        ctx.lineWidth = it.stroke.width;
        ctx.setLineDash(it.stroke.dash === 'dot' ? [it.stroke.width, it.stroke.width * 2] : it.stroke.dash ? [it.stroke.width * 4, it.stroke.width * 3] : []);
        ctx.stroke(p);
      }
    } else if (it.kind === 'image') {
      const img = images[it.media];
      if (img) {
        ctx.save();
        ctx.clip(new Path2D(it.radius ? roundRect(it.w, it.h, Math.min(it.w, it.h) * it.radius) : `M0 0H${it.w}V${it.h}H0Z`));
        const iw0 = img.naturalWidth || img.width, ih0 = img.naturalHeight || img.height;
        if (it.contain) { const s = Math.min(it.w / iw0, it.h / ih0); ctx.drawImage(img, (it.w - iw0 * s) / 2, (it.h - ih0 * s) / 2, iw0 * s, ih0 * s); } else {
          const c = it.crop || { l: 0, t: 0, r: 0, b: 0 };
          const sx = c.l * iw0, sy = c.t * ih0, sw = Math.max(1, (1 - c.l - c.r) * iw0), sh = Math.max(1, (1 - c.t - c.b) * ih0);
          ctx.drawImage(img, sx, sy, sw, sh, 0, 0, it.w, it.h);
        }
        ctx.restore();
      }
    } else if (it.kind === 'label') drawText(ctx, it.x, it.y, it.str, it.run);
    else if (it.kind === 'text') {
      const ox = it.tf.cx || 0, oy = it.tf.cy || 0;
      for (const line of it.layout.lines) {
        for (const d of line.deco) if (d.kind !== 'field') { ctx.fillStyle = d.color; ctx.fillRect(ox + d.x, oy + d.y, d.w, d.h); }
        if (line.bullet) drawText(ctx, ox + line.bullet.x, oy + line.bullet.baseline, line.bullet.str, line.bullet.run);
        for (const p of line.pieces) if (p.str.trim()) drawText(ctx, ox + p.x, oy + p.baseline, p.str, p.run);
      }
    }
    ctx.restore();
  }
  ctx.restore();
}
function drawText(ctx, x, y, str, run) {
  ctx.font = fontCss(run);
  ctx.fillStyle = withAlpha(run.color || '#000', run.alpha ?? 1);
  if ('letterSpacing' in ctx) ctx.letterSpacing = `${run.tracking || 0}px`;
  ctx.textBaseline = 'alphabetic';
  ctx.fillText(str, x, y);
}
function withAlpha(hex, a) {
  if (a >= 1 || !hex || hex[0] !== '#') return hex;
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  return `rgba(${r},${g},${b},${a})`;
}
