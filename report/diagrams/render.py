"""Renders every diagram of GridLens.mdj (the StarUML project) to SVG and PNG.

    python3 build_uml.py      # writes GridLens.mdj from the model description
    python3 render.py         # writes svg/*.svg and ../figures/uml/*.png

StarUML can export the same diagrams itself (File > Export Diagram As), but an unlicensed copy
stamps a watermark on every image. This script draws the views stored in the .mdj file --
positions, sizes, waypoints, names, stereotypes, guards, multiplicities -- using standard
UML 2.x notation (and C4 / Gane-Sarson / ISO 5807 symbols for the overview, DFDs and flowcharts), so the
figures in the report and the editable StarUML project always describe the same model.
"""
import html
import json
import math
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
FONT = 13
FAMILY = 'Arial, Helvetica, sans-serif'


def esc(text):
    return html.escape(str(text), quote=True)


def tw(text, size=FONT, bold=False):
    narrow, wide = set("iljtfI.,:;'|!()[]/ -"), set('mwMWGOQ@%')
    w = sum(3.9 if c in narrow else 11 if c in wide else 8.8 if c.isupper() else 7.1 for c in text) * size / 13
    return w * (1.06 if bold else 1)


class Svg:
    def __init__(self):
        self.parts, self.top, self.on_top = [], [], False

    def add(self, s):
        (self.top if self.on_top else self.parts).append(s)

    def label(self, *args, **kw):
        """Text drawn after every shape and line, with a white halo, so nothing can cover it."""
        self.on_top = True
        kw.setdefault('halo', True)
        self.text(*args, **kw)
        self.on_top = False

    def rect(self, x, y, w, h, fill='#fff', rx=0, dash=False, width=1.2):
        d = ' stroke-dasharray="6 4"' if dash else ''
        self.add(f'<rect x="{x:.1f}" y="{y:.1f}" width="{w:.1f}" height="{h:.1f}" rx="{rx}" fill="{fill}" stroke="#000" stroke-width="{width}"{d}/>')

    def line(self, pts, dash=False, width=1.2):
        d = ' stroke-dasharray="6 4"' if dash else ''
        p = ' '.join(f'{x:.1f},{y:.1f}' for x, y in pts)
        self.add(f'<polyline points="{p}" fill="none" stroke="#000" stroke-width="{width}"{d} stroke-linejoin="round"/>')

    def poly(self, pts, fill='#fff', width=1.2):
        p = ' '.join(f'{x:.1f},{y:.1f}' for x, y in pts)
        self.add(f'<polygon points="{p}" fill="{fill}" stroke="#000" stroke-width="{width}" stroke-linejoin="round"/>')

    def path(self, d, fill='none', width=1.2, dash=False):
        dd = ' stroke-dasharray="6 4"' if dash else ''
        self.add(f'<path d="{d}" fill="{fill}" stroke="#000" stroke-width="{width}"{dd}/>')

    def circle(self, cx, cy, r, fill='#fff', width=1.2):
        self.add(f'<circle cx="{cx:.1f}" cy="{cy:.1f}" r="{r:.1f}" fill="{fill}" stroke="#000" stroke-width="{width}"/>')

    def ellipse(self, cx, cy, rx, ry):
        self.add(f'<ellipse cx="{cx:.1f}" cy="{cy:.1f}" rx="{rx:.1f}" ry="{ry:.1f}" fill="#fff" stroke="#000" stroke-width="1.2"/>')

    def text(self, x, y, s, anchor='middle', bold=False, size=FONT, italic=False, under=False, halo=False):
        style = (' font-weight="bold"' if bold else '') + (' font-style="italic"' if italic else '') + (' text-decoration="underline"' if under else '')
        h = ' stroke="#fff" stroke-width="4" paint-order="stroke" stroke-linejoin="round"' if halo else ''
        self.add(f'<text x="{x:.1f}" y="{y:.1f}" text-anchor="{anchor}" font-size="{size}"{style}{h}>{esc(s)}</text>')

    def lines(self, cx, cy, rows, size=FONT, gap=None):
        """Vertically centred block of (text, bold, size) rows."""
        gap = gap or size + 3
        top = cy - gap * (len(rows) - 1) / 2
        for i, (s, bold, sz) in enumerate(rows):
            self.text(cx, top + i * gap + sz * 0.36, s, bold=bold, size=sz)


