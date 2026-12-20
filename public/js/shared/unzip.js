// Read a ZIP (an Office file) without dependencies: browsers, Workers and Node 22 (DecompressionStream 'deflate-raw').
export async function unzip(bytes) {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  // End of central directory: search backwards for 0x06054b50.
  let eocd = -1;
  for (let i = u8.length - 22; i >= Math.max(0, u8.length - 65557); i--) { if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; } }
  if (eocd < 0) throw new Error('This file is not a PowerPoint (.pptx) file.');
  const count = dv.getUint16(eocd + 10, true);
  let p = dv.getUint32(eocd + 16, true);
  const entries = new Map();
  const dec = new TextDecoder();
  for (let n = 0; n < count; n++) {
    if (dv.getUint32(p, true) !== 0x02014b50) throw new Error('The file is damaged (zip directory).');
    const method = dv.getUint16(p + 10, true);
    const csize = dv.getUint32(p + 20, true);
    const usize = dv.getUint32(p + 24, true);
    const nlen = dv.getUint16(p + 28, true);
    const elen = dv.getUint16(p + 30, true);
    const clen = dv.getUint16(p + 32, true);
    const off = dv.getUint32(p + 42, true);
    const name = dec.decode(u8.subarray(p + 46, p + 46 + nlen));
    entries.set(name, { method, csize, usize, off });
    p += 46 + nlen + elen + clen;
  }
  const cache = new Map();
  async function read(name) {
    const e = entries.get(name);
    if (!e) return null;
    if (cache.has(name)) return cache.get(name);
    const lnlen = dv.getUint16(e.off + 26, true);
    const lelen = dv.getUint16(e.off + 28, true);
    const start = e.off + 30 + lnlen + lelen;
    const raw = u8.subarray(start, start + e.csize);
    let out;
    if (e.method === 0) out = raw.slice();
    else if (e.method === 8) out = await inflate(raw);
    else throw new Error(`Unsupported compression in ${name}`);
    cache.set(name, out);
    return out;
  }
  return {
    names: () => [...entries.keys()],
    has: (name) => entries.has(name),
    bytes: read,
    text: async (name) => { const b = await read(name); return b ? dec.decode(b) : null; },
  };
}

async function inflate(raw) {
  const ds = new DecompressionStream('deflate-raw');
  const stream = new Blob([raw]).stream().pipeThrough(ds);
  return new Uint8Array(await new Response(stream).arrayBuffer());
}
