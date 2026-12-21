// The deck editor: slide rail (reorder, add, duplicate, skip, delete), the canvas (select, move and resize content;
// edit text in place; locked design stays put), speaker notes, and panels for Customize (audience fields), Brand voice,
// the selected item, and Insert (text, picture, table, chart). Saves automatically; colleagues' changes arrive by polling.
import { $, ICON, api, avatar, confirmDialog, debounce, esc, fmtAgo, go, html, loadFonts, mediaUrl, nameOf, openDialog, closeX, promptDialog, render, showError, state, toast, isAdmin } from './core.js';
import { slideSvg, layoutText, resetMeasure, textRoom } from './shared/render.js';
import { checkDeck, applySuggestion } from './shared/voice.js';
import { brandKit, blankSlide, brandCheck, styledText, colorBehind, readableColors } from './shared/brand.js';
import { detailsPanel, fieldSlides, filled } from './fields-ui.js';
import { pickPicture } from './library-ui.js';
import { thumbHtml } from './thumbs.js';
import { INFOGRAPHICS, buildInfographic, infographicArea, schemes, recolorInfographic } from './shared/infographics.js';

const SAVE_DELAY = 1200;
const POLL_MS = 5000;
const SNAP = 5; // pt
const uid = (p) => p + Math.random().toString(36).slice(2, 9);
const clone = (o) => JSON.parse(JSON.stringify(o));
const mixHex = (a, b, t) => { const p = (c) => [1, 3, 5].map((i) => parseInt(String(c).slice(i, i + 2), 16)); const x = p(a), y = p(b); return `#${x.map((v, i) => Math.round(v + (y[i] - v) * t).toString(16).padStart(2, '0')).join('').toUpperCase()}`; };
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
/** A per-browser preference (folded panel); never required to work. */
function store(k, v) { try { if (v === undefined) return localStorage.getItem(k); localStorage.setItem(k, v); } catch { /* private mode */ } return null; }

export async function renderEditor(main, id) {
  document.documentElement.setAttribute('data-sidebar', 'rail');
  document.body.classList.add('is-editor');
  render(main, html`<div class="ed-boot"><div class="spinner" role="status" aria-label="Loading the deck"></div></div>`);
  let data;
  try { data = await api(`decks/${id}`); } catch (e) { showError(e); render(main, html`<div class="page"><h1>Can’t open this deck</h1><p>${e.message}</p><p><a href="/" data-link>Back to your decks</a></p></div>`); return; }
  const ed = new Editor(main, id, data);
  await ed.start();
  return () => ed.destroy();
}

class Editor {
  constructor(main, id, data) {
    this.main = main;
    this.id = id;
    this.meta = data.meta;
    this.role = data.role;
    this.readOnly = data.role === 'view' || !!data.meta.trashed_at;
    this.deck = data.deck;
    this.values = data.values || {};
    this.shares = data.shares;
    this.outcome = data.outcome;
    this.presence = data.presence || [];
    this.cur = Math.max(0, this.deck.slides.findIndex((s) => !s.internal && !s.skip));
    this.sel = null;
    this.undoStack = [];
    this.redoStack = [];
    this.saved = this.snapshot();
    this.version = data.meta.version;
    this.events = [];
    this.panel = this.readOnly ? 'customize' : (this.missing().length ? 'customize' : 'insert');
    this.dirtyValues = false;
    this.saving = null;
    this.timers = [];
    this.tpl = null;
    this.panelMin = store('builder.panelMin') === '1'; // the right panel folded to a strip of icons
    this.flyout = false; // while folded: the panel shown floating over the slide
    this.zoom = 'fit'; // 'fit' or a zoom level (1 = actual size: 1 pt = 4/3 px)
  }

  // ------------------------------------------------------------------ lifecycle
  async start() {
    await loadFonts(this.deck);
    resetMeasure();
    api(`templates/${this.meta.template_id}`).then((r) => { this.tpl = r.deck; this.kit = brandKit(r.deck); this.drawStage(); this.drawBadges(); if (this.panel === 'voice') this.drawVoice(); }).catch(() => { this.tpl = { slides: [], media: {} }; this.drawBadges(); });
    api('profiles').then((r) => { state.profiles = r.profiles; if (this.panel === 'customize') this.drawPanel(); }).catch(() => {});
    this.layout();
    this.drawAll();
    this.timers.push(setInterval(() => this.poll(), POLL_MS));
    this.onKey = (e) => this.key(e);
    document.addEventListener('keydown', this.onKey);
    this.onResize = debounce(() => this.drawStage(), 100);
    window.addEventListener('resize', this.onResize);
    this.onUnload = (e) => { if (this.isDirty()) { this.save(true); e.preventDefault(); e.returnValue = ''; } };
    window.addEventListener('beforeunload', this.onUnload);
    this.track('open');
    api(`decks/${this.id}/presence`, { method: 'POST', body: { slide: this.slide()?.id } }).catch(() => {});
  }
  destroy() {
    this.timers.forEach(clearInterval);
    document.removeEventListener('keydown', this.onKey);
    window.removeEventListener('resize', this.onResize);
    window.removeEventListener('beforeunload', this.onUnload);
    if (this.isDirty()) this.save(true);
  }

  slide() { return this.deck.slides[this.cur]; }
  el(id) { return this.slide()?.elements.find((e) => e.id === id); }
  /** An element and the rest of its infographic (elements sharing a `group` move, copy and go together). */
  members(el, s = this.slide()) { return el?.group ? s.elements.filter((e) => e.group === el.group) : el ? [el] : []; }
  bounds(list) { const x = Math.min(...list.map((e) => e.x)), y = Math.min(...list.map((e) => e.y)); return { x, y, w: Math.max(...list.map((e) => e.x + e.w)) - x, h: Math.max(...list.map((e) => e.y + e.h)) - y }; }
  /** From the template (its place and style are locked; only its words change). */
  fromTemplate(el, s = this.slide()) {
    if (el.design || el.role === 'brand') return true; // the wordmark, rule and copyright line stay put
    if (s.blank) return false; // a blank slide is the person's own
    const ts = this.tpl?.slides?.find((x) => x.id === (s.source || s.id));
    return ts ? ts.elements.some((t) => t.id === el.id) : el.type === 'text';
  }
  /** What a person added (pictures, tables, charts) can move and resize; template content and text can't. */
  movable(el) { return !this.readOnly && !this.fromTemplate(el) && (el.type !== 'text' || !!this.slide().blank); }
  /** The kit for this deck (from its template; the deck itself until the template has loaded). */
  brand() { return this.kit || (this.kit = brandKit(this.tpl && this.tpl.slides?.length ? this.tpl : this.deck)); }
  tone(s = this.slide()) { return s.blank || (s.bg?.color && !s.bg?.image && isDark(s.bg.color) ? 'dark' : 'light'); }
  track(kind, extra = {}) { this.events.push({ kind, slide: extra.slide || this.slide()?.source || this.slide()?.id, element: extra.element || null, detail: extra.detail || null }); if (kind === 'open') this.queueSave(); }
  missing() {
    const used = this.usedFields();
    return [...used].filter((k) => !filled(this.values[k]));
  }
  usedFields() {
    const used = new Set();
    const visit = (t) => t?.paras?.forEach((p) => p.runs.forEach((r) => r.field && used.add(r.field)));
    for (const s of this.deck.slides) { if (s.internal || s.skip) continue; for (const el of s.elements) { visit(el.text); if (el.type === 'image' && el.field) used.add(el.field); el.rows?.forEach((r) => r.cells.forEach((c) => visit(c.text))); } }
    return used;
  }

  // ------------------------------------------------------------------ layout
  layout() {
    render(this.main, html`<div class="ed${this.readOnly ? ' ro' : ''}">
      <header class="ed-bar">
        <a class="icon-btn" href="/" data-link aria-label="Back to your decks">${ICON.left}</a>
        <div class="ed-title"><input class="ed-name" value="${this.meta.title}" aria-label="Deck name" maxlength="140" ${this.readOnly ? 'readonly' : ''} data-title />
          <span class="ed-status" data-status role="status">${this.readOnly ? (this.meta.trashed_at ? 'In the trash' : 'View only') : 'Saved'}</span></div>
        <div class="ed-people" data-people-here></div>
        <div class="ed-actions">
          <button type="button" class="btn sm" data-panel-btn="customize">${ICON.fields}<span>Details</span><span class="badge" data-miss></span></button>
          <button type="button" class="btn sm" data-panel-btn="voice">${ICON.voice}<span>Brand voice</span><span class="badge" data-voice-n></span></button>
          ${this.role === 'owner' ? html`<button type="button" class="btn sm" data-share>${ICON.share}<span>Share</span></button>` : ''}
          ${this.readOnly ? html`<button type="button" class="btn sm" data-copy>${ICON.copy}<span>Make a copy</span></button>` : ''}
          <button type="button" class="btn sm" data-present>${ICON.play}<span>Present</span></button>
          <button type="button" class="btn sm primary" data-export>${ICON.down2}<span>Export</span></button>
          <button type="button" class="icon-btn" data-more aria-label="More" aria-haspopup="menu">⋯</button>
        </div>
      </header>
      ${this.readOnly && !this.meta.trashed_at ? html`<p class="ed-ro-note">${nameOf(this.meta.owner)} shared this deck with you to view. <button type="button" class="link" data-copy>Make a copy</button> to edit your own version.</p>` : ''}
      <div class="ed-body">
        <nav class="ed-rail" aria-label="Slides"><ol class="rail-list" data-rail></ol>
          ${this.readOnly ? '' : html`<button type="button" class="btn sm rail-add" data-add-slide>${ICON.plus} Add slide</button>`}</nav>
        <section class="ed-center" aria-label="Slide">
          ${this.readOnly ? '' : html`<div class="ed-tools" role="toolbar" aria-label="Edit" data-tools>
            <button type="button" class="icon-btn" data-undo aria-label="Undo" title="Undo (Ctrl+Z)">${ICON.undo}</button>
            <button type="button" class="icon-btn" data-redo aria-label="Redo" title="Redo (Ctrl+Shift+Z)">${ICON.redo}</button>
            <span class="sep"></span>
            <button type="button" class="btn sm ghost" data-insert="text" data-blank-only hidden>${ICON.text}<span>Text</span></button>
            <button type="button" class="btn sm ghost" data-insert="image">${ICON.image}<span>Picture</span></button>
            <button type="button" class="btn sm ghost" data-insert="table">${ICON.table}<span>Table</span></button>
            <button type="button" class="btn sm ghost" data-insert="chart">${ICON.chart}<span>Chart</span></button>
            <button type="button" class="btn sm ghost" data-infographics title="Charts and infographics in the deck’s style">${ICON.infographic}<span>Infographic</span></button>
            <span class="sep"></span><button type="button" class="btn sm" data-brand-check title="Correct this slide to the deck’s brand: type, sizes, colours and spacing">${ICON.spark}<span>Brand check</span></button>
            <span class="grow"></span><span class="muted sm" data-slide-note></span>
            <span class="zoom" role="group" aria-label="Zoom"><button type="button" class="icon-btn" data-zoom="-1" aria-label="Zoom out" title="Zoom out (Ctrl −)">${ICON.minus}</button><button type="button" class="btn sm ghost zoom-v" data-zoom="fit" title="Fit the slide to the window (Ctrl 0)" aria-label="Zoom level; click to fit the window">Fit</button><button type="button" class="icon-btn" data-zoom="1" aria-label="Zoom in" title="Zoom in (Ctrl +)">${ICON.plus}</button></span></div>`}
          <div class="ed-stage-wrap" data-wrap><div class="ed-stage" data-stage><div class="ed-svg" data-svg></div><div class="ed-ov" data-ov></div><div class="ed-guides" data-guides></div></div></div>
          <div class="ed-notes"><label for="notes" class="sm"><strong>Speaker notes</strong> <span class="muted">· only you see these when presenting; they export with the deck</span></label>
            <textarea id="notes" class="input" data-notes rows="3" ${this.readOnly ? 'readonly' : ''}></textarea></div>
        </section>
        <aside class="ed-panel" data-panel aria-label="Panel"></aside>
        <nav class="ed-prail" data-prail aria-label="Panel (folded)">
          <button type="button" class="icon-btn" data-unfold aria-label="Show the panel" title="Show the panel">${ICON.panelOut}</button>
          <span class="sep"></span>
          <button type="button" class="icon-btn" data-pr="insert" aria-label="Add to this slide" title="Add to this slide">${ICON.plus}</button>
          <button type="button" class="icon-btn" data-pr="customize" aria-label="Details" title="Details">${ICON.fields}<span class="dot" data-pr-miss hidden></span></button>
          <button type="button" class="icon-btn" data-pr="voice" aria-label="Brand voice" title="Brand voice">${ICON.voice}<span class="dot" data-pr-voice hidden></span></button>
          <button type="button" class="icon-btn" data-pr="item" aria-label="Selected item" title="Selected item" disabled>${ICON.text}</button>
        </nav>
      </div>
    </div>`);
    const $m = (s) => this.main.querySelector(s);
    this.$rail = $m('[data-rail]');
    this.$stage = $m('[data-stage]');
    this.$svg = $m('[data-svg]');
    this.$ov = $m('[data-ov]');
    this.$guides = $m('[data-guides]');
    this.$panel = $m('[data-panel]');
    this.$notes = $m('[data-notes]');
    this.$status = $m('[data-status]');
    this.$body = $m('.ed-body');
    this.$prail = $m('[data-prail]');
    this.applyFold();
    this.wire();
  }

  // ------------------------------------------------------------------ panel folding and zoom
  applyFold() {
    if (!this.$body) return;
    this.$body.classList.toggle('pmin', this.panelMin);
    this.$panel.classList.toggle('fly', this.panelMin && this.flyout);
    this.$panel.hidden = this.panelMin && !this.flyout;
    this.$prail.hidden = !this.panelMin;
    this.$prail.querySelectorAll('[data-pr]').forEach((b) => b.setAttribute('aria-pressed', String(this.flyout && b.dataset.pr === this.panel)));
    const item = this.$prail.querySelector('[data-pr="item"]');
    if (item) item.disabled = !this.sel;
  }
  setFold(min) {
    this.panelMin = min;
    this.flyout = false;
    store('builder.panelMin', min ? '1' : '0');
    this.applyFold();
    this.drawStage();
    if (!min) this.drawPanel();
  }
  openFlyout(key) {
    if (this.flyout && this.panel === key) { this.flyout = false; this.applyFold(); return; }
    this.panel = key;
    this.flyout = true;
    this.drawPanel();
    this.applyFold();
    this.$panel.querySelector('button, input, select, textarea')?.focus({ preventScroll: true });
  }
  setZoom(z) {
    const wrap = this.main.querySelector('[data-wrap]');
    const cx = wrap.scrollWidth ? (wrap.scrollLeft + wrap.clientWidth / 2) / wrap.scrollWidth : 0.5;
    const cy = wrap.scrollHeight ? (wrap.scrollTop + wrap.clientHeight / 2) / wrap.scrollHeight : 0.5;
    this.zoom = z === 'fit' ? 'fit' : Math.max(0.25, Math.min(4, z));
    if (this.editing) this.finishText();
    this.drawStage();
    if (this.zoom !== 'fit') { wrap.scrollLeft = cx * wrap.scrollWidth - wrap.clientWidth / 2; wrap.scrollTop = cy * wrap.scrollHeight - wrap.clientHeight / 2; }
  }
  zoomStep(dir) {
    const steps = [0.25, 0.33, 0.5, 0.67, 0.75, 0.9, 1, 1.25, 1.5, 2, 3, 4];
    const cur = this.zoom === 'fit' ? this.fitLevel || 1 : this.zoom;
    const next = dir > 0 ? steps.find((v) => v > cur + 0.01) : [...steps].reverse().find((v) => v < cur - 0.01);
    this.setZoom(next ?? cur);
  }
  drawAll() { this.drawRail(); this.drawStage(); this.drawNotes(); this.drawPanel(); this.drawBadges(); this.drawPeople(); }

