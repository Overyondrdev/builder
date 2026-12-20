// The PowerPoint importer and the renderer, on a tiny .pptx built here (the real decks are never in this public repo).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { zip } from '../public/js/export/zip.js';
import { importPptx, detectFields, imageSize } from '../public/js/shared/pptx-import.js';
import { slideSvg, layoutText, displayList } from '../public/js/shared/render.js';
import { parseXml, child } from '../public/js/shared/xml.js';

const NS = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"';
const rels = (list) => `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${list.map(([id, type, target]) => `<Relationship Id="${id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/${type}" Target="${target}"/>`).join('')}</Relationships>`;
const sp = (id, x, y, w, h, inner, fill = '<a:noFill/>', extra = '') => `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="s${id}"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="${x}" y="${y}"/><a:ext cx="${w}" cy="${h}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom>${fill}${extra}</p:spPr>${inner}</p:sp>`;
const tx = (paras) => `<p:txBody><a:bodyPr lIns="0" tIns="0" rIns="0" bIns="0" anchor="t"/><a:lstStyle/>${paras}</p:txBody>`;
const r = (t, props = '') => `<a:r><a:rPr lang="en-US" sz="2400" ${props}><a:solidFill><a:srgbClr val="1C300B"/></a:solidFill><a:latin typeface="Inter Tight"/></a:rPr><a:t>${t}</a:t></a:r>`;
const EMU = 12700;

