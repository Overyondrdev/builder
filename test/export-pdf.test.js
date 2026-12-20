import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildPdf, jpegInfo, winAnsi, wrapText, textWidth } from '../public/js/export/pdf.js';

// Real baseline JPEGs made once with Pillow: 16×9 RGB and 4×4 greyscale; and a 2×2 PNG.
const JPEG = Buffer.from(
  '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAYEBQYFBAYGBQYHBwYIChAKCgkJChQODwwQFxQYGBcUFhYaHSUfGhsjHBYWICwgIyYnKSopGR8tMC0oMCUoKSj/2wBDAQcHBwoIChMKChMoGhYaKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCj/wAARCAAJABADASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwDyz7L4X/6DGtf+CmL/AOSawaKKaPEbuf/Z',
  'base64',
);
const GREY = Buffer.from(
  '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAAEAAQBAREA/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/9oACAEBAAA/ACv/2Q==',
  'base64',
);
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGNgcDA4cWcLw68fH0RERAApNgXn2YQYoAAAAABJRU5ErkJggg==',
  'base64',
);
const u8 = (b) => new Uint8Array(b.buffer, b.byteOffset, b.byteLength);

const LONG = Array.from({ length: 60 }, (_, i) => `Talking point ${i + 1}: explain the “Yondr pouch” – why phones away (works) \\ matters.`).join('\n');
const SLIDES = [
  { image: u8(JPEG), mime: 'image/jpeg', notes: 'Open with the “why” — phones away (for real).\nSecond line\\backslash' },
  { image: u8(GREY), mime: 'image/jpeg', notes: LONG },
];

const latin = (bytes) => Buffer.from(bytes).toString('latin1');
const has = (cmd, args) => spawnSync(cmd, args, { stdio: 'ignore' }).status === 0;
const hasPdfinfo = has('pdfinfo', ['-v']);
const hasPdftoppm = has('pdftoppm', ['-v']);

