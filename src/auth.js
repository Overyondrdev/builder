import { stagingTestUser } from './staging.js';
import { yondrUser } from './yondr-session.js';
import { retry } from './util.js';

// Identity: the Yondr Google sign-in session (yondr_session cookie on .overyondrdev.com, issued by
// auth.overyondrdev.com and verified by ./yondr-session.js). There is no Cloudflare Access fallback.
//
// Local development only: DEV_EMAIL in .dev.vars (git-ignored) signs every request in as that person, and an
// X-Dev-Email header (or a dev_as cookie) acts as someone else (to test roles and sharing). DEV_EMAIL must never be set
// on the deployed Worker; scripts/check.mjs fails if it appears in wrangler.jsonc, and it is only honoured on localhost.
const LOCAL_HOST = /^(localhost|127\.0\.0\.1)$/;

export function isLocal(request) {
  return LOCAL_HOST.test(new URL(request.url).hostname);
}

/** { email, name, test? } for the signed-in person, or null. */
export async function currentUser(request, env) {
  if (env.DEV_EMAIL && isLocal(request)) {
    const as = request.headers.get('x-dev-email') || readDevCookie(request);
    return { email: String(as || env.DEV_EMAIL).trim().toLowerCase(), name: null };
  }
  // Staging only: a fictional test person's session (src/staging.js). Always null in production, which has no STAGING
  // flag and no STAGING_TEST_JWK; the real Yondr session is then the only way in.
  return (await stagingTestUser(request, env)) || yondrUser(request, env);
}
function readDevCookie(request) {
  const m = (request.headers.get('cookie') || '').match(/(?:^|;\s*)dev_as=([^;]+)/);
  return m ? decodeURIComponent(m[1]) : null;
}

// App roles. Member = every signed-in member of staff: makes decks from published templates, shares them, keeps
// profiles. Admin = template manager: uploads, edits, publishes and archives templates, sees Insights and outcomes.
// Owner = everything, incl. roles. Owners come from the OWNER_EMAILS secret (comma-separated; never committed) and
// from D1 `roles` rows. Access to one deck (owner / shared edit / shared view) is separate: deck_shares.
export const ROLES = ['member', 'admin', 'owner'];
export const RANK = { member: 0, admin: 1, owner: 2 };

export function ownerList(env) {
  return String(env.OWNER_EMAILS || '').split(',').map((e) => e.trim().toLowerCase()).filter(Boolean);
}

export async function roleOf(env, email) {
  if (!email) return 'member';
  if (ownerList(env).includes(email)) return 'owner';
  // Every API request needs this read: a passing D1 hiccup is retried (src/util.js).
  const row = await retry(() => env.DB.prepare('SELECT role FROM roles WHERE email = ?').bind(email).first(), { label: 'role' });
  return row && RANK[row.role] != null ? row.role : 'member';
}

/** True when the person's app role is at least `role` ('member' | 'admin' | 'owner'). */
export const atLeast = (user, role) => (RANK[user && user.role] ?? -1) >= RANK[role];
