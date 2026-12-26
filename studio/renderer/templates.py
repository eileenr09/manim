"""Ready-made, tested animations. A plan says which one each beat uses:

plan = [[{"kind": "graph", "side": "left", "text": [...], "num": [...]}, ...], ...]

Drawing them costs nothing; the AI only fills in the blanks. In any text,
$...$ is maths; everything else is plain words.
"""

from __future__ import annotations

import ast
import math
import re

from narrated import *
from narrated import NarratedScene, _ZONES

COLOURS = [BLUE_A1, AMBER, MINT, CORAL]
FAR = 1e6  # numbers this large mean infinity

_MATHS = {n: getattr(math, n) for n in ("sin", "cos", "tan", "asin", "acos", "atan", "sinh", "cosh", "tanh",
                                       "sqrt", "exp", "log10", "log2", "floor", "ceil", "pi", "e")}
_MATHS |= {"ln": math.log, "log": math.log, "abs": abs, "arcsin": math.asin, "arccos": math.acos,
           "arctan": math.atan, "cbrt": lambda v: math.copysign(abs(v) ** (1 / 3), v),
           "min": min, "max": max}
_OK = (ast.Expression, ast.BinOp, ast.UnaryOp, ast.Call, ast.Name, ast.Constant, ast.Load, ast.Add, ast.Sub,
       ast.Mult, ast.Div, ast.Pow, ast.Mod, ast.USub, ast.UAdd, ast.IfExp, ast.Compare, ast.Lt, ast.LtE,
       ast.Gt, ast.GtE, ast.Eq, ast.BoolOp, ast.And, ast.Or)


def function(text):
    """'2x^2 + 1' -> a Python function that returns None where it is undefined."""
    s = text.replace("^", "**").replace("\u2212", "-").replace("\u00b7", "*")
    s = re.sub(r"^\s*(y|[a-z]\(x\))\s*=", "", s)
    s = re.sub(r"(?<![a-zA-Z0-9_.])(\d+(?:\.\d+)?)\s*(?=[a-zA-Z(])(?!\s*(?:if|else|and|or)\b)", r"\1*", s)
    s = re.sub(r"\)\s*(?=\()", ")*", s)
    tree = ast.parse(s.strip(), mode="eval")
    for n in ast.walk(tree):
        if not isinstance(n, _OK) or (isinstance(n, ast.Name) and n.id != "x" and n.id not in _MATHS):
            raise ValueError(f"Can't draw the function {text}")
    code = compile(tree, "f", "eval")

    def f(x):
        try:
            v = eval(code, {"__builtins__": {}}, {**_MATHS, "x": x})  # noqa: S307 - checked above
            return float(v) if not isinstance(v, complex) and math.isfinite(v) else None
        except (ValueError, ZeroDivisionError, OverflowError, TypeError):
            return None
    return f


def words(s, size=32, colour=INK):
    """Plain words, maths between $ signs, or a mix. Never fails on bad LaTeX."""
    s = str(s).strip() or " "
    try:
        if re.fullmatch(r"\$[^$]+\$", s):
            return MathTex(s[1:-1], font_size=size * 1.2, color=colour)
        if s.count("$") >= 2:
            safe = re.sub(r"(?<!\\)([%&#])", r"\\\1", s)
            return Tex(safe, font_size=size * 1.2, color=colour)
    except Exception:  # noqa: BLE001
        pass
    return Text(re.sub(r"[$\\{}]", "", s) or " ", font_size=size * 0.88, color=colour)


def wrapped(s, size, width):
    """Words over several centred lines; formulas stay in one piece."""
    rows, row = [], ""
    for w in re.findall(r"\$[^$]*\$\S*|\S+", str(s)) or [" "]:
        if row and len(re.sub(r"[$\\{}]", "", row + w)) >= width:
            rows.append(row)
            row = ""
        row = f"{row} {w}".strip()
    return VGroup(*[words(r, size) for r in (*rows, row)]).arrange(DOWN, buff=0.14)


def step_for(span):
    raw = span / 6
    p = 10 ** math.floor(math.log10(raw))
    return next(m * p for m in (1, 2, 5, 10) if m * p >= raw * 0.999)


def neat(v):
    return str(int(round(v))) if abs(v - round(v)) < 1e-9 else f"{v:.2f}".rstrip("0").rstrip(".")


