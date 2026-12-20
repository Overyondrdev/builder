import { sleep } from './util.js';

// D1 schema for the Yondr Deck Builder (its OWN database `yondr-builder`, binding DB). Applied idempotently when the
// database is older than this code (SCHEMA_VERSION), so a fresh database needs no manual migration. The first request
// of each isolate reads one row (schema_meta) instead of running the whole DDL (the platform's lesson of 9 Dec 2026:
// per-isolate DDL made Ops' deep checks slow).
// Every change must be ADDITIVE and IDEMPOTENT (`IF NOT EXISTS`; new nullable columns via ADDED_COLUMNS).
// Never drop, rename or rewrite. Nothing is hard-deleted: decks and profiles go to the trash (trashed_at), templates are
// archived (status). Only link rows are deleted: deck_shares and presence (scripts/check.mjs).

// Bump SCHEMA_VERSION whenever SCHEMA or ADDED_COLUMNS change, and record the new fingerprint in
// test/schema-fingerprint.json (test/schema.test.js tells you the value). It only ever goes up.
export const SCHEMA_VERSION = 2; // 1: first schema (20 Dec 2026); 2: templates made from an uploaded PDF (source_key, conversion)

export const SCHEMA = [
  // One row per key; schema_version = the SCHEMA_VERSION last applied in full.
  `CREATE TABLE IF NOT EXISTS schema_meta (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  // App roles beyond Member (every signed-in member of staff is a Member). Owners also come from OWNER_EMAILS.
  // Removing a role sets it back to 'member' (rows are never deleted).
  `CREATE TABLE IF NOT EXISTS roles (
    email TEXT PRIMARY KEY,
    role TEXT NOT NULL,                 -- member | admin | owner
    updated_by TEXT,
    updated_at TEXT NOT NULL
  )`,
  // Deck templates (uploaded decks that new decks and added slides come from). The template document itself lives in
  // R2 (FILES), versioned: a deck records the template_version it was made from.
  `CREATE TABLE IF NOT EXISTS templates (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    vertical TEXT,
    status TEXT NOT NULL DEFAULT 'draft', -- draft | published | archived
    version INTEGER NOT NULL DEFAULT 1,
    slide_count INTEGER NOT NULL DEFAULT 0,
    field_count INTEGER NOT NULL DEFAULT 0, -- audience fields found in the template (customisable areas)
    source_name TEXT,                   -- the uploaded file's name
    created_by TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_by TEXT,
    updated_at TEXT NOT NULL,
    published_at TEXT
  )`,
  // A person's deck. The deck document lives in R2; values_json holds the audience field values filled in.
  `CREATE TABLE IF NOT EXISTS decks (
    id TEXT PRIMARY KEY,
    owner_email TEXT NOT NULL,
    title TEXT NOT NULL,
    template_id TEXT,
    template_version INTEGER,
    profile_id TEXT,
    values_json TEXT NOT NULL DEFAULT '{}',
    version INTEGER NOT NULL DEFAULT 1, -- bumped on every save (optimistic concurrency)
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    updated_by TEXT,
    trashed_at TEXT,
    copied_from TEXT,                   -- the deck this one was copied from ("Make a copy")
    last_exported_at TEXT,
    last_presented_at TEXT
  )`,
  `CREATE INDEX IF NOT EXISTS decks_owner ON decks (owner_email, updated_at)`,
  `CREATE INDEX IF NOT EXISTS decks_template ON decks (template_id)`,
  // Who a deck is shared with, and how. Link rows: deleted when unshared.
  `CREATE TABLE IF NOT EXISTS deck_shares (
    deck_id TEXT NOT NULL,
    email TEXT NOT NULL,
    role TEXT NOT NULL,                 -- view | edit
    added_by TEXT NOT NULL,
    added_at TEXT NOT NULL,
    PRIMARY KEY (deck_id, email)
  )`,
  `CREATE INDEX IF NOT EXISTS deck_shares_email ON deck_shares (email)`,
  // Saved audience profiles (per person): field values, logos and logo marks reused across decks.
  `CREATE TABLE IF NOT EXISTS profiles (
    id TEXT PRIMARY KEY,
    owner_email TEXT NOT NULL,
    name TEXT NOT NULL,
    values_json TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    trashed_at TEXT
  )`,
  `CREATE INDEX IF NOT EXISTS profiles_owner ON profiles (owner_email)`,
  // What happened in the field with a deck (entered by the seller or imported from the CRM), for Insights.
  `CREATE TABLE IF NOT EXISTS deck_outcomes (
    deck_id TEXT PRIMARY KEY,
    stage TEXT NOT NULL DEFAULT 'open', -- open | won | lost
    amount REAL,
    currency TEXT,
    crm_id TEXT,
    closed_at TEXT,
    note TEXT,
    updated_by TEXT,
    updated_at TEXT NOT NULL
  )`,
  // Analytics: one row per thing someone did (opened, edited a text box, moved a slide, added a slide, exported,
  // presented...). Append-only. slide_source = the template slide a deck slide came from; element = which element.
  `CREATE TABLE IF NOT EXISTS events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    at TEXT NOT NULL,
    email TEXT NOT NULL,
    deck_id TEXT,
    template_id TEXT,
    kind TEXT NOT NULL,
    slide_source TEXT,
    element TEXT,
    detail_json TEXT
  )`,
  `CREATE INDEX IF NOT EXISTS events_template_kind ON events (template_id, kind)`,
  `CREATE INDEX IF NOT EXISTS events_deck ON events (deck_id)`,
  `CREATE INDEX IF NOT EXISTS events_email ON events (email)`,
  `CREATE INDEX IF NOT EXISTS events_at ON events (at)`,
  // Who has a deck open right now (heartbeat). Link rows: deleted when someone leaves or goes quiet.
  `CREATE TABLE IF NOT EXISTS presence (
    deck_id TEXT NOT NULL,
    email TEXT NOT NULL,
    at TEXT NOT NULL,
    slide TEXT,
    PRIMARY KEY (deck_id, email)
  )`,
  // Brand voice check results by text hash (Workers AI is asked once per distinct text).
  `CREATE TABLE IF NOT EXISTS voice_cache (
    hash TEXT PRIMARY KEY,
    result_json TEXT NOT NULL,
    at TEXT NOT NULL
  )`,
  // Workers AI calls per UTC day (capped by AI_DAILY_CAP).
  `CREATE TABLE IF NOT EXISTS ai_usage (
    day TEXT PRIMARY KEY,
    count INTEGER NOT NULL DEFAULT 0
  )`,
  // Who changed what (roles, templates, shares, exports). Append-only.
  `CREATE TABLE IF NOT EXISTS audit (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    at TEXT NOT NULL,
    email TEXT,
    action TEXT NOT NULL,
    target TEXT,
    detail TEXT
  )`,
  // Pictures (template images, library pictures copied in, people's logos). Bytes in R2 media/<id>; never deleted.
  `CREATE TABLE IF NOT EXISTS media (
    id TEXT PRIMARY KEY,
    mime TEXT NOT NULL,
    w INTEGER,
    h INTEGER,
    bytes INTEGER,
    source TEXT,
    owner_type TEXT,
    owner_id TEXT,
    created_by TEXT,
    created_at TEXT NOT NULL
  )`,
];

// New nullable columns on existing tables: [table, column, type]. Additive only.
export const ADDED_COLUMNS = [
  // A template uploaded as a PDF waits for conversion into editable slides (conversion 'pending' → 'done').
  ['templates', 'source_key', 'TEXT'],
  ['templates', 'conversion', 'TEXT'],
];

async function addMissingColumns(db) {
  if (!ADDED_COLUMNS.length) return;
  // One PRAGMA per table (not per column), all in one round trip.
  const tables = [...new Set(ADDED_COLUMNS.map(([t]) => t))];
  const infos = await db.batch(tables.map((t) => db.prepare(`PRAGMA table_info(${t})`)));
  const have = new Map(tables.map((t, i) => [t, new Set(((infos[i] && infos[i].results) || []).map((c) => c.name))]));
  for (const [table, col, type] of ADDED_COLUMNS) {
    if (have.get(table).has(col)) continue;
    try {
      await db.prepare(`ALTER TABLE ${table} ADD COLUMN ${col} ${type}`).run();
    } catch (e) {
      // Another isolate added it at the same moment.
      if (!/duplicate column/i.test(String(e && e.message))) throw e;
    }
  }
}

// Recorded last, so it is written only once everything before it succeeded. Never lowers it.
const RECORD_VERSION = `INSERT INTO schema_meta (key, value, updated_at) VALUES ('schema_version', ?, ?)
  ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
  WHERE CAST(schema_meta.value AS INTEGER) < CAST(excluded.value AS INTEGER)`;

/** The whole schema, every time it is called: tables, missing columns, then the version. */
export async function applySchema(db, version = SCHEMA_VERSION) {
  await db.batch(SCHEMA.map((s) => db.prepare(s)));
  await addMissingColumns(db);
  await db.prepare(RECORD_VERSION).bind(String(version), new Date().toISOString()).run();
}

/** The schema version stored in the database; 0 when there is none yet (or no schema_meta table). */
export async function storedVersion(db) {
  try {
    const row = await db.prepare("SELECT value FROM schema_meta WHERE key = 'schema_version'").first();
    const n = row ? parseInt(row.value, 10) : 0;
    return Number.isFinite(n) ? n : 0;
  } catch (e) {
    if (/no such table/i.test(String(e && e.message))) return 0;
    throw e;
  }
}

/** applySchema(), retried: D1 now and then answers "internal error" for a moment. */
export async function applyWithRetry(db, { tries = 3, wait = sleep, version = SCHEMA_VERSION } = {}) {
  for (let i = 1; ; i++) {
    try { return await applySchema(db, version); } catch (e) {
      if (i >= tries) throw e;
      await wait(150 * i * i);
    }
  }
}

/** One cheap read; the full DDL only when the database is older than this code. Exported for tests. */
export async function upgradeIfNeeded(db, { version = SCHEMA_VERSION, tries = 3, wait = sleep } = {}) {
  let have;
  for (let i = 1; ; i++) {
    try { have = await storedVersion(db); break; } catch (e) {
      if (i >= tries) throw e;
      await wait(150 * i * i);
    }
  }
  if (have >= version) return { applied: false, version: have };
  await applyWithRetry(db, { tries, wait, version });
  return { applied: true, version };
}

// Remember only that the schema is done, never the promise: a promise made in one request can't be awaited by
// another once the first request ends (workerd: "This promise was created by a request that has since ended"), so a
// shared promise failed every request waiting on it whenever the first one was cancelled (Asset Library, 17 Dec 2026).
// Concurrent first requests each run the (idempotent) check instead.
let ready = false;
/** Once per isolate: read the stored version and, only if it is older than SCHEMA_VERSION, apply the schema. */
export async function ensureSchema(db) {
  if (ready) return;
  await upgradeIfNeeded(db);
  ready = true;
}
/**
 * For ordinary requests: once the schema exists, a failed check must not take the site down. Logs and carries on;
 * the next request tries again. (Staging tools await ensureSchema.)
 */
export async function ensureSchemaSoft(db) {
  try { await ensureSchema(db); } catch (e) { console.error('schema check failed; serving anyway', e); }
}
/** For tests: forget that the schema was applied in this isolate (each test uses a fresh database). */
export function resetSchemaCache() { ready = false; }
