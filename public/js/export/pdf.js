// PDF writer for exports. Plain ES module, no dependencies; runs in browsers and Node 22.
// Every slide is one flattened JPEG shown full-bleed (DCTDecode, embedded as is). With notesPages, each slide is
// followed by a page with the slide in the top half and its speaker notes underneath (Helvetica, WinAnsi).

// Helvetica advance widths (1/1000 em) for WinAnsi codes 32–126, from the standard AFM.
const HELV = [
  278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556,
  556, 556, 556, 278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833,
  722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556,
  556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334,
  260, 334, 584,
];

const ASCII_FOR = {
  '\u2018': "'", '\u2019': "'", '\u201A': "'", '\u201B': "'", '\u2032': "'",
  '\u201C': '"', '\u201D': '"', '\u201E': '"', '\u201F': '"', '\u2033': '"', '\u00AB': '"', '\u00BB': '"',
  '\u2010': '-', '\u2011': '-', '\u2012': '-', '\u2013': '-', '\u2014': '-', '\u2015': '-', '\u2212': '-',
  '\u2026': '...', '\u2022': '-', '\u00B7': '-', '\u2023': '-', '\u2043': '-',
  '\u00A0': ' ', '\u2002': ' ', '\u2003': ' ', '\u2009': ' ', '\u200A': ' ', '\u202F': ' ',
  '\u200B': '', '\u200C': '', '\u200D': '', '\uFEFF': '',
  '\u20AC': 'EUR', '\u2122': '(TM)', '\u2192': '->', '\u2190': '<-',
};

/** Make text safe for a WinAnsi Helvetica string: ASCII equivalents for typographic marks, Latin-1 and line breaks kept, others '?'. */
export function winAnsi(text) {
  let out = '';
  for (const ch of String(text ?? '').replace(/\r\n?/g, '\n').replace(/\t/g, '    ')) {
    if (ch === '\n') { out += ch; continue; }
    if (ch in ASCII_FOR) { out += ASCII_FOR[ch]; continue; }
    const c = ch.codePointAt(0);
    if ((c >= 32 && c <= 126) || (c >= 0xa1 && c <= 0xff)) { out += ch; continue; }
    if (c < 32 || c === 127) continue;
    const base = ch.normalize('NFKD').replace(/[\u0300-\u036f]/g, '');
    out += /^[\x20-\x7e]+$/.test(base) ? base : '?';
  }
  return out;
}

function charWidth(ch) {
  const c = ch.charCodeAt(0);
  return c >= 32 && c <= 126 ? HELV[c - 32] : 556;
}

/** Width in points of WinAnsi-safe text in Helvetica at `size`. */
export function textWidth(text, size) {
  let w = 0;
  for (const ch of text) w += charWidth(ch);
  return (w * size) / 1000;
}

/** Word-wrap text (already WinAnsi-safe) to lines no wider than maxWidth points. Keeps blank lines. */
export function wrapText(text, size, maxWidth) {
  const lines = [];
  for (const para of String(text).replace(/\r\n?/g, '\n').split('\n')) {
    if (!para.trim()) { lines.push(''); continue; }
    let line = '';
    for (const word of para.split(/ +/).filter(Boolean)) {
      const candidate = line ? `${line} ${word}` : word;
      if (textWidth(candidate, size) <= maxWidth) { line = candidate; continue; }
      if (line) lines.push(line);
      // Break a single word longer than the line.
      let rest = word;
      while (textWidth(rest, size) > maxWidth && rest.length > 1) {
        let cut = rest.length - 1;
        while (cut > 1 && textWidth(rest.slice(0, cut), size) > maxWidth) cut--;
        lines.push(rest.slice(0, cut));
        rest = rest.slice(cut);
      }
      line = rest;
    }
    lines.push(line);
  }
  while (lines.length && lines[lines.length - 1] === '') lines.pop();
  return lines;
}

function pdfString(text) {
  return `(${text.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)')})`;
}

// PDF text string for the Info dictionary: UTF-16BE with BOM, hex, so any title survives.
function infoString(text) {
  let hex = 'FEFF';
  const s = String(text ?? '');
  for (let i = 0; i < s.length; i++) hex += s.charCodeAt(i).toString(16).padStart(4, '0').toUpperCase();
  return `<${hex}>`;
}