class TemplateScene(NarratedScene):
    plan: list = []
    title = ""

    def construct(self):
        self._graphs, self._last = {}, None
        head = self.heading(self.title)
        for i in range(len(self._beats)):
            pics = self.plan[i] if i < len(self.plan) else []
            with self.beat(i) as b:
                t = b.duration * 0.88
                if i == 0:
                    self.play(Write(head), run_time=min(1.0, t * 0.2))
                    t -= min(1.0, t * 0.2)
                old = self._others("bottom")
                old = [m for m in old if getattr(m, "is_note", False)]
                if old and pics:
                    self.play(*[FadeOut(m) for m in old], run_time=0.25)
                    t -= 0.25
                for n, p in enumerate(pics):
                    share = max(t / (len(pics) - n), 0.5)
                    before = self._now
                    getattr(self, "pic_" + p["kind"])(p.get("side") or "full", p.get("text") or [], p.get("num") or [],
                                                      min(share, 7))
                    t -= self._now - before

    def _check_layout(self, i):
        pass  # these layouts are fitted by construction

    # -- helpers -------------------------------------------------------------
    def _others(self, zone=None, keep=()):
        """Each side owns its whole half of the frame, so nothing is left behind."""
        out = super()._others(None, keep)
        if zone == "bottom":
            return [m for m in out if getattr(m, "is_note", False)]
        out = [m for m in out if not getattr(m, "is_note", False)]
        if zone in ("left", "right"):
            sign = -1 if zone == "left" else 1
            out = [m for m in out if max(sign * m.get_left()[0], sign * m.get_right()[0]) > min(0.12, m.width * 0.3)]
        return out

    def put(self, side, mobject, t):
        for z in list(self._graphs):
            if z == side or "full" in (z, side):
                del self._graphs[z]
        return self.show(side, mobject, run_time=max(t, 0.3))

    def room(self, side):
        return (5.6, 3.9) if side in ("left", "right") else (9.5, 4.0)

    def graph_at(self, side):
        return self._graphs.get(side) or self._graphs.get(self._last)

    def curve(self, axes, f, x, y, colour):
        """A curve cut cleanly at the edges, gaps and jumps."""
        runs, run, last = [], [], None
        for v in np.linspace(x[0], x[1], 401):
            w = f(v)
            jump = last is not None and w is not None and abs(w - last) > 0.6 * (y[1] - y[0])
            if w is None or not y[0] - 1e-9 <= w <= y[1] + 1e-9 or jump:
                if w is not None and run and not jump:
                    run.append(axes.c2p(v, min(max(w, y[0]), y[1])))
                runs.append(run)
                run = [axes.c2p(v, w)] if jump and y[0] <= w <= y[1] else []
            else:
                run.append(axes.c2p(v, w))
            last = w
        runs.append(run)
        parts = [VMobject(color=colour, stroke_width=5).set_points_as_corners(r) for r in runs if len(r) > 2]
        return VGroup(*parts)

    def make_axes(self, side, x, y, equal=False):
        w, h = self.room(side)
        if equal:
            u = min(w / (x[1] - x[0]), h / (y[1] - y[0]))
            w, h = u * (x[1] - x[0]), u * (y[1] - y[0])
        sx, sy = step_for(x[1] - x[0]), step_for(y[1] - y[0])
        axes = Axes(x_range=[*x, sx], y_range=[*y, sy], x_length=w, y_length=h,
                    axis_config={"color": MUTED, "tip_width": 0.16, "tip_height": 0.16, "include_ticks": True})
        nums = VGroup()
        ox, oy = min(max(0, x[0]), x[1]), min(max(0, y[0]), y[1])
        for v in np.arange(math.ceil(x[0] / sx) * sx, x[1] - sx * 0.2, sx):
            if abs(v - ox) > 1e-9 and v > x[0] + 1e-9:
                nums.add(Text(neat(v), font_size=16, color=MUTED).next_to(axes.c2p(v, oy), DOWN, buff=0.12))
        for v in np.arange(math.ceil(y[0] / sy) * sy, y[1] - sy * 0.2, sy):
            if abs(v - oy) > 1e-9 and v > y[0] + 1e-9:
                nums.add(Text(neat(v), font_size=16, color=MUTED).next_to(axes.c2p(ox, v), LEFT, buff=0.12))
        return axes, nums

    def keep(self, side, axes, fns, curves, legend, x, y):
        self._last = side
        self._graphs[side] = {"axes": axes, "f": fns, "curves": curves, "legend": legend, "x": x, "y": y, "side": side}

    # -- graphs --------------------------------------------------------------
    def pic_graph(self, side, text, num, t):
        fns = [function(text[i]) for i in range(0, len(text), 2)][:4]
        names = [text[i] for i in range(1, len(text), 2)]
        x = list(num[:2]) if len(num) >= 2 and num[1] > num[0] else [-4, 4]
        if len(num) >= 4 and num[3] > num[2]:
            y = list(num[2:4])
        else:
            vals = sorted(v for f in fns for v in (f(u) for u in np.linspace(*x, 200)) if v is not None)
            if not vals:
                raise ValueError("Nothing to draw in this range")
            lo, hi = vals[len(vals) // 25], vals[-1 - len(vals) // 25]
            pad = max((hi - lo) * 0.12, 0.5)
            y = [min(lo - pad, 0 if lo > 0 else lo - pad), max(hi + pad, 0 if hi < 0 else hi + pad)]
            s = step_for(y[1] - y[0])
            y = [math.floor(y[0] / s) * s, math.ceil(y[1] / s) * s]
        axes, nums = self.make_axes(side, x, y)
        curves = [self.curve(axes, f, x, y, COLOURS[i]) for i, f in enumerate(fns)]
        legend = VGroup(*[words(n, 28, COLOURS[i]) for i, n in enumerate(names[:len(fns)]) if n.strip()])
        if len(legend):
            legend.arrange(RIGHT, buff=0.6).next_to(axes, DOWN, buff=0.25)
        whole = VGroup(axes, nums, *curves, legend)
        s = min(1, _ZONES[side][2] / whole.width, _ZONES[side][3] / whole.height)
        whole.scale(s).move_to([_ZONES[side][0], _ZONES[side][1], 0])
        for m in (*curves, legend):
            whole.remove(m)
        frame = VGroup(axes, nums)
        at = frame.get_center()
        self.put(side, frame, t * 0.4)
        shift = frame.get_center() - at
        for m in (*curves, legend):
            m.shift(shift)
        # put() may have centred the axes alone: move everything up a little for the legend
        if len(legend):
            drop = max(0, (_ZONES[side][1] - _ZONES[side][3] / 2) - legend.get_bottom()[1])
            if drop:
                self.play(VGroup(axes, nums).animate.shift(UP * drop), run_time=0.2)
                for m in (*curves, legend):
                    m.shift(UP * drop)
        self.play(*[Create(c) for c in curves if len(c)], *([FadeIn(legend)] if len(legend) else []), run_time=max(t * 0.5, 0.3))
        self.keep(side, axes, fns, curves, legend, x, y)

    def pic_circle(self, side, text, num, t):
        cx, cy, r = (list(num) + [0, 0, 1])[:3] if len(num) >= 3 else (0, 0, 2)
        m = r * 1.5
        x, y = [math.floor(cx - m), math.ceil(cx + m)], [math.floor(cy - m), math.ceil(cy + m)]
        axes, nums = self.make_axes(side, x, y, equal=True)
        ring = Circle(radius=axes.c2p(r, 0)[0] - axes.c2p(0, 0)[0], color=BLUE_A1, stroke_width=5).move_to(axes.c2p(cx, cy))
        parts = VGroup(axes, nums, ring)
        legend = VGroup(*[words(s, 28, BLUE_A1) for s in text[:1]])
        if len(legend):
            parts.add(legend.next_to(axes, DOWN, buff=0.2))
        self.put(side, parts, t * 0.9)
        self.keep(side, axes, [], [VGroup(ring)], legend, x, y)

    def pic_trace(self, side, text, num, t):
        g = self.graph_at(side)
        if not g:
            return
        mode = text[0] if text else "dot"
        i = int(num[0]) if num else 0
        a, b = (num[1], num[2]) if len(num) >= 3 else g["x"]
        a, b = max(a, g["x"][0]), min(b, g["x"][1])
        axes, y = g["axes"], g["y"]
        v = ValueTracker(a)
        if mode == "vline":
            thing = always_redraw(lambda: DashedLine(axes.c2p(v.get_value(), y[0]), axes.c2p(v.get_value(), y[1]), color=AMBER))
        else:
            if not 0 <= i < len(g["f"]):
                return
            f = g["f"][i]
            inside = lambda u: min(max(f(u) if f(u) is not None else 0, y[0]), y[1])  # noqa: E731

            def draw():
                u = v.get_value()
                p = axes.c2p(u, inside(u))
                out = VGroup(Dot(p, color=CORAL, radius=0.1))
                if mode == "tangent":
                    h = (g["x"][1] - g["x"][0]) / 2000
                    d = axes.c2p(u + h, inside(u + h)) - axes.c2p(u - h, inside(u - h))
                    if np.linalg.norm(d) > 1e-9:
                        d = d / np.linalg.norm(d) * 1.2
                        out.add_to_back(Line(p - d, p + d, color=AMBER, stroke_width=5))
                if mode == "guides":
                    ox, oy = min(max(0, g["x"][0]), g["x"][1]), min(max(0, y[0]), y[1])
                    out.add_to_back(DashedLine(axes.c2p(u, oy), p, color=MUTED), DashedLine(p, axes.c2p(ox, inside(u)), color=MUTED))
                return out
            thing = always_redraw(draw)
        self.play(FadeIn(thing), run_time=min(0.4, t * 0.15))
        self.play(v.animate.set_value(b), run_time=max(t * 0.75, 0.4), rate_func=rate_functions.ease_in_out_sine)
        thing.clear_updaters()

    def pic_points(self, side, text, num, t):
        g = self.graph_at(side)
        if not g:
            return
        out = VGroup()
        cx = (g["x"][0] + g["x"][1]) / 2
        for k in range(min(len(num) // 2, 6)):
            p = g["axes"].c2p(num[2 * k], num[2 * k + 1])
            dot = Dot(p, color=CORAL, radius=0.1)
            out.add(dot)
            if k < len(text) and text[k].strip():
                out.add(words(text[k], 24, CORAL).next_to(dot, (RIGHT if num[2 * k] >= cx else LEFT) + UP * 0.6, buff=0.1))
        if len(out):
            self.play(LaggedStart(*[FadeIn(m, scale=1.6) for m in out], lag_ratio=0.3), run_time=max(t * 0.5, 0.4))

    def pic_shade(self, side, text, num, t):
        g = self.graph_at(side)
        if not g or len(num) < 2:
            return
        what, label = (text + ["", ""])[:2]
        axes, x, y = g["axes"], g["x"], g["y"]
        if what == "area" and g["f"]:
            f, lo, hi = g["f"][0], max(num[0], x[0]), min(num[1], x[1])
            base = min(max(0, y[0]), y[1])
            top = [axes.c2p(u, min(max(f(u) if f(u) is not None else base, y[0]), y[1])) for u in np.linspace(lo, hi, 80)]
            mark = Polygon(axes.c2p(lo, base), *top, axes.c2p(hi, base), color=AMBER, fill_opacity=0.35, stroke_width=0)
        else:
            on_y = what == "y"
            r = y if on_y else x
            lo, hi = max(num[0], r[0]), min(num[1], r[1])
            o = min(max(0, (x if on_y else y)[0]), (x if on_y else y)[1])
            c = (lambda v: axes.c2p(o, v)) if on_y else (lambda v: axes.c2p(v, o))
            mark = VGroup(Line(c(lo), c(hi), color=MINT if on_y else AMBER, stroke_width=11))
            for v, given in ((lo, num[0]), (hi, num[1])):
                if abs(given) < FAR and r[0] + 1e-9 < v < r[1] - 1e-9:  # none where it runs off the axis
                    mark.add(Dot(c(v), color=MINT if on_y else AMBER, radius=0.1))
        self.play(Create(mark), run_time=max(t * 0.5, 0.4))
        if label.strip():
            self.legend_line(g, words(label, 28, MINT if what == "y" else AMBER), t * 0.25)

    def legend_line(self, g, label, t):
        """Labels gather in one tidy row under the graph."""
        row = g["legend"]
        cx, cy, w, h = _ZONES[g["side"]]
        new = VGroup(*[m.copy() for m in row], label)
        new.arrange(RIGHT, buff=0.5)
        if new.width > w:
            new.scale(w / new.width)
        spot = min(g["axes"].get_bottom()[1] - 0.45, 5)
        new.move_to([cx, max(spot, -2.75), 0])
        old = list(row)
        self.play(*[ReplacementTransform(a, b) for a, b in zip(old, new)], FadeIn(new[-1]), run_time=max(t, 0.3))
        g["legend"] = new

    def pic_morph(self, side, text, num, t):
        g = self.graph_at(side)
        i = int(num[0]) if num else 0
        if not g or not 0 <= i < len(g["f"]):
            return
        f = function(text[0])
        ghost = g["curves"][i].copy().set_stroke(opacity=0.25)
        new = self.curve(g["axes"], f, g["x"], g["y"], COLOURS[i])
        self.add(ghost)
        anims = [ReplacementTransform(g["curves"][i], new)]
        if len(text) > 1 and i < len(g["legend"]):
            label = words(text[1], 28, COLOURS[i])
            label.move_to(g["legend"][i])
            anims.append(ReplacementTransform(g["legend"][i], label))
            row = list(g["legend"])
            row[i] = label
            g["legend"] = VGroup(*row)
        self.play(*anims, run_time=max(t * 0.7, 0.5))
        g["curves"][i], g["f"][i] = new, f

    # -- working and words ---------------------------------------------------
    def pic_work(self, side, text, num, t):
        lines = VGroup(*[words(s, 36) for s in text[:7]]).arrange(DOWN, aligned_edge=LEFT, buff=0.42)
        if len(lines) > 1:
            lines[-1].set_color(AMBER)
        cx, cy, w, h = _ZONES[side]
        lines.scale(min(1.25 if side == "full" else 1, w * 0.95 / lines.width, h / lines.height)).move_to([cx, cy, 0])
        self.clear_zone(side)
        each = t * 0.85 / len(lines)
        for m in lines:
            self.play(Write(m), run_time=max(min(each * 0.7, 1.6), 0.25))
            if each > 1.7:
                self.wait(min(each - max(min(each * 0.7, 1.6), 0.25), 1.2))

    def clear_zone(self, side):
        self._ensure_heading()
        old = self._others(side)
        for m in old:
            m.clear_updaters()
        if old:
            self.play(*[FadeOut(m) for m in old], run_time=0.35)
        for z in list(self._graphs):
            if z == side or "full" in (z, side):
                del self._graphs[z]

    def pic_equation(self, side, text, num, t):
        forms = [words(s, 46) for s in text[:6]]
        cx, cy, w, h = _ZONES[side]
        for m in forms:
            m.scale(min(1.3, w * 0.92 / m.width, 1.6 / m.height)).move_to([cx, cy, 0])
        self.clear_zone(side)
        each = t * 0.9 / len(forms)
        self.play(Write(forms[0]), run_time=max(each * 0.8, 0.4))
        for a, b in zip(forms, forms[1:]):
            above = a.copy().set_opacity(0.35)
            self.play(ReplacementTransform(a, b), run_time=max(each * 0.75, 0.4))
            del above

    def pic_note(self, side, text, num, t):
        m = words(text[0] if text else "", 34, AMBER)
        m.is_note = True
        m.scale(min(1, 12.5 / m.width)).move_to([0, _ZONES["bottom"][1], 0])
        self._ensure_heading()
        self.play(FadeIn(m, shift=UP * 0.2), run_time=min(0.6, max(t * 0.4, 0.3)))

    def pic_cards(self, side, text, num, t):
        rows = [(text[i:i + 3] + ["", ""])[:3] for i in range(0, len(text), 3)][:4]
        cards = VGroup()
        for i, (title, body, mark) in enumerate(rows):
            box = RoundedRectangle(width=3.3, height=2.6, corner_radius=0.15, color=COLOURS[i], fill_color=COLOURS[i], fill_opacity=0.08)
            head = words(title, 30, COLOURS[i])
            head.scale(min(1, 2.9 / head.width)).move_to(box.get_top() + DOWN * 0.5)
            inner = wrapped(body, 30, 17)
            inner.scale(min(1, 2.9 / inner.width, 1.15 / inner.height)).move_to(box.get_center() + DOWN * (0.05 if mark in ("yes", "no") else 0.25))
            card = VGroup(box, head, inner)
            if mark in ("yes", "no"):
                c = box.get_bottom() + UP * 0.42
                sign = (VMobject(color=MINT, stroke_width=8).set_points_as_corners([c + LEFT * .2, c + DOWN * .15 + LEFT * .05, c + UP * .2 + RIGHT * .25])
                        if mark == "yes" else VGroup(Line(c + UL * .18, c + DR * .18), Line(c + UR * .18, c + DL * .18)).set_stroke(CORAL, 8))
                card.add(sign)
            cards.add(card)
        cards.arrange(RIGHT, buff=0.3)
        if side != "full" and len(cards) > 2:
            cards.arrange_in_grid(cols=2, buff=0.25)
        cx, cy, w, h = _ZONES[side]
        cards.scale(min(1.15, w / cards.width, h / cards.height)).move_to([cx, cy, 0])
        self.clear_zone(side)
        self.play(LaggedStart(*[FadeIn(c, shift=UP * 0.3) for c in cards], lag_ratio=0.6), run_time=max(t * 0.7, 0.5))

    def pic_table(self, side, text, num, t):
        cols = max(1, int(num[0])) if num else 2
        cells = [words(s, 32, AMBER if i < cols else INK) for i, s in enumerate(text[: cols * 7])]
        rows = [cells[i:i + cols] for i in range(0, len(cells), cols)]
        cw = [max(r[c].width for r in rows if c < len(r)) + 0.8 for c in range(cols)]
        rh = max(m.height for m in cells) + 0.4
        out, lines = VGroup(), VGroup()
        for r, row in enumerate(rows):
            g = VGroup()
            for c, m in enumerate(row):
                g.add(m.move_to([sum(cw[:c]) + cw[c] / 2, -r * rh, 0]))
            out.add(g)
        total = sum(cw)
        lines.add(Line([0, -rh / 2, 0], [total, -rh / 2, 0], color=MUTED))
        for c in range(1, cols):
            lines.add(Line([sum(cw[:c]), rh / 2, 0], [sum(cw[:c]), -(len(rows) - 0.5) * rh, 0], color=MUTED, stroke_width=2))
        whole = VGroup(out, lines)
        cx, cy, w, h = _ZONES[side]
        whole.scale(min(1.2, w / whole.width, h / whole.height)).move_to([cx, cy, 0])
        self.clear_zone(side)
        self.play(Create(lines), FadeIn(out[0]), run_time=max(t * 0.2, 0.3))
        if len(out) > 1:
            self.play(LaggedStart(*[FadeIn(g, shift=RIGHT * 0.2) for g in out[1:]], lag_ratio=0.7), run_time=max(t * 0.65, 0.4))

    # -- machines, maps and diagrams -----------------------------------------
    def pic_machine(self, side, text, num, t):
        start, rest = (text or ["x"])[0], text[1:]
        steps = [(rest[i:i + 3] + ["", "", ""])[:3] for i in range(0, len(rest), 3)][:3]
        chain, boxes, arrows = VGroup(), [], []
        arrows.append(Arrow(ORIGIN, RIGHT * 1.7, buff=0.1, color=MUTED, max_tip_length_to_length_ratio=0.15))
        chain.add(arrows[0])
        for i, (name, rule, _) in enumerate(steps):
            box = RoundedRectangle(width=2.5, height=1.7, corner_radius=0.2, color=COLOURS[i], fill_color=COLOURS[i], fill_opacity=0.15)
            inner = VGroup(words(name, 40, COLOURS[i]))
            if rule.strip():
                inner.add(words(rule, 28))
            inner.arrange(DOWN, buff=0.2)
            inner.scale(min(1, 2.2 / inner.width, 1.4 / inner.height)).move_to(box)
            boxes.append(VGroup(box, inner))
            arrows.append(Arrow(ORIGIN, RIGHT * 1.7, buff=0.1, color=MUTED, max_tip_length_to_length_ratio=0.15))
            chain.add(boxes[-1], arrows[-1])
        chain.arrange(RIGHT, buff=0.1)
        cx, cy, w, h = _ZONES[side]
        chain.scale(min(1.1, w / chain.width)).move_to([cx, cy, 0])
        self.clear_zone(side)
        self.play(LaggedStart(*[Create(m) for m in chain], lag_ratio=0.2), run_time=max(t * 0.35, 0.4))
        k = min(1, chain.width / 9)

        def value(s, arrow, colour):
            m = words(s, 36, colour)
            m.scale(min(1, arrow.width * 1.15 / m.width) * max(k, 0.7))
            return m.next_to(arrow, UP, buff=0.18)
        now = value(start, arrows[0], CORAL)
        self.play(FadeIn(now, shift=RIGHT * 0.3), run_time=max(t * 0.1, 0.25))
        each = t * 0.45 / max(len(steps), 1)
        for i, (_, _, out) in enumerate(steps):
            nxt = value(out or " ", arrows[i + 1], CORAL if i == len(steps) - 1 else COLOURS[i])
            self.play(now.copy().animate.move_to(boxes[i]).scale(0.3).set_opacity(0), Indicate(boxes[i], scale_factor=1.06, color=COLOURS[i]), run_time=max(each * 0.55, 0.25))
            self.play(FadeIn(nxt, shift=RIGHT * 0.3), run_time=max(each * 0.4, 0.2))
            now = nxt

    def pic_mapping(self, side, text, num, t):
        cut = text.index("->") if "->" in text else (len(text) + 2) // 2
        titles, a, b = text[:2], text[2:cut][:6], text[cut + 1:][:6]
        w = 2.3
        left, right = Ellipse(width=w, height=3.7, color=BLUE_A1), Ellipse(width=w, height=3.7, color=MINT)
        VGroup(left, right).arrange(RIGHT, buff=2.4)

        def fill(items, oval, colour):
            g = VGroup(*[words(s, 32, colour) for s in items])
            for m in g:
                m.scale(min(1, w * 0.6 / m.width))
            return g.arrange(DOWN, buff=min(0.45, 2.6 / max(len(items), 1) * 0.45)).move_to(oval)
        A, B = fill(a, left, INK), fill(b, right, INK)
        heads = VGroup(*[words(s, 30, c).next_to(o, UP, buff=0.15) for s, o, c in zip(titles, (left, right), (BLUE_A1, MINT))])
        arrows = VGroup()
        for k in range(0, len(num) - 1, 2):
            i, j = int(num[k]), int(num[k + 1])
            if 0 <= i < len(A) and 0 <= j < len(B):
                arrows.add(Arrow(A[i].get_right(), B[j].get_left(), buff=0.15, color=AMBER, stroke_width=4, max_tip_length_to_length_ratio=0.08))
        whole = VGroup(left, right, A, B, heads, arrows)
        cx, cy, zw, zh = _ZONES[side]
        whole.scale(min(1.15, zw / whole.width, zh / whole.height)).move_to([cx, cy, 0])
        self.clear_zone(side)
        self.play(Create(left), Create(right), FadeIn(heads), FadeIn(A), FadeIn(B), run_time=max(t * 0.35, 0.4))
        if len(arrows):
            self.play(LaggedStart(*[GrowArrow(m) for m in arrows], lag_ratio=0.5), run_time=max(t * 0.5, 0.4))

    def pic_diagram(self, side, text, num, t):
        n = min(len(text), 9)
        links = [(int(num[k]), int(num[k + 1])) for k in range(0, len(num) - 1, 2)]
        links = [(i, j) for i, j in links if 0 <= i < n and 0 <= j < n and i != j]
        level = [0] * n
        for _ in range(n):
            for i, j in links:
                if level[j] <= level[i] < n:
                    level[j] = min(level[i] + 1, n)
        if max(level) >= n:
            level = list(range(n))
        nodes = []
        for i in range(n):
            m = words(text[i], 30)
            c = COLOURS[level[i] % 4]
            nodes.append(VGroup(RoundedRectangle(width=m.width + 0.6, height=max(m.height + 0.45, 0.85), corner_radius=0.15, color=c, fill_color=c, fill_opacity=0.12), m))
            m.move_to(nodes[-1][0])
        rows = VGroup(*[VGroup(*[nodes[i] for i in range(n) if level[i] == k]).arrange(RIGHT, buff=0.45) for k in range(max(level) + 1)])
        across = max(len(r) for r in rows) == 1 and side == "full"
        rows.arrange(RIGHT if across else DOWN, buff=1.0 if across else 0.85)
        arrows = VGroup()
        for i, j in links:
            a, b = nodes[i][0], nodes[j][0]
            arrows.add(Arrow(a.get_right(), b.get_left(), buff=0.08, color=MUTED, max_tip_length_to_length_ratio=0.2) if across
                       else Arrow(a.get_bottom(), b.get_top(), buff=0.08, color=MUTED, max_tip_length_to_length_ratio=0.2))
        whole = VGroup(rows, arrows)
        cx, cy, w, h = _ZONES[side]
        whole.scale(min(1.2, w / whole.width, h / whole.height)).move_to([cx, cy, 0])
        self.clear_zone(side)
        order = [FadeIn(m, scale=0.8) for r in rows for m in r]
        self.play(LaggedStart(*order, lag_ratio=0.5), run_time=max(t * 0.5, 0.4))
        if len(arrows):
            self.play(LaggedStart(*[GrowArrow(m) for m in arrows], lag_ratio=0.3), run_time=max(t * 0.3, 0.3))

    # -- numbers and shapes --------------------------------------------------
    def pic_numberline(self, side, text, num, t):
        lo, hi = num[:2] if len(num) >= 2 and num[1] > num[0] else (-5, 5)
        L = 5.8 if side != "full" else 11
        s = step_for(hi - lo)
        line = NumberLine([lo, hi, s], length=L, color=MUTED, include_tip=True, tip_width=0.18, tip_height=0.18)
        marks = VGroup(*[Text(neat(v), font_size=22, color=MUTED).next_to(line.n2p(v), DOWN, buff=0.2)
                         for v in np.arange(math.ceil(lo / s) * s, hi - s * 0.1, s)])
        spans, tags = VGroup(), VGroup()
        for k in range(min((len(num) - 2) // 4, 3)):
            a, b, ca, cb = num[2 + 4 * k: 6 + 4 * k]
            col, lift = COLOURS[(k + 1) % 4], UP * (0.0 if k == 0 else 0.3 * k)
            p, q = line.n2p(max(a, lo)) + lift, line.n2p(min(b, hi)) + lift
            if a == b:
                spans.add(Dot(p, color=col, radius=0.13))
            else:
                g = VGroup(Line(p, q, color=col, stroke_width=11))
                for v, pt, closed, way in ((a, p, ca, LEFT), (b, q, cb, RIGHT)):
                    if abs(v) >= FAR or not lo <= v <= hi:
                        g.add(Triangle(color=col, fill_opacity=1).scale(0.16).rotate(-PI / 2 if way is RIGHT else PI / 2).move_to(pt))
                    else:
                        g.add(Dot(pt, color=col, radius=0.14) if closed else Circle(radius=0.13, color=col, stroke_width=5, fill_color=BACKGROUND, fill_opacity=1).move_to(pt))
                spans.add(g)
            if k < len(text) and text[k].strip():
                m = words(text[k], 34, col)
                tags.add(m)
        if len(tags):
            tags.arrange(RIGHT, buff=0.8).next_to(line, UP, buff=0.65 + 0.3 * max(len(spans) - 1, 0))
        whole = VGroup(line, marks, spans, tags)
        cx, cy, w, h = _ZONES[side]
        whole.scale(min(1.1, w / whole.width, h / whole.height)).move_to([cx, cy, 0])
        self.clear_zone(side)
        self.play(Create(line), FadeIn(marks), run_time=max(t * 0.3, 0.3))
        if len(spans):
            self.play(LaggedStart(*[Create(m) for m in spans], lag_ratio=0.6), *([FadeIn(tags)] if len(tags) else []), run_time=max(t * 0.5, 0.4))

    def pic_unitcircle(self, side, text, num, t):
        what = text[0] if text else "both"
        a, b = (num + [0, 60])[:2] if len(num) >= 2 else (0, num[0] if num else 60)
        cx, cy, w, h = _ZONES[side]
        r = 1.75
        o = np.array([cx - (0 if side != "full" else 2.2), cy, 0])
        base = VGroup(Line(o + LEFT * 2.2, o + RIGHT * 2.2, color=MUTED), Line(o + DOWN * 2.2, o + UP * 2.2, color=MUTED),
                      Circle(radius=r, color=BLUE_A1, stroke_width=4).move_to(o))
        self.clear_zone(side)
        self.play(Create(base), run_time=max(t * 0.25, 0.3))
        v = ValueTracker(a * DEGREES)

        def draw():
            u = v.get_value()
            p = o + r * np.array([math.cos(u), math.sin(u), 0])
            foot = np.array([p[0], o[1], 0])
            g = VGroup()
            if what in ("cos", "both"):
                g.add(Line(o, foot, color=MINT, stroke_width=8))
            if what in ("sin", "both"):
                g.add(Line(foot, p, color=CORAL, stroke_width=8))
            g.add(Line(o, p, color=INK, stroke_width=4), Dot(p, color=AMBER, radius=0.1))
            if abs(u) > 0.05:
                g.add(Arc(radius=0.45, start_angle=0, angle=u, arc_center=o, color=AMBER))
            return g
        arm = always_redraw(draw)
        self.play(FadeIn(arm), run_time=0.25)
        self.play(v.animate.set_value(b * DEGREES), run_time=max(t * 0.5, 0.5))
        arm.clear_updaters()
        out = VGroup(words(f"$\\theta = {neat(b)}^\\circ$", 32, AMBER))
        if what in ("cos", "both"):
            out.add(words(f"$\\cos\\theta = {neat(math.cos(b * DEGREES))}$", 32, MINT))
        if what in ("sin", "both"):
            out.add(words(f"$\\sin\\theta = {neat(math.sin(b * DEGREES))}$", 32, CORAL))
        if side == "full":
            out.arrange(DOWN, aligned_edge=LEFT, buff=0.4).move_to([cx + 3, cy, 0])
        else:
            out.arrange(RIGHT, buff=0.4)
            out.scale(min(1, w / out.width)).move_to([cx, cy - 2.65, 0])
        self.play(FadeIn(out), run_time=max(t * 0.12, 0.25))

    def pic_triangle(self, side, text, num, t):
        b, h = (num[0], num[1]) if len(num) >= 2 and min(num[:2]) > 0 else (4, 3)
        k = min(4.2 / b, 2.9 / h)
        A, B, C = ORIGIN, RIGHT * b * k, RIGHT * b * k + UP * h * k
        tri = Polygon(A, B, C, color=BLUE_A1, fill_color=BLUE_A1, fill_opacity=0.12, stroke_width=5)
        q = 0.25
        sq = VMobject(color=MUTED).set_points_as_corners([B + LEFT * q, B + LEFT * q + UP * q, B + UP * q])
        base, height, hyp, ang = (text + ["", "", "", ""])[:4]
        tags = VGroup()
        if base.strip():
            tags.add(words(base, 32, MINT).next_to((A + B) / 2, DOWN, buff=0.2))
        if height.strip():
            tags.add(words(height, 32, CORAL).next_to((B + C) / 2, RIGHT, buff=0.2))
        if hyp.strip():
            tags.add(words(hyp, 32, AMBER).next_to((A + C) / 2, UL, buff=0.12))
        parts = VGroup(tri, sq, tags)
        if ang.strip():
            th = math.atan2(h * k, b * k)
            parts.add(Arc(radius=0.7, start_angle=0, angle=th, arc_center=A, color=INK))
            tags.add(words(ang, 28).move_to(A + 1.05 * np.array([math.cos(th / 2), math.sin(th / 2), 0])))
        cx, cy, w, zh = _ZONES[side]
        parts.scale(min(1.1, w / parts.width, zh / parts.height)).move_to([cx, cy, 0])
        self.clear_zone(side)
        self.play(Create(tri), Create(sq), *[Create(m) for m in parts[3:]], run_time=max(t * 0.4, 0.4))
        if len(tags):
            self.play(LaggedStart(*[FadeIn(m, scale=1.3) for m in tags], lag_ratio=0.5), run_time=max(t * 0.45, 0.4))

    def pic_bars(self, side, text, num, t):
        vals = [max(0.0, float(v)) for v in num[:7]]
        if not vals or max(vals) == 0:
            raise ValueError("Bars need numbers")
        top = max(vals)
        bars = VGroup()
        for i, v in enumerate(vals):
            r = Rectangle(width=1, height=max(3 * v / top, 0.03), color=COLOURS[i % 4], fill_color=COLOURS[i % 4], fill_opacity=0.5)
            bars.add(r)
        bars.arrange(RIGHT, buff=0.5, aligned_edge=DOWN)
        tags = VGroup()
        for i, r in enumerate(bars):
            tags.add(words(neat(vals[i]), 28).next_to(r, UP, buff=0.12))
            if i < len(text):
                m = words(text[i], 26, MUTED)
                tags.add(m.scale(min(1, 1.4 / m.width)).next_to(r, DOWN, buff=0.18))
        ground = Line(bars.get_corner(DL) + LEFT * 0.3, bars.get_corner(DR) + RIGHT * 0.3, color=MUTED)
        whole = VGroup(bars, tags, ground)
        cx, cy, w, h = _ZONES[side]
        whole.scale(min(1.15, w / whole.width, h / whole.height)).move_to([cx, cy, 0])
        self.clear_zone(side)
        self.play(Create(ground), run_time=0.25)
        self.play(LaggedStart(*[GrowFromEdge(r, DOWN) for r in bars], lag_ratio=0.3), FadeIn(tags), run_time=max(t * 0.6, 0.5))
