// Owner, 20 Dec 2026: "my profile access should be through my profile picture in the bottom of the nav". The picture
// at the foot of the sidebar opens Profiles, which starts with you (photo, name, email, role). The Deck Builder sends
// no email, so there are no Email settings here.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const app = readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
const profiles = readFileSync(new URL('../public/js/profiles.js', import.meta.url), 'utf8');

test('the profile picture links to /profiles', () => {
  assert.match(app, /me: \{ email: me\.email, name: me\.name \|\| '', role: [^}]+\}\[me\.role\] \|\| 'Member', href: '\/profiles' \}/);
});

test('Profiles starts with you, and says the Deck Builder sends no email', () => {
  assert.match(profiles, /render\(page, html`\$\{meHead\(\)\}<header class="page-head">/);
  assert.match(profiles, /avatar\(me\.email, 'lg'\)/);
  assert.match(profiles, /The Deck Builder doesn’t send email\./);
});
