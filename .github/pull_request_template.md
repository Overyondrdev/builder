## What changed

## Who is affected
<!-- Sellers making decks, template admins, people presenting, other repos (Affects: …), or nobody yet. -->
Affects:

## Checks
- [ ] `npm run check`, `npm test` and `npm run deploy:dry` pass
- [ ] Deployed to staging (`npm run deploy:staging`) and `npm run e2e:staging` is green
- [ ] Schema changes are additive and idempotent (`IF NOT EXISTS` / `ADDED_COLUMNS`), `SCHEMA_VERSION` bumped; nothing is hard-deleted
- [ ] Sign-in on every request, roles and deck access enforced in the Worker, CSRF unchanged, or the change is explained here
- [ ] Templates' brand and design can't be broken by an edit; decks can't export with empty audience fields
- [ ] Person fields use the shared directory picker
- [ ] Checked at desktop width and 375 px, keyboard only
- [ ] README / CLAUDE.md updated
- [ ] No secrets or personal email addresses
