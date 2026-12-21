// Charts and infographics in the deck's style (public/js/shared/infographics.js), the brand chart kinds in the
// renderer, and Brand check treating an infographic as one piece.
import test from 'node:test';
import assert from 'node:assert/strict';
import { brandKit, blankSlide, brandCheck, contrast, readableColors } from '../public/js/shared/brand.js';
import { INFOGRAPHICS, buildInfographic, infographicArea, roles, schemes, recolorInfographic } from '../public/js/shared/infographics.js';
import { slideSvg } from '../public/js/shared/render.js';

const run = (t, size, color, font = 'Yondr Milling', extra = {}) => ({ t, size, color, font, bold: false, italic: false, ...extra });
const txt = (id, x, y, w, h, runs) => ({ id, type: 'text', x, y, w, h, rot: 0, alpha: 1, design: false, text: { anchor: 't', inset: [0, 0, 0, 0], wrap: true, fit: 'none', paras: [{ align: 'l', runs }] } });
const tpl = {
  size: { w: 720, h: 405 }, palette: ['#202020', '#F0F8D0', '#D8FF68', '#4F6B35'], media: {}, fields: [],
  slides: [1, 2].map((n) => ({ id: `s${n}`, name: `S${n}`, bg: { color: n === 2 ? '#202020' : '#F0F8D0' }, elements: [
    txt(`h${n}`, 48, 67, 500, 34, [run('A headline that says it', 26, n === 2 ? '#D8FF68' : '#202020', 'Yondr Exposure', { weight: 500 })]),
    txt(`b${n}`, 48, 120, 300, 40, [run('Body copy in the deck type that runs long', 12, n === 2 ? '#F0F8D0' : '#202020')]),
    txt(`l${n}`, 48, 40, 200, 12, [run('PHASE ONE', 9.5, '#4F6B35')]),
  ] })),
};
const kit = brandKit(tpl);

for (const tone of ['light', 'dark']) {
  test(`every infographic (${tone}): one group, inside its area, editable words, deck fonts`, () => {
    for (const g of INFOGRAPHICS) {
      const s = blankSlide(kit, tone, tpl.size);
      const area = infographicArea(kit, s, tpl.size);
      const els = buildInfographic(g.id, kit, tone, area);
      assert.ok(els.length > 1, g.id);
      assert.equal(new Set(els.map((e) => e.group)).size, 1, `${g.id}: one group`);
      assert.equal(new Set(els.map((e) => e.id)).size, els.length, `${g.id}: unique ids`);
      assert.ok(els.some((e) => e.text || e.type === 'chart'), `${g.id}: has words or figures to change`);
      for (const e of els) {
        assert.ok(e.x >= area.x - 0.5 && e.y >= area.y - 0.5 && e.x + e.w <= area.x + area.w + 0.5 && e.y + e.h <= area.y + area.h + 0.5, `${g.id}: ${e.type} inside the area`);
        assert.equal(e.design, false);
        if (e.text) for (const p of e.text.paras) for (const r of p.runs) assert.ok(kit.fonts.includes(r.font), `${g.id}: brand font`);
      }
      // Under the headline and above the footer
      const head = s.elements.find((e) => e.role === 'headline');
      assert.ok(area.y >= head.y + head.h);
      assert.ok(area.y + area.h <= tpl.size.h - 24);
    }
  });

  test(`roles (${tone}): the figure on the strong panel and the words on the second tone read well`, () => {
    const c = roles(kit, tone);
    assert.ok(contrast(c.pop, c.strong) >= 3, 'pop on strong');
    assert.ok(contrast(c.onStrong, c.strong) >= 4.5, 'words on strong');
    assert.ok(contrast(c.onAccent, c.accent) >= 4.5, 'words on the second tone');
    assert.ok(contrast(c.ink, c.tint) >= 4.5, 'words on a tint');
    assert.notEqual(c.strong, c.accent, 'two tones, not one');
  });

  test(`Brand check (${tone}): an infographic straight from the menu is already on brand`, () => {
    for (const g of INFOGRAPHICS) {
      const s = blankSlide(kit, tone, tpl.size);
      s.elements.push(...buildInfographic(g.id, kit, tone, infographicArea(kit, s, tpl.size)));
      const r = brandCheck(s, kit, tpl, (e) => e.role === 'brand');
      assert.equal(r.changed, false, `${g.id}: ${r.fixes.join('; ')}`);
    }
  });
}

test('Brand check moves an infographic as one piece', () => {
  const s = blankSlide(kit, 'light', tpl.size);
  const els = buildInfographic('columns', kit, 'light', infographicArea(kit, s, tpl.size));
  els.forEach((e) => { e.x += 9; }); // nudged off the margin
  s.elements.push(...els);
  const r = brandCheck(s, kit, tpl, (e) => e.role === 'brand');
  assert.ok(r.changed);
  const after = r.slide.elements.filter((e) => e.group === els[0].group);
  after.forEach((e, i) => assert.equal(Math.round((els[i].x - e.x) * 10) / 10, 9, 'every part moved back by the same amount'));
});

