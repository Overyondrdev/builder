// Insights for template managers and owners: who edits what, which slides are kept, skipped, rewritten, added and
// presented longest, and, once reps record outcomes (won / lost, amount, CRM id), which slides show up in decks that
// win. GET /api/insights?template=&days= and GET /api/insights.csv (one row per deck, to join with sales data by CRM id).
import { forbidden } from './model.js';

const parse = (s, d) => { try { return s ? JSON.parse(s) : d; } catch { return d; } };
const isAdmin = (user) => user.role === 'owner' || user.role === 'admin';

export async function insights(env, user, url) {
  if (!isAdmin(user)) throw forbidden('Insights are for template managers.');
  const templateId = url.searchParams.get('template') || '';
  const days = Math.min(730, Math.max(1, Number(url.searchParams.get('days')) || 90));
  const since = new Date(Date.now() - days * 86400000).toISOString();
  const tWhere = templateId ? ' AND template_id = ?' : '';
  const tb = templateId ? [templateId] : [];
  const templates = (await env.DB.prepare('SELECT id, name, version, status FROM templates ORDER BY name').all()).results;
  const events = (await env.DB.prepare(`SELECT at, email, deck_id, template_id, kind, slide_source, element, detail_json FROM events WHERE at >= ?${tWhere} ORDER BY at LIMIT 200000`).bind(since, ...tb).all()).results;
  const decks = (await env.DB.prepare(`SELECT d.id, d.title, d.owner_email, d.template_id, d.created_at, d.updated_at, d.trashed_at, d.last_exported_at, d.last_presented_at, o.stage, o.amount, o.currency, o.crm_id, o.closed_at FROM decks d LEFT JOIN deck_outcomes o ON o.deck_id = d.id WHERE d.created_at >= ?${templateId ? ' AND d.template_id = ?' : ''}`).bind(since, ...tb).all()).results;

  const count = (k) => events.filter((e) => e.kind === k).length;
  const totals = {
    decks: decks.length, exports: count('export'), presentations: count('present'), copies: count('deck.copy'), shares: count('deck.share'),
    edits: events.filter((e) => /^(text|element|table|chart|notes|image)\./.test(e.kind)).length, people: new Set(events.map((e) => e.email)).size,
    won: decks.filter((d) => d.stage === 'won').length, lost: decks.filter((d) => d.stage === 'lost').length,
    won_amount: decks.filter((d) => d.stage === 'won').reduce((a, d) => a + (d.amount || 0), 0),
  };

  // Per template slide (by source id)
  const slides = new Map();
  const S = (src) => { if (!slides.has(src)) slides.set(src, { source: src, edits: 0, removed: 0, skipped: 0, unskipped: 0, added: 0, moved: 0, present_ms: 0, present_views: 0, in_exports: 0, won_with: 0, lost_with: 0 }); return slides.get(src); };
  for (const e of events) {
    if (!e.slide_source) continue;
    const s = S(e.slide_source);
    if (e.kind === 'text.edit' || e.kind === 'table.edit' || e.kind === 'chart.edit' || e.kind === 'image.insert' || e.kind === 'element.add') s.edits++;
    else if (e.kind === 'element.move' || e.kind === 'element.resize' || e.kind === 'slide.reorder') s.moved++;
    else if (e.kind === 'slide.remove') s.removed++;
    else if (e.kind === 'slide.skip') s.skipped++;
    else if (e.kind === 'slide.unskip') s.unskipped++;
    else if (e.kind === 'slide.add' || e.kind === 'slide.duplicate') s.added++;
    else if (e.kind === 'present.slide') { s.present_views++; s.present_ms += Math.min(30 * 60000, Number(parse(e.detail_json, {}).ms) || 0); }
  }
  // Last shown set per deck (from its latest export or presentation)
  const lastShown = new Map();
  for (const e of events) if ((e.kind === 'export' || e.kind === 'present') && e.deck_id) { const d = parse(e.detail_json, {}); if (Array.isArray(d.sources)) lastShown.set(e.deck_id, d.sources); }
  for (const [deckId, sources] of lastShown) {
    const d = decks.find((x) => x.id === deckId);
    for (const src of new Set(sources)) { const s = S(src); s.in_exports++; if (d?.stage === 'won') s.won_with++; if (d?.stage === 'lost') s.lost_with++; }
  }
  // Names of template slides
  const names = new Map();
  const tplIds = templateId ? [templateId] : templates.map((t) => t.id);
  for (const tid of tplIds.slice(0, 20)) {
    const t = templates.find((x) => x.id === tid);
    if (!t) continue;
    const o = await env.FILES.get(`templates/${tid}/v${t.version}.json`);
    if (!o) continue;
    const body = JSON.parse(new TextDecoder().decode(await o.arrayBuffer()));
    body.slides.forEach((s, i) => names.set(s.source || s.id, { name: s.name, index: i + 1, template: t.name, internal: !!s.internal }));
  }
  const slideRows = [...slides.values()].filter((s) => !names.get(s.source)?.internal).map((s) => ({
    ...s, ...(names.get(s.source) || { name: '(slide no longer in the template)', index: null }),
    avg_present_s: s.present_views ? Math.round(s.present_ms / s.present_views / 1000) : null,
    win_rate: s.won_with + s.lost_with ? Math.round((s.won_with / (s.won_with + s.lost_with)) * 100) : null,
  })).sort((a, b) => (a.index ?? 999) - (b.index ?? 999));

  // People
  const people = new Map();
  for (const e of events) {
    if (!e.email) continue;
    if (!people.has(e.email)) people.set(e.email, { email: e.email, decks: new Set(), edits: 0, exports: 0, presentations: 0, last: e.at });
    const p = people.get(e.email);
    if (e.deck_id) p.decks.add(e.deck_id);
    if (/^(text|element|table|chart|notes|image)\./.test(e.kind)) p.edits++;
    if (e.kind === 'export') p.exports++;
    if (e.kind === 'present') p.presentations++;
    p.last = e.at;
  }
  const peopleRows = [...people.values()].map((p) => ({ ...p, decks: p.decks.size })).sort((a, b) => b.edits + b.exports * 5 - (a.edits + a.exports * 5)).slice(0, 100);

  // Patterns: which text gets rewritten most (element ids within a slide), most-used fields, weekly activity
  const elements = new Map();
  for (const e of events) if (e.kind === 'text.edit' && e.slide_source && e.element) { const k = `${e.slide_source}|${e.element}`; elements.set(k, (elements.get(k) || 0) + 1); }
  const rewritten = [...elements.entries()].sort((a, b) => b[1] - a[1]).slice(0, 15).map(([k, n]) => { const [src, el] = k.split('|'); return { source: src, element: el, slide: names.get(src)?.name || src, edits: n }; });
  const weeks = new Map();
  for (const e of events) { const d = new Date(e.at); d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7)); const k = d.toISOString().slice(0, 10); if (!weeks.has(k)) weeks.set(k, { week: k, decks: 0, edits: 0, exports: 0, presentations: 0 }); const w = weeks.get(k); if (e.kind === 'deck.create') w.decks++; else if (e.kind === 'export') w.exports++; else if (e.kind === 'present') w.presentations++; else if (/^(text|element|table|chart|notes|image)\./.test(e.kind)) w.edits++; }
  const voice = { issues: count('voice.issue'), fixed: count('voice.fix') };
  const formats = {};
  for (const e of events) if (e.kind === 'export') { const f = parse(e.detail_json, {}).format || 'unknown'; formats[f] = (formats[f] || 0) + 1; }

  return { days, template: templateId || null, templates, totals, slides: slideRows, people: peopleRows, rewritten, weeks: [...weeks.values()].sort((a, b) => a.week.localeCompare(b.week)), voice, formats };
}

