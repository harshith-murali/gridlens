"""Layout helpers on top of staruml.py: sequence, activity, flowchart and data-flow diagrams."""
import math

from staruml import FONT, PI2, center, clip_rect, line_style, ref

NARROW, WIDE = set("iljtfI.,:;'|!()[]/ -"), set('mwMWGOQ@%')


def tw(text, bold=False):
    """Approximate Arial text width in pixels."""
    w = sum(3.9 if c in NARROW else 11 if c in WIDE else 8.8 if c.isupper() else 7.1 for c in text) * FONT / 13
    return w * (1.06 if bold else 1)


# ---------------------------------------------------------------- sequence diagrams
def call(s, t, label, body=(), ret=None):
    return ('call', s, t, label, list(body), ret)


def asyn(s, t, label):
    return ('async', s, t, label)


def create(s, t, label=''):
    return ('create', s, t, label)


def me(s, label):
    return ('self', s, label)


def frag(op, *operands):
    return ('frag', op, [(g, list(ev)) for g, ev in operands])


class Sequence:
    STEP, SELF, TOP = 36, 48, 50

    def __init__(self, m, package, name, people, events, actor=None, min_gap=118):
        """people: [(key, label)], the key 'user' is drawn as the actor."""
        self.m, self.keys = m, [k for k, _ in people]
        col = m.own(package, 'UMLCollaboration', name=name)
        self.col, self.it = col, m.own(col, 'UMLInteraction', name=name)
        self.d = m.own(self.it, 'UMLSequenceDiagram', name='Sequence - ' + name, ownedViews=[], showSequenceNumber=True)
        self.created = {e[2] for e in self.flat(events) if e[0] == 'create'}
        n = len(people)
        widths = [max(90, tw(label, True) + 22) for _, label in people]
        gaps = [max(min_gap, (widths[i] + widths[i + 1]) / 2 + 18) for i in range(n - 1)]
        right = 46
        for e in self.flat(events):
            if e[0] == 'self':
                i = self.keys.index(e[1]); need = tw(e[2]) + 84
                if i < n - 1: gaps[i] = max(gaps[i], need)
                else: right = max(right, need - 10)
            elif e[0] in ('call', 'async', 'create'):
                i, j = sorted((self.keys.index(e[1]), self.keys.index(e[2])))
                for text in [e[3]] + ([e[5]] if e[0] == 'call' and e[5] else []):
                    need = tw(text) + 58
                    have = sum(gaps[i:j])
                    if need > have:
                        for k in range(i, j): gaps[k] += (need - have) / (j - i)
        x = 30 + widths[0] / 2 + self.depth(events) * 12
        self.x = {}
        for i, (k, _) in enumerate(people):
            self.x[k] = round(x)
            if i < n - 1: x += gaps[i]
        self.life, self.labels, self.w = {}, dict(people), dict(zip(self.keys, widths))
        self.actor, self.right = actor, right
        self.start = {}
        pending, self.queue = [], []
        self.y = self.TOP + 78
        frame = m.view('UMLFrameView', self.d, self.d, left=4, top=4, width=100, height=100)
        frame['nameLabel'] = ref(m.label(frame, name)); frame['frameTypeLabel'] = ref(m.label(frame, 'sd', bold=True))
        self.d['ownedViews'].append(frame)
        for k in self.keys: self.make_life(k)
        frags_at = len(self.d['ownedViews'])
        self.frag_views = []
        self.run(events, 0)
        bottom = self.y + 16
        for k, (model, v, lp) in self.life.items():
            v['height'] = bottom - v['top']; lp['height'] = bottom - lp['top']
        w = self.x[self.keys[-1]] + max(right, self.w[self.keys[-1]] / 2 + 14) + self.depth(events) * 12
        frame['width'], frame['height'] = round(w), bottom + 14
        self.d['ownedViews'][frags_at:frags_at] = self.frag_views

    def flat(self, events):
        for e in events:
            yield e
            if e[0] == 'call': yield from self.flat(e[4])
            if e[0] == 'frag':
                for _, ev in e[2]: yield from self.flat(ev)

    def depth(self, events):
        return max([0] + [1 + max(self.depth(ev) for _, ev in e[2]) if e[0] == 'frag' else self.depth(e[4]) if e[0] == 'call' else 0 for e in events])

    def make_life(self, k):
        m, label = self.m, self.labels[k]
        is_actor = k == 'user'
        role = m.own(self.col, 'UMLAttribute', 'attributes', name=label, **({'type': ref(self.actor)} if is_actor else {}))
        model = m.own(self.it, 'UMLLifeline', 'participants', name=label, represent=ref(role))
        w = round(self.w[k])
        v = m.node(self.d, 'UMLSeqLifelineView', model, self.x[k] - w // 2, self.TOP - (14 if is_actor else 0), w, 300,
                   stereotypeDisplay='icon' if is_actor else 'label', showType=False)
        lp = m.view('UMLLinePartView', v, model, left=self.x[k], top=v['top'] + (66 if is_actor else 40), width=1, height=200)
        v['subViews'].append(lp); v['linePart'] = ref(lp)
        self.life[k] = (model, v, lp)

    def message(self, s, t, label, sort, y, height=0):
        m = self.m
        e = m.own(self.it, 'UMLMessage', 'messages', name=label, source=ref(self.life[s][0]), target=ref(self.life[t][0]), messageSort=sort)
        x1, x2 = self.x[s], self.x[t]
        if s == t:
            pts = [(x1 + 7, y), (x1 + 34, y), (x1 + 34, y + 18), (x1 + 11, y + 18)]
            at = (PI2, 0)
        else:
            pts = [(x1, y), (x2 + (-7 if x2 > x1 else 7), y)]
            at = (PI2 if x2 > x1 else -PI2, 10)
        if sort == 'createMessage': pts[-1] = (self.life[t][1]['left'], y)
        v = m.edge(self.d, 'UMLSeqMessageView', e, self.life[s][2], self.life[t][2], pts, label=label, label_at=at)
        if s == t:
            name = v['subViews'][0]; name['alpha'] = PI2; name['distance'] = round(tw('9 : ' + label) / 2 + 16)
        a = m.view('UMLActivationView', v, e, left=x2 - 7, top=y + (18 if s == t else 0), width=14, height=max(height, 14))
        a['visible'] = sort == 'synchCall'
        v['subViews'].append(a); v['activation'] = ref(a)
        return v, a

    def run(self, events, level):
        for e in events:
            kind = e[0]
            if kind == 'self':
                self.message(e[1], e[1], e[2], 'synchCall', self.y, 14); self.y += self.SELF
            elif kind == 'async':
                self.message(e[1], e[2], e[3], 'asynchSignal', self.y); self.y += self.STEP
            elif kind == 'create':
                _, v, lp = self.life[e[2]]
                v['top'] = self.y - 20; lp['top'] = v['top'] + 40
                self.message(e[1], e[2], e[3], 'createMessage', self.y); self.y += self.STEP + 18
            elif kind == 'call':
                top = self.y
                v, a = self.message(e[1], e[2], e[3], 'synchCall', top)
                self.y += self.STEP
                self.run(e[4], level)
                if e[5]:
                    end = self.y
                    self.message(e[2], e[1], e[5], 'reply', end); self.y += self.STEP
                else:
                    end = self.y - self.STEP + 22
                a['height'] = end - top
            elif kind == 'frag':
                self.fragment(e, level)

    def span(self, events):
        lo, hi = [], []
        for e in self.flat(events):
            if e[0] == 'self':
                lo.append(self.x[e[1]] - 20); hi.append(self.x[e[1]] + tw(e[2]) + 66)
            elif e[0] != 'frag':
                for k in e[1:3]:
                    lo.append(self.x[k] - 20)
                    hi.append(self.x[k] + (self.w[k] / 2 + 4 if k in self.created else 20))
        return min(lo), max(hi)

    def fragment(self, e, level):
        m, (op, operands) = self.m, e[1:]
        lo, hi = self.span([ev for _, evs in operands for ev in evs])
        pad = 12 * self.depth([e])
        lo, hi = lo - pad, hi + pad - 6
        lo = min(lo, hi - tw(max((g for g, _ in operands), key=len)) - 90)
        # keep the guard text clear of the leftmost lifeline when there is room for it
        first = min(self.x[k] for k in self.x if self.x[k] >= lo)
        before = [self.x[k] + 14 for k in self.x if self.x[k] < lo] or [12]
        guard_lo = first - 34 - max(tw(f'[{g}]') for g, _ in operands) - 10 * (self.depth([e]) - 1)
        lo = max(min(lo, guard_lo), max(before), 12 + level * 10)
        model = m.own(self.it, 'UMLCombinedFragment', 'fragments', name='', interactionOperator=op, operands=[])
        top = self.y - 12
        v = m.view('UMLCombinedFragmentView', self.d, model, left=round(lo), top=top, width=round(hi - lo), height=100)
        v['nameLabel'] = ref(m.label(v, '')); v['frameTypeLabel'] = ref(m.label(v, op, bold=True))
        comp = m.view('UMLInteractionOperandCompartmentView', v, model, left=v['left'], top=top + 22, width=v['width'], height=70)
        v['subViews'].append(comp); v['operandCompartment'] = ref(comp)
        self.frag_views.append(v)
        y0 = top + 22
        self.y = y0 + 48
        for i, (guard, evs) in enumerate(operands):
            o = m.own(model, 'UMLInteractionOperand', 'operands', name=f'Operand{i + 1}', guard=guard)
            self.run(evs, level + 1)
            end = self.y - 8
            ov = m.view('UMLInteractionOperandView', comp, o, left=v['left'], top=y0, width=v['width'], height=end - y0)
            ov['guardLabel'] = ref(m.label(ov, f'[{guard}]', align=0)); comp['subViews'].append(ov)
            y0 = end
            self.y = y0 + 48
        v['height'] = y0 - top; comp['height'] = y0 - comp['top']
        self.y = y0 + 30


