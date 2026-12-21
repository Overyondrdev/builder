// Presenting from the portal, on any device.
//   /present/:id                      choose: present here / presenter view + audience window / phone as remote
//   /present/:id?presenter=1          presenter view: this slide, the next, your notes, a timer; opens the audience window
//   /present/:id?audience=<channel>   the audience window (slides only, never notes), driven by the presenter window
//   /present/:id?screen=<code>        a big screen driven by a phone (slides only)
//   /present/:id?remote=<code>        the phone: notes, next slide and big buttons; drives the screen over a live room
// The audience never sees speaker notes. Time on each slide is recorded for Insights (present.slide events).
import { ICON, api, closeX, html, loadFonts, mediaUrl, openDialog, raw, render, showError, toast } from './core.js';
import { slideSvg, resetMeasure } from './shared/render.js';

export async function renderPresent(main, id) {
  document.body.classList.add('is-present');
  document.documentElement.setAttribute('data-sidebar', 'rail');
  const sp = new URLSearchParams(location.search);
  render(main, html`<div class="pr-boot"><div class="spinner" role="status" aria-label="Loading"></div></div>`);
  let data;
  try { data = await api(`decks/${id}`); } catch (e) { showError(e); return; }
  const deck = data.deck;
  const values = data.values || {};
  const slides = deck.slides.filter((s) => !s.internal && !s.skip);
  if (!slides.length) { render(main, html`<div class="page"><h1>Nothing to present</h1><p>Every slide is skipped.</p></div>`); return; }
  await loadFonts(deck);
  resetMeasure();
  const svg = (i, prefix) => slideSvg(slides[i], deck, { mediaUrl, values, idPrefix: `${prefix}${i}`, slideNumber: i + 1, title: slides[i].name, showPlaceholders: false });
  const startFrom = Math.max(0, slides.findIndex((s) => s.id === deck.slides[Number(sp.get('from')) || 0]?.id));
  const ctx = { id, deck, slides, values, svg, title: data.meta.title, cur: startFrom < 0 ? 0 : startFrom };

  if (sp.get('audience')) return audience(main, ctx, sp.get('audience'));
  if (sp.get('screen')) return screen(main, ctx, sp.get('screen'));
  if (sp.get('remote')) return remote(main, ctx, sp.get('remote'));
  // Starting a presentation checks every audience field is filled (the server says which aren't).
  try { await api(`decks/${id}/present`, { method: 'POST', body: {} }); } catch (e) {
    render(main, html`<div class="page narrow"><h1>Almost ready to present</h1><p>${e.message}</p>${e.data?.missing ? html`<ul>${e.data.missing.slice(0, 12).map((m) => html`<li>${m.label}</li>`)}</ul>` : ''}<p><a class="btn primary" href="/decks/${id}" data-link>Fill them in</a></p></div>`);
    return;
  }
  if (sp.get('presenter')) return presenter(main, ctx);
  return chooser(main, ctx);
}

// ------------------------------------------------------------------ timing (Insights)
function timer(ctx) {
  let at = Date.now();
  let shownIdx = ctx.cur;
  const events = [];
  const flush = () => { if (events.length) api(`decks/${ctx.id}/events`, { method: 'POST', body: { events: events.splice(0) } }).catch(() => {}); };
  const t = setInterval(flush, 30000);
  return {
    switchTo(i) { const now = Date.now(); const s = ctx.slides[shownIdx]; if (s && now - at > 1000) events.push({ kind: 'present.slide', slide: s.source || s.id, detail: { ms: now - at } }); at = now; shownIdx = i; },
    end() { this.switchTo(shownIdx); flush(); clearInterval(t); },
  };
}

