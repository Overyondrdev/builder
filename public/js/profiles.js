// Profiles: each person's saved audience details (a district's name, its state, schools, logos…) to fill new decks
// from. Private to the person. Fields come from every published template, so one profile works across decks. Your
// profile picture at the foot of the sidebar opens this page, so it starts with you: photo, name, email and role.
import { ICON, api, avatar, confirmDialog, fmtAgo, html, nameOf, render, showError, state, toast } from './core.js';
import { fieldsForm, filled } from './fields-ui.js';

const ROLE = { owner: 'Owner', admin: 'Template manager', member: 'Member' };
const SIGN_OUT = () => `https://auth.overyondrdev.com/logout?return=${encodeURIComponent(location.origin + '/')}`;
/** You (owner, 20 Dec 2026: "my profile access should be through my profile picture in the bottom of the nav"). */
function meHead() {
  const me = state.me;
  if (!me) return '';
  return html`<section class="me-card" aria-label="You">${avatar(me.email, 'lg')}<div class="grow"><strong>${me.name || nameOf(me.email)}</strong>
    <p class="muted sm">${me.email} · ${ROLE[me.role] || 'Member'}</p><p class="muted sm">The Deck Builder doesn’t send email.</p></div>
    <a class="btn sm" href="${SIGN_OUT()}">Sign out</a></section>`;
}

const STANDARD = [
  { key: 'logo', label: 'Logo', type: 'logo', hint: 'Their full logo (PNG or SVG with a transparent background is best)' },
  { key: 'logomark', label: 'Logo mark', type: 'logo', hint: 'Their small mark or icon, for tight spaces' },
];

export async function renderProfiles(main) {
  render(main, html`<div class="page"><h1>Profiles</h1><div class="skel"></div></div>`);
  let profiles, templates;
  try { [{ profiles }, { templates }] = await Promise.all([api('profiles'), api('templates')]); } catch (e) { showError(e); return; }
  // The union of fields across published templates (by key), plus logos.
  const all = new Map(STANDARD.map((f) => [f.key, f]));
  for (const t of templates.filter((x) => x.status === 'published').slice(0, 20)) {
    try { const { deck } = await api(`templates/${t.id}`); for (const f of deck.fields) if (!all.has(f.key)) all.set(f.key, f); } catch { /* skip */ }
  }
  const fields = [...all.values()];
  const page = main.querySelector('.page');
  let editing = null;
  const draw = () => {
    render(page, html`${meHead()}<header class="page-head"><div><p class="eyebrow">Deck Builder</p><h1>Profiles</h1>
      <p class="lede">Save the details you use again and again (a district, its schools, its logo) and fill a new deck from them in one step. Only you see your profiles.</p></div>
      <button type="button" class="btn primary" data-new>${ICON.plus} New profile</button></header>
      ${profiles.length ? html`<ul class="prof-list">${profiles.map((p) => html`<li class="${editing === p.id ? 'is-open' : ''}"><div class="prof-head">
        ${p.values.logo && p.values.logo.media ? html`<img class="prof-logo" src="/api/media/${p.values.logo.media}" alt="" />` : html`<span class="prof-logo ph">${(p.name[0] || '?').toUpperCase()}</span>`}
        <div class="grow"><strong>${p.name}</strong><p class="muted sm">${Object.values(p.values).filter(filled).length} details · updated ${fmtAgo(p.updated_at)}</p></div>
        <button type="button" class="btn sm" data-edit="${p.id}">${editing === p.id ? 'Close' : 'Edit'}</button><button type="button" class="icon-btn" data-del="${p.id}" aria-label="Delete ${p.name}">${ICON.trash}</button></div>
        ${editing === p.id ? html`<div class="prof-edit"><label class="field"><span>Name</span><input class="input" data-pname value="${p.name}" maxlength="120" /></label><form data-pform></form>
          <div class="row"><button type="button" class="btn primary" data-psave="${p.id}">Save</button></div></div>` : ''}</li>`)}</ul>`
      : html`<div class="empty"><h2>No profiles yet</h2><p>Make one here, or press “Save as a profile” when you customise a deck.</p></div>`}`);
    if (editing) {
      const p = profiles.find((x) => x.id === editing);
      page._form = fieldsForm(page.querySelector('[data-pform]'), { fields, values: p.values, showProfiles: false, usedKeys: new Set(), compact: true });
      page.querySelector('.progress')?.remove();
    }
  };
  draw();
  page.addEventListener('click', async (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    try {
      if ('new' in b.dataset) { const r = await api('profiles', { method: 'POST', body: { name: 'New profile', values: {} } }); profiles.unshift({ id: r.id, name: r.name, values: {}, updated_at: new Date().toISOString() }); editing = r.id; draw(); page.querySelector('[data-pname]')?.select(); }
      if (b.dataset.edit) { editing = editing === b.dataset.edit ? null : b.dataset.edit; draw(); }
      if (b.dataset.psave) {
        const p = profiles.find((x) => x.id === b.dataset.psave);
        const values = Object.fromEntries(Object.entries(page._form.values()).filter(([, v]) => filled(v)));
        const r = await api(`profiles/${p.id}`, { method: 'PUT', body: { name: page.querySelector('[data-pname]').value, values } });
        Object.assign(p, { name: r.name, values: r.values, updated_at: new Date().toISOString() });
        editing = null; draw(); toast('Profile saved.');
      }
      if (b.dataset.del) {
        if (!(await confirmDialog('Delete this profile?', 'Decks already made from it keep their details.', { ok: 'Delete', danger: true }))) return;
        await api(`profiles/${b.dataset.del}/trash`, { method: 'POST', body: {} });
        profiles = profiles.filter((x) => x.id !== b.dataset.del); draw();
      }
    } catch (err) { showError(err); }
  });
}