# ---------------------------------------------------------------- activity diagrams
class Activity:
    SCALE = 1.2  # vertical spacing factor applied to every y coordinate

    def __init__(self, m, package, name, lanes=None, height=0):
        self.m = m
        self.a = m.own(package, 'UMLActivity', name=name)
        self.d = m.own(self.a, 'UMLActivityDiagram', name='Activity - ' + name, ownedViews=[])
        self.n = {}
        x = 10
        for label, w in lanes or []:
            p = m.own(self.a, 'UMLActivityPartition', 'groups', name=label)
            v = m.view('UMLSwimlaneView', self.d, p, left=x, top=10, width=w, height=round(height * self.SCALE), isVertical=True)
            v['nameLabel'] = ref(m.label(v, label)); self.d['ownedViews'].append(v); x += w

    def action(self, key, label, cx, cy, w=None, h=41):
        o = self.m.own(self.a, 'UMLAction', 'nodes', name=label)
        w, cy = w or round(tw(label, True) + 26), cy * self.SCALE
        self.n[key] = (o, self.m.node(self.d, 'UMLActionView', o, round(cx - w / 2), round(cy - h / 2), w, h))

    def control(self, key, kind, cx, cy, w, h):
        o, cy = self.m.own(self.a, kind, 'nodes'), cy * self.SCALE
        v = self.m.view('UMLControlNodeView', self.d, o, left=round(cx - w / 2), top=round(cy - h / 2), width=w, height=h)
        self.d['ownedViews'].append(v); self.n[key] = (o, v)

    def start(self, key, cx, cy): self.control(key, 'UMLInitialNode', cx, cy, 20, 20)
    def end(self, key, cx, cy): self.control(key, 'UMLActivityFinalNode', cx, cy, 26, 26)
    def decide(self, key, cx, cy): self.control(key, 'UMLDecisionNode', cx, cy, 36, 26)
    def merge(self, key, cx, cy): self.control(key, 'UMLMergeNode', cx, cy, 36, 26)
    def bar(self, key, kind, cx, cy, w): self.control(key, kind, cx, cy, w, 6)

    def flow(self, a, b, guard='', via=(), out=None, into=None, at=None, side=None):
        """Control flow; the guard sits just after the source, above a horizontal first segment
        or beside a vertical one (side='left' puts it on the left)."""
        (ma, va), (mb, vb) = self.n[a], self.n[b]
        e = self.m.own(self.a, 'UMLControlFlow', 'edges', source=ref(ma), target=ref(mb), guard=guard)
        def scaled(pt): return pt[0], pt[1] * self.SCALE
        pts = [scaled(pt) for pt in via]
        out, into = out and scaled(out), into and scaled(into)
        ca, cb = center(va), center(vb)
        # aim each free end at the fixed point of the other end, so a flow into a bar stays straight
        first = out or clip_rect(va, pts[0] if pts else (into or cb))
        last = into or clip_rect(vb, pts[-1] if pts else (out or ca))
        v = self.m.edge(self.d, 'UMLControlFlowView', e, va, vb, [first, *pts, last], label=f'[{guard}]' if guard else None)
        if guard:
            nxt = pts[0] if pts else last
            lab = v['subViews'][0]
            lab['edgePosition'] = 2
            half = tw(f'[{guard}]') / 2
            sx, sy = nxt[0] - first[0], nxt[1] - first[1]
            if abs(sx) > abs(sy):   # horizontal: above the line, just past the source
                ox, oy = (half + 6) * (1 if sx > 0 else -1), (14 if side == 'below' else -10)
            else:                    # vertical: beside the line, just past the source
                ox, oy = (half + 7) * (-1 if side == 'left' else 1), 17 * (1 if sy > 0 else -1)
            th = math.atan2(-sy, sx)
            lab['alpha'], lab['distance'] = math.atan2(-oy, ox) - th, round(math.hypot(ox, oy))
            if at: lab['alpha'], lab['distance'] = at

    def chain(self, *keys):
        for a, b in zip(keys, keys[1:]): self.flow(a, b)