// ------------------------------------------------------------------ keyboard / touch navigation
function nav(el, { next, prev, first, last, exit }) {
  const key = (e) => {
    if (['ArrowRight', 'ArrowDown', 'PageDown', ' ', 'Enter', 'n'].includes(e.key)) { e.preventDefault(); next(); }
    else if (['ArrowLeft', 'ArrowUp', 'PageUp', 'Backspace', 'p'].includes(e.key)) { e.preventDefault(); prev(); }
    else if (e.key === 'Home') first(); else if (e.key === 'End') last();
    else if (e.key === 'Escape' && exit) {
      // Escape leaves full screen first (most browsers do that themselves and never pass the key on); the next Escape
      // goes back to the builder.
      e.preventDefault();
      if (document.fullscreenElement) document.exitFullscreen().catch(() => {}); else exit();
    }
  };
  document.addEventListener('keydown', key, true);
  let x0 = null;
  el.addEventListener('touchstart', (e) => { x0 = e.touches[0].clientX; }, { passive: true });
  el.addEventListener('touchend', (e) => { if (x0 == null) return; const dx = e.changedTouches[0].clientX - x0; if (Math.abs(dx) > 40) (dx < 0 ? next : prev)(); x0 = null; });
  return () => document.removeEventListener('keydown', key, true);
}
/** Show the Close button whenever the presentation isn't full screen (in full screen, Escape and the bar do it). */
function trackFullscreen(main) {
  const sync = () => main.querySelector('.pr-stage, .pv')?.classList.toggle('is-fs', !!document.fullscreenElement);
  document.addEventListener('fullscreenchange', sync);
  sync();
  return () => document.removeEventListener('fullscreenchange', sync);
}
const closeBtn = () => html`<button type="button" class="pr-close" data-exit aria-label="Close and go back to the builder">${ICON.x}<span>Close</span></button>`;
const fullscreen = (el) => { try { if (!document.fullscreenElement && el.requestFullscreen) el.requestFullscreen(); } catch { /* not allowed */ } };

// ------------------------------------------------------------------ chooser
function chooser(main, ctx) {
  render(main, html`<div class="page narrow pr-choose"><p class="eyebrow"><a href="/decks/${ctx.id}" data-link>${ICON.left} Back to the builder</a></p><h1>Present</h1>
    <ul class="pr-opts">
      <li><button type="button" class="pr-opt" data-here>${ICON.play}<strong>Present on this screen</strong><span>Full screen. Your notes stay hidden. Use this when your screen is mirrored.</span></button></li>
      <li><button type="button" class="pr-opt" data-presenter>${ICON.notes}<strong>Presenter view</strong><span>You see your notes, the next slide and a timer; the audience window shows only the slides. For a projector or second screen.</span></button></li>
      <li><button type="button" class="pr-opt" data-phone>${ICON.share}<strong>Use your phone for notes</strong><span>This screen shows the slides; your phone shows your notes and moves the slides. Works on any device.</span></button></li>
    </ul><p class="muted sm">${ctx.slides.length} slides. Keys: → or Space for next, ← for back. Esc leaves full screen; Esc again goes back to the builder.</p></div>`);
  const back = (e) => { if (e.key === 'Escape' && main.querySelector('.pr-choose')) { document.removeEventListener('keydown', back, true); location.href = `/decks/${ctx.id}`; } };
  document.addEventListener('keydown', back, true);
  main.addEventListener('click', () => document.removeEventListener('keydown', back, true), { once: true, capture: true });
  main.querySelector('[data-here]').addEventListener('click', () => audience(main, ctx, null, true));
  main.querySelector('[data-presenter]').addEventListener('click', () => presenter(main, ctx));
  main.querySelector('[data-phone]').addEventListener('click', () => {
    const code = Math.random().toString(36).slice(2, 8).toUpperCase().replace(/[^A-Z0-9]/g, 'X');
    history.replaceState(null, '', `/present/${ctx.id}?screen=${code}`);
    screen(main, ctx, code);
  });
}

