"""PDF decks whose pages are pictures (exported flattened, with an invisible OCR text layer: font "Glyphless").

For each page:
  - the text comes from the invisible layer (what it says and where each line's baseline is);
  - its font is the brand type: Yondr Exposure for headings, Yondr Milling for body text, at the size that makes the
    line exactly as wide as it is in the picture (measured with the real font files);
  - small labels set in capitals in the picture are detected from the ink and kept in capitals;
  - its colour is sampled from the picture's pixels (snapped to the deck's palette);
  - the design layer is the picture with each line painted over in the colour around it (a highlight behind a
    placeholder goes too), so the text can be edited without the old text showing through.
Measuring needs the font files (licensed: kept outside the repository; pass their folder with --fonts).
"""
import io
import re
from collections import Counter

import pymupdf
from PIL import Image, ImageDraw, ImageFont

SLIDE_W = 720.0
BG_WIDTH = 1920
ASC = 0.93
LINE = 1.2
FIELD_RE = re.compile(r'\[|\]|INSERT\s+XX|\bX{4,}\b')

FACES = {
    ('Yondr Exposure', 400): '205tf-exposure-20-61ae5f52',
    ('Yondr Exposure', 500): '205tf-exposure-30-eff83a20',
    ('Yondr Exposure', 700): '205tf-exposure-50-d8bdf740',
    ('Yondr Milling', 400): '205tf-milling-triplex1mm-98ffbd27',
    ('Yondr Milling', 700): '205tf-milling-triplex1-5mm-0f69044f',
}


def is_raster(doc):
    """True when every page is one big picture and its text is invisible OCR."""
    fonts = {f[3] for p in doc for f in p.get_fonts()}
    return bool(fonts) and all('Glyphless' in f or 'GlyphLess' in f for f in fonts)


class Measure:
    def __init__(self, folder):
        self.fonts = {k: ImageFont.truetype(f'{folder}/{v}.ttf', 100) for k, v in FACES.items()}

    def width100(self, family, weight, text):
        return self.fonts[(family, weight)].getlength(text)

    def coverage(self, family, weight, text, px_size, box_h):
        """Ink share of `text` drawn at px_size in a box of height box_h (as the line's box in the picture)."""
        f = ImageFont.truetype(self.fonts[(family, weight)].path, max(6, int(round(px_size))))
        w = int(f.getlength(text)) + 2
        h = int(round(box_h)) + 2
        im = Image.new('L', (max(4, w), max(4, h)), 0)
        d = ImageDraw.Draw(im)
        asc, desc = f.getmetrics()
        d.text((0, h - 1 - desc - (h - asc - desc) / 2), text, font=f, fill=255, anchor='ls')
        data = im.getdata()
        return sum(1 for v in data if v > 128) / max(1, len(data))


def lum(c):
    r, g, b = c[:3]
    return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255


def dist(a, b):
    return sum((x - y) ** 2 for x, y in zip(a[:3], b[:3])) ** 0.5


def median_color(pixels):
    if not pixels:
        return (255, 255, 255)
    rs, gs, bs = sorted(p[0] for p in pixels), sorted(p[1] for p in pixels), sorted(p[2] for p in pixels)
    m = len(pixels) // 2
    return (rs[m], gs[m], bs[m])


def ring(img, box, m):
    """Pixels in a ring m px outside box (x0, y0, x1, y1), clipped to the image."""
    W, H = img.size
    x0, y0, x1, y1 = [int(round(v)) for v in box]
    px = img.load()
    out = []
    for x in range(max(0, x0 - m), min(W, x1 + m), 2):
        for y in (y0 - m, y1 + m):
            if 0 <= y < H:
                out.append(px[x, y])
    for y in range(max(0, y0 - m), min(H, y1 + m), 2):
        for x in (x0 - m, x1 + m):
            if 0 <= x < W:
                out.append(px[x, y])
    return out


