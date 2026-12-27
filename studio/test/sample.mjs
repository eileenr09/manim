// A short lesson and a short film used by the rehearsal.
const base = { engine: "same", code: "", pace: "normal", sub: "", look: "caption", say: "", link: "", show: "" };
export const film = {
  title: "Level up your code", summary: "A tired programmer presses Enter, and the code fights back.",
  background: "#0b1220", accent: "#2fe0d0", accent2: "#a45cff",
  steps: [
    { ...base, title: "The headlines", kind: "headlines", seconds: 2, text: "Born to Win" },
    { ...base, title: "The hook", kind: "film", seconds: 3, text: "POV: your code just landed a hit", show: "A tired young programmer in a dark hoodie presses a key, and teal light bursts from the keyboard across his astonished face." },
    { ...base, title: "The fight", kind: "film", pace: "rapid", seconds: 4, text: "K.O.", sub: "All tests passed", look: "impact", show: "Two armoured robots, one green and one red, fight in a dark arena as streams of teal light strike the red one." },
    { ...base, title: "The code", kind: "code", seconds: 3, text: "Run tests & attack", sub: "12/12 tests passed", code: "def solve(values):\n    best = 0\n    for v in values:\n        best = max(best, v)\n    return best" },
    { ...base, title: "The site", kind: "site", seconds: 3, text: "Real coding battles", link: "https://demo.example/" },
    { ...base, title: "End card", kind: "card", seconds: 3, text: "Level up your code", sub: "demo.example" },
  ],
};
// A hype edit: one bought shot kept (with its words changed), and many cheap new ones.
// A film shot kept, one that carries on with its clip twice more, two that share a new clip, and a coding screen on borrowed footage.
export const rework = { ...film, steps: [film.steps[0], { ...film.steps[1], show: "Changed wording that must not cost anything." },
  { ...film.steps[1], title: "More of it", seconds: 0.69, show: `footage of "${film.steps[1].title}"`, text: "" },
  { ...film.steps[1], title: "Falls", kind: "film", engine: "same", seconds: 1.38, show: "A robot falls to its knees, then rises.", text: "" },
  { ...film.steps[1], title: "Rises", kind: "film", engine: "same", seconds: 1.38, show: "footage of \"Falls\"", text: "GET UP", look: "impact" },
  { ...film.steps[1], title: "Run", kind: "code", seconds: 2.07, show: `footage of "${film.steps[1].title}"`, text: "Run tests & attack", sub: "12/12", code: "def f(x):\n    return x" },
  film.steps.at(-1)] };
export const shot = { ...film.steps[1], title: "A new hook", text: "One bug left", look: "neon" };
export const demoPage = `<!doctype html><title>Demo &amp; Co</title><meta name="description" content="Coding battles"><meta name="theme-color" content="#2fe0d0"><h1>Coding battles</h1><p>Fight with code.</p><script>ignored()</script>`;

export const board = {
  title: "What a derivative really measures",
  summary: "From average speed to the slope at a single instant, using the falling ball from the start of the chapter.",
  steps: [
    { title: "How fast, right now?", concept: "A curve has a different steepness at every point.", beats: [
      { say: "Drop a ball, and it falls faster and faster. But how fast is it going at one single instant?", show: "Heading, then axes with the curve y = x squared." },
      { say: "On a graph of distance against time, speed is steepness. And the steepness keeps changing as we move along the curve.", show: "A dot slides along the curve carrying its tangent line." } ] },
    { title: "Slope between two points", concept: "The difference quotient is an average rate.", beats: [
      { say: "Start with something we can measure: the slope between two points, a small step h apart.", show: "The difference quotient appears." },
      { say: "For x squared, expand the top and cancel. What is left is two x plus h.", show: "The formula transforms step by step." } ] },
    { title: "Let the gap shrink", concept: "The limit turns the average into an instant.", beats: [
      { say: "Now let h shrink toward zero. The second point slides into the first, and the line settles onto the curve.", show: "A secant line turning into the tangent." },
      { say: "At x equals one, the slope settles at exactly two.", show: "The slope readout reaches 2." } ] },
    { title: "What to remember", concept: "Recap.", beats: [
      { say: "So a derivative is a slope at a single point: the value that average slopes approach as the gap closes.", show: "Key line." } ] },
  ],
};
export const revised = { title: "A rewritten step", concept: "Rewritten on request.", beats: [{ say: "This step was rewritten the way you asked.", show: "A circle becomes a square." }] };

