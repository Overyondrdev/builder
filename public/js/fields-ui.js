// The customisation form: one input per area the template marks for customising (school name, state, photos, logos…),
// filled by hand or from a saved profile, with a progress count. Used when starting a deck, in the editor's Customize
// panel and on the Profiles page.
import { ICON, api, html, mediaUrl, render, showError, toast } from './core.js';
import { pickPicture } from './library-ui.js';

export const filled = (v) => (typeof v === 'string' ? v.trim() !== '' : !!(v && v.media));

/** Group fields: "Middle School Name 2" + "Middle School Name 2 City/Region" sit together; order as in the deck. */
export function orderFields(fields, deck) {
  const order = new Map();
  let i = 0;
  const visit = (text, slideIdx) => text?.paras?.forEach((p) => p.runs.forEach((r) => { if (r.field && !order.has(r.field)) order.set(r.field, [slideIdx, i++]); }));
  deck?.slides.forEach((s, si) => { if (s.internal) return; s.elements.forEach((el) => { visit(el.text, si); if (el.field && !order.has(el.field)) order.set(el.field, [si, i++]); el.rows?.forEach((r) => r.cells.forEach((c) => visit(c.text, si))); }); });
  return [...fields].sort((a, b) => ((order.get(a.key) || [999, 0])[1]) - ((order.get(b.key) || [999, 0])[1])).map((f) => ({ ...f, slide: (order.get(f.key) || [null])[0] }));
}

/**
 * Render the form into `el`. opts: { fields, values, deck, profiles, onChange(values, key), showProfiles, compact,
 * usedKeys (Set: fields on slides that will be shown), onFocusField(key) }.
 * Returns { values(), setValues(v) }.
 */
