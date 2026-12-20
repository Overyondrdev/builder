// Smoke test of the staging twin: signed out goes to the Yondr sign-in; a signed-in seller sees the app shell, the
// sidebar and the staging ribbon; /api/me answers their role; the live site never accepts a test session.
import { expect, request, test } from '@playwright/test';
import { api, P, pageAs, proxy } from './helpers.mjs';

test('signed out: pages redirect to the Yondr sign-in, the API answers 401', async () => {
  const ctx = await api();
  const page = await ctx.get('/', { maxRedirects: 0 });
  expect(page.status()).toBe(302);
  expect(page.headers().location).toMatch(/^https:\/\/auth\.overyondrdev\.com\/login\?return=/);
  expect((await ctx.get('/api/me')).status()).toBe(401);
  await ctx.dispose();
});

test('a seller signs in and sees the app shell, with the staging ribbon', async ({ browser }) => {
  const page = await pageAs(browser, P.seller);
  await page.goto('/');
  await expect(page).toHaveTitle(/\[STAGING\] Yondr Deck Builder/);
  await expect(page.locator('#y-sidebar')).toBeVisible();
  await expect(page.locator('.stg-ribbon')).toBeVisible();
  await expect(page.locator('#main h1')).toBeVisible();
  const me = await page.context().request.get('/api/me');
  expect(await me.json()).toMatchObject({ email: P.seller, role: 'member', staging: true });
  await page.context().close();
});

test('the template admin is an admin; the live builder refuses a staging session', async ({ browser }) => {
  const page = await pageAs(browser, P.admin);
  const me = await (await page.context().request.get('/api/me')).json();
  expect(me.role).toBe('admin');
  const cookies = await page.context().cookies();
  const session = cookies.find((c) => c.name === 'yondr_test_session');
  expect(session).toBeTruthy();
  const live = await request.newContext({ baseURL: 'https://builder.overyondrdev.com', ...proxy, extraHTTPHeaders: { cookie: `yondr_session=${session.value}` } });
  expect((await live.get('/api/me')).status()).toBe(401);
  await live.dispose();
  await page.context().close();
});
