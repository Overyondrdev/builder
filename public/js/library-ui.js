// The picture picker: published photos from the Yondr Asset Library, searchable. The chosen picture is copied into the
// Deck Builder (so the deck never changes when the library does). Returns { id, w, h } or null.
import { api, closeX, debounce, html, openDialog, render, showError } from './core.js';

export function pickPicture({ title = 'Choose a picture', type = 'photo' } = {}) {
  return new Promise((resolve) => {
    let chosen = null;
    const { dlg, close } = openDialog(html`<div class="dlg lib-dlg"><header class="dlg-head"><h2 id="lib-h">${title}</h2>${closeX}</header>
      <p class="muted sm">From the Yondr Asset Library. More pictures are added there over time.</p>
      <div class="lib-bar"><input class="input" type="search" placeholder="Search pictures (e.g. classroom, students, concert)" aria-label="Search pictures" data-q />
        <select class="input sm" data-type aria-label="Kind"><option value="photo">Photos</option><option value="logo">Logos and icons</option><option value="all">Everything</option></select></div>
      <div class="lib-grid" data-grid role="listbox" aria-label="Pictures"><p class="muted">Loading the library…</p></div></div>`, { wide: true, labelledBy: 'lib-h' });
    const grid = dlg.querySelector('[data-grid]');
    const typeSel = dlg.querySelector('[data-type]');
    typeSel.value = type;
    const load = async () => {
      try {
        const r = await api(`library?q=${encodeURIComponent(dlg.querySelector('[data-q]').value)}&type=${typeSel.value}`);
        if (!r.items.length) { render(grid, html`<p class="muted">No pictures match. Try another word, or ask the brand team to add one to the <a href="${r.library}" target="_blank" rel="noopener">Asset Library</a>.</p>`); return; }
        render(grid, html`${r.items.map((it) => html`<button type="button" class="lib-item" role="option" data-id="${it.id}" data-w="" title="${it.title}">
          <img src="${it.thumb}" alt="" loading="lazy" /><span>${it.title}</span>${it.minors ? html`<span class="tag sm">Students</span>` : ''}</button>`)}`);
        grid._items = r.items;
      } catch (e) { render(grid, html`<p class="err">${e.message}</p>`); }
    };
    dlg.querySelector('[data-q]').addEventListener('input', debounce(load, 250));
    typeSel.addEventListener('change', load);
    grid.addEventListener('click', async (e) => {
      const b = e.target.closest('[data-id]');
      if (!b) return;
      const it = grid._items.find((x) => x.id === b.dataset.id);
      b.classList.add('busy');
      try {
        const img = b.querySelector('img');
        chosen = await api('library/import', { method: 'POST', body: { asset_id: it.id, w: it.w || img.naturalWidth, h: it.h || img.naturalHeight } });
        if (!chosen.w) { const d = await new Promise((res) => { const i = new Image(); i.onload = () => res({ w: i.naturalWidth, h: i.naturalHeight }); i.onerror = () => res({ w: 0, h: 0 }); i.src = `/api/media/${chosen.id}`; }); Object.assign(chosen, d); }
        close();
      } catch (err) { b.classList.remove('busy'); showError(err); }
    });
    dlg.addEventListener('close', () => resolve(chosen));
    load();
  });
}