def dominant(img, box):
    """The most common colour in the box (text covers a minority of a line's area): its background."""
    x0, y0, x1, y1 = [int(round(v)) for v in box]
    px = img.load()
    W, H = img.size
    c = Counter()
    for y in range(max(0, y0), min(H, y1), 2):
        for x in range(max(0, x0), min(W, x1), 2):
            p = px[x, y]
            c[(p[0] // 12, p[1] // 12, p[2] // 12)] += 1
    if not c:
        return (255, 255, 255)
    q = c.most_common(1)[0][0]
    pts = [px[x, y] for y in range(max(0, y0), min(H, y1), 2) for x in range(max(0, x0), min(W, x1), 2)
           if (px[x, y][0] // 12, px[x, y][1] // 12, px[x, y][2] // 12) == q]
    return median_color(pts)


def coverage(img, box, bg):
    """Share of the box covered by ink (pixels clearly unlike the background)."""
    x0, y0, x1, y1 = [int(round(v)) for v in box]
    px = img.load()
    W, H = img.size
    n = tot = 0
    for y in range(max(0, y0), min(H, y1)):
        for x in range(max(0, x0), min(W, x1), 2):
            tot += 1
            if dist(px[x, y], bg) > 60:
                n += 1
    return n / max(1, tot)


def ink(img, box, bg):
    """Text colour and an ink mask profile inside box: (colour, rows) where rows = ink count per row."""
    x0, y0, x1, y1 = [int(round(v)) for v in box]
    px = img.load()
    W, H = img.size
    far = []
    rows = []
    maxd = 1
    samples = []
    for y in range(max(0, y0), min(H, y1)):
        for x in range(max(0, x0), min(W, x1), 2):
            samples.append((y, px[x, y]))
    for _, p in samples:
        maxd = max(maxd, dist(p, bg))
    thr = max(40, maxd * 0.55)
    counts = Counter()
    for y, p in samples:
        if dist(p, bg) >= thr:
            far.append(p)
            counts[y] += 1
    rows = [counts.get(y, 0) for y in range(max(0, y0), min(H, y1))]
    return median_color(far) if far else (0, 0, 0), rows


def looks_capitals(rows):
    """Capitals fill their height evenly; lower case has sparse ascender rows above the x-height."""
    ink_rows = [i for i, c in enumerate(rows) if c > 0]
    if len(ink_rows) < 6:
        return False
    top, bottom = ink_rows[0], ink_rows[-1]
    h = bottom - top + 1
    band = lambda a, b: sum(rows[top + int(h * a): top + int(h * b)]) / max(1, int(h * b) - int(h * a))
    return band(0.0, 0.25) > 0.65 * band(0.35, 0.85)


def snap(c, palette):
    best = min(palette, key=lambda p: dist(p, c))
    return best if dist(best, c) < 60 else c


def hexc(c):
    return '#%02X%02X%02X' % tuple(max(0, min(255, int(v))) for v in c[:3])


def convert_raster(doc, out, fonts_dir):
    measure = Measure(fonts_dir)
    slides, media = [], {}
    raw_lines = []
    pages = []
    for n, page in enumerate(doc):
        k = SLIDE_W / page.rect.width
        zoom = BG_WIDTH / page.rect.width
        pix = page.get_pixmap(matrix=pymupdf.Matrix(zoom, zoom), alpha=False)
        img = Image.open(io.BytesIO(pix.tobytes('png'))).convert('RGB')
        data = page.get_text('dict')
        lines = []
        for b in data['blocks']:
            if b.get('type') != 0:
                continue
            for l in b['lines']:
                spans = [s for s in l['spans'] if s['text'].strip()]
                if not spans:
                    continue
                # Split a line at wide gaps (columns).
                seg = []
                for s in spans:
                    if seg and s['bbox'][0] - seg[-1]['bbox'][2] > max(s['size'] * 1.2, 12):
                        lines.append(seg)
                        seg = []
                    seg.append(s)
                lines.append(seg)
        page_lines = []
        for seg in lines:
            text = ''.join(s['text'] for s in seg).rstrip()
            x0 = min(s['bbox'][0] for s in seg)
            x1 = max(s['bbox'][2] for s in seg if s['text'].strip())
            y0 = min(s['bbox'][1] for s in seg)
            y1 = max(s['bbox'][3] for s in seg)
            base = seg[0]['origin'][1]
            box = [v * zoom for v in (x0, y0, x1, y1)]
            bg = dominant(img, box)
            spans = []
            for s in seg:
                sb = [v * zoom for v in s['bbox']]
                own = dominant(img, sb)
                col, rows = ink(img, sb, own)  # a word on a highlight has its own background
                field = bool(FIELD_RE.search(s['text']))
                hl, around = False, own
                if field:  # a placeholder highlight: its background differs from just above it
                    h = sb[3] - sb[1]
                    around = dominant(img, [sb[0], sb[1] - h * 0.8, sb[2], sb[1] - h * 0.15])
                    hl = dist(own, around) > 60
                spans.append({'t': s['text'], 'color': col, 'rows': rows, 'field': field, 'hl': hl, 'own': own,
                              'around': around})
            _, rows = ink(img, box, bg)
            ocr = max(s['size'] for s in seg)
            page_lines.append({'text': text, 'x0': x0, 'x1': x1, 'y0': y0, 'y1': y1, 'base': base, 'ocr': ocr, 'bg': bg,
                               'box': box, 'spans': spans, 'caps': looks_capitals(rows) and any(ch.islower() for ch in text)})
        # A highlight that wraps: the lines right below a highlighted placeholder, on the same highlight colour.
        for l in sorted(page_lines, key=lambda m: m['y0']):
            hls = [sp for sp in l['spans'] if sp['hl']]
            if not hls:
                continue
            for m in page_lines:
                gap = m['y0'] - l['y1']
                if m is l or not (-1 < gap < (l['y1'] - l['y0']) * 0.9) or abs(m['x0'] - l['x0']) > 40:
                    continue
                for sp in m['spans']:
                    if not sp['hl'] and dist(sp['own'], hls[-1]['own']) < 30:
                        sp.update({'hl': True, 'field': True, 'around': hls[-1]['around']})
        # Words on a highlight (placeholders): the highlight goes, so they take the colour of the text around them.
        for l in page_lines:
            near = [sp['color'] for sp in l['spans'] if not sp['hl']]
            for sp in l['spans']:
                if not sp['hl']:
                    continue
                same = Counter(tuple(o['color']) for m in page_lines for o in m['spans']
                               if not o['hl'] and dist(o['own'], sp['around']) < 40)
                if near:
                    sp['color'] = near[-1]
                elif same:
                    sp['color'] = same.most_common(1)[0][0]
        pages.append((page, img, k, zoom, page_lines))
        raw_lines.extend(page_lines)

    # The deck's text colours: the common ones become its palette; each line snaps to the nearest.
    counts = Counter(tuple(min(255, round(v / 8) * 8) for v in sp['color']) for l in raw_lines for sp in l['spans'])
    palette = [c for c, _ in counts.most_common(8)]

    for n, (page, img, k, zoom, page_lines) in enumerate(pages):
        draw = ImageDraw.Draw(img)
        elements = []
        # Fonts and sizes: the size that makes the line as wide as in the picture.
        for l in page_lines:
            if l['caps']:
                # Capital labels are letter-spaced: wider than the text as read would be at its size. Body text,
                # figures and brackets (which fool the ink profile) are not.
                wl = measure.width100('Yondr Milling', 400, l['text']) * l['ocr'] / 100
                l['caps'] = (l['x1'] - l['x0']) >= 0.985 * wl
            text = l['text'].upper() if l['caps'] else l['text']
            family = 'Yondr Exposure' if l['ocr'] >= 19 and not l['caps'] else 'Yondr Milling'
            # The weight whose ink matches the picture's; then the size that matches the line's width.
            target = coverage(img, l['box'], l['bg'])
            best = None
            for weight in ([400, 500, 700] if family == 'Yondr Exposure' else [400, 700]):
                w100 = measure.width100(family, weight, text) or 1
                size = (l['x1'] - l['x0']) / w100 * 100
                if size > l['ocr'] * 1.6 or size < l['ocr'] * 0.5:
                    size = l['ocr'] * 0.95
                cov = measure.coverage(family, weight, text, size * zoom, l['box'][3] - l['box'][1])
                score = abs(cov - target)
                l.setdefault('scores', {})[weight] = (score, size)
                if best is None or score < best[0]:
                    best = (score, weight, size)
            _, weight, size = best
            l.update({'family': family, 'size': size, 'shown': text, 'weight': weight})
        # Peers agree: a line takes the weight most of its peers (same face, similar size) have when that
        # weight's ink is nearly as close; short lines and figures are unreliable on their own.
        for l in page_lines:
            peers = [p for p in page_lines if p is not l and p['family'] == l['family']
                     and abs(p['ocr'] - l['ocr']) < max(1.5, l['ocr'] * 0.16)]
            if not peers:
                continue
            common = Counter(p['weight'] for p in peers).most_common(1)[0][0]
            if common != l['weight'] and common in l['scores']:
                sc, sz = l['scores'][common]
                if sc <= l['scores'][l['weight']][0] * 1.5 + 0.01:
                    l.update({'weight': common, 'size': sz})
        # Group lines into boxes: same font and size, one below the other, aligned.
        page_lines.sort(key=lambda l: (round(l['base'], 1), l['x0']))
        groups = []
        for l in page_lines:
            placed = False
            for g in groups:
                p = g[-1]
                gap = l['base'] - p['base']
                open_bracket = p['text'].count('[') > p['text'].count(']')
                same = p['family'] == l['family'] and p.get('weight') == l.get('weight') and (abs(p['ocr'] - l['ocr']) < max(1.5, p['ocr'] * 0.16) or open_bracket)
                numbered = re.match(r'^\s*(\d{1,2}[.)]?|0\d\.?)(\s|$)', l['text'])
                steady = len(g) < 2 or abs(gap - (g[-1]['base'] - g[-2]['base'])) < p['size'] * 0.25
                first_gap_ok = len(g) >= 2 or gap < p['size'] * 1.5
                same = same and not numbered and steady and first_gap_ok
                aligned = abs(l['x0'] - p['x0']) < 3 or abs((l['x0'] + l['x1']) / 2 - (p['x0'] + p['x1']) / 2) < 3
                ov = min(l['x1'], p['x1']) - max(l['x0'], p['x0'])
                if same and 0 < gap < p['size'] * 1.9 and aligned and ov > 0:
                    g.append(l)
                    placed = True
                    break
            if not placed:
                groups.append([l])
        for g in groups:
            sizes = sorted(l['size'] for l in g)
            size = sizes[len(sizes) // 2]
            paras = [[g[0]]]
            for p, l in zip(g, g[1:]):
                if re.match(r'^\s*[•■●▪◦]', l['text']):
                    paras.append([l])
                else:
                    paras[-1].append(l)
            gaps = [b['base'] - a['base'] for a, b in zip(g, g[1:])]
            lh = (sum(gaps) / len(gaps)) / (size * LINE) if gaps else 1.0
            lefts = [l['x0'] for l in g]
            centres = [(l['x0'] + l['x1']) / 2 for l in g]
            align = 'c' if len(g) > 1 and max(lefts) - min(lefts) > 3 and max(centres) - min(centres) < 3 else 'l'
            out_paras = []
            for pl in paras:
                runs = []
                for li, l in enumerate(pl):
                    for si, sp in enumerate(l['spans']):
                        t = sp['t'].upper() if l['caps'] else sp['t']
                        if li > 0 and si == 0 and runs and not runs[-1]['t'].endswith((' ', '-', '/')):
                            runs[-1]['t'] += ' '
                        col = hexc(snap(tuple(min(255, round(v / 8) * 8) for v in sp['color']), palette))
                        run = {'t': t, 'font': l['family'], 'size': round(size * k, 2), 'bold': l['weight'] >= 700, 'italic': False, 'color': col}
                        if l['weight'] not in (400, 700):
                            run['weight'] = l['weight']
                        if runs and runs[-1]['color'] == col and runs[-1]['font'] == run['font'] and runs[-1]['bold'] == run['bold']:
                            runs[-1]['t'] += t
                        else:
                            runs.append(run)
                if runs:
                    runs[-1]['t'] = runs[-1]['t'].rstrip()
                out_paras.append({'align': align, 'level': 0, 'bullet': None, 'marL': 0, 'indent': 0,
                                  'lineHeight': round(max(0.8, min(2.2, lh)), 3), 'spaceBefore': 0, 'spaceAfter': 0, 'runs': runs})
            x0, x1 = min(l['x0'] for l in g), max(l['x1'] for l in g)
            top = g[0]['base'] - size * ASC
            bottom = g[-1]['base'] + size * (LINE - ASC)
            text = ' '.join(l['shown'] for l in g)
            footer = bool(re.search(r'©|all rights reserved', text, re.I)) or (size * k <= 9 and top * k > 340)
            elements.append({'id': f'p{n + 1}e{len(elements) + 1}', 'type': 'text', 'x': round(x0 * k, 2), 'y': round(top * k, 2),
                             'w': round(min((x1 - x0) * 1.05 * k + 3, SLIDE_W - x0 * k), 2), 'h': round((bottom - top) * k, 2),
                             'rot': 0, 'alpha': 1, 'design': footer,
                             'text': {'anchor': 't', 'inset': [0, 0, 0, 0], 'wrap': True, 'fit': 'none', 'paras': out_paras}})
        # The design layer: paint each line out with the colour around it (wider for placeholders, so their highlight goes).
        for l in page_lines:
            pad = max(3, l['size'] * zoom * 0.14)
            x0, y0, x1, y1 = l['box']
            bg = l['bg']
            field = any(sp['field'] for sp in l['spans'])
            if field:
                for m in (10, 16, 24, 34):
                    c = median_color(ring(img, l['box'], m))
                    if dist(c, bg) > 30:
                        bg, pad = c, m - 2
                        break
            if l['text'].lstrip()[:1] in '•·▪◦-–':
                x0 -= l['size'] * zoom * 0.8  # OCR boxes start after the picture's bullet
            rect = [x0 - pad, y0 - pad * 0.6, x1 + pad, y1 + max(pad, l['size'] * zoom * 0.28)]
            if field and bg != l['bg']:
                # A placeholder's highlight can reach past the text OCR found: follow it to its real edges.
                hl = l['bg']
                px = img.load()
                ys = range(max(0, int(y0)), min(img.height, int(y1)), 2)
                def is_hl(x):
                    if x < 0 or x >= img.width:
                        return False
                    hits = sum(1 for y in ys if dist(px[x, y], hl) < 45)
                    return hits > len(ys) * 0.5
                xr = int(rect[2])
                while xr < rect[2] + 90 and is_hl(xr):
                    xr += 1
                xl = int(rect[0])
                while xl > rect[0] - 90 and is_hl(xl):
                    xl -= 1
                rect[0], rect[2] = min(rect[0], xl - 2), max(rect[2], xr + 2)
            draw.rectangle(rect, fill=bg)
        mid = f'bg{n + 1}'
        path = out / f'{mid}.jpg'
        img.save(path, quality=88)
        media[mid] = {'w': img.width, 'h': img.height, 'mime': 'image/jpeg', 'file': path.name}
        slides.append({'id': f's{n + 1}', 'source': f's{n + 1}', 'name': '', 'skip': False, 'notes': '',
                       'bg': {'color': '#FFFFFF', 'image': {'media': mid, 'crop': {'l': 0, 't': 0, 'r': 0, 'b': 0}}}, 'elements': elements})
    size = {'w': SLIDE_W, 'h': round(doc[0].rect.height * SLIDE_W / doc[0].rect.width, 2)}
    return {'v': 1, 'size': size, 'fonts': [], 'palette': [hexc(c) for c in palette], 'fields': [], 'slides': slides, 'media': media}
