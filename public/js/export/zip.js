// ZIP writer for exports (PPTX packages). Plain ES module, no dependencies; runs in browsers and Node 22.
// zip(files): every entry STORED. zipDeflate(files): XML/text deflated with CompressionStream('deflate-raw')
// where the runtime has it, images and other already-compressed data stored. No ZIP64 (exports stay far below 4 GB).

const encoder = new TextEncoder();

let CRC_TABLE = null;
function crcTable() {
  if (CRC_TABLE) return CRC_TABLE;
  CRC_TABLE = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    CRC_TABLE[n] = c >>> 0;
  }
  return CRC_TABLE;
}

/** CRC-32 (IEEE 802.3) of a byte array, as an unsigned 32-bit number. */
export function crc32(bytes) {
  const table = crcTable();
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = table[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function toBytes(data) {
  if (data instanceof Uint8Array) return data;
  if (typeof data === 'string') return encoder.encode(data);
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  if (ArrayBuffer.isView(data)) return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  throw new TypeError('zip: data must be a Uint8Array or a string');
}

function dosDateTime(date) {
  const d = date instanceof Date && !Number.isNaN(date.getTime()) ? date : new Date();
  const year = Math.min(Math.max(d.getFullYear(), 1980), 2107);
  const time = (d.getHours() << 11) | (d.getMinutes() << 5) | Math.floor(d.getSeconds() / 2);
  const day = ((year - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
  return { time, day };
}

function checkName(name) {
  if (typeof name !== 'string' || !name || name.startsWith('/') || name.includes('\\') || name.split('/').includes('..')) {
    throw new Error(`zip: invalid entry name ${JSON.stringify(name)}`);
  }
}

// entries: [{ name, raw (uncompressed bytes), stored (bytes written), method (0|8), date }]
function assemble(entries) {
  const LIMIT = 0xffffffff;
  const seen = new Set();
  const parts = [];
  const central = [];
  let offset = 0;
  for (const e of entries) {
    checkName(e.name);
    if (seen.has(e.name)) throw new Error(`zip: duplicate entry ${e.name}`);
    seen.add(e.name);
    const nameBytes = encoder.encode(e.name);
    const crc = crc32(e.raw);
    const { time, day } = dosDateTime(e.date);
    if (e.raw.length >= LIMIT || e.stored.length >= LIMIT || offset >= LIMIT) throw new Error('zip: file too large');
    const local = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true); // version needed
    lv.setUint16(6, 0x0800, true); // UTF-8 names
    lv.setUint16(8, e.method, true);
    lv.setUint16(10, time, true);
    lv.setUint16(12, day, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, e.stored.length, true);
    lv.setUint32(22, e.raw.length, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true);
    local.set(nameBytes, 30);

    const cd = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(cd.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true); // version made by (MS-DOS, 2.0)
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, e.method, true);
    cv.setUint16(12, time, true);
    cv.setUint16(14, day, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, e.stored.length, true);
    cv.setUint32(24, e.raw.length, true);
    cv.setUint16(28, nameBytes.length, true);
    // extra len, comment len, disk start, internal attrs, external attrs: 0
    cv.setUint32(42, offset, true);
    cd.set(nameBytes, 46);
    central.push(cd);

    parts.push(local, e.stored);
    offset += local.length + e.stored.length;
  }
  const cdStart = offset;
  let cdSize = 0;
  for (const c of central) cdSize += c.length;
  if (entries.length > 0xffff || cdStart + cdSize >= LIMIT) throw new Error('zip: archive too large');
  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, cdSize, true);
  ev.setUint32(16, cdStart, true);

  const out = new Uint8Array(cdStart + cdSize + end.length);
  let p = 0;
  for (const part of [...parts, ...central, end]) {
    out.set(part, p);
    p += part.length;
  }
  return out;
}

/** files: [{ name, data: Uint8Array | string, date? }] → Uint8Array (ZIP, every entry stored). */
export function zip(files) {
  return assemble(files.map((f) => {
    const raw = toBytes(f.data);
    return { name: f.name, raw, stored: raw, method: 0, date: f.date };
  }));
}

const COMPRESSIBLE = /\.(xml|rels|txt|json|csv|html?|css|js|svg|md)$/i;

/** Whether an entry is worth deflating: text and XML yes, images and other compressed data no. */
export function shouldDeflate(name, data) {
  return typeof data === 'string' || COMPRESSIBLE.test(name);
}

async function deflateRaw(bytes) {
  const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

function canDeflate() {
  if (typeof CompressionStream !== 'function' || typeof Blob !== 'function' || typeof Response !== 'function') return false;
  try {
    new CompressionStream('deflate-raw');
    return true;
  } catch {
    return false;
  }
}

/** Like zip(), but XML and text are deflated where CompressionStream('deflate-raw') exists (else stored). */
export async function zipDeflate(files) {
  const deflate = canDeflate();
  const entries = [];
  for (const f of files) {
    const raw = toBytes(f.data);
    let stored = raw;
    let method = 0;
    if (deflate && raw.length > 64 && shouldDeflate(f.name, f.data)) {
      try {
        const packed = await deflateRaw(raw);
        if (packed.length < raw.length) {
          stored = packed;
          method = 8;
        }
      } catch {
        // fall back to STORE for this entry
      }
    }
    entries.push({ name: f.name, raw, stored, method, date: f.date });
  }
  return assemble(entries);
}