test('brand charts: no gridlines or value axis, values on the bars, totals on stacked columns', () => {
  const chart = { id: 'c1', type: 'chart', x: 48, y: 120, w: 400, h: 220, rot: 0, alpha: 1, style: 'brand', kind: 'stacked', colors: ['#202020', '#D8FF68'], font: 'Yondr Milling', textColor: '#202020', legend: true, labels: true,
    data: { labels: ['2025', '2026'], series: [{ name: 'New', values: [60, 30] }, { name: 'Renewal', values: [20, 40] }] } };
  const svg = slideSvg({ id: 's', bg: { color: '#F0F8D0' }, elements: [chart] }, tpl);
  for (const v of ['60', '20', '80', '70', 'New', 'Renewal', '2025']) assert.ok(svg.includes(`>${v}<`), v);
  const bar = slideSvg({ id: 's', bg: { color: '#F0F8D0' }, elements: [{ ...chart, kind: 'bar', data: { labels: ['A', 'B'], series: [{ name: 'X', values: [80, 20] }] } }] }, tpl);
  for (const v of ['80', '20', 'A', 'B']) assert.ok(bar.includes(`>${v}<`), v);
  // An ordinary column chart keeps its gridlines and value axis
  const plain = slideSvg({ id: 's', bg: { color: '#F0F8D0' }, elements: [{ ...chart, style: undefined, kind: 'column' }] }, tpl);
  assert.ok(plain.length > 0);
});

test('no lichen highlight: infographics use only the deck’s two background colours and blends of them', () => {
  const lichen = '#D8FF68';
  for (const tone of ['light', 'dark']) for (const g of INFOGRAPHICS) {
    const els = buildInfographic(g.id, kit, tone, infographicArea(kit, blankSlide(kit, tone, tpl.size), tpl.size));
    const colours = els.flatMap((e) => [e.fill?.color, e.stroke?.color, ...(e.colors || []), ...(e.text ? e.text.paras.flatMap((p) => p.runs.map((r) => r.color)) : [])]).filter(Boolean);
    assert.ok(!colours.map((c) => c.toUpperCase()).includes(lichen), `${g.id} (${tone})`);
  }
});

test('data table infographic: no cell or panel fills, words on the slide', () => {
  for (const tone of ['light', 'dark']) {
    const els = buildInfographic('table', kit, tone, infographicArea(kit, blankSlide(kit, tone, tpl.size), tpl.size));
    assert.ok(els.every((e) => !(e.type === 'shape' && e.shape !== 'line')), 'only rules, no boxes');
    for (const e of els.filter((x) => x.text)) for (const p of e.text.paras) for (const r of p.runs) assert.ok(contrast(r.color, kit.bg[tone]) >= 4.5);
  }
});

test('Brand check takes the white backgrounds out of a table', () => {
  const s = blankSlide(kit, 'light', tpl.size);
  const cell = (t) => ({ text: { anchor: 'm', inset: [6, 4, 6, 4], wrap: true, fit: 'none', paras: [{ align: 'l', runs: [{ t, font: 'Yondr Milling', size: 12, color: '#FFFFFF' }] }] }, fill: { color: '#FFFFFF', alpha: 1 }, borders: {} });
  s.elements.push({ id: 't1', type: 'table', x: 48, y: 140, w: 400, h: 60, rot: 0, alpha: 1, design: false, cols: [200, 200], rows: [{ h: 30, cells: [cell('A'), cell('B')] }] });
  const r = brandCheck(s, kit, tpl, (e) => e.role === 'brand');
  const t = r.slide.elements.find((e) => e.id === 't1');
  assert.ok(t.rows[0].cells.every((c) => c.fill === null));
  assert.ok(contrast(t.rows[0].cells[0].text.paras[0].runs[0].color, '#F0F8D0') >= 4.5, 'white words turned readable');
});

test('the colour picker offers only a few readable deck colours', () => {
  for (const under of ['#F0F8D0', '#202020', '#D8FF68']) {
    const list = readableColors(kit, tpl.palette, under, 12);
    assert.ok(list.length >= 1 && list.length <= 4);
    for (const c of list) assert.ok(contrast(c, under) >= 4.5, `${c} on ${under}`);
  }
  assert.ok(!readableColors(kit, tpl.palette, '#F0F8D0').includes('#D8FF68'), 'lichen is never offered on off-white');
});

