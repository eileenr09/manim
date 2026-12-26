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
        return t.to_edge(UP, buff=0.45)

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

    def _check_layout(self, i):
        labels = self._labels()
        for name, x0, x1, y0, y1 in labels:
            if x0 < -7.05 or x1 > 7.05 or y0 < -3.95 or y1 > 3.95:
                self._issues.append(f"End of beat {i}: “{name}” runs off the edge of the frame")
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
    "np", "INK", "MUTED", "BLUE_A1", "AMBER", "CORAL", "MINT", "NarratedScene", "NarratedScene3D",
]
