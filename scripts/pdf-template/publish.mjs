// Third step of making a template from a PDF (README "Templates from a PDF"): put a converted deck into the template
// that is waiting for it (conversion 'pending'), as a draft for the template manager to review and publish.
// It only ADDS: pictures under media/<id>, the deck body as templates/<id>/v1.json, media rows, one audit row, and
// it fills in the pending template row (version 1, counts, conversion 'done'). Production writes need the owner's
// go-ahead (README "Data"); --env staging for the staging twin.
//   node scripts/pdf-template/publish.mjs <templateId> <dir> [--env staging | --local] [--dry-run]
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';

const [tid, dir, ...rest] = process.argv.slice(2);
const staging = rest.includes('--env') && rest[rest.indexOf('--env') + 1] === 'staging';
const dry = rest.includes('--dry-run');
const local = rest.includes('--local'); // your own `npm run dev` copy (.wrangler/state)
if (!tid || !dir || !/^t[a-z0-9]{6,}$/.test(tid)) { console.error('Usage: node scripts/pdf-template/publish.mjs <templateId> <dir> [--env staging] [--dry-run]'); process.exit(1); }
const bucket = staging ? 'yondr-builder-staging' : 'yondr-builder';
const db = staging ? 'yondr-builder-staging' : 'yondr-builder';
const envArgs = staging ? ['--env', 'staging'] : [];
const where = local ? '--local' : '--remote';
const wrangler = (args) => { if (dry) { console.log('[dry-run] wrangler', args.join(' ')); return ''; } return execFileSync('npx', ['wrangler', ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] }); };
const sql = (s) => wrangler(['d1', 'execute', db, where, ...envArgs, '--command', s]);
const q = (v) => (v == null ? 'NULL' : `'${String(v).replace(/'/g, "''")}'`);

const deck = JSON.parse(readFileSync(join(dir, 'deck.json'), 'utf8'));
const out = JSON.parse(wrangler(['d1', 'execute', db, where, ...envArgs, '--json', '--command', `SELECT id, conversion, name FROM templates WHERE id = ${q(tid)}`]) || '[{"results":[{"conversion":"pending"}]}]');
const row = out[0]?.results?.[0];
if (!row) throw new Error(`No template ${tid}`);
if (row.conversion !== 'pending') throw new Error(`Template ${tid} is not waiting for a conversion (conversion = ${row.conversion})`);

const now = new Date().toISOString();
const map = {};
for (const [mid, m] of Object.entries(deck.media)) {
  const id = `m${randomBytes(10).toString('hex').slice(0, 14)}`;
  map[mid] = id;
  wrangler(['r2', 'object', 'put', `${bucket}/media/${id}`, '--file', join(dir, m.file), '--content-type', m.mime, where, ...envArgs]);
  sql(`INSERT INTO media (id, mime, w, h, bytes, source, owner_type, owner_id, created_by, created_at) VALUES (${q(id)}, ${q(m.mime)}, ${m.w | 0}, ${m.h | 0}, NULL, 'pdf-conversion', 'template', ${q(tid)}, 'pdf-conversion', ${q(now)})`);
}
deck.media = Object.fromEntries(Object.entries(deck.media).map(([k, v]) => [map[k], { w: v.w, h: v.h, mime: v.mime }]));
for (const s of deck.slides) if (s.bg?.image) s.bg.image.media = map[s.bg.image.media];
const body = join(dir, 'deck.published.json');
writeFileSync(body, JSON.stringify(deck));
wrangler(['r2', 'object', 'put', `${bucket}/templates/${tid}/v1.json`, '--file', body, '--content-type', 'application/json', where, ...envArgs]);
sql(`UPDATE templates SET version = 1, slide_count = ${deck.slides.length}, field_count = ${deck.fields.length}, conversion = 'done', updated_at = ${q(now)}, updated_by = 'pdf-conversion' WHERE id = ${q(tid)} AND conversion = 'pending'`);
sql(`INSERT INTO audit (at, email, action, target, detail) VALUES (${q(now)}, 'pdf-conversion', 'template.converted', ${q(tid)}, ${q(JSON.stringify({ slides: deck.slides.length, fields: deck.fields.length }))})`);
console.log(`Template ${tid} (${row.name}): ${deck.slides.length} slides, ${deck.fields.length} areas, ${Object.keys(map).length} pictures. Draft, ready to review.`);
