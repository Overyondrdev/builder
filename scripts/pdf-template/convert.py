#!/usr/bin/env python3
"""Make an editable template from a PDF deck (README "Templates from a PDF").

A PDF has no text boxes, so each page is split in two:
  - the design layer: the page drawn without its text (photos, shapes, logos, backgrounds), one locked picture;
  - the text: every line of text, with its font, size, weight, colour and position, rebuilt as editable text boxes
    (lines that belong together become one paragraph that wraps).
Writes <out>/raw.json (the deck model, docs/MODEL.md, before the deck-level passes) and <out>/bg-<n>.jpg.
Then `node scripts/pdf-template/finish.mjs <out>` finds the areas to customise, rep-only slides and names.

Needs PyMuPDF (`pip install pymupdf`, a local tool, never a dependency of the app):
  python3 scripts/pdf-template/convert.py deck.pdf out/
"""
import json
import re
import sys
from pathlib import Path

import pymupdf

SLIDE_W = 720.0
FIELD_RE = re.compile(r'\[[^\]]{1,80}\]|INSERT\s+XX|\bX{4,}\b|\[|\]')
BG_WIDTH = 1920  # px for the design layer
ASC = 0.93       # the renderer's baseline position (public/js/shared/render.js)
LINE = 1.2

# PDF font names → the families the app serves (open fonts in public/fonts/open, brand fonts after the sign-in).
FAMILIES = [
    (r'^InterTight', 'Inter Tight'), (r'^Inter', 'Inter'), (r'^SpaceGrotesk', 'Space Grotesk'), (r'^Lato', 'Lato'),
    (r'Exposure', 'Yondr Exposure'), (r'Milling', 'Yondr Milling'),
]
WEIGHTS = [('ExtraBold', 800), ('SemiBold', 600), ('Black', 900), ('Bold', 700), ('Medium', 500), ('ExtraLight', 200), ('Light', 300), ('Thin', 100)]


def font_of(name, flags):
    base = name.split('+', 1)[-1]
    family = None
    for pat, fam in FAMILIES:
        if re.search(pat, base, re.I):
            family = fam
            break
    if not family:
        family = 'Inter Tight'
    weight = 400
    for w, n in WEIGHTS:
        if w.lower() in base.lower():
            weight = n
            break
    if flags & 16 and weight < 700:  # bold flag
        weight = 700
    italic = bool(flags & 2) or 'italic' in base.lower() or 'oblique' in base.lower()
    return family, weight, italic


def hexcolor(c):
    return '#%06X' % (c & 0xFFFFFF)


def run_of(span, k):
    family, weight, italic = font_of(span['font'], span['flags'])
    r = {'t': span['text'], 'font': family, 'size': round(span['size'] * k, 2), 'bold': weight >= 700, 'italic': italic,
         'color': hexcolor(span['color'])}
    if weight not in (400, 700):
        r['weight'] = weight
    return r


def para_of(lines, k):
    runs = []
    for li, line in enumerate(lines):
        for si, span in enumerate(line['spans']):
            if not span['text']:
                continue
            r = run_of(span, k)
            if re.fullmatch(r'\s*[•■●▪◦]\s*', r['t']):
                r['t'] = r['t'].strip() + '  '  # the PDF spaced the bullet by position
            if runs and li > 0 and si == 0:
                prev = runs[-1]
                if not prev['t'].endswith((' ', '-', '–', '/')):
                    prev['t'] += ' '
            if runs and {x: runs[-1].get(x) for x in ('font', 'size', 'bold', 'italic', 'color', 'weight')} == {x: r.get(x) for x in ('font', 'size', 'bold', 'italic', 'color', 'weight')}:
                runs[-1]['t'] += r['t']
            else:
                runs.append(r)
    return runs


def size_of(line):
    sizes = [s['size'] for s in line['spans'] if s['text'].strip()]
    return max(sizes) if sizes else 0