# ---------------------------------------------------------------- flowcharts and data-flow diagrams
class Boxes:
    def __init__(self, m, package, diagram, name, prefix):
        self.m, self.p, self.k = m, package, prefix
        self.d = m.own(package, diagram, name=name, ownedViews=[]); self.n = {}

    def box(self, key, kind, label, cx, cy, w, h, id_=None, wrap=False):
        o = self.m.own(self.p, kind, name=label, **({'id': id_} if id_ is not None else {}))
        v = self.m.view(kind + 'View', self.d, o, left=round(cx - w / 2), top=round(cy - h / 2), width=w, height=h, wordWrap=wrap)
        v['nameLabel'] = ref(self.m.label(v, label, wordWrap=wrap))
        if id_ is not None and kind != 'DFDExternalEntity': v['idLabel'] = ref(self.m.label(v, id_))
        self.d['ownedViews'].append(v); self.n[key] = (o, v)

    def flow(self, a, b, label='', via=(), out=None, into=None, at=(PI2, 10), pos=1):
        (ma, va), (mb, vb) = self.n[a], self.n[b]
        e = self.m.own(self.p, self.k, name=label, source=ref(ma), target=ref(mb))
        pts = list(via)
        first = out or clip_rect(va, pts[0] if pts else (into or center(vb)))
        last = into or clip_rect(vb, pts[-1] if pts else (out or center(va)))
        v = self.m.view(self.k + 'View', self.d, e, tail=ref(va), head=ref(vb), lineStyle=line_style([first, *pts, last]),
                        points=';'.join(f'{round(x)}:{round(y)}' for x, y in [first, *pts, last]))
        v['nameLabel'] = ref(self.m.edge_label(v, e, label, at[0], at[1], pos, bool(label)))
        self.d['ownedViews'].append(v)

    def chain(self, *keys):
        for a, b in zip(keys, keys[1:]): self.flow(a, b)
