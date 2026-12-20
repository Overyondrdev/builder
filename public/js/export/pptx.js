// PowerPoint (.pptx) writer for exports. Plain ES module, no dependencies; runs in browsers and Node 22.
// Owner's rule: an exported deck must not be editable elsewhere, so every slide is ONE flattened, locked picture
// covering the whole slide, plus its speaker notes. The file is marked final ("read-only recommended").
// Opens in PowerPoint, Keynote, Google Slides (upload) and LibreOffice.

import { zipDeflate } from './zip.js';

const EMU_PER_PT = 12700;
const NOTES_W = 6858000; // 7.5 in, portrait notes page
const NOTES_H = 9144000; // 10 in

const NS_A = 'http://schemas.openxmlformats.org/drawingml/2006/main';
const NS_R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const NS_P = 'http://schemas.openxmlformats.org/presentationml/2006/main';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const CT = 'application/vnd.openxmlformats-officedocument';
const XML_DECL = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const NS = `xmlns:a="${NS_A}" xmlns:r="${NS_R}" xmlns:p="${NS_P}"`;

const PIC_LOCKS =
  '<a:picLocks noGrp="1" noSelect="1" noRot="1" noChangeAspect="1" noMove="1" noResize="1" noEditPoints="1" ' +
  'noAdjustHandles="1" noChangeArrowheads="1" noChangeShapeType="1" noCrop="1"/>';

/** Escape text for XML content and attributes, dropping characters XML 1.0 does not allow. */
export function escapeXml(value) {
  return String(value ?? '')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '')
    .replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function rels(list) {
  return (
    XML_DECL +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    list.map(([id, type, target]) => `<Relationship Id="${id}" Type="${type}" Target="${target}"/>`).join('') +
    '</Relationships>'
  );
}

function w3cdtf(date) {
  return date.toISOString().replace(/\.\d{3}Z$/, 'Z');
}

function theme(name) {
  const font = (latin) => `<a:latin typeface="${latin}"/><a:ea typeface=""/><a:cs typeface=""/>`;
  const solid = '<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>';
  const line = (w) => `<a:ln w="${w}" cap="flat" cmpd="sng" algn="ctr">${solid}<a:prstDash val="solid"/><a:miter lim="800000"/></a:ln>`;
  return (
    XML_DECL +
    `<a:theme xmlns:a="${NS_A}" name="${name}"><a:themeElements>` +
    '<a:clrScheme name="Yondr">' +
    '<a:dk1><a:srgbClr val="000000"/></a:dk1><a:lt1><a:srgbClr val="FFFFFF"/></a:lt1>' +
    '<a:dk2><a:srgbClr val="0B3D2E"/></a:dk2><a:lt2><a:srgbClr val="F5F3EC"/></a:lt2>' +
    '<a:accent1><a:srgbClr val="0B3D2E"/></a:accent1><a:accent2><a:srgbClr val="B9C7A5"/></a:accent2>' +
    '<a:accent3><a:srgbClr val="5B7F6A"/></a:accent3><a:accent4><a:srgbClr val="D9A441"/></a:accent4>' +
    '<a:accent5><a:srgbClr val="3E6F8E"/></a:accent5><a:accent6><a:srgbClr val="A85C3B"/></a:accent6>' +
    '<a:hlink><a:srgbClr val="0B3D2E"/></a:hlink><a:folHlink><a:srgbClr val="5B7F6A"/></a:folHlink>' +
    '</a:clrScheme>' +
    `<a:fontScheme name="Yondr"><a:majorFont>${font('Arial')}</a:majorFont><a:minorFont>${font('Arial')}</a:minorFont></a:fontScheme>` +
    '<a:fmtScheme name="Yondr">' +
    `<a:fillStyleLst>${solid}${solid}${solid}</a:fillStyleLst>` +
    `<a:lnStyleLst>${line(6350)}${line(12700)}${line(19050)}</a:lnStyleLst>` +
    '<a:effectStyleLst>' +
    '<a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle>' +
    '</a:effectStyleLst>' +
    `<a:bgFillStyleLst>${solid}${solid}${solid}</a:bgFillStyleLst>` +
    '</a:fmtScheme></a:themeElements><a:objectDefaults/><a:extraClrSchemeLst/></a:theme>'
  );
}

