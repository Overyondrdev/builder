// Export: draw every slide that will be shown onto a canvas at 1920 × 1080 with the same renderer the editor uses, then
// build a locked file (each slide one picture, speaker notes included) and download it.
import { loadFonts, mediaUrl } from './core.js';
import { drawSlide, resetMeasure } from './shared/render.js';
import { buildExport } from './export/index.js';

export async function slideImages(deck, values, { width = 1920, onProgress } = {}) {
  await loadFonts(deck);
  resetMeasure();
  const shown = deck.slides.filter((s) => !s.internal && !s.skip);
  const need = new Set();
  for (const s of shown) {
    if (s.bg?.image?.media) need.add(s.bg.image.media);
    for (const el of s.elements) { if (el.type === 'image') { const v = el.field && values[el.field]; if (v && v.media) need.add(v.media); else if (el.media) need.add(el.media); } }
  }
  const images = {};
  await Promise.all([...need].map(async (id) => {
    const res = await fetch(mediaUrl(id), { credentials: 'same-origin' });
    if (!res.ok) return;
    const blob = await res.blob();
    try { images[id] = await createImageBitmap(blob); } catch {
      images[id] = await new Promise((resolve) => { const img = new Image(); img.onload = () => resolve(img); img.onerror = () => resolve(null); img.src = URL.createObjectURL(blob); });
    }
  }));
  const scale = width / deck.size.w;
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(deck.size.w * scale);
  canvas.height = Math.round(deck.size.h * scale);
  const ctx = canvas.getContext('2d');
  const out = [];
  for (let i = 0; i < shown.length; i++) {
    onProgress && onProgress(`Drawing slide ${i + 1} of ${shown.length}…`);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    drawSlide(ctx, shown[i], deck, { scale, images, values, slideNumber: i + 1 });
    const blob = await new Promise((r) => canvas.toBlob(r, 'image/jpeg', 0.92));
    out.push({ image: new Uint8Array(await blob.arrayBuffer()), mime: 'image/jpeg', notes: shown[i].notes || '', source: shown[i].source || shown[i].id });
    await new Promise((r) => setTimeout(r, 0));
  }
  return out;
}

export async function exportDeck(deck, values, title, format, onProgress) {
  const slides = await slideImages(deck, values, { onProgress });
  onProgress && onProgress('Building the file…');
  const { bytes, mime, filename } = await buildExport(format, { title, author: 'Yondr', slides, size: deck.size });
  const url = URL.createObjectURL(new Blob([bytes], { type: mime }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}
