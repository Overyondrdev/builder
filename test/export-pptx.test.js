import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, existsSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, posix } from 'node:path';
import { inflateRawSync } from 'node:zlib';
import { buildPptx } from '../public/js/export/pptx.js';
import { buildExport, filename, FORMATS } from '../public/js/export/index.js';

// A real 2×2 PNG and a real 16×9 baseline JPEG (made once with Pillow).
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGNgcDA4cWcLw68fH0RERAApNgXn2YQYoAAAAABJRU5ErkJggg==',
  'base64',
);
const JPEG = Buffer.from(
  '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAYEBQYFBAYGBQYHBwYIChAKCgkJChQODwwQFxQYGBcUFhYaHSUfGhsjHBYWICwgIyYnKSopGR8tMC0oMCUoKSj/2wBDAQcHBwoIChMKChMoGhYaKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCj/wAARCAAJABADASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwDyz7L4X/6DGtf+CmL/AOSawaKKaPEbuf/Z',
  'base64',
);
const u8 = (b) => new Uint8Array(b.buffer, b.byteOffset, b.byteLength);

const SLIDES = [
  { image: u8(PNG), mime: 'image/png', notes: 'Welcome & thanks <for> coming.\nSecond line "quoted"\n\nAfter a blank line' },
  { image: u8(JPEG), mime: 'image/jpeg', notes: '' },
  { image: u8(PNG), mime: 'image/png', notes: 'Close: ask for the meeting — café' },
];
const TITLE = 'Yondr education pitch <Acme & Co>';

function unzipAll(bytes) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let eocd = bytes.length - 22;
  while (dv.getUint32(eocd, true) !== 0x06054b50) eocd--;
  const count = dv.getUint16(eocd + 10, true);
  let p = dv.getUint32(eocd + 16, true);
  const files = new Map();
  for (let n = 0; n < count; n++) {
    const method = dv.getUint16(p + 10, true);
    const csize = dv.getUint32(p + 20, true);
    const nlen = dv.getUint16(p + 28, true);
    const off = dv.getUint32(p + 42, true);
    const name = new TextDecoder().decode(bytes.subarray(p + 46, p + 46 + nlen));
    const start = off + 30 + dv.getUint16(off + 26, true) + dv.getUint16(off + 28, true);
    const raw = bytes.subarray(start, start + csize);
    files.set(name, method === 8 ? new Uint8Array(inflateRawSync(raw)) : raw);
    p += 46 + nlen + dv.getUint16(p + 30, true) + dv.getUint16(p + 32, true);
  }
  return files;
}
const text = (files, name) => new TextDecoder().decode(files.get(name));

const has = (cmd, args) => spawnSync(cmd, args, { stdio: 'ignore' }).status === 0;
const hasUnzip = has('unzip', ['-v']);
const hasPython = has('python3', ['-c', 'import xml.dom.minidom']);
const SOFFICE = ['soffice', 'libreoffice'].find((c) => has(c, ['--version']));
// python-pptx: the system python, or a scratch venv (PPTX_PYTHON overrides).
const PY_PPTX = [
  process.env.PPTX_PYTHON,
  'python3',
  '/tmp/claude-0/-home-user/bccca0ea-05e5-5289-be13-51296d3effc3/scratchpad/pptxvenv/bin/python',
].find((py) => py && has(py, ['-c', 'import pptx']));

let built;
async function deck() {
  built ??= await buildPptx({ title: TITLE, author: 'Sam Seller', slides: SLIDES });
  return built;
}

