// Brand voice checker: warns when slide copy drifts from the Yondr Brand Messaging Guide and suggests on-brand
// wording. Pure functions, no dependencies; used by the editor (live highlights) and the Worker (deck checks).
// The rules and approved figures live in voice-rules.js; docs/MODEL.md describes the deck shape.

import { RULES } from './voice-rules.js';

export { RULES, APPROVED_FIGURES, GUIDE } from './voice-rules.js';

export const WEIGHTS = { error: 12, warning: 5, tip: 1 };
const ORDER = { error: 0, warning: 1, tip: 2 };

function runRule(rule, text) {
  if (typeof rule.test === 'function') return rule.test(text) || [];
  const re = new RegExp(rule.test.source, rule.test.flags.includes('g') ? rule.test.flags : rule.test.flags + 'g');
  const out = [];
  let m;
  while ((m = re.exec(text))) {
    if (!m[0]) { re.lastIndex++; continue; }
    out.push({ start: m.index, end: m.index + m[0].length, match: m[0] });
  }
  return out;
}

function suggestionsFor(rule, hit, text) {
  const s = hit.suggestions ?? rule.suggestions;
  const list = typeof s === 'function' ? s(hit.match, text, hit.start) : s;
  return [...new Set((list || []).filter((x) => typeof x === 'string' && x !== hit.match))];
}

/**
 * Check one piece of text.
 * @param {string} text
 * @param {{ internal?: boolean }} [opts] internal: rep-only text (internal slides, speaker notes): skips the rules
 *   about language customers must not see.
 * @returns {Array<{ id, rule, severity, start, end, match, message, suggestions: string[], source }>}
 */
export function checkText(text, { internal = false } = {}) {
  if (typeof text !== 'string' || !text.trim()) return [];
  const issues = [];
  for (const rule of RULES) {
    if (internal && rule.customerOnly) continue;
    for (const hit of runRule(rule, text)) {
      const start = hit.start;
      const end = hit.end;
      if (rule.unless && rule.unless(text, start, end)) continue;
      const match = hit.match ?? text.slice(start, end);
      issues.push({
        id: `${rule.id}:${start}`,
        rule: rule.id,
        severity: rule.severity,
        start,
        end,
        match,
        message: hit.message || rule.message,
        suggestions: suggestionsFor(rule, { ...hit, match }, text),
        source: rule.source,
      });
    }
  }
  issues.sort((a, b) => a.start - b.start || ORDER[a.severity] - ORDER[b.severity]);
  // One issue per spot: drop a later issue of the same rule that overlaps an earlier one.
  return issues.filter((x, i) => !issues.slice(0, i).some((y) => y.rule === x.rule && x.start < y.end && y.start < x.end));
}

/** Replace the issue's span with a suggestion. If the text moved since the check, finds the nearest same match. */
export function applySuggestion(text, issue, suggestion) {
  if (typeof text !== 'string' || !issue) return text;
  let { start, end } = issue;
  if (text.slice(start, end) !== issue.match) {
    if (!issue.match) return text;
    let best = -1;
    for (let i = text.indexOf(issue.match); i >= 0; i = text.indexOf(issue.match, i + 1)) {
      if (best < 0 || Math.abs(i - start) < Math.abs(best - start)) best = i;
    }
    if (best < 0) return text;
    start = best;
    end = best + issue.match.length;
  }
  return text.slice(0, start) + (suggestion ?? '') + text.slice(end);
}

// Flatten a Text (MODEL.md) into one string with a map back to its paragraphs and runs. Field runs (customised
// values) are blanked with "_" so their placeholder text never trips a rule, and issues touching them are dropped.
function flatten(textObj) {
  let s = '';
  const segs = [];
  (textObj?.paras || []).forEach((p, pi) => {
    if (pi > 0) s += '\n';
    (p.runs || []).forEach((r, ri) => {
      if (r.br) { s += '\n'; return; }
      const t = typeof r.t === 'string' ? r.t : '';
      if (!t) return;
      segs.push({ start: s.length, end: s.length + t.length, para: pi, run: ri, field: Boolean(r.field) });
      s += r.field ? '_'.repeat(t.length) : t;
    });
  });
  return { s, segs };
}

function mapIssues(textObj, internal, base, extra) {
  const { s, segs } = flatten(textObj);
  const out = [];
  for (const issue of checkText(s, { internal })) {
    if (segs.some((g) => g.field && issue.start < g.end && g.start < issue.end)) continue;
    const seg = segs.find((g) => issue.start >= g.start && issue.start < g.end) || segs.find((g) => g.start >= issue.start);
    if (!seg) continue;
    out.push({
      ...base,
      path: { ...extra, para: seg.para, run: seg.run },
      ...issue,
      start: Math.max(0, issue.start - seg.start),
      end: Math.min(issue.end, seg.end) - seg.start,
      textStart: issue.start,
      textEnd: issue.end,
    });
  }
  return out;
}

/**
 * Check a whole deck (docs/MODEL.md). Speaker notes and internal slides are checked as internal text.
 * @returns {{ score: number, counts: { error, warning, tip }, issues: Array }}
 */
export function checkDeck(deck) {
  const issues = [];
  (deck?.slides || []).forEach((slide, slideIndex) => {
    const internal = Boolean(slide.internal);
    const base = { slideId: slide.id, slideIndex };
    for (const el of slide.elements || []) {
      const b = { ...base, elementId: el.id };
      if (el.type === 'table') {
        (el.rows || []).forEach((row, ri) => {
          (row.cells || []).forEach((cell, ci) => {
            if (cell && !cell.hidden && cell.text) issues.push(...mapIssues(cell.text, internal, b, { row: ri, col: ci }));
          });
        });
      } else if (el.text) {
        issues.push(...mapIssues(el.text, internal, b, {}));
      }
    }
    if (typeof slide.notes === 'string' && slide.notes.trim()) {
      for (const issue of checkText(slide.notes, { internal: true })) {
        issues.push({ ...base, elementId: null, path: 'notes', ...issue });
      }
    }
  });
  const counts = { error: 0, warning: 0, tip: 0 };
  for (const i of issues) counts[i.severity]++;
  const penalty = counts.error * WEIGHTS.error + counts.warning * WEIGHTS.warning + counts.tip * WEIGHTS.tip;
  return { score: Math.max(0, Math.round(100 - penalty)), counts, issues };
}