  // ------------------------------------------------------------------ rail
  drawRail() {
    const slides = this.deck.slides;
    let n = 0;
    render(this.$rail, html`${slides.map((s, i) => {
      const shown = !s.internal && !s.skip;
      if (shown) n++;
      return html`<li class="rail-item${i === this.cur ? ' is-cur' : ''}${shown ? '' : ' is-off'}" data-i="${i}" draggable="${this.readOnly ? 'false' : 'true'}">
        <span class="rail-num" aria-hidden="true">${shown ? n : ''}</span>
        <button type="button" class="rail-thumb" data-go="${i}" aria-label="Slide ${i + 1}: ${s.name}${s.internal ? ' (rep only, never shown)' : s.skip ? ' (skipped)' : ''}" ${i === this.cur ? 'aria-current="true"' : ''}>${thumbHtml(s, this.deck, this.values, { number: shown ? n : '' })}</button>
        ${s.internal ? html`<span class="rail-tag">Rep only</span>` : s.skip ? html`<span class="rail-tag">Skipped</span>` : ''}
        ${this.readOnly ? '' : html`<button type="button" class="rail-menu icon-btn" data-slide-menu="${i}" aria-label="Slide ${i + 1} options" aria-haspopup="menu">⋯</button>`}
      </li>`;
    })}`);
    const curEl = this.$rail.querySelector('.is-cur');
    if (curEl) curEl.scrollIntoView({ block: 'nearest' });
  }
  redrawThumb(i = this.cur) {
    const li = this.$rail.querySelector(`[data-i="${i}"] .rail-thumb`);
    const s = this.deck.slides[i];
    if (li && s) render(li, thumbHtml(s, this.deck, this.values));
  }

  // ------------------------------------------------------------------ stage
  scale() { return this.$stage.clientWidth / this.deck.size.w; }
  drawStage() {
    const s = this.slide();
    if (!s) return;
    const wrap = this.main.querySelector('[data-wrap]');
    const ar = this.deck.size.w / this.deck.size.h;
    const fitW = Math.max(200, Math.min(wrap.clientWidth - 24, (wrap.clientHeight - 24) * ar));
    this.fitLevel = fitW / (this.deck.size.w * (4 / 3));
    const w = this.zoom === 'fit' ? fitW : this.deck.size.w * (4 / 3) * this.zoom;
    wrap.classList.toggle('zoomed', this.zoom !== 'fit' && w > fitW + 1);
    const zv = this.main.querySelector('.zoom-v');
    if (zv) { zv.textContent = this.zoom === 'fit' ? `Fit · ${Math.round(this.fitLevel * 100)}%` : `${Math.round(this.zoom * 100)}%`; zv.setAttribute('aria-pressed', String(this.zoom === 'fit')); }
    this.$stage.style.width = `${w}px`;
    this.$stage.style.height = `${w / ar}px`;
    render(this.$svg, slideSvg(s, this.deck, { mediaUrl, values: this.values, markFields: true, idPrefix: 'st', slideNumber: this.slideNumber(this.cur), title: s.name }));
    if (this.editing) { const g = this.$svg.querySelector(`[data-el="${CSS.escape(this.editing.id)}"]`); if (g) g.classList.add('is-editing'); }
    this.drawOverlay();
    const note = this.main.querySelector('[data-slide-note]');
    if (note) note.textContent = s.internal ? 'Rep-only slide: never presented or exported' : s.skip ? 'Skipped: not presented or exported' : '';
    this.main.querySelectorAll('[data-blank-only]').forEach((b) => { b.hidden = !s.blank; });
  }
  overflows(el, s = this.slide()) {
    if (!el.text) return false;
    return layoutText(el.text, el.w, el.h, { values: this.values, room: el.type === 'text' ? textRoom(s, el, this.deck) : 0 }).overflow;
  }
  slideNumber(i) { let n = 0; for (let k = 0; k <= i; k++) { const s = this.deck.slides[k]; if (!s.internal && !s.skip) n++; } return n; }
  drawOverlay() {
    const s = this.slide();
    const W = this.deck.size.w, H = this.deck.size.h;
    const pct = (v, of) => `${(v / of) * 100}%`;
    const boxes = s.elements.map((el) => {
      if (el.role === 'brand') return ''; // the brand furniture isn't edited
      const editableText = !!(el.text || el.type === 'table') && !this.readOnly;
      const movable = this.movable(el);
      const slot = el.type === 'image' && el.field;
      if (!movable && !editableText && !slot) return '';
      const label = el.text ? (el.text.paras.map((p) => p.runs.map((r) => r.t).join('')).join(' ').slice(0, 60) || 'Text') : el.type === 'image' ? (slot ? 'Photo to add' : 'Picture') : el.type;
      return html`<div class="hit${movable ? ' movable' : ' locked'}${el.text ? ' txt' : ''}${el.id === this.sel ? ' is-sel' : ''}${slot ? ' slot' : ''}${el.text && this.overflows(el) ? ' over' : ''}" data-hit="${el.id}" tabindex="${this.readOnly ? -1 : 0}" role="${el.text ? 'textbox' : 'button'}"
        aria-label="${el.type === 'image' ? label : `Text: ${label}. Press Enter to edit.`}" data-l="${pct(el.x, W)}" data-t="${pct(el.y, H)}" data-w="${pct(el.w, W)}" data-h="${pct(el.h, H)}">
        ${el.id === this.sel && movable && !el.group ? html`${['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'].map((h) => html`<span class="hd hd-${h}" data-handle="${h}"></span>`)}` : ''}
        ${el.text && this.overflows(el) ? html`<span class="over-tip">Too long for this space</span>` : ''}
      </div>`;
    });
    const selEl = this.el(this.sel);
    const g = selEl?.group ? this.bounds(this.members(selEl)) : null;
    render(this.$ov, html`${g ? html`<div class="grp-box" aria-hidden="true" data-l="${pct(g.x, W)}" data-t="${pct(g.y, H)}" data-w="${pct(g.w, W)}" data-h="${pct(g.h, H)}"></div>` : ''}${boxes}`);
    this.$ov.querySelectorAll('.hit').forEach((h) => { const el = this.el(h.dataset.hit); if (el && el.rot) h.style.transform = `rotate(${el.rot}deg)`; });
  }

  drawNotes() { this.$notes.value = this.slide()?.notes || ''; }

  drawBadges() {
    const missing = new Set(this.missing());
    const where = fieldSlides(this.deck);
    const slidesNeeding = new Set([...missing].flatMap((k) => where.get(k) || []));
    const miss = slidesNeeding.size;
    const m = this.main.querySelector('[data-miss]');
    const pm = this.main.querySelector('[data-pr-miss]'); if (pm) pm.hidden = !miss;
    if (m) { m.textContent = miss ? `${miss} ${miss === 1 ? 'slide' : 'slides'}` : ''; m.title = miss ? `${missing.size} details on ${miss} ${miss === 1 ? 'slide' : 'slides'} to fill` : 'All filled'; m.classList.toggle('warn', miss > 0); }
    this.voice = checkDeck(this.voiceDeck());
    const v = this.main.querySelector('[data-voice-n]');
    const n = this.voice.counts.error + this.voice.counts.warning;
    if (v) { v.textContent = n ? String(n) : ''; v.classList.toggle('warn', n > 0); }
    const pv = this.main.querySelector('[data-pr-voice]'); if (pv) pv.hidden = !n;
  }
  /**
   * What the brand voice check reads: only wording a person wrote or changed, on slides the audience sees. The
   * template's own wording is approved by the brand team (its figures are cited on the slides); notes are presenter-only.
   */
  voiceDeck() {
    const tplText = new Map();
    const textOf = (el) => (el.text ? el.text.paras.map((p) => p.runs.map((r) => (r.field ? '' : r.t)).join('')).join('\n') : el.type === 'table' ? JSON.stringify(el.rows.map((r) => r.cells.map((c) => (c.text ? c.text.paras.map((p) => p.runs.map((x) => x.t).join('')).join('\n') : '')))) : '');
    for (const ts of (this.tpl || { slides: [] }).slides) for (const el of ts.elements) tplText.set(`${ts.id}|${el.id}`, textOf(el));
    return {
      ...this.deck,
      slides: this.deck.slides.filter((s) => !s.skip && !s.internal).map((s) => ({
        ...s, notes: '',
        elements: s.elements.filter((el) => (el.text || el.type === 'table') && (this.tpl && tplText.get(`${s.source || s.id}|${el.id}`) !== textOf(el))),
      })),
    };
  }
  drawPeople() {
    const el = this.main.querySelector('[data-people-here]');
    if (!el) return;
    render(el, html`${this.presence.map((p) => html`<span class="here" title="${nameOf(p.email)} is here${p.slide ? `, on slide ${this.deck.slides.findIndex((s) => s.id === p.slide) + 1}` : ''}">${avatar(p.email, 'sm')}</span>`)}`);
  }

