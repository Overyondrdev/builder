# Yondr Deck Builder

**https://builder.overyondrdev.com**: Yondr staff make on-brand sales decks from approved templates. A template admin
uploads a deck; the builder finds the areas that must be customised for each audience and turns them into fields.
Sellers start a deck from a template, fill in the audience fields (or pick a saved profile, logos included), edit text,
reorder slides, add slides made from the template's own designs, add tables, charts and pictures from the
[Asset Library](https://assets.overyondrdev.com), check the copy against the brand voice, share and edit together,
present from the portal (speaker notes for the presenter only) and export. A deck can't be exported while any audience
field is still empty, and exports are locked so the design can't be changed elsewhere. Analytics show who edits what
and, with outcomes, what works in the field.

One Cloudflare Worker (`yondr-builder`) with D1 `yondr-builder`, private R2 `yondr-builder`, Workers AI and a Durable
Object for live rooms. Part of the overyondrdev.com platform: start with the
[handbook](https://github.com/Overyondrdev/overyondr-website-v1/blob/main/docs/handbook/README.md); sign-in, deploy and
Cloudflare rules are in [docs/PLATFORM.md](https://github.com/Overyondrdev/overyondr-website-v1/blob/main/docs/PLATFORM.md).
The deck document format is in [docs/MODEL.md](docs/MODEL.md).

## Features

- **Templates** (template managers and owners, `/templates`): upload a PowerPoint (.pptx; Google Slides, Keynote and
  PowerPoint all save one). The browser converts it (`public/js/shared/pptx-import.js`) into the deck format
  (docs/MODEL.md): backgrounds, the layout's own shapes (logos, footers), shapes, custom shapes, pictures with crops,
  text with its fonts, sizes, colours, spacing and bullets, tables, groups, speaker notes, hidden slides. It finds the
  **areas to customise**: bracketed text (`[School]`, `[State Name]`, `[District Name 1]`), `INSERT XX: …` notes,
  `XXXXXX` filler, and boxes saying `INSERT XX photo: …` (photo slots). Slides saying `DO NOT PRESENT` / `DELETE
  BEFORE PRESENTING` are **rep only** (never presented or exported); hidden slides are **optional** (start skipped).
  The review page renames areas, sets photo/logo, merges duplicates, unmarks one, sets each slide's kind, publishes.
- **Decks** (`/`, `/new`, `/decks/:id`): start from a published template; fill its areas now, from a **profile**, or
  later (yellow on the slides until filled). The editor: slide rail (drag or Alt+↑/↓ to reorder, duplicate, skip,
  delete), **Add slide** from the deck's own template (as is, or blank), click text to edit it in place (bold/italic),
  move and resize content blocks with snapping (arrow keys too), insert text, pictures from the **Asset Library**,
  tables and charts in the template's palette, speaker notes, undo/redo, autosave, colleagues' changes by polling with
  per-slide conflicts, presence. **Design is locked**: template design elements keep their place and style (the
  Worker enforces it in `src/model.js` `enforceDesign`); their text can change; text sizes stay near the template's.
- **Brand voice** (`public/js/shared/voice*.js`, `src/voice-ai.js`): checks the wording people write or change
  against the Yondr Brand Messaging Guide (October 2026): product-first wording, "phone free" spelling, internal-only
  language, figures not in the approved proof points, jargon. One-click suggestions; **Suggest a rewrite** asks Workers
  AI for an "AI draft" the person reviews (cached in `voice_cache`, capped per day by `AI_DAILY_CAP`).
- **Share and copy**: owners share with Yondr colleagues to edit or view (`deck_shares`); viewers present it or
  **Make a copy** of their own.
- **Present** (`/present/:id`) on any device: on this screen (notes hidden), presenter view (current and next slide,
  notes, timer) with an audience window synced by BroadcastChannel, or a phone as remote and notes screen over a live
  room (`LiveRoom` Durable Object, joined only by people who can open the deck). The audience never sees notes.
- **Export** (locked): every shown slide is drawn at 1920×1080 by the same renderer and becomes one locked picture
  (`public/js/export/`): PowerPoint (opens in PowerPoint, Keynote and Google Slides; picture locks, marked final), PDF,
  or PDF with notes pages. Speaker notes come with it. **Export and present are refused until every area on a shown
  slide is filled** (`POST /api/decks/:id/export|present` → 422 with the missing list).
- **Profiles** (`/profiles`): each person's saved details (district, schools, logo, logo mark) to fill decks from.
  Your profile picture at the foot of the sidebar opens it, and it starts with you (photo, name, email, role, Sign out;
  owner, 20 Dec 2026). The Deck Builder doesn't send email, so there are no Email settings.
- **Insights** (`/insights`, template managers): decks, edits, exports, presentations, people; per template slide:
  edits, skipped, removed, added again, average time presented, in exports, and the **win rate** of decks that
  included it once reps record outcomes (won/lost, amount, CRM opportunity ID; `deck_outcomes`). `GET
  /api/insights.csv` gives one row per deck to join with sales data by CRM ID. Events: `events` (`src/events.js`).

## Brand-safe editing and the audience details

Owner, 20 Dec 2026: people fill in the details simply, skip slides they won't use, and can never cover the design.

- **Template content is locked in place.** Every element that comes from the template keeps its position and style;
  only its words change. The Worker enforces it on every save (`enforceDesign` in `src/model.js`): template elements
  are restored if moved, restyled or removed, and a new free text box is refused (one saved before this rule is kept).
  People add pictures, tables and charts, only in open areas (`freeSpot`/`coversTemplate` in the editor), and those
  move and resize.
- **Click to type.** Clicking text puts the caret where you clicked; Tab moves to the next text, Escape finishes.
  Text may use the free space below its box (`textRoom` in `public/js/shared/render.js`), then shrinks to 80 % at most;
  if it still doesn't fit, the extra lines aren't drawn, the box is flagged "Too long for this space", and presenting
  and exporting wait until it is shortened. The same renderer draws the editor, presenting and every export.
- **Details, not a long form.** Starting a deck asks only for the few details used across the deck (`keyFields`: on
  the first slide or on two slides or more), with **Skip for now**. In the editor, each empty detail is a yellow mark
  on its slide: click it to fill it right there (it fills every slide that uses it). The **Details** panel lists the
  slides that still need something, one slide at a time, with **Leave this slide out**. Before presenting or
  exporting, slides still missing details are listed with **Fill in** or **Leave out**; nothing goes out with a
  placeholder (the Worker's gate returns which shown slides need each detail).

## Folding the panel and zoom

Owner, 20 Dec 2026: a bigger, more readable slide while working. The right panel folds away (its header's fold button)
to a strip of icons: Add to slide, Details, Brand voice and the selected item; each opens its panel floating over the
slide (Escape or the icon again closes it), and the top bar's Details and Brand voice do the same. The choice is kept
per browser. **Zoom**: −, the level (click it to fit the window) and + in the toolbar; Ctrl/⌘ +, −, 0, and Ctrl/⌘ with
the wheel over the slide. 100 % is the slide's actual size (1 pt = 4/3 px); zoomed in, the slide scrolls in its area.

## Blank slides, the deck's styles and Brand check

Owner, 20 Dec 2026: blank off-white and off-black slides with an eyebrow and a headline; fonts and colours set by the
style; add the elements the other slides use; a **Brand check** that corrects a slide to the branding in place.

- **The brand kit** (`public/js/shared/brand.js`, `brandKit`) is worked out from the template: the off-white and
  off-black backgrounds (lightest and darkest palette colours), the text styles the slides use (clustered by face,
  weight, size and capitals, and named Display, Headline, Sub-headline, Body, Label, Big figure, Source note) with the
  colour each uses on light and on dark slides, the type scale, the weights per face, the margins and where headlines
  sit, and the template's copyright line.
- **Add slide → Start blank** makes an off-white or off-black slide (`blank: 'light' | 'dark'`, a plain colour; the
  Worker keeps only that) with the copyright line, the top rule and the Yondr wordmark (`YONDR_PATH`, a vector copy of
  `public/brand/yondr-*.svg`), an eyebrow and a headline. A blank slide is the person's own: text boxes, the deck's
  text styles (**From the other slides**, coloured for the background), pictures, tables and charts can be added,
  moved and resized. The furniture is locked.
- **Brand check** (toolbar and the slide panel; `brandCheck`) changes only what a person added: faces to the brand type,
  sizes to the deck's scale, weights to the template's, colours to brand colours that read well on the background
  (4.5:1, 3:1 for large text), charts to brand colours and type, everything inside the margins and left edges on the
  margin, overlaps moved apart, and missing furniture put back on blank slides. It says what it fixed, with Undo.
- A slide that isn't from the template can't use the template's artwork as its background (the Worker drops it).


## Charts and infographics

Owner, 21 Dec 2026: "the main reusable options to be template options for … charts and other info graphics … styles
to match our deck … blends in and doesn't stand out against the brand styling." Studied from a reference deck the brand
team shared (its style only; the samples are neutral placeholders: no figures from it are in this public repository).

- **Thirteen options** (`public/js/shared/infographics.js`, `INFOGRAPHICS`): stat tiles, big number callout, stacked
  columns, horizontal bars, data table, numbered columns (priorities with a measure at the foot), timeline, funnel,
  before → now → next, org chart, hub and spoke, results with progress bars, two panels joined by a plus.
- **The look** comes from the brand kit (`roles(kit, tone)`), so it follows whatever template the deck uses: only the
  deck's two background colours and blends of them, no lichen highlight (owner, 21 Dec 2026). On off-white the panel
  that stands out is off-black; on off-black it is off-white; the second tone is a soft grey. Soft tinted panels,
  hairline rules instead of borders, big figures in the display face, small capital labels, values written on the
  bars, no shadows or gridlines. Secondary words are as soft as they can be while still reading at 4.5:1 on their panel.
- **Type**: every word uses one of the deck's own named styles (Big figure, Sub-headline, Body, Label, Source note;
  the nearest style of the deck's faces when a template lacks one), so infographics match the deck's fonts and sizes.
- **Colours**: selecting any part of an infographic (or a chart) shows **Infographic colours**: the deck's own colours
  that stand out on this background (`schemes`: off-black and the deck's green on off-white; off-white, lichen and green
  on off-black). Picking one recolours the whole infographic (`recolorInfographic`, using each part's remembered role
  in `paint`; infographics made before roles were remembered get them worked out from their colours, `inferPaint`).
  The chosen colour always goes to the marks (chart bars, rules, dots, progress and side bars, the soft second tone)
  and to big figures where it reads at 3:1; panels that carry words take it only when words read on it at 4.5:1 (the
  deck's mid green doesn't, so those panels stay off-black or off-white). The picker lists only colours that visibly
  change the selected infographic. Brand check accepts every option.
- **Order in the Add panel**: Charts and infographics come before From the other slides.
- **Placeholder words** (a blank slide's EYEBROW and headline, new text boxes, the deck-style samples, the infographics'
  sample words) carry `ph`: while a run still reads exactly its placeholder, it shows in the editor but is blank when
  exporting and presenting (`showPlaceholders: false`).
- **Tables** (the Table button and the data table option) are words straight on the slide, with no cell backgrounds:
  off-black words on off-white, off-white on off-black, a heavier rule under the header and hairlines between rows.
  Brand check takes the backgrounds out of older tables.
- **Text colour** offers only a few of the deck's colours that read well on what is behind the words (4.5:1, or 3:1
  for large type; `readableColors`), so a person can't pick a clashing or unreadable combination.
- **Light or Dark** (owner, 21 Dec 2026: labelled Light and Dark): the Add panel's toggle shows the off-white or the off-black set; picking the other tone puts it on a new blank
  slide of that tone.
- **Where**: the toolbar's **Infographic** button (or the Add panel's **Charts and infographics**) adds one under the
  headline of a blank slide; on a template slide, or a blank slide whose open area is taken, it goes on a new blank slide
  after the current one (the template's layout never changes). **Add slide → Chart or infographic** starts a new
  slide with one (Light or Dark).
- **Editing**: the parts share a `group` (docs/MODEL.md): dragging or arrow keys move the whole infographic, Duplicate
  and Remove act on all of it, and **Ungroup** frees the parts. Click any words to change them; a chart's figures and
  kind (column, stacked, horizontal bars, line, pie, donut) are edited in the panel. Brand check moves a group as one
  piece and judges its words against the panel behind them, so an infographic straight from the menu is already on
  brand (`test/infographics.test.js`). Exports are flattened pictures from the same renderer, so they look the same.
## Templates from a PDF

A PDF has no text boxes, so it can't be converted in the browser like a PowerPoint. An owner or template manager
uploads it on **Templates → Upload a deck** (`POST /api/templates/source`, ≤ 95 MB): it is stored at
`sources/<id>.pdf` in R2 and listed as "Being made editable" (`templates.conversion = 'pending'`; members never see
it). It is then converted with `scripts/pdf-template/` (a local tool; needs Python and `pip install pymupdf`, never a
dependency of the app):

1. `python3 scripts/pdf-template/convert.py deck.pdf out/`: each page becomes a **design layer** (the page drawn
   without its text, one locked 1920 px picture; highlights drawn behind placeholders are removed) plus **editable text
   boxes** where the PDF had its text (font, size, weight, colour, position; lines that belong together become one
   wrapping paragraph; columns stay separate boxes; bullets stay separate lines; footers locked).
   **Picture PDFs** (each page one image with an invisible OCR text layer, as design tools export them; detected by
   their "Glyphless" fonts) go through `raster.py`, which needs `--fonts <dir>` holding the brand fonts as `.ttf` to
   measure with (a local copy only, deleted afterwards; never committed). Text comes from the OCR layer; the face is
   Exposure for headings and Milling for body; weight is chosen by matching the ink on the page, size by matching the
   line's width, capitals by letter-spacing and ink profile; colours are sampled and snapped to the deck's palette.
   Each line is painted out of the picture with the colour around it (placeholder highlights too, including where they
   wrap), so the picture becomes the design layer.
2. `node scripts/pdf-template/finish.mjs out/`: slide names, rep-only slides, the areas to customise, fonts, palette.
3. `node scripts/pdf-template/publish.mjs <templateId> out/ [--env staging | --local]` uploads the pictures and `deck.json` to the pending template (owner's go-ahead for the production write), then the
   template manager reviews it on its page and publishes. PDFs have no speaker notes; add them in a deck or ask for
   them to be copied from a source.

Fonts map to the families the app serves (Inter Tight, Inter, Lato, Space Grotesk; Yondr Exposure and Milling).

## Map

| Path | What |
| --- | --- |
| `src/index.js` | Routing: the sign-in gate on every request, static files, the app shell, live rooms, `/api/*`, staging tools |
| `src/pages.js` | The app shell's CSP, the feedback widget tag, the client-side routes (`APP_ROUTE`) |
| `src/api.js`, `src/router.js` | The API: `route(method, path, handler)` registry (`router.js`) and `handleApi`; feature modules are imported in `api.js` |
| `src/http.js` | CSRF rule (`X-Yondr-Builder: 1` + own Origin), JSON and error helpers |
| `src/auth.js` | Who is signed in (`DEV_EMAIL` on localhost only; staging test sessions), app roles |
| `src/ops-roles.js` | Yondr Ops: `GET /api/ops/health` (token) and `GET/PUT /api/ops/roles` |
| `src/live.js` | `LiveRoom` Durable Object: relays JSON between the people in a room (WebSocket hibernation) |
| `src/schema.js` | D1 schema, applied automatically; additive only (`ADDED_COLUMNS`, `SCHEMA_VERSION`) |
| `src/staging.js`, `src/test-people.js` | The staging twin only (`STAGING = "1"`): test sign-in, reset, sample data, ribbon; fictional people |
| `src/util.js` | ids, retry/quietly, audit, small helpers |
| `src/yondr-session.js` | **Unchanged copy** of `overyondr-website-v1/auth/src/session.js` (CI compares) |
| `src/yondr-fonts.js`, `public/yondr-type.css` | **Unchanged copies** of `overyondr-website-v1/scripts/shared/` (brand type; fonts from R2) |
| `public/yondr-ui.css`, `yondr-shell.js`, `yondr-avatar.js`, `yondr-icons.*`, `yondr-tour.*` | **Unchanged copies** of the UI kit (handbook 13) |
| `public/index.html`, `public/app.js`, `public/app.css` | The app shell and the app |
| `public/js/shared/`, `public/js/export/` | Deck model, import, rendering, brand voice rules and exporters (docs/MODEL.md) |
| `public/fonts/open/` | Open (OFL) fonts the templates use: Inter Tight, Inter, Lato, Space Grotesk (latin), `fonts.css`, `LICENSES/` |
| `public/brand/` | Yondr wordmarks (public) |
| `scripts/build-static.mjs` | Bundles `public/` into `src/static.generated.js` (git-ignored; capped at 3 MB) |
| `scripts/check.mjs`, `secret-scan.mjs`, `check-staging.mjs`, `staging-rules.mjs` | Repo rules (below) and the staging guard rails |
| `scripts/make-staging-key.mjs` | Makes the staging test sign-in key pair (owner, once) |
| `test/` | `node --test`; `test/helpers.js` fakes D1 (`node:sqlite`), R2 and the live rooms, and signs sessions |
| `e2e/` | Playwright tests against staging (`npm run e2e:staging`) |

## Sign-in and security

- Every request (pages, files, fonts, API, live rooms) checks the Yondr session (`src/yondr-session.js`). Signed out:
  pages 302 to `https://auth.overyondrdev.com/login?return=…`, API 401 JSON. Public: `/robots.txt`, `/brand/*`, and
  the token-only `GET /api/ops/health` (`X-Ops-Token` = `OPS_HEALTH_TOKEN`; one `SELECT 1`; `{ ok, db_ms }` only).
- Static files are bundled into the Worker, so they are gated too, and deploys work from Claude cloud sessions.
- CSRF: every state change needs `X-Yondr-Builder: 1` and this site's `Origin` (or, for `PUT /api/ops/roles` only,
  `https://ops.overyondrdev.com`). No CORS.
- Live rooms (`GET /api/live/:room`, WebSocket): signed in, this site's `Origin`, and the app's room guard
  (`setLiveGuard` in `src/router.js`; until the app sets one, nobody joins). The Worker tells the room who connected
  (`X-Live-Email`/`X-Live-Name`, removed from what the browser sent); the room relays JSON (≤ 64 KiB) to the others
  with `from` added, and sends `hello`/`join`/`leave`.
- CSP (`src/pages.js`): `default-src 'none'`; scripts from this site, `auth.overyondrdev.com` (people picker) and the
  feedback tool; `connect-src` adds `wss://<this host>`; `img-src 'self' data: blob:` plus the feedback tool and
  Google photos; `font-src 'self'`; `worker-src 'self' blob:`; `frame-ancestors 'none'`; `style-src 'unsafe-inline'`
  only for the feedback widget's Shadow DOM: the app's own markup has no inline styles or scripts (`npm run check`).
- The feedback widget (`data-project="builder"`) is added by the Worker on `*.overyondrdev.com` (staging: the feedback
  tool's staging twin), never on localhost.
- `workers_dev` and `preview_urls` are `false`. `DEV_EMAIL` is honoured on localhost only.

## Roles

| Role | Who | Can |
| --- | --- | --- |
| Member | every signed-in member of staff | make decks from published templates, share, copy decks shared with them, keep profiles |
| Template admin (`admin`) | given by an owner | manage templates, see Insights and outcomes |
| Owner (`owner`) | `OWNER_EMAILS` secret, or given by an owner | everything, incl. roles |

Roles are enforced in the Worker (`user.role`, `atLeast(user, 'admin')` in `src/auth.js`); the page only hides.
Access to one deck (owner, shared to edit, shared to view) is `deck_shares`. **Roles from Yondr Ops**: Ops → People &
roles calls `GET/PUT /api/ops/roles` as the owner (their own session, `X-Yondr-Builder: 1`, Origin ops); owners only;
`OWNER_EMAILS` owners are locked, nobody changes their own role, the last owner stays; audited `via: ops`. Removing a
role sets the row back to `member`.

## Data

D1 tables (`src/schema.js`): `roles`, `templates`, `decks`, `deck_shares`, `profiles`, `deck_outcomes`, `events`
(analytics, append-only), `presence`, `voice_cache`, `ai_usage`, `audit` (append-only), `schema_meta`. Documents
(templates, decks, profile logos, exports) live in R2. **Nothing is hard-deleted**: decks and profiles are trashed
(`trashed_at`), templates archived; only `deck_shares` and `presence` rows are deleted (`npm run check`). Schema
changes are additive; bump `SCHEMA_VERSION` and record the fingerprint in `test/schema-fingerprint.json`.

## Secrets

| Secret | What |
| --- | --- |
| `OWNER_EMAILS` | Owners (comma-separated addresses) |
| `OPS_HEALTH_TOKEN` | Yondr Ops' deep check (`GET /api/ops/health`); the same value goes into Ops |
| `STAGING_TEST_PRIVATE_JWK` | Staging only: signs test sessions (`node scripts/make-staging-key.mjs`) |

`npx wrangler secret put NAME` (staging: `--env staging`). Never in `wrangler.jsonc` (the check fails).

## Develop

```sh
npm ci
printf 'DEV_EMAIL="you@overyondr.com"\nOWNER_EMAILS="you@overyondr.com"\n' > .dev.vars
npm run dev                      # http://localhost:8787 (local D1, R2, Durable Objects)
```

An `X-Dev-Email` header (or a `dev_as` cookie) acts as someone else, on localhost only.
Checks: `npm run check` (bundle, syntax, Wrangler safety, additive SQL, CSP-clean HTML/JS, `innerHTML` only in the
allow-listed files, no personal emails, secret scan, no licensed fonts, licences for the open fonts, shared copies,
staging guard rails), `npm test`, `npm run deploy:dry`.

## Staging

**https://staging-builder.overyondrdev.com**: Worker `yondr-builder-staging` (`env.staging`), its own D1
`yondr-builder-staging`, R2 `yondr-builder-staging`, its own `LIVE` Durable Object namespace, the Asset Library's
staging twin, Workers AI capped at 50 calls a day, fictional people only, a red **STAGING · test data** ribbon.
Everything staging-only is in `src/staging.js`, behind `STAGING = "1"` (`npm run check:staging` fails if production
ever gets it).

- **Test people** (`src/test-people.js`): Olive Owner (owner), Tess Templates (template admin), Sid Seller and Sara
  Sales (members), Vic Viewer (a member who gets decks shared to view).
- **Test sign-in**: `POST /__staging/test-login` (CI key, or a real owner: **Staging tools** → *Try it as someone
  else*) sets a `yondr_test_session` cookie, signed with the staging key (`STAGING_TEST_JWK` /
  `STAGING_TEST_PRIVATE_JWK`) and checked with the unchanged `src/yondr-session.js`.
- `POST /__staging/reset` and `/__staging/fixture` need a CI key. In production every `/__staging/` path is a 404.
- **The one owner step for the tests**: open https://staging-builder.overyondrdev.com/__staging/ signed in → **Create a
  CI key** → GitHub → Settings → Secrets and variables → Actions → `STAGING_TEST_SESSION_KEY`.

**End-to-end tests** (`e2e/`): `smoke.spec.mjs` (signed out → sign-in; a seller sees the shell and ribbon; roles;
the live site refuses a test session). `STAGING_TEST_SESSION_KEY=… npm run e2e:staging`. The workflow
`e2e-staging.yml` runs them after each staging deploy, on weekday mornings and on demand.

## First deploy (once)

1. D1 `yondr-builder` and `yondr-builder-staging` exist (ids in `wrangler.jsonc`); create R2 buckets `yondr-builder`
   and `yondr-builder-staging` if they don't.
2. Secrets: `OWNER_EMAILS`, `OPS_HEALTH_TOKEN` (production); `OWNER_EMAILS --env staging`; the staging key: run
   `node scripts/make-staging-key.mjs` (writes a new public key into `wrangler.jsonc` and sets
   `STAGING_TEST_PRIVATE_JWK` on staging; commit the `wrangler.jsonc` change).
3. `npm run deploy:staging`, then `npm run deploy`. The custom domains `builder.overyondrdev.com` and
   `staging-builder.overyondrdev.com` are attached by the deploy (routes in `wrangler.jsonc`). The schema is applied on
   the first request.
4. Platform wiring (other repositories): the portal card on overyondrdev.com and the host in `auth/src/pages.js`
   `SITES` (overyondr-website-v1), the site in Yondr Ops (`src/checks.js` `GATE`, inventory, the health token, People &
   roles), the feedback tool's project `builder`, and the handbook (portals guide, platform map, OPERATIONS §1).
5. Check https://builder.overyondrdev.com signed out (→ sign-in page) and signed in.

## Deploy

Staging first: `CLOUDFLARE_API_TOKEN=… CLOUDFLARE_ACCOUNT_ID=3fac6c19097c5692e17198cffa818085 npm run deploy:staging`,
then the end-to-end tests. Live: the same with `npm run deploy` (checks, tests, `wrangler deploy`). After merging,
deploy `main` to staging again. Roll back: Ops → Deploys, or Cloudflare → Workers → yondr-builder → Deployments.

## Auto-fix

Yondr Ops can fix objective bugs and build owner **Implement** requests through `autofix.yml`, `autofix-guard.yml` and
`autofix-report.yml` (rules: overyondr-website-v1 docs/OPERATIONS.md §6.3; setup: `Overyondrdev/yondr-ops` README).
**Never changed automatically** (`FORBIDDEN`, identical in both workflows): sign-in, routing and the CSP
(`src/index.js`, `src/pages.js`, `src/router.js`, `src/auth.js`, the session copy), CSRF (`src/http.js`), the live
rooms (`src/live.js`), `src/ops-roles.js`, `src/schema.js`, staging and its fictional people, the UI kit and brand type
copies, `scripts/`, `e2e/`, Wrangler/CI config, dependencies and the tests of those areas. Nothing goes live without
an owner's **Approve and publish** in Ops.