function slideXml(body, { hidden = false } = {}) {
  return `<?xml version="1.0"?><p:sld ${NS}${hidden ? ' show="0"' : ''}><p:cSld><p:bg><p:bgPr><a:solidFill><a:srgbClr val="F5F6EE"/></a:solidFill></p:bgPr></p:bg><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>${body}</p:spTree></p:cSld></p:sld>`;
}
function buildDeck() {
  const s1 = slideXml([
    sp(2, 36 * EMU, 40 * EMU, 600 * EMU, 80 * EMU, tx(`<a:p>${r('Be here now', 'b="1"')}</a:p>`)),
    sp(3, 36 * EMU, 140 * EMU, 600 * EMU, 40 * EMU, tx(`<a:p>${r('A phone free program for ')}${r('[INSERT XX: School / ')}${r('District Name]')}</a:p>`)),
    sp(4, 36 * EMU, 200 * EMU, 300 * EMU, 100 * EMU, tx(`<a:p>${r('INSERT XX photo: students in class', 'i="1"')}</a:p>`), '<a:noFill/>', '<a:ln w="12700"><a:solidFill><a:srgbClr val="DAFF6B"/></a:solidFill><a:prstDash val="dash"/></a:ln>'),
    sp(5, 400 * EMU, 200 * EMU, 280 * EMU, 60 * EMU, tx(`<a:p>${r('Schools in [State Name]')}</a:p><a:p>${r('[Middle School Name 1] · [City/Region]')}</a:p>`), '<a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill>'),
  ].join(''));
  const s2 = slideXml(sp(2, 36 * EMU, 40 * EMU, 600 * EMU, 60 * EMU, tx(`<a:p>${r('[HIDDEN SECTION DIVIDER — DO NOT PRESENT]')}</a:p><a:p>${r('Section 1')}</a:p>`)), { hidden: true });
  const s3 = slideXml(sp(2, 36 * EMU, 40 * EMU, 600 * EMU, 60 * EMU, tx(`<a:p>${r('An optional slide')}</a:p>`)), { hidden: true });
  const tbl = `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="9" name="t"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr><p:xfrm><a:off x="${36 * EMU}" y="${120 * EMU}"/><a:ext cx="3000000" cy="3000000"/></p:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table"><a:tbl><a:tblGrid><a:gridCol w="${200 * EMU}"/><a:gridCol w="${300 * EMU}"/></a:tblGrid>
    <a:tr h="${30 * EMU}"><a:tc><a:txBody><a:bodyPr/><a:p>${r('Phase')}</a:p></a:txBody><a:tcPr><a:solidFill><a:srgbClr val="1C300B"/></a:solidFill></a:tcPr></a:tc><a:tc><a:txBody><a:bodyPr/><a:p>${r('What')}</a:p></a:txBody><a:tcPr/></a:tc></a:tr></a:tbl></a:graphicData></a:graphic></p:graphicFrame>`;
  const s4 = slideXml(tbl);
  const notes = `<?xml version="1.0"?><p:notes ${NS}><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/><p:sp><p:nvSpPr><p:cNvPr id="2" name="n"/><p:cNvSpPr/><p:nvPr><p:ph type="body" idx="1"/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:p><a:r><a:t>Open with a question.</a:t></a:r></a:p><a:p><a:r><a:t>Then pause.</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:notes>`;
  const theme = `<?xml version="1.0"?><a:theme ${NS} name="t"><a:themeElements><a:clrScheme name="c"><a:dk1><a:srgbClr val="000000"/></a:dk1><a:lt1><a:srgbClr val="FFFFFF"/></a:lt1><a:dk2><a:srgbClr val="1C300B"/></a:dk2><a:lt2><a:srgbClr val="F5F6EE"/></a:lt2><a:accent1><a:srgbClr val="DAFF6B"/></a:accent1></a:clrScheme><a:fontScheme name="f"><a:majorFont><a:latin typeface="Inter Tight"/></a:majorFont><a:minorFont><a:latin typeface="Inter Tight"/></a:minorFont></a:fontScheme></a:themeElements></a:theme>`;
  const master = `<?xml version="1.0"?><p:sldMaster ${NS}><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/></p:spTree></p:cSld><p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1"/></p:sldMaster>`;
  const layout = `<?xml version="1.0"?><p:sldLayout ${NS}><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>${sp(7, 36 * EMU, 380 * EMU, 100 * EMU, 15 * EMU, tx(`<a:p>${r('YONDR', 'b="1"')}</a:p>`))}</p:spTree></p:cSld></p:sldLayout>`;
  const pres = `<?xml version="1.0"?><p:presentation ${NS}><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst><p:sldIdLst><p:sldId id="256" r:id="rId2"/><p:sldId id="257" r:id="rId3"/><p:sldId id="258" r:id="rId4"/><p:sldId id="259" r:id="rId5"/></p:sldIdLst><p:sldSz cx="9144000" cy="5143500"/></p:presentation>`;
  const files = [
    ['[Content_Types].xml', '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>'],
    ['ppt/presentation.xml', pres],
    ['ppt/_rels/presentation.xml.rels', rels([['rId1', 'slideMaster', 'slideMasters/slideMaster1.xml'], ['rId2', 'slide', 'slides/slide1.xml'], ['rId3', 'slide', 'slides/slide2.xml'], ['rId4', 'slide', 'slides/slide3.xml'], ['rId5', 'slide', 'slides/slide4.xml']])],
    ['ppt/slideMasters/slideMaster1.xml', master],
    ['ppt/slideMasters/_rels/slideMaster1.xml.rels', rels([['rId1', 'theme', '../theme/theme1.xml']])],
    ['ppt/slideLayouts/slideLayout1.xml', layout],
    ['ppt/slideLayouts/_rels/slideLayout1.xml.rels', rels([['rId1', 'slideMaster', '../slideMasters/slideMaster1.xml']])],
    ['ppt/theme/theme1.xml', theme],
    ['ppt/slides/slide1.xml', s1], ['ppt/slides/_rels/slide1.xml.rels', rels([['rId1', 'slideLayout', '../slideLayouts/slideLayout1.xml'], ['rId2', 'notesSlide', '../notesSlides/notesSlide1.xml']])],
    ['ppt/slides/slide2.xml', s2], ['ppt/slides/_rels/slide2.xml.rels', rels([['rId1', 'slideLayout', '../slideLayouts/slideLayout1.xml']])],
    ['ppt/slides/slide3.xml', s3], ['ppt/slides/_rels/slide3.xml.rels', rels([['rId1', 'slideLayout', '../slideLayouts/slideLayout1.xml']])],
    ['ppt/slides/slide4.xml', s4], ['ppt/slides/_rels/slide4.xml.rels', rels([['rId1', 'slideLayout', '../slideLayouts/slideLayout1.xml']])],
    ['ppt/notesSlides/notesSlide1.xml', notes],
  ];
  return zip(files.map(([name, data]) => ({ name, data })));
}

test('xml parser: attributes, entities, nesting, self-closing', () => {
  const x = parseXml('<?xml version="1.0"?><a:p x="1 &amp; 2"><a:r><a:t>Hi &lt;there&gt; &#8217;</a:t></a:r><a:br/></a:p>');
  assert.equal(x.attrs.x, '1 & 2');
  assert.equal(child(x, 'a:r/a:t').text, 'Hi <there> ’');
  assert.equal(x.kids[1].name, 'a:br');
});