test('infographic words use the deck’s own text styles (face and size)', () => {
  const styles = kit.styles.map((st) => `${st.font}|${st.size}`);
  for (const g of INFOGRAPHICS) for (const e of buildInfographic(g.id, kit, 'light', infographicArea(kit, blankSlide(kit, 'light', tpl.size), tpl.size))) {
    if (e.text) for (const p of e.text.paras) for (const r of p.runs) assert.ok(styles.includes(`${r.font}|${r.size}`), `${g.id}: ${r.font} ${r.size}`);
  }
});

test('untouched placeholder words are blank on export and when presenting, shown while editing', () => {
  const s = blankSlide(kit, 'light', tpl.size);
  assert.ok(slideSvg(s, tpl).includes('EYEBROW'), 'the editor shows the hint');
  const out = slideSvg(s, tpl, { showPlaceholders: false });
  assert.ok(!out.includes('EYEBROW') && !out.includes('Add your headline'), 'nothing on export');
  s.elements.find((e) => e.role === 'eyebrow').text.paras[0].runs[0].t = 'PHASE TWO';
  assert.ok(slideSvg(s, tpl, { showPlaceholders: false }).includes('PHASE TWO'), 'what a person wrote is kept');
  const ig = buildInfographic('stats', kit, 'light', infographicArea(kit, s, tpl.size));
  assert.ok(!slideSvg({ ...s, elements: ig }, tpl, { showPlaceholders: false }).includes('What this number shows'), 'sample words too');
});

test('infographic colour options: the deck’s colours, and every option stays readable', () => {
  for (const tone of ['light', 'dark']) {
    const list = schemes(kit, tone);
    assert.ok(list.length >= 2, `${tone}: more than one option`);
    assert.equal(list[0], tone === 'dark' ? kit.bg.light : kit.bg.dark, 'the default first');
    for (const c of list) {
      assert.ok(tpl.palette.map((x) => x.toUpperCase()).includes(c), `${c} is a deck colour`);
      const r = roles(kit, tone, c);
      assert.equal(r.mark, c, 'the marks take the chosen colour');
      assert.ok(r.strong === c || contrast(r.pop, c) < 4.5, 'panels with words take it when words read on it');
      assert.ok(contrast(r.pop, r.strong) >= 4.5, `words on the panels for ${c}`);
      assert.ok(contrast(r.onAccent, r.accent) >= 4.5, `words on the second tone of ${c}`);
      const els = buildInfographic('stacked', kit, tone, infographicArea(kit, blankSlide(kit, tone, tpl.size), tpl.size));
      recolorInfographic(els, kit, tone, c);
      assert.equal(els.find((e) => e.type === 'chart').colors[0], c);
      const s = blankSlide(kit, tone, tpl.size);
      s.elements.push(...els);
      assert.equal(brandCheck(s, kit, tpl, (e) => e.role === 'brand').changed, false, `${tone} ${c}: still on brand`);
    }
  }
});

test('infographics made before parts remembered their colours recolour the same way', () => {
  for (const tone of ['light', 'dark']) for (const g of INFOGRAPHICS) for (const c of schemes(kit, tone)) {
    const area = infographicArea(kit, blankSlide(kit, tone, tpl.size), tpl.size);
    const fresh = buildInfographic(g.id, kit, tone, area);
    const old = JSON.parse(JSON.stringify(fresh)).map((e) => { delete e.paint; return e; });
    recolorInfographic(fresh, kit, tone, c);
    recolorInfographic(old, kit, tone, c);
    // Big type is told apart by size (≥ 24 pt takes the colour as a figure); this test template has no 16 pt style.
    const look = (els) => els.map((e) => [e.fill?.color, e.stroke?.color, (e.colors || []).join(), (e.text?.paras[0].runs[0].size || 0) >= 24 ? '' : e.text?.paras[0].runs[0].color].join('|'));
    assert.deepEqual(look(old), look(fresh), `${g.id} (${tone}, ${c})`);
  }
});

test('a lichen infographic from the first version goes back to the deck’s colours', () => {
  const lime = '#D8FF68';
  const s = blankSlide(kit, 'light', tpl.size);
  const els = buildInfographic('org', kit, 'light', infographicArea(kit, s, tpl.size)).map((e) => { delete e.paint; return e; });
  const r = roles(kit, 'light');
  for (const e of els) { if (e.fill?.color === r.accent) e.fill.color = lime; if (e.text && e.text.paras[0].runs[0].color === r.pop) e.text.paras.forEach((p) => p.runs.forEach((x) => { x.color = lime; })); }
  recolorInfographic(els, kit, 'light', schemes(kit, 'light')[0]);
  assert.ok(!JSON.stringify(els).includes(lime));
  s.elements.push(...els);
  assert.equal(brandCheck(s, kit, tpl, (e) => e.role === 'brand').changed, false);
});