const CLR_MAP =
  'bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" ' +
  'accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"';

const GROUP_HEAD =
  '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>' +
  '<p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>';

const LVL = (n, sz) => `<a:lvl${n}pPr marL="${(n - 1) * 457200}" algn="l"><a:defRPr sz="${sz}"><a:solidFill><a:schemeClr val="tx1"/></a:solidFill><a:latin typeface="+mn-lt"/></a:defRPr></a:lvl${n}pPr>`;

function slideMaster() {
  return (
    XML_DECL +
    `<p:sldMaster ${NS}><p:cSld><p:bg><p:bgRef idx="1001"><a:schemeClr val="bg1"/></p:bgRef></p:bg>` +
    `<p:spTree>${GROUP_HEAD}</p:spTree></p:cSld>` +
    `<p:clrMap ${CLR_MAP}/>` +
    '<p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst>' +
    `<p:txStyles><p:titleStyle>${LVL(1, 4400)}</p:titleStyle><p:bodyStyle>${LVL(1, 2000)}</p:bodyStyle>` +
    `<p:otherStyle>${LVL(1, 1800)}</p:otherStyle></p:txStyles>` +
    '</p:sldMaster>'
  );
}

function slideLayout() {
  return (
    XML_DECL +
    `<p:sldLayout ${NS} type="blank" preserve="1"><p:cSld name="Flattened slide">` +
    `<p:spTree>${GROUP_HEAD}</p:spTree></p:cSld>` +
    '<p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>'
  );
}

function notesMaster() {
  const imgW = 6096000;
  const imgH = 3429000;
  return (
    XML_DECL +
    `<p:notesMaster ${NS}><p:cSld><p:bg><p:bgRef idx="1001"><a:schemeClr val="bg1"/></p:bgRef></p:bg><p:spTree>${GROUP_HEAD}` +
    '<p:sp><p:nvSpPr><p:cNvPr id="2" name="Slide Image Placeholder 1"/><p:cNvSpPr><a:spLocks noGrp="1" noRot="1" noChangeAspect="1"/></p:cNvSpPr>' +
    '<p:nvPr><p:ph type="sldImg" idx="2"/></p:nvPr></p:nvSpPr>' +
    `<p:spPr><a:xfrm><a:off x="${(NOTES_W - imgW) / 2}" y="685800"/><a:ext cx="${imgW}" cy="${imgH}"/></a:xfrm>` +
    '<a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/><a:ln w="12700"><a:solidFill><a:prstClr val="black"/></a:solidFill></a:ln></p:spPr></p:sp>' +
    '<p:sp><p:nvSpPr><p:cNvPr id="3" name="Notes Placeholder 2"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr>' +
    '<p:nvPr><p:ph type="body" sz="quarter" idx="3"/></p:nvPr></p:nvSpPr>' +
    '<p:spPr><a:xfrm><a:off x="685800" y="4400550"/><a:ext cx="5486400" cy="3600450"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr>' +
    '<p:txBody><a:bodyPr vert="horz" lIns="91440" tIns="45720" rIns="91440" bIns="45720" rtlCol="0"/><a:lstStyle/>' +
    '<a:p><a:r><a:rPr lang="en-GB"/><a:t>Notes</a:t></a:r></a:p></p:txBody></p:sp>' +
    `</p:spTree></p:cSld><p:clrMap ${CLR_MAP}/>` +
    `<p:notesStyle>${LVL(1, 1200)}</p:notesStyle></p:notesMaster>`
  );
}

function slideXml(index, cx, cy) {
  return (
    XML_DECL +
    `<p:sld ${NS}><p:cSld><p:spTree>${GROUP_HEAD}` +
    `<p:pic><p:nvPicPr><p:cNvPr id="2" name="Slide ${index}" descr="Slide ${index}"/>` +
    `<p:cNvPicPr>${PIC_LOCKS}</p:cNvPicPr><p:nvPr userDrawn="1"/></p:nvPicPr>` +
    '<p:blipFill><a:blip r:embed="rId2"/><a:stretch><a:fillRect/></a:stretch></p:blipFill>' +
    `<p:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr>` +
    '</p:pic></p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>'
  );
}