function withFile(bytes, fn, ext = 'pptx') {
  const dir = mkdtempSync(join(tmpdir(), 'export-pptx-'));
  try {
    const file = join(dir, `deck.${ext}`);
    writeFileSync(file, bytes);
    return fn(file, dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('pptx has every required part and every relationship target exists', async () => {
  const files = unzipAll(await deck());
  const names = [...files.keys()];
  assert.equal(names[0], '[Content_Types].xml');
  for (const part of [
    '_rels/.rels', 'ppt/presentation.xml', 'ppt/_rels/presentation.xml.rels', 'ppt/slideMasters/slideMaster1.xml',
    'ppt/slideLayouts/slideLayout1.xml', 'ppt/theme/theme1.xml', 'ppt/theme/theme2.xml',
    'ppt/notesMasters/notesMaster1.xml', 'ppt/presProps.xml', 'ppt/viewProps.xml', 'ppt/tableStyles.xml',
    'docProps/app.xml', 'docProps/core.xml', 'docProps/custom.xml',
  ]) assert.ok(files.has(part), `has ${part}`);
  assert.equal(names.filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n)).length, 3);
  assert.equal(names.filter((n) => /^ppt\/notesSlides\/notesSlide\d+\.xml$/.test(n)).length, 3);
  assert.equal(names.filter((n) => /^ppt\/slideLayouts\/slideLayout\d+\.xml$/.test(n)).length, 1);

  const types = text(files, '[Content_Types].xml');
  for (const relsName of names.filter((n) => n.endsWith('.rels'))) {
    const owner = relsName.replace(/_rels\/([^/]+)\.rels$/, '$1');
    const baseDir = posix.dirname(relsName.replace(/_rels\/[^/]+$/, 'x'));
    for (const [, target] of text(files, relsName).matchAll(/Target="([^"]+)"/g)) {
      const resolved = posix.normalize(posix.join(baseDir === '.' ? '' : baseDir, target));
      assert.ok(files.has(resolved), `${relsName} (${owner}) → ${resolved} exists`);
      const ext = resolved.split('.').pop();
      if (ext === 'xml') assert.ok(types.includes(`PartName="/${resolved}"`), `${resolved} has a content type`);
    }
  }
});

test('slides are one locked full-bleed picture with notes', async () => {
  const files = unzipAll(await deck());
  const pres = text(files, 'ppt/presentation.xml');
  assert.match(pres, /<p:sldSz cx="9144000" cy="5143500"\/>/);
  assert.match(pres, /<p:notesMasterIdLst><p:notesMasterId r:id="rId\d+"\/>/);
  assert.equal([...pres.matchAll(/<p:sldId /g)].length, 3);
  for (let i = 1; i <= 3; i++) {
    const slide = text(files, `ppt/slides/slide${i}.xml`);
    assert.equal([...slide.matchAll(/<p:pic>/g)].length, 1);
    assert.doesNotMatch(slide, /<p:sp>/, 'no editable shapes');
    assert.match(slide, /<a:off x="0" y="0"\/><a:ext cx="9144000" cy="5143500"\/>/);
    assert.ok(slide.includes(
      '<a:picLocks noGrp="1" noSelect="1" noRot="1" noChangeAspect="1" noMove="1" noResize="1" noEditPoints="1" ' +
      'noAdjustHandles="1" noChangeArrowheads="1" noChangeShapeType="1" noCrop="1"/>',
    ));
  }
  assert.ok(files.has('ppt/media/image1.png') && files.has('ppt/media/image2.jpeg'));
  const n1 = text(files, 'ppt/notesSlides/notesSlide1.xml');
  assert.ok(n1.includes('<a:t>Welcome &amp; thanks &lt;for&gt; coming.</a:t>'));
  assert.ok(n1.includes('<a:t>Second line &quot;quoted&quot;</a:t>'));
  assert.equal([...n1.matchAll(/<a:p>/g)].length, 4, 'one paragraph per line');
  assert.ok(text(files, 'ppt/notesSlides/notesSlide3.xml').includes('meeting — café'));
  const core = text(files, 'docProps/core.xml');
  assert.ok(core.includes('<dc:title>Yondr education pitch &lt;Acme &amp; Co&gt;</dc:title>'));
  assert.ok(core.includes('<dc:creator>Sam Seller</dc:creator>'));
  assert.ok(core.includes('<cp:contentStatus>Final</cp:contentStatus>'));
  assert.match(text(files, 'docProps/custom.xml'), /name="_MarkAsFinal"><vt:bool>true<\/vt:bool>/);
});

