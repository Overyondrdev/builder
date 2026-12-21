# The deck model

One JSON format is shared by everything: the PowerPoint importer (`public/js/shared/pptx-import.js`), the renderers
(`public/js/shared/render-dom.js` for the editor, thumbnails and presenting; `public/js/shared/render-canvas.js` for
export images), the editor and the Worker (validation in `src/model.js`). A **template** and a **deck** have the same
shape; a deck also records which template it came from.

## Units

Everything is in **points** (pt). A 16:9 slide is **720 × 405 pt** (PowerPoint's 10 × 5.625 in). Font sizes are in pt.
Angles in degrees, clockwise. Colours are `#RRGGBB` strings; transparency is a separate `alpha` (0–1).

## Deck

```js
{
  v: 1,
  size: { w: 720, h: 405 },
  fonts: ['Inter Tight', 'Inter'],            // families the slides use (served from /fonts/open/)
  palette: ['#1C300B', '#D7F65B', ...],       // the template's colours: the only colours offered when editing
  fields: [Field],                             // the areas each deck must customise (below)
  slides: [Slide],
  media: { [mediaId]: { w, h, mime } }         // images; bytes at /media/<templateOrDeckId>/<mediaId>
}
```

## Slide

```js
{
  id: 's_ab12cd',
  source: 's_ab12cd',        // the template slide it came from (added slides keep theirs; analytics use it)
  name: 'Be here now',       // short title for the rail and analytics (first title text by default)
  internal: false,           // true: rep guide / hidden divider. Never presented, never exported.
  notes: 'Speaker notes…',   // plain text with \n; exported with the deck, shown only to the presenter
  bg: { color: '#1C300B', image: null | { media, crop } },
  elements: [Element]        // back to front
}
```

## Element

Every element has:

```js
{ id, type, x, y, w, h, rot: 0, alpha: 1, design: true|false }
```

`design: true` = part of the template's design (backgrounds, shapes, logos, dividers): it cannot be moved, resized,
restyled or deleted. Its **text** can still be edited if the element has text. `design: false` = content the person
may move, resize and delete (text boxes, tables, charts, pictures they add, and the template's content blocks).

Types:

- **`shape`**: `{ shape: 'rect' | 'roundRect' | 'ellipse' | 'line' | 'triangle' | 'chevron' | 'arc',
  fill: null | { color, alpha }, stroke: null | { color, width, dash: null | 'dash' | 'dot', alpha },
  radius: 0..0.5 (roundRect, fraction of the short side), flipH, flipV, text?: Text }`.
  A `line` goes from (x, y) to (x + w, y + h), flipped by flipH/flipV.
- **`text`**: a shape with no fill and no stroke: `{ text: Text }`.
- **`image`**: `{ media, crop: { l, t, r, b } (fractions cut off each side), radius, field?: key }`.
  With `field`, it is a slot the person fills (a logo or a photo); until filled it shows its placeholder.
- **`table`**: `{ cols: [widths pt], rows: [{ h, cells: [Cell] }] }`,
  Cell = `{ text: Text, fill: null | { color, alpha }, borders: { t, r, b, l: null | { color, width } }, span?: { c, r } }`
  (merged-away cells are `{ hidden: true }`).
- **`chart`**: `{ kind: 'column' | 'stacked' | 'bar' | 'line' | 'pie' | 'donut', data: { labels: [...], series: [{ name, values: [n] }] },
  colors: [palette colours], legend: true, labels: true, style?: 'brand' }`. `stacked` stacks the series in one column
  per label (total above); `bar` is horizontal (label, bar, value). `style: 'brand'` (and the `stacked` and `bar` kinds
  always) draws the deck's look: no gridlines or value axis, one baseline hairline, values on the bars, small square
  legend keys.

A text run may carry **`ph`** (its placeholder text): while `t === ph` it shows in the editor but is left out of
exports and presenting. Infographic parts carry **`paint`** (the colour role of their fill, stroke, words or chart
colours) and **`scheme`** (the strong colour chosen), so an infographic can be recoloured.

Any element may carry **`group`** (an id shared by the parts of one infographic): the editor moves, copies and removes
the parts together and Brand check treats them as one piece. Removing `group` (Ungroup) makes the parts independent.

## Text

```js
{
  anchor: 't' | 'm' | 'b',
  inset: [l, t, r, b],                 // pt
  wrap: true,
  fit: 'none' | 'shrink',              // shrink: the renderer scales the font down until it fits
  paras: [{
    align: 'l' | 'c' | 'r' | 'j',
    level: 0,                          // list indent level
    bullet: null | { char: '•' } | { auto: '1.' },
    indent: 0, marL: 0,                // pt (hanging bullets)
    lineHeight: 1.0,                   // multiple of the font size (×1.2 line box)
    spaceBefore: 0, spaceAfter: 0,     // pt
    runs: [{
      t: 'Be here now',                // text; '\n' never appears (a line break is { br: true })
      font: 'Inter Tight', size: 40, bold: false, italic: false, underline: false, caps: false,
      color: '#FFFFFF', alpha: 1,
      field?: 'school_name',           // this run IS a customisable area: shows the field's value
      link?: 'https://…'
    }]
  }]
}
```

## Fields (customisable areas)

```js
{ key: 'school_district_name', label: 'School / District name', type: 'text' | 'image' | 'logo',
  hint: 'Shown on the title slide', sample: '[INSERT XX: School / District Name]' }
```

The importer finds them: bracketed text (`[School]`, `[State Name]`, `[District Name 1]`), `INSERT XX…` notes,
`XX` / `XXXXXX` filler and dashed photo boxes saying `INSERT … photo`. Each occurrence becomes a run (or an image
element) with `field: key`. Fields are matched to a person's **profiles** by key, so the same key across templates
(`school_name`, `district_name`, `state`, `logo`, …) fills from one profile. A deck can't be exported or presented
until every field used on a slide that will be shown has a value (internal slides don't count).

Values live on the deck, not in the slides: `deck.values = { [key]: string | { media } }`.
