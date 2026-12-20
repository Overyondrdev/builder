// Analytics: every meaningful action is one row in `events` (who, which deck and template, what, which template slide,
// which element, a small JSON detail). Insights (src/insights.js) aggregate them; nothing here blocks a request.
import { now } from './model.js';

export const KINDS = new Set([
  'deck.create', 'deck.copy', 'deck.trash', 'deck.restore', 'deck.share', 'deck.outcome', 'export', 'present',
  'slide.add', 'slide.remove', 'slide.reorder', 'slide.skip', 'slide.unskip', 'slide.duplicate',
  'text.edit', 'element.move', 'element.resize', 'element.add', 'element.remove', 'image.insert', 'table.edit', 'chart.edit',
  'notes.edit', 'field.fill', 'profile.use', 'voice.issue', 'voice.fix', 'present.slide', 'open',
]);

export async function logEvent(env, e) {
  try {
    await env.DB.prepare('INSERT INTO events (at, email, deck_id, template_id, kind, slide_source, element, detail_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .bind(now(), e.email || null, e.deck_id || null, e.template_id || null, String(e.kind).slice(0, 40), e.slide_source || null, e.element || null, e.detail ? JSON.stringify(e.detail).slice(0, 4000) : null).run();
  } catch { /* analytics never break the request */ }
}

/** Events the browser sends in batches (presenting: time per slide; opening a deck). */
export async function logClientEvents(env, user, deckRow, list) {
  for (const ev of (Array.isArray(list) ? list.slice(0, 200) : [])) {
    const kind = String(ev.kind || '');
    if (!KINDS.has(kind)) continue;
    await logEvent(env, { email: user.email, deck_id: deckRow.id, template_id: deckRow.template_id, kind, slide_source: ev.slide ? String(ev.slide).slice(0, 40) : null, element: ev.element ? String(ev.element).slice(0, 40) : null, detail: ev.detail && typeof ev.detail === 'object' ? ev.detail : null });
  }
}
