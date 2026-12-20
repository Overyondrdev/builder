// Shared by the end-to-end tests. Test people come from src/test-people.js (fictional; staging only).
import { expect, request as pwRequest } from '@playwright/test';
import { TEST_PEOPLE } from '../src/test-people.js';

export const BASE = (process.env.STAGING_URL || 'https://staging-builder.overyondrdev.com').replace(/\/+$/, '');
// Never run against the live builder: these tests empty the database they run against.
if (!/^https:\/\/staging-[\w-]+\.overyondrdev\.com$/.test(BASE)) throw new Error(`e2e: ${BASE} is not a staging host`);
export const KEY = process.env.STAGING_TEST_SESSION_KEY || '';
if (!KEY) throw new Error('e2e: set STAGING_TEST_SESSION_KEY (a staging CI key; README "Staging")');

export const P = Object.fromEntries(Object.entries(TEST_PEOPLE).map(([k, p]) => [k, p.email]));
export const proxy = process.env.HTTPS_PROXY ? { proxy: { server: process.env.HTTPS_PROXY } } : {};
// The builder's API needs this header (and its own Origin) on every change.
export const CSRF = { 'x-yondr-builder': '1', origin: BASE };

/** An API client outside any browser (setup, signed-out checks). */
export const api = () => pwRequest.newContext({ baseURL: BASE, ...proxy });

/** Sign a browser context in as a test person (sets the staging-only test session cookie). */
export async function signInAs(context, email) {
  await context.clearCookies();
  const res = await context.request.post('/__staging/test-login', { headers: { 'x-staging-key': KEY }, data: { as: email } });
  expect(res.status(), `test sign-in as ${email}`).toBe(200);
}

/** A new page signed in as this person; the first-visit tour stays away. */
export async function pageAs(browser, email, { viewport = { width: 1280, height: 900 }, ...opts } = {}) {
  const context = await browser.newContext({ baseURL: BASE, viewport, ...proxy, ...opts });
  await context.addInitScript(() => { try { localStorage.setItem('yondr-tour.off', '1'); } catch { /* ignore */ } });
  await signInAs(context, email);
  return context.newPage();
}