# ---------------------------------------------------------------------------- model access
class Model:
    def __init__(self, path):
        self.root = json.load(open(path))
        self.by_id = {}
        self.diagrams = []
        self._walk(self.root)

    def _walk(self, o):
        if isinstance(o, dict):
            if '_id' in o:
                self.by_id[o['_id']] = o
            if o.get('_type', '').endswith('Diagram'):
                self.diagrams.append(o)
            for v in o.values():
                self._walk(v)
        elif isinstance(o, list):
            for v in o:
                self._walk(v)

    def get(self, r):
        return self.by_id.get(r['$ref']) if isinstance(r, dict) and '$ref' in r else r


def pts_of(v):
    return [tuple(float(c) for c in p.split(':')) for p in v['points'].split(';')]


def label_point(points, position, alpha, distance):
    """StarUML's edge-label rule: a point at `distance` from an anchor on the edge, at angle `alpha`
    measured from the edge direction (mathematical orientation, y axis up)."""
    n = len(points)
    if position == 2:      # tail
        p1, p2 = points[0], points[1]
    elif position == 0:    # head
        p1, p2 = points[-1], points[-2]
    elif n % 2 == 0:       # middle of the middle segment
        a, b = points[n // 2 - 1], points[n // 2]
        p1, p2 = ((a[0] + b[0]) / 2, (a[1] + b[1]) / 2), b
    else:
        p1, p2 = points[n // 2], points[n // 2 + 1]
    th = math.atan2(-(p2[1] - p1[1]), p2[0] - p1[0])
    return p1[0] + distance * math.cos(th + alpha), p1[1] - distance * math.sin(th + alpha)


def arrow(svg, a, b, kind):
    """Arrowhead at b for a segment a->b. kinds: open, filled, triangle, diamond, odiamond."""
    ang = math.atan2(b[1] - a[1], b[0] - a[0])
    def at(dist, off):
        return (b[0] - dist * math.cos(ang) + off * math.sin(ang), b[1] - dist * math.sin(ang) - off * math.cos(ang))
    if kind == 'open':
        svg.line([at(11, 5.5), b, at(11, -5.5)])
    elif kind == 'filled':
        svg.poly([at(11, 5), b, at(11, -5)], fill='#000')
    elif kind == 'triangle':
        svg.poly([at(14, 8), b, at(14, -8)])
    elif kind in ('diamond', 'odiamond'):
        svg.poly([b, at(9, 5.5), at(18, 0), at(9, -5.5)], fill='#000' if kind == 'diamond' else '#fff')


def shorten(points, end, by):
    """Move the end point (0 = first, -1 = last) back along its segment."""
    pts = list(points)
    a, b = (pts[1], pts[0]) if end == 0 else (pts[-2], pts[-1])
    d = math.hypot(b[0] - a[0], b[1] - a[1]) or 1
    nb = (b[0] - (b[0] - a[0]) * by / d, b[1] - (b[1] - a[1]) * by / d)
    if end == 0:
        pts[0] = nb
    else:
        pts[-1] = nb
    return pts


# ---------------------------------------------------------------------------- renderer
class Renderer:
    def __init__(self, model):
        self.m = model

    def name(self, v):
        mo = self.m.get(v.get('model'))
        return (mo or {}).get('name', '')

    def bold(self, v):
        nc = self.m.get(v.get('nameCompartment'))
        lab = self.m.get(nc.get('nameLabel')) if nc else self.m.get(v.get('nameLabel'))
        return bool(lab and lab.get('font', '').endswith(';1'))

    def stereo(self, mo):
        s = mo.get('stereotype')
        return f'«{s}»' if isinstance(s, str) and s else ''

    # ------------------------------------------------------------ nodes
    def classifier(self, svg, v):
        mo = self.m.get(v['model'])
        x, y, w, h = v['left'], v['top'], v['width'], v['height']
        svg.rect(x, y, w, h)
        st = self.stereo(mo)
        top = y + (38 if st else 26)
        if st:
            svg.text(x + w / 2, y + 15, st, size=12)
            svg.text(x + w / 2, y + 31, mo['name'], bold=True)
        else:
            svg.text(x + w / 2, y + 18, mo['name'], bold=True)
        vis = {'public': '+', 'private': '-', 'protected': '#', 'package': '~'}
        attrs, ops = mo.get('attributes', []), mo.get('operations', [])
        if not v.get('suppressAttributes'):
            svg.line([(x, top), (x + w, top)])
            for i, a in enumerate(attrs):
                t = a.get('type')
                svg.text(x + 5, top + 15 + i * 15, f"{vis.get(a.get('visibility'), '+')}{a['name']}: {t if isinstance(t, str) else ''}", anchor='start', size=12.5)
            top += len(attrs) * 15 + 8
        if not v.get('suppressOperations'):
            svg.line([(x, top), (x + w, top)])
            for i, o in enumerate(ops):
                params = [p for p in o.get('parameters', []) if p.get('direction') != 'return']
                ret = [p for p in o.get('parameters', []) if p.get('direction') == 'return']
                args = ', '.join(p['name'] + (f": {p['type']}" if p.get('type') else '') for p in params)
                sig = f"{vis.get(o.get('visibility'), '+')}{o['name']}({args})" + (f": {ret[0]['type']}" if ret else '')
                svg.text(x + 5, top + 15 + i * 15, sig, anchor='start', size=12.5)

    def actor_figure(self, svg, cx, top, scale=1.0):
        s = scale
        svg.circle(cx, top + 9 * s, 9 * s)
        svg.line([(cx, top + 18 * s), (cx, top + 42 * s)])
        svg.line([(cx - 17 * s, top + 26 * s), (cx + 17 * s, top + 26 * s)])
        svg.line([(cx - 15 * s, top + 64 * s), (cx, top + 42 * s), (cx + 15 * s, top + 64 * s)])

    def actor(self, svg, v):
        cx = v['left'] + v['width'] / 2
        self.actor_figure(svg, cx, v['top'] + 2, 0.98)
        svg.label(cx, v['top'] + v['height'] + 2, self.name(v), bold=True)

    def use_case(self, svg, v):
        cx, cy = v['left'] + v['width'] / 2, v['top'] + v['height'] / 2
        svg.ellipse(cx, cy, v['width'] / 2, v['height'] / 2)
        svg.text(cx, cy + 4.5, self.name(v))

    def subject(self, svg, v):
        svg.rect(v['left'], v['top'], v['width'], v['height'])
        svg.text(v['left'] + v['width'] / 2, v['top'] + 22, self.name(v), bold=True)

    def component_icon(self, svg, x, y):
        svg.rect(x, y, 14, 17, width=1)
        svg.rect(x - 4, y + 3, 8, 4, width=1)
        svg.rect(x - 4, y + 10, 8, 4, width=1)

    def component(self, svg, v):
        x, y, w, h = v['left'], v['top'], v['width'], v['height']
        svg.rect(x, y, w, h)
        self.component_icon(svg, x + w - 22, y + 6)
        name = self.name(v)
        if h >= 50:
            svg.lines(x + w / 2 - 6, y + h / 2, [('«component»', False, 11.5), (name, True, FONT)])
        else:
            svg.text(x + (w - 24) / 2, y + h / 2 + 4.5, name, bold=True, size=12.5)   # clear of the icon

    def artifact(self, svg, v):
        x, y, w, h = v['left'], v['top'], v['width'], v['height']
        svg.rect(x, y, w, h)
        ix, iy = x + w - 18, y + 6
        svg.path(f'M{ix},{iy} h7 l5,5 v11 h-12 z M{ix + 7},{iy} v5 h5', width=1)
        svg.lines(x + w / 2 - 5, y + h / 2, [('«artifact»', False, 11), (self.name(v), True, 12.5)], gap=15)

    def interface(self, svg, v):
        cx, cy = v['left'] + v['width'] / 2, v['top'] + v['height'] / 2
        svg.circle(cx, cy, 9)
        svg.label(cx, v['top'] - 7, self.name(v), size=12)

    def unode(self, svg, v):
        x, y, w, h = v['left'], v['top'], v['width'], v['height']
        mo = self.m.get(v['model'])
        d = 10
        if mo.get('stereotype') == 'executionEnvironment':
            d = 7
        svg.poly([(x, y), (x + d, y - d), (x + w + d, y - d), (x + w, y)])
        svg.poly([(x + w, y), (x + w + d, y - d), (x + w + d, y + h - d), (x + w, y + h)])
        svg.rect(x, y, w, h)
        svg.text(x + 10, y + 17, self.stereo(mo), anchor='start', size=11.5)
        svg.text(x + 10, y + 33, mo['name'], anchor='start', bold=True)

    def package(self, svg, v):
        x, y, w, h = v['left'], v['top'], v['width'], v['height']
        name = self.name(v)
        tab = tw(name, bold=True) + 24
        svg.rect(x, y, tab, 22)
        svg.rect(x, y + 22, w, h - 22)
        svg.text(x + 12, y + 16, name, anchor='start', bold=True)

    def action(self, svg, v):
        x, y, w, h = v['left'], v['top'], v['width'], v['height']
        svg.rect(x, y, w, h, rx=10)
        svg.text(x + w / 2, y + h / 2 + 4.5, self.name(v), bold=True)

    def control(self, svg, v):
        mo = self.m.get(v['model'])
        x, y, w, h = v['left'], v['top'], v['width'], v['height']
        cx, cy = x + w / 2, y + h / 2
        t = mo['_type']
        if t == 'UMLInitialNode':
            svg.circle(cx, cy, w / 2, fill='#000')
        elif t == 'UMLActivityFinalNode':
            svg.circle(cx, cy, w / 2)
            svg.circle(cx, cy, w / 2 - 5, fill='#000')
        elif t in ('UMLDecisionNode', 'UMLMergeNode'):
            svg.poly([(cx, y), (x + w, cy), (cx, y + h), (x, cy)])
        elif t in ('UMLForkNode', 'UMLJoinNode'):
            svg.rect(x, y, w, h, fill='#000', width=0.5)

    def swimlane(self, svg, v):
        x, y, w, h = v['left'], v['top'], v['width'], v['height']
        svg.rect(x, y, w, h, width=1.4)
        svg.line([(x, y + 30), (x + w, y + 30)], width=1.4)
        svg.text(x + w / 2, y + 20, self.name(v), bold=True)

    def frame(self, svg, v, kind, name):
        x, y, w, h = v['left'], v['top'], v['width'], v['height']
        svg.rect(x, y, w, h)
        label = f'{kind} {name}'
        tab = tw(label) + 22
        svg.path(f'M{x},{y + 22} H{x + tab - 8} L{x + tab},{y + 14} V{y}')
        svg.add(f'<text x="{x + 6:.1f}" y="{y + 16:.1f}" font-size="{FONT}"><tspan font-weight="bold">{esc(kind)}</tspan> {esc(name)}</text>')

    # DFD (Gane-Sarson)
    def dfd(self, svg, v, t):
        mo = self.m.get(v['model'])
        x, y, w, h = v['left'], v['top'], v['width'], v['height']
        name = mo.get('name', '')
        if t == 'DFDProcessView':
            svg.rect(x, y, w, h, rx=10)
            svg.line([(x, y + 24), (x + w, y + 24)])
            svg.text(x + w / 2, y + 17, mo.get('id', ''), size=12)
            words = self.wrap(name, w - 16)
            svg.lines(x + w / 2, y + 24 + (h - 24) / 2, [(s, True, FONT) for s in words])
        elif t == 'DFDExternalEntityView':
            svg.rect(x + 4, y + 4, w, h, fill='#000', width=0)
            svg.rect(x, y, w, h)
            svg.lines(x + w / 2, y + h / 2, [(s, True, FONT) for s in self.wrap(name, w - 12)])
        elif t == 'DFDDataStoreView':
            svg.path(f'M{x + w},{y} H{x} V{y + h} H{x + w}')
            svg.line([(x + 34, y), (x + 34, y + h)])
            svg.text(x + 17, y + h / 2 + 4.5, mo.get('id', ''), size=12)
            svg.text(x + 34 + (w - 34) / 2, y + h / 2 + 4.5, name, bold=True)

    def wrap(self, text, width):
        words, rows, cur = text.split(), [], ''
        for wd in words:
            t = (cur + ' ' + wd).strip()
            if cur and tw(t, bold=True) > width:
                rows.append(cur); cur = wd
            else:
                cur = t
        return rows + [cur] if cur else rows

    # Flowchart (ISO 5807)
    def flowchart(self, svg, v, t):
        x, y, w, h = v['left'], v['top'], v['width'], v['height']
        name = self.name(v)
        cy = y + h / 2
        if t == 'FCTerminatorView':
            svg.rect(x, y, w, h, rx=h / 2)
        elif t == 'FCDataView':
            k = 14
            svg.poly([(x + k, y), (x + w, y), (x + w - k, y + h), (x, y + h)])
        elif t == 'FCProcessView':
            svg.rect(x, y, w, h)
        elif t == 'FCPredefinedProcessView':
            svg.rect(x, y, w, h)
            svg.line([(x + 10, y), (x + 10, y + h)]); svg.line([(x + w - 10, y), (x + w - 10, y + h)])
        elif t == 'FCInternalStorageView':
            svg.rect(x, y, w, h)
            svg.line([(x + 12, y), (x + 12, y + h)]); svg.line([(x, y + 10), (x + w, y + 10)])
            cy = y + 10 + (h - 10) / 2
        elif t == 'FCDocumentView':
            wave = h * 0.18
            svg.path(f'M{x},{y} H{x + w} V{y + h - wave} C{x + w * 0.75},{y + h - 2.6 * wave} {x + w * 0.25},{y + h + 0.6 * wave} {x},{y + h - wave} Z', fill='#fff')
            cy = y + (h - wave) / 2
        svg.text(x + w / 2 + (6 if t == 'FCInternalStorageView' else 0), cy + 4.5, name, bold=True)

    # ------------------------------------------------------------ C4 elements
    def c4(self, svg, v, t):
        mo = self.m.get(v['model'])
        x, y, w, h = v['left'], v['top'], v['width'], v['height']
        top = y
        if t == 'C4PersonView':        # head and shoulders
            svg.rect(x, y + 22, w, h - 22, rx=14)
            svg.circle(x + w / 2, y + 13, 13)
            top = y + 24
        elif mo.get('kind') == 'database':   # cylinder
            r = 8
            svg.path(f'M{x},{y + r} A{w / 2},{r} 0 0 1 {x + w},{y + r} V{y + h - r} A{w / 2},{r} 0 0 1 {x},{y + h - r} Z', fill='#fff')
            svg.path(f'M{x},{y + r} A{w / 2},{r} 0 0 0 {x + w},{y + r}')
            top = y + 2 * r
        else:
            svg.rect(x, y, w, h)
        rows = [(mo['name'], True, FONT)]
        if mo.get('technology'):
            rows.append((f"[{mo['technology']}]", False, 12))
        line = ''
        for word in mo.get('description', '').split():
            if line and tw(line + ' ' + word, 12) > w - 14:
                rows.append((line, False, 12)); line = word
            else:
                line = (line + ' ' + word).strip()
        if line:
            rows.append((line, False, 12))
        svg.lines(x + w / 2, (top + y + h) / 2, rows, gap=16)

    # ------------------------------------------------------------ edges
    def edge(self, svg, v, t, extra=None):
        pts = pts_of(v)
        mo = self.m.get(v['model'])
        if t == 'UMLAssociationView' or t == 'UMLCommunicationPathView':
            e1, e2 = mo.get('end1', {}), mo.get('end2', {})
            line = pts
            if e1.get('aggregation') in ('composite', 'shared'):
                line = shorten(line, 0, 18)
            if e2.get('navigable') == 'navigable':
                pass
            svg.line(line)
            if e1.get('aggregation') == 'composite':
                arrow(svg, pts[1], pts[0], 'diamond')
            elif e1.get('aggregation') == 'shared':
                arrow(svg, pts[1], pts[0], 'odiamond')
            if e2.get('navigable') == 'navigable':
                arrow(svg, pts[-2], pts[-1], 'open')
            for key, end in (('tailMultiplicityLabel', e1), ('headMultiplicityLabel', e2)):
                lab = self.m.get(v.get(key))
                if lab and end.get('multiplicity'):
                    x, y = label_point(pts, lab['edgePosition'], lab['alpha'], lab['distance'])
                    svg.label(x, y + 4.5, end['multiplicity'], size=12.5)
            if t == 'UMLCommunicationPathView' and mo.get('name'):
                self.place(svg, v, pts, mo['name'], key='nameLabel')
        elif t in ('UMLDependencyView', 'UMLIncludeView', 'UMLExtendView'):
            iface = self.m.get(self.m.get(v['head'])['model']) if v.get('head') else None
            if t == 'UMLDependencyView' and iface and iface['_type'] == 'UMLInterface':
                self.socket(svg, pts)
                return
            svg.line(shorten(pts, -1, 1), dash=True)
            arrow(svg, pts[-2], pts[-1], 'open')
            word = {'UMLIncludeView': '«include»', 'UMLExtendView': '«extend»'}.get(t) or self.stereo(mo)
            if word:
                self.place(svg, v, pts, word, key='stereotypeLabel')
        elif t == 'UMLInterfaceRealizationView':
            svg.line(pts)   # provided interface: a plain line to the ball
        elif t == 'UMLGeneralizationView':
            svg.line(shorten(pts, -1, 13)); arrow(svg, pts[-2], pts[-1], 'triangle')
        elif t == 'UMLControlFlowView':
            svg.line(pts); arrow(svg, pts[-2], pts[-1], 'open')
            if mo.get('guard'):
                self.place(svg, v, pts, f"[{mo['guard']}]", key='nameLabel')
        elif t in ('DFDDataFlowView', 'FCFlowView'):
            svg.line(shorten(pts, -1, 3)); arrow(svg, pts[-2], pts[-1], 'filled')
            if mo.get('name'):
                self.place(svg, v, pts, mo['name'], key='nameLabel', size=12.5)
        elif t == 'C4RelationshipView':
            svg.line(shorten(pts, -1, 3)); arrow(svg, pts[-2], pts[-1], 'filled')
            if mo.get('description'):
                self.place(svg, v, pts, mo['description'], key='descriptionLabel', size=12.5)

    def socket(self, svg, pts):
        """Required interface: a line ending in a half circle that cups the provided ball."""
        a, b = pts[-2], pts[-1]
        ang = math.atan2(b[1] - a[1], b[0] - a[0])
        cx, cy = b[0] + 10 * math.cos(ang), b[1] + 10 * math.sin(ang)   # centre of the ball
        r = 15
        start = (cx - r * math.cos(ang), cy - r * math.sin(ang))
        svg.line(pts[:-1] + [start])
        a1, a2 = ang - math.pi / 2, ang + math.pi / 2
        p1 = (cx + r * math.cos(a1), cy + r * math.sin(a1)); p2 = (cx + r * math.cos(a2), cy + r * math.sin(a2))
        svg.path(f'M{p1[0]:.1f},{p1[1]:.1f} A{r},{r} 0 0 0 {p2[0]:.1f},{p2[1]:.1f}')

    def place(self, svg, v, pts, text, key='nameLabel', size=FONT):
        lab = self.m.get(v.get(key))
        if lab is None:
            x, y = label_point(pts, 1, math.pi / 2, 10)
        else:
            x, y = label_point(pts, lab.get('edgePosition', 1), lab.get('alpha', math.pi / 2), lab.get('distance', 10))
        svg.label(x, y + size * 0.36, text, size=size)

    # ------------------------------------------------------------ sequence diagrams
    def sequence(self, svg, d):
        views = d['ownedViews']
        lifelines = [v for v in views if v['_type'] == 'UMLSeqLifelineView']
        frame = next(v for v in views if v['_type'] == 'UMLFrameView')
        frags = [v for v in views if v['_type'] == 'UMLCombinedFragmentView']
        msgs = [v for v in views if v['_type'] == 'UMLSeqMessageView']
        name = d['name'].replace('Sequence - ', '')
        self.frame(svg, frame, 'sd', name)
        line_of = {}
        for lv in lifelines:
            lp = self.m.get(lv['linePart'])
            line_of[lv['linePart']['$ref']] = lv
        # activations with nesting depth per lifeline
        acts = {}
        for mv in msgs:
            a = self.m.get(mv['activation'])
            if a['visible']:
                target = line_of[mv['head']['$ref']]
                acts.setdefault(target['_id'], []).append([a['top'], a['top'] + a['height'], 0, mv])
        for lst in acts.values():
            for item in lst:
                item[2] = sum(1 for o in lst if o is not item and o[0] <= item[0] and o[1] >= item[1] and (o[0], -o[1]) < (item[0], -item[1]))
        cx_of = {lv['_id']: lv['left'] + lv['width'] / 2 for lv in lifelines}

        def act_at(lid, y, exclude=None):
            best = None
            for item in acts.get(lid, []):
                if item[3] is exclude:
                    continue
                if item[0] - 0.5 <= y <= item[1] + 0.5 and (best is None or item[2] > best[2]):
                    best = item
            return best

        # fragments (behind everything else)
        for fv in frags:
            fm = self.m.get(fv['model'])
            x, y, w, h = fv['left'], fv['top'], fv['width'], fv['height']
            svg.rect(x, y, w, h)
            op = fm['interactionOperator']
            tab = tw(op, bold=True) + 22
            svg.path(f'M{x},{y + 20} H{x + tab - 8} L{x + tab},{y + 12} V{y}')
            svg.text(x + 7, y + 15, op, anchor='start', bold=True)
            comp = self.m.get(fv['operandCompartment'])
            for i, ov in enumerate(comp['subViews']):
                om = self.m.get(ov['model'])
                if i:
                    svg.line([(x, ov['top']), (x + w, ov['top'])], dash=True)
                gy = ov['top'] + (16 if i == 0 else 17)
                gx = x + (tab + 6 if i == 0 else 8)
                if i == 0:
                    gy = y + 15
                svg.label(gx, gy, f"[{om['guard']}]", anchor='start', size=12.5)
        # lifelines
        for lv in lifelines:
            lp = self.m.get(lv['linePart'])
            cx = cx_of[lv['_id']]
            mo = self.m.get(lv['model'])
            if lv.get('stereotypeDisplay') == 'icon':
                self.actor_figure(svg, cx, lv['top'] + 2, 0.82)
                svg.text(cx, lv['top'] + 70, mo['name'], bold=True)
                ly = lv['top'] + 78
            else:
                svg.rect(lv['left'], lv['top'], lv['width'], 40)
                svg.text(cx, lv['top'] + 25, mo['name'], bold=True)
                ly = lv['top'] + 40
            svg.line([(cx, ly), (cx, lp['top'] + lp['height'])], dash=True, width=1)
        # activation bars
        for lid, lst in acts.items():
            for top, bottom, depth, _ in sorted(lst, key=lambda i: i[2]):
                svg.rect(cx_of[lid] - 7 + 7 * depth, top, 14, bottom - top, width=1.1)
        # messages
        for n, mv in enumerate(msgs, 1):
            mm = self.m.get(mv['model'])
            s, t = line_of[mv['tail']['$ref']], line_of[mv['head']['$ref']]
            pts = pts_of(mv)
            y = pts[0][1]
            sort = mm['messageSort']
            label = f"{n} : {mm['name']}"
            own = next((i for i in acts.get(t['_id'], []) if i[3] is mv), None)
            if s is t:
                base = act_at(s['_id'], y, exclude=mv)
                x0 = cx_of[s['_id']] + (7 + 7 * base[2] if base else 0)
                x1 = cx_of[s['_id']] + 7 + 7 * (own[2] if own else 1)
                loop = [(x0, y), (x1 + 22, y), (x1 + 22, y + 18), (x1, y + 18)]
                svg.line(loop[:-1] + [(x1 + 1, y + 18)])
                arrow(svg, loop[-2], loop[-1], 'filled')
                svg.label(x1 + 28, y + 13, label, anchor='start')
                continue
            right = cx_of[t['_id']] > cx_of[s['_id']]
            sa = act_at(s['_id'], y, exclude=mv)
            x0 = cx_of[s['_id']] + ((7 + 7 * sa[2]) if right else (-7 + 7 * sa[2])) if sa else cx_of[s['_id']]
            if sort == 'createMessage':
                x1 = pts[-1][0] if right else t['left'] + t['width']
            elif own:
                x1 = cx_of[t['_id']] + (-7 + 7 * own[2] if right else 7 + 7 * own[2])
            else:
                ta = act_at(t['_id'], y, exclude=mv)
                x1 = cx_of[t['_id']] + ((-7 + 7 * ta[2]) if right else (7 + 7 * ta[2])) if ta else cx_of[t['_id']]
            dash = sort in ('reply', 'createMessage')
            svg.line([(x0, y), (x1 + (-1 if right else 1), y)], dash=dash)
            arrow(svg, (x0, y), (x1, y), 'filled' if sort == 'synchCall' else 'open')
            if sort == 'createMessage':
                label = f"{n} : «create»" if not mm['name'] or mm['name'] == 'create' else f"{n} : {mm['name']}"
            svg.label((x0 + x1) / 2, y - 6, label)

    # ------------------------------------------------------------ dispatch
    def render(self, d):
        svg = Svg()
        t = d['_type']
        views = d['ownedViews']
        if t == 'UMLSequenceDiagram':
            self.sequence(svg, d)
        else:
            if t == 'UMLActivityDiagram':
                name = d['name'].replace('Activity - ', '')
            order = ['UMLUseCaseSubjectView', 'UMLSwimlaneView', 'UMLNodeView', 'UMLPackageView']
            containers = [v for v in views if v['_type'] in order]
            containers.sort(key=lambda v: (order.index(v['_type']), v['width'] * v['height'] * -1))
            for v in containers:
                {'UMLUseCaseSubjectView': self.subject, 'UMLSwimlaneView': self.swimlane,
                 'UMLNodeView': self.unode, 'UMLPackageView': self.package}[v['_type']](svg, v)
            edges = [v for v in views if 'points' in v]
            for v in edges:
                self.edge(svg, v, v['_type'])
            for v in views:
                vt = v['_type']
                if vt in order or 'points' in v:
                    continue
                if vt == 'UMLClassView':
                    self.classifier(svg, v)
                elif vt == 'UMLActorView':
                    self.actor(svg, v)
                elif vt == 'UMLUseCaseView':
                    self.use_case(svg, v)
                elif vt == 'UMLComponentView':
                    self.component(svg, v)
                elif vt == 'UMLArtifactView':
                    self.artifact(svg, v)
                elif vt == 'UMLInterfaceView':
                    self.interface(svg, v)
                elif vt == 'UMLActionView':
                    self.action(svg, v)
                elif vt == 'UMLControlNodeView':
                    self.control(svg, v)
                elif vt.startswith('DFD'):
                    self.dfd(svg, v, vt)
                elif vt.startswith('C4'):
                    self.c4(svg, v, vt)
                elif vt.startswith('FC'):
                    self.flowchart(svg, v, vt)
                else:
                    print('  unhandled view', vt, file=sys.stderr)
            # labels of edges that pass over nodes are drawn last so nodes never hide them
        x0, y0, x1, y1 = self.bounds(d)
        pad = 14
        W, H = x1 - x0 + 2 * pad, y1 - y0 + 2 * pad
        body = '\n'.join(svg.parts + svg.top)
        return (f'<svg xmlns="http://www.w3.org/2000/svg" width="{W:.0f}" height="{H:.0f}" viewBox="{x0 - pad:.0f} {y0 - pad:.0f} {W:.0f} {H:.0f}" '
                f'font-family="{FAMILY}" font-size="{FONT}"><rect x="{x0 - pad}" y="{y0 - pad}" width="{W}" height="{H}" fill="#fff"/>\n{body}\n</svg>')

    def bounds(self, d):
        xs, ys = [], []
        for v in d['ownedViews']:
            if 'points' in v:
                for x, y in pts_of(v):
                    xs.append(x); ys.append(y)
            elif 'left' in v:
                extra = 12 if v['_type'] == 'UMLNodeView' else 0
                xs += [v['left'], v['left'] + v['width'] + extra]
                ys += [v['top'] - extra, v['top'] + v['height'] + (22 if v['_type'] == 'UMLActorView' else 0)]
                if v['_type'] == 'UMLActorView':
                    w = tw(self.name(v), bold=True) / 2
                    c = v['left'] + v['width'] / 2
                    xs += [c - w, c + w]
                if v['_type'] == 'UMLInterfaceView':
                    w = tw(self.name(v)) / 2
                    c = v['left'] + v['width'] / 2
                    xs += [c - w, c + w]; ys.append(v['top'] - 20)
        return min(xs), min(ys), max(xs), max(ys)


FILES = {
    'Use Case Diagram': 'use_case_diagram',
    'Class Diagram': 'class_diagram',
    'Sequence - Dataset loading': 'sequence_1_dataset_loading',
    'Sequence - CSV upload and validation': 'sequence_2_csv_upload',
    'Sequence - Preprocessing and aggregation': 'sequence_3_preprocessing',
    'Sequence - Model training and weight selection': 'sequence_4_training',
    'Sequence - 24-hour forecast generation': 'sequence_5_forecast',
    'Sequence - Model evaluation': 'sequence_6_evaluation',
    'Sequence - Usage pattern analysis': 'sequence_7_usage_patterns',
    'Sequence - Result export': 'sequence_8_export',
    'Activity - Overall workflow': 'activity_1_overall',
    'Activity - CSV upload and validation': 'activity_2_csv_upload',
    'Activity - Data preprocessing': 'activity_3_preprocessing',
    'Activity - Model training and ensemble selection': 'activity_4_training',
    'Activity - Forecast generation': 'activity_5_forecast',
    'Activity - Model evaluation': 'activity_6_evaluation',
    'Activity - Visualisation and export': 'activity_7_visualisation_export',
    'Component Diagram': 'component_diagram',
    'Deployment Diagram': 'deployment_diagram',
    'Architecture Overview': 'architecture_overview',
    'System Architecture': 'system_architecture',
    'DFD Level 0': 'dfd_level_0',
    'DFD Level 1': 'dfd_level_1',
    'Forecasting Pipeline': 'forecasting_pipeline',
    'Ensemble Prediction': 'ensemble_prediction',
}


def main():
    model = Model(os.path.join(HERE, 'GridLens.mdj'))
    r = Renderer(model)
    svg_dir = os.path.join(HERE, 'svg')
    png_dir = os.path.join(HERE, '..', 'figures', 'uml')
    os.makedirs(svg_dir, exist_ok=True); os.makedirs(png_dir, exist_ok=True)
    only = set(sys.argv[1:])
    written = []
    for d in model.diagrams:
        stem = FILES.get(d['name'])
        if not stem:
            print('skip', d['name']); continue
        if only and stem not in only:
            continue
        path = os.path.join(svg_dir, stem + '.svg')
        with open(path, 'w') as f:
            f.write(r.render(d))
        written.append((stem, path))
    from playwright.sync_api import sync_playwright
    with sync_playwright() as p:
        browser = p.chromium.launch(channel='chrome')
        page = browser.new_page(device_scale_factor=3)
        for stem, path in written:
            page.goto('file://' + path)
            el = page.locator('svg')
            el.screenshot(path=os.path.join(png_dir, stem + '.png'))
            print('rendered', stem)
        browser.close()


if __name__ == '__main__':
    main()
