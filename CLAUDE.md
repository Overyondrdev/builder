# builder — instructions for Claude

**Start with the [overyondrdev.com Handbook](https://github.com/Overyondrdev/overyondr-website-v1/blob/main/docs/handbook/README.md)**:
the single source of truth for the platform. Read
[docs/PLATFORM.md](https://github.com/Overyondrdev/overyondr-website-v1/blob/main/docs/PLATFORM.md) before changing
sign-in, deploys, DNS or Cloudflare settings, and
[docs/OPERATIONS.md](https://github.com/Overyondrdev/overyondr-website-v1/blob/main/docs/OPERATIONS.md) for how
sessions work. If your change alters what the handbook says, update it in the same work (a PR in overyondr-website-v1).

The Yondr Deck Builder: Worker `yondr-builder` on **builder.overyondrdev.com**, D1 `yondr-builder`, private R2
`yondr-builder`, Workers AI (`AI`), Durable Object `LiveRoom` (`LIVE`), and the Asset Library over the `ASSETS` service
binding (as the person). README.md has every feature, roles, data, secrets, staging and deploy; docs/MODEL.md the deck
document format.

## Where things live
| Path | What |
| --- | --- |
| `src/index.js` | Routing, sign-in gate on every request, static files, app shell, live rooms. Exports only entrypoints |
| `src/pages.js` | CSP, the feedback widget tag, client-side routes (`APP_ROUTE`) |
| `src/router.js`, `src/api.js` | `route(method, path, handler)` registry; `handleApi`. Feature modules import `route` from `./router.js` and are imported once in `api.js` |
| `src/http.js` | CSRF rule (`X-Yondr-Builder: 1` + own Origin), `json`, `HttpError`, `bad`/`forbidden`/`notFound`/`conflict`, `readJson` |
| `src/auth.js` | Who is signed in (`DEV_EMAIL` on localhost only), roles (`OWNER_EMAILS` secret + D1 `roles`), `atLeast` |
| `src/ops-roles.js` | Yondr Ops: token-only `GET /api/ops/health`, owners-only `GET/PUT /api/ops/roles` |
| `src/live.js` | `LiveRoom`: relays JSON between sockets in a room; checks nothing itself (the Worker does, with `setLiveGuard`) |
| `src/schema.js` | D1 schema, applied automatically; additive only (`ADDED_COLUMNS`); `SCHEMA_VERSION` + `test/schema-fingerprint.json` |
| `src/staging.js`, `src/test-people.js` | The staging twin only (`STAGING = "1"`): test sign-in, reset, sample data, ribbon |
| `src/yondr-session.js` | **Unchanged copy** of `overyondr-website-v1/auth/src/session.js` (CI compares) |
| `src/yondr-fonts.js`, `public/yondr-type.css`, `public/yondr-{ui,shell,avatar,icons,tour}.*` | **Unchanged copies** of `overyondr-website-v1/scripts/shared/` (CI and `test/copies.test.js` compare) |
| `public/` | The app (plain ES modules), bundled into the Worker by `scripts/build-static.mjs` (≤ 3 MB) |
| `public/fonts/open/` | Open (OFL) template fonts with `fonts.css` and `LICENSES/` |
| `scripts/check.mjs` | Repo rules: syntax, Wrangler safety, additive SQL, CSP-clean front end, no personal emails, secret scan, fonts, copies |
| `test/` | `node --test`; fakes in `test/helpers.js` |

## Auto-fix
`.github/workflows/autofix.yml`, `autofix-guard.yml` and `autofix-report.yml` let Yondr Ops fix objective bugs from the
feedback tool, and build an owner's **Implement** requests, automatically (rules: overyondr-website-v1
docs/OPERATIONS.md §6.3; flow, setup and security: `Overyondrdev/yondr-ops` README "Auto-fix"). Only issues labelled
`autofix` by the ops account (variable `AUTOFIX_ACTORS`) start them, and nothing runs until the `OPS_INGEST_TOKEN`,
`ANTHROPIC_API_KEY` and `AUTOFIX_PR_TOKEN` secrets reach this repository. The builder runs `npm run check`, `npm test`
and `npm run deploy:dry`; it may never change sign-in, routing and the CSP (`src/index.js`, `src/pages.js`,
`src/router.js`, `src/auth.js`, the session copy), the CSRF rule (`src/http.js`), `src/live.js`, `src/ops-roles.js`,
`src/schema.js`, staging and its fictional people, the UI kit and brand type copies, `scripts/`, `e2e/`, Wrangler/CI
config, dependencies and the tests of those areas (`FORBIDDEN`, checked twice). Keep `FORBIDDEN` identical in
`autofix.yml` and `autofix-guard.yml`; changes to these workflows go through the owner (CODEOWNERS `.github/`).

## Rules
- **Sign-in on everything** except `/robots.txt`, `/brand/*` and the token-only `GET /api/ops/health`. Pages → 302 to
  `loginUrl(request)`, API → 401 JSON. No Cloudflare Access fallback. `workers_dev` and `preview_urls` stay `false`.
- **Keep `src/yondr-session.js` byte-identical** to `overyondr-website-v1/auth/src/session.js`; update it in a PR of
  its own when upstream changes. Same for the brand type and UI kit copies: change them in overyondr-website-v1
  `scripts/shared/` first, then copy unchanged.
- **CSRF**: every state change needs `X-Yondr-Builder: 1` and the site's own Origin (Ops' origin on `/api/ops/roles`
  only). Live rooms need the site's own Origin and the room guard. No CORS. Don't loosen these; keep the tests.
- **Roles and deck access are enforced in the Worker**; the page only hides. Every deck read or write checks the
  person's access (owner, `deck_shares` edit/view) on the server.
- **Data is additive and nothing is hard-deleted**: new tables/nullable columns only (bump `SCHEMA_VERSION`, record the
  fingerprint); decks and profiles are trashed, templates archived, events and audit append-only; `DELETE` only on
  `deck_shares` and `presence`; stored files are never deleted (`npm run check` enforces it). Locally use `--local`;
  remote database commands only with the owner's say-so.
- **Brand protection**: templates define what can change; edits never break a template's design; a deck can't be
  exported while an audience field is empty; exports are locked.
- **Staging** (`src/staging.js`): everything staging-only is behind `STAGING = "1"`, which only `env.staging` in
  `wrangler.jsonc` may set; `npm run check:staging` fails if `STAGING`/`STAGING_TEST_JWK` reach the production config,
  or staging shares a database, bucket, host or a live service, or its AI cap is above 50. Fictional people only.
- **CSP-clean front end**: no inline scripts, event handlers or `style=` attributes (set `el.style` from code); render
  with the escaping `html` template (`public/js/core.js`): `innerHTML` only in the files allow-listed in
  `scripts/check.mjs`. Plain ES modules, no framework or build step. Accessible (keyboard, focus, labels, ARIA), works
  at 375 px, `prefers-reduced-motion` respected. UI kit and brand type (handbook 13): Exposure + Milling, the kit's
  tokens and classes, brand palette only.
- **Person fields use the shared directory picker** (overyondr-website-v1 docs/PLATFORM.md §8): `data-people` on the
  input; `https://auth.overyondrdev.com/people-picker.js` is in `public/index.html`.
- **Pictures come from the Asset Library**, read as the person over the `ASSETS` binding (forward only their
  `yondr_session`); never copy production assets to staging.
- **Workers AI** (brand voice) is cached (`voice_cache`) and capped per day (`ai_usage`, `AI_DAILY_CAP`).
- Never invent brand rules, statistics or quotes: guidance comes from the brand voice guidelines or the brand team.
- **Never commit secrets, personal email addresses or client data** (this repository is public). Owners are the
  `OWNER_EMAILS` secret or D1 rows. Tests and examples use the fictional people allowed in `scripts/check.mjs`. Never
  commit a 205TF font file.
- No runtime dependencies (ask first). Dev dependencies: `wrangler`, and `@playwright/test` for `e2e/` only.
- **Docs move with code**: README.md (and the handbook in overyondr-website-v1) in the same PR.

## How to ship a change
1. Branch from `main` (`feature/<name>`, `fix/<thing>`).
2. `npm ci` (first time), `npm run check`, `npm test`, `npm run deploy:dry`. All must pass. Look at it in `npm run dev`
   at desktop width and 375 px. **Staging first:** `npm run deploy:staging`, then `npm run e2e:staging`.
3. Commit, push, open a PR into `main` using `.github/pull_request_template.md`. Never push or force-push `main`.
4. **When the PR is ready, merge it yourself (squash) — don't wait for the owner** (owner's standing instruction,
   OPERATIONS.md §2): ready = the **build** check green, branch up to date with `main`, docs updated, no open review
   questions. Still **ask first** for: DNS or Access changes, moving or attaching domains, deleting data or databases,
   sign-in or secret changes, new secrets or tokens, raising spend, and anything the owner asked to approve.
5. Deploy: `npm run deploy` (README "Deploy"), then check https://builder.overyondrdev.com signed out (sign-in page) and
   signed in, and say what you checked. Then deploy `main` to staging again. Delete the merged branch.
