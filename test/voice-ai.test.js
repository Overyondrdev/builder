import { test } from 'node:test';
import assert from 'node:assert/strict';
import { aiSuggest, cacheKey, parseRewrites, VOICE_PROMPT, VOICE_PROMPT_VERSION } from '../src/voice-ai.js';
import { checkText } from '../public/js/shared/voice.js';

const fakeEnv = (response, calls = []) => ({
  AI: { run: async (model, input) => { calls.push({ model, input }); return typeof response === 'function' ? response() : response; } },
});

test('aiSuggest parses fenced JSON and sends the guide prompt', async () => {
  const calls = [];
  const env = fakeEnv({ response: '```json\n{"rewrites": ["Our phone free program gives students their focus back.", "Students keep their phones, and the classroom gets its focus back."]}\n```' }, calls);
  const text = 'Our phone-free program confiscates phones.';
  const res = await aiSuggest(env, { text, issues: checkText(text) });
  assert.deepEqual(res.rewrites, ['Our phone free program gives students their focus back.', 'Students keep their phones, and the classroom gets its focus back.']);
  assert.equal(calls.length, 1);
  assert.match(calls[0].model, /^@cf\//);
  assert.equal(calls[0].input.messages[0].role, 'system');
  assert.equal(calls[0].input.messages[0].content, VOICE_PROMPT);
  assert.ok(calls[0].input.messages[1].content.includes(text));
  assert.ok(calls[0].input.max_tokens > 0);
});

test('aiSuggest drops rewrites that invent numbers, repeat the text or stay off-brand', async () => {
  const env = fakeEnv({ response: 'Sure! {"rewrites": ["Trusted by 5 million students.", "Trusted by schools.", "Our phone-free program", "Trusted by schools.", "Trusted by schools everywhere.", "Schools trust Yondr.", "One more"]}' });
  const res = await aiSuggest(env, { text: 'Trusted by schools.' });
  assert.deepEqual(res.rewrites, ['Trusted by schools everywhere.', 'Schools trust Yondr.', 'One more']);
});

test('aiSuggest falls back to [] on bad output, errors or no AI binding', async () => {
  assert.deepEqual((await aiSuggest(fakeEnv({ response: 'not json at all' }), { text: 'Hello' })).rewrites, []);
  assert.deepEqual((await aiSuggest(fakeEnv(() => { throw new Error('down'); }), { text: 'Hello' })).rewrites, []);
  assert.deepEqual(await aiSuggest({}, { text: 'Hello' }), { rewrites: [], error: 'ai_unavailable' });
  assert.deepEqual(await aiSuggest(fakeEnv({ response: '{}' }), { text: '' }), { rewrites: [] });
});

test('parseRewrites accepts objects, bare arrays and prose around JSON', () => {
  assert.deepEqual(parseRewrites({ response: { rewrites: ['a'] } }), ['a']);
  assert.deepEqual(parseRewrites({ rewrites: ['b'] }), ['b']);
  assert.deepEqual(parseRewrites('Here you go: ["c", "d"]'), ['c', 'd']);
  assert.deepEqual(parseRewrites(null), []);
});

test('cacheKey is SHA-256 hex of version + text', async () => {
  const k = await cacheKey('Freedom to be fully present.');
  assert.match(k, /^[0-9a-f]{64}$/);
  assert.equal(k, await cacheKey('Freedom to be fully present.'));
  assert.notEqual(k, await cacheKey('Freedom to be fully there.'));
  const { createHash } = await import('node:crypto');
  assert.equal(k, createHash('sha256').update(`${VOICE_PROMPT_VERSION}\nFreedom to be fully present.`).digest('hex'));
});

test('prompt stays compact (under ~1,500 tokens)', () => {
  assert.ok(VOICE_PROMPT.length / 4 < 1500, `${VOICE_PROMPT.length} chars`);
});