// ------------------------------------------------------------------ audience view (this screen, or the audience window)
function audience(main, ctx, channel, standalone = false) {
  render(main, html`<div class="pr-stage" data-stage tabindex="-1" aria-live="polite"><div class="pr-slide" data-slide></div>
    ${standalone ? closeBtn() : ''}
    ${standalone ? html`<div class="pr-hud"><button type="button" class="icon-btn" data-prev aria-label="Previous slide">${ICON.left}</button><span data-count></span><button type="button" class="icon-btn" data-next aria-label="Next slide">${ICON.right}</button><button type="button" class="btn sm" data-exit>Stop</button></div>` : ''}</div>`);
  const stage = main.querySelector('[data-stage]');
  const box = main.querySelector('[data-slide]');
  const t = standalone ? timer(ctx) : null;
  const show = (i) => {
    ctx.cur = Math.max(0, Math.min(ctx.slides.length - 1, i));
    render(box, html`${raw(ctx.svg(ctx.cur, 'a'))}`);
    const c = main.querySelector('[data-count]'); if (c) c.textContent = `${ctx.cur + 1} / ${ctx.slides.length}`;
    if (t) t.switchTo(ctx.cur);
  };
  show(ctx.cur);
  stage.focus();
  if (standalone) fullscreen(stage);
  let bc = null;
  if (channel) {
    bc = new BroadcastChannel(`yondr-present-${channel}`);
    bc.onmessage = (e) => { if (e.data?.type === 'go') show(e.data.i); if (e.data?.type === 'end') window.close(); };
    bc.postMessage({ type: 'ready' });
    stage.addEventListener('click', () => fullscreen(stage));
  }
  const exit = () => { if (t) t.end(); if (document.fullscreenElement) document.exitFullscreen().catch(() => {}); location.href = `/decks/${ctx.id}`; };
  const off = standalone ? nav(stage, { next: () => show(ctx.cur + 1), prev: () => show(ctx.cur - 1), first: () => show(0), last: () => show(ctx.slides.length - 1), exit }) : () => {};
  main.querySelector('[data-next]')?.addEventListener('click', () => show(ctx.cur + 1));
  main.querySelector('[data-prev]')?.addEventListener('click', () => show(ctx.cur - 1));
  main.querySelectorAll('[data-exit]').forEach((b) => b.addEventListener('click', exit));
  const fs = standalone ? trackFullscreen(main) : () => {};
  if (standalone) stage.addEventListener('click', (e) => { if (!e.target.closest('.pr-hud, .pr-close')) show(ctx.cur + 1); });
  return () => { off(); fs(); if (bc) bc.close(); if (t) t.end(); };
}

// ------------------------------------------------------------------ presenter view
function presenter(main, ctx) {
  const channel = Math.random().toString(36).slice(2, 10);
  render(main, html`<div class="pv" data-pv tabindex="-1">
    <header class="pv-bar"><a class="btn sm ghost" href="/decks/${ctx.id}" data-link>${ICON.left} Back to editing</a><strong class="pv-title">${ctx.title}</strong>
      <span class="pv-clock" data-clock aria-label="Time presenting">00:00</span><button type="button" class="btn sm" data-reset>Reset timer</button>
      <button type="button" class="btn sm primary" data-open-aud>Open the audience window</button></header>
    <div class="pv-main"><div class="pv-cur"><div class="pr-slide" data-cur></div></div>
      <div class="pv-side"><p class="sm muted">Next</p><div class="pr-slide small" data-next-slide></div>
        <section class="pv-notes" aria-labelledby="pv-n"><h2 id="pv-n" class="sm">Your notes <span class="muted">· only you see these</span></h2><div data-notes class="pv-notes-body"></div>
        <div class="row"><button type="button" class="icon-btn" data-smaller aria-label="Smaller notes">A−</button><button type="button" class="icon-btn" data-larger aria-label="Larger notes">A+</button></div></section></div></div>
    <footer class="pv-foot"><button type="button" class="btn" data-prev>${ICON.left} Back</button><span data-count></span><button type="button" class="btn primary" data-next>Next ${ICON.right}</button></footer>
    <p class="pv-tip muted sm" data-tip>Open the audience window and drag it to the projector or second screen, then click it to go full screen. You can also share just that window in a video call.</p></div>`);
  const t = timer(ctx);
  const bc = new BroadcastChannel(`yondr-present-${channel}`);
  let audWin = null;
  let notesSize = 18;
  const notesEl = main.querySelector('[data-notes]');
  const show = (i) => {
    ctx.cur = Math.max(0, Math.min(ctx.slides.length - 1, i));
    render(main.querySelector('[data-cur]'), raw(ctx.svg(ctx.cur, 'p')));
    render(main.querySelector('[data-next-slide]'), ctx.cur + 1 < ctx.slides.length ? raw(ctx.svg(ctx.cur + 1, 'n')) : html`<p class="pv-end">End of the deck</p>`);
    const notes = ctx.slides[ctx.cur].notes || '';
    render(notesEl, notes ? html`${notes.split('\n').map((l) => html`<p>${l}</p>`)}` : html`<p class="muted">No notes for this slide.</p>`);
    main.querySelector('[data-count]').textContent = `Slide ${ctx.cur + 1} of ${ctx.slides.length}`;
    bc.postMessage({ type: 'go', i: ctx.cur });
    t.switchTo(ctx.cur);
  };
  bc.onmessage = (e) => { if (e.data?.type === 'ready') bc.postMessage({ type: 'go', i: ctx.cur }); };
  show(ctx.cur);
  const started = Date.now();
  let base = started;
  const clock = setInterval(() => { const s = Math.floor((Date.now() - base) / 1000); main.querySelector('[data-clock]').textContent = `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`; }, 1000);
  main.querySelector('[data-reset]').addEventListener('click', () => { base = Date.now(); });
  main.querySelector('[data-open-aud]').addEventListener('click', () => {
    audWin = window.open(`/present/${ctx.id}?audience=${channel}`, `yondr-audience-${channel}`, 'popup,width=1280,height=720');
    if (!audWin) toast('Your browser blocked the window. Allow pop-ups for this site and try again.', { error: true });
  });
  main.querySelector('[data-next]').addEventListener('click', () => show(ctx.cur + 1));
  main.querySelector('[data-prev]').addEventListener('click', () => show(ctx.cur - 1));
  main.querySelector('[data-smaller]').addEventListener('click', () => { notesSize = Math.max(12, notesSize - 2); notesEl.style.fontSize = `${notesSize}px`; });
  main.querySelector('[data-larger]').addEventListener('click', () => { notesSize = Math.min(36, notesSize + 2); notesEl.style.fontSize = `${notesSize}px`; });
  const leave = () => { t.end(); bc.postMessage({ type: 'end' }); if (audWin && !audWin.closed) audWin.close(); location.href = `/decks/${ctx.id}`; };
  const off = nav(main.querySelector('[data-pv]'), { next: () => show(ctx.cur + 1), prev: () => show(ctx.cur - 1), first: () => show(0), last: () => show(ctx.slides.length - 1), exit: leave });
  main.querySelector('[data-pv]').focus();
  return () => { off(); clearInterval(clock); t.end(); bc.postMessage({ type: 'end' }); bc.close(); if (audWin && !audWin.closed) audWin.close(); };
}