def convert(pdf, out, fonts_dir=None):
    out.mkdir(parents=True, exist_ok=True)
    doc = pymupdf.open(pdf)
    import raster
    if raster.is_raster(doc):
        if not fonts_dir:
            raise SystemExit('This PDF is pictures with an invisible text layer: pass --fonts <folder with the brand .ttf files> to measure the text.')
        deck = raster.convert_raster(doc, out, fonts_dir)
        (out / 'raw.json').write_text(json.dumps(deck))
        print(f'{len(deck["slides"])} slides (pictures + text layer), {sum(len(s["elements"]) for s in deck["slides"])} text boxes → {out}')
        return
    slides = []
    media = {}
    for n, page in enumerate(doc):
        k = SLIDE_W / page.rect.width
        size = {'w': SLIDE_W, 'h': round(page.rect.height * k, 2)}
        data = page.get_text('dict', flags=pymupdf.TEXTFLAGS_DICT & ~pymupdf.TEXT_PRESERVE_IMAGES & ~pymupdf.TEXT_PRESERVE_LIGATURES)
        elements = []
        boxes = []
        field_boxes = []  # spans that are areas to customise: a highlight drawn behind them goes too
        # Rectangles drawn on the page: a photo placeholder's text sits inside its dashed box.
        rects = [pymupdf.Rect(d['rect']) for d in page.get_drawings() if d.get('rect') and d['rect'].width > 30 and d['rect'].height > 20
                 and d['rect'].width * d['rect'].height < page.rect.width * page.rect.height * 0.4]
        # Lines (split where a line has a wide horizontal gap: table columns, a figure beside its sentence).
        plines = []
        for b in data['blocks']:
            if b.get('type') != 0:
                continue
            for l in b['lines']:
                spans = [sp for sp in l['spans'] if sp['text']]
                seg = []
                for sp in spans:
                    if seg and sp['bbox'][0] - seg[-1]['bbox'][2] > max(sp['size'] * 1.6, 14):
                        plines.append(seg)
                        seg = []
                    seg.append(sp)
                if seg:
                    plines.append(seg)
        plines = [{'spans': sg, 'bbox': (min(x['bbox'][0] for x in sg), min(x['bbox'][1] for x in sg), max(x['bbox'][2] for x in sg), max(x['bbox'][3] for x in sg)),
                   'base': sg[0]['origin'][1], 'dir': (1, 0)} for sg in plines if ''.join(x['text'] for x in sg).strip()]
        plines.sort(key=lambda l: (round(l['base'], 1), l['bbox'][0]))
        # Group lines into text boxes: same size, one line below the previous, overlapping and aligned.
        groups = []
        for line in plines:
            ls = size_of(line)
            best = None
            for g in groups:
                prev = g[-1]
                ps = size_of(prev)
                gap = line['base'] - prev['base']
                ov = min(line['bbox'][2], prev['bbox'][2]) - max(line['bbox'][0], prev['bbox'][0])
                narrow = min(line['bbox'][2] - line['bbox'][0], prev['bbox'][2] - prev['bbox'][0])
                same_left = abs(line['bbox'][0] - prev['bbox'][0]) < 3
                same_centre = abs((line['bbox'][0] + line['bbox'][2]) / 2 - (prev['bbox'][0] + prev['bbox'][2]) / 2) < 3
                if abs(ps - ls) < 0.6 and 0 < gap < ps * 1.75 and ov > narrow * 0.3 and (same_left or same_centre):
                    best = g
                    break
            if best is not None:
                best.append(line)
            else:
                groups.append([line])
        for lines in groups:
            # Paragraphs: a bullet starts a new one.
            paras = [[lines[0]]]
            def style(sp):
                return font_of(sp['font'], sp['flags'])
            for prev, line in zip(lines, lines[1:]):
                prev_styles = {style(sp) for sp in prev['spans'] if sp['text'].strip()}
                if len(prev_styles) == 1 and style(line['spans'][0]) not in prev_styles:
                    paras.append([line])  # a bold title line, then the body
                elif re.match(r'^\s*[•■●▪◦]', line['spans'][0]['text']):
                    paras.append([line])
                else:
                    paras[-1].append(line)
            x0 = min(l['bbox'][0] for l in lines)
            x1 = max(l['bbox'][2] for l in lines)
            first = lines[0]
            fsize = size_of(first)
            top = first['spans'][0]['origin'][1] - fsize * ASC  # so the first baseline lands where the PDF had it
            out_paras = []
            last_baseline = first['spans'][0]['origin'][1]
            for pi, pl in enumerate(paras):
                sz = size_of(pl[0]) or 12
                gaps = [b2['spans'][0]['origin'][1] - b1['spans'][0]['origin'][1] for b1, b2 in zip(lines, lines[1:])]
                lh = (sum(gaps) / len(gaps)) / (sz * LINE) if gaps else 1.0
                lefts = [l['bbox'][0] for l in lines]
                centres = [(l['bbox'][0] + l['bbox'][2]) / 2 for l in lines]
                rights = [l['bbox'][2] for l in lines]
                align = 'l'
                if len(lines) > 1 and max(lefts) - min(lefts) > 3:
                    align = 'c' if max(centres) - min(centres) < 3 else 'r' if max(rights) - min(rights) < 3 else 'l'
                out_paras.append({'align': align, 'level': 0, 'bullet': None, 'marL': 0, 'indent': 0,
                                  'lineHeight': round(max(0.8, min(2.2, lh)), 3), 'spaceBefore': 0, 'spaceAfter': 0,
                                  'runs': para_of(pl, k)})
            last_baseline = lines[-1]['spans'][0]['origin'][1]
            bottom = last_baseline + size_of(lines[-1]) * (LINE - ASC)
            w = (x1 - x0) * 1.04 + 4  # a little room: browsers and PDF tools measure text slightly differently
            text = ' '.join(r['t'] for p in out_paras for r in p['runs'])
            maxsize = max(size_of(l) for l in lines) * k
            footer = bool(re.search(r'©|all rights reserved', text, re.I)) or (maxsize <= 9 and top * k > 340)
            el = {'id': f'p{n + 1}e{len(elements) + 1}', 'type': 'text', 'x': round(x0 * k, 2), 'y': round(top * k, 2),
                  'w': round(min(w * k, SLIDE_W - x0 * k), 2), 'h': round((bottom - top) * k, 2), 'rot': 0, 'alpha': 1,
                  'design': footer,
                  'text': {'anchor': 't', 'inset': [0, 0, 0, 0], 'wrap': True, 'fit': 'none', 'paras': out_paras}}
            if re.search(r'INSERT\s+XX\s+photo', text, re.I):
                bb = pymupdf.Rect(x0, min(l['bbox'][1] for l in lines), x1, max(l['bbox'][3] for l in lines))
                around = [r for r in rects if r.contains(bb)]
                if around:
                    r = min(around, key=lambda q: q.width * q.height)
                    el.update({'x': round(r.x0 * k, 2), 'y': round(r.y0 * k, 2), 'w': round(r.width * k, 2), 'h': round(r.height * k, 2), '_box': [r.x0 * k, r.y0 * k, r.x1 * k, r.y1 * k]})
            elements.append(el)
            for l in lines:
                for sp in l['spans']:
                    if sp['text'].strip():
                        boxes.append(pymupdf.Rect(sp['bbox']))
                        if FIELD_RE.search(sp['text']):
                            field_boxes.append(pymupdf.Rect(sp['bbox']) + (-3, -3, 3, 3))
        # Text blocks inside a photo box belong to its label (the PDF may split a wrapped label into blocks).
        slots = [(e, e.pop('_box')) for e in elements if '_box' in e]
        for el, (bx0, by0, bx1, by1) in slots:
            for other in [o for o in elements if o is not el and all(o is not s for s, _ in slots)
                          and not re.search(r'INSERT\s+XX', ' '.join(r['t'] for p in o['text']['paras'] for r in p['runs']), re.I)]:
                if bx0 - 1 <= other['x'] and other['x'] + 4 <= bx1 + 1 and by0 - 1 <= other['y'] <= by1 and other['y'] > el['y'] - 1:
                    el['text']['paras'][-1]['runs'].append({**other['text']['paras'][0]['runs'][0], 't': ' ' + ' '.join(r['t'] for p in other['text']['paras'] for r in p['runs'])})
                    elements.remove(other)
        # The design layer: the page without its text.
        bg = pymupdf.open()
        bg.insert_pdf(doc, from_page=n, to_page=n)
        bp = bg[0]
        for r in field_boxes:
            bp.add_redact_annot(r, fill=False)
        if field_boxes:  # remove highlight rectangles drawn entirely behind a placeholder (not the cards around it)
            bp.apply_redactions(images=pymupdf.PDF_REDACT_IMAGE_NONE, graphics=pymupdf.PDF_REDACT_LINE_ART_REMOVE_IF_COVERED, text=pymupdf.PDF_REDACT_TEXT_NONE)
        for r in boxes:
            bp.add_redact_annot(r, fill=False)
        bp.apply_redactions(images=pymupdf.PDF_REDACT_IMAGE_NONE, graphics=pymupdf.PDF_REDACT_LINE_ART_NONE, text=pymupdf.PDF_REDACT_TEXT_REMOVE)
        zoom = BG_WIDTH / page.rect.width
        pix = bp.get_pixmap(matrix=pymupdf.Matrix(zoom, zoom), alpha=False)
        mid = f'bg{n + 1}'
        path = out / f'{mid}.jpg'
        pix.save(path, jpg_quality=88)
        media[mid] = {'w': pix.width, 'h': pix.height, 'mime': 'image/jpeg', 'file': path.name}
        slides.append({'id': f's{n + 1}', 'source': f's{n + 1}', 'name': '', 'skip': False, 'notes': '',
                       'bg': {'color': '#FFFFFF', 'image': {'media': mid, 'crop': {'l': 0, 't': 0, 'r': 0, 'b': 0}}},
                       'elements': elements})
    deck = {'v': 1, 'size': size, 'fonts': [], 'palette': [], 'fields': [], 'slides': slides, 'media': media}
    (out / 'raw.json').write_text(json.dumps(deck))
    print(f'{len(slides)} slides, {sum(len(s["elements"]) for s in slides)} text boxes → {out}')


def line_dir(line):
    dx, dy = line.get('dir', (1, 0))
    if abs(dy) < 0.01:
        return None
    import math
    return round(math.degrees(math.atan2(dy, dx)), 1)


if __name__ == '__main__':
    sys.path.insert(0, str(Path(__file__).parent))
    args = sys.argv[1:]
    fonts = args[args.index('--fonts') + 1] if '--fonts' in args else None
    convert(args[0], Path(args[1]), fonts)