/** Read width, height, components and Adobe (APP14) flag from a JPEG's SOF marker. */
export function jpegInfo(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes[0] !== 0xff || bytes[1] !== 0xd8) throw new Error('Not a JPEG image');
  let i = 2;
  let adobe = false;
  while (i < bytes.length) {
    if (bytes[i] !== 0xff) { i++; continue; }
    while (bytes[i] === 0xff) i++;
    const marker = bytes[i++];
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
    if (marker === 0xd9 || marker === 0xda) break;
    const len = (bytes[i] << 8) | bytes[i + 1];
    if (marker === 0xee && bytes[i + 2] === 0x41 && bytes[i + 3] === 0x64 && bytes[i + 4] === 0x6f) adobe = true;
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      const height = (bytes[i + 3] << 8) | bytes[i + 4];
      const width = (bytes[i + 5] << 8) | bytes[i + 6];
      const components = bytes[i + 7];
      if (!width || !height || ![1, 3, 4].includes(components)) throw new Error('Unsupported JPEG image');
      return { width, height, components, adobe };
    }
    i += len;
  }
  throw new Error('JPEG image has no frame header');
}

function latin1(str) {
  const out = new Uint8Array(str.length);
  for (let i = 0; i < str.length; i++) out[i] = str.charCodeAt(i) & 0xff;
  return out;
}

function fmt(n) {
  return Number.isInteger(n) ? String(n) : n.toFixed(3).replace(/0+$/, '').replace(/\.$/, '');
}

function pdfDate(d) {
  const p = (n) => String(n).padStart(2, '0');
  return `(D:${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}${p(d.getUTCHours())}${p(d.getUTCMinutes())}${p(d.getUTCSeconds())}Z)`;
}

/**
 * Build a PDF of flattened slide images (JPEG only), optionally with a notes page after each slide.
 * @param {{ title?: string, author?: string, slides: { image: Uint8Array, mime: string, notes?: string }[],
 *   size?: { w: number, h: number }, notesPages?: boolean }} opts  size in points
 * @returns {Uint8Array}
 */
