// The Deck Builder's own API routes (registered on import; src/api.js imports this file once).
import { route, setLiveGuard } from './router.js';
import { readJson, bad } from './http.js';
import * as D from './decks.js';
import { uploadMedia, serveMedia } from './media.js';
import { listLibrary, libraryThumb, importFromLibrary } from './library.js';
import { insights, insightsCsv } from './insights.js';
import { logClientEvents } from './events.js';
import { aiSuggest, cacheKey } from './voice-ai.js';

const body = async (request) => (await readJson(request)) || {};

// ---- templates
route('GET', '/templates', async ({ env, user }) => ({ templates: await D.listTemplates(env, user) }));
route('POST', '/templates', async ({ request, env, user }) => D.createTemplate(env, user, await body(request)));
route('POST', '/templates/source', async ({ request, env, user, url }) => D.uploadTemplateSource(env, user, request, url));
route('GET', '/templates/:id', async ({ env, user, params }) => D.getTemplate(env, user, params.id));
route('PUT', '/templates/:id', async ({ request, env, user, params }) => D.updateTemplate(env, user, params.id, await body(request)));
route('POST', '/templates/:id/status', async ({ request, env, user, params }) => D.setTemplateStatus(env, user, params.id, (await body(request)).status));

// ---- decks
route('GET', '/decks', async ({ env, user }) => D.listDecks(env, user));
route('POST', '/decks', async ({ request, env, user }) => D.createDeck(env, user, await body(request)));
route('GET', '/decks/:id', async ({ env, user, params }) => D.getDeck(env, user, params.id));
route('PATCH', '/decks/:id', async ({ request, env, user, params }) => D.saveDeck(env, user, params.id, await body(request)));
route('GET', '/decks/:id/state', async ({ env, user, params, url }) => D.deckState(env, user, params.id, url.searchParams.get('since')));
route('POST', '/decks/:id/presence', async ({ request, env, user, params }) => D.setPresence(env, user, params.id, await body(request)));
route('POST', '/decks/:id/copy', async ({ request, env, user, params }) => D.copyDeck(env, user, params.id, await body(request)));
route('POST', '/decks/:id/trash', async ({ env, user, params }) => D.trashDeck(env, user, params.id, false));
route('POST', '/decks/:id/restore', async ({ env, user, params }) => D.trashDeck(env, user, params.id, true));
route('PUT', '/decks/:id/shares', async ({ request, env, user, params }) => D.shareDeck(env, user, params.id, await body(request)));
route('PUT', '/decks/:id/outcome', async ({ request, env, user, params }) => D.setOutcome(env, user, params.id, await body(request)));
route('POST', '/decks/:id/export', async ({ request, env, user, params }) => D.gate(env, user, params.id, 'export', await body(request)));
route('POST', '/decks/:id/present', async ({ request, env, user, params }) => D.gate(env, user, params.id, 'present', await body(request)));
route('POST', '/decks/:id/events', async ({ request, env, user, params }) => {
  const d = await env.DB.prepare('SELECT * FROM decks WHERE id = ?').bind(params.id).first();
  if (!(await D.deckRole(env, user, d))) return { ok: true };
  await logClientEvents(env, user, d, (await body(request)).events);
  return { ok: true };
});

// ---- profiles (per person)
route('GET', '/profiles', async ({ env, user }) => ({ profiles: await D.listProfiles(env, user) }));
route('POST', '/profiles', async ({ request, env, user }) => D.saveProfile(env, user, null, await body(request)));
route('PUT', '/profiles/:id', async ({ request, env, user, params }) => D.saveProfile(env, user, params.id, await body(request)));
route('POST', '/profiles/:id/trash', async ({ env, user, params }) => D.trashProfile(env, user, params.id));

// ---- pictures
route('POST', '/media', async ({ request, env, user, url }) => uploadMedia(env, user, request, url));
route('GET', '/media/:id', async ({ env, params }) => serveMedia(env, params.id));
route('GET', '/library', async ({ request, env, url }) => listLibrary(request, env, url));
route('GET', '/library/thumb/:id', async ({ request, env, params }) => libraryThumb(request, env, params.id));
route('POST', '/library/import', async ({ request, env, user }) => importFromLibrary(request, env, user, await body(request)));

// ---- insights (template managers and owners)
route('GET', '/insights', async ({ env, user, url }) => insights(env, user, url));
route('GET', '/insights.csv', async ({ env, user, url }) => insightsCsv(env, user, url));

// ---- brand voice: on-brand rewrites (Workers AI), cached and capped per day
route('POST', '/voice/suggest', async ({ request, env }) => {
  const b = await body(request);
  const text = String(b.text || '').slice(0, 1500);
  if (!text.trim()) throw bad('Nothing to rewrite.');
  const key = await cacheKey(text);
  const hit = await env.DB.prepare('SELECT result_json FROM voice_cache WHERE hash = ?').bind(key).first();
  if (hit) { try { return JSON.parse(hit.result_json); } catch { /* recompute */ } }
  const day = new Date().toISOString().slice(0, 10);
  const used = await env.DB.prepare('SELECT count FROM ai_usage WHERE day = ?').bind(day).first();
  if ((used?.count || 0) >= Number(env.AI_DAILY_CAP || 400)) return { rewrites: [], error: 'Today’s rewrite allowance is used up. The suggestions still work, and rewrites come back tomorrow.' };
  if (!env.AI) return { rewrites: [], error: 'Rewrites aren’t available here.' };
  await env.DB.prepare('INSERT INTO ai_usage (day, count) VALUES (?, 1) ON CONFLICT(day) DO UPDATE SET count = count + 1').bind(day).run();
  const out = await aiSuggest(env, { text, issues: Array.isArray(b.issues) ? b.issues.slice(0, 10) : [] });
  if (out.rewrites && out.rewrites.length) await env.DB.prepare('INSERT INTO voice_cache (hash, result_json, at) VALUES (?, ?, ?) ON CONFLICT(hash) DO UPDATE SET result_json = excluded.result_json, at = excluded.at').bind(key, JSON.stringify({ rewrites: out.rewrites }), new Date().toISOString()).run();
  return { rewrites: out.rewrites || [], ...(out.error ? { error: 'No rewrite this time. Try the suggestions, or reword it yourself.' } : {}) };
});

// ---- live presenting rooms: "deck-<deckId>-<code>"; only people who can open the deck may join.
setLiveGuard(async (env, user, room) => {
  const m = /^deck-([a-z0-9]+)-[A-Za-z0-9]{4,12}$/.exec(room);
  if (!m) return false;
  const d = await env.DB.prepare('SELECT * FROM decks WHERE id = ?').bind(m[1]).first();
  return !!(await D.deckRole(env, user, d));
});
