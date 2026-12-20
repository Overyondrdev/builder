// The brand kit, blank slides and the brand check (public/js/shared/brand.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { brandKit, blankSlide, brandCheck, contrast } from '../public/js/shared/brand.js';

const run = (t, size, color, font = 'Yondr Milling', extra = {}) => ({ t, size, color, font, bold: false, italic: false, ...extra });
const txt = (id, x, y, w, h, runs) => ({ id, type: 'text', x, y, w, h, rot: 0, alpha: 1, design: false, text: { anchor: 't', inset: [0, 0, 0, 0], wrap: true, fit: 'none', paras: [{ align: 'l', runs }] } });
const tpl = {
  size: { w: 720, h: 405 }, palette: ['#202020', '#F0F8D0', '#D8FF68', '#4F6B35'],
  slides: [1, 2, 3].map((n) => ({ id: `s${n}`, name: `S${n}`, bg: { color: n === 2 ? '#202020' : '#F0F8D0' }, elements: [
    txt(`h${n}`, 48, 67, 500, 34, [run('A headline that says it', 26, n === 2 ? '#D8FF68' : '#202020', 'Yondr Exposure', { weight: 500 })]),
    txt(`b${n}`, 48, 120, 300, 40, [run('Body copy in the deck type that runs long', 12, n === 2 ? '#F0F8D0' : '#202020')]),
    txt(`l${n}`, 48, 40, 200, 12, [run('PHASE ONE', 9.5, '#4F6B35')]),
  ] })),
};

test('brandKit: off-white and off-black, the type styles and the margin come from the template', () => {
  const k = brandKit(tpl);
  assert.equal(k.bg.light, '#F0F8D0');
  assert.equal(k.bg.dark, '#202020');
  assert.equal(k.margin.x, 48);
  assert.equal(k.headline.font, 'Yondr Exposure');
  assert.equal(k.headline.color.dark, '#D8FF68', 'headlines on dark slides use the colour the template uses there');
  assert.equal(k.body.font, 'Yondr Milling');
  assert.ok(k.styles.some((s) => s.name === 'Label' && s.caps));
});

test('blankSlide: an eyebrow and a headline in the deck type, coloured for the background', () => {
  const k = brandKit(tpl);
  const d = blankSlide(k, 'dark');
  assert.equal(d.blank, 'dark');
  assert.equal(d.bg.color, '#202020');
  assert.deepEqual(d.elements.filter((e) => e.role !== 'brand').map((e) => e.role), ['eyebrow', 'headline']);
  assert.ok(d.elements.some((e) => e.role === 'brand' && e.shape === 'path'), 'the Yondr wordmark');
  assert.ok(d.elements.some((e) => e.role === 'brand' && e.shape === 'rect'), 'the top rule');
  const h = d.elements.find((e) => e.role === 'headline').text.paras[0].runs[0];
  assert.equal(h.font, 'Yondr Exposure');
  assert.ok(contrast(h.color, d.bg.color) >= 3);
  assert.equal(d.elements.find((e) => e.role === 'eyebrow').text.paras[0].runs[0].t, 'EYEBROW', 'labels are in capitals like the template');
  // Brand check puts the wordmark back if it was deleted
  const gone = { ...d, elements: d.elements.filter((e) => !(e.role === 'brand' && e.shape === 'path')) };
  const r = brandCheck(gone, k, tpl);
  assert.ok(r.slide.elements.some((e) => e.role === 'brand' && e.shape === 'path'));
  assert.ok(r.fixes.some((f) => /wordmark/.test(f)));
});

test('brandCheck: fixes fonts, sizes, unreadable colours and margins; leaves template content alone', () => {
  const k = brandKit(tpl);
  const slide = blankSlide(k, 'light');
  slide.elements.push(txt('x', 5, 200, 900, 30, [run('Off-brand line', 13.3, '#F0F8D0', 'Comic Sans')]));
  slide.elements.push({ ...txt('t', 3, 3, 100, 20, [run('Locked', 7, '#FF0000', 'Arial')]) });
  const r = brandCheck(slide, k, tpl, (el) => el.id === 't');
  assert.ok(r.changed);
  const x = r.slide.elements.find((e) => e.id === 'x');
  const xr = x.text.paras[0].runs[0];
  assert.ok(k.fonts.includes(xr.font), 'brand type');
  assert.ok(k.scale.includes(xr.size), 'a size from the deck scale');
  assert.ok(contrast(xr.color, '#F0F8D0') >= 4.5, 'readable on off-white');
  assert.ok(x.x >= k.margin.x && x.x + x.w <= k.margin.right, 'inside the margins');
  const t = r.slide.elements.find((e) => e.id === 't');
  assert.equal(t.text.paras[0].runs[0].font, 'Arial', 'template content is never touched');
  assert.equal(brandCheck(r.slide, k, tpl, (el) => el.id === 't').changed, false, 'a second check finds nothing');
});
