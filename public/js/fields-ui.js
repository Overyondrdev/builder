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
  const fields = orderFields(opts.fields, opts.deck).filter((f) => !opts.only || opts.only.has(f.key));
  const used = opts.usedKeys || new Set(fields.map((f) => f.key));
  const draw = () => {
    const need = fields.filter((f) => used.has(f.key));
    const done = need.filter((f) => filled(values[f.key])).length;
    render(el, html`
      ${opts.showProfiles !== false ? html`<div class="prof-row">
        <label class="field grow"><span>Fill from a profile</span><select class="input" data-profile><option value="">Choose a saved profile…</option>${(opts.profiles || []).map((p) => html`<option value="${p.id}">${p.name}</option>`)}</select></label>
        <button type="button" class="btn sm" data-save-profile>Save as a profile</button></div>` : ''}
      ${opts.only ? '' : html`<p class="progress" role="status"><span class="bar"><span data-w="${need.length ? Math.round((done / need.length) * 100) : 100}%"></span></span>
        <strong>${done} of ${need.length}</strong> filled${done < need.length ? html` · <span class="muted">every area must be filled before you present or export</span>` : html` · <span class="ok">ready to present and export</span>`}</p>`}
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

/** Where each field is used: Map key → indexes of the slides that will be shown (not rep-only, not left out). */
export function fieldSlides(deck) {
  const map = new Map();
  deck.slides.forEach((s, i) => {
    if (s.internal || s.skip) return;
    const add = (k) => { if (!map.has(k)) map.set(k, []); if (!map.get(k).includes(i)) map.get(k).push(i); };
    const visit = (t) => t?.paras?.forEach((p) => p.runs.forEach((r) => r.field && add(r.field)));
    s.elements.forEach((el) => { visit(el.text); if (el.field) add(el.field); el.rows?.forEach((r) => r.cells.forEach((c) => visit(c.text))); });
  });
  return map;
}
/** The few details that matter across the deck: on the first slide or on two slides or more (at most four). */
export function keyFields(deck) {
  const where = fieldSlides(deck);
  const first = deck.slides.findIndex((s) => !s.internal && !s.skip);
  return [...where.entries()].filter(([, idx]) => idx.length >= 2 || idx.includes(first)).sort((a, b) => b[1].length - a[1].length).slice(0, 4).map(([k]) => k);
}

/**
 * The Details panel in the editor: what still needs filling, grouped by the slide it appears on, one slide at a time.
 * opts: { deck, values, profiles, readOnly, current (slide index), onChange(values, key), onGo(index), onSkip(index),
 * onUnskip(index), onProfile(p) }. A detail used on several slides is asked once, where it first appears.
 */
export function detailsPanel(el, opts) {
  let values = { ...(opts.values || {}) };
  let open = null; // slide index whose group is expanded
  const label = (k) => opts.deck.fields.find((f) => f.key === k)?.label || k;
  const draw = () => {
    const deck = opts.deck;
    const where = fieldSlides(deck);
    const fieldsBy = new Map(deck.fields.map((f) => [f.key, f]));
    const groups = new Map();
    for (const [k, idx] of where) { if (!fieldsBy.has(k)) continue; const at = idx[0]; if (!groups.has(at)) groups.set(at, []); groups.get(at).push(k); }
    const order = [...groups.keys()].sort((a, b) => a - b);
    const todo = order.filter((i) => groups.get(i).some((k) => !filled(values[k])));
    if (open == null || !groups.has(open)) open = todo.includes(opts.current) ? opts.current : todo[0] ?? null;
    const need = [...where.keys()].filter((k) => fieldsBy.has(k));
    const done = need.filter((k) => filled(values[k])).length;
    const shownNo = (i) => deck.slides.slice(0, i + 1).filter((s) => !s.internal && !s.skip).length;
    const left = deck.slides.map((s, i) => [s, i]).filter(([s]) => s.skip && !s.internal && JSON.stringify(s.elements).includes('"field"'));
    render(el, html`
      <p class="dt-sum" role="status">${need.length ? html`<strong>${done} of ${need.length}</strong> details filled` : html`<strong>No details needed</strong>`}${need.length && done === need.length ? html` <span class="ok">${ICON.check} Ready to present and export</span>` : ''}</p>
      ${!opts.readOnly && (opts.profiles || []).length ? html`<label class="field dt-prof"><span>Fill from a saved profile</span><select class="input" data-profile><option value="">Choose…</option>${opts.profiles.map((p) => html`<option value="${p.id}">${p.name}</option>`)}</select></label>` : ''}
      ${order.length ? html`<ol class="dt-groups">${order.map((i) => {
        const keys = groups.get(i);
        const miss = keys.filter((k) => !filled(values[k])).length;
        const s = deck.slides[i];
        const isOpen = i === open;
        return html`<li class="dt-g${isOpen ? ' open' : ''}${miss ? '' : ' done'}">
          <button type="button" class="dt-head" data-open="${i}" aria-expanded="${isOpen}">
            <span class="dt-n">${shownNo(i)}</span><span class="dt-name">${s.name || `Slide ${shownNo(i)}`}</span>
            <span class="dt-state">${miss ? html`${miss} to fill` : html`${ICON.check}`}</span></button>
          ${isOpen ? html`<div class="dt-body">
            ${keys.map((k) => fieldInput(fieldsBy.get(k), values[k], where.get(k).slice(1).map(shownNo), opts.readOnly))}
            <div class="dt-foot"><button type="button" class="link sm" data-go="${i}">Show on the slide</button>
              ${opts.readOnly ? '' : html`<button type="button" class="link sm" data-skip="${i}">Not using this slide? Leave it out</button>`}</div></div>` : ''}
        </li>`;
      })}</ol>` : html`<p class="muted sm">The slides you’re using don’t need any details.</p>`}
      ${left.length ? html`<p class="muted sm dt-left">Left out: ${left.map(([s, i], n) => html`${n ? ', ' : ''}<button type="button" class="link sm" data-unskip="${i}">${s.name || `slide ${i + 1}`}</button>`)}. Click one to bring it back.</p>` : ''}`);
  };
  draw();
  el.addEventListener('input', (e) => {
    const k = e.target.dataset.field;
    if (!k) return;
    values[k] = e.target.value;
    const row = e.target.closest('.fld-row');
    if (row) row.classList.toggle('is-filled', filled(values[k]));
    opts.onChange && opts.onChange(values, k);
  });
  el.addEventListener('focusout', (e) => { if (e.target.dataset.field) draw2(); });
  const draw2 = debounce(() => { if (!el.contains(document.activeElement) || !document.activeElement.dataset.field) draw(); }, 200);
  el.addEventListener('change', (e) => {
    if (!e.target.matches('[data-profile]') || !e.target.value) return;
    const p = (opts.profiles || []).find((x) => x.id === e.target.value);
    if (!p) return;
    const fill = Object.fromEntries(Object.entries(p.values).filter(([k, v]) => opts.deck.fields.some((f) => f.key === k) && filled(v)));
    values = { ...values, ...fill };
    open = null;
    draw();
    opts.onChange && opts.onChange(values, null);
    toast(`Filled ${Object.keys(fill).length} ${Object.keys(fill).length === 1 ? 'detail' : 'details'} from “${p.name}”.`);
    if (opts.onProfile) opts.onProfile(p);
  });
  el.addEventListener('click', async (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    const d = b.dataset;
    try {
      if (d.open != null) { const i = Number(d.open); open = open === i ? -1 : i; draw(); if (open === i) { opts.onGo && opts.onGo(i); el.querySelector('.dt-g.open input, .dt-g.open textarea, .dt-g.open [data-pick]')?.focus(); } return; }
      if (d.go != null) return opts.onGo && opts.onGo(Number(d.go));
      if (d.skip != null) { opts.onSkip && opts.onSkip(Number(d.skip)); open = null; draw(); return; }
      if (d.unskip != null) { opts.onUnskip && opts.onUnskip(Number(d.unskip)); draw(); return; }
      if (d.pick || d.upload) {
        const key = d.pick || d.upload;
        const f = opts.deck.fields.find((x) => x.key === key);
        const pic = d.upload || f.type === 'logo' ? await uploadPicture({ logo: f.type === 'logo' }) : await pickPicture({ title: f.label });
        if (pic) { values[key] = { media: pic.id, w: pic.w, h: pic.h }; draw(); opts.onChange && opts.onChange(values, key); }
        return;
      }
      if (d.clear) { values[d.clear] = ''; draw(); opts.onChange && opts.onChange(values, d.clear); }
    } catch (err) { showError(err); }
  });
  return { values: () => values, setValues: (v) => { values = { ...v }; draw(); }, redraw: (cur) => { if (cur != null) { opts.current = cur; open = null; } draw(); }, label };
}

/** One detail's input: text, a longer note, or a picture. `also`: the other slide numbers it appears on. */
function fieldInput(f, v, also, readOnly) {
  const id = `d-${f.key}`;
  const where = also.length ? html`<span class="hint">Also on ${also.length === 1 ? 'slide' : 'slides'} ${also.join(', ')}</span>` : '';
  if (f.type === 'image' || f.type === 'logo') {
    return html`<div class="fld-row${filled(v) ? ' is-filled' : ''}" data-key="${f.key}"><span class="fld-label" id="${id}-l">${f.label}</span>
      <div class="fld-pic">${filled(v) ? html`<img src="${mediaUrl(v.media)}" alt="" class="fld-thumb" />` : html`<span class="fld-empty">${ICON.image}</span>`}
        ${readOnly ? '' : html`<button type="button" class="btn sm" data-pick="${f.key}" aria-describedby="${id}-l">${filled(v) ? 'Change' : f.type === 'logo' ? 'Upload logo' : 'Choose a photo'}</button>
        ${filled(v) ? html`<button type="button" class="icon-btn" data-clear="${f.key}" aria-label="Remove ${f.label}">${ICON.x}</button>` : ''}`}</div>${where}</div>`;
  }
  const long = f.multiline || /process|lockdown|details|drop-in|description|timeline|insert xx/i.test(f.label);
  return html`<div class="fld-row${filled(v) ? ' is-filled' : ''}" data-key="${f.key}"><label class="fld-label" for="${id}">${f.label}</label>
    ${long ? html`<textarea class="input" id="${id}" data-field="${f.key}" rows="2" placeholder="${f.sample || ''}" ${readOnly ? 'readonly' : ''}>${typeof v === 'string' ? v : ''}</textarea>`
      : html`<input class="input" id="${id}" data-field="${f.key}" value="${typeof v === 'string' ? v : ''}" placeholder="${f.sample || ''}" autocomplete="off" ${readOnly ? 'readonly' : ''} />`}${where}</div>`;
}
function debounce(fn, ms) { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; }
