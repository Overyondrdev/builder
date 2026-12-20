// Help: how the Deck Builder works, in plain words.
import { html, render } from './core.js';

export function renderHelp(main) {
  render(main, html`<div class="page narrow prose"><p class="eyebrow">Deck Builder</p><h1>How it works</h1>
    <h2>Start a deck</h2><p>Choose <strong>New deck</strong> and a template. Fill in the areas marked for your audience (school or district name, state, partner schools, photos) now, from a saved profile, or later. Each area is highlighted in yellow on the slides until it’s filled.</p>
    <h2>Edit</h2><ul><li>Click any text to change it. Bold and italic are in the small bar above the text.</li>
      <li>Content blocks can be moved (drag, or arrow keys) and resized (the corner handles). The template’s design (backgrounds, shapes, logos) stays in place: that keeps every deck on brand.</li>
      <li><strong>Add slide</strong> adds a slide from this deck’s template, as is or blank. Drag slides in the left column to reorder them (or Alt + ↑/↓). Skip a slide to keep it without showing it.</li>
      <li>Add text, pictures from the Yondr Asset Library, tables and charts from the toolbar above the slide.</li>
      <li>Speaker notes go under the slide. Only you see them when presenting, and they export with the deck.</li>
      <li>Everything saves automatically. Ctrl/⌘ + Z undoes.</li></ul>
    <h2>Brand voice</h2><p>The <strong>Brand voice</strong> button checks every slide against the Yondr Brand Messaging Guide: product-first wording, “phone free” spelling, internal-only language, figures that don’t match approved proof points, jargon. Use a suggestion with one click, or ask for an on-brand rewrite (an AI draft you review before using).</p>
    <h2>Share and copy</h2><p>Share a deck with colleagues to edit or view. When someone shares a deck with you to view, <strong>Make a copy</strong> to edit your own version.</p>
    <h2>Present</h2><p><strong>Present</strong> works on any device: on this screen (notes hidden), in presenter view with an audience window for a projector or second screen, or with your phone showing your notes and moving the slides. The audience never sees your notes.</p>
    <h2>Export</h2><p>Export to PowerPoint (opens in PowerPoint, Keynote and Google Slides) or PDF, with or without notes pages. Exports are locked: each slide is a picture, so the design can’t be changed in other tools. You can’t export or present until every area for your audience is filled, so no one receives a deck with placeholder text.</p>
    <h2>Profiles</h2><p>Save details you reuse (a district, its schools, its logo and logo mark) under <strong>Profiles</strong>. They’re yours only, and you can edit them any time.</p>
    <h2>Outcomes</h2><p>From a deck’s ⋯ menu, record whether the deal was won or lost and its CRM opportunity ID. This shows the team which slides appear in winning decks.</p>
    <p>Questions or ideas: use the <button type="button" class="link" data-yfb-open>Feedback</button> tab.</p></div>`);
}
