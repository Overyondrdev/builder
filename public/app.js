// Yondr Deck Builder: the app shell (UI kit sidebar) and the router. Pages live in public/js/*.js.
import { $, api, esc, hooks, html, isAdmin, render, showError, state } from './js/core.js';

const ROUTES = [
  [/^\/$/, () => import('./js/home.js').then((m) => m.renderHome), 'decks'],
  [/^\/new$/, () => import('./js/newdeck.js').then((m) => m.renderNewDeck), 'decks'],
  [/^\/decks\/([a-z0-9]+)$/, () => import('./js/editor.js').then((m) => m.renderEditor), 'decks'],
  [/^\/present\/([a-z0-9]+)$/, () => import('./js/present.js').then((m) => m.renderPresent), 'decks'],
  [/^\/templates$/, () => import('./js/templates.js').then((m) => m.renderTemplates), 'templates'],
  [/^\/templates\/new$/, () => import('./js/templates.js').then((m) => m.renderUpload), 'templates'],
  [/^\/templates\/([a-z0-9]+)$/, () => import('./js/templates.js').then((m) => m.renderTemplate), 'templates'],
  [/^\/profiles$/, () => import('./js/profiles.js').then((m) => m.renderProfiles), 'profiles'],
  [/^\/insights$/, () => import('./js/insights.js').then((m) => m.renderInsights), 'insights'],
  [/^\/help$/, () => import('./js/help.js').then((m) => m.renderHelp), 'help'],
];

let shell = null;
let cleanup = null;

export function go(path, { replace = false } = {}) {
  if (replace) history.replaceState(null, '', path); else history.pushState(null, '', path);
  route();
}
hooks.go = go;

async function route() {
  const path = location.pathname;
  const main = $('#main');
  if (cleanup) { try { cleanup(); } catch { /* ignore */ } cleanup = null; }
  document.documentElement.removeAttribute('data-sidebar');
  document.body.classList.remove('is-editor', 'is-present');
  for (const [re, load, active] of ROUTES) {
    const m = path.match(re);
    if (!m) continue;
    if (shell) shell.setActive(active);
    try {
      const fn = await load();
      const fresh = main.cloneNode(false);
      main.replaceWith(fresh);
      const out = await fn(fresh, ...m.slice(1));
      if (typeof out === 'function') cleanup = out;
      if (!path.startsWith('/decks/') && !path.startsWith('/present/')) { const h = fresh.querySelector('h1'); if (h) { h.tabIndex = -1; h.focus({ preventScroll: true }); } }
    } catch (e) {
      showError(e);
      render($('#main'), html`<div class="page"><h1>Something went wrong</h1><p>${e.message || 'Try again.'}</p><p><a href="/" data-link>Back to your decks</a></p></div>`);
    }
    return;
  }
  render(main, html`<div class="page"><h1>Not found</h1><p>That page doesn’t exist. <a href="/" data-link>Back to your decks</a></p></div>`);
}

document.addEventListener('click', (e) => {
  const a = e.target.closest('a[data-link]');
  if (!a || e.metaKey || e.ctrlKey || e.shiftKey || a.target === '_blank') return;
  const url = new URL(a.href, location.href);
  if (url.origin !== location.origin) return;
  e.preventDefault();
  go(url.pathname + url.search);
});
window.addEventListener('popstate', route);

async function boot() {
  try {
    state.me = await api('me');
  } catch (e) { showError(e); return; }
  const me = state.me;
  const groups = [
    { items: [
      { id: 'decks', label: 'Decks', icon: 'file', href: '/' },
      { id: 'profiles', label: 'Profiles', icon: 'users', href: '/profiles' },
    ] },
  ];
  const admin = [{ id: 'templates', label: 'Templates', icon: 'layers', href: '/templates' }];
  if (isAdmin()) admin.push({ id: 'insights', label: 'Insights', icon: 'chart', href: '/insights' });
  groups.push({ label: isAdmin() ? 'Templates & insights' : 'Templates', items: admin });
  if (window.YondrShell) {
    shell = window.YondrShell.mount({
      tool: 'Deck Builder', toolIcon: 'builder', home: '/', user: me.email,
      logo: { light: '/brand/yondr-dark-green.svg', dark: '/brand/yondr-off-white.svg' },
      action: { label: 'New deck', icon: 'plus', href: '/new' },
      groups,
      foot: [{ id: 'help', label: 'Help', icon: 'help', href: '/help' }],
      me: { email: me.email, name: me.name || '', role: { owner: 'Owner', admin: 'Template manager', member: 'Member' }[me.role] || 'Member', href: '/profiles' },
      active: 'decks',
      onSelect: (item, ev) => { if (item.href && item.href.startsWith('/')) { ev.preventDefault(); go(item.href); } },
    });
    if (window.YondrAvatar) window.YondrAvatar.load().catch(() => {});
  }
  render($('[data-foot]') || document.createElement('div'), html`<span>Yondr Deck Builder</span><a href="/help" data-link>Help</a><button type="button" class="link" data-yfb-open>Feedback</button>`);
  route();
}
boot();
void esc;
