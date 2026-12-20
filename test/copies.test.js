// The shared files are unchanged copies of overyondr-website-v1 (CI also compares them with GitHub's main):
// the session verifier, the brand type and the UI kit. Uses a local checkout next to this one (../overyondr-website-v1,
// or V1_DIR), at origin/main; skipped when there is none.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

const V1 = process.env.V1_DIR || new URL('../../overyondr-website-v1', import.meta.url).pathname;
const COPIES = [
  ['src/yondr-session.js', 'auth/src/session.js'],
  ['src/yondr-fonts.js', 'scripts/shared/fonts.js'],
  ...['yondr-type.css', 'yondr-ui.css', 'yondr-shell.js', 'yondr-avatar.js', 'yondr-icons.js', 'yondr-icons.css', 'yondr-tour.js', 'yondr-tour.css']
    .map((f) => [`public/${f}`, `scripts/shared/${f}`]),
];

function upstream(path) {
  for (const ref of ['origin/main', 'main']) {
    try { return execFileSync('git', ['-C', V1, 'show', `${ref}:${path}`], { stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 16 * 1024 * 1024 }); } catch { /* next ref */ }
  }
  return null;
}

test('every shared copy says where its source of truth is', () => {
  for (const [mine, theirs] of COPIES) {
    assert.match(readFileSync(new URL(`../${mine}`, import.meta.url), 'utf8'), new RegExp(`Source of truth: overyondr-website-v1/${theirs.replace(/\./g, '\\.')}`), mine);
  }
});

test('the shared copies are byte for byte the V1 originals', { skip: !existsSync(V1) && 'no overyondr-website-v1 checkout next to this one (CI compares with GitHub)' }, () => {
  for (const [mine, theirs] of COPIES) {
    const src = upstream(theirs);
    if (!src) continue;
    assert.ok(Buffer.compare(readFileSync(new URL(`../${mine}`, import.meta.url)), src) === 0, `${mine} differs from overyondr-website-v1/${theirs}: copy it unchanged`);
  }
});
