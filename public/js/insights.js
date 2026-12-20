// Insights (template managers and owners): usage, which slides are kept, skipped, rewritten, added and presented
// longest, who is using the tool, and once outcomes are recorded, which slides show up in decks that win.
import { api, fmtAgo, fmtNum, html, isAdmin, nameOf, render, showError } from './core.js';

export async function renderInsights(main) {
  if (!isAdmin()) { render(main, html`<div class="page"><h1>Insights</h1><p>Insights are for template managers.</p></div>`); return; }
  const sp = new URLSearchParams(location.search);
  const template = sp.get('template') || '';
  const days = sp.get('days') || '90';
  render(main, html`<div class="page wide"><h1>Insights</h1><div class="skel"></div></div>`);
  let d;
  try { d = await api(`insights?template=${encodeURIComponent(template)}&days=${days}`); } catch (e) { showError(e); return; }
  const page = main.querySelector('.page');
  const max = (k) => Math.max(1, ...d.slides.map((s) => s[k] || 0));
  const bar = (v, m) => html`<span class="ibar"><span data-w="${Math.round(((v || 0) / m) * 100)}%"></span></span>`;
  const T = d.totals;
  render(page, html`<header class="page-head"><div><p class="eyebrow">Deck Builder</p><h1>Insights</h1><p class="lede">What people do with each template, and, once they record outcomes, what shows up in decks that win.</p></div>
      <a class="btn" href="/api/insights.csv?days=${Math.max(Number(days), 365)}" download>Download CSV (one row per deck)</a></header>
    <div class="fbar" role="group" aria-label="Filter insights">
      <div class="fgroup"><label class="flabel" for="in-tpl">Template</label><select class="input${template ? ' set' : ''}" id="in-tpl" data-tpl><option value="">All templates</option>${d.templates.map((t) => html`<option value="${t.id}" ${t.id === template ? 'selected' : ''}>${t.name}</option>`)}</select></div>
      <div class="fgroup"><span class="flabel" id="in-per">Period</span><div class="chips" role="group" aria-labelledby="in-per">${[['30', '30 days'], ['90', '90 days'], ['365', 'A year'], ['730', 'Two years']].map(([v, l]) => html`<button type="button" class="fchip" data-days="${v}" aria-pressed="${String(v === days)}">${l}</button>`)}</div></div>
      <span class="fspacer"></span>
      ${template || days !== '90' ? html`<button type="button" class="link" data-clear>Clear filters</button>` : ''}
      <span class="fcount" aria-live="polite">${T.decks === 1 ? '1 deck' : `${fmtNum(T.decks)} decks`} in this view</span>
    </div>
    <ul class="kpis">${[['Decks made', T.decks], ['People', T.people], ['Edits', T.edits], ['Exports', T.exports], ['Presentations', T.presentations], ['Copies', T.copies], ['Won', T.won], ['Lost', T.lost]].map(([l, v]) => html`<li><strong>${fmtNum(v)}</strong><span>${l}</span></li>`)}</ul>
    ${T.won + T.lost ? html`<p class="sm">Recorded outcomes: <strong>${T.won}</strong> won, <strong>${T.lost}</strong> lost${T.won_amount ? html` · ${fmtNum(T.won_amount)} won in total` : ''}. Win rate per slide compares decks that included the slide when last exported or presented.</p>`
      : html`<p class="muted sm">No outcomes recorded yet. Reps record won or lost (with their CRM opportunity ID) from a deck’s ⋯ menu; then the win rate per slide appears here, and the CSV can be matched to sales data.</p>`}
    <h2 class="h2">Slides</h2>
    <div class="tbl-wrap" tabindex="0" role="region" aria-label="Slides table"><table class="itable"><thead><tr><th scope="col">#</th><th scope="col">Slide</th><th scope="col">Edits</th><th scope="col">Skipped</th><th scope="col">Removed</th><th scope="col">Added again</th><th scope="col">Avg time presented</th><th scope="col">In exports</th><th scope="col">Win rate</th></tr></thead>
      <tbody>${d.slides.length ? d.slides.map((s) => html`<tr><td>${s.index ?? '–'}</td><td>${s.name}${!template && s.template ? html` <span class="muted xs">${s.template}</span>` : ''}</td>
        <td>${bar(s.edits, max('edits'))} ${s.edits}</td><td>${s.skipped}</td><td>${s.removed}</td><td>${s.added}</td><td>${s.avg_present_s != null ? `${s.avg_present_s}s` : '–'}</td><td>${s.in_exports}</td>
        <td>${s.win_rate != null ? html`${bar(s.win_rate, 100)} ${s.win_rate}% <span class="muted xs">(${s.won_with}/${s.won_with + s.lost_with})</span>` : '–'}</td></tr>`) : html`<tr><td colspan="9" class="muted">No activity yet.</td></tr>`}</tbody></table></div>
    <div class="two">
      <section><h2 class="h2">Most rewritten text</h2>${d.rewritten.length ? html`<ol class="plain">${d.rewritten.map((r) => html`<li>${r.slide} <span class="muted sm">· ${r.edits} edits</span></li>`)}</ol>` : html`<p class="muted">Nothing yet.</p>`}
        <p class="muted sm">Text people change most often is a sign the template’s wording doesn’t fit the field.</p></section>
      <section><h2 class="h2">Brand voice</h2><p>${d.voice.issues} issues flagged · ${d.voice.fixed} fixed with a suggestion</p>
        <h2 class="h2">Export formats</h2><ul class="plain">${Object.entries(d.formats).map(([f, n]) => html`<li>${f}: ${n}</li>`)}</ul></section>
    </div>
    <h2 class="h2">Activity by week</h2><div class="tbl-wrap" tabindex="0" role="region" aria-label="Activity by week"><table class="itable"><thead><tr><th scope="col">Week of</th><th scope="col">Decks</th><th scope="col">Edits</th><th scope="col">Exports</th><th scope="col">Presentations</th></tr></thead>
      <tbody>${d.weeks.map((w) => html`<tr><td>${w.week}</td><td>${w.decks}</td><td>${w.edits}</td><td>${w.exports}</td><td>${w.presentations}</td></tr>`)}</tbody></table></div>
    <h2 class="h2">People</h2><div class="tbl-wrap" tabindex="0" role="region" aria-label="People"><table class="itable"><thead><tr><th scope="col">Person</th><th scope="col">Decks</th><th scope="col">Edits</th><th scope="col">Exports</th><th scope="col">Presentations</th><th scope="col">Last active</th></tr></thead>
      <tbody>${d.people.map((p) => html`<tr><td>${nameOf(p.email)} <span class="muted xs">${p.email}</span></td><td>${p.decks}</td><td>${p.edits}</td><td>${p.exports}</td><td>${p.presentations}</td><td>${fmtAgo(p.last)}</td></tr>`)}</tbody></table></div>`);
  const go = (t, dd) => { history.replaceState(null, '', `/insights?template=${encodeURIComponent(t)}&days=${dd}`); renderInsights(main); };
  page.querySelector('[data-tpl]').addEventListener('change', (e) => go(e.target.value, days));
  page.querySelectorAll('[data-days]').forEach((b) => b.addEventListener('click', () => go(template, b.dataset.days)));
  page.querySelector('[data-clear]')?.addEventListener('click', () => go('', '90'));
}
