"""Shots for film-style videos: AI footage, website screenshots and end cards.

The footage comes from a video model, which garbles lettering. So every word,
logo and web page is drawn here by Chrome and laid over the picture by FFmpeg.
"""

from __future__ import annotations

import array
import base64
import html
import math
import os
import random
import re
import shutil
import subprocess
import tempfile
import threading
import urllib.request
import wave
from pathlib import Path

FPS = 30
CHROME = os.environ.get("CHROME") or shutil.which("google-chrome") or shutil.which("chromium") or "google-chrome"
FONT = "Inter, 'Noto Sans CJK SC', 'DejaVu Sans', 'Noto Color Emoji', sans-serif"


def run(cmd, limit=600, **kw):
    p = subprocess.run([str(c) for c in cmd], capture_output=True, text=True, errors="replace", timeout=limit, **kw)
    if p.returncode:
        raise RuntimeError(f"{Path(str(cmd[0])).name} failed: {p.stderr[-300:]}")
    return p.stdout


def seconds(path):
    return float(run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", path]))


def has_sound(path):
    return bool(run(["ffprobe", "-v", "error", "-select_streams", "a", "-show_entries", "stream=index", "-of", "csv=p=0", path]).strip())


def mean_level(path):
    """Average level in dB."""
    p = subprocess.run(["ffmpeg", "-hide_banner", "-i", str(path), "-af", "volumedetect", "-f", "null", "-"], capture_output=True, text=True, timeout=60)
    found = re.search(r"mean_volume: (-?[\d.]+) dB", p.stderr)
    return float(found[1]) if found else -20.0


def chrome(url, out, w, h, scale=1, wait=2000):
    """A picture of a page. Chrome gets an empty environment: no tokens, no secrets."""
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as home:
        env = {"PATH": os.environ["PATH"], "HOME": home, "LANG": "C.UTF-8"}
        extra = os.environ.get("CHROME_FLAGS", "").split()
        run([CHROME, "--headless=new", f"--user-data-dir={home}/profile", "--no-first-run", "--disable-gpu", "--mute-audio",
             "--hide-scrollbars", "--default-background-color=00000000", f"--force-device-scale-factor={scale}",
             f"--window-size={w},{h}", f"--virtual-time-budget={wait}", *extra, f"--screenshot={out}", url], limit=90, env=env)
    if not Path(out).is_file():
        raise RuntimeError("Chrome took no picture")
    return out


def draw(body, out, w, h, css=""):
    page = Path(out).with_suffix(".html")
    page.write_text(f"""<!doctype html><meta charset="utf-8"><style>
*{{box-sizing:border-box;margin:0}} html,body{{width:{w}px;height:{h}px;overflow:hidden;background:transparent}}
body{{font-family:{FONT};color:#fff;text-align:center;overflow-wrap:break-word;text-wrap:balance}} {css}</style>{body}""")
    return chrome(page.as_uri(), out, w, h)


def size_for(text, w, biggest, smallest=0.034):
    """Letter size that suits the longest word and the amount of text."""
    longest = max((len(x) for x in text.split()), default=1)
    return round(max(w * smallest, min(w * biggest, w * 0.86 / (longest * 0.64), w * biggest * (22 / max(22, len(text))) ** 0.4)))


# -- words over a picture ----------------------------------------------------
def words(s, style, out, w, h):
    """The words of a shot, as pictures: [(on which beat, picture)]."""
    text, sub, wide = html.escape(s["text"]), html.escape(s["sub"]), w > h
    base = h if wide else w
    a, b = style["accent"], style["accent2"]
    if s["look"] == "neon":
        text, f = html.escape(bare(s["text"])), size_for(bare(s["text"]), base, 0.115)
        return [(0, draw(f"""<div class=box><div class=t>{text}</div>{f'<div class=s>{sub}</div>' if sub else ''}</div>""", out, w, h, f"""
body{{display:grid;place-items:center;padding:0 {w * .07:.0f}px {h * .06:.0f}px}}
.box{{padding:{f * .55:.0f}px {f * .8:.0f}px;border:{max(3, f // 18)}px solid {a};border-radius:{f * .3:.0f}px;background:#0008;box-shadow:0 0 {f * .5:.0f}px {a}aa,inset 0 0 {f * .4:.0f}px {a}66;max-width:100%}}
.t{{font-size:{f}px;font-weight:800;line-height:1.12;text-shadow:0 0 {f * .12:.0f}px {a},0 0 {f * .45:.0f}px {a}}}
.s{{font-size:{f * .5:.0f}px;font-weight:600;margin-top:{f * .3:.0f}px;text-shadow:0 0 {f * .3:.0f}px {b}}}"""))]
    if s["look"] == "serif":
        parts, plain = groups(s["text"]), bare(s["text"])
        f = round(min(base * 0.15, base * 0.84 / (max(len(x) for x in plain.split()) * 0.43)))
        where = "place-content:center" if s.get("place") == "middle" else f"padding-top:{h * .125:.0f}px;align-content:start"
        return [(on, draw("<div>" + " ".join(f"<span{'' if k == n else ' class=x'}>{serif(x)}</span>" for k, (_, x) in enumerate(parts)) + "</div>", Path(out).with_stem(f"{Path(out).stem}{n}"), w, h,
                f"{SERIF} body{{display:grid;justify-items:center;padding-inline:{w * .08:.0f}px;{where}}} .x{{visibility:hidden}} div{{font:400 {f}px/.98 Instrument,serif;letter-spacing:-.015em;text-shadow:0 0 {f * .1:.0f}px #000a,0 0 {f * .35:.0f}px #000b,0 2px 5px #0009}}"))
                for n, (on, _) in enumerate(parts)]
    parts, big = groups(s["text"]), s["look"] == "impact"
    f = size_for(bare(s["text"]), base * (0.86 if big else 0.96), 0.24 if big else 0.087, 0.07 if big else 0.034)
    # Slams sit above the middle: an app's buttons run down the right and its caption fills the bottom.
    where = f"display:flex;flex-direction:column;justify-content:center;align-items:center;padding:0 {w * .1:.0f}px {h * .12:.0f}px" if big else f"padding:{h * (.07 if wide else .085):.0f}px {w * .08:.0f}px 0"
    layers = []
    for n, (beat_, _) in enumerate(parts):
        # A pause of more than a beat also starts a new line.
        body = "".join(("<br>" if k and at - parts[k - 1][0] > 1 else " ") + f"<span{'' if k == n else ' class=x'}>{marked(x)}</span>" for k, (at, x) in enumerate(parts))
        body = f"<div class=t>{body}</div>" + (f"<div class='s{'' if n == len(parts) - 1 else ' x'}'>{sub}</div>" if sub else "")
        p = draw(body, Path(out).with_stem(f"{Path(out).stem}{n}"), w, h, f"body{{{where}}} .x{{visibility:hidden}} .t{{{letters(f, style)}{'transform:rotate(-4deg);' if big else ''}}} {inks(style)}"
                 f".s{{font-size:{f * (.28 if big else .5):.0f}px;font-weight:800;margin-top:{f * .3:.0f}px;text-shadow:0 0 {f * .2:.0f}px #000,0 0 {f * .1:.0f}px #000}}")
        layers.append((beat_, p))
    return layers


SERIF = "".join("@font-face{font-family:Instrument;font-style:%s;src:url(data:font/woff2;base64,%s)}" % (
    x, base64.b64encode((Path(__file__).parent / "fonts" / f"instrument-serif-latin-400-{x}.woff2").read_bytes()).decode()) for x in ("normal", "italic"))


def serif(text):
    return re.sub(r"\*([^*]+)\*", r"<i>\1</i>", html.escape(text))


def groups(text):
    """Words that arrive one after another: each "|" is one beat of the song."""
    return [(k, x.strip()) for k, x in enumerate(text.split("|")) if x.strip()] or [(0, "")]


def bare(text):
    return re.sub(r"[*~|]+", " ", text).strip()


def marked(text):
    """*word* takes the accent colour, ~word~ the colour of damage."""
    text = re.sub(r"\*([^*]+)\*", r"<b class=a>\1</b>", html.escape(text))
    return re.sub(r"~([^~]+)~", r"<b class=d>\1</b>", text)


HURT = "#ff4d3d"


def letters(f, style):
    """The one style every caption is set in: heavy, leaning, with a hard shadow like a damage number."""
    return (f"font-size:{f}px;font-weight:900;font-style:italic;line-height:1.06;letter-spacing:-.02em;paint-order:stroke;-webkit-text-stroke:{f * .15:.0f}px #0a0d10;"
            f"filter:drop-shadow({f * .035:.1f}px {f * .055:.1f}px 0 #0a0d10) drop-shadow(0 0 {f * .16:.0f}px #000a);")


def inks(style):
    return f"b{{font-weight:900}} .a{{color:{style['accent']}}} .d{{color:{HURT}}}"


def slam(at, beats, w):
    """(fade filter, overlay position) for words that drop in at one moment, then tremble on each blow."""
    fade = "null" if at <= 0 else f"fade=in:st={at:.3f}:d=0.05:alpha=1"
    drop = "0" if at <= 0 else f"-H*0.035*pow(max(0,1-max(0,t-{at:.3f})/0.1),2)"
    jolt = "+".join(f"gte(t,{x:.3f})*exp(-13*(t-{x:.3f}))" for x in beats) or "0"
    return fade, f"x='{w * 0.011:.1f}*sin(88*t)*({jolt})':y='{drop}+{w * 0.007:.1f}*cos(71*t)*({jolt})'"


# -- pictures ----------------------------------------------------------------
def backdrop(style, w, h):
    return f"background:radial-gradient(circle at 50% 38%,{style['accent']}38,transparent 60%),radial-gradient(circle at 85% 100%,{style['accent2']}40,transparent 55%),{style['background']}"


def streaks(style, d, w, h):
    """Faint falling lines that repeat every frame height, so they can scroll for ever."""
    lines = []
    for i in range(26):
        x, y, n = (i * 137 + 41) % w, (i * 389 + 97) % h, h * (0.06 + (i * 7 % 10) / 70)
        c = style["accent"] if i % 3 else style["accent2"]
        for top in (y - h, y, y + h):
            lines.append(f"<i style='left:{x}px;top:{top:.0f}px;height:{n:.0f}px;background:linear-gradient(transparent,{c})'></i>")
    return draw("".join(lines), d / "streaks.png", w, h * 2, f"i{{position:absolute;width:{max(2, w // 360)}px;opacity:.5;border-radius:9px}}")


def card(s, style, d, w, h):
    base, title = min(w, h), s["text"] or style["title"]
    f = size_for(max((x for _, x in groups(title)), key=len), base, 0.12)
    logo = style.get("logo") if s["kind"] == "card" else None
    drawn = None
    if logo:
        try:
            with urllib.request.urlopen(urllib.request.Request(logo, headers={"User-Agent": "Mozilla/5.0"}), timeout=20) as r:
                if not r.headers.get_content_type().startswith("image/"):
                    raise ValueError("not a picture")
                (d / "logo").write_bytes(r.read(4_000_000))
            side = round(base * 0.26)
            drawn = draw(f"<img src='logo'>", d / "logo.png", w, h, f"body{{padding-top:{h * (.12 if w > h else .24):.0f}px}} img{{width:{side}px;height:{side}px;object-fit:contain;border-radius:{side * .2:.0f}px;filter:drop-shadow(0 0 {side * .15:.0f}px {style['accent']}99)}}")
        except (OSError, ValueError, RuntimeError):
            drawn = None  # the words are enough
    top = h * ((.12 if w > h else .24) + (0 if drawn else .1)) + (base * .26 + base * .07 if drawn else 0)
    back = draw("", d / "back.png", w, h, f"body{{{backdrop(style, w, h)}}}")
    heads, subs = groups(title), groups(s["sub"]) if s["sub"] else []
    g = size_for(bare(s["sub"]).split(" ")[0] if len(subs) > 1 else bare(s["sub"]), base, 0.06) if subs else 0
    place = f"padding:{top:.0f}px {w * .08:.0f}px 0" if drawn else f"display:flex;flex-direction:column;justify-content:center;align-items:center;padding:0 {w * .1:.0f}px {h * .1:.0f}px"
    count, layers = len(heads) + len(subs), []
    for n in range(count):
        show = lambda k: "" if k == n else " x"  # noqa: E731
        body = "".join(f"<div class='h{show(k)}{' big' if k else ''}'>{marked(x)}</div>" for k, (_, x) in enumerate(heads))
        body += "".join(f"<div class='{'more' if k else 'pill'}{show(len(heads) + k)}'>{marked(x)}</div>" for k, (_, x) in enumerate(subs))
        art = draw(body, d / f"line{n}.png", w, h, f"body{{{place}}} .x{{visibility:hidden}} .h{{{letters(f, style)}}} .big{{font-size:{f * 1.45:.0f}px;margin-top:{f * .3:.0f}px}} {inks(style)}"
                   f".pill{{display:inline-block;margin-top:{f * .8:.0f}px;font-size:{g}px;font-weight:800;padding:.6em 1.2em;border:{max(2, g // 12)}px solid {style['accent']};border-radius:.6em;background:{style['background']}cc;box-shadow:0 0 {g}px {style['accent']}55}}"
                   f".more{{margin-top:{g * .7:.0f}px;font-size:{g * .85:.0f}px;font-weight:800}}")
        layers.append((heads[n][0] if n < len(heads) else heads[-1][0] + 1 + subs[n - len(heads)][0], art))
    if drawn:
        layers.insert(0, (0, drawn))
    return back, streaks(style, d, w, h), layers


def capture(link, d, w, h):
    """The real page, as a phone shows it for tall videos and a laptop for wide ones."""
    req = urllib.request.Request(link, headers={"User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/140.0 Safari/537.36", "Accept": "text/html"})
    with urllib.request.urlopen(req, timeout=30):
        pass  # an error page would make a poor advert, so stop here when there is one
    cw, ch = (1280, 1800) if w > h else (540, 1700)
    return chrome(link, d / "page.png", cw, ch, scale=2, wait=9000)


# -- rapid edits -------------------------------------------------------------
PAPERS = ["THE MORNING LANTERN", "EVENING COPPERPLATE", "THE HARBOUR ROOSTER", "NORTHERN TEAPOT", "THE WEEKLY UMBRELLA", "THE LATE EDITION, LATER",
          "THE QUIET TRUMPET", "OLD TOWN SEMAPHORE", "THE BRASS BUTTON", "THE SECOND OPINION"]
LINES = ["The meeting ended when the biscuits did.", "Nobody could say who had moved the ladder.", "A second kettle was brought in as a precaution.",
         "The committee agreed to agree at a later date.", "Several umbrellas remain unaccounted for.", "The crowd went home, then came back for its hats.",
         "Experts looked at the chart and nodded for some time.", "The clock was right, though not on purpose.", "A spokesperson pointed at a different spokesperson.",
         "The band played on, mostly in the same key.", "Everyone had seen it and nobody was looking.", "The report was short, and so was its author.",
         "Traffic was light, except where there were cars.", "The goose declined to comment.", "It was the third such Tuesday this week."]
BEFORE = ["The whole street called it", "They said it was", "Witnesses describe a", "It all comes down to", "Nobody expected", "The word on everyone's lips:", "Again and again,", "There it was in print:"]
AFTER = ["and the room went quiet", "before anyone sat down", "says a man with a ladder", "for the second time today", "as the lights came up", "and nobody argued", "in letters this tall", "until the very end"]


def clippings(phrase, d, w, h, count):
    """Invented newspaper cuttings. The phrase is in the same place on each one."""
    rnd, per, out = random.Random(phrase), 5, []
    f = round(min(h * 0.05, w * 0.74 / (max(6, len(phrase)) * 0.52)))
    mark = html.escape(phrase)
    for sheet in range(math.ceil(count / per)):
        pages = []
        for _ in range(per):
            face = rnd.choice(["'Liberation Serif',serif", "Georgia,'DejaVu Serif',serif", "'Liberation Serif',serif"])
            small, tint = f * rnd.uniform(0.36, 0.85), rnd.choice(["#f4f2ec", "#f1efe8", "#f5f4f1", "#f0eee2"])
            text = lambda n: " ".join(rnd.choice(LINES) for _ in range(n))  # noqa: E731
            style = f"font-weight:{rnd.choice([400, 700, 700])};font-style:{rnd.choice(['normal', 'normal', 'italic'])}"
            left, wide = rnd.uniform(-0.25, 0.08) * w, rnd.uniform(0.95, 1.4) * w
            gap = f * rnd.uniform(1.1, 2.6)
            pages.append(f"""<section style="background:radial-gradient(circle at 50% 50%,{tint} 45%,#cfccc2);font-family:{face}">
<p style="left:{left:.0f}px;width:{wide:.0f}px;bottom:{h / 2 + gap + f * 2.6:.0f}px;font-size:{small:.0f}px">{text(24)}</p>
<b style="bottom:{h / 2 + gap + f * 0.9:.0f}px;font-size:{f * .42:.0f}px">{rnd.choice(PAPERS)}</b><hr style="bottom:{h / 2 + gap:.0f}px;height:{rnd.choice([2, 2, 5])}px">
<div style="font-size:{f}px;{style}"><mark>{mark}<i style="right:100%;padding-right:.25em">{rnd.choice(BEFORE)}</i><i style="left:100%;padding-left:.25em">{rnd.choice(AFTER)}</i></mark></div>
<p style="left:{left:.0f}px;width:{wide:.0f}px;top:{h / 2 + gap:.0f}px;font-size:{small:.0f}px">{text(24)}</p></section>""")
        png = draw("".join(pages), d / f"sheet{sheet}.png", w, h * per, f"""body{{text-align:left;color:#1b1a18;text-wrap:wrap}} section{{position:relative;width:{w}px;height:{h}px;overflow:hidden}}
p{{position:absolute;line-height:1.55;color:#4b4944}} b{{position:absolute;left:0;width:100%;text-align:center;letter-spacing:.04em;font-family:Inter,sans-serif;color:#33312d}}
hr{{position:absolute;left:0;width:100%;border:0;background:#55524b}} div{{position:absolute;top:50%;left:50%;transform:translate(-50%,-50%);white-space:nowrap;line-height:1.2}}
mark{{position:relative;background:#f7e84a;color:#141310;padding:.04em .12em;border-radius:.08em}} i{{position:absolute;top:.04em;font-style:inherit}}""")
        for n in range(per):
            page = d / f"page{len(out)}.png"
            run(["ffmpeg", "-v", "error", "-y", "-i", png, "-vf", f"crop={w}:{h}:0:{n * h}", page])
            out.append(page)
    return out[:count]


WORDS_IN_CODE = re.compile(r"""(?P<c>\#.*|//.*)|(?P<s>"[^"]*"|'[^']*')|(?P<k>\b(?:def|return|for|while|if|elif|else|in|not|and|or|is|None|True|False|import|from|class|const|let|var|function|new|int|void|public|static)\b)|(?P<n>\b\d+\b)|(?P<f>\b\w+(?=\())""")


def coloured(line):
    out, at = [], 0
    for m in WORDS_IN_CODE.finditer(line):
        out += [html.escape(line[at:m.start()]), f"<u class={m.lastgroup}>{html.escape(m.group())}</u>"]
        at = m.end()
    return "".join(out) + html.escape(line[at:])


def blows(s, marks):
    """When punches land in a coding battle, and what the result says at each one. A
    longer shot lands one on every beat while its tests pass: 3/12, 6/12, up to 12/12."""
    n, tests = len(marks) - 1, re.match(r"(\d+)\s*/\s*(\d+)(.*)", s["sub"])
    if n < 6 or not tests:
        return [marks[max(1, round(n * 0.62))] if n > 1 else marks[-1] * 0.62], [s["sub"]]
    at = marks[max(2, round(n * 0.36)):n - 1]
    return at, [f"{round(int(tests[2]) * (k + 1) / len(at))}/{tests[2]}{tests[3]}" for k in range(len(at))]


def coding(s, style, d, w, h, t, lands, says):
    """The editor panel at every moment: code typing itself, the button, the result.
    Returns (listing of pictures for FFmpeg, when keys are pressed)."""
    hit = lands[0]
    lines, a = s["code"].split("\n"), style["accent"]
    total = sum(map(len, lines)) + len(lines)
    typed = max(4, min(34, round(hit * 0.86 * 11)))
    states = [(round(total * (k + 1) / typed), "") for k in range(typed)] + [(total, "down")] + [(total, x) for x in range(len(says))]
    f = min(w * 0.88 / ((max(28, max(map(len, lines))) + 5) * 0.61), h * 0.52 / (max(6, len(lines)) * 1.5))
    bar, label = f * 2, html.escape(s["text"])
    def panel(shown, mode):
        rows, left = [], shown
        for n, line in enumerate(lines):
            if left <= 0:
                break
            here, left = line[:left], left - len(line) - 1
            rows.append(f"<div><i>{n + 1}</i>{coloured(here)}{'<s></s>' if left <= 0 or n == len(lines) - 1 else ''}</div>")
        result = f"<em>{html.escape(says[mode])}</em>" if isinstance(mode, int) and says[mode] else ""
        return f"<section><main class=e><header><b style='background:#ff5f57'></b><b style='background:#febc2e'></b><b style='background:#28c840'></b><span>solution</span></header><pre>{''.join(rows)}</pre></main><p class='{'done' if isinstance(mode, int) else mode}'>{label}</p>{result}</section>"
    css = f"""body{{text-align:left}} section{{position:relative;width:{w}px;height:{h}px;overflow:hidden;background:radial-gradient(circle at 50% 100%,{a}30,transparent 60%),{style['background']}}}
.e{{position:absolute;left:4%;right:4%;top:4%;height:72%;background:#111824;border:2px solid {a};border-radius:{f * .5:.0f}px;box-shadow:0 0 {f:.0f}px {a}66;overflow:hidden}}
header{{height:{bar:.0f}px;background:#1d2636;display:flex;align-items:center;gap:{f * .35:.0f}px;padding:0 {f * .8:.0f}px}} header b{{width:{f * .55:.0f}px;height:{f * .55:.0f}px;border-radius:50%}} header span{{margin-left:{f * .5:.0f}px;font:600 {f * .8:.0f}px 'DejaVu Sans Mono',monospace;color:#cfe}}
pre{{font:{f:.1f}px/1.5 'DejaVu Sans Mono',monospace;padding:{f * .5:.0f}px 0;color:#e6edf6}} pre div{{white-space:pre;height:1.5em}} pre i{{display:inline-block;width:2.4em;padding-right:.9em;text-align:right;font-style:normal;color:#5c6b80}}
u{{text-decoration:none}} .k{{color:#5ab0ff}} .n{{color:#c6e377}} .s{{color:#f5b86b}} .c{{color:#6f7f94}} .f{{color:#59e0c8}} pre s{{display:inline-block;width:.12em;height:1.1em;background:{a};vertical-align:-.18em}}
p{{position:absolute;left:50%;bottom:5%;transform:translateX(-50%);height:14%;display:grid;place-items:center;padding:0 1.6em;font-size:{min(h * .062, w * .05):.0f}px;font-weight:800;white-space:nowrap;background:#1c4a5e;border:2px solid {a};border-radius:.5em;box-shadow:0 0 .6em {a}55}}
p.down,p.done{{background:{a};color:#04121a;box-shadow:0 0 2em {a};transform:translateX(-50%) scale(.95)}}
em{{position:absolute;left:50%;top:40%;transform:translate(-50%,-50%) rotate(-3deg);font-size:{min(h * .1, w * 1.5 / max(12, len(s['sub']))):.0f}px;font-weight:900;font-style:normal;white-space:nowrap;padding:.35em .7em;border-radius:.3em;background:#04121aee;color:#7dffb0;border:3px solid #7dffb0;box-shadow:0 0 1em #7dffb088}}"""
    pages, per = [], max(1, 14000 // h)
    for k in range(0, len(states), per):
        part = states[k:k + per]
        sheet = draw("".join(panel(*x) for x in part), d / f"code{k}.png", w, h * len(part), css)
        for n in range(len(part)):
            page = d / f"state{k + n}.png"
            run(["ffmpeg", "-v", "error", "-y", "-i", sheet, "-vf", f"crop={w}:{h}:0:{n * h}", page])
            pages.append(page)
    step = hit * 0.86 / typed
    long = [step] * typed + [hit * 0.14] + [b - a for a, b in zip(lands, [*lands[1:], t + 1])]
    listing = d / "states.txt"
    listing.write_text("".join(f"file '{p}'\nduration {x:.4f}\n" for p, x in zip(pages, long, strict=True)) + f"file '{pages[-1]}'\n")
    return listing, [k * step for k in range(typed)] + [hit * 0.86]


def health(style, d, w, h, name, foe):
    b = min(w, h * 1.4)
    row = lambda who, v, c, side: f"<div style='text-align:{side}'><span>{who}</span><b><i style='width:{v}%;background:{c};float:{side}'></i></b></div>"  # noqa: E731
    return draw(row("YOU", 82, "linear-gradient(#6fe36a,#2fa53a)", "left") + row("RIVAL", foe, "linear-gradient(#ff6a62,#c3262c)", "right"), d / name, w, h,
                f"body{{display:flex;gap:6%;padding:{h * .15:.0f}px 8% 0;background:linear-gradient(#000a,transparent 30%)}} div{{flex:1}} span{{font-size:{b * .036:.0f}px;font-weight:800;text-shadow:0 0 6px #000}} b{{display:block;height:{b * .032:.0f}px;margin-top:4px;border:2px solid #fff;background:#0009}} i{{height:100%}}")


def score(render, final, chapters, work):
    """Lay the uploaded song under the whole video. It is loudest where nobody talks."""
    m, song = render.m["music"], work / "song"
    if m.get("silent"):  # it only sets the timing
        return
    with song.open("wb") as f:
        for n in range(m["pieces"]):
            f.write(render.studio.call("GET", f"music/{n}"))
    t, cuts, lead = seconds(final), m.get("cuts") or [], m.get("lead")
    level = "1"
    for c, s in zip(chapters, render.steps, strict=True):
        loud = 0.4 if s["say"] else 1 if lead else 0.5 if s["kind"] == "film" and s.get("pace") != "rapid" else 0.75 if s["kind"] in ("film", "code") else 1
        level = f"if(gte(t,{c['at']}),{loud},{level})"
    booms, thuds, hush = [], [], []
    if lead:
        for i, s in enumerate(render.steps):
            at = sum(timing(render, k, work / f"step{k}")[0] for k in range(i))
            long, marks = timing(render, i, work / f"step{i}")
            if s.get("out") == "black" and i + 1 < len(render.steps):
                hush.append(at + long)
                booms.append(at + long)
            if s.get("out") == "flash" and i + 1 < len(render.steps):
                booms.append(at + long)
            if s["kind"] == "code":
                thuds += [at + x for x in blows(s, marks)[0]]
    quiet = "1" + "".join(f"-0.94*between(t,{x - 0.3:.3f},{x - 0.01:.3f})" for x in hush)
    out, graph = work / "scored.mp4", []
    if cuts:
        # Parts of the song, joined so the beat never breaks. Singers start a word just
        # before the bar, so each part comes in a moment early over the end of the last.
        early, at = 0.22, 0.0
        for k, (a, b) in enumerate(cuts):
            pre, last = (min(early, a) if k else 0), k == len(cuts) - 1
            end = a + max(b - a, t - at) if last else b + 0.35
            graph.append(f"[1:a]atrim={a - pre:.4f}:{end:.4f},asetpts=PTS-STARTPTS,aresample=48000,aformat=channel_layouts=stereo,afade=t=in:d=0.02"
                         + ("" if last else f",afade=t=out:st={b - a + pre:.4f}:d=0.35") + f",adelay={round((at - pre) * 48000)}S:all=1[c{k}]")
            at += b - a
        graph.append("".join(f"[c{k}]" for k in range(len(cuts))) + f"amix=inputs={len(cuts)}:normalize=0:duration=longest[song]")
    else:
        graph.append(f"[1:a]atrim=start={m['start']},asetpts=PTS-STARTPTS,aresample=48000,aformat=channel_layouts=stereo[song]")
    even = "volume=0.6" if lead else "loudnorm=I=-15:TP=-1.5:LRA=11"  # a song that leads keeps its own ups and downs
    # A film that ends on footage loops: the song stays up so the first beat follows on.
    tail = 0.03 if render.steps[-1]["kind"] == "film" and render.steps[-1].get("out") != "black" else 0.8
    graph.append(f"[song]{even},aresample=48000,asetnsamples=256,volume='({level})*({quiet})':eval=frame,apad,atrim=duration={t:.3f},afade=out:st={max(0, t - tail):.2f}:d={tail}[s]")
    extra = ""
    for k, (x, big) in enumerate([(x, True) for x in booms] + [(x, False) for x in thuds]):
        # A made-up impact: a falling bass note under a crack of noise.
        note = ("0.95*exp(-3.4*t)*sin(2*PI*(40*t+7*(1-exp(-16*t))))+0.4*exp(-26*t)*(random(0)*2-1)" if big
                else "0.42*exp(-12*t)*sin(2*PI*(58*t+5*(1-exp(-30*t))))+0.16*exp(-45*t)*(random(0)*2-1)")
        graph.append(f"aevalsrc='{note}':s=48000:d={1.4 if big else 0.35},aformat=channel_layouts=stereo,adelay={round(x * 48000)}S:all=1[b{k}]")
        extra += f"[b{k}]"
    graph.append(f"[0:a]asetnsamples=256,volume='{0.25 if lead else 1}*({quiet})':eval=frame[v];[v][s]{extra}amix=inputs={2 + len(booms) + len(thuds)}:normalize=0:duration=first,alimiter=limit=0.9[a]")
    run(["ffmpeg", "-v", "error", "-y", "-i", final, "-i", song, "-filter_complex", ";".join(graph),
         "-map", "0:v", "-map", "[a]", "-c:v", "copy", "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", out])
    out.replace(final)


TONE = {  # how each part sounds: the rival is lowered and stands in a big room
    "rival": ("asetrate=48000*0.9,aresample=48000,atempo=1.06,equalizer=f=110:t=q:w=1:g=4", "aecho=0.9:0.75:90|210:0.3|0.18"),
    "narrator": ("equalizer=f=120:t=q:w=1:g=3", "aecho=0.9:0.6:110:0.18"),
    "founder": ("highpass=f=85", "anull"),
    # As if recorded on a phone in a small room, not in a booth.
    "real": ("highpass=f=95,equalizer=f=250:t=q:w=1:g=1.5,equalizer=f=3000:t=q:w=1.4:g=1.5,lowpass=f=12500", "aecho=0.95:0.4:17|29:0.11|0.07"),
    "real2": ("highpass=f=95,equalizer=f=250:t=q:w=1:g=1.5,equalizer=f=3000:t=q:w=1.4:g=1.5,lowpass=f=12500", "aecho=0.95:0.4:17|29:0.11|0.07"),
    "real3": ("highpass=f=110,equalizer=f=300:t=q:w=1:g=2,equalizer=f=2600:t=q:w=1.2:g=2,lowpass=f=9500", "aecho=0.95:0.45:15|27|41:0.14|0.1|0.05"),
    # Lowered and doubled, the way a hidden witness is disguised.
    "anon": ("asetrate=48000*0.82,aresample=48000,atempo=1.21951,chorus=0.75:0.9:23|37:0.32|0.24:0.35|0.5:1.3|0.8,equalizer=f=180:t=q:w=1:g=2,equalizer=f=2600:t=q:w=1.2:g=4,highpass=f=80,lowpass=f=7500", "aecho=0.95:0.4:21:0.08"),
    "crew": ("highpass=f=130", "aecho=0.9:0.6:70:0.2"),
    "hero": ("highpass=f=90", "aecho=0.9:0.5:55:0.12"),
}


WHOLE = ("real", "real2", "real3", "anon")


def story(render, final, work):
    """Spoken lines behind the pictures. While somebody talks the song sounds as if it
    came from the next room, then opens up again."""
    todo, at0, beat = [], 0.0, 60 / (render.m.get("beat") or 120)
    for i, s in enumerate(render.steps):
        if s.get("spoken"):
            todo.append((at0 + float(s.get("lineAt") or 0) * beat, s["spoken"], s.get("who") or "hero"))
        at0 += timing(render, i, work / f"step{i}")[0]
    if not todo:
        return
    todo.sort()
    inputs, graph, mixed, away = [], [], [], []
    for n, (at, key, who) in enumerate(todo, 1):
        raw, wav = work / f"line-{key}.mp3", work / f"line{n}.wav"
        raw.write_bytes(render.studio.call("GET", f"audio/{key}"))
        voice, room = TONE.get(who, TONE["hero"])
        trim = "silenceremove=start_periods=1:start_threshold=-42dB:start_silence=0.02"
        run(["ffmpeg", "-v", "error", "-y", "-i", raw, "-af", f"aresample=48000,aformat=channel_layouts=mono,{trim},areverse,{trim},areverse,{voice}," +
             ("acompressor=threshold=0.16:ratio=1.8:attack=15:release=180" if who in WHOLE else "acompressor=threshold=0.1:ratio=3:attack=5:release=90:makeup=2"), "-ar", "48000", wav])
        # Lines are too short for a loudness meter, so match their average level instead.
        gain = max(-20, min(24, -16.5 - mean_level(wav)))
        # A line never talks over the next one: it is spoken a little faster if it must be.
        long, room_left = seconds(wav), (todo[n][0] if n < len(todo) else at0) - at - 0.08
        fast = min(1.35, max(1, long / max(0.3, room_left)))
        long /= fast
        graph.append(f"[{n}:a]volume={gain:.1f}dB,alimiter=limit=0.7,atempo={fast:.4f},atrim=duration={room_left + 0.05:.3f},{room},aformat=channel_layouts=stereo,adelay={round(at * 48000)}S:all=1[v{n}]")
        inputs += ["-i", wav]
        mixed.append(f"[v{n}]")
        end = at + min(long, room_left)
        away.append(f"min(clip((t-{at - 0.1:.3f})/0.1,0,1),clip(({end + 0.18:.3f}-t)/0.18,0,1))")
    gone = f"min(1,{'+'.join(away)})"
    out = work / "told.mp4"
    # Somebody who talks all the way through sits on top of the song instead of pushing it away.
    near, muffled = (0.62, 0.2) if any(who == "founder" or who in WHOLE for *_, who in todo) else (0.82, 0.6)
    if any(who in WHOLE for *_, who in todo):  # the quiet of a real room
        graph.append(f"anoisesrc=c=brown:a=0.012:r=48000,aformat=channel_layouts=stereo,atrim=duration={at0:.3f}[vroom]")
        mixed.append("[vroom]")
    graph.append(f"[0:a]asetnsamples=256,asplit[dry][far];[dry]volume='1-{near}*{gone}':eval=frame[near];"
                 f"[far]lowpass=f=420,volume='{muffled}*{gone}':eval=frame[next];"
                 f"[near][next]{''.join(mixed)}amix=inputs={len(mixed) + 2}:normalize=0:duration=first,alimiter=limit=0.92[a]")
    run(["ffmpeg", "-v", "error", "-y", "-i", final, *inputs, "-filter_complex", ";".join(graph),
         "-map", "0:v", "-map", "[a]", "-c:v", "copy", "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", out])
    out.replace(final)


def beat(path, t, hits, clicks=()):
    """A drum on every cut and a tick on every page, so an edit has a pulse without a song."""
    rate, rnd = 48000, random.Random(7)
    out = array.array("f", bytes(4 * round(t * rate)))
    def add(at, length, make):
        start = round(at * rate)
        for i in range(min(round(length * rate), len(out) - start)):
            out[start + i] += make(i / rate)
    for n, at in enumerate(hits):
        loud = 0.62 if n % 2 == 0 else 0.42
        add(at, 0.3, lambda x, a=loud: a * math.exp(-13 * x) * math.sin(2 * math.pi * (48 * x + 5 * (1 - math.exp(-28 * x)))))
    for at in clicks:
        add(at, 0.02, lambda x: 0.13 * math.exp(-260 * x) * rnd.uniform(-1, 1))
    with wave.open(str(path), "wb") as f:
        f.setparams((1, 2, rate, 0, "NONE", ""))
        f.writeframes(array.array("h", (round(32000 * max(-1, min(1, v))) for v in out)).tobytes())
    return path


_fetching = threading.Lock()


def phone(render, i, d, w, h, t, graph, inputs, still, picture):
    """The user's own footage on a phone that floats over the shot."""
    s, u = render.steps[i], min(w, h * 9 / 16)
    sw, sh, rim, gap = round(u * 0.56 / 2) * 2, round(u * 1.07 / 2) * 2, round(u * 0.024), round(u * 0.05)
    full, tall = sw + 2 * (rim + gap), sh + 2 * (rim + gap)
    body = draw("<div class=p></div><div class=n></div>", d / "phone.png", full, tall,
                f".p{{position:absolute;inset:{gap}px;border:{rim}px solid #0b0b0d;border-radius:{rim * 3.2:.0f}px;box-shadow:0 0 0 2px #55565c,0 {gap * .4:.0f}px {gap:.0f}px #000a}}"
                f".n{{position:absolute;left:50%;top:{gap + rim + sh * .014:.0f}px;width:{sw * .28:.0f}px;height:{sw * .075:.0f}px;border-radius:99px;background:#000;transform:translateX(-50%)}}")
    inputs += ["-ss", float(s.get("phoneFrom") or 0), "-i", fetch(render, s["phoneClip"], d)]
    a = sum(x == "-i" for x in inputs) - 1
    b = still(body)
    slide = "" if i and render.steps[i - 1].get("phoneClip") else "+H*0.7*pow(max(0,1-t/0.3),3)"
    graph.append(f"[{a}:v]scale={sw}:-2,pad={sw}:{sh}:0:oh-ih:color=0x150e0a,fps={FPS},tpad=stop_mode=clone:stop_duration={t},trim=duration={t},setpts=PTS-STARTPTS,format=rgba,pad={full}:{tall}:{rim + gap}:{rim + gap}:color=black@0[t0];"
                 f"[t0][{b}:v]overlay=shortest=1:format=auto,rotate=a='-0.035+0.018*sin(1.7*t+{i})':c=black@0:ow=iw:oh=ih[t1];"
                 f"[{picture}][t1]overlay=x='(W-w)/2+W*0.008*sin(1.3*t+{i})':y='H*0.5-h/2+H*0.005*cos(1.9*t){slide}':shortest=1[t2]")
    return "t2"


def fetch(render, clip, d):
    """One clip from the website. Rapid shots share clips, so each is fetched once."""
    path = d.parent / f"clip-{clip['key']}.mp4"
    with _fetching:
        if not path.is_file():
            part = path.with_suffix(".part")
            with part.open("wb") as f:
                for n in range(clip["pieces"]):
                    f.write(render.studio.call("GET", f"clip/{clip['key']}/{n}"))
            part.rename(path)
    return path


def timing(render, i, d):
    """How long shot i lasts, and when its beats fall. Every shot is a whole number
    of beats, counted from the start of the video, so cuts never drift off a song."""
    beat = 60 / (render.m.get("beat") or 120)

    def beats(n):
        voice = d.parent / f"step{n}" / "beat0.wav"
        spoken = seconds(voice) + 0.45 if voice.is_file() else 0
        return max(1, round(float(render.steps[n]["seconds"]) / beat), math.ceil(spoken / beat - 0.01))

    first, count = sum(beats(n) for n in range(i)), beats(i)
    marks = [round((first + k) * beat * FPS) for k in range(count + 1)]  # in whole frames
    return (marks[-1] - marks[0]) / FPS, [(m - marks[0]) / FPS for m in marks]


def played(render, i, d):
    """How many shots already used this shot's clip, and where in it this one starts.
    Shots that share a clip are spread over all of it, in order, and never overlap."""
    key = (render.steps[i]["clip"] or {}).get("key")
    use = [k for k, x in enumerate(render.steps) if x["clip"] and x["clip"]["key"] == key]
    long = {k: timing(render, k, d.parent / f"step{k}")[0] for k in use}
    n = sum(k < i for k in use)
    spare = seconds(fetch(render, render.steps[i]["clip"], d)) - 0.05 - sum(long.values()) if key else 0
    return n, sum(long[k] for k in use if k < i) + n * max(0, spare) / max(1, len(use) - 1)


def shared(render, i):
    key = (render.steps[i]["clip"] or {}).get("key")
    return sum(bool(x["clip"]) and x["clip"]["key"] == key for x in render.steps) > 1


def rapid(own, marks):
    """The list of cuts: (clip, where it starts, how long, zoom)."""
    n, cuts = len(marks) - 1, []
    CUT = marks[1]
    room = max(0, seconds(own) - CUT - 0.1)
    for k in range(n):
        long = marks[k + 1] - marks[k]
        # Forward through the clip, so the action builds and no moment comes back.
        cuts.append((own, round(room * k / max(1, n - 1), 3), round(long, 4), (1.0, 1.22, 1.08, 1.3)[k % 4]))
    return cuts


def zoomed(w, h, z, dx="0", dy="0"):
    """Zoom about the exact middle. (A crop after a changing scale keeps its first
    offsets, so it slides away from the middle.) Enlarged first, for smooth steps."""
    return (f"scale={w * 2}:{h * 2}:flags=bicubic,zoompan=z='max(1,{z})':x='(iw-iw/zoom)/2+({dx})*iw/zoom':y='(ih-ih/zoom)/2+({dy})*ih/zoom':d=1:s={w}x{h}:fps={FPS},setsar=1")


def pulse(render, i, d, marks, w, h, calm=False):
    """Something happens on every beat of a held shot: the bar's first beat punches in
    with a flash, the third shakes with a colour split, and the ones between jump to a
    closer framing and back. `calm` is for screens that must stay readable."""
    beat = 60 / (render.m.get("beat") or 120)
    first = round(sum(timing(render, k, d.parent / f"step{k}")[0] for k in range(i)) / beat)
    since, frame, kick, flash, shake, split = "it", "1", "0", [], "0", []
    short, end, way = len(marks) == 2, marks[-1], render.steps[i].get("out")
    if render.steps[i].get("pace") == "hold":  # the calm before a drop: one slow push in
        return zoomed(w, h, f"1+0.16*it/{end}") + leave(way, end, w)
    for k, at in enumerate(marks[:-1]):
        place = (first + k) % 4
        def then(new, old, at=at):
            return f"if(gte(it,{at:.3f}),{new},{old})"
        since = then(f"it-{at:.3f}", since)
        kick = then("0.05" if calm else "0.09" if short else ("0.17", "0.1", "0.13", "0.1")[place], kick)
        if not calm:
            frame = then("1.2" if place % 2 and k else "1.03", frame)
            shake = then("1" if place == 2 and not short else "0", shake)
        if place == 0 or not k:
            flash.append(f"{0.08 if calm else 0.2}*exp(-13*max(0,t-{at:.3f}))*gte(t,{at:.3f})")
        if place == 2 and not calm and not short:
            split.append(f"between(t,{at:.3f},{at + 0.1:.3f})")
    z = f"({frame})*(1+({kick})*exp(-9*({since})))"
    wave = f"({shake})*0.022*exp(-10*({since}))"
    aim = ("0", "0")
    if way == "flash":  # rush at the fists in the last moments, so the next shot's blow is this one landing
        rush = f"pow(min(1,max(0,(it-{end - 0.2:.3f})/0.2)),2)"
        z = f"({z})*(1+{1.1 if render.steps[i].get('own') else 0.5}*{rush})"
        aim = (f"0.08*zoom*{rush}", f"-0.16*zoom*{rush}") if render.steps[i].get("own") else aim
    if i and render.steps[i - 1].get("out") == "flash":  # and this is that blow: white, then settling back
        z = f"({z})*(1+0.2*exp(-11*it))"
        flash.append("0.85*exp(-24*t)")
    # The picture is a little larger than the frame while it shakes, so no edge shows.
    graph = zoomed(w, h, z, f"{wave}*sin(75*it)+{aim[0]}", f"{wave}*cos(61*it)+{aim[1]}")
    if flash:
        # A cut on the bar's first or third beat lands overexposed and settles in three frames.
        burst = "" if calm or first % 2 else ":contrast='1+0.9*exp(-14*t)'"
        graph += f",eq=brightness='{'+'.join(flash)}'{burst}:eval=frame"
    if split:
        graph += f",format=gbrp,rgbashift=rh={w // 80}:bh=-{w // 80}:enable='{'+'.join(split)}'"
    return graph + leave(way, end, w)


def leave(way, end, w):
    """The last frames of a shot: a whip-pan blur, a negative, or a dip to black."""
    if way == "whip":
        return "".join(f",gblur=sigma={round(w * s)}:sigmaV=0.3:steps=2:enable='gte(t,{end - n / FPS - 0.01:.3f})'" for n, s in ((4, 0.02), (2, 0.07)))
    if way == "negative":
        on = f"enable='gte(t,{end - 2 / FPS - 0.01:.3f})'"
        return f",format=gbrp,negate={on},hue=s=0:{on}"
    if way == "flash":
        return f",eq=brightness=0.45:contrast=1.4:enable='gte(t,{end - 1 / FPS - 0.01:.3f})'"
    if way == "black":
        return f",fade=out:st={end - 0.2:.3f}:d=0.13"
    return ""


# -- one shot ----------------------------------------------------------------
def shot(render, i, d):
    render.progress("animation", i, "drawing")
    s, m, state = render.steps[i], render.m, "done"
    h = 720 if m["resolution"] == "720" else 1080
    w, h = (h * 16 // 9, h) if m["shape"] == "16:9" else (h, h * 16 // 9)
    voice = d / "beat0.wav"
    spoken = seconds(voice) if voice.is_file() else 0
    t, marks = timing(render, i, d)
    hits = bool((m.get("music") or {}).get("lead")) and not spoken  # the song leads: mark every beat
    inputs, graph, sound, drums = [], [], None, None

    def still(p):
        inputs.extend(["-loop", "1", "-framerate", FPS, "-t", t, "-i", p])
        return sum(x == "-i" for x in inputs) - 1

    picture = None
    if s["kind"] == "headlines":
        pages, page = clippings(s["text"], d, w, h, 20), marks[1] / 4  # four pages to a beat
        n = max(1, round(t / page) - 4)  # the last page stays for a moment
        order = [pages[(k * 7) % len(pages)] for k in range(n)]
        listing = d / "pages.txt"
        listing.write_text("".join(f"file '{p}'\nduration {page}\n" for p in order) + f"file '{order[-1]}'\nduration 1\n")
        inputs += ["-f", "concat", "-safe", "0", "-i", listing]
        graph.append(f"[0:v]fps={FPS},tpad=stop_mode=clone:stop_duration={t},trim=duration={t},setpts=PTS-STARTPTS,{pulse(render, i, d, marks, w, h, calm=True) if hits else zoomed(w, h, f'1+0.1*it/{t}')},format=rgba[p0]")
        picture = "p0"
        drums = beat(d / "beat.wav", t, marks[:-1], [k * page for k in range(n)])
    elif s["kind"] == "code":
        lands, says = blows(s, marks)
        hit = lands[0]
        # Tall: the fight above, the editor below. Wide: side by side.
        (pw, ph, px, py), (cw, ch, cx) = ((w, round(h * 0.58 / 2) * 2, 0, h - round(h * 0.58 / 2) * 2), (w, h - round(h * 0.58 / 2) * 2, 0)) if w < h else ((w // 4 * 2, h, 0, 0), (w - w // 4 * 2, h, w // 4 * 2))
        listing, keys = coding(s, m, d, pw, ph, t, lands, says)
        others = sorted((k for k, x in enumerate(render.steps) if x["clip"] and x["kind"] == "film"), key=lambda k: (render.steps[k].get("pace") != "rapid", k > i, abs(k - i)))
        clip = s["clip"] or (render.steps[others[0]]["clip"] if others else None)
        if clip:
            fight = fetch(render, clip, d)
            # The end of the clip is the best part: let it play into the hit.
            # A clip that other shots use too carries on from where they stopped.
            last = max(0, seconds(fight) - t - 0.05)
            at = min(last, played(render, i, d)[1]) if s["clip"] and shared(render, i) else max(0, seconds(fight) - t - 0.2 - (i % 3) * 0.7)
            inputs += ["-ss", at, "-i", fight]
        else:
            inputs += ["-loop", "1", "-i", draw("", d / "back.png", cw, ch, f"body{{{backdrop(m, cw, ch)}}}")]
        # Every passed test jolts the fight, lights it green, and takes health from the rival.
        jab = ""
        if len(lands) > 1:
            jab = "," + zoomed(cw, ch, "1.02+" + "+".join(f"0.16*exp(-9*max(0,it-{x:.3f}))*gte(it,{x:.3f})" for x in lands)) + ",colorbalance=gm=0.35:gh=0.25:enable='" + "+".join(f"between(t,{x:.3f},{x + 0.1:.3f})" for x in lands) + "'"
        graph.append(f"[0:v]scale={cw}:{ch}:force_original_aspect_ratio=increase:flags=lanczos,crop={cw}:{ch}:(iw-ow)/2:(ih-oh)*0.42,setsar=1,fps={FPS},tpad=stop_mode=clone:stop_duration={t},trim=duration={t},setpts=PTS-STARTPTS{jab},pad={w}:{h}:{cx}:0[f0]")
        inputs += ["-f", "concat", "-safe", "0", "-i", listing]
        left = [100 - 94 * k / len(lands) for k in range(len(lands) + 1)] if len(lands) > 1 else [67, 6]
        bars = [still(health(m, d, cw, ch, f"hp{k}.png", v)) for k, v in enumerate(left)]
        graph.append(f"[1:v]fps={FPS},tpad=stop_mode=clone:stop_duration={t},trim=duration={t}[ed];[f0][ed]overlay={px}:{py}[h0]")
        for k, (b, a, z) in enumerate(zip(bars, [0, *lands], [*lands, t + 1])):
            graph.append(f"[h{k}][{b}:v]overlay={cx}:0:enable='gte(t,{a})*lt(t,{z})'[h{k + 1}]")
        glow = "+".join(f"{0.2 if len(lands) == 1 else 0.09}*exp(-11*max(0,t-{x}))*gte(t,{x})" for x in lands)
        caps = [x.strip() for x in str(s.get("cap") or "").split("|")][:2]
        if caps[0]:
            size = round(cw * 0.068)
            jolted = slam(0, lands, cw)[1].replace("x='", f"x='{cx}+")
            for k, x in enumerate(caps):
                art = draw(f"<div>{marked(x)}</div>", d / f"cap{k}.png", cw, ch, f"body{{display:flex;align-items:flex-end;justify-content:center;padding:0 {cw * .07:.0f}px {ch * .05:.0f}px}} div{{{letters(size, m)}}} {inks(m)}")
                n = still(art)
                when = f"gte(t,{lands[0] if k else 0})" + (f"*lt(t,{lands[0]})" if not k and len(caps) > 1 else "")
                graph.append(f"[h{len(bars) + k}][{n}:v]overlay={jolted}:enable='{when}'[h{len(bars) + k + 1}]")
        last = len(bars) + (len(caps) if caps[0] else 0)
        if len(lands) > 1:  # each passed test shows the damage it did
            for k, x in enumerate(lands):
                n = still(draw(f"<div>-{round(100 / len(lands))}</div>", d / f"hurt{k}.png", cw, ch, f"div{{position:absolute;left:{(52, 60, 46)[k % 3]}%;top:{(30, 36, 27)[k % 3]}%;{letters(round(cw * .15), m)}transform:rotate(-5deg);text-shadow:{cw * .008:.0f}px {cw * .011:.0f}px 0 {HURT}}}"))
                gone = min(x + 0.36, lands[k + 1] if k + 1 < len(lands) else t)
                graph.append(f"[h{last}][{n}:v]overlay=x={cx}:y='-H*0.09*min(1,max(0,t-{x:.3f})/0.36)':enable='gte(t,{x})*lt(t,{gone:.3f})'[h{last + 1}]")
                last += 1
        graph.append(f"[h{last}]eq=brightness='{glow}':eval=frame{',' + pulse(render, i, d, marks, w, h, calm=True) if hits else ''},format=rgba[p0]")
        picture = "p0"
        drums = beat(d / "beat.wav", t, lands, keys)
        if s["clip"] and has_sound(fight):
            sound = 0
    elif s["kind"] == "film" and s["clip"] and s.get("pace") == "rapid":
        own = fetch(render, s["clip"], d)
        cuts = rapid(own, marks)
        for k, (clip, at, long, zoom) in enumerate(cuts):
            inputs += ["-ss", at, "-t", long + 0.2, "-i", clip]
            graph.append(f"[{k}:v]scale={w}:{h}:force_original_aspect_ratio=increase,crop={w}:{h},setsar=1,fps={FPS},tpad=stop_mode=clone:stop_duration=1,trim=duration={long},setpts=PTS-STARTPTS,"
                         f"{zoomed(w, h, f'{zoom}+0.14*exp(-9*it)')},eq=brightness='0.22*exp(-16*t)':eval=frame,setsar=1[k{k}]")
        graph.append("".join(f"[k{k}]" for k in range(len(cuts))) + f"concat=n={len(cuts)}:v=1,format=rgba[p0]")
        picture = "p0"
        drums = beat(d / "beat.wav", t, marks[:-1])
        if has_sound(own):  # the clip's sound runs on underneath: chopping it up only crackles
            inputs += ["-i", own]
            sound = len(cuts)
    elif s["kind"] == "film" and s["clip"]:
        clip = fetch(render, s["clip"], d)
        # A quick shot joins its clip once things are moving, and lands with a small punch.
        quick = t < 1.3 and not spoken and s.get("engine") == "wan"
        uses, at = played(render, i, d)
        # Another shot from the same clip carries on where the last one stopped, framed closer.
        at = min(at, max(0, seconds(clip) - t - 0.05)) if uses else min(1.2, max(0, seconds(clip) - t - 0.1)) if quick else 0
        plain = s.get("pace") == "plain"  # like a phone video: no zooms, no flashes
        close, high = 1 if s.get("own") or plain else (1, 1.3, 1.15)[uses % 3], 0.4
        if s.get("from"):
            at = min(float(s["from"]), max(0, seconds(clip) - t - 0.05))
        if s.get("frame") == "top":
            close, high = 1.55, 0.02
        inputs += ["-ss", at, "-i", clip]
        punch = "" if plain else "," + pulse(render, i, d, marks, w, h, calm=bool(s.get("own")) or bool(i and render.steps[i - 1].get("out") == "flash")) if hits else "," + zoomed(w, h, "1+0.12*exp(-9*it)") if t < 1.3 else ""
        seen = "0:v"
        if s.get("blur"):  # a soft oval over the face, fixed to the footage so every zoom keeps it covered
            b = s["blur"]
            n = still(draw("<div></div>", d / "oval.png", w, h, f"div{{position:absolute;left:{(b['x'] - b['r'] * h / w * .8) * w:.0f}px;top:{(b['y'] - b['r']) * h:.0f}px;width:{b['r'] * h * 1.6:.0f}px;height:{b['r'] * h * 2:.0f}px;"
                           "background:radial-gradient(closest-side,#fff 72%,#fff0)}}"))
            graph.append(f"[0:v]scale={w}:{h}:force_original_aspect_ratio=increase:flags=lanczos,crop={w}:{h},setsar=1,fps={FPS},split[f0][f1];[f1]gblur=sigma={w * .045:.0f}:steps=3[f2];"
                         f"[{n}:v]format=rgba,alphaextract[f3];[f2][f3]alphamerge[f4];[f0][f4]overlay=shortest=1,format=yuv420p[f5]")
            seen = "f5"
        graph.append(f"[{seen}]scale={round(w * close / 2) * 2}:{round(h * close / 2) * 2}:force_original_aspect_ratio=increase:flags=lanczos,crop={w}:{h}:(iw-ow)/2:(ih-oh)*{high},setsar=1,fps={FPS},tpad=stop_mode=clone:stop_duration={t},trim=duration={t},setpts=PTS-STARTPTS{punch},format=rgba[p0]")
        picture = "p0"
        if s.get("lens") == "fisheye":
            n = still(draw("<div></div>", d / "lens.png", w, h, f"div{{position:absolute;inset:0;background:radial-gradient(circle {w * .84:.0f}px at 50% 47%,#0000 88%,#0c0608 100%)}}"))
            graph.append(f"[p0]lenscorrection=k1=-0.42:k2=-0.1:i=bilinear,scale={round(w * 1.0)}:{h},format=rgba[q0];[q0][{n}:v]overlay=shortest=1[q1]")
            picture = "q1"
        if s.get("phoneClip"):
            picture = phone(render, i, d, w, h, t, graph, inputs, still, picture)
        if has_sound(clip):
            sound = 0
    elif s["kind"] == "site":
        try:
            page = capture(s["link"], d, w, h)
            tall = w < h
            fw, fh, fx, fy = (0.86 * w, 0.62 * h, 0.07 * w, 0.25 * h) if tall else (0.62 * w, 0.74 * h, 0.19 * w, 0.2 * h)
            if not s["text"]:
                fy = (h - fh) / 2
            bar = round(min(w, h) * 0.055)
            fw, fh, fx, fy = (round(v / 2) * 2 for v in (fw, fh, fx, fy))
            r = round(bar * 0.5)
            hole = f"M{fx},{fy + bar} h{fw} v{fh - bar - r} a{r},{r} 0 0 1 -{r},{r} h-{fw - 2 * r} a{r},{r} 0 0 1 -{r},-{r} z"
            host = html.escape(s["link"].split("/")[2].removeprefix("www."))
            # A picture of the window with a hole in it: the page scrolls behind.
            frame = draw(f"""<div class=back></div><svg width={w} height={h}><path d="M{fx},{fy + bar} v-{bar - r} a{r},{r} 0 0 1 {r},-{r} h{fw - 2 * r} a{r},{r} 0 0 1 {r},{r} v{bar - r} z" fill="#20242d"/>
<g>{''.join(f'<circle cx="{fx + bar * (.55 + .42 * k):.0f}" cy="{fy + bar / 2}" r="{bar * .13:.1f}" fill="{c}"/>' for k, c in enumerate(('#ff5f57', '#febc2e', '#28c840')))}</g>
<text x="{fx + fw / 2}" y="{fy + bar * .66}" fill="#dfe5ee" font-size="{bar * .44:.0f}" font-weight="600" text-anchor="middle">{host}</text>
<path d="M{fx},{fy + r} a{r},{r} 0 0 1 {r},-{r} h{fw - 2 * r} a{r},{r} 0 0 1 {r},{r} v{fh - 2 * r} a{r},{r} 0 0 1 -{r},{r} h-{fw - 2 * r} a{r},{r} 0 0 1 -{r},-{r} z" fill="none" stroke="{m['accent']}" stroke-width="{max(2, w // 360)}"/></svg>""",
                         d / "frame.png", w, h, f".back{{position:absolute;inset:0;{backdrop(m, w, h)};clip-path:path(evenodd,'M0,0 H{w} V{h} H0 z {hole}')}} svg{{position:absolute;inset:0}}")
            a, b = still(page), still(frame)
            inner = fh - bar
            graph.append(f"[{a}:v]scale={fw}:-2:flags=lanczos,format=rgba[page];color=c=black:s={w}x{h}:r={FPS}:d={t},format=rgba[bg]")
            # Hold for a moment, then scroll smoothly to at most the end of the page.
            ease = f"(1-cos(PI*clip((t-0.6)/{max(0.5, t - 1.1)},0,1)))/2"
            graph.append(f"[bg][page]overlay=x={fx}:y='{fy + bar}-min(max(0,h-{inner}),{round(inner * 0.9)})*{ease}':shortest=1[scr];[scr][{b}:v]overlay=0:0:shortest=1[p0]")
            picture = "p0"
        except (OSError, RuntimeError, subprocess.TimeoutExpired):
            state, inputs, graph = "simplified", [], []
    if not picture:
        if s["kind"] != "card":
            state = "simplified"
            if s["kind"] == "site":
                s = {**s, "text": s["text"] or s["link"].split("/")[2].removeprefix("www.")}
        back, lines, layers = card(s, m, d, w, h)
        a, b = still(back), still(lines)
        graph.append(f"[{a}:v][{b}:v]overlay=x=0:y='-H+mod(t*H/9,H)':shortest=1[c0]")
        for k, (on, p) in enumerate(layers):
            n = still(p)
            at = marks[min(on, len(marks) - 1)] if hits else (0.05 if on < 0 else 0.35 + 0.35 * on)
            if hits:
                fade, where = slam(at, marks[:-1], w)
                graph.append(f"[{n}:v]format=rgba,{fade}[l{k}];[c{k}][l{k}]overlay={where}:shortest=1[c{k + 1}]")
                continue
            graph.append(f"[{n}:v]format=rgba,fade=in:st={at}:d=0.35:alpha=1[l{k}];[c{k}][l{k}]overlay=x=0:y='H*0.03*pow(max(0,1-max(0,t-{at})/0.5),3)':shortest=1[c{k + 1}]")
        picture = f"c{len(layers)}"
        if hits:
            graph.append(f"[{picture}]{pulse(render, i, d, marks, w, h, calm=True)}[cp]")
            picture = "cp"
    elif s["kind"] not in ("headlines", "code") and (s["text"] or s["sub"]):
        look = "caption" if s["kind"] == "site" else s["look"]
        for k, (on, art) in enumerate(words({**s, "look": look}, m, d / "words.png", w, h)):
            n = still(art)
            if look == "serif":
                at = marks[min(on, len(marks) - 1)] if hits else on * 0.42
                fade, where = f"fade=in:st={at:.3f}:d=0.07:alpha=1" if at else "null", "x=0:y=0"
            elif look == "neon":
                fade, where = "fade=in:st=0.25:d=0.35:alpha=1", "x=0:y=0"
            else:
                # Given beats, words arrive on them. A slam waits for the middle of a longer shot.
                step = marks if hits else [x * 0.42 for x in range(len(marks) + 9)]
                late = min(range(1, len(marks) - 1), key=lambda x: abs(marks[x] - t * 0.5)) if hits and look == "impact" and len(marks) > 4 else 0
                at = min(step[min(on + late, len(step) - 1)], max(0, t - 0.3))
                fade, where = slam(at, marks[:-1] if hits else [at], w)
            graph.append(f"[{n}:v]format=rgba,{fade}[w{k}];[{picture}][w{k}]overlay={where}:shortest=1[pw{k}]")
            picture = f"pw{k}"
    graph.append(f"[{picture}]trim=duration={t},format=yuv420p[v]")

    # Sound: the clip's own, turned down while the narrator speaks.
    tidy = "aresample=48000,aformat=channel_layouts=stereo"
    if sound is not None and not s.get("mute"):
        graph.append(f"[{sound}:a]{tidy},apad,atrim=duration={t},afade=in:d=0.05,afade=out:st={t - 0.15:.2f}:d=0.15,volume={0.28 if spoken else 0.9}[a0]")
    else:
        graph.append(f"anullsrc=r=48000:cl=stereo,atrim=duration={t}[a0]")
    if drums and (m.get("drums", True) or s["kind"] == "code") and not s.get("mute"):
        inputs += ["-i", drums]
        n = sum(x == "-i" for x in inputs) - 1
        graph[-1] = graph[-1].removesuffix("[a0]") + "[a9]"
        graph.append(f"[{n}:a]{tidy},volume={0.4 if spoken else 1},apad,atrim=duration={t}[b0];[a9][b0]amix=inputs=2:normalize=0:duration=first,alimiter=limit=0.95[a0]")
    if spoken:
        inputs += ["-i", voice]
        n = sum(x == "-i" for x in inputs) - 1
        graph.append(f"[{n}:a]{tidy},adelay=150:all=1,apad,atrim=duration={t}[a1];[a0][a1]amix=inputs=2:normalize=0:duration=first[a]")
    else:
        graph.append("[a0]anull[a]")
    out = d / "shot.mp4"
    run(["ffmpeg", "-v", "error", "-y", *inputs, "-filter_complex", ";".join(graph), "-map", "[v]", "-map", "[a]", "-t", t, "-r", FPS,
         "-c:v", "libx264", "-preset", "medium", "-crf", "18", "-pix_fmt", "yuv420p", "-video_track_timescale", "15360", "-c:a", "aac", "-b:a", "192k", out], limit=900)
    render.progress("animation", i, state)
    return out, [{"start": 0.15, "end": 0.15 + spoken}] if spoken else []
