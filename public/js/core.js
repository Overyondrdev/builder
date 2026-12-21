// Shared browser helpers for the Deck Builder: escaping templates, the API client, app state, toasts and dialogs.
// Plain ES modules, no framework; CSP-clean (no inline styles: dynamic sizes go through data-* and the CSSOM).

// ---------- escaping templates ----------
class Raw { constructor(s) { this.s = s; } toString() { return this.s; } }
export const raw = (s) => new Raw(String(s));
const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ESC[c]);
function val(v) {
  if (v == null || v === false) return '';
  if (Array.isArray(v)) return v.map(val).join('');
  if (v instanceof Raw) return v.s;
  return esc(v);
}
/** Tagged template: every interpolated value is escaped unless it is itself html`` / raw(). */
export function html(strings, ...vals) {
  let out = '';
  strings.forEach((s, i) => { out += s + (i < vals.length ? val(vals[i]) : ''); });
  return new Raw(out);
}
export function render(el, content) {
  el.innerHTML = String(content);
  applyStyles(el);
  return el;
}
/** CSP-friendly dynamic styles: data-bg / data-w / data-h / data-l / data-t / data-ff set through the CSSOM. */
export function applyStyles(root) {
  root.querySelectorAll('[data-bg],[data-w],[data-h],[data-l],[data-t],[data-ff],[data-ar]').forEach((el) => {
    const d = el.dataset;
    if (d.bg) el.style.background = d.bg;
    if (d.w) el.style.width = d.w;
    if (d.h) el.style.height = d.h;
    if (d.l) el.style.left = d.l;
    if (d.t) el.style.top = d.t;
    if (d.ff) el.style.fontFamily = d.ff;
    if (d.ar) el.style.aspectRatio = d.ar;
  });
}
export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

// ---------- formatting ----------
export function fmtDate(iso, opts = { day: 'numeric', month: 'short', year: 'numeric' }) {
  if (!iso) return '';
  return new Date(iso).toLocaleDateString('en-US', opts);
}
export function fmtAgo(iso) {
  if (!iso) return '';
  const s = (Date.now() - Date.parse(iso)) / 1000;
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  if (s < 86400 * 7) return `${Math.round(s / 86400)} d ago`;
  return fmtDate(iso);
}
export const fmtNum = (n) => Number(n || 0).toLocaleString('en-US');
export const plural = (n, one, many = `${one}s`) => `${fmtNum(n)} ${n === 1 ? one : many}`;
export function debounce(fn, ms) { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; }
export const nameOf = (email) => (state.names && state.names[email]) || String(email || '').split('@')[0].split(/[._-]+/).filter(Boolean).map((w) => w[0].toUpperCase() + w.slice(1)).join(' ');
export function avatar(email, size = 'sm') {
  if (window.YondrAvatar) return raw(window.YondrAvatar.html(email, { name: nameOf(email), size }));
  const ini = nameOf(email).split(' ').map((w) => w[0]).join('').slice(0, 2);
  return html`<span class="y-av y-av-${size}" title="${nameOf(email)}">${ini}</span>`;
}
export const IS_LOCAL = typeof location !== 'undefined' && /^(localhost|127\.0\.0\.1)$/.test(location.hostname);

// ---------- API ----------
export class ApiError extends Error {
  constructor(status, message, data) { super(message); this.status = status; this.data = data || {}; }
}
export async function api(path, { method = 'GET', body, raw: rawBody, headers = {}, signal, quiet = false } = {}) {
  const h = { ...headers };
  if (method !== 'GET' && method !== 'HEAD') h['x-yondr-builder'] = '1';
  if (body !== undefined) h['content-type'] = 'application/json';
  let res;
  const tries = method === 'GET' || method === 'HEAD' ? 3 : 1;
  for (let i = 1; ; i++) {
    try {
      res = await fetch(`/api/${path}`, { method, headers: h, body: rawBody !== undefined ? rawBody : body !== undefined ? JSON.stringify(body) : undefined, credentials: 'same-origin', signal });
    } catch (e) {
      if (e.name === 'AbortError') throw e;
      if (i < tries) { await new Promise((r) => setTimeout(r, 400 * i)); continue; }
      throw new ApiError(0, 'Can’t reach the Deck Builder. Check your connection; your changes are kept and will save when you’re back.');
    }
    if (res.status >= 500 && i < tries) { await new Promise((r) => setTimeout(r, 400 * i)); continue; }
    break;
  }
  if (res.status === 401 && !quiet) { location.href = `https://auth.overyondrdev.com/login?return=${encodeURIComponent(location.href)}`; throw new ApiError(401, 'Please sign in.'); }
  const type = res.headers.get('content-type') || '';
  const data = type.includes('json') ? await res.json().catch(() => ({})) : null;
  if (!res.ok) throw new ApiError(res.status, (data && data.error) || `Something went wrong (${res.status}).`, data);
  return data;
}

