// Second step of making a template from a PDF (README "Templates from a PDF"): run the deck-level passes on
// <dir>/raw.json (slide names, rep-only slides, the areas to customise, fonts, palette) → <dir>/deck.json.
//   node scripts/pdf-template/finish.mjs out/
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { finishDeck } from '../../public/js/shared/pptx-import.js';

const dir = process.argv[2];
if (!dir) { console.error('Usage: node scripts/pdf-template/finish.mjs <dir>'); process.exit(1); }
const deck = JSON.parse(readFileSync(join(dir, 'raw.json'), 'utf8'));
for (const s of deck.slides) { delete s.internal; s.name = ''; }
const palette = deck.palette;
finishDeck(deck);
if (palette && palette.length) deck.palette = [...new Set([...palette, ...deck.palette])].slice(0, 12);
writeFileSync(join(dir, 'deck.json'), JSON.stringify(deck));
console.log(`${deck.slides.length} slides · ${deck.slides.filter((s) => s.internal).length} rep-only · ${deck.fields.length} areas to customise · fonts: ${deck.fonts.join(', ')}`);
for (const f of deck.fields) console.log(`  ${f.type.padEnd(5)} ${f.label}`);