const csvCell = (v) => { const s = v == null ? '' : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
export async function insightsCsv(env, user, url) {
  if (!isAdmin(user)) throw forbidden('Insights are for template managers.');
  const days = Math.min(730, Math.max(1, Number(url.searchParams.get('days')) || 365));
  const since = new Date(Date.now() - days * 86400000).toISOString();
  const decks = (await env.DB.prepare(`SELECT d.*, t.name AS template_name, o.stage, o.amount, o.currency, o.crm_id, o.closed_at, o.note FROM decks d LEFT JOIN templates t ON t.id = d.template_id LEFT JOIN deck_outcomes o ON o.deck_id = d.id WHERE d.created_at >= ? ORDER BY d.created_at`).bind(since).all()).results;
  const ev = (await env.DB.prepare('SELECT deck_id, kind, detail_json FROM events WHERE at >= ? AND deck_id IS NOT NULL').bind(since).all()).results;
  const by = new Map();
  for (const e of ev) { if (!by.has(e.deck_id)) by.set(e.deck_id, []); by.get(e.deck_id).push(e); }
  const head = ['deck_id', 'title', 'owner', 'template', 'created_at', 'updated_at', 'exports', 'presentations', 'edits', 'slides_added', 'slides_removed', 'slides_shown', 'shown_slide_ids', 'stage', 'amount', 'currency', 'crm_id', 'closed_at'];
  const rows = [head.join(',')];
  for (const d of decks) {
    const list = by.get(d.id) || [];
    const shown = [...list].reverse().find((e) => e.kind === 'export' || e.kind === 'present');
    const sources = shown ? parse(shown.detail_json, {}).sources || [] : [];
    rows.push([d.id, d.title, d.owner_email, d.template_name, d.created_at, d.updated_at, list.filter((e) => e.kind === 'export').length, list.filter((e) => e.kind === 'present').length,
      list.filter((e) => /^(text|element|table|chart|notes|image)\./.test(e.kind)).length, list.filter((e) => e.kind === 'slide.add' || e.kind === 'slide.duplicate').length, list.filter((e) => e.kind === 'slide.remove').length,
      sources.length, sources.join(' '), d.stage || '', d.amount ?? '', d.currency || '', d.crm_id || '', d.closed_at || ''].map(csvCell).join(','));
  }
  return new Response(rows.join('\n'), { headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="deck-builder-insights-${new Date().toISOString().slice(0, 10)}.csv"`, 'cache-control': 'no-store' } });
}