function notesParagraphs(notes) {
  const lines = String(notes ?? '').replace(/\r\n?/g, '\n').split('\n');
  return lines
    .map((line) =>
      line
        ? `<a:p><a:r><a:rPr lang="en-GB" dirty="0"/><a:t>${escapeXml(line.replace(/\t/g, '    '))}</a:t></a:r></a:p>`
        : '<a:p><a:endParaRPr lang="en-GB" dirty="0"/></a:p>',
    )
    .join('');
}

function notesSlideXml(notes) {
  return (
    XML_DECL +
    `<p:notes ${NS}><p:cSld><p:spTree>${GROUP_HEAD}` +
    '<p:sp><p:nvSpPr><p:cNvPr id="2" name="Slide Image Placeholder 1"/><p:cNvSpPr><a:spLocks noGrp="1" noRot="1" noChangeAspect="1"/></p:cNvSpPr>' +
    '<p:nvPr><p:ph type="sldImg"/></p:nvPr></p:nvSpPr><p:spPr/></p:sp>' +
    '<p:sp><p:nvSpPr><p:cNvPr id="3" name="Notes Placeholder 2"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr>' +
    '<p:nvPr><p:ph type="body" idx="1"/></p:nvPr></p:nvSpPr><p:spPr/>' +
    `<p:txBody><a:bodyPr/><a:lstStyle/>${notesParagraphs(notes)}</p:txBody></p:sp>` +
    '</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:notes>'
  );
}

function checkSlides(slides) {
  if (!Array.isArray(slides) || slides.length === 0) throw new Error('PowerPoint export needs at least one slide');
  slides.forEach((s, i) => {
    if (!(s && s.image instanceof Uint8Array) || s.image.length === 0) throw new Error(`Slide ${i + 1} has no image`);
    if (s.mime !== 'image/png' && s.mime !== 'image/jpeg') throw new Error(`Slide ${i + 1}: image must be PNG or JPEG`);
  });
}

/**
 * Build a .pptx of flattened, locked slide pictures with speaker notes.
 * @param {{ title?: string, author?: string, slides: { image: Uint8Array, mime: 'image/png'|'image/jpeg', notes?: string }[],
 *   size?: { w: number, h: number } }} opts  size in points (720×405 = 16:9)
 * @returns {Promise<Uint8Array>}
 */
