// Home: your decks, decks shared with you, and the templates to start a new one from.
import { ICON, api, avatar, confirmDialog, fmtAgo, go, html, nameOf, plural, render, showError, state, toast } from './core.js';
import { thumbHtml } from './thumbs.js';

export async function renderHome(main) {
  render(main, html`<div class="page"><header class="page-head"><div><p class="eyebrow">Deck Builder</p><h1>Your decks</h1></div>
    <a class="btn primary" href="/new" data-link>${ICON.plus} New deck</a></header><div class="skel" aria-hidden="true"></div></div>`);
  let data, templates;
  try { [data, templates] = await Promise.all([api('decks'), api('templates')]); } catch (e) { showError(e); return; }
  state.templates = templates.templates;
  const page = main.querySelector('.page');
  const live = data.mine.filter((d) => !d.trashed_at);
  const trashed = data.mine.filter((d) => d.trashed_at);
  const card = (d) => html`<li class="deck-card">
    <a class="deck-thumb" href="/decks/${d.id}" data-link aria-label="Open ${d.title}" data-thumb="${d.id}"><span class="thumb-ph"></span></a>
    <div class="deck-meta"><a class="deck-title" href="/decks/${d.id}" data-link>${d.title}</a>
      <p class="muted sm">${d.template_name || 'Deck'} · edited ${fmtAgo(d.updated_at)}${d.updated_by && d.updated_by !== state.me.email ? ` by ${nameOf(d.updated_by).split(' ')[0]}` : ''}</p>
      <p class="deck-people">${d.role !== 'owner' ? html`<span class="tag">${d.role === 'edit' ? 'Can edit' : 'View only'}</span> ${avatar(d.owner, 'xs')} <span class="sm">${nameOf(d.owner)}</span>` : d.shares.length ? html`${d.shares.slice(0, 4).map((s) => avatar(s.email, 'xs'))}<span class="sm muted">Shared with ${plural(d.shares.length, 'person', 'people')}</span>` : html`<span class="sm muted">Only you</span>`}</p>
    </div>
    <div class="deck-actions">
      ${d.role !== 'owner' ? html`<button type="button" class="btn sm" data-copy="${d.id}">${ICON.copy} Make a copy</button>` : html`<button type="button" class="icon-btn" data-trash="${d.id}" aria-label="Move ${d.title} to the trash" title="Move to trash">${ICON.trash}</button>`}
    </div></li>`;
  render(page, html`<header class="page-head"><div><p class="eyebrow">Deck Builder</p><h1>Your decks</h1>
      <p class="lede">Start from a Yondr template, make it fit your audience, then present or export it. The design stays on brand.</p></div>
    <a class="btn primary" href="/new" data-link>${ICON.plus} New deck</a></header>
    ${live.length ? html`<ul class="deck-grid">${live.map(card)}</ul>` : html`<div class="empty"><h2>No decks yet</h2><p>Pick a template below to make your first one. It takes a minute.</p></div>`}
    ${data.shared.length ? html`<h2 class="h2">Shared with you</h2><ul class="deck-grid">${data.shared.map(card)}</ul>` : ''}
    <h2 class="h2">Start from a template</h2>
    ${state.templates.filter((t) => t.status === 'published').length ? html`<ul class="tpl-grid">${state.templates.filter((t) => t.status === 'published').map((t) => html`<li><a class="tpl-card" href="/new?template=${t.id}" data-link>
      <span class="deck-thumb" data-tthumb="${t.id}"><span class="thumb-ph"></span></span><strong>${t.name}</strong><span class="muted sm">${plural(t.slide_count, 'slide')} · ${plural(t.field_count, 'area')} to customise</span></a></li>`)}</ul>`
      : html`<p class="muted">No templates are published yet.${state.me.role !== 'member' ? html` <a href="/templates/new" data-link>Upload one</a>.` : ' A template manager will add them soon.'}</p>`}
    ${trashed.length ? html`<details class="trash"><summary>Trash (${trashed.length})</summary><ul class="plain">${trashed.map((d) => html`<li>${d.title} <button type="button" class="link" data-restore="${d.id}">Restore</button></li>`)}</ul></details>` : ''}`);

  // Thumbnails: first shown slide of each deck / template (loaded lazily).
  const io = new IntersectionObserver((entries) => {
    for (const en of entries) {
      if (!en.isIntersecting) continue;
      io.unobserve(en.target);
      const el = en.target;
      const p = el.dataset.thumb ? api(`decks/${el.dataset.thumb}`).then((r) => ({ deck: r.deck, values: r.values })) : api(`templates/${el.dataset.tthumb}`).then((r) => ({ deck: r.deck, values: {} }));
      p.then(({ deck, values }) => { const s = deck.slides.find((x) => !x.internal && !x.skip) || deck.slides[0]; if (s) render(el, thumbHtml(s, deck, values)); }).catch(() => {});
    }
  }, { rootMargin: '200px' });
  page.querySelectorAll('[data-thumb],[data-tthumb]').forEach((el) => io.observe(el));

  page.addEventListener('click', async (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    try {
      if (b.dataset.copy) { const r = await api(`decks/${b.dataset.copy}/copy`, { method: 'POST', body: {} }); toast('Copied. This one is yours to edit.'); go(`/decks/${r.id}`); }
      if (b.dataset.trash) { if (!(await confirmDialog('Move to the trash?', 'You can restore it from the trash at the bottom of this page.', { ok: 'Move to trash', danger: true }))) return; await api(`decks/${b.dataset.trash}/trash`, { method: 'POST', body: {} }); renderHome(main); }
      if (b.dataset.restore) { await api(`decks/${b.dataset.restore}/restore`, { method: 'POST', body: {} }); renderHome(main); }
    } catch (err) { showError(err); }
  });
  return () => io.disconnect();
}
