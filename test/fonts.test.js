// Fonts: the licensed brand fonts (Exposure, Milling; 205TF) from the read-only YONDR_FONTS bucket at /fonts/*, and the
// open slide fonts bundled at /fonts/open/*: both only to a signed-in person, never as a download.
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { test } from 'node:test';
import worker from '../src/index.js';
import { YONDR_FONT_FILES } from '../src/yondr-fonts.js';
import { call, fakeR2, makeEnv } from './helpers.js';

const FONT = '/fonts/205tf-milling-triplex1mm-98ffbd27.woff2';
async function envWithFonts() {
  const fonts = fakeR2();
  for (const f of YONDR_FONT_FILES) await fonts.put(f.slice(1), new Uint8Array([119, 79, 70, 50]));
  return makeEnv({ YONDR_FONTS: fonts });
}

test('a signed-in person gets a brand font, same-origin, cached; signed out gets the sign-in', async () => {
  const env = await envWithFonts();
  const { res, status } = await call(env, worker, FONT);
  assert.equal(status, 200);
  assert.equal(res.headers.get('content-type'), 'font/woff2');
  assert.equal(res.headers.get('cross-origin-resource-policy'), 'same-origin');
  assert.equal(res.headers.get('content-disposition'), null);
  assert.equal((await call(env, worker, FONT, { as: null })).status, 302);
});

test('unknown brand fonts, other methods and a missing bucket answer 404/405', async () => {
  const env = await envWithFonts();
  assert.equal((await call(env, worker, '/fonts/205tf-milling-other.woff2')).status, 404);
  assert.equal((await call(env, worker, FONT, { method: 'POST' })).status, 405);
  assert.equal((await call(await makeEnv(), worker, FONT)).status, 404);
});

test('the open fonts: every file in fonts.css is bundled and served; no 205TF file is in public/', async () => {
  const env = await makeEnv();
  const css = await call(env, worker, '/fonts/open/fonts.css');
  assert.equal(css.status, 200);
  const urls = [...css.text.matchAll(/url\(([^)]+)\)/g)].map((m) => m[1]);
  const families = new Set([...css.text.matchAll(/font-family:"([^"]+)"/g)].map((m) => m[1]));
  assert.deepEqual([...families].sort(), ['Inter', 'Inter Tight', 'Lato', 'Space Grotesk']);
  assert.ok(urls.length >= 20);
  for (const u of urls) {
    const r = await call(env, worker, u);
    assert.equal(r.status, 200, u);
    assert.equal(r.res.headers.get('content-type'), 'font/woff2', u);
  }
  assert.match(css.text, /font-display:swap/);
  const files = readdirSync(new URL('../public/fonts/open/', import.meta.url));
  assert.ok(!files.some((f) => /205tf|milling|exposure/i.test(f)));
  assert.equal((await call(env, worker, '/fonts/open/missing.woff2')).status, 404);
});
