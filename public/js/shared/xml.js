// A small, dependency-free XML parser for Office files (runs in browsers, Workers and Node: no DOMParser needed).
// Produces { name, attrs, kids, text } nodes. Namespace prefixes are kept in names ('p:sp', 'a:t').
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const decode = (s) => (s.indexOf('&') < 0 ? s : s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e) => {
  if (e[0] === '#') { const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10); return Number.isFinite(n) ? String.fromCodePoint(n) : m; }
  return ENT[e] ?? m;
}));

export function parseXml(src) {
  const root = { name: '#root', attrs: {}, kids: [], text: '' };
  const stack = [root];
  let i = 0;
  const n = src.length;
  while (i < n) {
    const lt = src.indexOf('<', i);
    if (lt < 0) { appendText(stack[stack.length - 1], src.slice(i)); break; }
    if (lt > i) appendText(stack[stack.length - 1], src.slice(i, lt));
    if (src.startsWith('<?', lt)) { i = src.indexOf('?>', lt) + 2; continue; }
    if (src.startsWith('<!--', lt)) { i = src.indexOf('-->', lt) + 3; continue; }
    if (src.startsWith('<![CDATA[', lt)) { const e = src.indexOf(']]>', lt); stack[stack.length - 1].text += src.slice(lt + 9, e); i = e + 3; continue; }
    if (src.startsWith('<!', lt)) { i = src.indexOf('>', lt) + 1; continue; }
    if (src[lt + 1] === '/') { const e = src.indexOf('>', lt); stack.pop(); i = e + 1; continue; }
    // Start tag
    let j = lt + 1;
    while (j < n && !/[\s/>]/.test(src[j])) j++;
    const node = { name: src.slice(lt + 1, j), attrs: {}, kids: [], text: '' };
    // Attributes
    for (;;) {
      while (j < n && /\s/.test(src[j])) j++;
      if (src[j] === '/' || src[j] === '>') break;
      let k = j;
      while (k < n && !/[\s=/>]/.test(src[k])) k++;
      const an = src.slice(j, k);
      while (k < n && /\s/.test(src[k])) k++;
      if (src[k] === '=') {
        k++;
        while (k < n && /\s/.test(src[k])) k++;
        const q = src[k];
        const e = src.indexOf(q, k + 1);
        node.attrs[an] = decode(src.slice(k + 1, e));
        j = e + 1;
      } else { node.attrs[an] = ''; j = k; }
    }
    stack[stack.length - 1].kids.push(node);
    if (src[j] === '/') { i = src.indexOf('>', j) + 1; } else { stack.push(node); i = j + 1; }
  }
  return root.kids.find((k) => k.name) || root;
}
function appendText(node, s) { if (node.name === 'a:t' || node.name === 't' || /\S/.test(s)) node.text += decode(s); }

/** First child (or descendant along a path 'a:b/a:c') with this name. */
export function child(node, path) {
  let cur = node;
  for (const part of path.split('/')) {
    if (!cur) return null;
    cur = cur.kids.find((k) => k.name === part) || null;
  }
  return cur;
}
export const children = (node, name) => (node ? node.kids.filter((k) => k.name === name) : []);
export function walk(node, fn) { fn(node); for (const k of node.kids) walk(k, fn); }
export const attr = (node, name, dflt = null) => (node && node.attrs[name] != null ? node.attrs[name] : dflt);
export const num = (node, name, dflt = null) => { const v = attr(node, name); return v == null || v === '' ? dflt : Number(v); };
