// Charts and infographics in the deck's own style (owner, 21 Dec 2026: "the main reusable options … as template
// options … styles to match our deck … blends in and doesn't stand out against the brand styling"). Studied from the
// reference deck the brand team shared (style only; no content copied): two-tone (the deck's dark and its accent) on soft tinted panels, hairline rules instead
// of borders, big figures in the display face, small letter-spaced labels, values written on the bars, no shadows and
// no gridlines. Every option is built from the brand kit (./brand.js), so it matches whatever template it is used in.
//
//   INFOGRAPHICS                         [{ id, name, about }] in menu order
//   buildInfographic(id, kit, tone, area) → elements (one shared `group`, so they move together; text is editable)

import { luminance, contrast } from './brand.js';

const uid = (p) => p + Math.random().toString(36).slice(2, 9);
const hex2 = (c) => { const n = parseInt(String(c).slice(1, 7), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; };
/** a → b by t (0..1), as #RRGGBB. */
export function mix(a, b, t) {
  const p = hex2(a), q = hex2(b);
  return `#${p.map((v, i) => Math.round(v + (q[i] - v) * t).toString(16).padStart(2, '0')).join('').toUpperCase()}`;
}

export const INFOGRAPHICS = [
  { id: 'stats', name: 'Stat tiles', about: 'Three or four headline numbers; the first one stands out' },
  { id: 'callout', name: 'Big number callout', about: 'One figure in a dark panel, with supporting numbers beside it' },
  { id: 'stacked', name: 'Stacked columns', about: 'Compare totals and what they are made of, in two tones' },
  { id: 'bars', name: 'Horizontal bars', about: 'Rank or compare a handful of values' },
  { id: 'table', name: 'Data table', about: 'Rows and columns with a dark header and a total row' },
  { id: 'columns', name: 'Numbered columns', about: 'Three priorities or pillars, each with a measure at the foot' },
  { id: 'timeline', name: 'Timeline', about: 'Dated steps on a line; the latest one highlighted' },
  { id: 'funnel', name: 'Funnel', about: 'Stages that narrow, each with a line of detail' },
  { id: 'journey', name: 'Before → now → next', about: 'Where we were, where we are, where we are going' },
  { id: 'org', name: 'Org chart', about: 'A lead and three teams, with what each owns' },
  { id: 'hub', name: 'Hub and spoke', about: 'One idea at the centre, connected to five groups' },
  { id: 'progress', name: 'Results with progress', about: 'Each result with its figure and a bar showing how far along' },
  { id: 'pair', name: 'Two panels', about: 'Two halves of one idea, joined by a plus' },
];

/** The colours an infographic uses on an off-white ('light') or off-black ('dark') slide. `strong` is the panel that
 * stands out and `pop` the figure written on it; `accent` is the second tone (bars, the last step, the teams). */
export function roles(kit, tone) {
  const bg = kit.bg[tone];
  const accent = kit.headline.color?.dark && luminance(kit.headline.color.dark) > 0.5 ? kit.headline.color.dark : '#DAFF6B';
  // Secondary words are as soft as they can be while still reading on a tinted panel (WCAG 4.5:1).
  const soft = (ink, bg, tint) => { for (let t = 0.4; t > 0; t -= 0.02) { const m = mix(ink, bg, t); if (contrast(m, tint) >= 4.6) return m; } return ink; };
  if (tone === 'dark') {
    const ink = kit.text.dark;
    // On off-black the accent is the strong colour and a lighter grey takes the second tone.
    return { bg, ink, muted: soft(ink, bg, mix(bg, ink, 0.09)), rule: mix(bg, ink, 0.28), tint: mix(bg, ink, 0.09), strong: accent, onStrong: kit.bg.dark, pop: kit.bg.dark, hi: accent, accent: mix(bg, ink, 0.26), onAccent: ink };
  }
  const ink = kit.text.light;
  return { bg, ink, muted: soft(ink, bg, mix(bg, ink, 0.07)), rule: mix(bg, ink, 0.22), tint: mix(bg, ink, 0.07), strong: kit.bg.dark, onStrong: kit.bg.light, pop: accent, hi: accent, accent, onAccent: kit.bg.dark };
}

function maker(kit, tone) {
  const c = roles(kit, tone);
  const group = uid('g');
  const els = [];
  const head = kit.headline, body = kit.body, label = kit.label;
  const box = (x, y, w, h, fill, o = {}) => els.push({ id: uid('e'), type: 'shape', shape: o.round ? 'roundRect' : o.shape || 'rect', radius: o.round || undefined, x, y, w, h, rot: 0, alpha: 1, design: false, group, fill: { color: fill, alpha: 1 }, stroke: o.stroke ? { color: o.stroke, width: o.sw || 0.75, alpha: 1 } : null });
  const line = (x1, y1, x2, y2, color, width = 0.75, dash) => els.push({ id: uid('e'), type: 'shape', shape: 'line', x: Math.min(x1, x2), y: Math.min(y1, y2), w: Math.max(0.01, Math.abs(x2 - x1)), h: Math.max(0.01, Math.abs(y2 - y1)), rot: 0, alpha: 1, design: false, group, ...((x2 - x1) * (y2 - y1) < 0 ? { flipH: true } : {}), fill: null, stroke: { color, width, alpha: 1, ...(dash ? { dash } : {}) } });
  const text = (x, y, w, h, t, st, o = {}) => {
    const lines = String(t).split('\n');
    const ws = kit.weights?.[st.font];
    const bold = (o.bold ?? st.weight >= 700) && (!ws || !ws.length || ws.includes(700)); // only weights the deck uses
    const run = (s) => ({ t: st.caps || o.caps ? s.toUpperCase() : s, font: st.font, size: o.size || st.size, bold, italic: false, color: o.color || c.ink, ...(st.weight && st.weight !== 400 && st.weight !== 700 && o.bold == null ? { weight: st.weight } : {}) });
    els.push({ id: uid('e'), type: 'text', x, y, w, h, rot: 0, alpha: 1, design: false, group, text: { anchor: o.anchor || 't', inset: [0, 0, 0, 0], wrap: true, fit: 'none', paras: lines.map((s) => ({ align: o.align || 'l', level: 0, bullet: o.bullet ? { char: '•' } : null, marL: o.bullet ? 9 : 0, indent: o.bullet ? -9 : 0, lineHeight: o.lh || 1.05, spaceBefore: 0, spaceAfter: o.gap || 0, runs: [run(s)] })) } });
  };
  return { c, els, box, line, text, head, body, label, group, figure: (n) => ({ ...head, size: n }) };
}

const sz = (st, n) => ({ ...st, size: n });

/** The elements of one infographic in area { x, y, w, h } (slide points). */
export function buildInfographic(id, kit, tone, area) {
  const m = maker(kit, tone);
  const { c, box, line, text, body, label } = m;
  const { x, y, w } = area;
  let { h } = area;
  const L = sz(label, Math.min(9, label.size || 9));
  const B = sz(body, Math.min(11, body.size || 11));
  const small = sz(body, 9);
  switch (id) {
    case 'stats': {
      const n = 4, gap = 10, tw = (w - gap * (n - 1)) / n, th = Math.min(h, 104);
      const data = [['00%', 'What this number shows'], ['00', 'What this number shows'], ['00', 'What this number shows'], ['00%', 'What this number shows']];
      data.forEach(([num, lab], i) => {
        const tx = x + i * (tw + gap), dark = i === 0;
        box(tx, y, tw, th, dark ? c.strong : c.tint);
        text(tx + 14, y + 14, tw - 28, 40, num, m.figure(30), { color: dark ? c.pop : c.ink });
        text(tx + 14, y + th - 34, tw - 28, 22, lab, B, { color: dark ? c.onStrong : c.muted });
      });
      break;
    }
    case 'callout': {
      const pw = w * 0.36;
      box(x, y, pw, h, c.strong);
      text(x + 18, y + 18, pw - 36, 18, 'The headline figure', L, { color: c.pop, caps: true });
      text(x + 18, y + 40, pw - 36, 56, '00%', m.figure(40), { color: c.pop });
      text(x + 18, y + 100, pw - 36, h - 118, 'One sentence on what the figure means and where it comes from.', B, { color: c.onStrong, lh: 1.2 });
      const rx = x + pw + 24, rw = w - pw - 24, rows = [['00', 'A supporting figure and what it measures'], ['00', 'A supporting figure and what it measures'], ['00%', 'A supporting figure and what it measures']];
      const rh = h / rows.length;
      rows.forEach(([num, lab], i) => {
        const ry = y + i * rh;
        if (i) line(rx, ry, rx + rw, ry, c.rule);
        text(rx, ry + 10, rw * 0.42, rh - 16, num, m.figure(26));
        text(rx + rw * 0.45, ry + 14, rw * 0.55, rh - 20, lab, B, { color: c.muted, lh: 1.2 });
      });
      break;
    }
    case 'stacked':
    case 'bars': {
      const stacked = id === 'stacked';
      if (!stacked) text(x, y, w, 14, 'What the bars measure', L, { color: c.muted, caps: true });
      m.els.push({ id: uid('e'), type: 'chart', kind: stacked ? 'stacked' : 'bar', style: 'brand', x, y: stacked ? y : y + 24, w: stacked ? w * 0.6 : w, h: stacked ? h : Math.min(h - 24, 4 * 40), rot: 0, alpha: 1, design: false, group: m.group,
        data: stacked ? { labels: ['Year one', 'Year two'], series: [{ name: 'Part A', values: [60, 30] }, { name: 'Part B', values: [20, 40] }] }
          : { labels: ['Item one', 'Item two', 'Item three', 'Item four'], series: [{ name: 'Value', values: [80, 20, 50, 35] }] },
        colors: [c.strong, c.accent], font: kit.body.font, textColor: c.ink, legend: true, labels: true });
      if (stacked) {
        const nx = x + w * 0.64, nw = w * 0.36;
        text(nx, y + 10, nw, 16, 'What changed', L, { color: c.muted, caps: true });
        text(nx, y + 30, nw, 54, 'The one thing to take from this chart', sz(m.head, 16), { lh: 1.15 });
        text(nx, y + 92, nw, h - 92, 'A sentence or two of context: what moved, and why it matters to this audience.', B, { color: c.muted, lh: 1.25 });
      }
      break;
    }
    case 'table': {
      const cols = [0.34, 0.22, 0.22, 0.22];
      const head = ['', 'Before', 'After', 'Change'];
      const rows = [['Row one', '00', '00', '00%'], ['Row two', '00', '00', '00%'], ['Row three', '00', '00', '00%'], ['Row four', '00', '00', '00%'], ['Total', '00', '00', '00%']];
      const rh = Math.min(28, (h - 8) / (rows.length + 1));
      let cx = x;
      box(x, y, w, rh, c.strong);
      cols.forEach((cw, i) => {
        const ww = w * cw;
        text(cx + 8, y, ww - 16, rh, head[i], L, { color: c.onStrong, caps: true, align: i ? 'r' : 'l', anchor: 'm', bold: true });
        cx += ww;
      });
      rows.forEach((r, ri) => {
        const ry = y + rh * (ri + 1) + 4;
        const total = ri === rows.length - 1;
        if (total) box(x, ry, w, rh, c.tint);
        else line(x, ry + rh, x + w, ry + rh, c.rule);
        let ccx = x;
        cols.forEach((cw, i) => { const ww = w * cw; text(ccx + 8, ry, ww - 16, rh, r[i], B, { align: i ? 'r' : 'l', anchor: 'm', bold: total }); ccx += ww; });
      });
      break;
    }
    case 'columns': {
      const n = 3, gap = 12, cw = (w - gap * (n - 1)) / n;
      const data = [['01', 'The first priority', 'What we will do\nWho is involved\nWhat changes', 'How we will measure it'],
        ['02', 'The second priority', 'What we will do\nWho is involved\nWhat changes', 'How we will measure it'],
        ['03', 'The third priority', 'What we will do\nWho is involved\nWhat changes', 'How we will measure it']];
      data.forEach(([num, title, items, kpi], i) => {
        const cx = x + i * (cw + gap);
        line(cx, y, cx + cw, y, c.ink, 1.5);
        text(cx, y + 10, cw, 16, `Priority ${num}`, L, { color: c.muted, caps: true });
        text(cx, y + 28, cw, 36, title, sz(m.head, 15), { lh: 1.1 });
        text(cx, y + 70, cw, h - 140, items, small, { bullet: true, lh: 1.2, gap: 3, color: c.muted });
        box(cx, y + h - 56, cw, 56, c.tint);
        text(cx + 10, y + h - 48, cw - 20, 12, 'KPI', L, { caps: true, color: c.muted });
        text(cx + 10, y + h - 33, cw - 20, 26, kpi, B, { lh: 1.15 });
      });
      break;
    }
    case 'timeline': {
      const n = 4, step = w / n, ly = y + 30;
      const data = [['Step 1', 'Start', 'What happens at this step'], ['Step 2', 'Next', 'What happens at this step'], ['Step 3', 'Then', 'What happens at this step'], ['Step 4', 'Result', 'Where it lands']];
      line(x + step / 2, ly, x + w - step / 2, ly, c.rule, 1);
      data.forEach(([when, title, sub], i) => {
        const cx = x + i * step, last = i === n - 1;
        text(cx, y, step, 14, when, small, { align: 'c', bold: true });
        box(cx + step / 2 - 5, ly - 5, 10, 10, last ? c.hi : c.bg, { shape: 'ellipse', stroke: c.ink, sw: 1 });
        const cy = ly + 22, ch = Math.min(h - 52, 120);
        box(cx + 4, cy, step - 8, ch, last ? c.strong : c.tint);
        text(cx + 14, cy + 12, step - 28, 30, title, sz(m.head, 20), { color: last ? c.pop : c.ink });
        text(cx + 14, cy + 48, step - 28, ch - 56, sub, small, { color: last ? c.onStrong : c.muted, lh: 1.2 });
      });
      break;
    }
    case 'funnel': {
      const stages = ['Aware', 'Interested', 'Exploring', 'Evaluating', 'Approving', 'Live'];
      const notes = ['What happens at this stage', 'What happens at this stage', 'What happens at this stage', 'What happens at this stage', 'What happens at this stage', 'What happens at this stage'];
      const fw = w * 0.42, rh = Math.min(30, h / stages.length);
      stages.forEach((s, i) => {
        const bw = fw * (1 - i * 0.09), bx = x + (fw - bw) / 2, by = y + i * rh;
        box(bx, by + 2, bw, rh - 4, i === stages.length - 1 ? c.accent : c.strong);
        text(bx, by + 2, bw, rh - 4, `${i + 1} · ${s}`, small, { align: 'c', anchor: 'm', bold: true, color: i === stages.length - 1 ? c.onAccent : c.onStrong });
        text(x + fw + 24, by + 2, w - fw - 24, rh - 4, notes[i], B, { anchor: 'm', color: c.muted });
        line(x + fw + 24, by + rh, x + w, by + rh, c.rule);
      });
      break;
    }
    case 'journey': {
      const pw = (w - 40) / 3, ph = 26;
      ['Before', 'Now', 'Next'].forEach((t, i) => {
        const px = x + i * (pw + 20), mid = i === 1;
        box(px, y, pw, ph, mid ? c.strong : c.tint, { round: 0.5 });
        text(px, y, pw, ph, t, sz(m.head, 12), { align: 'c', anchor: 'm', color: mid ? c.pop : c.ink });
        if (i < 2) text(px + pw, y, 20, ph, '→', B, { align: 'c', anchor: 'm', color: c.muted });
      });
      const cw = (w - 16) / 2;
      [['What we are building', ['A first point', 'A second point', 'A third point']], ['What we are doing now', ['A first point', 'A second point', 'A third point']]].forEach(([head, items], ci) => {
        const cx = x + ci * (cw + 16);
        text(cx, y + 46, cw, 14, head, L, { caps: true, color: c.muted });
        const ih = (h - 70) / items.length;
        items.forEach((it, ii) => {
          const iy = y + 66 + ii * ih;
          box(cx, iy, cw, ih - 6, c.tint);
          box(cx, iy, 3, ih - 6, c.strong);
          text(cx + 14, iy, cw - 24, ih - 6, it, B, { anchor: 'm' });
        });
      });
      break;
    }
    case 'org': {
      const topW = 150, topH = 26, tx = x + (w - topW) / 2;
      box(tx, y, topW, topH, c.strong, { round: 0.2 });
      text(tx, y, topW, topH, 'Lead', sz(m.head, 12), { align: 'c', anchor: 'm', color: c.pop });
      const n = 3, gap = 12, cw = (w - gap * (n - 1)) / n, cy = y + 56;
      line(x + cw / 2, y + 41, x + w - cw / 2, y + 41, c.ink, 1);
      line(x + w / 2, y + topH, x + w / 2, y + 41, c.ink, 1);
      [['Team one', 'What this team owns'], ['Team two', 'What this team owns'], ['Team three', 'What this team owns']].forEach(([t, owns], i) => {
        const cx = x + i * (cw + gap);
        line(cx + cw / 2, y + 41, cx + cw / 2, cy, c.ink, 1);
        box(cx, cy, cw, 24, c.accent, { round: 0.2 });
        text(cx, cy, cw, 24, t, sz(m.head, 11), { align: 'c', anchor: 'm', color: c.onAccent });
        box(cx, cy + 30, cw, Math.min(h - 86, 96), c.tint);
        text(cx + 12, cy + 40, cw - 24, 12, 'Owns', L, { caps: true, color: c.muted });
        text(cx + 12, cy + 56, cw - 24, Math.min(h - 112, 66), owns, B, { lh: 1.2 });
      });
      break;
    }
    case 'hub': {
      const R = Math.min(h / 2, w * 0.3), cx = x + w * 0.5, cy = y + h / 2, rc = R * 0.36, rs = R * 0.25, d = R - rs;
      const names = ['Group one', 'Group two', 'Group three', 'Group four', 'Group five'];
      const at = names.map((_, i) => { const a = -Math.PI / 2 + (i * 2 * Math.PI) / names.length; return [cx + Math.cos(a) * d, cy + Math.sin(a) * d]; });
      at.forEach(([sx, sy]) => line(cx, cy, sx, sy, c.rule, 1));
      box(cx - rc, cy - rc, rc * 2, rc * 2, c.strong, { shape: 'ellipse' });
      text(cx - rc + 6, cy - rc, rc * 2 - 12, rc * 2, 'The idea', sz(m.head, 14), { align: 'c', anchor: 'm', color: c.pop });
      names.forEach((t, i) => {
        const [sx, sy] = at[i];
        box(sx - rs, sy - rs, rs * 2, rs * 2, c.accent, { shape: 'ellipse' });
        text(sx - rs + 4, sy - rs, rs * 2 - 8, rs * 2, t, small, { align: 'c', anchor: 'm', bold: true, color: c.onAccent });
      });
      break;
    }
    case 'progress': {
      const rows = [['01', 'First result', '00', 'What the figure measures', 0.8], ['02', 'Second result', '00', 'What the figure measures', 0.3], ['03', 'Third result', '00', 'What the figure measures', 0.5]];
      const rh = h / rows.length;
      rows.forEach(([num, name, fig, cap, pct], i) => {
        const ry = y + i * rh;
        box(x, ry + 4, w * 0.2, rh - 8, c.strong);
        text(x + 10, ry + 10, w * 0.2 - 20, 12, num, L, { color: c.pop });
        text(x + 10, ry + 24, w * 0.2 - 20, rh - 34, name, sz(m.head, 13), { color: c.onStrong });
        const fx = x + w * 0.24, fw = w * 0.76;
        text(fx, ry + 8, fw, 30, fig, m.figure(24));
        text(fx, ry + 38, fw, 14, cap, small, { color: c.muted });
        box(fx, ry + rh - 14, fw, 4, c.tint);
        box(fx, ry + rh - 14, fw * pct, 4, c.strong);
      });
      break;
    }
    case 'pair': {
      const cw = (w - 28) / 2;
      h = Math.min(h, 170);
      [['The first half', 'A sentence on this half of the idea, in the deck’s voice.'], ['The second half', 'A sentence on this half of the idea, in the deck’s voice.']].forEach(([t, p], i) => {
        const cx = x + i * (cw + 28);
        box(cx, y, cw, h, c.tint);
        box(cx + 14, y + 14, cw - 28, 26, c.strong, { round: 0.2 });
        text(cx + 14, y + 14, cw - 28, 26, t, sz(m.head, 13), { align: 'c', anchor: 'm', color: c.pop });
        text(cx + 18, y + 58, cw - 36, 12, 'What makes it work', L, { caps: true, color: c.muted });
        text(cx + 18, y + 76, cw - 36, h - 90, p, sz(m.head, 14), { lh: 1.3 });
      });
      box(x + cw + 4, y + h / 2 - 10, 20, 20, c.strong, { shape: 'ellipse' });
      text(x + cw + 4, y + h / 2 - 10, 20, 20, '+', sz(body, 13), { align: 'c', anchor: 'm', bold: true, color: c.pop });
      break;
    }
    default: return [];
  }
  return m.els;
}

/** Where an infographic goes on a blank slide: below its headline, inside the margins, above the footer. */
export function infographicArea(kit, slide, size) {
  const head = slide.elements.find((e) => e.role === 'headline');
  const top = head ? head.y + head.h + 18 : (kit.headTop || 64) + 44;
  const foot = slide.elements.filter((e) => e.role === 'brand' && e.y > size.h / 2).map((e) => e.y);
  const bottom = (foot.length ? Math.min(...foot) : size.h - 30) - 16;
  return { x: kit.margin.x, y: Math.round(top), w: kit.margin.right - kit.margin.x, h: Math.max(140, Math.round(bottom - top)) };
}
