// Start a new deck: pick a template, then fill its customisable areas now (typed, or from a saved profile) or later.
import { ICON, api, go, html, isAdmin, plural, render, showError, state } from './core.js';
import { fieldSlides, fieldsForm, keyFields } from './fields-ui.js';
import { thumbHtml } from './thumbs.js';

export async function renderNewDeck(main) {
  const sp = new URLSearchParams(location.search);
  const tid = sp.get('template');
  render(main, html`<div class="page narrow"><p class="eyebrow"><a href="/" data-link>Decks</a></p><h1>New deck</h1><div class="skel"></div></div>`);
  try {
    if (!tid) {
      const { templates } = await api('templates');
      const list = templates.filter((t) => t.status === 'published');
      render(main.querySelector('.page'), html`<p class="eyebrow"><a href="/" data-link>Decks</a></p><h1>New deck</h1>
        <p class="lede">Choose the template to start from.</p>
        ${list.length ? html`<ul class="tpl-grid">${list.map((t) => html`<li><a class="tpl-card" href="/new?template=${t.id}" data-link><span class="deck-thumb" data-tthumb="${t.id}"><span class="thumb-ph"></span></span><strong>${t.name}</strong><span class="muted sm">${t.description || `${plural(t.slide_count, 'slide')}`}</span></a></li>`)}</ul>`
          : isAdmin() ? html`<div class="empty"><h2>No templates yet</h2>
              ${templates.some((t) => t.conversion === 'pending') ? html`<p>Your uploaded deck is being made editable. It appears here once it’s ready and published.</p><p><a class="btn" href="/templates" data-link>See templates</a></p>`
                : templates.some((t) => t.status === 'draft') ? html`<p>A template is ready to review. Publish it and it appears here for everyone.</p><p><a class="btn primary" href="/templates" data-link>Review templates</a></p>`
                : html`<p>Every deck starts from a template. Upload the master deck (PowerPoint or PDF) and it appears here once it’s published.</p><p><a class="btn primary" href="/templates/new" data-link>Upload the first template</a></p>`}</div>`
          : html`<div class="empty"><h2>No templates yet</h2><p>Every deck starts from a Yondr template. The marketing team is adding the first one; you’ll be able to start a deck here as soon as it’s published.</p></div>`}`);
      for (const el of main.querySelectorAll('[data-tthumb]')) api(`templates/${el.dataset.tthumb}`).then((r) => { const s = r.deck.slides.find((x) => !x.internal && !x.skip); if (s) render(el, thumbHtml(s, r.deck)); }).catch(() => {});
      return;
    }
    const [{ template, deck }, { profiles }] = await Promise.all([api(`templates/${tid}`), api('profiles')]);
    state.profiles = profiles;
    const where = fieldSlides(deck);
    const used = new Set(where.keys());
    const key = new Set(keyFields(deck));
    const rest = [...used].filter((k) => !key.has(k));
    const restSlides = new Set(rest.flatMap((k) => where.get(k)));
    const first = deck.slides.find((s) => !s.internal && !s.skip);
    const page = main.querySelector('.page');
    render(page, html`<p class="eyebrow"><a href="/" data-link>Decks</a> / <a href="/new" data-link>New deck</a></p>
      <h1>${template.name}</h1>
      <div class="new-grid">
        <div>
          <h2 class="h2">Who is this deck for?</h2>
          <p class="lede">${key.size ? html`Just the basics now. They fill every slide that uses them.` : html`This template needs nothing up front.`}</p>
          <form data-fields class="fields-form"></form>
          ${rest.length ? html`<p class="muted sm">The ${plural(rest.length, 'other detail')} ${rest.length === 1 ? 'sits' : 'sit'} on ${plural(restSlides.size, 'slide')}. You’ll fill ${rest.length === 1 ? 'it' : 'them'} right on those slides, or leave out slides you won’t use.</p>` : ''}
          <details class="more-opts"><summary>Deck name</summary><label class="field"><span class="sr-only">Deck name</span><input class="input" data-title value="${template.name}" maxlength="140" /></label></details>
          <div class="sticky-actions"><button type="button" class="btn primary lg" data-create>Start my deck</button>${key.size ? html`<button type="button" class="btn ghost" data-skip-start>Skip for now</button>` : ''}<a href="/" data-link class="btn ghost">Cancel</a></div>
        </div>
        <aside class="new-preview"><div class="deck-thumb big" data-preview></div><p class="muted sm">Preview of the first slide. Yellow marks an area still to fill.</p></aside>
      </div>`);
    const titleEl = page.querySelector('[data-title]');
    let titleTouched = false;
    titleEl.addEventListener('input', () => { titleTouched = true; });
    const preview = page.querySelector('[data-preview]');
    const paint = (values) => { if (first) render(preview, thumbHtml(first, deck, values, { markFields: true })); };
    const form = fieldsForm(page.querySelector('[data-fields]'), {
      fields: deck.fields, deck, values: {}, profiles, usedKeys: used, only: key, showProfiles: key.size > 0 && profiles.length > 0,
      onChange: (values) => {
        paint(values);
        if (!titleTouched) { const who = values.school_district_name || values.school || values.district_name_1; titleEl.value = who ? `${template.name} · ${who}` : template.name; }
      },
      onProfile: (p) => { form._profile = p.id; },
    });
    paint({});
    const start = async (e, values) => {
      e.target.disabled = true;
      try {
        const r = await api('decks', { method: 'POST', body: { template_id: tid, title: titleEl.value, values, profile_id: form._profile || null } });
        go(`/decks/${r.id}`, { replace: true });
      } catch (err) { e.target.disabled = false; showError(err); }
    };
    page.querySelector('[data-create]').addEventListener('click', (e) => start(e, form.values()));
    page.querySelector('[data-skip-start]')?.addEventListener('click', (e) => start(e, {}));
  } catch (e) { showError(e); }
}
