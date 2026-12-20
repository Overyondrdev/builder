// Slide thumbnails: the same renderer as the editor, at small size.
import { raw, mediaUrl } from './core.js';
import { slideSvg } from './shared/render.js';

let n = 0;
export function thumbHtml(slide, deck, values = {}, opts = {}) {
  return raw(slideSvg(slide, deck, { mediaUrl, values, idPrefix: `t${(n++).toString(36)}`, markFields: !!opts.markFields, slideNumber: opts.number }));
}