export function buildPdf({ title, author, slides, size = { w: 720, h: 405 }, notesPages = false } = {}) {
  if (!Array.isArray(slides) || slides.length === 0) throw new Error('PDF export needs at least one slide');
  const W = Number(size.w);
  const H = Number(size.h);
  if (!(W > 0 && H > 0 && W <= 14400 && H <= 14400)) throw new Error('Invalid page size');
  slides.forEach((s, i) => {
    if (!(s && s.image instanceof Uint8Array) || !s.image.length) throw new Error(`Slide ${i + 1} has no image`);
    if (s.mime !== 'image/jpeg') throw new Error('PDF export needs JPEG slide images');
  });

  // Object numbers: 1 catalog, 2 pages, 3 info, 4 font; then allocated in order.
  const objects = []; // index = object number; value = Uint8Array chunks
  let next = 5;
  const alloc = () => next++;
  const enc = (s) => latin1(s);
  const put = (num, dict, stream) => {
    if (stream) {
      objects[num] = [enc(`${num} 0 obj\n${dict.replace(/>>$/, `/Length ${stream.length}>>`)}\nstream\n`), stream, enc('\nendstream\nendobj\n')];
    } else {
      objects[num] = [enc(`${num} 0 obj\n${dict}\nendobj\n`)];
    }
  };

  const pageIds = [];
  const addPage = (content, images) => {
    const pageId = alloc();
    const contentId = alloc();
    const xobj = images.map(([name, id]) => `/${name} ${id} 0 R`).join(' ');
    put(
      pageId,
      `<</Type/Page/Parent 2 0 R/MediaBox[0 0 ${fmt(W)} ${fmt(H)}]/Resources<</ProcSet[/PDF/Text/ImageB/ImageC]` +
        `${xobj ? `/XObject<<${xobj}>>` : ''}/Font<</F1 4 0 R>>>>/Contents ${contentId} 0 R>>`,
    );
    put(contentId, '<<>>', enc(content));
    pageIds.push(pageId);
  };

  const FONT = 10;
  const LEAD = 13;
  const margin = Math.max(18, Math.round(Math.min(W, H) * 0.06));
  const textBlock = (lines, top) => {
    let s = `BT /F1 ${FONT} Tf ${LEAD} TL 0.12 0.12 0.12 rg ${fmt(margin)} ${fmt(top - FONT)} Td\n`;
    lines.forEach((line, i) => { s += `${i ? 'T* ' : ''}${pdfString(line)} Tj\n`; });
    return `${s}ET\n`;
  };

  slides.forEach((s, idx) => {
    const info = jpegInfo(s.image);
    const imgId = alloc();
    const cs = info.components === 1 ? '/DeviceGray' : info.components === 4 ? '/DeviceCMYK' : '/DeviceRGB';
    const decode = info.components === 4 && info.adobe ? '/Decode[1 0 1 0 1 0 1 0]' : '';
    put(
      imgId,
      `<</Type/XObject/Subtype/Image/Width ${info.width}/Height ${info.height}/ColorSpace${cs}/BitsPerComponent 8${decode}/Filter/DCTDecode>>`,
      s.image,
    );
    addPage(`q ${fmt(W)} 0 0 ${fmt(H)} 0 0 cm /Im${idx + 1} Do Q\n`, [[`Im${idx + 1}`, imgId]]);

    if (!notesPages) return;
    // Slide in the top half, keeping the page's aspect, centred.
    const boxW = W - 2 * margin;
    const boxH = H / 2 - margin;
    const scale = Math.min(boxW / W, boxH / H);
    const iw = W * scale;
    const ih = H * scale;
    const ix = (W - iw) / 2;
    const iy = H - margin - ih;
    let content =
      `q ${fmt(iw)} 0 0 ${fmt(ih)} ${fmt(ix)} ${fmt(iy)} cm /Im${idx + 1} Do Q\n` +
      `q 0.75 0.75 0.75 RG 0.5 w ${fmt(ix)} ${fmt(iy)} ${fmt(iw)} ${fmt(ih)} re S Q\n`;
    const label = `Slide ${idx + 1} notes`;
    const labelTop = iy - margin / 2;
    content += `BT /F1 8 Tf 0.45 0.45 0.45 rg ${fmt(margin)} ${fmt(labelTop - 8)} Td ${pdfString(label)} Tj ET\n`;
    const notes = winAnsi(s.notes ?? '');
    let lines = wrapText(notes, FONT, W - 2 * margin);
    if (!lines.length) lines = ['(No speaker notes)'];
    const top = labelTop - 8 - LEAD / 2;
    const fits = Math.max(1, Math.floor((top - margin) / LEAD) + 0);
    content += textBlock(lines.slice(0, fits), top);
    addPage(content, [[`Im${idx + 1}`, imgId]]);
    // Overflow: continuation pages with text only.
    let rest = lines.slice(fits);
    const perPage = Math.max(1, Math.floor((H - 2 * margin - 16) / LEAD));
    while (rest.length) {
      const head = `BT /F1 8 Tf 0.45 0.45 0.45 rg ${fmt(margin)} ${fmt(H - margin - 8)} Td ${pdfString(`${label} (continued)`)} Tj ET\n`;
      addPage(head + textBlock(rest.slice(0, perPage), H - margin - 16), []);
      rest = rest.slice(perPage);
    }
  });

  put(1, '<</Type/Catalog/Pages 2 0 R/PageLayout/SinglePage/ViewerPreferences<</DisplayDocTitle true>>>>');
  put(2, `<</Type/Pages/Kids[${pageIds.map((id) => `${id} 0 R`).join(' ')}]/Count ${pageIds.length}>>`);
  const docTitle = String(title ?? '').trim() || 'Yondr deck';
  const now = new Date();
  put(
    3,
    `<</Title ${infoString(docTitle)}/Author ${infoString(String(author ?? '').trim() || 'Yondr')}` +
      `/Creator ${infoString('Yondr Deck Builder')}/Producer ${infoString('Yondr Deck Builder')}` +
      `/CreationDate ${pdfDate(now)}/ModDate ${pdfDate(now)}>>`,
  );
  put(4, '<</Type/Font/Subtype/Type1/BaseFont/Helvetica/Encoding/WinAnsiEncoding>>');

  const header = latin1('%PDF-1.4\n%\u00e2\u00e3\u00cf\u00d3\n');
  const chunks = [header];
  const offsets = [];
  let pos = header.length;
  for (let num = 1; num < next; num++) {
    offsets[num] = pos;
    for (const c of objects[num]) { chunks.push(c); pos += c.length; }
  }
  let xref = `xref\n0 ${next}\n0000000000 65535 f \n`;
  for (let num = 1; num < next; num++) xref += `${String(offsets[num]).padStart(10, '0')} 00000 n \n`;
  xref += `trailer\n<</Size ${next}/Root 1 0 R/Info 3 0 R>>\nstartxref\n${pos}\n%%EOF\n`;
  chunks.push(latin1(xref));

  const total = chunks.reduce((n, c) => n + c.length, 0);
  const out = new Uint8Array(total);
  let p = 0;
  for (const c of chunks) { out.set(c, p); p += c.length; }
  return out;
}
