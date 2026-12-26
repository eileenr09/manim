// Ready-made animations (renderer/templates.py). Claude only fills in blanks,
// which costs a fraction of writing the animation code for every scene.
const KINDS = ["graph", "circle", "trace", "points", "shade", "morph", "work", "equation", "note", "cards", "table",
  "machine", "mapping", "diagram", "numberline", "unitcircle", "triangle", "bars"];
const pic = {
  type: "object", additionalProperties: false, required: ["kind", "side", "text", "num"],
  properties: {
    kind: { type: "string", enum: KINDS }, side: { type: "string", enum: ["left", "right", "full"] },
    text: { type: "array", items: { type: "string" } }, num: { type: "array", items: { type: "number" } },
  },
};
export const PLAN = {
  type: "object", additionalProperties: false, required: ["steps"],
  properties: { steps: { type: "array", items: {
    type: "object", additionalProperties: false, required: ["step", "custom", "beats"],
    properties: { step: { type: "integer" }, custom: { type: "boolean" }, beats: { type: "array", items: { type: "array", items: pic } } },
  } } },
};

export const GUIDE = String.raw`You choose pictures for a narrated maths and science video from a set of ready-made animations. For every step, give one list of pictures per beat, in order, matching what the voice says at that moment.

A picture is {kind, side, text, num}. side is "left", "right" or "full". A new picture replaces what was on its side ("full" replaces everything); anything else stays on screen. An empty list keeps the current pictures. Use at most 2 pictures per beat.

In text, maths goes between $ signs in LaTeX ("$x^2$"); everything else is plain words. Functions to draw are NOT LaTeX: write them like "sqrt(x-1)+2", "3*sin(2*x)", "abs(x)", "exp(x)", "ln(x)", "x**2 if x < 1 else 3-x". Use 1000000 for infinity in num.

Pictures that start something new:
- graph: text [function, label, function, label...] up to 4 curves; num [xmin, xmax, ymin, ymax] (leave out ymin, ymax to fit automatically).
- circle: a circle on axes. text [label]; num [centre x, centre y, radius].
- work: lines of a worked solution written one after another. text [up to 6 lines].
- equation: one formula that turns into the next. text [2 to 5 forms].
- cards: 2 to 4 cards side by side. text [title, body, mark] for each, mark is "yes", "no" or "". Good for comparing and for recaps.
- table: text [cells, row by row, first row is the heading]; num [number of columns].
- machine: input goes through 1 to 3 boxes. text [input, name, rule, output, name, rule, output...], e.g. ["2","f","$x^2+1$","5"].
- mapping: arrows between two ovals. text [left title, right title, left items..., "->", right items...]; num [left index, right index, left index, right index...] from 0.
- diagram: boxes joined by arrows, laid out as a tree or a row. text [up to 9 short boxes]; num [from, to, from, to...] from 0.
- numberline: text [label for each interval]; num [min, max, then for each interval: from, to, 1 if the left end is included else 0, 1 if the right end is included else 0]. For a single point make from equal to.
- unitcircle: an angle sweeps round. text ["sin", "cos" or "both"]; num [start degrees, end degrees].
- triangle: right triangle. text [base label, height label, hypotenuse label, angle label]; num [base, height].
- bars: bar chart. text [labels]; num [values].

Pictures that add to the graph or circle already on that side:
- trace: something moves along the graph. text ["dot", "tangent", "guides" (dotted lines to both axes) or "vline" (a vertical line sweeping across)]; num [curve index from 0, from x, to x].
- points: text [labels]; num [x, y, x, y...].
- shade: text ["x", "y" or "area", label]; num [from, to]. "x" marks a stretch of the x axis (a domain), "y" of the y axis (a range), "area" the area under the first curve.
- morph: a curve changes shape, leaving a ghost. text [new function, new label]; num [curve index].
- note: a short line at the bottom, a key fact. text [up to 9 words].

Rules:
- Every step needs movement and a real picture; do not use only work, cards and notes. Vary the pictures across the video.
- Put a drawing on one side and the working on the other when both help.
- trace, points, shade and morph need a graph or circle shown earlier in the same step, on the same side. Every step starts with an empty screen.
- Keep text short: labels and formulas, never the narration. Check the maths, and check it agrees with the voice.
- Choose axis ranges that show the interesting part.
- Set custom to true, with an empty beats list, only when the step truly needs a drawing none of these can make, such as a real object, a physical set-up or a 3D shape. Aim for at most one step in six.`;

const NEEDS_GRAPH = new Set(["trace", "points", "shade", "morph"]);
const MIN_TEXT = { graph: 1, work: 1, equation: 1, cards: 2, table: 2, machine: 2, mapping: 5, diagram: 2, note: 1, morph: 1, trace: 1, shade: 1 };
const MIN_NUM = { bars: 1, shade: 2, points: 2, table: 1 };

// Returns the scene file for a step, or null when it needs a custom drawing.
export function sceneFrom(step, planned) {
  if (!planned || planned.custom || !Array.isArray(planned.beats) || !planned.beats.length) return null;
  const shown = new Set(); let drawn = 0;
  const beats = step.beats.map((_, i) => (planned.beats[i] ?? []).slice(0, 3).filter((p) => {
    if (!KINDS.includes(p.kind) || (p.text ?? []).length < (MIN_TEXT[p.kind] ?? 0) || (p.num ?? []).length < (MIN_NUM[p.kind] ?? 0)) return false;
    if (NEEDS_GRAPH.has(p.kind)) return shown.size > 0;
    if (p.kind === "note") return true;
    if (p.side === "full") shown.clear(); else { shown.delete(p.side); shown.delete("full"); }
    if (p.kind === "graph" || p.kind === "circle") shown.add(p.side);
    drawn++;
    return true;
  }));
  if (!drawn || !beats[0].length) return null;
  const literal = (v) => JSON.stringify(JSON.stringify(v));
  return `from templates import *\nimport json\n\nclass StepScene(TemplateScene):\n    title = json.loads(${literal(step.title)})\n    plan = json.loads(${literal(beats)})\n`;
}
