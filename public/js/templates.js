// Templates: the list (everyone sees published ones), uploading a PowerPoint (template managers), and reviewing a
// template: the customisable areas found in it (rename, change type, merge duplicates, unmark), which slides are
// rep-only or optional, then publishing.
import { ICON, api, closeX, confirmDialog, fmtAgo, go, html, isAdmin, loadFonts, mediaUrl, openDialog, plural, render, showError, state, toast } from './core.js';
import { thumbHtml } from './thumbs.js';
import { orderFields } from './fields-ui.js';

export async function renderTemplates(main) {
  render(main, html`<div class="page"><h1>Templates</h1><div class="skel"></div></div>`);
  try {
    const { templates } = await api('templates');
    state.templates = templates;
    const page = main.querySelector('.page');
    const status = { draft: 'Draft (only template managers see it)', published: 'Published', archived: 'Archived' };
    render(page, html`<header class="page-head"><div><p class="eyebrow">Deck Builder</p><h1>Templates</h1>
        <p class="lede">Each template is a Yondr deck people start from. Its design is locked; the areas marked for customising are filled for each audience.</p></div>
        ${isAdmin() ? html`<a class="btn primary" href="/templates/new" data-link>${ICON.plus} Upload a deck</a>` : ''}</header>
      ${templates.length ? html`<ul class="tpl-grid">${templates.map((t) => html`<li><a class="tpl-card" href="${isAdmin() ? `/templates/${t.id}` : `/new?template=${t.id}`}" data-link>
        <span class="deck-thumb" data-tthumb="${t.id}"><span class="thumb-ph"></span></span><strong>${t.name}</strong>
        <span class="muted sm">${plural(t.slide_count, 'slide')} · ${plural(t.field_count, 'area')} to customise · ${plural(t.decks, 'deck')}</span>
        ${isAdmin() ? html`<span class="tag${t.status === 'published' ? ' ok' : ''}">${t.conversion === 'pending' ? 'Being made editable from its PDF' : status[t.status]}</span>` : ''}</a></li>`)}</ul>` : html`<div class="empty"><h2>No templates yet</h2>${isAdmin() ? html`<p><a href="/templates/new" data-link>Upload your first deck</a> as a PowerPoint file.</p>` : html`<p>A template manager will add them.</p>`}</div>`}`);
    for (const el of page.querySelectorAll('[data-tthumb]')) api(`templates/${el.dataset.tthumb}`, { quiet: true }).then((r) => { const s = r.deck.slides.find((x) => !x.internal && !x.skip) || r.deck.slides[0]; if (s) render(el, thumbHtml(s, r.deck)); }).catch(() => {});
  } catch (e) { showError(e); }
}

export async function renderUpload(main) {
  if (!isAdmin()) { render(main, html`<div class="page"><h1>Templates</h1><p>Only template managers can upload decks.</p></div>`); return; }
  render(main, html`<div class="page narrow"><p class="eyebrow"><a href="/templates" data-link>Templates</a></p><h1>Upload a deck</h1>
    <p class="lede">Upload the master deck as a PowerPoint file (.pptx) or a PDF. A PowerPoint becomes a template straight away. A PDF has no text boxes, so it is made editable first: each slide’s design becomes a locked layer and its text becomes editable boxes in the same places. You’ll find it here to review when it’s ready.</p>
    <ul class="checklist"><li>Mark every area that must be customised with brackets, for example <code>[School Name]</code>, <code>[State Name]</code> or <code>[District Name 1]</code>, or with <code>INSERT XX: what to add</code>. Photo slots are boxes that say <code>INSERT XX photo: …</code>.</li>
      <li>Rep-only slides (guides, section dividers) say <code>DO NOT PRESENT</code> or <code>DELETE BEFORE PRESENTING</code>. Hidden slides become optional slides people can switch on.</li>
      <li>Speaker notes come with each slide.</li></ul>
    <label class="drop" data-drop><input type="file" accept=".pptx,.pdf,application/pdf,application/vnd.openxmlformats-officedocument.presentationml.presentation" data-file /><strong>Choose the .pptx or .pdf file</strong><span class="muted sm">or drop it here</span></label>
    <p data-progress role="status" class="sm"></p></div>`);
  const input = main.querySelector('[data-file]');
  const drop = main.querySelector('[data-drop]');
  const progress = main.querySelector('[data-progress]');
  const handle = async (file) => {
    if (!file) return;
    if (/\.pdf$/i.test(file.name)) {
      if (file.size > 95 * 1024 * 1024) { showError(new Error('That PDF is larger than 95 MB. Export it with smaller images and try again.')); return; }
      try {
        progress.textContent = `Uploading ${Math.round(file.size / 1048576)} MB…`;
        const name = file.name.replace(/\.pdf$/i, '').replace(/[_]+/g, ' ').trim();
        await api(`templates/source?name=${encodeURIComponent(name)}&file=${encodeURIComponent(file.name)}`, { method: 'POST', raw: file, headers: { 'content-type': 'application/pdf' } });
        toast('Uploaded. It will appear in Templates as soon as it has been made editable.', { ms: 8000 });
        go('/templates', { replace: true });
      } catch (e) { progress.textContent = ''; showError(e); }
      return;
    }
    if (!/\.pptx$/i.test(file.name)) { showError(new Error('Choose a PowerPoint (.pptx) or PDF file.')); return; }
    try {
      progress.textContent = 'Reading the slides…';
      const { importPptx } = await import('./shared/pptx-import.js');
      const { deck, mediaBytes } = await importPptx(new Uint8Array(await file.arrayBuffer()));
      // Upload pictures, replacing the importer's ids with stored ids.
      const ids = Object.keys(mediaBytes);
      const map = {};
      for (let i = 0; i < ids.length; i++) {
        progress.textContent = `Uploading pictures ${i + 1} of ${ids.length}…`;
        const m = deck.media[ids[i]];
        const r = await api(`media?w=${m.w}&h=${m.h}&source=template`, { method: 'POST', raw: mediaBytes[ids[i]], headers: { 'content-type': m.mime } });
        map[ids[i]] = r.id;
      }
      remapMedia(deck, map);
      progress.textContent = 'Saving the template…';
      const name = file.name.replace(/\.pptx$/i, '').replace(/[_]+/g, ' ').trim();
      const r = await api('templates', { method: 'POST', body: { name, deck, source_name: file.name } });
      toast(`Imported ${plural(deck.slides.length, 'slide')} and found ${plural(deck.fields.length, 'area')} to customise. Review them, then publish.`, { ms: 8000 });
      go(`/templates/${r.id}`, { replace: true });
    } catch (e) { progress.textContent = ''; showError(e); }
  };
  input.addEventListener('change', () => handle(input.files[0]));
  drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('over'); });
  drop.addEventListener('dragleave', () => drop.classList.remove('over'));
  drop.addEventListener('drop', (e) => { e.preventDefault(); drop.classList.remove('over'); handle(e.dataTransfer.files[0]); });
}