test('every XML part is well formed', { skip: !hasPython && 'python3 not available' }, async () => {
  const files = unzipAll(await deck());
  const dir = mkdtempSync(join(tmpdir(), 'export-xml-'));
  try {
    let i = 0;
    for (const [name, data] of files) {
      if (/\.(xml|rels)$/.test(name)) writeFileSync(join(dir, `${i++}.xml`), data);
    }
    const r = spawnSync('python3', ['-I', '-c',
      'import sys,os,xml.dom.minidom as m\n[m.parse(os.path.join(sys.argv[1],f)) for f in os.listdir(sys.argv[1])]\nprint(len(os.listdir(sys.argv[1])))',
      dir], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(Number(r.stdout.trim()), i);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('unzip -t accepts the pptx', { skip: !hasUnzip && 'unzip not installed' }, async () => {
  const bytes = await deck();
  withFile(bytes, (file) => {
    const r = spawnSync('unzip', ['-t', file], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stdout + r.stderr);
  });
});

test('python-pptx opens it: 3 slides, notes, one picture each', { skip: !PY_PPTX && 'python-pptx not installed' }, async () => {
  const bytes = await deck();
  withFile(bytes, (file) => {
    const script = [
      'import sys, json',
      'from pptx import Presentation',
      'p = Presentation(sys.argv[1])',
      'out = {"w": p.slide_width, "h": p.slide_height, "title": p.core_properties.title, "slides": []}',
      'for s in p.slides:',
      '    out["slides"].append({"notes": s.notes_slide.notes_text_frame.text if s.has_notes_slide else None,',
      '        "shapes": [(sh.shape_type, sh.left, sh.top, sh.width, sh.height) for sh in s.shapes]})',
      'print(json.dumps(out))',
    ].join('\n');
    const r = spawnSync(PY_PPTX, ['-I', '-c', script, file], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    const out = JSON.parse(r.stdout);
    assert.equal(out.w, 9144000);
    assert.equal(out.h, 5143500);
    assert.equal(out.title, TITLE);
    assert.equal(out.slides.length, 3);
    assert.equal(out.slides[0].notes, SLIDES[0].notes);
    assert.equal(out.slides[1].notes, '');
    assert.equal(out.slides[2].notes, SLIDES[2].notes);
    for (const s of out.slides) assert.deepEqual(s.shapes, [[13, 0, 0, 9144000, 5143500]]); // 13 = PICTURE
  });
});

test('LibreOffice converts it to a 3-page PDF', { skip: !SOFFICE && 'LibreOffice not installed', timeout: 180000 }, async () => {
  const bytes = await deck();
  withFile(bytes, (file, dir) => {
    const r = spawnSync(SOFFICE, ['--headless', `-env:UserInstallation=file://${dir}/profile`, '--convert-to', 'pdf', '--outdir', dir, file], {
      encoding: 'utf8',
      timeout: 170000,
    });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    const pdf = join(dir, 'deck.pdf');
    assert.ok(existsSync(pdf), `pdf written (${readdirSync(dir).join(', ')})`);
    if (has('pdfinfo', ['-v'])) {
      const info = spawnSync('pdfinfo', [pdf], { encoding: 'utf8' }).stdout;
      assert.match(info, /Pages:\s+3/);
    } else {
      assert.ok(readFileSync(pdf).subarray(0, 5).toString() === '%PDF-');
    }
  });
});

test('custom slide size and input checks', async () => {
  const files = unzipAll(await buildPptx({ title: '', slides: [SLIDES[1]], size: { w: 960, h: 540 } }));
  assert.match(text(files, 'ppt/presentation.xml'), /<p:sldSz cx="12192000" cy="6858000"\/>/);
  assert.ok(text(files, 'docProps/core.xml').includes('<dc:title>Yondr deck</dc:title>'));
  await assert.rejects(buildPptx({ slides: [] }), /at least one slide/);
  await assert.rejects(buildPptx({ slides: [{ image: u8(PNG), mime: 'image/gif' }] }), /PNG or JPEG/);
});

test('index: FORMATS, filename and buildExport', async () => {
  assert.deepEqual(FORMATS.map((f) => f.id), ['pptx', 'pdf', 'pdf-notes']);
  assert.equal(FORMATS[0].description, 'Opens in PowerPoint, Keynote and Google Slides');
  assert.equal(filename('Acme: Q3 / pitch?', 'pptx'), 'Acme Q3 pitch.pptx');
  assert.equal(filename('', '.pdf'), 'Yondr deck.pdf');
  assert.equal(filename('...', 'pdf'), 'Yondr deck.pdf');
  assert.ok(filename('x'.repeat(200), 'pptx').length <= 80);
  const out = await buildExport('pptx', { title: 'Deck', slides: SLIDES });
  assert.equal(out.filename, 'Deck.pptx');
  assert.equal(out.mime, FORMATS[0].mime);
  assert.equal(out.bytes[0], 0x50);
  const pdf = await buildExport('pdf-notes', { title: 'Deck', slides: [SLIDES[1]] });
  assert.equal(new TextDecoder().decode(pdf.bytes.subarray(0, 5)), '%PDF-');
  await assert.rejects(buildExport('key', { slides: SLIDES }), /Unknown export format/);
});