export function fieldsForm(el, opts) {
  let values = { ...(opts.values || {}) };
  const fields = orderFields(opts.fields, opts.deck);
  const used = opts.usedKeys || new Set(fields.map((f) => f.key));
  const draw = () => {
    const need = fields.filter((f) => used.has(f.key));
    const done = need.filter((f) => filled(values[f.key])).length;
    render(el, html`
      ${opts.showProfiles !== false ? html`<div class="prof-row">
        <label class="field grow"><span>Fill from a profile</span><select class="input" data-profile><option value="">Choose a saved profile…</option>${(opts.profiles || []).map((p) => html`<option value="${p.id}">${p.name}</option>`)}</select></label>
        <button type="button" class="btn sm" data-save-profile>Save as a profile</button></div>` : ''}
      <p class="progress" role="status"><span class="bar"><span data-w="${need.length ? Math.round((done / need.length) * 100) : 100}%"></span></span>
        <strong>${done} of ${need.length}</strong> filled${done < need.length ? html` · <span class="muted">every area must be filled before you present or export</span>` : html` · <span class="ok">ready to present and export</span>`}</p>
      <div class="fields${opts.compact ? ' compact' : ''}">
        ${fields.map((f) => {
          const v = values[f.key];
          const off = !used.has(f.key);
          const id = `f-${f.key}`;
          if (f.type === 'image' || f.type === 'logo') {
            return html`<div class="fld-row${filled(v) ? ' is-filled' : ''}${off ? ' is-off' : ''}" data-key="${f.key}">
              <span class="fld-label" id="${id}-l">${f.label}${off ? html` <span class="muted sm">(on a skipped slide)</span>` : ''}</span>
              <div class="fld-pic">${filled(v) ? html`<img src="${mediaUrl(v.media)}" alt="" class="fld-thumb" />` : html`<span class="fld-empty">${ICON.image}</span>`}
                <button type="button" class="btn sm" data-pick="${f.key}" aria-describedby="${id}-l">${filled(v) ? 'Change' : f.type === 'logo' ? 'Upload logo' : 'Choose a photo'}</button>
                ${f.type === 'logo' ? '' : html`<button type="button" class="btn sm ghost" data-upload="${f.key}" aria-describedby="${id}-l">Upload</button>`}
                ${filled(v) ? html`<button type="button" class="icon-btn" data-clear="${f.key}" aria-label="Remove ${f.label}">${ICON.x}</button>` : ''}</div>
              ${f.hint ? html`<span class="hint">${f.hint}</span>` : ''}</div>`;
          }
          const long = f.multiline || /process|lockdown|details|drop-in|description|timeline/i.test(f.label);
          return html`<div class="fld-row${filled(v) ? ' is-filled' : ''}${off ? ' is-off' : ''}" data-key="${f.key}">
            <label class="fld-label" for="${id}">${f.label}${off ? html` <span class="muted sm">(on a skipped slide)</span>` : ''}</label>
            ${long ? html`<textarea class="input" id="${id}" data-field="${f.key}" rows="2" placeholder="${f.sample || ''}">${typeof v === 'string' ? v : ''}</textarea>`
              : html`<input class="input" id="${id}" data-field="${f.key}" value="${typeof v === 'string' ? v : ''}" placeholder="${f.sample || ''}" autocomplete="off" />`}
            ${f.hint ? html`<span class="hint">${f.hint}</span>` : ''}</div>`;
        })}
      </div>`);
  };
  draw();
  const changed = (key) => { opts.onChange && opts.onChange(values, key); };
  el.addEventListener('input', (e) => {
    const k = e.target.dataset.field;
    if (!k) return;
    values[k] = e.target.value;
    e.target.closest('.fld-row').classList.toggle('is-filled', filled(values[k]));
    updateProgress();
    changed(k);
  });
  el.addEventListener('focusin', (e) => { const k = e.target.closest('[data-key]')?.dataset.key; if (k && opts.onFocusField) opts.onFocusField(k); });
  const updateProgress = () => {
    const need = fields.filter((f) => used.has(f.key));
    const done = need.filter((f) => filled(values[f.key])).length;
    const p = el.querySelector('.progress');
    if (!p) return;
    render(p, html`<span class="bar"><span data-w="${need.length ? Math.round((done / need.length) * 100) : 100}%"></span></span><strong>${done} of ${need.length}</strong> filled${done < need.length ? html` · <span class="muted">every area must be filled before you present or export</span>` : html` · <span class="ok">ready to present and export</span>`}`);
  };
  el.addEventListener('change', async (e) => {
    if (!e.target.matches('[data-profile]') || !e.target.value) return;
    const p = (opts.profiles || []).find((x) => x.id === e.target.value);
    if (!p) return;
    const fill = Object.fromEntries(Object.entries(p.values).filter(([k, v]) => fields.some((f) => f.key === k) && filled(v)));
    values = { ...values, ...fill };
    draw();
    changed(null);
    toast(`Filled ${Object.keys(fill).length} ${Object.keys(fill).length === 1 ? 'area' : 'areas'} from “${p.name}”.`);
    if (opts.onProfile) opts.onProfile(p);
  });
  el.addEventListener('click', async (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    try {
      if (b.dataset.pick) {
        const f = fields.find((x) => x.key === b.dataset.pick);
        const pic = f.type === 'logo' ? await uploadPicture({ logo: true }) : await pickPicture({ title: f.label });
        if (pic) { values[f.key] = { media: pic.id, w: pic.w, h: pic.h }; draw(); changed(f.key); }
      }
      if (b.dataset.upload) { const pic = await uploadPicture(); if (pic) { values[b.dataset.upload] = { media: pic.id, w: pic.w, h: pic.h }; draw(); changed(b.dataset.upload); } }
      if (b.dataset.clear) { values[b.dataset.clear] = ''; draw(); changed(b.dataset.clear); }
      if ('saveProfile' in b.dataset) {
        const { promptDialog } = await import('./core.js');
        const name = await promptDialog('Save as a profile', 'Profile name (for example, the district’s name)', values.school_district_name || values.district_name_1 || '');
        if (!name) return;
        const keep = Object.fromEntries(Object.entries(values).filter(([, v]) => filled(v)));
        const r = await api('profiles', { method: 'POST', body: { name, values: keep } });
        (opts.profiles || (opts.profiles = [])).unshift({ id: r.id, name: r.name, values: r.values });
        draw();
        toast(`Saved “${name}”. Use it when you start your next deck.`);
      }
    } catch (err) { showError(err); }
  });
  return { values: () => values, setValues: (v) => { values = { ...v }; draw(); }, redraw: draw };
}

/** Upload a picture from the person's computer (logos for profiles; photos when allowed). Returns { id, w, h }. */
export function uploadPicture({ logo = false } = {}) {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = logo ? 'image/png,image/svg+xml,image/jpeg,image/webp' : 'image/png,image/jpeg,image/webp';
    input.addEventListener('change', async () => {
      const file = input.files && input.files[0];
      if (!file) { resolve(null); return; }
      if (file.size > 15 * 1024 * 1024) { showError(new Error('That picture is too large (15 MB at most).')); resolve(null); return; }
      try {
        const dim = await imageDims(file);
        const r = await api(`media?w=${dim.w}&h=${dim.h}&source=${logo ? 'logo' : 'upload'}`, { method: 'POST', raw: file, headers: { 'content-type': file.type } });
        resolve(r);
      } catch (e) { showError(e); resolve(null); }
    });
    input.click();
  });
}
export function imageDims(blob) {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => { resolve({ w: img.naturalWidth, h: img.naturalHeight }); URL.revokeObjectURL(url); };
    img.onerror = () => { resolve({ w: 0, h: 0 }); URL.revokeObjectURL(url); };
    img.src = url;
  });
}