function structure(bytes) {
  const s = latin(bytes);
  assert.ok(s.startsWith('%PDF-1.4\n'), 'header');
  assert.ok(s.trimEnd().endsWith('%%EOF'));
  const startxref = Number(s.match(/startxref\n(\d+)\n%%EOF\s*$/)[1]);
  assert.ok(s.startsWith('xref\n', startxref), 'startxref points at xref');
  const [, first, count] = s.slice(startxref).match(/^xref\n(\d+) (\d+)\n/);
  assert.equal(Number(first), 0);
  const table = s.slice(startxref).split('\n').slice(2, 2 + Number(count));
  assert.equal(table[0], '0000000000 65535 f ');
  table.slice(1).forEach((line, i) => {
    assert.match(line, /^\d{10} 00000 n $/);
    const off = Number(line.slice(0, 10));
    assert.ok(s.startsWith(`${i + 1} 0 obj`, off), `xref entry ${i + 1} → "${s.slice(off, off + 12)}"`);
  });
  assert.match(s, new RegExp(`/Size ${count}/Root 1 0 R/Info 3 0 R`));
  const pages = [...s.matchAll(/\/Type\/Page\//g)].length;
  const kidsCount = Number(s.match(/\/Type\/Pages\/Kids\[[^\]]*\]\/Count (\d+)/)[1]);
  assert.equal(kidsCount, pages);
  return { s, pages };
}

function withPdf(bytes, fn) {
  const dir = mkdtempSync(join(tmpdir(), 'export-pdf-'));
  try {
    const file = join(dir, 'deck.pdf');
    writeFileSync(file, bytes);
    return fn(file, dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('jpegInfo reads the frame header', () => {
  assert.deepEqual(jpegInfo(u8(JPEG)), { width: 16, height: 9, components: 3, adobe: false });
  assert.deepEqual(jpegInfo(u8(GREY)), { width: 4, height: 4, components: 1, adobe: false });
  assert.throws(() => jpegInfo(u8(PNG)), /Not a JPEG/);
});

test('text helpers: WinAnsi-safe and wrapped by width', () => {
  assert.equal(winAnsi('“Hi” – it’s… café • ok\u200b'), '"Hi" - it\'s... café - ok');
  assert.equal(winAnsi('Łódź 😀'), '?ódz ?');
  assert.equal(textWidth('Hello', 10), (722 + 556 + 222 + 222 + 556) / 100);
  const lines = wrapText('one two three four five six seven eight nine ten', 10, 60);
  assert.ok(lines.length > 1);
  for (const l of lines) assert.ok(textWidth(l, 10) <= 60, l);
  assert.deepEqual(wrapText('a\n\nb', 10, 100), ['a', '', 'b']);
  assert.ok(wrapText('x'.repeat(100), 10, 50).every((l) => textWidth(l, 10) <= 50));
});

test('slides-only PDF: one full-bleed page per slide', () => {
  const bytes = buildPdf({ title: 'Acme (pitch) “final”', author: 'Sam Seller', slides: SLIDES });
  const { s, pages } = structure(bytes);
  assert.equal(pages, 2);
  assert.equal([...s.matchAll(/\/MediaBox\[0 0 720 405\]/g)].length, 2);
  assert.match(s, /q 720 0 0 405 0 0 cm \/Im1 Do Q/);
  assert.match(s, /\/Width 16\/Height 9\/ColorSpace\/DeviceRGB\/BitsPerComponent 8\/Filter\/DCTDecode\/Length \d+/);
  assert.match(s, /\/ColorSpace\/DeviceGray/);
  assert.match(s, /\/Title <FEFF/);
  assert.doesNotMatch(s, /Open with the/, 'no notes without notesPages');
});

test('PDF with notes: notes pages, escaped WinAnsi text, overflow pages', () => {
  const bytes = buildPdf({ title: 'Deck', slides: SLIDES, notesPages: true, size: { w: 720, h: 405 } });
  const { s, pages } = structure(bytes);
  assert.ok(pages >= 5, `slide, notes, slide, notes + overflow (got ${pages})`);
  assert.ok(s.includes('(Open with the "why" - phones away \\(for real\\).) Tj'));
  assert.ok(s.includes('(Second line\\\\backslash) Tj'));
  assert.ok(s.includes('Slide 2 notes \\(continued\\)'));
  assert.ok(s.includes('/BaseFont/Helvetica/Encoding/WinAnsiEncoding'));
  assert.doesNotMatch(s, /[\u2013\u2014\u201c\u201d]/);
  // All 60 talking points made it into the file.
  for (const n of [1, 30, 60]) assert.ok(s.includes(`Talking point ${n}:`), `point ${n}`);
});

test('PDF needs JPEG images and at least one slide', () => {
  assert.throws(() => buildPdf({ slides: [{ image: u8(PNG), mime: 'image/png', notes: '' }] }), {
    message: 'PDF export needs JPEG slide images',
  });
  assert.throws(() => buildPdf({ slides: [] }), /at least one slide/);
});

test('pdfinfo reads page count, size and title', { skip: !hasPdfinfo && 'pdfinfo not installed' }, () => {
  for (const notesPages of [false, true]) {
    const bytes = buildPdf({ title: 'Yondr – Acme', author: 'Sam Seller', slides: SLIDES, notesPages });
    const expected = structure(bytes).pages;
    withPdf(bytes, (file) => {
      const r = spawnSync('pdfinfo', [file], { encoding: 'utf8' });
      assert.equal(r.status, 0, r.stderr);
      assert.doesNotMatch(r.stderr, /Syntax (Error|Warning)/, r.stderr);
      assert.match(r.stdout, new RegExp(`Pages:\\s+${expected}\\n`));
      assert.match(r.stdout, /Page size:\s+720 x 405 pts/);
      assert.match(r.stdout, /Title:\s+Yondr – Acme/);
      assert.match(r.stdout, /Author:\s+Sam Seller/);
    });
  }
});

test('pdftoppm renders the slide and notes pages', { skip: !hasPdftoppm && 'pdftoppm not installed' }, () => {
  const bytes = buildPdf({ title: 'Deck', slides: SLIDES, notesPages: true });
  withPdf(bytes, (file, dir) => {
    const r = spawnSync('pdftoppm', ['-f', '1', '-l', '2', '-r', '36', file, join(dir, 'p')], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    assert.doesNotMatch(r.stderr, /Error/, r.stderr);
    const out = readdirSync(dir).filter((f) => f.endsWith('.ppm')).sort();
    assert.equal(out.length, 2);
    // Page 1 is the dark green slide image full-bleed: the centre pixel is dark and green-ish.
    const ppm = readFileSync(join(dir, out[0]));
    const [w, h] = latin(ppm.subarray(0, 20)).split(/\s+/).slice(1, 3).map(Number);
    const headerLen = latin(ppm.subarray(0, 30)).match(/^P6\s+\d+\s+\d+\s+255\s/)[0].length;
    const corner = ppm.subarray(headerLen, headerLen + 3);
    assert.equal(w, 360);
    assert.equal(h, Math.round(405 / 2));
    assert.ok(corner[1] > corner[0] && corner[1] < 120, `corner pixel ${[...corner]}`);
  });
});
