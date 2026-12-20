// Export formats for the deck builder. Every export is flattened slide images plus speaker notes, so the deck
// cannot be edited outside the portal (owner's rule: protect the brand and design).

import { buildPptx } from './pptx.js';
import { buildPdf } from './pdf.js';

export { zip, zipDeflate, crc32 } from './zip.js';
export { buildPptx, escapeXml } from './pptx.js';
export { buildPdf, jpegInfo, winAnsi, wrapText, textWidth } from './pdf.js';

/**
 * The choices the export menu shows. `images` lists the slide image types the renderer may hand over
 * (PDF needs JPEG). `notes` says how speaker notes travel with the file.
 */
export const FORMATS = Object.freeze([
  Object.freeze({
    id: 'pptx',
    label: 'PowerPoint',
    ext: 'pptx',
    mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    description: 'Opens in PowerPoint, Keynote and Google Slides',
    notes: 'Speaker notes included',
    images: Object.freeze(['image/png', 'image/jpeg']),
    notesPages: false,
  }),
  Object.freeze({
    id: 'pdf',
    label: 'PDF',
    ext: 'pdf',
    mime: 'application/pdf',
    description: 'One page per slide, for sharing and printing',
    notes: 'No speaker notes',
    images: Object.freeze(['image/jpeg']),
    notesPages: false,
  }),
  Object.freeze({
    id: 'pdf-notes',
    label: 'PDF with notes',
    ext: 'pdf',
    mime: 'application/pdf',
    description: 'Each slide followed by a page with its speaker notes',
    notes: 'Speaker notes on their own pages',
    images: Object.freeze(['image/jpeg']),
    notesPages: true,
  }),
]);

/** A safe download file name: no path or reserved characters, at most 80 characters with the extension, 'Yondr deck' if empty. */
export function filename(title, ext) {
  let base = String(title ?? '')
    .normalize('NFC')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f<>:"/\\|?*]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^[.\s]+|[.\s]+$/g, '');
  const e = String(ext ?? '').replace(/^\.+/, '').replace(/[^a-z0-9]/gi, '').slice(0, 10);
  const max = 80 - (e ? e.length + 1 : 0);
  if (Array.from(base).length > max) base = Array.from(base).slice(0, max).join('').replace(/[.\s]+$/g, '');
  if (!base || /^(con|prn|aux|nul|com\d|lpt\d)$/i.test(base)) base = 'Yondr deck';
  return e ? `${base}.${e}` : base;
}

/**
 * Build one export. Returns { bytes, mime, filename }.
 * @param {string} formatId  one of FORMATS[].id
 * @param {{ title?: string, author?: string, slides: object[], size?: { w: number, h: number } }} deck
 */
export async function buildExport(formatId, { title, author, slides, size } = {}) {
  const format = FORMATS.find((f) => f.id === formatId);
  if (!format) throw new Error(`Unknown export format: ${formatId}`);
  const opts = { title, author, slides, ...(size ? { size } : {}) };
  const bytes = format.id === 'pptx' ? await buildPptx(opts) : buildPdf({ ...opts, notesPages: format.notesPages });
  return { bytes, mime: format.mime, filename: filename(title, format.ext) };
}