// Functions the app shell provides to other modules (go, setActive).
export const hooks = {};
export const go = (path, opts) => hooks.go(path, opts);

// ---------- state ----------
export const state = { me: null, names: {}, templates: null, profiles: null };
export const isAdmin = () => state.me && (state.me.role === 'owner' || state.me.role === 'admin');
export const mediaUrl = (id) => `/api/media/${encodeURIComponent(id)}`;

// ---------- toasts ----------
export function toast(msg, { error = false, action, onAction, ms = 5000 } = {}) {
  const box = $('[data-toasts]');
  if (!box) return;
  const t = document.createElement('div');
  t.className = `toast${error ? ' err' : ''}`;
  t.setAttribute('role', error ? 'alert' : 'status');
  render(t, html`<span>${msg}</span>${action ? html`<button type="button">${action}</button>` : ''}`);
  if (action) t.querySelector('button').addEventListener('click', () => { onAction && onAction(); t.remove(); });
  box.appendChild(t);
  setTimeout(() => t.remove(), ms);
}
export function showError(e) {
  console.error(e);
  toast(e && e.message ? e.message : 'Something went wrong.', { error: true, ms: 8000 });
}

// ---------- dialogs ----------
/** Open a <dialog> with this content; returns { dlg, close }. The dialog removes itself on close. */
export function openDialog(content, { wide = false, label = 'Dialog', labelledBy = null, className = '' } = {}) {
  const dlg = document.createElement('dialog');
  dlg.className = [wide ? 'wide' : '', className].filter(Boolean).join(' ');
  if (labelledBy) dlg.setAttribute('aria-labelledby', labelledBy); else dlg.setAttribute('aria-label', label);
  render(dlg, content);
  document.body.appendChild(dlg);
  const prev = document.activeElement;
  dlg.addEventListener('close', () => { dlg.remove(); if (prev && prev.focus) prev.focus(); });
  dlg.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', () => dlg.close()));
  dlg.addEventListener('keydown', (e) => {
    if (e.key !== 'Tab') return;
    const f = [...dlg.querySelectorAll('a[href], button:not([disabled]), input:not([disabled]):not([type=hidden]), select:not([disabled]), textarea:not([disabled]), [tabindex="0"]')].filter((x) => x.offsetParent !== null);
    if (!f.length) return;
    const first = f[0]; const last = f[f.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); } else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  });
  dlg.showModal();
  const first = dlg.querySelector('[autofocus], input:not([type=hidden]), textarea, select, button:not([data-close])');
  if (first) first.focus();
  return { dlg, close: () => dlg.close() };
}
export const ICON = {
  x: raw('<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>'),
  plus: raw('<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>'),
  up: raw('<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="m6 15 6-6 6 6"/></svg>'),
  down: raw('<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>'),
  left: raw('<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="m15 6-6 6 6 6"/></svg>'),
  right: raw('<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg>'),
  play: raw('<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 5v14l12-7z"/></svg>'),
  share: raw('<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="m8.6 13.5 6.8 4M15.4 6.5l-6.8 4"/></svg>'),
  down2: raw('<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v11m0 0-4-4m4 4 4-4M5 20h14"/></svg>'),
  minus: raw('<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14"/></svg>'),
  panelIn: raw('<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M15 4v16M9 10l2 2-2 2"/></svg>'),
  panelOut: raw('<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M15 4v16M11 10l-2 2 2 2"/></svg>'),
  spark: raw('<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5 18 18M6 18l2.5-2.5M15.5 8.5 18 6"/></svg>'),
  text: raw('<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 6V4h14v2M12 4v16M9 20h6"/></svg>'),
  image: raw('<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="2"/><path d="m21 16-5-5-9 9"/></svg>'),
  table: raw('<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 10h18M3 15h18M9 4v16M15 4v16"/></svg>'),
  chart: raw('<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/></svg>'),
  infographic: raw('<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="8" height="7" rx="1"/><path d="M14 5.5h7M14 9.5h5M3 15h18M3 19.5h11"/></svg>'),
  undo: raw('<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 14 4 9l5-5"/><path d="M4 9h11a5 5 0 0 1 0 10h-3"/></svg>'),
  redo: raw('<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="m15 14 5-5-5-5"/><path d="M20 9H9a5 5 0 0 0 0 10h3"/></svg>'),
  trash: raw('<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/></svg>'),
  copy: raw('<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3"/></svg>'),
  eye: raw('<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>'),
  eyeOff: raw('<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 3l18 18M10.6 5.1A10 10 0 0 1 12 5c6 0 10 7 10 7a17 17 0 0 1-3 3.6M6.6 6.6C3.8 8.3 2 12 2 12s4 7 10 7a9.6 9.6 0 0 0 4.4-1"/></svg>'),
  notes: raw('<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 4h14v16H5zM8 8h8M8 12h8M8 16h5"/></svg>'),
  check: raw('<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12 5 5 9-10"/></svg>'),
  warn: raw('<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3 2 20h20L12 3zM12 10v4M12 17v.5"/></svg>'),
  voice: raw('<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5h16v11H9l-5 4z"/><path d="M8 9h8M8 12h5"/></svg>'),
  fields: raw('<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="18" height="4" rx="1"/><rect x="3" y="12" width="12" height="4" rx="1"/><path d="M17 14h4"/></svg>'),
  grip: raw('<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><circle cx="9" cy="6" r="1.4"/><circle cx="15" cy="6" r="1.4"/><circle cx="9" cy="12" r="1.4"/><circle cx="15" cy="12" r="1.4"/><circle cx="9" cy="18" r="1.4"/><circle cx="15" cy="18" r="1.4"/></svg>'),
  lock: raw('<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>'),
};
export const closeX = html`<button type="button" class="icon-btn" data-close aria-label="Close">${ICON.x}</button>`;
export function confirmDialog(title, text, { ok = 'Confirm', danger = false } = {}) {
  return new Promise((resolve) => {
    const { dlg } = openDialog(html`<form method="dialog" class="dlg"><header class="dlg-head"><h2 id="cf-h">${title}</h2>${closeX}</header>
      <p>${text}</p><footer class="dlg-foot"><button type="button" class="btn" data-close>Cancel</button><button class="btn ${danger ? 'danger' : 'primary'}" value="ok" data-ok>${ok}</button></footer></form>`, { labelledBy: 'cf-h' });
    let done = false;
    dlg.querySelector('[data-ok]').addEventListener('click', () => { done = true; });
    dlg.addEventListener('close', () => resolve(done));
  });
}
export function promptDialog(title, label, value = '', { ok = 'Save' } = {}) {
  return new Promise((resolve) => {
    const { dlg } = openDialog(html`<form method="dialog" class="dlg"><header class="dlg-head"><h2 id="pr-h">${title}</h2>${closeX}</header>
      <label class="field"><span>${label}</span><input class="input" name="v" value="${value}" maxlength="140" required autofocus /></label>
      <footer class="dlg-foot"><button type="button" class="btn" data-close>Cancel</button><button class="btn primary" value="ok">${ok}</button></footer></form>`, { labelledBy: 'pr-h' });
    let out = null;
    dlg.querySelector('form').addEventListener('submit', () => { out = dlg.querySelector('input').value.trim(); });
    dlg.addEventListener('close', () => resolve(out));
  });
}

/** Load every font a deck uses (all weights it needs) before laying out text. */
export async function loadFonts(deck) {
  if (!document.fonts) return;
  const want = new Set();
  const visit = (text) => text?.paras?.forEach((p) => p.runs.forEach((r) => want.add(`${r.italic ? 'italic ' : ''}${r.weight || (r.bold ? 700 : 400)} 16px "${r.font || 'Inter Tight'}"`)));
  for (const s of deck.slides) for (const el of s.elements) { visit(el.text); el.rows?.forEach((r) => r.cells.forEach((c) => visit(c.text))); }
  for (const f of deck.fonts || []) { want.add(`400 16px "${f}"`); want.add(`700 16px "${f}"`); }
  await Promise.all([...want].map((f) => document.fonts.load(f).catch(() => null)));
}
