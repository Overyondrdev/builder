// The app shell's page rules, shared by src/index.js and the tests: the CSP, the feedback widget tag and the app's
// client-side routes. (Not in index.js: workerd treats every named export of the main module as an entrypoint.)
import { isStaging } from './staging.js';

// auth.overyondrdev.com: the shared people picker (script) and the directory and photos it reads (with credentials).
const PEOPLE = 'https://auth.overyondrdev.com';
// Google profile photos for the UI kit's avatars (public/yondr-avatar.js; handbook 13 "UI kit"), loaded with no referrer.
const PHOTOS = 'https://lh3.googleusercontent.com';
// feedback.overyondrdev.com: the Yondr feedback widget (script, its API, screenshots and fonts). The widget styles its
// Shadow DOM with <style> elements, hence 'unsafe-inline' for styles only; this app's own markup has no inline styles or
// scripts (scripts/check.mjs), and scripts stay limited to this site, the picker and the widget.
export const FEEDBACK = 'https://feedback.overyondrdev.com';
// The staging twin loads the feedback tool's staging twin instead, so nothing from staging reaches the live tool.
export const STAGING_FEEDBACK = 'https://staging-feedback.overyondrdev.com';

/** The Content-Security-Policy for the app's pages. `host` adds wss://host for the live rooms (ws:// when local over http). */
export function csp(staging = false, host = '', secure = true) {
  const fb = staging ? STAGING_FEEDBACK : FEEDBACK;
  const wss = host ? ` ${secure ? 'wss' : 'ws'}://${host}` : '';
  return `default-src 'none'; script-src 'self' https://static.cloudflareinsights.com ${PEOPLE} ${fb}; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: ${fb} ${PHOTOS}; ` +
    `font-src 'self' ${fb}; connect-src 'self' https://cloudflareinsights.com ${PEOPLE} ${fb}${wss}; media-src 'self' blob:; worker-src 'self' blob:; ` +
    `manifest-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'`;
}

/** The feedback widget's tag for this host: only on *.overyondrdev.com (never localhost); staging uses the twin. */
export function widgetTag(env, hostname) {
  if (!/\.overyondrdev\.com$/.test(hostname)) return '';
  return `<script src="${isStaging(env) ? STAGING_FEEDBACK : FEEDBACK}/widget.js" data-project="builder" defer></script>`;
}

// Client-side routes served the app shell (public/index.html). Add a prefix here when the app gets a new top-level page.
export const APP_ROUTE = /^\/(?:(?:new|decks|templates|present|profiles|insights|settings|help)(?:\/[\w%.~-]*)*)?$/;
