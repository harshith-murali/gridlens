"""Small helper for writing StarUML (.mdj) projects with laid-out UML 2.x and DFD diagrams.

Only the element and view types needed by build_uml.py are covered. The resulting file is a
normal StarUML project: open it in StarUML to edit any element, view or diagram.
"""
import itertools
import json
import math

PI2 = math.pi / 2
INK, PAPER = '#000000', '#ffffff'
FONT = 13


class Mdj:
    def __init__(self, name):
        self.ids = itertools.count(1)
        self.root = self.obj('Project', None, name=name, ownedElements=[])

    def new_id(self):
        return f'AAAAAAGL{next(self.ids):011d}='

    def obj(self, kind, parent, **fields):
        o = {'_type': kind, '_id': self.new_id()}
        if parent is not None:
            o['_parent'] = ref(parent)
        o.update(fields)
        return o

    def own(self, parent, kind, key='ownedElements', **fields):
        o = self.obj(kind, parent, **fields)
        parent.setdefault(key, []).append(o)
        return o

    def save(self, path):
        with open(path, 'w') as f:
            json.dump(self.root, f, indent=1, ensure_ascii=False)

    # ---- views -----------------------------------------------------------------------------
    def view(self, kind, parent, model=None, bold=False, size=FONT, fill=PAPER, **fields):
        o = self.obj(kind, parent)
        if model is not None:
            o['model'] = ref(model)
        o.update(subViews=[], visible=True, enabled=True, lineColor=INK, fillColor=fill, fontColor=INK,
                 font=f'Arial;{size};{1 if bold else 0}', showShadow=False, parentStyle=False,
                 containerChangeable=False, containerExtending=False)
        o.update(fields)
        return o

    def label(self, parent, text='', bold=False, align=2, visible=True, size=FONT, **fields):
        o = self.view('LabelView', parent, bold=bold, size=size, left=0, top=0, width=10, height=size,
                      text=text, horizontalAlignment=align, verticalAlignment=5, parentStyle=False, **fields)
        o['visible'] = visible
        parent['subViews'].append(o)
        return o

    def name_compartment(self, v, model, bold=True, size=FONT):
        n = self.view('UMLNameCompartmentView', v, model, size=size, left=v['left'], top=v['top'], width=v['width'], height=25)
        v['subViews'].append(n)
        n['stereotypeLabel'] = ref(self.label(n, visible=False, size=size))
        n['nameLabel'] = ref(self.label(n, model.get('name', ''), bold=bold, size=size))
        n['namespaceLabel'] = ref(self.label(n, visible=False, size=size))
        n['propertyLabel'] = ref(self.label(n, visible=False, size=size))
        v['nameCompartment'] = ref(n)

    def node(self, diagram, kind, model, x, y, w, h, bold=True, fill=PAPER, classifier=False, size=FONT, wrap=False, **fields):
        v = self.view(kind, diagram, model, fill=fill, size=size, left=x, top=y, width=w, height=h, autoResize=False)
        v['containerChangeable'] = True
        v['wordWrap'] = wrap
        self.name_compartment(v, model, bold=bold, size=size)
        if classifier:
            for key, t in (('attributeCompartment', 'UMLAttributeCompartmentView'), ('operationCompartment', 'UMLOperationCompartmentView'),
                           ('receptionCompartment', 'UMLReceptionCompartmentView'), ('templateParameterCompartment', 'UMLTemplateParameterCompartmentView')):
                c = self.view(t, v, model, size=size, left=x, top=y, width=w, height=10)
                c['visible'] = key in ('attributeCompartment', 'operationCompartment')
                v['subViews'].append(c)
                v[key] = ref(c)
        v.update(fields)
        diagram['ownedViews'].append(v)
        return v

    def edge_label(self, edge, model, text='', alpha=PI2, distance=15, position=1, visible=True, size=FONT):
        o = self.view('EdgeLabelView', edge, model, size=size, left=0, top=0, width=0, height=size, text=text, alpha=alpha,
                      distance=distance, hostEdge=ref(edge), edgePosition=position, horizontalAlignment=2, verticalAlignment=5)
        o['visible'] = visible
        edge['subViews'].append(o)
        return o

    def edge(self, diagram, kind, model, tail, head, points, label=None, style=None, label_at=None, size=FONT, ends=False, **fields):
        v = self.view(kind, diagram, model, size=size, tail=ref(tail), head=ref(head), lineStyle=line_style(points) if style is None else style,
                      points=';'.join(f'{round(x)}:{round(y)}' for x, y in points))
        alpha, dist = label_at or (PI2, 15)
        v['nameLabel'] = ref(self.edge_label(v, model, label or '', alpha, dist, visible=bool(label), size=size))
        v['stereotypeLabel'] = ref(self.edge_label(v, model, '', PI2 if not label_at else alpha, 30 if not label_at else dist, visible=False, size=size))
        v['propertyLabel'] = ref(self.edge_label(v, model, '', -PI2, 15, visible=False, size=size))
        if ends:
            for side, pos, e in (('tail', 2, 'end1'), ('head', 0, 'end2')):
                m = model[e]
                v[f'{side}RoleNameLabel'] = ref(self.edge_label(v, m, m.get('name', ''), PI2 / 3 if pos == 2 else -PI2 / 3, 30, pos, bool(m.get('name'))))
                v[f'{side}PropertyLabel'] = ref(self.edge_label(v, m, '', PI2 / 2, 40, pos, False))
                v[f'{side}MultiplicityLabel'] = ref(self.edge_label(v, m, m.get('multiplicity', ''), -PI2 / 3 if pos == 2 else PI2 / 3, 25, pos, bool(m.get('multiplicity'))))
        v.update(fields)
        diagram['ownedViews'].append(v)
        return v


def ref(o):
    return {'$ref': o['_id']}


def line_style(points):
    """Rectilinear (0) when every segment is horizontal or vertical, otherwise oblique (1)."""
    pts = [(round(x), round(y)) for x, y in points]
    return 0 if all(a[0] == b[0] or a[1] == b[1] for a, b in zip(pts, pts[1:])) else 1


def center(v):
    return v['left'] + v['width'] / 2, v['top'] + v['height'] / 2


def clip_rect(v, toward):
    cx, cy = center(v)
    dx, dy = toward[0] - cx, toward[1] - cy
    if dx == dy == 0:
        return cx, cy
    s = min((v['width'] / 2) / abs(dx) if dx else 9e9, (v['height'] / 2) / abs(dy) if dy else 9e9)
    return cx + dx * s, cy + dy * s


def clip_oval(v, toward):
    cx, cy = center(v)
    dx, dy = toward[0] - cx, toward[1] - cy
    a, b = v['width'] / 2, v['height'] / 2
    s = 1 / math.sqrt((dx / a) ** 2 + (dy / b) ** 2)
    return cx + dx * s, cy + dy * s