// ------------------------------------------------------------------ phone as remote (live room)
function liveRoom(ctx, code, onMsg) {
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  let ws;
  let closed = false;
  const connect = () => {
    ws = new WebSocket(`${proto}//${location.host}/api/live/deck-${ctx.id}-${code}`);
    ws.onmessage = (e) => { try { onMsg(JSON.parse(e.data)); } catch { /* ignore */ } };
    ws.onclose = () => { if (!closed) setTimeout(connect, 1500); };
  };
  connect();
  return { send: (m) => { if (ws.readyState === 1) ws.send(JSON.stringify(m)); }, close: () => { closed = true; ws.close(); } };
}

function screen(main, ctx, code) {
  const link = `${location.origin}/present/${ctx.id}?remote=${code}`;
  render(main, html`<div class="pr-stage" data-stage tabindex="-1"><div class="pr-slide" data-slide></div>
    <div class="pr-pair" data-pair><h1>Open this on your phone</h1><p>Sign in on your phone with your Yondr account and go to:</p><p class="pr-link">${location.host}/present/${ctx.id}?remote=<strong>${code}</strong></p>
      <p class="muted">Or open the deck on your phone, choose Present, then “Use your phone for notes” and enter <strong>${code}</strong>.</p>
      <div class="row"><button type="button" class="btn" data-copy>Copy the link</button><button type="button" class="btn ghost" data-skip>Start without the phone</button></div></div>
    ${closeBtn()}<div class="pr-hud"><span data-count></span><span class="muted sm" data-peer></span><button type="button" class="btn sm" data-exit>Stop</button></div></div>`);
  const stage = main.querySelector('[data-stage]');
  const t = timer(ctx);
  const show = (i) => { ctx.cur = Math.max(0, Math.min(ctx.slides.length - 1, i)); render(main.querySelector('[data-slide]'), raw(ctx.svg(ctx.cur, 's'))); main.querySelector('[data-count]').textContent = `${ctx.cur + 1} / ${ctx.slides.length}`; t.switchTo(ctx.cur); room.send({ type: 'at', i: ctx.cur }); };
  const room = liveRoom(ctx, code, (m) => {
    if (m.type === 'join' || m.type === 'hello' && m.peers?.length) { main.querySelector('[data-pair]').hidden = true; main.querySelector('[data-peer]').textContent = 'Phone connected'; room.send({ type: 'at', i: ctx.cur }); fullscreen(stage); }
    if (m.type === 'go') show(m.i);
    if (m.type === 'leave') main.querySelector('[data-peer]').textContent = 'Phone disconnected';
  });
  show(ctx.cur);
  main.querySelector('[data-copy]').addEventListener('click', () => navigator.clipboard.writeText(link).then(() => toast('Link copied.')).catch(() => {}));
  main.querySelector('[data-skip]').addEventListener('click', () => { main.querySelector('[data-pair]').hidden = true; fullscreen(stage); });
  const exit = () => { t.end(); room.close(); if (document.fullscreenElement) document.exitFullscreen().catch(() => {}); location.href = `/decks/${ctx.id}`; };
  main.querySelectorAll('[data-exit]').forEach((b) => b.addEventListener('click', exit));
  const fsOff = trackFullscreen(main);
  const off0 = nav(stage, { next: () => show(ctx.cur + 1), prev: () => show(ctx.cur - 1), first: () => show(0), last: () => show(ctx.slides.length - 1), exit });
  const off = () => { off0(); fsOff(); };
  stage.focus();
  return () => { off(); room.close(); t.end(); };
}