export async function buildPptx({ title, author, slides, size = { w: 720, h: 405 } } = {}) {
  checkSlides(slides);
  const cx = Math.round(Number(size.w) * EMU_PER_PT);
  const cy = Math.round(Number(size.h) * EMU_PER_PT);
  if (!(cx >= 914400 && cx <= 51206400 && cy >= 914400 && cy <= 51206400)) {
    throw new Error('Slide size must be between 72 and 4032 points on each side');
  }
  const now = new Date();
  const docTitle = String(title ?? '').trim() || 'Yondr deck';
  const docAuthor = String(author ?? '').trim() || 'Yondr';
  const n = slides.length;
  const files = [];
  const add = (name, data) => files.push({ name, data, date: now });

  const overrides = [
    ['/ppt/presentation.xml', `${CT}.presentationml.presentation.main+xml`],
    ['/ppt/slideMasters/slideMaster1.xml', `${CT}.presentationml.slideMaster+xml`],
    ['/ppt/slideLayouts/slideLayout1.xml', `${CT}.presentationml.slideLayout+xml`],
    ['/ppt/notesMasters/notesMaster1.xml', `${CT}.presentationml.notesMaster+xml`],
    ['/ppt/theme/theme1.xml', `${CT}.theme+xml`],
    ['/ppt/theme/theme2.xml', `${CT}.theme+xml`],
    ['/ppt/presProps.xml', `${CT}.presentationml.presProps+xml`],
    ['/ppt/viewProps.xml', `${CT}.presentationml.viewProps+xml`],
    ['/ppt/tableStyles.xml', `${CT}.presentationml.tableStyles+xml`],
    ['/docProps/core.xml', 'application/vnd.openxmlformats-package.core-properties+xml'],
    ['/docProps/app.xml', `${CT}.extended-properties+xml`],
    ['/docProps/custom.xml', `${CT}.custom-properties+xml`],
  ];
  for (let i = 1; i <= n; i++) {
    overrides.push([`/ppt/slides/slide${i}.xml`, `${CT}.presentationml.slide+xml`]);
    overrides.push([`/ppt/notesSlides/notesSlide${i}.xml`, `${CT}.presentationml.notesSlide+xml`]);
  }
  add(
    '[Content_Types].xml',
    XML_DECL +
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Default Extension="xml" ContentType="application/xml"/>' +
      '<Default Extension="png" ContentType="image/png"/>' +
      '<Default Extension="jpeg" ContentType="image/jpeg"/>' +
      overrides.map(([part, type]) => `<Override PartName="${part}" ContentType="${type}"/>`).join('') +
      '</Types>',
  );
  add(
    '_rels/.rels',
    rels([
      ['rId1', `${REL}/officeDocument`, 'ppt/presentation.xml'],
      ['rId2', 'http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties', 'docProps/core.xml'],
      ['rId3', `${REL}/extended-properties`, 'docProps/app.xml'],
      ['rId4', `${REL}/custom-properties`, 'docProps/custom.xml'],
    ]),
  );
  add(
    'docProps/core.xml',
    XML_DECL +
      '<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" ' +
      'xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" ' +
      'xmlns:dcmitype="http://purl.org/dc/dcmitype/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">' +
      `<dc:title>${escapeXml(docTitle)}</dc:title><dc:creator>${escapeXml(docAuthor)}</dc:creator>` +
      `<cp:lastModifiedBy>${escapeXml(docAuthor)}</cp:lastModifiedBy><cp:revision>1</cp:revision>` +
      `<dcterms:created xsi:type="dcterms:W3CDTF">${w3cdtf(now)}</dcterms:created>` +
      `<dcterms:modified xsi:type="dcterms:W3CDTF">${w3cdtf(now)}</dcterms:modified>` +
      '<cp:contentStatus>Final</cp:contentStatus></cp:coreProperties>',
  );
  add(
    'docProps/app.xml',
    XML_DECL +
      '<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties" ' +
      'xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes">' +
      `<TotalTime>0</TotalTime><Words>0</Words><Application>Yondr Deck Builder</Application><PresentationFormat>Custom</PresentationFormat>` +
      `<Paragraphs>0</Paragraphs><Slides>${n}</Slides><Notes>${n}</Notes><HiddenSlides>0</HiddenSlides><MMClips>0</MMClips>` +
      '<ScaleCrop>false</ScaleCrop><Company>Yondr</Company><LinksUpToDate>false</LinksUpToDate>' +
      '<SharedDoc>false</SharedDoc><HyperlinksChanged>false</HyperlinksChanged></Properties>',
  );
  add(
    'docProps/custom.xml',
    XML_DECL +
      '<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/custom-properties" ' +
      'xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes">' +
      '<property fmtid="{D5CDD505-2E9C-101B-9397-08002B2CF9AE}" pid="2" name="_MarkAsFinal"><vt:bool>true</vt:bool></property>' +
      '<property fmtid="{D5CDD505-2E9C-101B-9397-08002B2CF9AE}" pid="3" name="Yondr export"><vt:lpwstr>Flattened by Yondr Deck Builder; edit in the portal</vt:lpwstr></property>' +
      '</Properties>',
  );

  // presentation.xml.rels: rId1 master, rId2..rId(n+1) slides, then notes master, theme, props.
  const presRels = [['rId1', `${REL}/slideMaster`, 'slideMasters/slideMaster1.xml']];
  for (let i = 1; i <= n; i++) presRels.push([`rId${i + 1}`, `${REL}/slide`, `slides/slide${i}.xml`]);
  const k = n + 2;
  presRels.push(
    [`rId${k}`, `${REL}/notesMaster`, 'notesMasters/notesMaster1.xml'],
    [`rId${k + 1}`, `${REL}/theme`, 'theme/theme1.xml'],
    [`rId${k + 2}`, `${REL}/presProps`, 'presProps.xml'],
    [`rId${k + 3}`, `${REL}/viewProps`, 'viewProps.xml'],
    [`rId${k + 4}`, `${REL}/tableStyles`, 'tableStyles.xml'],
  );
  add('ppt/_rels/presentation.xml.rels', rels(presRels));
  let sldIds = '';
  for (let i = 1; i <= n; i++) sldIds += `<p:sldId id="${255 + i}" r:id="rId${i + 1}"/>`;
  add(
    'ppt/presentation.xml',
    XML_DECL +
      `<p:presentation ${NS} saveSubsetFonts="1">` +
      '<p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst>' +
      `<p:notesMasterIdLst><p:notesMasterId r:id="rId${k}"/></p:notesMasterIdLst>` +
      `<p:sldIdLst>${sldIds}</p:sldIdLst>` +
      `<p:sldSz cx="${cx}" cy="${cy}"/><p:notesSz cx="${NOTES_W}" cy="${NOTES_H}"/>` +
      `<p:defaultTextStyle>${LVL(1, 1800)}</p:defaultTextStyle></p:presentation>`,
  );
  add('ppt/presProps.xml', XML_DECL + `<p:presentationPr ${NS}/>`);
  add(
    'ppt/viewProps.xml',
    XML_DECL +
      `<p:viewPr ${NS}><p:normalViewPr><p:restoredLeft sz="15620"/><p:restoredTop sz="94660"/></p:normalViewPr>` +
      '<p:gridSpacing cx="76200" cy="76200"/></p:viewPr>',
  );
  add('ppt/tableStyles.xml', XML_DECL + `<a:tblStyleLst xmlns:a="${NS_A}" def="{5C22544A-7EE6-4342-B048-85BDC9FD1C3A}"/>`);
  add('ppt/theme/theme1.xml', theme('Yondr'));
  add('ppt/theme/theme2.xml', theme('Yondr notes'));
  add('ppt/slideMasters/slideMaster1.xml', slideMaster());
  add(
    'ppt/slideMasters/_rels/slideMaster1.xml.rels',
    rels([
      ['rId1', `${REL}/slideLayout`, '../slideLayouts/slideLayout1.xml'],
      ['rId2', `${REL}/theme`, '../theme/theme1.xml'],
    ]),
  );
  add('ppt/slideLayouts/slideLayout1.xml', slideLayout());
  add('ppt/slideLayouts/_rels/slideLayout1.xml.rels', rels([['rId1', `${REL}/slideMaster`, '../slideMasters/slideMaster1.xml']]));
  add('ppt/notesMasters/notesMaster1.xml', notesMaster());
  add('ppt/notesMasters/_rels/notesMaster1.xml.rels', rels([['rId1', `${REL}/theme`, '../theme/theme2.xml']]));

  slides.forEach((s, idx) => {
    const i = idx + 1;
    const media = `image${i}.${s.mime === 'image/png' ? 'png' : 'jpeg'}`;
    add(`ppt/media/${media}`, s.image);
    add(`ppt/slides/slide${i}.xml`, slideXml(i, cx, cy));
    add(
      `ppt/slides/_rels/slide${i}.xml.rels`,
      rels([
        ['rId1', `${REL}/slideLayout`, '../slideLayouts/slideLayout1.xml'],
        ['rId2', `${REL}/image`, `../media/${media}`],
        ['rId3', `${REL}/notesSlide`, `../notesSlides/notesSlide${i}.xml`],
      ]),
    );
    add(`ppt/notesSlides/notesSlide${i}.xml`, notesSlideXml(s.notes));
    add(
      `ppt/notesSlides/_rels/notesSlide${i}.xml.rels`,
      rels([
        ['rId1', `${REL}/notesMaster`, '../notesMasters/notesMaster1.xml'],
        ['rId2', `${REL}/slide`, `../slides/slide${i}.xml`],
      ]),
    );
  });

  return zipDeflate(files);
}
