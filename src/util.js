// Small shared helpers (Worker side). No imports: every module may use them.
export const nowIso = () => new Date().toISOString();
export const today = () => new Date().toISOString().slice(0, 10);

const ALPHABET = 'abcdefghijkmnpqrstuvwxyz23456789';
/** Short random id (no ambiguous characters), e.g. "a7k2m9xq3p2c". */
export function newId(len = 12) {
  const b = crypto.getRandomValues(new Uint8Array(len));
  return Array.from(b, (x) => ALPHABET[x % ALPHABET.length]).join('');
}

export async function sha256Hex(data) {
  const buf = typeof data === 'string' ? new TextEncoder().encode(data) : data;
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', buf)), (b) => b.toString(16).padStart(2, '0')).join('');
}

export function parseJson(s, fallback) {
  try { const v = JSON.parse(s); return v == null ? fallback : v; } catch { return fallback; }
}

/** Trimmed string, limited length; '' when not a string. */
export function str(v, max = 2000) {
  return typeof v === 'string' ? v.trim().slice(0, max) : '';
}

export const EMAIL_RE = /^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/;

/** True for an address on one of ALLOWED_EMAIL_DOMAINS (a Yondr colleague). */
export function isColleague(env, email) {
  const domains = String((env && env.ALLOWED_EMAIL_DOMAINS) || 'overyondr.com').split(',').map((d) => d.trim().toLowerCase()).filter(Boolean);
  return EMAIL_RE.test(String(email || '')) && domains.includes(String(email).split('@')[1]);
}

/** The audit entry follows the change it records: a failure is logged and never fails the change (see quietly). */
export async function audit(db, email, action, target, detail = {}) {
  await quietly('audit', () => db.prepare('INSERT INTO audit (at, email, action, target, detail) VALUES (?, ?, ?, ?, ?)')
    .bind(nowIso(), email, action, target == null ? null : String(target), JSON.stringify(detail)).run());
}

// Staying up through brief hiccups (the platform's lesson of 4 Dec 2026: a passing D1 "internal error" failed sign-ins).
//   retry():   essential READS are tried again briefly (3 tries, 100/400 ms). Never wrap a write that would repeat
//              its effect. HttpErrors (404, 403…) are answers, not hiccups: they are passed on at once.
//   quietly(): what follows a saved change (audit, analytics events) never fails the request: the error is logged and
//              the change stands. Otherwise people see an error, try again and act twice.
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export async function retry(fn, { tries = 3, base = 100, wait = sleep, label = 'read' } = {}) {
  for (let i = 1; ; i++) {
    try { return await fn(); } catch (e) {
      if ((e && e.name === 'HttpError') || (e && Number.isInteger(e.status) && e.status < 500) || i >= tries) throw e;
      console.warn(`${label} failed (try ${i} of ${tries}); retrying`, String((e && e.message) || e));
      await wait(base * i * i);
    }
  }
}
export async function quietly(label, fn, fallback = undefined) {
  try { return await fn(); } catch (e) {
    console.error(`${label} failed; carrying on`, String((e && e.message) || e));
    return fallback;
  }
}

/** Constant-time string comparison (for tokens). */
export function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length || !a.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

/** The string without trailing slashes (no regex: CodeQL flags /\/+$/ on long inputs). */
export function trimSlashes(s) {
  let out = String(s || '');
  while (out.endsWith('/')) out = out.slice(0, -1);
  return out;
}