function remote(main, ctx, code) {
  render(main, html`<div class="rm"><header class="rm-bar"><strong>${ctx.title}</strong><span class="muted sm" data-state>Connecting…</span></header>
    <div class="rm-now"><div class="pr-slide" data-cur></div><p class="sm" data-count></p></div>
    <section class="rm-notes" aria-labelledby="rm-n"><h2 id="rm-n" class="sm">Your notes</h2><div data-notes></div></section>
    <footer class="rm-foot"><button type="button" class="btn lg" data-prev aria-label="Previous slide">${ICON.left}</button><button type="button" class="btn lg primary" data-next aria-label="Next slide">Next ${ICON.right}</button></footer></div>`);
  const draw = () => {
    render(main.querySelector('[data-cur]'), raw(ctx.svg(ctx.cur, 'r')));
    main.querySelector('[data-count]').textContent = `Slide ${ctx.cur + 1} of ${ctx.slides.length}${ctx.cur + 1 < ctx.slides.length ? ` · next: ${ctx.slides[ctx.cur + 1].name}` : ''}`;
    const n = ctx.slides[ctx.cur].notes || '';
    render(main.querySelector('[data-notes]'), n ? html`${n.split('\n').map((l) => html`<p>${l}</p>`)}` : html`<p class="muted">No notes for this slide.</p>`);
  };
  const go = (i) => { ctx.cur = Math.max(0, Math.min(ctx.slides.length - 1, i)); draw(); room.send({ type: 'go', i: ctx.cur }); if (navigator.vibrate) navigator.vibrate(10); };
  const room = liveRoom(ctx, code, (m) => {
    if (m.type === 'hello') main.querySelector('[data-state]').textContent = m.peers?.length ? 'Connected to the screen' : 'Waiting for the screen…';
    if (m.type === 'join') main.querySelector('[data-state]').textContent = 'Connected to the screen';
    if (m.type === 'leave') main.querySelector('[data-state]').textContent = 'The screen disconnected';
    if (m.type === 'at' && m.i !== ctx.cur) { ctx.cur = m.i; draw(); main.querySelector('[data-state]').textContent = 'Connected to the screen'; }
  });
  draw();
  main.querySelector('[data-next]').addEventListener('click', () => go(ctx.cur + 1));
  main.querySelector('[data-prev]').addEventListener('click', () => go(ctx.cur - 1));
  const off = nav(main.querySelector('.rm'), { next: () => go(ctx.cur + 1), prev: () => go(ctx.cur - 1), first: () => go(0), last: () => go(ctx.slides.length - 1) });
  return () => { off(); room.close(); };
}

void openDialog; void closeX;