export function remapMedia(deck, map) {
  const fix = (id) => map[id] || id;
  const media = {};
  for (const [k, v] of Object.entries(deck.media)) media[fix(k)] = v;
  deck.media = media;
  for (const s of deck.slides) {
    if (s.bg?.image) s.bg.image.media = fix(s.bg.image.media);
    for (const el of s.elements) if (el.type === 'image' && el.media) el.media = fix(el.media);
  }
}

export async function renderTemplate(main, id) {
  if (!isAdmin()) { go(`/new?template=${id}`, { replace: true }); return; }
  render(main, html`<div class="page"><h1>Template</h1><div class="skel"></div></div>`);
  let t, deck;
  try { ({ template: t, deck } = await api(`templates/${id}`)); } catch (e) {
    if (e.data && e.data.pending) { render(main.querySelector('.page'), html`<p class="eyebrow"><a href="/templates" data-link>Templates</a></p><h1>Being made editable</h1><p class="lede">This deck was uploaded as a PDF. Each slide’s design is being turned into a locked layer, with its text as editable boxes in the same places. It will be ready here to review and publish.</p>`); return; }
    showError(e); return;
  }
  await loadFonts(deck);
  const page = main.querySelector('.page');
  let sel = deck.slides.findIndex((s) => !s.internal) || 0;
  const draw = () => {
    const fields = orderFields(deck.fields, deck);
    render(page, html`<p class="eyebrow"><a href="/templates" data-link>Templates</a></p>
      <header class="page-head"><div><h1><span data-name>${t.name}</span> <button type="button" class="icon-btn" data-rename aria-label="Rename">✎</button></h1>
        <p class="muted">${t.status === 'published' ? html`<span class="tag ok">Published</span>` : t.status === 'archived' ? html`<span class="tag">Archived</span>` : html`<span class="tag">Draft</span> only template managers see it`} · version ${t.version} · updated ${fmtAgo(t.updated_at)}</p></div>
        <div class="row">${t.status !== 'published' ? html`<button type="button" class="btn primary" data-status="published">Publish</button>` : html`<button type="button" class="btn" data-status="draft">Unpublish</button>`}
          <a class="btn" href="/new?template=${id}" data-link>Try it: new deck</a>${t.status !== 'archived' ? html`<button type="button" class="btn ghost" data-status="archived">Archive</button>` : ''}</div></header>
      <label class="field"><span>Description (shown when people pick a template)</span><input class="input" data-desc value="${t.description || ''}" maxlength="300" /></label>
      <div class="tpl-review">
        <section><h2 class="h2">Areas to customise (${fields.length})</h2>
          <p class="muted sm">Found from brackets and “INSERT XX” notes. Rename them so they read well, set photos and logos, merge two that mean the same thing (e.g. “State” and “State Name”), or unmark one that shouldn’t be filled.</p>
          <ol class="fld-admin">${fields.map((f) => html`<li data-key="${f.key}"><input class="input sm" data-label="${f.key}" value="${f.label}" aria-label="Label for ${f.label}" />
            <select class="input sm" data-type="${f.key}" aria-label="Kind"><option value="text" ${f.type === 'text' ? 'selected' : ''}>Text</option><option value="image" ${f.type === 'image' ? 'selected' : ''}>Photo</option><option value="logo" ${f.type === 'logo' ? 'selected' : ''}>Logo</option></select>
            <button type="button" class="btn sm ghost" data-merge="${f.key}">Merge…</button><button type="button" class="btn sm ghost" data-unmark="${f.key}">Unmark</button>
            ${f.slide != null ? html`<button type="button" class="link sm" data-show="${f.slide}">slide ${f.slide + 1}</button>` : ''}<span class="muted xs">${f.sample}</span></li>`)}</ol></section>
        <section><h2 class="h2">Slides</h2><p class="muted sm">Rep-only slides are never presented or exported. Optional slides start skipped; people can switch them on.</p>
          <div class="tpl-prev deck-thumb big">${thumbHtml(deck.slides[sel], deck, {}, { markFields: true })}</div>
          <ol class="tpl-slides">${deck.slides.map((s, i) => html`<li class="${i === sel ? 'is-cur' : ''}"><button type="button" class="tpl-sthumb" data-sel="${i}" aria-label="Slide ${i + 1}: ${s.name}">${thumbHtml(s, deck)}</button>
            <span class="sm">${i + 1}. ${s.name}</span>
            <select class="input sm" data-kind="${s.id}" aria-label="Slide ${i + 1} kind"><option value="normal" ${!s.internal && !s.skip ? 'selected' : ''}>In every deck</option><option value="skip" ${s.skip ? 'selected' : ''}>Optional (starts skipped)</option><option value="internal" ${s.internal ? 'selected' : ''}>Rep only</option></select></li>`)}</ol></section>
      </div>`);
  };
  draw();
  const save = async (patch, msg) => {
    try { const r = await api(`templates/${id}`, { method: 'PUT', body: patch }); t.version = r.version; ({ template: t, deck } = await api(`templates/${id}`)); draw(); if (msg) toast(msg); } catch (e) { showError(e); }
  };
  page.addEventListener('change', async (e) => {
    const d = e.target.dataset;
    if (d.label) { deck.fields.find((f) => f.key === d.label).label = e.target.value.trim() || d.label; await save({ fields: deck.fields }, 'Saved.'); }
    if (d.type) { deck.fields.find((f) => f.key === d.type).type = e.target.value; await save({ fields: deck.fields }, 'Saved.'); }
    if (d.kind) { const v = e.target.value; await save({ slides: { [d.kind]: { internal: v === 'internal', skip: v === 'skip' } } }, 'Saved.'); }
    if ('desc' in d) await save({ description: e.target.value });
  });
  page.addEventListener('click', async (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    const d = b.dataset;
    try {
      if (d.sel != null) { sel = Number(d.sel); draw(); return; }
      if (d.show != null) { sel = Number(d.show); draw(); page.querySelector('.tpl-prev')?.scrollIntoView({ block: 'nearest' }); return; }
      if ('rename' in d) { const { promptDialog } = await import('./core.js'); const name = await promptDialog('Rename template', 'Name', t.name); if (name) await save({ name }); return; }
      if (d.status) {
        if (d.status === 'published' && !(await confirmDialog('Publish this template?', `Everyone at Yondr will be able to start decks from it. ${plural(deck.fields.length, 'area')} will need filling in each deck.`, { ok: 'Publish' }))) return;
        await api(`templates/${id}/status`, { method: 'POST', body: { status: d.status } });
        t.status = d.status; draw(); toast(d.status === 'published' ? 'Published.' : 'Saved.');
        return;
      }
      if (d.unmark) {
        if (!(await confirmDialog('Unmark this area?', 'Its text stays on the slide as normal text and won’t need filling.', { ok: 'Unmark' }))) return;
        const key = d.unmark;
        const visit = (text) => text?.paras?.forEach((p) => p.runs.forEach((r) => { if (r.field === key) delete r.field; }));
        deck.slides.forEach((s) => s.elements.forEach((el) => { visit(el.text); el.rows?.forEach((r) => r.cells.forEach((c) => visit(c.text))); }));
        deck.fields = deck.fields.filter((f) => f.key !== key);
        await save({ deck }, 'Unmarked.');
        return;
      }
      if (d.merge) {
        const from = deck.fields.find((f) => f.key === d.merge);
        const { dlg, close } = openDialog(html`<form class="dlg" data-mf><header class="dlg-head"><h2 id="mg-h">Merge “${from.label}” into…</h2>${closeX}</header>
          <p class="muted sm">Both places will then show the same value.</p><select class="input" name="to">${deck.fields.filter((f) => f.key !== from.key).map((f) => html`<option value="${f.key}">${f.label}</option>`)}</select>
          <footer class="dlg-foot"><button type="button" class="btn" data-close>Cancel</button><button class="btn primary">Merge</button></footer></form>`, { labelledBy: 'mg-h' });
        dlg.querySelector('[data-mf]').addEventListener('submit', async (ev) => { ev.preventDefault(); const to = ev.target.to.value; close(); await save({ merge: { [from.key]: to } }, 'Merged.'); });
      }
    } catch (err) { showError(err); }
  });
  void mediaUrl;
}
