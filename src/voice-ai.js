// AI rewrites for the brand voice checker (Workers AI). The API calls aiSuggest() when a person asks for on-brand
// alternatives to a piece of slide copy; results can be cached by cacheKey(text). The prompt is written from the
// Yondr Brand Messaging Guide (October 2026); bump VOICE_PROMPT_VERSION whenever it changes so cached answers expire.

import { checkText } from '../public/js/shared/voice.js';

export const VOICE_PROMPT_VERSION = '1';
export const VOICE_MODEL = '@cf/meta/llama-3.1-8b-instruct';
const MAX_TEXT = 1200;

export const VOICE_PROMPT = `You edit sales slide copy for Yondr so it follows the Yondr Brand Messaging Guide.

Who Yondr is: the experience-enabling partner that helps organizations create phone free spaces where people, not devices, set the terms of participation. The Yondr Program pairs durable, tamper-resistant equipment with implementation planning and ongoing partner support. Lead with the program and the experience, never the product: Yondr is not a pouch company or pouch vendor.

How we talk (15-second version): "Yondr creates phone free spaces that actually work. When the phone's away, people are actually free to be there, and everyone in the room feels it. We've done it for thousands of schools and the biggest names in entertainment, and we don't just ship a pouch, we run it with you."

Language bank (use these ideas and phrases):
- "Freedom to be fully present." "Free to be off the record." "Off the clock."
- "Anyone can sell you a pouch." "The pouch was never the hard part." "We help you write policies your teachers will actually enforce."
- "You had to be there." "It's just a better show." "We help create spaces where kids are free to just be kids."
- "It sticks with you." "People remember what happened."
- "Nothing is confiscated. Everyone keeps their phone."
- "We're not taking something away. We're giving something back."
- "The phone isn't the enemy. It just doesn't belong in every room."
- "The Yondr Program, not a pouch vendor." "Full-service solution partner."
- "Yondr helps organizations create phone free spaces that actually work."
- "We give people back the freedom to be fully there."

Rules:
- Plain-spoken, warm and human; no jargon or buzzwords; at most one exclamation mark; no words typed in capitals.
- Write "phone free" as two words with no hyphen, and "the Yondr Program" with a capital P.
- Never describe phones as confiscated, taken away or banned, and never call the phone the enemy.
- Never use internal language: pillar names ("experiential pillar", "our pillars"), competitor or price-positioning talk ("premium", "price objection").
- Never invent facts, names, numbers or statistics. Keep every number exactly as it is in the original; add none.
- Keep the meaning, and keep each rewrite about the same length as the original.

Reply with JSON only, no other text: {"rewrites": ["...", "...", "..."]} with up to 3 rewrites.`;

/** SHA-256 hex of the prompt version and the text, for caching rewrites. */
export async function cacheKey(text) {
  const data = new TextEncoder().encode(`${VOICE_PROMPT_VERSION}\n${text ?? ''}`);
  const hash = await crypto.subtle.digest('SHA-256', data);
  return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Pull { rewrites: [string] } out of a model answer: code fences, extra prose or a bare array are tolerated. */
export function parseRewrites(answer) {
  let raw = answer;
  if (raw && typeof raw === 'object') {
    if (Array.isArray(raw.rewrites)) return raw.rewrites;
    raw = raw.response ?? raw.result?.response ?? '';
  }
  if (raw && typeof raw === 'object' && Array.isArray(raw.rewrites)) return raw.rewrites;
  if (typeof raw !== 'string') return [];
  const s = raw.replace(/```(?:json)?/gi, '').trim();
  const tries = [s];
  const obj = s.match(/\{[\s\S]*\}/);
  if (obj) tries.push(obj[0]);
  const arr = s.match(/\[[\s\S]*\]/);
  if (arr) tries.push(arr[0]);
  for (const t of tries) {
    try {
      const v = JSON.parse(t);
      if (Array.isArray(v)) return v;
      if (v && Array.isArray(v.rewrites)) return v.rewrites;
    } catch {
      /* try the next shape */
    }
  }
  return [];
}

const numbersIn = (s) => (s.match(/\d+(?:[.,]\d+)*/g) || []).map((n) => n.replace(/,/g, ''));

/**
 * Ask Workers AI for up to 3 on-brand rewrites of `text` that fix `issues` (from checkText).
 * Rewrites that add a number, repeat the original or still break an error/warning rule are dropped.
 * @returns {Promise<{ rewrites: string[], error?: string }>}
 */
export async function aiSuggest(env, { text, issues = [] } = {}) {
  if (typeof text !== 'string' || !text.trim()) return { rewrites: [] };
  if (!env?.AI?.run) return { rewrites: [], error: 'ai_unavailable' };
  const original = text.slice(0, MAX_TEXT);
  const listed = (issues || []).slice(0, 8).map((i) => ({
    problem: String(i.message || '').slice(0, 200),
    words: String(i.match || '').slice(0, 80),
    try: (i.suggestions || []).slice(0, 2),
  }));
  const user = JSON.stringify({ text: original, issues: listed });
  let answer;
  try {
    answer = await env.AI.run(VOICE_MODEL, {
      messages: [
        { role: 'system', content: VOICE_PROMPT },
        { role: 'user', content: `Rewrite this slide copy. Fix the listed issues.\n${user}` },
      ],
      max_tokens: Math.min(1024, 200 + Math.ceil(original.length * 1.2)),
      temperature: 0.4,
    });
  } catch (e) {
    return { rewrites: [], error: 'ai_failed' };
  }
  const allowed = new Set(numbersIn(original));
  const seen = new Set();
  const rewrites = [];
  for (const r of parseRewrites(answer)) {
    if (typeof r !== 'string') continue;
    const t = r.trim().replace(/^["“]|["”]$/g, '').trim();
    if (!t || t === original.trim() || seen.has(t)) continue;
    if (t.length > Math.max(60, original.length * 2)) continue;
    if (numbersIn(t).some((n) => !allowed.has(n))) continue; // invents no numbers
    if (checkText(t).some((i) => i.severity !== 'tip')) continue;
    seen.add(t);
    rewrites.push(t);
    if (rewrites.length === 3) break;
  }
  return { rewrites };
}