  // ------------------------------------------------------------------ panels
  drawPanel() {
    this.main.querySelectorAll('[data-panel-btn]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.panelBtn === this.panel)));
    const p = this.$panel;
    if (this.panel === 'customize') {
      render(p, html`<header class="pn-head"><h2>Details</h2>${closeX}</header><p class="muted sm">What the slides you’re using need about your audience. Click a yellow mark on a slide to fill it right there.</p><div data-fform></div>`);
      this.form = detailsPanel(p.querySelector('[data-fform]'), {
        deck: this.deck, values: this.values, profiles: state.profiles || [], readOnly: this.readOnly, current: this.cur,
        onGo: (i) => { if (i !== this.cur) this.goSlide(i); },
        onSkip: (i) => { this.toggleSkip(i); toast('Left out. Its details aren’t needed now.'); },
        onUnskip: (i) => this.toggleSkip(i),
        onChange: (values, key) => {
          if (this.readOnly) return;
          this.values = { ...values };
          this.dirtyValues = true;
          if (key) this.events.push({ kind: 'field.fill', slide: null, element: key });
          this.refreshForValues();
        },
        onProfile: () => this.events.push({ kind: 'profile.use' }),
      });
    } else if (this.panel === 'voice') this.drawVoice();
    else if (this.panel === 'item') this.drawInspector();
    else this.drawInsert();
    p.querySelector('[data-close]')?.addEventListener('click', () => { if (this.panelMin) { this.flyout = false; this.applyFold(); return; } this.panel = this.sel ? 'item' : 'insert'; this.drawPanel(); });
    const head = p.querySelector('.pn-head');
    if (head && !this.panelMin && window.matchMedia('(min-width: 1101px)').matches) {
      const fold = document.createElement('button');
      fold.type = 'button'; fold.className = 'icon-btn pn-fold'; fold.setAttribute('aria-label', 'Fold the panel away to make the slide bigger'); fold.title = 'Fold the panel away';
      render(fold, html`${ICON.panelIn}`);
      fold.addEventListener('click', () => this.setFold(true));
      head.prepend(fold);
    }
    this.applyFold();
  }
  refreshForValues = debounce(() => { this.drawStage(); this.redrawThumb(); this.drawBadges(); this.queueSave(); }, 250);

  showField(key) {
    const i = this.deck.slides.findIndex((s) => !s.internal && s.elements.some((el) => el.field === key || JSON.stringify(el.text || el.rows || '').includes(`"field":"${key}"`)));
    if (i >= 0 && i !== this.cur) this.goSlide(i);
    requestAnimationFrame(() => this.$svg.querySelectorAll(`[data-field="${CSS.escape(key)}"]`).forEach((r) => { r.classList.add('flash'); setTimeout(() => r.classList.remove('flash'), 1200); }));
  }

  drawInsert() {
    render(this.$panel, html`<header class="pn-head"><h2>Add to this slide</h2></header>
      ${this.readOnly ? html`<p class="muted">This deck is view only.</p>` : html`<div class="ins-grid">
        ${this.slide()?.blank ? html`<button type="button" class="ins" data-insert="text">${ICON.text}<strong>Text box</strong><span>Body text in the deck’s type</span></button>` : ''}
        <button type="button" class="ins" data-insert="image">${ICON.image}<strong>Picture</strong><span>From the Yondr Asset Library</span></button>
        <button type="button" class="ins" data-insert="table">${ICON.table}<strong>Table</strong><span>Rows and columns in the deck’s style</span></button>
        <button type="button" class="ins" data-insert="chart">${ICON.chart}<strong>Chart</strong><span>Bar, line or pie in brand colours</span></button></div>
        <h3 class="h3">Charts and infographics</h3>
        <p class="muted sm">In the deck’s colours and type, with sample words and figures to replace.${this.slide()?.blank && this.igTone() === this.tone() ? '' : ' It goes on a new blank slide after this one.'}</p>
        <div class="seg ig-seg" role="radiogroup" aria-label="Background">${[['light', 'Off-white'], ['dark', 'Off-black']].map(([t, l]) => html`<button type="button" role="radio" aria-checked="${this.igTone() === t ? 'true' : 'false'}" class="btn sm${this.igTone() === t ? ' on' : ''}" data-ig-tone="${t}">${l}</button>`)}</div>
        <ul class="plain ig-grid">${INFOGRAPHICS.map((g) => html`<li><button type="button" class="ig-pick" data-infographic="${g.id}" title="${g.about}"><span class="deck-thumb">${thumbHtml(this.igPreview(g.id, this.igTone()), this.deck, {})}</span><span class="ig-name">${g.name}</span></button></li>`)}</ul>
        ${this.slide()?.blank ? html`<h3 class="h3">From the other slides</h3><p class="muted sm">The deck’s own text styles, in the right colours for this background.</p>
          <ul class="plain style-list">${this.brand().styles.map((st) => html`<li><button type="button" class="style-pick" data-add-style="${st.id}"><span class="sp-name">${st.name}</span><span class="sp-sample" data-font="${st.font}" data-size="${Math.min(26, st.size)}" data-weight="${st.weight}" data-caps="${st.caps ? 1 : 0}">${st.sample || st.name}</span></button></li>`)}</ul>` : ''}
        <h3 class="h3">This slide</h3>
        <div class="stack"><button type="button" class="btn sm" data-brand-check>${ICON.spark} Brand check</button><button type="button" class="btn sm" data-dup-slide>${ICON.copy} Duplicate slide</button>
          <button type="button" class="btn sm" data-skip-slide>${this.slide()?.skip ? ICON.eye : ICON.eyeOff} ${this.slide()?.skip ? 'Include this slide' : 'Skip this slide'}</button></div>
        <p class="muted sm">${this.slide()?.blank ? 'A blank slide in the deck’s look: write the eyebrow and headline, then add what you need. Brand check tidies it to the brand.' : 'Click any text on the slide to change it. The template’s layout stays in place so the deck stays on brand; pictures, tables and charts go in open areas.'}</p>`}`);
    this.$panel.querySelectorAll('[data-font]').forEach((x) => { x.style.fontFamily = `"${x.dataset.font}"`; x.style.fontSize = `${x.dataset.size}px`; x.style.fontWeight = x.dataset.weight; if (x.dataset.caps === '1') x.style.textTransform = 'uppercase'; });
  }

  drawInspector() {
    const el = this.el(this.sel);
    if (!el) { this.panel = 'insert'; this.drawInsert(); return; }
    const p = this.$panel;
    const common = html`<div class="stack">
      ${el.text ? html`<button type="button" class="btn sm" data-edit-text>${ICON.text} Edit text</button>` : ''}
      ${el.group && this.movable(el) ? html`<button type="button" class="btn sm" data-dup-el>${ICON.copy} Duplicate infographic</button><button type="button" class="btn sm" data-ungroup>Ungroup</button><button type="button" class="btn sm danger" data-del-el>${ICON.trash} Remove infographic</button>
        <p class="muted sm">It moves as one piece. Click its words to change them; Ungroup to move or resize the parts.</p>`
        : this.movable(el) ? html`<button type="button" class="btn sm" data-dup-el>${ICON.copy} Duplicate</button><button type="button" class="btn sm" data-front>Bring forward</button><button type="button" class="btn sm" data-back>Send backward</button><button type="button" class="btn sm danger" data-del-el>${ICON.trash} Remove</button>`
        : el.type === 'text' && !this.fromTemplate(el) ? html`<button type="button" class="btn sm danger" data-del-el>${ICON.trash} Remove</button>`
        : html`<p class="muted sm">${ICON.lock} Part of the template. Its words can change; its place and style stay on brand.</p>`}</div>`;
    let body = '';
    if (el.text && this.fromTemplate(el)) {
      const over = this.overflows(el);
      body = html`<p class="sm">Click the text on the slide and type. <span class="muted">Tab moves to the next text; Escape finishes.</span></p>
        ${over ? html`<p class="warn-note">${ICON.warn || '!'} Too long for this space. Shorten it so it fits the layout.</p>` : ''}
        ${this.voiceFor(el)}`;
    } else if (el.text) {
      const run0 = el.text.paras[0]?.runs[0] || {};
      body = html`<h3 class="h3">Text</h3>
        <div class="row"><span class="sm">Size</span><button type="button" class="icon-btn" data-size="-1" aria-label="Smaller">A−</button><span class="sm" data-size-v>${Math.round(run0.size || 12)} pt</span><button type="button" class="icon-btn" data-size="1" aria-label="Larger">A+</button></div>
        <div class="row" role="group" aria-label="Alignment">${[['l', 'Left'], ['c', 'Centre'], ['r', 'Right']].map(([a, l]) => html`<button type="button" class="btn sm${el.text.paras[0]?.align === a ? ' on' : ''}" data-align="${a}">${l}</button>`)}</div>
        ${!el.design ? html`<div class="swatches" role="group" aria-label="Text colour">${this.swatches(el).map((c) => html`<button type="button" class="sw${(run0.color || '').toUpperCase() === c ? ' on' : ''}" data-color="${c}" data-bg="${c}" aria-label="Colour ${c}" aria-pressed="${(run0.color || '').toUpperCase() === c ? 'true' : 'false'}" title="${c}"></button>`)}</div>
          <p class="muted sm">Only colours that read well on what’s behind it.</p>` : ''}
        <p class="muted sm">Sizes stay close to the template’s so the layout holds.</p>`;
    } else if (el.type === 'image') {
      body = html`<h3 class="h3">Picture</h3>${el.field ? html`<p class="sm">A photo slot for your audience: <strong>${this.deck.fields.find((f) => f.key === el.field)?.label || 'Photo'}</strong>.</p><button type="button" class="btn sm primary" data-fill-slot="${el.field}">${ICON.image} Choose a photo</button>`
        : html`<button type="button" class="btn sm" data-replace-img>${ICON.image} Replace from the library</button>`}`;
    } else if (el.type === 'table') {
      body = html`<h3 class="h3">Table</h3><div class="tbl-edit" data-tbl>${el.rows.map((r, ri) => html`<div class="tr">${r.cells.map((c, ci) => (c.hidden ? '' : html`<textarea class="input sm" rows="1" data-cell="${ri}:${ci}" aria-label="Row ${ri + 1}, column ${ci + 1}">${c.text ? c.text.paras.map((pp) => pp.runs.map((x) => x.t).join('')).join('\n') : ''}</textarea>`))}</div>`)}</div>
        ${!el.design ? html`<div class="row"><button type="button" class="btn sm" data-tbl-op="row+">Add row</button><button type="button" class="btn sm" data-tbl-op="row-">Remove row</button><button type="button" class="btn sm" data-tbl-op="col+">Add column</button><button type="button" class="btn sm" data-tbl-op="col-">Remove column</button></div>` : ''}`;
    } else if (el.type === 'chart') {
      const d = el.data;
      body = html`<h3 class="h3">Chart</h3><label class="field"><span>Kind</span><select class="input" data-chart-kind>${[['column', 'Column'], ['stacked', 'Stacked columns'], ['bar', 'Horizontal bars'], ['line', 'Line'], ['pie', 'Pie'], ['donut', 'Donut']].map(([k, l]) => html`<option value="${k}" ${el.kind === k ? 'selected' : ''}>${l}</option>`)}</select></label>
        <div class="tbl-edit chart-data" data-chart><div class="tr"><span class="sm muted">Label</span>${d.series.map((s, si) => html`<input class="input sm" data-series-name="${si}" value="${s.name}" aria-label="Series ${si + 1} name" />`)}</div>
        ${d.labels.map((l, li) => html`<div class="tr"><input class="input sm" data-label="${li}" value="${l}" aria-label="Label ${li + 1}" />${d.series.map((s, si) => html`<input class="input sm" inputmode="decimal" data-val="${si}:${li}" value="${s.values[li] ?? ''}" aria-label="${s.name}, ${l}" />`)}</div>`)}</div>
        <div class="row"><button type="button" class="btn sm" data-chart-op="row+">Add row</button><button type="button" class="btn sm" data-chart-op="row-">Remove row</button>${el.kind === 'pie' || el.kind === 'donut' ? '' : html`<button type="button" class="btn sm" data-chart-op="series+">Add series</button><button type="button" class="btn sm" data-chart-op="series-">Remove series</button>`}</div>
        <p class="muted sm">Use figures from an approved source; the brand voice check flags numbers it can’t match.</p>`;
    } else body = html`<p class="muted sm">${el.group ? 'A shape in an infographic, in the deck’s colours.' : 'A shape from the template.'}</p>`;
    const sch = this.colourOptions(el);
    if (sch) body = html`${body}<h3 class="h3">${el.group ? 'Infographic colours' : 'Chart colours'}</h3><div class="swatches" role="group" aria-label="${el.group ? 'Infographic colours' : 'Chart colours'}">${sch.list.map((c) => html`<button type="button" class="sw${sch.cur === c ? ' on' : ''}" data-scheme="${c}" data-bg="${c}" aria-pressed="${sch.cur === c ? 'true' : 'false'}" aria-label="Colour ${c}" title="${c}"></button>`)}</div><p class="muted sm">The deck’s own colours for this background; words on them stay readable.</p>`;
    render(p, html`<header class="pn-head"><h2>${el.group ? 'Infographic' : el.type === 'image' ? 'Picture' : el.type === 'table' ? 'Table' : el.type === 'chart' ? 'Chart' : 'Text'}</h2>${closeX}</header>${body}${common}`);
  }

  drawVoice() {
    const v = this.voice || checkDeck(this.voiceDeck());
    const bySlide = new Map();
    for (const is of v.issues) { if (!bySlide.has(is.slideId)) bySlide.set(is.slideId, []); bySlide.get(is.slideId).push(is); }
    const sev = { error: 'Must fix', warning: 'Check', tip: 'Tip' };
    render(this.$panel, html`<header class="pn-head"><h2>Brand voice</h2>${closeX}</header>
      <p class="voice-score"><strong>${v.score}</strong><span>/ 100</span> <span class="muted sm">${v.counts.error} must fix · ${v.counts.warning} to check · ${v.counts.tip} tips</span></p>
      <p class="muted sm">Checks the wording you write or change against the Yondr Brand Messaging Guide (October 2026). The template’s own wording is already approved. Fix it here, or ask for an on-brand rewrite.</p>
      ${v.issues.length ? html`<ol class="voice-list">${[...bySlide.entries()].map(([sid, list]) => {
        const i = this.deck.slides.findIndex((s) => s.id === sid);
        return html`<li><button type="button" class="link sm" data-go="${i}">Slide ${i + 1}: ${this.deck.slides[i]?.name}</button><ul>${list.map((is, k) => html`<li class="vi vi-${is.severity}">
          <span class="vi-sev">${sev[is.severity]}</span> <q>${is.match}</q> <span class="sm">${is.message}</span>
          ${is.path === 'notes' ? html`<span class="muted sm">(in the notes)</span>` : ''}
          <div class="row">${(is.suggestions || []).slice(0, 3).map((sug, si) => html`<button type="button" class="btn sm" data-vfix="${v.issues.indexOf(is)}:${si}">Use “${sug}”</button>`)}
            ${is.elementId && !this.readOnly ? html`<button type="button" class="btn sm ghost" data-vai="${v.issues.indexOf(is)}">Suggest a rewrite</button>` : ''}</div>
          <span class="muted xs">${is.source}</span></li>`)}</ul></li>`;
      })}</ol>` : html`<p class="ok">${ICON.check} On brand. Nothing to fix.</p>`}`);
  }

  // ------------------------------------------------------------------ events
  wire() {
    const m = this.main;
    m.querySelector('[data-title]').addEventListener('input', debounce((e) => { this.meta.title = e.target.value; this.titleDirty = true; this.queueSave(); }, 400));
    this.$notes.addEventListener('input', debounce(() => { const s = this.slide(); if (!s || this.readOnly) return; this.pushUndo(); s.notes = this.$notes.value; this.track('notes.edit'); this.queueSave(); }, 500));
    m.addEventListener('click', (e) => this.click(e));
    this.$ov.addEventListener('pointerdown', (e) => this.pointerDown(e));
    this.$ov.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.dataset.hit) { const el = this.el(e.target.dataset.hit); if (el?.text && !this.readOnly) { e.preventDefault(); this.editText(el); } else this.select(e.target.dataset.hit); } });
    this.$panel.addEventListener('input', (e) => this.panelInput(e));
    let wheelAt = 0;
    m.querySelector('[data-wrap]').addEventListener('wheel', (e) => { if (!(e.ctrlKey || e.metaKey)) return; e.preventDefault(); const t = Date.now(); if (t - wheelAt < 120) return; wheelAt = t; this.zoomStep(e.deltaY < 0 ? 1 : -1); }, { passive: false });
    this.$panel.addEventListener('change', (e) => this.panelInput(e, true));
    // Rail: drag to reorder
    this.$rail.addEventListener('dragstart', (e) => { const li = e.target.closest('[data-i]'); if (!li) return; this.dragFrom = Number(li.dataset.i); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', li.dataset.i); });
    this.$rail.addEventListener('dragover', (e) => { if (this.dragFrom == null) return; e.preventDefault(); const li = e.target.closest('[data-i]'); this.$rail.querySelectorAll('.drop-before').forEach((x) => x.classList.remove('drop-before')); if (li) li.classList.add('drop-before'); });
    this.$rail.addEventListener('drop', (e) => { e.preventDefault(); const li = e.target.closest('[data-i]'); const to = li ? Number(li.dataset.i) : this.deck.slides.length; this.moveSlide(this.dragFrom, to > this.dragFrom ? to - 1 : to); this.dragFrom = null; });
    this.$rail.addEventListener('dragend', () => { this.dragFrom = null; this.$rail.querySelectorAll('.drop-before').forEach((x) => x.classList.remove('drop-before')); });
    this.$rail.addEventListener('keydown', (e) => {
      const li = e.target.closest('[data-i]');
      if (!li || this.readOnly) return;
      const i = Number(li.dataset.i);
      if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) { e.preventDefault(); this.moveSlide(i, i + (e.key === 'ArrowUp' ? -1 : 1)); requestAnimationFrame(() => this.$rail.querySelector(`[data-i="${clamp(i + (e.key === 'ArrowUp' ? -1 : 1), 0, this.deck.slides.length - 1)}"] .rail-thumb`)?.focus()); }
      else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { e.preventDefault(); const n = clamp(i + (e.key === 'ArrowUp' ? -1 : 1), 0, this.deck.slides.length - 1); this.goSlide(n); this.$rail.querySelector(`[data-i="${n}"] .rail-thumb`)?.focus(); }
    });
  }

  async click(e) {
    const b = e.target.closest('button, [data-hit]');
    if (!b) { if (e.target.closest('[data-wrap]') && !e.target.closest('[data-hit]')) this.select(null); return; }
    const d = b.dataset;
    try {
      if (d.go != null) { this.goSlide(Number(d.go)); return; }
      if (d.zoom) { if (d.zoom === 'fit') this.setZoom('fit'); else this.zoomStep(Number(d.zoom)); return; }
      if ('unfold' in d) { this.setFold(false); return; }
      if (d.pr) { this.openFlyout(d.pr); return; }
      if (d.panelBtn) { if (this.panelMin) { this.openFlyout(d.panelBtn); return; } this.panel = this.panel === d.panelBtn ? (this.sel ? 'item' : 'insert') : d.panelBtn; this.drawPanel(); return; }
      if (d.hit) {
        if (this.dragMoved) return;
        const el = this.el(d.hit);
        const fld = this.fieldAt(e.clientX, e.clientY);
        if (fld && !this.readOnly) { this.fillPopover(fld.key, fld.rect); return; }
        if (el?.text && !this.readOnly) { this.editText(el, e); return; }
        this.select(d.hit);
        return;
      }
      if (d.insert) { await this.insert(d.insert); return; }
      if (d.addStyle) { this.insertStyle(d.addStyle); return; }
      if ('brandCheck' in d) { this.runBrandCheck(); return; }
      if ('undo' in d) return this.undo();
      if ('redo' in d) return this.redo();
      if ('addSlide' in d) return this.addSlideDialog();
      if (d.slideMenu != null) return this.slideMenu(Number(d.slideMenu), b);
      if ('dupSlide' in d) return this.duplicateSlide(this.cur);
      if ('skipSlide' in d) return this.toggleSkip(this.cur);
      if ('share' in d) return this.shareDialog();
      if ('copy' in d) { const r = await api(`decks/${this.id}/copy`, { method: 'POST', body: {} }); toast('Copied. This one is yours to edit.'); go(`/decks/${r.id}`); return; }
      if ('present' in d) return this.present();
      if ('export' in d) return this.exportDialog();
      if ('more' in d) return this.moreMenu(b);
      if ('editText' in d) { const el = this.el(this.sel); if (el) this.editText(el); return; }
      if ('dupEl' in d) return this.duplicateEl();
      if ('delEl' in d) return this.removeEl();
      if ('ungroup' in d) return this.ungroup();
      if (d.scheme) return this.setScheme(d.scheme);
      if (d.infographic) return this.insertInfographic(d.infographic, { tone: this.igTone() });
      if (d.igTone) { this.igToneSel = d.igTone; this.drawInsert(); this.$panel.querySelector(`[data-ig-tone="${d.igTone}"]`)?.focus(); return; }
      if ('infographics' in d) { this.showInfographics(); return; }
      if ('front' in d || 'back' in d) return this.reorderEl('front' in d ? 1 : -1);
      if (d.size) return this.textSize(Number(d.size));
      if (d.align) return this.textAlign(d.align);
      if (d.color) return this.textColor(d.color);
      if ('replaceImg' in d) return this.replaceImage();
      if (d.fillSlot) { const pic = await pickPicture({ title: this.deck.fields.find((f) => f.key === d.fillSlot)?.label || 'Choose a photo' }); if (pic) { this.values = { ...this.values, [d.fillSlot]: { media: pic.id, w: pic.w, h: pic.h } }; this.dirtyValues = true; this.track('image.insert', { element: this.sel }); this.refreshForValues(); if (this.form) this.form.setValues(this.values); } return; }
      if (d.tblOp) return this.tableOp(d.tblOp);
      if (d.chartOp) return this.chartOp(d.chartOp);
      if (d.vfix) return this.voiceFix(d.vfix);
      if (d.vai) return this.voiceAi(Number(d.vai), b);
    } catch (err) { showError(err); }
  }

  key(e) {
    if (this.editing) return; // the text editor handles its own keys
    if (e.target.closest?.('dialog, .fp')) return; // nor do keys typed in a dialog
    const tag = (e.target.tagName || '').toLowerCase();
    const typing = tag === 'input' || tag === 'textarea' || tag === 'select' || e.target.isContentEditable;
    const mod = e.metaKey || e.ctrlKey;
    if (mod && e.key.toLowerCase() === 'z' && !typing) { e.preventDefault(); if (e.shiftKey) this.redo(); else this.undo(); return; }
    if (mod && e.key.toLowerCase() === 'y' && !typing) { e.preventDefault(); this.redo(); return; }
    if (mod && !typing && (e.key === '=' || e.key === '+')) { e.preventDefault(); this.zoomStep(1); return; }
    if (mod && !typing && e.key === '-') { e.preventDefault(); this.zoomStep(-1); return; }
    if (mod && !typing && e.key === '0') { e.preventDefault(); this.setZoom('fit'); return; }
    if (e.key === 'Escape' && this.flyout && !typing) { this.flyout = false; this.applyFold(); return; }
    if (typing || this.readOnly || document.querySelector('dialog[open]')) return;
    if (e.key === 'PageDown' || (e.key === 'ArrowDown' && !this.sel)) { e.preventDefault(); this.goSlide(Math.min(this.deck.slides.length - 1, this.cur + 1)); return; }
    if (e.key === 'PageUp' || (e.key === 'ArrowUp' && !this.sel)) { e.preventDefault(); this.goSlide(Math.max(0, this.cur - 1)); return; }
    const el = this.el(this.sel);
    if (!el) return;
    if (e.key === 'Escape') { this.select(null); return; }
    if ((e.key === 'Delete' || e.key === 'Backspace') && this.movable(el)) { e.preventDefault(); this.removeEl(); return; }
    if (mod && e.key.toLowerCase() === 'd' && this.movable(el)) { e.preventDefault(); this.duplicateEl(); return; }
    if (e.key.startsWith('Arrow') && this.movable(el)) {
      e.preventDefault();
      const step = e.shiftKey ? 10 : 1;
      this.pushUndo();
      if (el.group) {
        const list = this.members(el), b = this.bounds(list), W = this.deck.size.w, H = this.deck.size.h;
        const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0, dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
        const ddx = clamp(b.x + dx, 0, W - b.w) - b.x, ddy = clamp(b.y + dy, 0, H - b.h) - b.y;
        list.forEach((m) => { m.x += ddx; m.y += ddy; });
        this.track('element.move', { element: el.id, detail: { group: true } });
        this.changed();
        return;
      }
      if (e.key === 'ArrowLeft') el.x -= step; if (e.key === 'ArrowRight') el.x += step;
      if (e.key === 'ArrowUp') el.y -= step; if (e.key === 'ArrowDown') el.y += step;
      this.keepInside(el);
      if (this.coversTemplate(el)) { if (e.key === 'ArrowLeft') el.x += step; if (e.key === 'ArrowRight') el.x -= step; if (e.key === 'ArrowUp') el.y += step; if (e.key === 'ArrowDown') el.y -= step; return; }
      this.track('element.move', { element: el.id });
      this.changed();
    }
  }

  // ------------------------------------------------------------------ selection, moving, resizing
  select(id) {
    if (id && id === this.sel && this.panel === 'item') return; // already selected: keep the same boxes (double-click works)
    this.sel = id;
    if (id) this.panel = 'item'; else if (this.panel === 'item') this.panel = 'insert';
    this.drawOverlay();
    this.drawPanel();
    if (id) this.$ov.querySelector(`[data-hit="${CSS.escape(id)}"]`)?.focus({ preventScroll: true });
  }
  pointerDown(e) {
    if (this.readOnly || e.button !== 0) return;
    const hit = e.target.closest('[data-hit]');
    if (!hit) return;
    const el = this.el(hit.dataset.hit);
    if (!el) return;
    const handle = e.target.dataset.handle;
    this.dragMoved = false;
    if (!this.movable(el)) return; // text and template content: click edits (handled in click)
    e.preventDefault();
    if (this.sel !== el.id) this.select(el.id);
    const s = this.scale();
    if (el.group && !handle) return this.dragGroup(e, el);
    const start = { x: e.clientX, y: e.clientY, el: { x: el.x, y: el.y, w: el.w, h: el.h } };
    const aspect = el.type === 'image' ? el.w / el.h : null;
    let undoPushed = false;
    const others = this.slide().elements.filter((o) => o.id !== el.id);
    const W = this.deck.size.w, H = this.deck.size.h;
    const xs = [0, W / 2, W, 36, W - 36, ...others.flatMap((o) => [o.x, o.x + o.w / 2, o.x + o.w])];
    const ys = [0, H / 2, H, 36, H - 36, ...others.flatMap((o) => [o.y, o.y + o.h / 2, o.y + o.h])];
    const snap = (v, list) => { let best = null; for (const c of list) if (Math.abs(c - v) <= SNAP && (best == null || Math.abs(c - v) < Math.abs(best - v))) best = c; return best; };
    const move = (ev) => {
      const dx = (ev.clientX - start.x) / s, dy = (ev.clientY - start.y) / s;
      if (!this.dragMoved && Math.hypot(dx, dy) * s < 3) return;
      if (!undoPushed) { this.pushUndo(); undoPushed = true; }
      this.dragMoved = true;
      document.documentElement.classList.add('dragging');
      const g = [];
      if (!handle) {
        let nx = start.el.x + dx, ny = start.el.y + dy;
        for (const [off, key] of [[0, 'l'], [el.w / 2, 'c'], [el.w, 'r']]) { const sx = snap(nx + off, xs); if (sx != null) { nx = sx - off; g.push({ x: sx }); break; } }
        for (const [off] of [[0], [el.h / 2], [el.h]]) { const sy = snap(ny + off, ys); if (sy != null) { ny = sy - off; g.push({ y: sy }); break; } }
        el.x = nx; el.y = ny;
      } else {
        let { x, y, w, h } = start.el;
        if (handle.includes('e')) w = Math.max(12, start.el.w + dx);
        if (handle.includes('s')) h = Math.max(8, start.el.h + dy);
        if (handle.includes('w')) { w = Math.max(12, start.el.w - dx); x = start.el.x + start.el.w - w; }
        if (handle.includes('n')) { h = Math.max(8, start.el.h - dy); y = start.el.y + start.el.h - h; }
        if (aspect && handle.length === 2) { if (w / h > aspect) w = h * aspect; else h = w / aspect; if (handle.includes('w')) x = start.el.x + start.el.w - w; if (handle.includes('n')) y = start.el.y + start.el.h - h; }
        const sr = snap(x + w, xs); if (sr != null && handle.includes('e')) { w = sr - x; g.push({ x: sr }); }
        const sb = snap(y + h, ys); if (sb != null && handle.includes('s')) { h = sb - y; g.push({ y: sb }); }
        Object.assign(el, { x, y, w, h });
      }
      this.keepInside(el);
      this.drawGuides(g);
      this.drawStageFast();
    };
    const up = () => {
      if (this.dragMoved && this.coversTemplate(el)) { Object.assign(el, start.el); this.drawStage(); toast('Pictures, tables and charts can’t cover the template’s text. Put it in an open area.', { error: true }); }
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      document.documentElement.classList.remove('dragging');
      this.drawGuides([]);
      if (this.dragMoved) { this.track(handle ? 'element.resize' : 'element.move', { element: el.id }); this.changed(); setTimeout(() => { this.dragMoved = false; }, 0); }
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  }
  /** Drag a whole infographic: every member moves by the same amount, snapping its outer edges. */
  dragGroup(e, el) {
    const list = this.members(el);
    const s = this.scale();
    const W = this.deck.size.w, H = this.deck.size.h;
    const b0 = this.bounds(list);
    const from = list.map((m) => ({ m, x: m.x, y: m.y }));
    const others = this.slide().elements.filter((o) => !list.includes(o));
    const xs = [0, W / 2, W, 36, W - 36, this.brand().margin.x, this.brand().margin.right, ...others.flatMap((o) => [o.x, o.x + o.w])];
    const ys = [0, H / 2, H, 36, H - 36, ...others.flatMap((o) => [o.y, o.y + o.h])];
    const snap = (v, l) => { let best = null; for (const c of l) if (Math.abs(c - v) <= SNAP && (best == null || Math.abs(c - v) < Math.abs(best - v))) best = c; return best; };
    let undoPushed = false, dx = 0, dy = 0;
    const move = (ev) => {
      let mx = (ev.clientX - e.clientX) / s, my = (ev.clientY - e.clientY) / s;
      if (!this.dragMoved && Math.hypot(mx, my) * s < 3) return;
      if (!undoPushed) { this.pushUndo(); undoPushed = true; }
      this.dragMoved = true;
      document.documentElement.classList.add('dragging');
      const g = [];
      let nx = b0.x + mx, ny = b0.y + my;
      for (const off of [0, b0.w / 2, b0.w]) { const sx = snap(nx + off, xs); if (sx != null) { nx = sx - off; g.push({ x: sx }); break; } }
      for (const off of [0, b0.h / 2, b0.h]) { const sy = snap(ny + off, ys); if (sy != null) { ny = sy - off; g.push({ y: sy }); break; } }
      nx = clamp(nx, 0, Math.max(0, W - b0.w)); ny = clamp(ny, 0, Math.max(0, H - b0.h));
      dx = nx - b0.x; dy = ny - b0.y;
      from.forEach((f) => { f.m.x = Math.round((f.x + dx) * 10) / 10; f.m.y = Math.round((f.y + dy) * 10) / 10; });
      this.drawGuides(g);
      this.drawStageFast();
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      document.documentElement.classList.remove('dragging');
      this.drawGuides([]);
      if (this.dragMoved) { this.track('element.move', { element: el.id, detail: { group: true } }); this.changed(); setTimeout(() => { this.dragMoved = false; }, 0); }
    };
    e.preventDefault();
    if (this.sel !== el.id) this.select(el.id);
    this.dragMoved = false;
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  }
  drawStageFast = (() => { let raf = 0; return () => { if (raf) return; raf = requestAnimationFrame(() => { raf = 0; this.drawStage(); }); }; })();
  drawGuides(g) {
    const W = this.deck.size.w, H = this.deck.size.h;
    render(this.$guides, html`${g.map((l) => (l.x != null ? html`<span class="gd gd-v" data-l="${(l.x / W) * 100}%"></span>` : html`<span class="gd gd-h" data-t="${(l.y / H) * 100}%"></span>`))}`);
  }
  keepInside(el) {
    const W = this.deck.size.w, H = this.deck.size.h;
    el.w = Math.min(el.w, W); el.h = Math.min(el.h, H);
    el.x = clamp(el.x, 0, W - el.w); el.y = clamp(el.y, 0, H - el.h);
    el.x = Math.round(el.x * 10) / 10; el.y = Math.round(el.y * 10) / 10; el.w = Math.round(el.w * 10) / 10; el.h = Math.round(el.h * 10) / 10;
  }

  // ------------------------------------------------------------------ text editing in place
  editText(el, ev = null) {
    if (this.readOnly || !el.text) return;
    if (this.editing) this.finishText();
    this.select(el.id);
    const s = this.scale();
    const box = document.createElement('div');
    box.className = 'te';
    box.contentEditable = 'true';
    box.setAttribute('role', 'textbox');
    box.setAttribute('aria-multiline', 'true');
    box.setAttribute('aria-label', 'Edit text. Escape or click outside to finish.');
    const W = this.deck.size.w, H = this.deck.size.h;
    box.style.left = `${(el.x / W) * 100}%`; box.style.top = `${(el.y / H) * 100}%`;
    box.style.width = `${(el.w / W) * 100}%`; box.style.minHeight = `${(el.h / H) * 100}%`;
    const room = el.type === 'text' ? textRoom(this.slide(), el, this.deck) : 0;
    if (room) { box.style.maxHeight = `${(room / H) * 100}%`; box.style.overflowY = 'auto'; }
    const [il, it, ir, ib] = el.text.inset || [7.2, 3.6, 7.2, 3.6];
    box.style.padding = `${it * s}px ${ir * s}px ${ib * s}px ${il * s}px`;
    if (el.rot) box.style.transform = `rotate(${el.rot}deg)`;
    const lay = layoutText(el.text, el.w, el.h, { values: this.values });
    const k = (lay.scale || 1) * s;
    box.style.justifyContent = el.text.anchor === 'm' ? 'center' : el.text.anchor === 'b' ? 'flex-end' : 'flex-start';
    el.text.paras.forEach((p, pi) => {
      const div = document.createElement('div');
      div.dataset.p = pi;
      div.style.textAlign = { c: 'center', r: 'right', j: 'justify' }[p.align] || 'left';
      const maxSize = Math.max(...p.runs.map((r) => r.size || 12));
      div.style.lineHeight = String(1.2 * (p.lineHeight || 1));
      div.style.marginTop = pi ? `${(p.spaceBefore || 0) * k}px` : '0';
      div.style.marginBottom = `${(p.spaceAfter || 0) * k}px`;
      div.style.paddingLeft = `${(p.marL || 0) * s}px`;
      div.style.fontSize = `${maxSize * k}px`;
      if (p.bullet) div.classList.add('te-bullet');
      p.runs.forEach((r, ri) => {
        if (r.br) { div.appendChild(document.createElement('br')); return; }
        const span = document.createElement('span');
        span.dataset.r = ri;
        span.style.fontFamily = `"${r.font || 'Inter Tight'}"`;
        span.style.fontSize = `${(r.size || 12) * k}px`;
        span.style.fontWeight = String(r.weight || (r.bold ? 700 : 400));
        span.style.fontStyle = r.italic ? 'italic' : 'normal';
        span.style.color = r.color || '#000';
        if (r.caps) span.style.textTransform = 'uppercase';
        if (r.underline) span.style.textDecoration = 'underline';
        if (r.field) {
          span.dataset.field = r.field;
          span.contentEditable = 'false';
          span.className = filled(this.values[r.field]) ? 'te-field filled' : 'te-field';
          const v = this.values[r.field];
          span.textContent = typeof v === 'string' && v.trim() ? v : r.t;
          span.title = `${this.deck.fields.find((f) => f.key === r.field)?.label || 'Detail'}: click to ${filled(this.values[r.field]) ? 'change' : 'fill'} it`;
        } else span.textContent = r.t;
        div.appendChild(span);
      });
      if (!div.childNodes.length) div.appendChild(document.createElement('br'));
      box.appendChild(div);
    });
    this.$stage.appendChild(box);
    this.editing = { id: el.id, box, before: clone(el.text) };
    this.$svg.querySelector(`[data-el="${CSS.escape(el.id)}"]`)?.classList.add('is-editing');
    // Formatting bar
    const bar = document.createElement('div');
    bar.className = 'te-bar';
    render(bar, html`<button type="button" data-cmd="bold" aria-label="Bold" title="Bold (Ctrl+B)"><b>B</b></button><button type="button" data-cmd="italic" aria-label="Italic" title="Italic (Ctrl+I)"><i>I</i></button><span class="te-fit" data-fit role="status"></span><button type="button" data-cmd="done" class="primary">Done</button>`);
    bar.style.left = box.style.left;
    if (el.y / H < 0.12) bar.style.top = `calc(${(Math.min(H, el.y + el.h) / H) * 100}% + 8px)`; else bar.style.top = `calc(${box.style.top} - 42px)`;
    this.$stage.appendChild(bar);
    this.editing.bar = bar;
    bar.addEventListener('mousedown', (ev) => ev.preventDefault());
    bar.addEventListener('click', (ev) => { const c = ev.target.closest('[data-cmd]')?.dataset.cmd; if (c === 'done') this.finishText(); else if (c) document.execCommand(c); });
    box.addEventListener('keydown', (ev) => {
      if (ev.key === 'Escape') { ev.preventDefault(); this.finishText(); }
      if ((ev.metaKey || ev.ctrlKey) && ['b', 'i'].includes(ev.key.toLowerCase())) { ev.preventDefault(); document.execCommand(ev.key.toLowerCase() === 'b' ? 'bold' : 'italic'); }
      ev.stopPropagation();
    });
    const checkFit = debounce(() => {
      if (!this.editing) return;
      const t = { ...this.editing.before, paras: this.parseEditor(box, this.editing.before) };
      const over = layoutText(t, el.w, el.h, { values: this.values, room: el.type === 'text' ? textRoom(this.slide(), el, this.deck) : 0 }).overflow;
      box.classList.toggle('over', over);
      const f = bar.querySelector('[data-fit]');
      if (f) f.textContent = over ? 'Too long for this space: shorten it' : '';
    }, 150);
    box.addEventListener('input', checkFit);
    box.addEventListener('keydown', (ev) => { if (ev.key === 'Tab') { ev.preventDefault(); const list = this.slide().elements.filter((x) => x.text); const i = list.findIndex((x) => x.id === el.id); const nx = list[(i + (ev.shiftKey ? -1 : 1) + list.length) % list.length]; if (nx && nx.id !== el.id) { this.finishText(); this.editText(nx); } } });
    box.addEventListener('paste', (ev) => { ev.preventDefault(); const t = (ev.clipboardData || window.clipboardData).getData('text/plain'); document.execCommand('insertText', false, t); });
    box.addEventListener('blur', () => setTimeout(() => { if (this.editing && !this.editing.box.contains(document.activeElement)) this.finishText(); }, 120));
    box.addEventListener('click', (ev) => { const f = ev.target.closest('[data-field]'); if (f) { const r = f.getBoundingClientRect(); this.finishText(); this.fillPopover(f.dataset.field, r); } });
    box.focus();
    let range = null;
    if (ev && document.caretRangeFromPoint) range = document.caretRangeFromPoint(ev.clientX, ev.clientY);
    else if (ev && document.caretPositionFromPoint) { const cp = document.caretPositionFromPoint(ev.clientX, ev.clientY); if (cp) { range = document.createRange(); range.setStart(cp.offsetNode, cp.offset); } }
    if (!range || !box.contains(range.startContainer) || range.startContainer.parentElement?.closest('[data-field]')) { range = document.createRange(); range.selectNodeContents(box); range.collapse(false); }
    const sel = window.getSelection(); sel.removeAllRanges(); sel.addRange(range);
    checkFit();
  }
  finishText() {
    const ed = this.editing;
    if (!ed) return;
    this.editing = null;
    const el = this.el(ed.id);
    if (el) {
      const paras = this.parseEditor(ed.box, ed.before);
      const next = { ...ed.before, paras };
      if (JSON.stringify(next.paras) !== JSON.stringify(ed.before.paras)) {
        this.pushUndo();
        el.text = next;
        this.track('text.edit', { element: el.id });
        this.changed();
      }
    }
    ed.box.remove();
    ed.bar.remove();
    this.drawStage();
  }
  /** Turn the edited DOM back into paragraphs and runs, keeping each run's template style. */
  parseEditor(box, before) {
    const out = [];
    const tplPara = (i) => before.paras[Math.min(i, before.paras.length - 1)] || before.paras[0];
    const blocks = [...box.childNodes].filter((n) => n.nodeType === 1 || (n.nodeType === 3 && n.textContent.trim()));
    blocks.forEach((blk, bi) => {
      const pi = blk.dataset?.p != null ? Number(blk.dataset.p) : Math.min(bi, before.paras.length - 1);
      const tp = tplPara(pi);
      const base = tp.runs.find((r) => !r.field) || tp.runs[0] || { font: 'Inter Tight', size: 14, color: '#1C300B' };
      const runs = [];
      const walk = (node, style) => {
        if (node.nodeType === 3) {
          const t = node.textContent.replace(/\u00a0/g, ' ');
          if (!t) return;
          const last = runs[runs.length - 1];
          const r = { ...style.run, t, bold: style.bold ?? style.run.bold, italic: style.italic ?? style.run.italic };
          delete r.field; delete r.br;
          if (last && !last.field && !last.br && last.bold === r.bold && last.italic === r.italic && last.color === r.color && last.size === r.size && last.font === r.font) last.t += t; else runs.push(r);
          return;
        }
        if (node.nodeType !== 1) return;
        if (node.tagName === 'BR') { if (node.nextSibling || runs.length) runs.push({ ...style.run, t: '', br: true }); return; }
        if (node.dataset.field) {
          const orig = tp.runs.find((r) => r.field === node.dataset.field) || before.paras.flatMap((p) => p.runs).find((r) => r.field === node.dataset.field);
          runs.push({ ...(orig || style.run), field: node.dataset.field, t: orig ? orig.t : node.textContent });
          return;
        }
        const st = { ...style };
        if (node.dataset.r != null && tp.runs[Number(node.dataset.r)]) st.run = tp.runs[Number(node.dataset.r)];
        const tag = node.tagName;
        if (tag === 'B' || tag === 'STRONG') st.bold = true;
        if (tag === 'I' || tag === 'EM') st.italic = true;
        const fw = node.style?.fontWeight;
        if (fw && node.dataset.r == null) st.bold = Number(fw) >= 600 || fw === 'bold';
        if (node.style?.fontStyle === 'italic' && node.dataset.r == null) st.italic = true;
        if (tag === 'DIV' && node !== box && runs.length && style !== st) { /* nested block: flatten */ }
        node.childNodes.forEach((c) => walk(c, st));
      };
      if (blk.nodeType === 3) walk(blk, { run: base }); else walk(blk, { run: base });
      while (runs.length && runs[runs.length - 1].br) runs.pop();
      out.push({ ...tp, runs: runs.length ? runs : [{ ...base, t: '' }] });
    });
    return out.length ? out : [{ ...before.paras[0], runs: [{ ...(before.paras[0]?.runs[0] || {}), t: '' }] }];
  }

  // ------------------------------------------------------------------ element operations
  textSize(dir) {
    const el = this.el(this.sel);
    if (!el?.text) return;
    const tplEl = this.templateEl(el);
    this.pushUndo();
    el.text.paras.forEach((p, pi) => p.runs.forEach((r, ri) => {
      const base = tplEl?.text?.paras[pi]?.runs[ri]?.size || r.size || 12;
      r.size = clamp(Math.round((r.size || 12) + dir * Math.max(1, Math.round(base * 0.08))), Math.round(base * 0.6), Math.round(base * 1.4));
    }));
    this.track('text.edit', { element: el.id, detail: { size: dir } });
    this.changed();
    this.drawInspector();
  }
  textAlign(a) { const el = this.el(this.sel); if (!el?.text) return; this.pushUndo(); el.text.paras.forEach((p) => { p.align = a; }); this.track('text.edit', { element: el.id }); this.changed(); this.drawInspector(); }
  /** Text colours for this element: the deck's colours that read well on what is behind it (a few, never clashing). */
  swatches(el) { const size = Math.max(...(el.text?.paras || []).flatMap((p) => p.runs.map((r) => r.size || 12)), 12); return readableColors(this.brand(), this.deck.palette, colorBehind(this.slide(), el, this.brand()), size); }
  textColor(c) { const el = this.el(this.sel); if (!el?.text || el.design) return; if (!this.swatches(el).includes(String(c).toUpperCase())) return; this.pushUndo(); el.text.paras.forEach((p) => p.runs.forEach((r) => { r.color = c; })); this.track('text.edit', { element: el.id }); this.changed(); }
  templateEl(el) { const src = this.tpl?.slides.find((s) => s.id === this.slide().source); return src?.elements.find((e) => e.id === el.id); }
  duplicateEl() {
    const el = this.el(this.sel);
    if (!el || el.design) return;
    if (el.group) {
      const list = this.members(el), b = this.bounds(list), H = this.deck.size.h;
      const s = this.slide(), g = uid('g'), dy = b.y + b.h * 2 + 12 <= H ? b.h + 12 : 12;
      this.pushUndo();
      const copies = list.map((m) => ({ ...clone(m), id: uid('e'), group: g, y: m.y + dy, x: m.x + (dy === 12 ? 12 : 0) }));
      s.elements.push(...copies);
      this.track('element.add', { element: copies[0].id, detail: { type: 'infographic', from: 'duplicate' } });
      this.changed();
      this.select(copies.find((c) => c.text)?.id || copies[0].id);
      return;
    }
    this.pushUndo();
    const copy = { ...clone(el), id: uid('e'), x: el.x + 12, y: el.y + 12 };
    this.keepInside(copy);
    const s = this.slide();
    s.elements.splice(s.elements.indexOf(el) + 1, 0, copy);
    this.track('element.add', { element: copy.id, detail: { type: el.type, from: 'duplicate' } });
    this.changed();
    this.select(copy.id);
  }
  removeEl() {
    const el = this.el(this.sel);
    if (!el || el.design) return;
    this.pushUndo();
    const s = this.slide();
    const gone = new Set(this.members(el));
    s.elements = s.elements.filter((x) => !gone.has(x));
    this.track('element.remove', { element: el.id, detail: { type: el.group ? 'infographic' : el.type } });
    this.sel = null;
    this.changed();
    this.panel = 'insert';
    this.drawPanel();
    toast('Removed.', { action: 'Undo', onAction: () => this.undo() });
  }
  ungroup() {
    const el = this.el(this.sel);
    if (!el?.group) return;
    this.pushUndo();
    this.members(el).forEach((m) => { delete m.group; });
    this.track('element.edit', { element: el.id, detail: { ungroup: true } });
    this.changed();
    this.drawPanel();
    toast('Ungrouped. Each part now moves on its own.', { action: 'Undo', onAction: () => this.undo() });
  }
  /** Colour options for an infographic (or a chart): { list, cur } or null. */
  colourOptions(el) {
    if (this.readOnly || !(el.group || el.type === 'chart') || !this.movable(el)) return null;
    const tone = this.tone();
    const kit = this.brand();
    const parts = this.members(el);
    // Only colours that visibly change this infographic (some layouts have no part where a mid-tone stays readable).
    const look = (c) => JSON.stringify(recolorInfographic(clone(parts), kit, tone, c).map((m) => [m.fill?.color, m.stroke?.color, m.colors, m.text?.paras[0]?.runs[0]?.color]));
    const seen = new Set();
    const list = schemes(kit, tone).filter((c) => { const k = look(c); if (seen.has(k)) return false; seen.add(k); return true; });
    const cur = parts.find((m) => m.scheme)?.scheme || list[0];
    return list.length > 1 ? { list, cur: list.includes(cur) ? cur : list[0] } : null;
  }
  setScheme(color) {
    const el = this.el(this.sel);
    const opt = el && this.colourOptions(el);
    if (!opt || !opt.list.includes(color)) return;
    this.pushUndo();
    const kit = this.brand(), tone = this.tone();
    const list = this.members(el);
    recolorInfographic(list, kit, tone, color);
    this.track('element.edit', { element: el.id, detail: { scheme: color } });
    this.changed();
    this.drawInspector();
  }
  /** Off-white or off-black for new infographics: the person's choice, else this slide's. */
  igTone() { return this.igToneSel || this.tone(); }
  /** Open the Add panel at the charts and infographics. */
  showInfographics() {
    if (this.editing) this.finishText();
    this.sel = null;
    this.drawOverlay();
    if (this.panelMin) { this.panel = 'insert'; this.flyout = true; this.drawPanel(); this.applyFold(); } else { this.panel = 'insert'; this.drawPanel(); }
    const grid = this.$panel.querySelector('.ig-grid');
    grid?.previousElementSibling?.previousElementSibling?.scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    grid?.querySelector('button')?.focus({ preventScroll: true });
  }
  /** A preview of each infographic on a blank slide in this tone (cached; the kit doesn't change while editing). */
  igPreview(id, tone) {
    this.igCache = this.igCache || {};
    const k = `${id}:${tone}`;
    if (!this.igCache[k]) {
      const kit = this.brand();
      const sl = blankSlide(kit, tone, this.deck.size);
      sl.elements = sl.elements.filter((e) => e.role === 'brand' || e.role === 'headline');
      const h = sl.elements.find((e) => e.role === 'headline');
      if (h) h.text.paras[0].runs[0].t = INFOGRAPHICS.find((g) => g.id === id)?.name || '';
      sl.elements.push(...buildInfographic(id, kit, tone, infographicArea(kit, sl, this.deck.size)));
      this.igCache[k] = sl;
    }
    return this.igCache[k];
  }
  /** Is the infographic area of this blank slide free (only the eyebrow, headline and brand furniture)? */
  igRoom(s) {
    const a = infographicArea(this.brand(), s, this.deck.size);
    return !s.elements.some((e) => e.role !== 'brand' && e.role !== 'eyebrow' && e.role !== 'headline' && e.x < a.x + a.w && e.x + e.w > a.x && e.y < a.y + a.h && e.y + e.h > a.y);
  }
  /** Add an infographic: in the open area of a blank slide, or on a new blank slide after this one. */
  insertInfographic(id, opts = {}) {
    if (this.readOnly || !INFOGRAPHICS.some((g) => g.id === id)) return;
    if (this.editing) this.finishText();
    const kit = this.brand();
    const cur = this.slide();
    const tone = opts.tone || this.tone(cur);
    let s = cur, added = false;
    this.pushUndo();
    if (opts.newSlide || !cur.blank || cur.blank !== tone || !this.igRoom(cur)) {
      s = blankSlide(kit, tone, this.deck.size);
      const g = INFOGRAPHICS.find((x) => x.id === id);
      s.name = g.name;
      this.deck.slides.splice(this.cur + 1, 0, s);
      this.cur += 1;
      this.orderDirty = true;
      added = true;
      this.track('slide.add', { slide: null, detail: { blank: tone, infographic: id } });
    }
    const els = buildInfographic(id, kit, s.blank || tone, infographicArea(kit, s, this.deck.size));
    s.elements.push(...els);
    this.track('element.add', { element: els[0].id, detail: { type: 'infographic', id } });
    this.changed(added);
    this.select(els.find((e) => e.text)?.id || els[0].id);
    if (added && !opts.newSlide) toast(cur.blank && cur.blank !== tone ? `Added on a new ${tone === 'dark' ? 'off-black' : 'off-white'} slide after this one.` : cur.blank ? 'Added on a new slide after this one: this slide’s open area is taken.' : 'Added on a new blank slide after this one, so the template’s layout stays as it is.', { action: 'Undo', onAction: () => this.undo(), ms: 7000 });
  }
  reorderEl(dir) {
    const s = this.slide(); const el = this.el(this.sel);
    if (!el || el.design || el.group) return;
    const i = s.elements.indexOf(el); const j = clamp(i + dir, 0, s.elements.length - 1);
    if (i === j) return;
    this.pushUndo();
    s.elements.splice(i, 1); s.elements.splice(j, 0, el);
    this.changed();
  }
  /** The brand voice notes for one text, with one-click fixes (only wording a person changed is checked). */
  voiceFor(el) {
    const v = this.voice || checkDeck(this.voiceDeck());
    const sid = this.slide().id;
    const list = v.issues.filter((is) => is.elementId === el.id && is.slideId === sid);
    const sev = { error: 'Must fix', warning: 'Check', tip: 'Tip' };
    if (!list.length) return html`<p class="ok sm">${ICON.check} On brand voice.</p>`;
    return html`<h3 class="h3">Brand voice</h3><ul class="voice-list plain">${list.map((is) => html`<li class="vi vi-${is.severity}"><span class="vi-sev">${sev[is.severity]}</span> <q>${is.match}</q> <span class="sm">${is.message}</span>
      <div class="row">${(is.suggestions || []).slice(0, 3).map((sug, si) => html`<button type="button" class="btn sm" data-vfix="${v.issues.indexOf(is)}:${si}">Use “${sug}”</button>`)}
      <button type="button" class="btn sm ghost" data-vai="${v.issues.indexOf(is)}">Suggest a rewrite</button></div></li>`)}</ul>`;
  }
  /** The detail (field) marker on the slide under a screen point, if any: { key, rect }. */
  fieldAt(x, y) {
    for (const r of this.$svg.querySelectorAll('.fld[data-field]')) {
      const b = r.getBoundingClientRect();
      if (x >= b.left - 2 && x <= b.right + 2 && y >= b.top - 2 && y <= b.bottom + 2) return { key: r.dataset.field, rect: b };
    }
    return null;
  }
  /** A small box right on the slide to fill one detail; it fills every slide that uses it. */
  fillPopover(key, rect) {
    this.closePopover();
    const f = this.deck.fields.find((x) => x.key === key) || { key, label: key };
    const where = (fieldSlides(this.deck).get(key) || []).filter((i) => i !== this.cur).map((i) => this.slideNumber(i));
    const long = f.multiline || /process|lockdown|details|drop-in|description|timeline|insert xx/i.test(f.label);
    const v = typeof this.values[key] === 'string' ? this.values[key] : '';
    const pop = document.createElement('div');
    pop.className = 'fp';
    pop.setAttribute('role', 'dialog');
    pop.setAttribute('aria-label', f.label);
    render(pop, html`<label class="fp-l" for="fp-in">${f.label}</label>
      ${long ? html`<textarea class="input" id="fp-in" rows="3" placeholder="${f.sample || ''}">${v}</textarea>` : html`<input class="input" id="fp-in" value="${v}" placeholder="${f.sample || ''}" autocomplete="off" />`}
      <p class="fp-m">${where.length ? html`Fills ${where.length === 1 ? 'slide' : 'slides'} ${where.join(', ')} too.` : ''}</p>
      <div class="fp-a"><button type="button" class="link sm" data-fp-skip>Leave this slide out</button><button type="button" class="btn sm primary" data-fp-done>Done</button></div>`);
    const wrap = this.main.querySelector('[data-wrap]');
    const wb = wrap.getBoundingClientRect();
    pop.style.left = `${Math.max(8, Math.min(wb.width - 300, rect.left - wb.left + wrap.scrollLeft))}px`;
    pop.style.top = `${rect.bottom - wb.top + wrap.scrollTop + 8}px`;
    wrap.appendChild(pop);
    this.popover = pop;
    const input = pop.querySelector('#fp-in');
    input.focus();
    input.select();
    input.addEventListener('input', () => { this.values = { ...this.values, [key]: input.value }; this.dirtyValues = true; this.refreshForValues(); if (this.form) this.form.setValues(this.values); });
    input.addEventListener('change', () => this.events.push({ kind: 'field.fill', slide: null, element: key }));
    pop.addEventListener('keydown', (e) => { if (e.key === 'Escape' || (e.key === 'Enter' && !long)) { e.preventDefault(); this.closePopover(); } e.stopPropagation(); });
    pop.addEventListener('click', (e) => { if (e.target.closest('[data-fp-done]')) this.closePopover(); if (e.target.closest('[data-fp-skip]')) { this.closePopover(); this.toggleSkip(this.cur); toast('Left out. Bring it back from the slide list or Details.'); } });
    setTimeout(() => { this.onPopOut = (e) => { if (this.popover && !this.popover.contains(e.target)) this.closePopover(); }; document.addEventListener('pointerdown', this.onPopOut); }, 0);
  }
  closePopover() {
    if (!this.popover) return;
    this.popover.remove();
    this.popover = null;
    document.removeEventListener('pointerdown', this.onPopOut);
    this.drawBadges();
    if (this.panel === 'customize' && this.form) this.form.redraw();
  }
  /** Does an added picture, table or chart cover the template's text or pictures? */
  coversTemplate(el, at = el) {
    const s = this.slide();
    return s.elements.some((o) => o.id !== el.id && (o.text || o.type === 'image' || o.type === 'table') && this.fromTemplate(o, s) && !(o.type === 'shape' && !o.text)
      && at.x < o.x + o.w - 2 && at.x + at.w > o.x + 2 && at.y < o.y + o.h - 2 && at.y + at.h > o.y + 2);
  }
  /** An open area on this slide for something new of w × h (shrinking it if needed), or null. */
  freeSpot(w, h) {
    const W = this.deck.size.w, H = this.deck.size.h;
    const busy = this.slide().elements.filter((o) => !(o.type === 'shape' && !o.text)).map((o) => ({ x: o.x - 6, y: o.y - 6, w: o.w + 12, h: o.h + 12 }));
    for (const k of [1, 0.8, 0.6, 0.45]) {
      const ww = w * k, hh = h * k;
      for (let y = 24; y + hh <= H - 24; y += 8) for (let x = 24; x + ww <= W - 24; x += 8) {
        if (!busy.some((b) => x < b.x + b.w && x + ww > b.x && y < b.y + b.h && y + hh > b.y)) return { x, y, w: ww, h: hh, k };
      }
    }
    return null;
  }
  /** Add text in one of the deck's styles (a blank slide only). */
  insertStyle(id) {
    const s = this.slide();
    if (!s.blank) return;
    const kit = this.brand();
    const st = kit.styles.find((x) => x.id === id);
    if (!st) return;
    const w = Math.min(kit.margin.right - kit.margin.x, Math.max(140, (st.sample || '').length * st.size * 0.55));
    const h = st.size * 1.3;
    const spot = this.freeSpot(w, h);
    if (!spot) { toast('There’s no open area left on this slide.', { error: true }); return; }
    const el = styledText(kit, st, this.tone(), { x: spot.x, y: spot.y, w: Math.max(w, spot.w), h }, st.sample || st.name);
    this.pushUndo();
    s.elements.push(el);
    this.track('element.add', { element: el.id, detail: { type: 'text', style: st.name } });
    this.changed();
    this.select(el.id);
    setTimeout(() => this.editText(el), 30);
  }
  /** Correct the slide to the deck's brand; template content is never touched. */
  runBrandCheck() {
    if (this.editing) this.finishText();
    const s = this.slide();
    const r = brandCheck(s, this.brand(), this.deck, (el) => this.fromTemplate(el, s));
    if (!r.changed) { toast('On brand. Nothing to fix on this slide.'); return; }
    this.pushUndo();
    s.elements = r.slide.elements;
    this.track('brand.check', { detail: { fixes: r.fixes.length } });
    this.changed();
    toast(`Brand check: ${r.fixes.join('; ')}.`, { action: 'Undo', onAction: () => this.undo(), ms: 9000 });
  }
  async replaceImage() {
    const el = this.el(this.sel);
    if (!el || el.type !== 'image') return;
    const pic = await pickPicture();
    if (!pic) return;
    this.pushUndo();
    el.media = pic.id;
    this.deck.media[pic.id] = { w: pic.w, h: pic.h, mime: pic.mime };
    this.newMedia = { ...(this.newMedia || {}), [pic.id]: this.deck.media[pic.id] };
    el.crop = coverCrop(pic, el);
    this.track('image.insert', { element: el.id, detail: { source: pic.source } });
    this.changed();
  }

  /** A body text style from this slide (or the deck) for new text boxes and tables. */
  bodyStyle() {
    const runs = [];
    for (const s of [this.slide(), ...this.deck.slides]) for (const el of s.elements) if (el.text) el.text.paras.forEach((p) => p.runs.forEach((r) => { if (r.t && r.t.trim().length > 20 && !r.field) runs.push(r); }));
    const r = runs.sort((a, b) => Math.abs((a.size || 12) - 14) - Math.abs((b.size || 12) - 14))[0] || { font: 'Inter Tight', size: 14, color: '#1C300B' };
    const dark = isDark(this.slide().bg?.color) || !!this.slide().bg?.image;
    const color = dark ? (this.deck.palette.find((c) => !isDark(c)) || '#F5F6EE') : (this.deck.palette.find((c) => isDark(c)) || '#1C300B');
    return { font: r.font, size: Math.max(12, Math.min(18, r.size || 14)), color, bold: false, italic: false };
  }
  async insert(kind) {
    if (this.readOnly) return;
    const s = this.slide();
    const st = this.bodyStyle();
    let el;
    if (kind === 'text') {
      if (!s.blank) { toast('Text boxes go on blank slides. On template slides, click the text to change it.'); return; }
      const kit = this.brand();
      el = styledText(kit, kit.body, this.tone(), { x: kit.margin.x, y: 140, w: 320, h: kit.body.size * 3.6 }, 'Your text');
    } else if (kind === 'image') {
      const pic = await pickPicture();
      if (!pic) return;
      const ar = pic.w && pic.h ? pic.w / pic.h : 1.5;
      const w = ar >= 1 ? 300 : 200 * ar; const h = w / ar;
      el = { id: uid('e'), type: 'image', x: (this.deck.size.w - w) / 2, y: (this.deck.size.h - h) / 2, w, h, rot: 0, alpha: 1, design: false, media: pic.id, crop: { l: 0, t: 0, r: 0, b: 0 }, radius: 0 };
      this.deck.media[pic.id] = { w: pic.w, h: pic.h, mime: pic.mime };
      this.newMedia = { ...(this.newMedia || {}), [pic.id]: this.deck.media[pic.id] };
    } else if (kind === 'table') {
      // Words straight on the slide, no cell fills (owner, 21 Dec 2026): off-black on off-white, off-white on off-black.
      const kit = this.brand(), tone = this.tone();
      const ink = kit.text[tone], bgc = kit.bg[tone];
      const rule = (wd, c) => ({ color: c, width: wd, alpha: 1 });
      const soft = ink === bgc ? ink : mixHex(bgc, ink, 0.25);
      const cell = (t, hdr) => ({ text: { anchor: 'm', inset: [6, 4, 6, 4], wrap: true, fit: 'none', paras: [{ align: 'l', level: 0, bullet: null, marL: 0, indent: 0, lineHeight: 1, spaceBefore: 0, spaceAfter: 0, runs: [{ font: hdr ? kit.label.font : kit.body.font, size: hdr ? kit.label.size : Math.min(12, kit.body.size), bold: hdr ? kit.label.weight >= 700 : kit.body.weight >= 700, italic: false, color: ink, caps: hdr ? !!kit.label.caps : undefined, t: hdr && kit.label.caps ? t.toUpperCase() : t }] }] }, fill: null, borders: { t: null, r: null, b: hdr ? rule(1.25, ink) : rule(0.75, soft), l: null } });
      el = { id: uid('e'), type: 'table', x: 60, y: 110, w: 600, h: 120, rot: 0, alpha: 1, design: false, cols: [200, 200, 200], rows: [{ h: 30, cells: [cell('Heading', true), cell('Heading', true), cell('Heading', true)] }, { h: 30, cells: [cell(''), cell(''), cell('')] }, { h: 30, cells: [cell(''), cell(''), cell('')] }] };
    } else if (kind === 'chart') {
      const bgc = this.slide().bg?.color || '#FFFFFF';
      const contrast = this.deck.palette.filter((c) => Math.abs(lum(c) - lum(bgc)) > 0.3);
      el = { id: uid('e'), type: 'chart', x: 110, y: 100, w: 500, h: 250, rot: 0, alpha: 1, design: false, kind: 'column', data: { labels: ['Before', 'After'], series: [{ name: 'Value', values: [40, 70] }] }, colors: (contrast.length ? contrast : ['#DAFF6B', '#F0764A']).slice(0, 5), font: st.font, textColor: isDark(this.slide().bg?.color) ? '#F5F6EE' : '#1C300B', legend: true, labels: true };
    }
    if (!el) return;
    const spot = this.freeSpot(el.w, el.h);
    if (!spot) { toast('There’s no open area on this slide for that, and it can’t cover the template’s text. Add a slide for it instead.', { error: true, ms: 7000 }); return; }
    if (el.type === 'table') { el.cols = el.cols.map((c) => c * spot.k); el.rows.forEach((r) => { r.h *= spot.k; }); }
    Object.assign(el, { x: spot.x, y: spot.y, w: spot.w, h: spot.h });
    this.pushUndo();
    s.elements.push(el);
    this.track(kind === 'image' ? 'image.insert' : 'element.add', { element: el.id, detail: { type: kind } });
    this.changed();
    this.select(el.id);
    if (kind === 'text') setTimeout(() => this.editText(el), 30);
  }
  tableOp(op) {
    const el = this.el(this.sel);
    if (!el || el.type !== 'table') return;
    this.pushUndo();
    const blank = (c) => ({ ...clone(c), text: c.text ? { ...clone(c.text), paras: [{ ...clone(c.text.paras[0]), runs: [{ ...clone(c.text.paras[0].runs[0]), t: '' }] }] } : null, hidden: undefined, span: undefined });
    if (op === 'row+') { const last = el.rows[el.rows.length - 1]; el.rows.push({ h: last.h, cells: last.cells.map(blank) }); }
    if (op === 'row-' && el.rows.length > 1) el.rows.pop();
    if (op === 'col+') { el.cols.push(el.cols[el.cols.length - 1]); el.rows.forEach((r) => r.cells.push(blank(r.cells[r.cells.length - 1]))); }
    if (op === 'col-' && el.cols.length > 1) { el.cols.pop(); el.rows.forEach((r) => r.cells.pop()); }
    el.w = el.cols.reduce((a, b) => a + b, 0) * (el.w / Math.max(1, el.cols.reduce((a, b) => a + b, 0)));
    this.track('table.edit', { element: el.id, detail: { op } });
    this.changed();
    this.drawInspector();
  }
  chartOp(op) {
    const el = this.el(this.sel);
    if (!el || el.type !== 'chart') return;
    this.pushUndo();
    const d = el.data;
    if (op === 'row+') { d.labels.push(`Item ${d.labels.length + 1}`); d.series.forEach((s) => s.values.push(0)); }
    if (op === 'row-' && d.labels.length > 1) { d.labels.pop(); d.series.forEach((s) => s.values.pop()); }
    if (op === 'series+' && d.series.length < 4) d.series.push({ name: `Series ${d.series.length + 1}`, values: d.labels.map(() => 0) });
    if (op === 'series-' && d.series.length > 1) d.series.pop();
    this.track('chart.edit', { element: el.id, detail: { op } });
    this.changed();
    this.drawInspector();
  }
  panelInput(e, committed = false) {
    const t = e.target;
    const el = this.el(this.sel);
    if (!el || this.readOnly) return;
    if (t.dataset.cell) {
      const [ri, ci] = t.dataset.cell.split(':').map(Number);
      const cell = el.rows[ri]?.cells[ci];
      if (!cell) return;
      if (!this._cellUndo) { this.pushUndo(); this._cellUndo = true; setTimeout(() => { this._cellUndo = false; }, 1500); }
      const base = cell.text?.paras[0]?.runs.find((r) => !r.field) || cell.text?.paras[0]?.runs[0] || this.bodyStyle();
      const tp = cell.text?.paras[0] || { align: 'l', level: 0, bullet: null, marL: 0, indent: 0, lineHeight: 1, spaceBefore: 0, spaceAfter: 0 };
      cell.text = { ...(cell.text || { anchor: 't', inset: [6, 4, 6, 4], wrap: true, fit: 'none' }), paras: t.value.split('\n').map((line) => ({ ...tp, runs: [{ ...base, t: line, field: undefined }] })) };
      if (committed) this.track('table.edit', { element: el.id });
      this.changedSoon();
    } else if (t.dataset.chartKind) { this.pushUndo(); el.kind = t.value; this.track('chart.edit', { element: el.id }); this.changed(); this.drawInspector(); }
    else if (t.dataset.label != null) { el.data.labels[Number(t.dataset.label)] = t.value.slice(0, 40); this.changedSoon(); }
    else if (t.dataset.seriesName != null) { el.data.series[Number(t.dataset.seriesName)].name = t.value.slice(0, 40); this.changedSoon(); }
    else if (t.dataset.val) { const [si, li] = t.dataset.val.split(':').map(Number); const n = Number(String(t.value).replace(/[^0-9.-]/g, '')); el.data.series[si].values[li] = Number.isFinite(n) ? n : 0; this.changedSoon(); if (committed) this.track('chart.edit', { element: el.id }); }
  }
  changedSoon = debounce(() => this.changed(), 300);

  // ------------------------------------------------------------------ slides
  goSlide(i) {
    if (this.editing) this.finishText();
    if (i < 0 || i >= this.deck.slides.length) return;
    this.cur = i;
    this.sel = null;
    if (this.panel === 'item') this.panel = 'insert';
    this.drawRail(); this.drawStage(); this.drawNotes();
    if (this.panel === 'insert') this.drawInsert();
    api(`decks/${this.id}/presence`, { method: 'POST', body: { slide: this.slide().id } }).then((r) => { this.presence = r.presence; this.drawPeople(); }).catch(() => {});
  }
  moveSlide(from, to) {
    if (from == null || to < 0 || to >= this.deck.slides.length || from === to) return;
    this.pushUndo();
    const [s] = this.deck.slides.splice(from, 1);
    this.deck.slides.splice(to, 0, s);
    this.cur = to;
    this.track('slide.reorder', { slide: s.source || s.id, detail: { from, to } });
    this.orderDirty = true;
    this.changed(true);
  }
  duplicateSlide(i) {
    const s = this.deck.slides[i];
    this.pushUndo();
    const copy = { ...clone(s), id: uid('s'), rev: 0, added: true, internal: false };
    this.deck.slides.splice(i + 1, 0, copy);
    this.cur = i + 1;
    this.track('slide.duplicate', { slide: s.source || s.id });
    this.orderDirty = true;
    this.changed(true);
  }
  toggleSkip(i) {
    const s = this.deck.slides[i];
    if (s.internal) { toast('Rep-only slides are never shown. They stay in the deck as your guide.'); return; }
    this.pushUndo();
    s.skip = !s.skip;
    this.track(s.skip ? 'slide.skip' : 'slide.unskip', { slide: s.source || s.id });
    this.changed(true);
    this.drawBadges();
    if (this.panel === 'insert') this.drawInsert();
  }
  async removeSlide(i) {
    const s = this.deck.slides[i];
    if (this.deck.slides.length <= 1) return;
    if (!(await confirmDialog('Delete this slide?', `“${s.name}” will be removed from this deck. You can add it back from Add slide, or undo.`, { ok: 'Delete slide', danger: true }))) return;
    this.pushUndo();
    this.deck.slides.splice(i, 1);
    this.cur = clamp(this.cur >= i ? this.cur - 1 : this.cur, 0, this.deck.slides.length - 1);
    this.track('slide.remove', { slide: s.source || s.id });
    this.orderDirty = true;
    this.removedSlides = [...(this.removedSlides || []), s.id];
    this.changed(true);
    toast('Slide deleted.', { action: 'Undo', onAction: () => this.undo() });
  }
  slideMenu(i, btn) {
    const s = this.deck.slides[i];
    menu(btn, [
      ['Duplicate', () => this.duplicateSlide(i)],
      [s.internal ? null : s.skip ? 'Include in the deck' : 'Skip (keep, but don’t show)', () => this.toggleSkip(i)],
      ['Move up', () => this.moveSlide(i, i - 1), i === 0],
      ['Move down', () => this.moveSlide(i, i + 1), i === this.deck.slides.length - 1],
      ['Delete', () => this.removeSlide(i), this.deck.slides.length <= 1, true],
    ]);
  }
  addSlideDialog() {
    const srcDeck = this.tpl && this.tpl.slides.length ? this.tpl : this.deck;
    const src = srcDeck.slides.filter((s) => !s.internal);
    const { dlg, close } = openDialog(html`<div class="dlg"><header class="dlg-head"><h2 id="as-h">Add a slide</h2>${closeX}</header>
      <h3 class="h3">Start blank</h3>
      <ul class="layout-grid blank-grid">${['light', 'dark'].map((tone) => html`<li class="layout"><button type="button" class="blank-pick" data-blank="${tone}"><span class="deck-thumb">${thumbHtml(blankSlide(this.brand(), tone, this.deck.size), this.deck, this.values)}</span>
        <strong class="sm">${tone === 'dark' ? 'Off-black' : 'Off-white'}</strong><span class="muted sm">An eyebrow and a headline in the deck’s type; add text, pictures, tables and charts.</span></button></li>`)}</ul>
      <h3 class="h3">Chart or infographic</h3>
      <div class="row ig-tone" role="radiogroup" aria-label="Background"><label><input type="radio" name="ig-tone" value="light" ${this.tone() === 'light' ? 'checked' : ''} /> Off-white</label><label><input type="radio" name="ig-tone" value="dark" ${this.tone() === 'dark' ? 'checked' : ''} /> Off-black</label></div>
      <ul class="layout-grid ig-slides">${INFOGRAPHICS.map((g) => html`<li class="layout"><button type="button" class="blank-pick" data-ig-slide="${g.id}"><span class="deck-thumb" data-ig-thumb="${g.id}">${thumbHtml(this.igPreview(g.id, this.tone()), this.deck, {})}</span>
        <strong class="sm">${g.name}</strong><span class="muted sm">${g.about}</span></button></li>`)}</ul>
      <h3 class="h3">From the template</h3>
      <p class="muted sm">These match the deck’s design. “Blank” keeps the design and clears the content for you to write.</p>
      <ul class="layout-grid">${src.map((s, k) => html`<li class="layout"><span class="deck-thumb">${thumbHtml(s, srcDeck, this.values)}</span><strong class="sm">${s.name}</strong>
        <span class="row"><button type="button" class="btn sm" data-add="${k}">Add as is</button><button type="button" class="btn sm ghost" data-add-blank="${k}">Add blank</button></span></li>`)}</ul></div>`, { wide: true, labelledBy: 'as-h' });
    dlg.addEventListener('change', (e) => {
      if (e.target.name !== 'ig-tone') return;
      dlg.querySelectorAll('[data-ig-thumb]').forEach((t) => render(t, html`${thumbHtml(this.igPreview(t.dataset.igThumb, e.target.value), this.deck, {})}`));
    });
    dlg.addEventListener('click', (e) => {
      const ig = e.target.closest('[data-ig-slide]');
      if (ig) { const tone = dlg.querySelector('[name="ig-tone"]:checked')?.value || 'light'; close(); this.insertInfographic(ig.dataset.igSlide, { tone, newSlide: true }); return; }
      const bl = e.target.closest('[data-blank]');
      if (bl) {
        const ns = blankSlide(this.brand(), bl.dataset.blank, this.deck.size);
        this.pushUndo();
        this.deck.slides.splice(this.cur + 1, 0, ns);
        this.cur += 1;
        this.track('slide.add', { slide: null, detail: { blank: bl.dataset.blank } });
        this.orderDirty = true;
        this.changed(true);
        close();
        this.panel = 'insert';
        this.drawPanel();
        return;
      }
      const b = e.target.closest('[data-add],[data-add-blank]');
      if (!b) return;
      const s = src[Number(b.dataset.add ?? b.dataset.addBlank)];
      const blank = b.dataset.addBlank != null;
      const ns = { ...clone(s), id: uid('s'), source: s.source || s.id, rev: 0, added: true, skip: false, internal: false };
      if (srcDeck === this.tpl) for (const [mid, m] of Object.entries(this.tpl.media)) if (!this.deck.media[mid]) { this.deck.media[mid] = m; this.newMedia = { ...(this.newMedia || {}), [mid]: m }; }
      if (blank) {
        ns.notes = '';
        ns.elements = ns.elements.filter((el) => el.design || el.type === 'text' || el.type === 'shape').map((el) => {
          if (el.design || !el.text) return el;
          return { ...el, text: { ...el.text, paras: [{ ...el.text.paras[0], runs: [{ ...el.text.paras[0].runs.find((r) => !r.field) || el.text.paras[0].runs[0], t: 'Add your text', field: undefined }] }] } };
        });
        ns.name = `${s.name} (blank)`;
      }
      this.pushUndo();
      this.deck.slides.splice(this.cur + 1, 0, ns);
      this.cur += 1;
      this.track('slide.add', { slide: ns.source, detail: { blank } });
      this.orderDirty = true;
      this.changed(true);
      close();
    });
  }

  // ------------------------------------------------------------------ undo
  pushUndo() {
    this.undoStack.push(JSON.stringify({ slides: this.deck.slides, cur: this.cur }));
    if (this.undoStack.length > 100) this.undoStack.shift();
    this.redoStack = [];
  }
  undo() {
    const s = this.undoStack.pop();
    if (!s) return;
    this.redoStack.push(JSON.stringify({ slides: this.deck.slides, cur: this.cur }));
    this.restore(JSON.parse(s));
  }
  redo() {
    const s = this.redoStack.pop();
    if (!s) return;
    this.undoStack.push(JSON.stringify({ slides: this.deck.slides, cur: this.cur }));
    this.restore(JSON.parse(s));
  }
  restore(st) {
    this.deck.slides = st.slides;
    this.cur = clamp(st.cur, 0, this.deck.slides.length - 1);
    this.sel = null;
    this.orderDirty = true;
    this.changed(true);
  }

  // ------------------------------------------------------------------ save / sync
  snapshot() { return { slides: new Map(this.deck.slides.map((s) => [s.id, JSON.stringify(s)])), order: this.deck.slides.map((s) => s.id).join(','), values: JSON.stringify(this.values), title: this.meta.title }; }
  isDirty() {
    if (this.readOnly) return false;
    const snap = this.saved;
    if (this.titleDirty || this.dirtyValues || this.events.length) return true;
    if (this.deck.slides.map((s) => s.id).join(',') !== snap.order) return true;
    return this.deck.slides.some((s) => snap.slides.get(s.id) !== JSON.stringify(s));
  }
  changed(full = false) {
    if (full) { this.drawRail(); this.drawStage(); this.drawNotes(); }
    else { this.drawStage(); this.redrawThumb(); }
    if (this.panel === 'item') this.drawInspectorSoon(); else if (this.panel === 'voice') this.drawVoiceSoon();
    this.drawBadgesSoon();
    this.queueSave();
  }
  drawInspectorSoon = debounce(() => { if (this.panel === 'item' && !this.$panel.contains(document.activeElement)) this.drawInspector(); }, 200);
  drawVoiceSoon = debounce(() => { if (this.panel === 'voice') this.drawVoice(); }, 400);
  drawBadgesSoon = debounce(() => this.drawBadges(), 400);
  queueSave() {
    if (this.readOnly) return;
    this.setStatus('Unsaved changes');
    clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => this.save(), SAVE_DELAY);
  }
  setStatus(t) { if (this.$status) this.$status.textContent = t; }
  async save(beacon = false) {
    if (this.readOnly || !this.isDirty()) return;
    if (this.saving && !beacon) { this.saveAgain = true; return; }
    const snap = this.saved;
    const slides = {};
    for (const s of this.deck.slides) { const j = JSON.stringify(s); if (snap.slides.get(s.id) !== j) slides[s.id] = s; }
    for (const id of snap.slides.keys()) if (!this.deck.slides.some((s) => s.id === id)) slides[id] = null;
    const body = { base: this.version, slides, order: this.deck.slides.map((s) => s.id), events: this.events.splice(0) };
    if (this.dirtyValues) body.values = this.values;
    if (this.titleDirty) body.title = this.meta.title;
    if (this.newMedia) { body.media = this.newMedia; }
    const pending = this.snapshot();
    if (beacon) {
      try { fetch(`/api/decks/${this.id}`, { method: 'PATCH', keepalive: true, headers: { 'content-type': 'application/json', 'x-yondr-builder': '1' }, body: JSON.stringify(body) }); } catch { /* best effort */ }
      return;
    }
    this.setStatus('Saving…');
    this.saving = api(`decks/${this.id}`, { method: 'PATCH', body });
    try {
      const r = await this.saving;
      this.version = r.version;
      for (const s of this.deck.slides) if (r.revs[s.id] != null) s.rev = r.revs[s.id];
      this.saved = this.snapshot();
      // Anything changed while saving stays dirty: compare against what we sent
      for (const [sid, j] of pending.slides) { const cur = this.deck.slides.find((x) => x.id === sid); if (cur && JSON.stringify({ ...cur, rev: undefined }) !== JSON.stringify({ ...JSON.parse(j), rev: undefined })) this.saved.slides.set(sid, j); }
      if (pending.values !== JSON.stringify(this.values)) this.saved.values = pending.values; else this.dirtyValues = false;
      this.titleDirty = false;
      this.newMedia = null;
      if (r.conflicts && r.conflicts.length) await this.resolveConflicts(r.conflicts);
      this.setStatus(this.isDirty() ? 'Unsaved changes' : `Saved ${new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`);
    } catch (e) {
      this.events.unshift(...body.events);
      this.setStatus(e.status === 0 ? 'Offline: will save when you’re back' : 'Not saved');
      if (e.status !== 0) showError(e);
      clearTimeout(this.saveTimer);
      this.saveTimer = setTimeout(() => this.save(), 5000);
    } finally {
      this.saving = null;
      if (this.saveAgain) { this.saveAgain = false; this.queueSave(); }
    }
  }
  async resolveConflicts(list) {
    for (const c of list) {
      const i = this.deck.slides.findIndex((s) => s.id === c.id);
      const keepMine = await confirmDialog(`Slide ${i + 1} was changed by a colleague`, 'Someone else edited this slide while you were editing it. Keep your version (theirs is replaced) or take theirs (yours is replaced)?', { ok: 'Keep mine' });
      if (keepMine) { this.deck.slides[i].rev = c.theirs.rev; } else { this.deck.slides[i] = c.theirs; this.saved.slides.set(c.id, JSON.stringify(c.theirs)); }
    }
    this.changed(true);
  }
  async poll() {
    if (document.hidden) return;
    try {
      if (this.isDirty() && !this.saving) await this.save();
      const r = await api(`decks/${this.id}/state?since=${this.version}`, { quiet: true });
      this.presence = r.presence || [];
      this.drawPeople();
      if (!r.slides || r.version <= this.version || this.saving || this.editing) return;
      // Someone else saved: take their slides where we have no unsaved change.
      const mine = new Set(this.deck.slides.filter((s) => this.saved.slides.get(s.id) !== JSON.stringify(s)).map((s) => s.id));
      const theirs = new Map(r.slides.map((s) => [s.id, s]));
      const next = r.order.map((sid) => (mine.has(sid) ? this.deck.slides.find((s) => s.id === sid) : theirs.get(sid))).filter(Boolean);
      for (const s of this.deck.slides) if (mine.has(s.id) && !next.includes(s)) next.push(s);
      const curId = this.slide()?.id;
      this.deck.slides = next;
      Object.assign(this.deck.media, r.media || {});
      if (!this.dirtyValues && r.values) { this.values = r.values; if (this.form && !this.$panel.contains(document.activeElement)) this.form.setValues(this.values); }
      if (r.title && !this.titleDirty) { this.meta.title = r.title; const t = this.main.querySelector('[data-title]'); if (t && document.activeElement !== t) t.value = r.title; }
      this.version = r.version;
      this.saved = this.snapshot();
      for (const id of mine) this.saved.slides.set(id, '');
      this.cur = Math.max(0, this.deck.slides.findIndex((s) => s.id === curId));
      this.drawRail(); this.drawStage(); this.drawNotes(); this.drawBadges();
      toast(`${nameOf(r.updated_by)} made changes. You’re seeing them now.`, { ms: 3000 });
    } catch { /* quiet: next poll */ }
  }

  // ------------------------------------------------------------------ brand voice
  voiceFix(spec) {
    const [ii, si] = spec.split(':').map(Number);
    const is = this.voice.issues[ii];
    const sug = is?.suggestions?.[si];
    if (!is || sug == null) return;
    const s = this.deck.slides.find((x) => x.id === is.slideId);
    this.pushUndo();
    if (is.path === 'notes') s.notes = applySuggestion(s.notes, is, sug);
    else {
      const el = s.elements.find((x) => x.id === is.elementId);
      const run = is.path.row != null ? el.rows[is.path.row].cells[is.path.col].text.paras[is.path.para].runs[is.path.run] : el.text.paras[is.path.para].runs[is.path.run];
      run.t = applySuggestion(run.t, is, sug);
    }
    this.events.push({ kind: 'voice.fix', slide: s.source || s.id, element: is.elementId, detail: { rule: is.rule } });
    this.goSlide(this.deck.slides.indexOf(s));
    this.changed(true);
    this.panel = 'voice';
    this.drawBadges();
    this.drawVoice();
  }
  async voiceAi(ii, btn) {
    const is = this.voice.issues[ii];
    const s = this.deck.slides.find((x) => x.id === is.slideId);
    const el = s?.elements.find((x) => x.id === is.elementId);
    if (!el || !el.text) { toast('Rewrites work on text boxes.'); return; }
    const text = el.text.paras.map((p) => p.runs.map((r) => r.t).join('')).join('\n');
    btn.disabled = true; btn.textContent = 'Thinking…';
    try {
      const r = await api('voice/suggest', { method: 'POST', body: { text, issues: this.voice.issues.filter((x) => x.elementId === el.id).map((x) => ({ rule: x.rule, match: x.match, message: x.message })) } });
      if (!r.rewrites?.length) { toast(r.error || 'No rewrite this time. Try the suggestions, or reword it yourself.'); btn.disabled = false; btn.textContent = 'Suggest a rewrite'; return; }
      const { dlg, close } = openDialog(html`<div class="dlg"><header class="dlg-head"><h2 id="ai-h">On-brand rewrites</h2>${closeX}</header>
        <p class="muted sm"><span class="tag">AI draft</span> Check each one before you use it. It keeps your meaning and adds no facts.</p>
        <p class="sm"><strong>Now:</strong> ${text}</p>
        <ol class="plain">${r.rewrites.map((t, k) => html`<li class="rw"><p>${t}</p><button type="button" class="btn sm" data-use="${k}">Use this</button></li>`)}</ol></div>`, { labelledBy: 'ai-h' });
      dlg.addEventListener('click', (e) => {
        const b = e.target.closest('[data-use]');
        if (!b) return;
        const t = r.rewrites[Number(b.dataset.use)];
        this.pushUndo();
        const fields = el.text.paras.flatMap((p) => p.runs.filter((x) => x.field));
        const base = el.text.paras[0].runs.find((x) => !x.field) || el.text.paras[0].runs[0];
        el.text.paras = t.split('\n').map((line, li) => ({ ...el.text.paras[Math.min(li, el.text.paras.length - 1)], runs: [{ ...base, t: line, field: undefined }] }));
        if (fields.length) el.text.paras[el.text.paras.length - 1].runs.push(...fields.map((f) => ({ ...f, t: ` ${f.t}` })));
        this.events.push({ kind: 'voice.fix', slide: s.source || s.id, element: el.id, detail: { ai: true } });
        close();
        this.goSlide(this.deck.slides.indexOf(s));
        this.changed(true);
        this.drawVoice();
      });
    } catch (e) { showError(e); }
    btn.disabled = false; btn.textContent = 'Suggest a rewrite';
  }

  // ------------------------------------------------------------------ share, present, export, more
  async shareDialog() {
    const { dlg } = openDialog(html`<div class="dlg"><header class="dlg-head"><h2 id="sh-h">Share “${this.meta.title}”</h2>${closeX}</header>
      <form class="share-add" data-share-form autocomplete="off">
        <label class="sr-only" for="sh-q">Add Yondr colleagues</label>
        <div class="sh-box" data-box><span class="sh-chips" data-chips></span><input class="sh-q" id="sh-q" data-q placeholder="Add people by name or email" role="combobox" aria-expanded="false" aria-controls="sh-sug" aria-autocomplete="list" /></div>
        <select class="input" name="role" aria-label="What they can do"><option value="edit">Can edit</option><option value="view">Can view</option></select>
        <button class="btn primary" data-send>Share</button>
        <ul class="sh-sug" id="sh-sug" role="listbox" data-sug hidden></ul>
      </form>
      <p class="muted sm">Add as many people as you like, then Share. They sign in with their Yondr account; viewers can present it or make their own copy.</p>
      <p class="sh-msg" data-msg role="status" aria-live="polite"></p>
      <h3 class="h3">People with access</h3>
      <ul class="share-list" data-list></ul></div>`, { labelledBy: 'sh-h' });
    const list = dlg.querySelector('[data-list]');
    const q = dlg.querySelector('[data-q]');
    const sug = dlg.querySelector('[data-sug]');
    const chipsEl = dlg.querySelector('[data-chips]');
    const domain = '@overyondr.com';
    const msgEl = dlg.querySelector('[data-msg]');
    const say = (text, { error = false, undo = null } = {}) => {
      render(msgEl, html`<span>${text}</span>${undo ? html` <button type="button" class="link sm" data-undo>Undo</button>` : ''}`);
      msgEl.classList.toggle('err', error);
      msgEl.querySelector('[data-undo]')?.addEventListener('click', async () => { try { await undo(); draw(); say('Put back.'); } catch (err) { say(err.message, { error: true }); } });
    };
    let chips = [];
    let items = [];
    let idx = -1;
    const draw = () => render(list, html`<li><span class="sh-who">${avatar(this.meta.owner)}<span><strong>${nameOf(this.meta.owner)}</strong><span class="muted sm">${this.meta.owner}</span></span></span><span class="muted sm sh-role-fixed">Owner</span><span></span></li>
      ${this.shares.map((s) => html`<li><span class="sh-who">${avatar(s.email)}<span><strong>${nameOf(s.email)}</strong><span class="muted sm">${s.email}</span></span></span>
        <select class="input sm" data-role="${s.email}" aria-label="What ${nameOf(s.email)} can do"><option value="edit" ${s.role === 'edit' ? 'selected' : ''}>Can edit</option><option value="view" ${s.role === 'view' ? 'selected' : ''}>Can view</option></select>
        <button type="button" class="icon-btn" data-remove="${s.email}" aria-label="Remove ${nameOf(s.email)}" title="Remove">${ICON.x}</button></li>`)}`);
    const drawChips = () => render(chipsEl, html`${chips.map((c) => html`<span class="sh-chip">${c.name || c.email}<button type="button" data-unchip="${c.email}" aria-label="Don’t add ${c.name || c.email}">${ICON.x}</button></span>`)}`);
    const closeSug = () => { sug.hidden = true; q.setAttribute('aria-expanded', 'false'); items = []; idx = -1; };
    const addChip = (email, name = '') => {
      email = String(email || '').trim().toLowerCase();
      if (!email) return false;
      if (!email.includes('@')) email += domain;
      if (!email.endsWith(domain)) { say('Share with a Yondr colleague’s @overyondr.com address.', { error: true }); return false; }
      if (email === this.meta.owner || this.shares.some((s) => s.email === email) || chips.some((c) => c.email === email)) { q.value = ''; closeSug(); return true; }
      chips.push({ email, name: name || nameOf(email) });
      q.value = '';
      closeSug();
      drawChips();
      return true;
    };
    const suggest = debounce(async () => {
      const text = q.value.trim();
      if (!text || !window.YondrPeople?.search) { closeSug(); return; }
      try { items = (await window.YondrPeople.search(text)).filter((p) => !chips.some((c) => c.email === p.email) && !this.shares.some((s) => s.email === p.email) && p.email !== this.meta.owner).slice(0, 6); } catch { items = []; }
      if (q.value.trim() !== text) return;
      idx = items.length ? 0 : -1;
      render(sug, html`${items.map((p, i) => html`<li role="option" id="sh-o${i}" data-pick="${i}" aria-selected="${i === idx}"><strong>${p.name}</strong><span class="muted sm">${[p.title, p.email].filter(Boolean).join(' · ')}</span></li>`)}`);
      sug.hidden = !items.length;
      q.setAttribute('aria-expanded', String(!!items.length));
    }, 120);
    q.addEventListener('input', suggest);
    q.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown' && items.length) { e.preventDefault(); idx = (idx + 1) % items.length; }
      else if (e.key === 'ArrowUp' && items.length) { e.preventDefault(); idx = (idx - 1 + items.length) % items.length; }
      else if (e.key === 'Enter' || e.key === ',' || e.key === ';') {
        if (!q.value.trim() && e.key === 'Enter') return; // an empty field: Enter shares
        e.preventDefault();
        if (idx >= 0 && items[idx]) addChip(items[idx].email, items[idx].name); else addChip(q.value);
        return;
      } else if (e.key === 'Backspace' && !q.value && chips.length) { chips.pop(); drawChips(); return; }
      else if (e.key === 'Escape' && !sug.hidden) { e.preventDefault(); e.stopPropagation(); closeSug(); return; }
      else return;
      sug.querySelectorAll('[data-pick]').forEach((li, i) => li.setAttribute('aria-selected', String(i === idx)));
      q.setAttribute('aria-activedescendant', idx >= 0 ? `sh-o${idx}` : '');
    });
    sug.addEventListener('mousedown', (e) => { const li = e.target.closest('[data-pick]'); if (li) { e.preventDefault(); const p = items[Number(li.dataset.pick)]; if (p) addChip(p.email, p.name); q.focus(); } });
    chipsEl.addEventListener('click', (e) => { const b = e.target.closest('[data-unchip]'); if (b) { chips = chips.filter((c) => c.email !== b.dataset.unchip); drawChips(); q.focus(); } });
    dlg.querySelector('[data-box]').addEventListener('click', (e) => { if (!e.target.closest('button')) q.focus(); });
    draw();
    const put = async (email, role) => { const r = await api(`decks/${this.id}/shares`, { method: 'PUT', body: { email, role } }); this.shares = r.shares; };
    dlg.querySelector('[data-share-form]').addEventListener('submit', async (e) => {
      e.preventDefault();
      if (q.value.trim() && !addChip(q.value)) return;
      if (!chips.length) { q.focus(); say('Add at least one person first.', { error: true }); return; }
      const role = e.target.role.value;
      const btn = dlg.querySelector('[data-send]');
      btn.disabled = true;
      const done = [];
      try { for (const c of [...chips]) { await put(c.email, role); done.push(c); chips = chips.filter((x) => x.email !== c.email); } }
      catch (err) { say(err.message, { error: true }); }
      finally { btn.disabled = false; drawChips(); draw(); }
      if (done.length && !chips.length) say(done.length === 1 ? `Shared with ${done[0].name}.` : `Shared with ${done.length} people.`);
    });
    list.addEventListener('change', async (e) => { if (e.target.dataset.role) { try { await put(e.target.dataset.role, e.target.value); draw(); say(`${nameOf(e.target.dataset.role)} can ${e.target.value} now.`); } catch (err) { say(err.message, { error: true }); } } });
    list.addEventListener('click', async (e) => {
      const b = e.target.closest('[data-remove]');
      if (!b) return;
      const email = b.dataset.remove;
      const role = this.shares.find((s) => s.email === email)?.role || 'view';
      try { await put(email, null); draw(); say(`Removed ${nameOf(email)}.`, { undo: () => put(email, role) }); } catch (err) { say(err.message, { error: true }); }
    });
  }
  /** Shown slides with text too long for its space: [{ i, n, name }]. */
  overflowing() {
    const out = [];
    this.deck.slides.forEach((s, i) => { if (s.internal || s.skip) return; if (s.elements.some((el) => el.type === 'text' && this.overflows(el, s))) out.push({ i, n: this.slideNumber(i), name: s.name }); });
    return out;
  }
  async gateCheck(kind, format) {
    const over = this.overflowing();
    if (over.length) {
      const first = over[0];
      toast(`Text is too long for its space on ${over.length === 1 ? `slide ${first.n}` : `slides ${over.map((o) => o.n).join(', ')}`}. Shorten it first, so nothing covers the design.`, { error: true, ms: 8000 });
      this.goSlide(first.i);
      return false;
    }
    if (this.isDirty()) await this.save();
    try { await api(`decks/${this.id}/${kind}`, { method: 'POST', body: { format } }); return true; } catch (e) {
      if (e.status === 422) return this.missingDialog(e.data.missing || [], kind, format);
      throw e;
    }
  }
  /** Before presenting or exporting: the slides that still need details, each with Fill in or Leave out. */
  missingDialog(missing, kind, format) {
    return new Promise((resolve) => {
      const bySlide = new Map();
      for (const m of missing) for (const sl of m.slides || []) { if (!bySlide.has(sl.id)) bySlide.set(sl.id, { ...sl, labels: [] }); bySlide.get(sl.id).labels.push(m.label); }
      const list = [...bySlide.values()].sort((a, b) => a.n - b.n);
      const verb = kind === 'present' ? 'present' : 'export';
      const { dlg, close } = openDialog(html`<div class="dlg"><header class="dlg-head"><h2 id="md-h">${list.length === 1 ? 'One slide still needs details' : `${list.length} slides still need details`}</h2>${closeX}</header>
        <p class="muted sm">Fill them in, or leave out slides you won’t use. Nothing goes out with a placeholder in it.</p>
        <ul class="plain md-list">${list.map((sl) => html`<li data-sid="${sl.id}"><span class="md-n">${sl.n}</span><span class="md-t"><strong>${sl.name || `Slide ${sl.n}`}</strong><span class="muted sm">${sl.labels.length > 3 ? `${sl.labels.slice(0, 2).join(', ')} and ${sl.labels.length - 2} more` : sl.labels.join(', ')}</span></span>
          <button type="button" class="btn sm" data-md-fill="${sl.id}">Fill in</button><button type="button" class="btn sm ghost" data-md-out="${sl.id}">Leave out</button></li>`)}</ul>
        <div class="dlg-actions"><button type="button" class="btn ghost" data-close>Cancel</button><button type="button" class="btn primary" data-md-all>Leave ${list.length === 1 ? 'it' : 'them all'} out and ${verb}</button></div></div>`, { labelledBy: 'md-h' });
      const leaveOut = (ids) => { this.pushUndo(); for (const id of ids) { const s = this.deck.slides.find((x) => x.id === id); if (s && !s.skip) { s.skip = true; this.track('slide.skip', { slide: s.source || s.id }); } } this.changed(true); this.drawBadges(); };
      dlg.addEventListener('click', async (e) => {
        const b = e.target.closest('button');
        if (!b) return;
        if (b.dataset.mdFill) { close(); const i = this.deck.slides.findIndex((s) => s.id === b.dataset.mdFill); if (i >= 0) this.goSlide(i); this.panel = 'customize'; if (this.panelMin) this.flyout = true; this.drawPanel(); resolve(false); return; }
        if (b.dataset.mdOut) { leaveOut([b.dataset.mdOut]); b.closest('li').remove(); if (!dlg.querySelector('[data-sid]')) { close(); resolve(await this.gateCheck(kind, format)); } return; }
        if ('mdAll' in b.dataset) { leaveOut([...dlg.querySelectorAll('[data-sid]')].map((li) => li.dataset.sid)); close(); resolve(await this.gateCheck(kind, format)); return; }
        if ('close' in b.dataset) { close(); resolve(false); }
      });
      dlg.addEventListener('close', () => resolve(false));
    });
  }
  async present() {
    if (!(await this.gateCheck('present'))) return;
    go(`/present/${this.id}?from=${this.cur}`);
  }
  async exportDialog() {
    const { FORMATS } = await import('./export/index.js');
    const { dlg, close } = openDialog(html`<div class="dlg"><header class="dlg-head"><h2 id="ex-h">Export</h2>${closeX}</header>
      <p class="muted sm">Exports are locked: each slide becomes a picture, so the design can’t be changed in other tools. Your speaker notes come with it. Rep-only and skipped slides are left out.</p>
      <ul class="plain ex-list">${FORMATS.map((f) => html`<li><button type="button" class="ex" data-fmt="${f.id}"><strong>${f.label}</strong><span class="muted sm">${f.description}</span></button></li>`)}</ul>
      <p class="sm" data-ex-status role="status"></p></div>`, { labelledBy: 'ex-h' });
    dlg.addEventListener('click', async (e) => {
      const b = e.target.closest('[data-fmt]');
      if (!b) return;
      const st = dlg.querySelector('[data-ex-status]');
      dlg.querySelectorAll('[data-fmt]').forEach((x) => { x.disabled = true; });
      try {
        if (!(await this.gateCheck('export', b.dataset.fmt))) { close(); return; }
        const { exportDeck } = await import('./export-ui.js');
        await exportDeck(this.deck, this.values, this.meta.title, b.dataset.fmt, (msg) => { st.textContent = msg; });
        close();
        toast('Exported. Check your downloads.');
      } catch (err) { showError(err); dlg.querySelectorAll('[data-fmt]').forEach((x) => { x.disabled = false; }); st.textContent = ''; }
    });
  }
  moreMenu(btn) {
    menu(btn, [
      ['Make a copy', async () => { const r = await api(`decks/${this.id}/copy`, { method: 'POST', body: {} }); toast('Copied.'); go(`/decks/${r.id}`); }],
      [this.readOnly ? null : 'Record the outcome (won / lost)…', () => this.outcomeDialog()],
      ['Presenter view', async () => { if (await this.gateCheck('present')) go(`/present/${this.id}?presenter=1&from=${this.cur}`); }],
      [this.role === 'owner' ? 'Move to trash' : null, async () => { if (await confirmDialog('Move to the trash?', 'You can restore it from the trash on your Decks page.', { ok: 'Move to trash', danger: true })) { await api(`decks/${this.id}/trash`, { method: 'POST', body: {} }); go('/'); } }, false, true],
    ]);
  }
  outcomeDialog() {
    const o = this.outcome || {};
    const { dlg, close } = openDialog(html`<form class="dlg" data-oc><header class="dlg-head"><h2 id="oc-h">How did it go?</h2>${closeX}</header>
      <p class="muted sm">Recording the outcome lets the team see which slides show up in decks that win. Use your CRM’s opportunity ID so it can be matched with sales data.</p>
      <label class="field"><span>Stage</span><select class="input" name="stage"><option value="open">Still open</option><option value="won" ${o.stage === 'won' ? 'selected' : ''}>Won</option><option value="lost" ${o.stage === 'lost' ? 'selected' : ''}>Lost</option></select></label>
      <div class="row"><label class="field grow"><span>Amount</span><input class="input" name="amount" inputmode="decimal" value="${o.amount ?? ''}" /></label><label class="field"><span>Currency</span><input class="input" name="currency" value="${o.currency || 'USD'}" maxlength="3" size="4" /></label></div>
      <label class="field"><span>CRM opportunity ID</span><input class="input" name="crm_id" value="${o.crm_id || ''}" /></label>
      <label class="field"><span>Closed on</span><input class="input" type="date" name="closed_at" value="${o.closed_at || ''}" /></label>
      <label class="field"><span>Note</span><textarea class="input" name="note" rows="2">${o.note || ''}</textarea></label>
      <footer class="dlg-foot"><button type="button" class="btn" data-close>Cancel</button><button class="btn primary">Save</button></footer></form>`, { labelledBy: 'oc-h' });
    dlg.querySelector('[data-oc]').addEventListener('submit', async (e) => {
      e.preventDefault();
      const f = Object.fromEntries(new FormData(e.target));
      try { const r = await api(`decks/${this.id}/outcome`, { method: 'PUT', body: f }); this.outcome = r.outcome; close(); toast('Saved.'); } catch (err) { showError(err); }
    });
  }
}