const one = String.raw`from narrated import *

class StepScene(NarratedScene):
    def construct(self):
        title = self.heading("How fast, right now?")
        axes = Axes(x_range=[0, 3, 1], y_range=[0, 9, 3], x_length=8, y_length=4.8, axis_config={"color": MUTED}).to_edge(DOWN, buff=0.7)
        names = axes.get_axis_labels(Text("time", font_size=26), Text("distance", font_size=26))
        curve = axes.plot(lambda x: x**2, x_range=[0, 2.9], color=BLUE_A1, stroke_width=6)
        with self.beat(0) as b:
            self.play(Write(title), run_time=b.duration * 0.2)
            self.play(Create(axes), FadeIn(names), run_time=b.duration * 0.25)
            self.play(Create(curve), run_time=b.duration * 0.4, rate_func=rate_functions.ease_in_quad)
        t = ValueTracker(0.4)
        dot = always_redraw(lambda: Dot(axes.c2p(t.get_value(), t.get_value() ** 2), color=AMBER, radius=0.11))
        def tangent():
            x = t.get_value()
            a, c = axes.c2p(x, x * x), axes.c2p(x + 0.1, x * x + 0.2 * x)
            d = (c - a) / np.linalg.norm(c - a)
            return Line(a - 1.4 * d, a + 1.4 * d, color=AMBER, stroke_width=5)
        line = always_redraw(tangent)
        with self.beat(1) as b:
            self.play(FadeIn(dot), Create(line), run_time=b.duration * 0.1)
            self.play(t.animate.set_value(2.4), run_time=b.duration * 0.55)
            self.play(t.animate.set_value(1), run_time=b.duration * 0.25)
`;
const two = (y) => String.raw`from narrated import *

class StepScene(NarratedScene):
    def construct(self):
        title = self.heading("Slope between two points")
        q = MathTex(r"\frac{f(x+h)-f(x)}{h}", font_size=60)
        with self.beat(0) as b:
            self.play(Write(title), run_time=b.duration * 0.2)
            self.play(Write(q), run_time=b.duration * 0.4)
        a = MathTex(r"\frac{(x+h)^2-x^2}{h}", font_size=60)
        c = MathTex(r"\frac{2xh+h^2}{h}", font_size=60)
        d = MathTex(r"2x", r"+", r"h", font_size=80)
        d[0].set_color(AMBER); d[2].set_color(BLUE_A1)
        note = Text("average slope", font_size=30, color=MUTED).shift(DOWN * ${y})
        with self.beat(1) as b:
            for m in (a, c, d):
                self.play(ReplacementTransform(q, m), run_time=b.duration * 0.22)
                q = m
            self.play(FadeIn(note), run_time=b.duration * 0.1)
`;
const three = (dot) => String.raw`from narrated import *

class StepScene(NarratedScene):
    def construct(self):
        title = self.heading("Let the gap shrink")
        axes = Axes(x_range=[0, 3, 1], y_range=[0, 7, 1], x_length=7, y_length=5, axis_config={"color": MUTED}).to_edge(DOWN, buff=0.6).to_edge(LEFT, buff=0.7)
        curve = axes.plot(lambda x: x**2, x_range=[0, 2.6], color=BLUE_A1, stroke_width=6)
        h = ValueTracker(1.4)
        p = ${dot}(axes.c2p(1, 1), color=AMBER, radius=0.11)
        q = always_redraw(lambda: Dot(axes.c2p(1 + h.get_value(), (1 + h.get_value()) ** 2), color=CORAL, radius=0.11))
        def secant():
            s = 2 + h.get_value()
            return Line(axes.c2p(0.55, 1 - 0.45 * s), axes.c2p(2.5, 1 + 1.5 * s), color=AMBER, stroke_width=5)
        line = always_redraw(secant)
        words = Text("slope =", font_size=40).move_to(RIGHT * 3.6)
        value = always_redraw(lambda: DecimalNumber(2 + h.get_value(), num_decimal_places=2, font_size=60, color=AMBER).next_to(words, RIGHT, buff=0.25))
        with self.beat(0) as b:
            self.play(Write(title), Create(axes), Create(curve), run_time=b.duration * 0.2)
            self.play(FadeIn(p), FadeIn(q), Create(line), FadeIn(words), FadeIn(value), run_time=b.duration * 0.15)
            self.play(h.animate.set_value(0.25), run_time=b.duration * 0.55)
        with self.beat(1) as b:
            self.play(h.animate.set_value(0), run_time=b.duration * 0.5)
            self.play(Indicate(value, color=MINT), run_time=b.duration * 0.3)
`;
export function scene(ask) {
  const fix = ask.includes("<problem>");
  if (ask.includes("How fast, right now?") && ask.includes("Scene title: How")) return one;
  if (ask.includes("Scene title: Slope")) return two(fix ? "1.6" : "0.2"); // first: label on top of the formula
  if (ask.includes("Scene title: Let the gap")) return three("Dot"); // first: crashes
  return "from narrated import *\n\nclass StepScene(NarratedScene):\n    def construct(self):\n        self.play(NoSuchThing())\n"; // never works
}

const p = (kind, side, text = [], num = []) => ({ kind, side, text, num });
export const plan = { steps: [
  { step: 1, custom: false, beats: [[p("graph", "full", ["x^2", "$y=x^2$"], [0, 3])], [p("trace", "full", ["tangent"], [0, 0.4, 2.4])]] },
  { step: 2, custom: false, beats: [[p("equation", "full", ["$\\frac{f(x+h)-f(x)}{h}$"])], [p("equation", "full", ["$\\frac{(x+h)^2-x^2}{h}$", "$\\frac{2xh+h^2}{h}$", "$2x+h$"])]] },
  { step: 3, custom: false, beats: [[p("graph", "full", ["sin(", "broken on purpose"], [0, 3])], []] },
  { step: 4, custom: true, beats: [] },
] };
