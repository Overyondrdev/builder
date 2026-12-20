import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inflateRawSync } from 'node:zlib';
import { zip, zipDeflate, crc32 } from '../public/js/export/zip.js';

// Minimal ZIP reader: walks the central directory and checks each local header and CRC.
function readZip(bytes) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let eocd = -1;
  for (let i = bytes.length - 22; i >= 0; i--) if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  assert.ok(eocd >= 0, 'end of central directory found');
  const count = dv.getUint16(eocd + 10, true);
  const cdSize = dv.getUint32(eocd + 12, true);
  let p = dv.getUint32(eocd + 16, true);
  assert.equal(p + cdSize, eocd, 'central directory ends at EOCD');
  const out = [];
  for (let n = 0; n < count; n++) {
    assert.equal(dv.getUint32(p, true), 0x02014b50);
    const flags = dv.getUint16(p + 8, true);
    const method = dv.getUint16(p + 10, true);
    const crc = dv.getUint32(p + 16, true);
    const csize = dv.getUint32(p + 20, true);
    const usize = dv.getUint32(p + 24, true);
    const nlen = dv.getUint16(p + 28, true);
    const xlen = dv.getUint16(p + 30, true);
    const clen = dv.getUint16(p + 32, true);
    const off = dv.getUint32(p + 42, true);
    const name = new TextDecoder().decode(bytes.subarray(p + 46, p + 46 + nlen));
    assert.equal(dv.getUint32(off, true), 0x04034b50, `local header for ${name}`);
    assert.equal(dv.getUint32(off + 14, true), crc);
    const lnlen = dv.getUint16(off + 26, true);
    const lxlen = dv.getUint16(off + 28, true);
    const start = off + 30 + lnlen + lxlen;
    const stored = bytes.subarray(start, start + csize);
    const data = method === 0 ? stored : new Uint8Array(inflateRawSync(stored));
    assert.equal(data.length, usize);
    assert.equal(crc32(data), crc, `CRC of ${name}`);
    out.push({ name, flags, method, crc, csize, usize, data });
    p += 46 + nlen + xlen + clen;
  }
  return out;
}

const hasUnzip = spawnSync('unzip', ['-v']).status === 0;

function unzipCheck(bytes) {
  const dir = mkdtempSync(join(tmpdir(), 'export-zip-'));
  try {
    const file = join(dir, 'a.zip');
    writeFileSync(file, bytes);
    const t = spawnSync('unzip', ['-t', file], { encoding: 'utf8' });
    assert.equal(t.status, 0, t.stdout + t.stderr);
    assert.match(t.stdout, /No errors detected/);
    return spawnSync('unzip', ['-l', file], { encoding: 'utf8' }).stdout;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const FILES = [
  { name: 'hello.txt', data: 'hello' },
  { name: 'dir/données é.xml', data: `<?xml version="1.0"?><root>${'<item>Yondr</item>'.repeat(200)}</root>` },
  { name: 'media/image1.png', data: new Uint8Array([137, 80, 78, 71, 0, 1, 2, 3, 255]) },
  { name: 'empty.txt', data: '' },
];

test('crc32 matches known values', () => {
  assert.equal(crc32(new TextEncoder().encode('hello')), 0x3610a686);
  assert.equal(crc32(new TextEncoder().encode('123456789')), 0xcbf43926);
  assert.equal(crc32(new Uint8Array(0)), 0);
});

test('zip() writes a stored archive that reads back', () => {
  const bytes = zip(FILES);
  const entries = readZip(bytes);
  assert.deepEqual(entries.map((e) => e.name), FILES.map((f) => f.name));
  for (const e of entries) {
    assert.equal(e.method, 0);
    assert.equal(e.flags & 0x0800, 0x0800, 'UTF-8 flag');
  }
  assert.equal(entries[0].crc, 0x3610a686);
  assert.equal(entries[0].usize, 5);
  assert.equal(new TextDecoder().decode(entries[0].data), 'hello');
  assert.equal(entries[3].usize, 0);
});

test('zipDeflate() deflates XML and stores images', async () => {
  const bytes = await zipDeflate(FILES);
  const entries = readZip(bytes);
  const xml = entries.find((e) => e.name.endsWith('.xml'));
  const png = entries.find((e) => e.name.endsWith('.png'));
  assert.equal(xml.method, 8);
  assert.ok(xml.csize < xml.usize);
  assert.equal(png.method, 0);
  assert.equal(new TextDecoder().decode(xml.data), FILES[1].data);
});

test('zip rejects bad and duplicate names', () => {
  assert.throws(() => zip([{ name: '../x', data: 'a' }]));
  assert.throws(() => zip([{ name: '/x', data: 'a' }]));
  assert.throws(() => zip([{ name: 'a', data: '1' }, { name: 'a', data: '2' }]));
});

test('unzip -t accepts zip() and zipDeflate()', { skip: !hasUnzip && 'unzip not installed' }, async () => {
  for (const bytes of [zip(FILES), await zipDeflate(FILES)]) {
    const list = unzipCheck(bytes);
    assert.match(list, /hello\.txt/);
    assert.match(list, /4 files/);
  }
});