// ------------------------------------------------------------------ helpers
function lum(hex) { if (!hex || hex[0] !== '#') return 1; const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255); return 0.2126 * r + 0.7152 * g + 0.0722 * b; }
function isDark(hex) { if (!hex || hex[0] !== '#') return false; const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255); return 0.2126 * r + 0.7152 * g + 0.0722 * b < 0.45; }
function coverCrop(pic, el) {
  if (!pic.w || !pic.h) return { l: 0, t: 0, r: 0, b: 0 };
  const ir = pic.w / pic.h, br = el.w / el.h;
  if (ir > br) { const c = (1 - br / ir) / 2; return { l: c, r: c, t: 0, b: 0 }; }
  const c = (1 - ir / br) / 2; return { l: 0, r: 0, t: c, b: c };
}
/** A small popup menu anchored to a button. items: [label | null (skip), fn, disabled, danger]. */
function menu(btn, items) {
  document.querySelectorAll('.pop-menu').forEach((m) => m.remove());
  const m = document.createElement('div');
  m.className = 'pop-menu';
  m.setAttribute('role', 'menu');
  render(m, html`${items.filter((it) => it[0]).map((it, k) => html`<button type="button" role="menuitem" data-k="${k}" class="${it[3] ? 'danger' : ''}" ${it[2] ? 'disabled' : ''}>${it[0]}</button>`)}`);
  const list = items.filter((it) => it[0]);
  document.body.appendChild(m);
  const r = btn.getBoundingClientRect();
  m.style.top = `${Math.min(window.innerHeight - m.offsetHeight - 8, r.bottom + 4)}px`;
  m.style.left = `${Math.max(8, Math.min(window.innerWidth - m.offsetWidth - 8, r.right - m.offsetWidth))}px`;
  m.querySelector('button:not([disabled])')?.focus();
  const close = () => { m.remove(); document.removeEventListener('pointerdown', outside, true); btn.focus(); };
  const outside = (e) => { if (!m.contains(e.target)) close(); };
  document.addEventListener('pointerdown', outside, true);
  m.addEventListener('keydown', (e) => {
    const bs = [...m.querySelectorAll('button:not([disabled])')];
    const i = bs.indexOf(document.activeElement);
    if (e.key === 'Escape') { e.preventDefault(); close(); }
    if (e.key === 'ArrowDown') { e.preventDefault(); bs[(i + 1) % bs.length]?.focus(); }
    if (e.key === 'ArrowUp') { e.preventDefault(); bs[(i - 1 + bs.length) % bs.length]?.focus(); }
  });
  m.addEventListener('click', async (e) => { const b = e.target.closest('[data-k]'); if (!b) return; close(); try { await list[Number(b.dataset.k)][1](); } catch (err) { showError(err); } });
}
void $; void esc; void fmtAgo; void promptDialog; void isAdmin;