test('import: slides, size, layout shapes, notes, internal vs optional slides', async () => {
  const { deck } = await importPptx(buildDeck());
  assert.deepEqual(deck.size, { w: 720, h: 405 });
  assert.equal(deck.slides.length, 4);
  const [s1, s2, s3, s4] = deck.slides;
  assert.equal(s1.name, 'Be here now');
  assert.equal(s1.notes, 'Open with a question.\nThen pause.');
  assert.equal(s1.bg.color, '#F5F6EE');
  assert.ok(s1.elements.some((e) => e.text && e.design && /YONDR/.test(e.text.paras[0].runs[0].t)), 'the layout’s own shapes come in as design');
  assert.equal(s2.internal, true, 'DO NOT PRESENT = rep only');
  assert.equal(s3.internal, false);
  assert.equal(s3.skip, true, 'a hidden slide = optional, starts skipped');
  const tbl = s4.elements.find((e) => e.type === 'table');
  assert.deepEqual(tbl.cols, [200, 300]);
  assert.equal(tbl.w, 500, 'table size from its grid, not the placeholder frame');
  assert.equal(tbl.rows[0].cells[0].fill.color, '#1C300B');
  assert.deepEqual(deck.fonts, ['Inter Tight']);
});

test('import: customisable areas become fields, even split across runs; photo boxes become slots', async () => {
  const { deck } = await importPptx(buildDeck());
  const keys = deck.fields.map((f) => f.key).sort();
  assert.deepEqual(keys, ['middle_school_name_1', 'middle_school_name_1_city_region', 'photo_students_in_class', 'school_district_name', 'state_name']);
  const s1 = deck.slides[0];
  const sub = s1.elements.find((e) => e.text && /phone free program/.test(e.text.paras[0].runs.map((r) => r.t).join('')));
  const fr = sub.text.paras[0].runs.find((r) => r.field);
  assert.equal(fr.field, 'school_district_name');
  assert.equal(fr.t, '[INSERT XX: School / District Name]');
  const slot = s1.elements.find((e) => e.type === 'image' && e.field);
  assert.equal(slot.field, 'photo_students_in_class');
  assert.equal(deck.fields.find((f) => f.key === 'photo_students_in_class').type, 'image');
  assert.ok(!deck.fields.some((f) => /divider/i.test(f.label)), 'internal slides don’t create fields');
  // Running detection again on an imported deck finds no new text areas.
  assert.ok(detectFields(structuredClone(deck)).every((f) => deck.fields.some((g) => g.key === f.key)));
});

test('render: text wraps inside its box, fields show values, SVG and display list', async () => {
  const { deck } = await importPptx(buildDeck());
  const s1 = deck.slides[0];
  const svg = slideSvg(s1, deck, { values: { school_district_name: 'Lincoln USD' }, mediaUrl: (id) => `/api/media/${id}` });
  assert.match(svg, /^<svg /);
  assert.match(svg, /Lincoln USD/);
  assert.doesNotMatch(svg, /INSERT XX: School/);
  const marked = slideSvg(s1, deck, { markFields: true });
  assert.match(marked, /class="fld"/);
  assert.match(marked, /Add a photo/);
  const t = { anchor: 't', inset: [0, 0, 0, 0], wrap: true, fit: 'none', paras: [{ align: 'l', runs: [{ t: 'one two three four five six seven eight nine ten', font: 'Inter Tight', size: 20 }] }] };
  const lay = layoutText(t, 100, 200);
  assert.ok(lay.lines.length > 2, 'wraps');
  for (const line of lay.lines) for (const p of line.pieces) assert.ok(p.x + p.w <= 100.5, 'stays inside');
  const shrink = layoutText({ ...t, fit: 'shrink' }, 100, 30);
  assert.ok(shrink.scale < 1, 'shrinks to fit');
  assert.ok(displayList(s1, deck).length > 3);
});

test('imageSize reads PNG and JPEG headers', () => {
  const png = new Uint8Array(24); png.set([137, 80, 78, 71, 13, 10, 26, 10], 0); png.set([0, 0, 2, 0, 0, 0, 1, 0], 16);
  assert.deepEqual(imageSize(png, 'image/png'), { w: 512, h: 256 });
  const jpg = new Uint8Array([0xff, 0xd8, 0xff, 0xc0, 0, 17, 8, 0, 100, 0, 200, 3]);
  assert.deepEqual(imageSize(jpg, 'image/jpeg'), { w: 200, h: 100 });
});
