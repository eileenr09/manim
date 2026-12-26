"""Scene base class that keeps Manim animations in step with a voice track."""

from __future__ import annotations

import json
import os
from contextlib import contextmanager
from types import SimpleNamespace

import numpy as np

import manim as _manim
from manim import *  # noqa: F403

INK, MUTED = ManimColor("#F3F1E7"), ManimColor("#93A1A8")
BLUE_A1, AMBER = ManimColor("#6FB7E9"), ManimColor("#F2B84B")
CORAL, MINT = ManimColor("#F0806A"), ManimColor("#7FD1A8")
BACKGROUND = "#14232B"
FONT = "DejaVu Sans"
GAP = 0.35  # breath between two beats, in seconds

config.background_color = BACKGROUND
Text.set_default(font=FONT, color=INK)
MathTex.set_default(color=INK)
Tex.set_default(color=INK)

# Parts of the frame: centre x, centre y, width, height. The heading sits above.
_ZONES = {"left": (-3.5, 0.1, 6.3, 4.9), "right": (3.5, 0.1, 6.3, 4.9),
          "full": (0, 0.1, 13.2, 4.9), "bottom": (0, -3.15, 13, 1.0)}

_LABELS = (Text, MarkupText, MathTex, Tex, DecimalNumber)


class _Narration:
    def setup(self):
        super().setup()
        with open(os.environ["STUDIO_BEATS"]) as f:
            self._beats = json.load(f)
        self._next, self._timings, self._issues = 0, [], []

    @property
    def _now(self):
        return float(self.time)

    @contextmanager
    def beat(self, i):
        if i != self._next:
            raise RuntimeError(f"self.beat({i}) was used, but beat {self._next} comes next")
        if i >= len(self._beats):
            raise RuntimeError(f"There is no beat {i}; the last one is {len(self._beats) - 1}")
        b = self._beats[i]
        start = self._now
        self.add_sound(b["file"])
        yield SimpleNamespace(duration=b["duration"], index=i)
        used = self._now - start
        if used > b["duration"] + 2.5:
            self._issues.append(
                f"Beat {i}: the animations last {used:.1f}s but the voice only {b['duration']:.1f}s"
            )
        left = b["duration"] + GAP - used
        if left > 1 / config.frame_rate:
            self.wait(left)
        self._timings.append({"start": start, "end": start + b["duration"]})
        self._check_layout(i)
        self._next += 1

    def tear_down(self):
        super().tear_down()
        if self._next != len(self._beats):
            raise RuntimeError(
                f"Beats {list(range(self._next, len(self._beats)))} were never used"
            )
        with open(os.environ["STUDIO_REPORT"], "w") as f:
            json.dump({"timings": self._timings, "issues": self._issues}, f)

    def heading(self, text):
        t = Text(text, font_size=40, weight=BOLD)
        if t.width > 12.4:
            t.scale_to_fit_width(12.4)
        self._heading = t.to_edge(UP, buff=0.45)
        return t

    def _others(self, zone=None, keep=()):
        """What is on screen in a zone (or anywhere), apart from the heading."""
        family = {id(m) for k in (*keep, getattr(self, "_heading", None)) if k for m in k.get_family()}
        out = []
        for m in list(self.mobjects):
            if id(m) in family or not m.family_members_with_points():
                continue
            if zone:
                cx, cy, w, h = _ZONES[zone]
                if (min(m.get_right()[0], cx + w / 2) - max(m.get_left()[0], cx - w / 2) < min(0.25, m.width * 0.4)
                        or min(m.get_top()[1], cy + h / 2) - max(m.get_bottom()[1], cy - h / 2) < min(0.1, m.height * 0.4)):
                    continue
            out.append(m)
        return out

    def show(self, zone, mobject, run_time=1.5):
        """Put a picture in a zone: fit it, fade out what was there, draw it."""
        self._ensure_heading()
        if zone == "bottom" and mobject.height * min(1, 13 / max(mobject.width, 1e-6)) > 1.4:
            # Too tall for the strip: use an empty side, or the whole frame.
            free = [z for z in ("right", "left") if not self._others(z, keep=(mobject,))]
            zone = "full" if len(free) != 1 else free[0]
        cx, cy, w, h = _ZONES[zone]
        s = min(w / max(mobject.width, 1e-6), h / max(mobject.height, 1e-6))
        if s < 1:
            mobject.scale(s)
        elif s > 1.7 and not isinstance(mobject, _LABELS):
            mobject.scale(min(s * 0.7, 1.6))
        mobject.move_to([cx, cy, 0])
        old = self._others(zone, keep=(mobject,))
        if old:
            for m in old:
                m.clear_updaters()
            self.play(*[FadeOut(m) for m in old], run_time=run_time * 0.25)
            run_time *= 0.75
        how = Write if isinstance(mobject, _LABELS) else Create
        self.play(how(mobject), run_time=run_time)
        return mobject

    def _ensure_heading(self):
        """Every scene keeps its title on screen, even if the code forgot it."""
        if not getattr(self, "_heading", None):
            with open(os.environ["STUDIO_FALLBACK"]) as f:
                self.heading(json.load(f)["title"])
        if not any(self._heading in m.get_family() for m in self.mobjects):
            self.play(FadeIn(self._heading), run_time=0.4)

    def clear_stage(self, run_time=0.5):
        """Fade out everything except the heading."""
        old = self._others()
        for m in old:
            m.clear_updaters()
        if old:
            self.play(*[FadeOut(m) for m in old], run_time=run_time)

    def fit(self, mobject, width=12, height=5.4):
        s = min(1, width / max(mobject.width, 1e-6), height / max(mobject.height, 1e-6))
        return mobject.scale(s)

    # -- layout check: text off the frame, or text on top of other text ------
    def _labels(self):
        out, stack = [], list(self.mobjects)
        while stack:
            m = stack.pop()
            if isinstance(m, _LABELS):
                seen = [
                    p for p in m.family_members_with_points()
                    if max(p.get_fill_opacity() or 0, p.get_stroke_opacity() or 0) > 0.15
                ]
                if seen:
                    box = VGroup(*seen)
                    name = getattr(m, "text", None) or getattr(m, "tex_string", None) or type(m).__name__
                    out.append((str(name)[:50], box.get_left()[0], box.get_right()[0],
                                box.get_bottom()[1], box.get_top()[1]))
            else:
                stack.extend(m.submobjects)
        return out

    def _is_text(self, name):
        stack = list(self.mobjects)
        while stack:
            m = stack.pop()
            if isinstance(m, (Text, MarkupText)) and str(getattr(m, "text", ""))[:50] == name:
                return True
            stack.extend(m.submobjects)
        return False

    def _boxes(self):
        out, stack = [], list(self.mobjects)
        while stack:
            m = stack.pop()
            if isinstance(m, _LABELS):
                continue
            if isinstance(m, Rectangle) and not isinstance(m, SurroundingRectangle) and m.width > 0.6 and m.height > 0.4:
                out.append(m)
            stack.extend(m.submobjects)
        return out

    def _check_layout(self, i):
        labels = self._labels()
        for name, x0, x1, y0, y1 in labels:
            if x0 < -7.05 or x1 > 7.05 or y0 < -3.95 or y1 > 3.95:
                self._issues.append(f"End of beat {i}: “{name}” runs off the edge of the frame")
            if "\\" in name and self._is_text(name):
                self._issues.append(f"End of beat {i}: Text(“{name}”) shows raw LaTeX. Use MathTex for maths")
            if y1 - y0 < 0.17 and x1 - x0 > 0.3:
                self._issues.append(f"End of beat {i}: “{name}” is too small to read")
        for m in self._boxes():
            bx0, bx1, by0, by1 = m.get_left()[0], m.get_right()[0], m.get_bottom()[1], m.get_top()[1]
            for name, x0, x1, y0, y1 in labels:
                w, h = min(x1, bx1) - max(x0, bx0), min(y1, by1) - max(y0, by0)
                if w > 0.08 and h > 0.05 and w * h < 0.85 * (x1 - x0) * (y1 - y0):
                    self._issues.append(f"End of beat {i}: “{name}” sits across the edge of a box")
        for a in range(len(labels)):
            for b in range(a):
                A, B = labels[a], labels[b]
                w = min(A[2], B[2]) - max(A[1], B[1])
                h = min(A[4], B[4]) - max(A[3], B[3])
                if w <= 0 or h <= 0:
                    continue
                small = min((A[2] - A[1]) * (A[4] - A[3]), (B[2] - B[1]) * (B[4] - B[3]))
                if small > 0 and w * h > 0.15 * small:
                    self._issues.append(f"End of beat {i}: “{A[0]}” overlaps “{B[0]}”")


class NarratedScene(_Narration, MovingCameraScene):
    def _check_layout(self, i):
        f = self.camera.frame  # only meaningful while the camera is at rest
        if abs(f.width - config.frame_width) < 0.1 and np.allclose(f.get_center(), 0, atol=0.05):
            super()._check_layout(i)


class NarratedScene3D(_Narration, ThreeDScene):
    def _check_layout(self, i):
        pass


__all__ = [n for n in dir(_manim) if not n.startswith("_")] + [
    "np", "BACKGROUND", "INK", "MUTED", "BLUE_A1", "AMBER", "CORAL", "MINT", "NarratedScene", "NarratedScene3D",
]
