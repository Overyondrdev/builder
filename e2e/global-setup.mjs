// Before every run: empty staging and give the test people their roles, so runs are repeatable.
import { request } from '@playwright/test';
import { BASE, KEY, proxy } from './helpers.mjs';

export default async function globalSetup() {
  const ctx = await request.newContext({ baseURL: BASE, ...proxy });
  const res = await ctx.post('/__staging/reset', { headers: { 'x-staging-key': KEY } });
  if (res.status() !== 200) throw new Error(`staging reset failed: ${res.status()} ${await res.text()}`);
  console.log('staging reset:', JSON.stringify(await res.json()));
  await ctx.dispose();
}
