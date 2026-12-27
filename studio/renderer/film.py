"""Shots for film-style videos: AI footage, website screenshots and end cards.

The footage comes from a video model, which garbles lettering. So every word,
logo and web page is drawn here by Chrome and laid over the picture by FFmpeg.
"""

from __future__ import annotations

import html
import os
import shutil
import subprocess
import tempfile
import urllib.request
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
    text, sub, wide = html.escape(s["text"]), html.escape(s["sub"]), w > h
    base = h if wide else w
    a, b = style["accent"], style["accent2"]
    if s["look"] == "neon":
        f = size_for(s["text"], base, 0.115)
        return draw(f"""<div class=box><div class=t>{text}</div>{f'<div class=s>{sub}</div>' if sub else ''}</div>""", out, w, h, f"""
body{{display:grid;place-items:center;padding:0 {w * .07:.0f}px {h * .06:.0f}px}}
.box{{padding:{f * .55:.0f}px {f * .8:.0f}px;border:{max(3, f // 18)}px solid {a};border-radius:{f * .3:.0f}px;background:#0008;box-shadow:0 0 {f * .5:.0f}px {a}aa,inset 0 0 {f * .4:.0f}px {a}66;max-width:100%}}
.t{{font-size:{f}px;font-weight:800;line-height:1.12;text-shadow:0 0 {f * .12:.0f}px {a},0 0 {f * .45:.0f}px {a}}}
.s{{font-size:{f * .5:.0f}px;font-weight:600;margin-top:{f * .3:.0f}px;text-shadow:0 0 {f * .3:.0f}px {b}}}""")
    if s["look"] == "impact":
        f = size_for(s["text"], base, 0.24, 0.07)
        return draw(f"<div class=t>{text}</div>{f'<div class=s>{sub}</div>' if sub else ''}", out, w, h, f"""
body{{display:flex;flex-direction:column;justify-content:center;align-items:center;padding:0 {w * .05:.0f}px}}
.t{{font-size:{f}px;font-weight:900;font-style:italic;line-height:1;letter-spacing:-.02em;transform:rotate(-4deg);paint-order:stroke;-webkit-text-stroke:{f * .09:.0f}px #101018;filter:drop-shadow(0 0 {f * .2:.0f}px {a}) drop-shadow(0 {f * .05:.0f}px 0 {b})}}
.s{{font-size:{f * .28:.0f}px;font-weight:800;margin-top:{f * .3:.0f}px;padding:.3em .8em;background:#000b;border-radius:.3em}}""")
    f = size_for(s["text"], base, 0.082)
    return draw(f"<div class=t>{text}</div>{f'<div class=s>{sub}</div>' if sub else ''}", out, w, h, f"""
body{{padding:{h * (.07 if wide else .1):.0f}px {w * .07:.0f}px 0}}
.t{{font-size:{f}px;font-weight:800;line-height:1.16;paint-order:stroke;-webkit-text-stroke:{f * .14:.0f}px #000a;text-shadow:0 {f * .05:.0f}px {f * .3:.0f}px #000c}}
.s{{font-size:{f * .58:.0f}px;font-weight:600;margin-top:{f * .3:.0f}px;text-shadow:0 0 {f * .3:.0f}px #000,0 0 {f * .15:.0f}px #000}}""")


def arrive(look, t):
    """How a layer of words moves in: (fade filter, overlay position, when it starts)."""
    if look == "impact":
        at = round(t * 0.45, 2)
        return f"fade=in:st={at}:d=0.08:alpha=1", f"x='if(lt(t,{at}+0.35),12*sin(90*t)*(1-(t-{at})/0.35),0)':y='-H*0.05*max(0,1-(t-{at})/0.12)'"
    if look == "neon":
        return "fade=in:st=0.25:d=0.35:alpha=1", "x=0:y=0"
    return "fade=in:st=0:d=0.2:alpha=1", "x=0:y='-H*0.02*pow(max(0,1-t/0.3),2)'"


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
    f = size_for(title, base, 0.115)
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
    head = draw(f"<div>{html.escape(title)}</div>", d / "head.png", w, h, f"body{{padding:{top:.0f}px {w * .07:.0f}px 0}} div{{font-size:{f}px;font-weight:900;line-height:1.08;letter-spacing:-.02em;text-shadow:0 0 {f * .5:.0f}px {style['accent']}88}}")
    layers = [(head, 0.35)]
    if drawn:
        layers.insert(0, (drawn, 0.05))
    if s["sub"]:
        g = size_for(s["sub"], base, 0.055)
        layers.append((draw(f"<div>{html.escape(s['sub'])}</div>", d / "sub.png", w, h, f"body{{display:flex;justify-content:center;align-items:flex-end;padding:0 {w * .07:.0f}px {h * (.12 if w > h else .2):.0f}px}} div{{font-size:{g}px;font-weight:700;padding:.7em 1.4em;border:{max(2, g // 14)}px solid {style['accent']};border-radius:.6em;background:{style['accent']}22;box-shadow:0 0 {g}px {style['accent']}55}}"), 0.7))
    return back, streaks(style, d, w, h), layers


def capture(link, d, w, h):
    """The real page, as a phone shows it for tall videos and a laptop for wide ones."""
    req = urllib.request.Request(link, headers={"User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/140.0 Safari/537.36", "Accept": "text/html"})
    with urllib.request.urlopen(req, timeout=30):
        pass  # an error page would make a poor advert, so stop here when there is one
    cw, ch = (1280, 1800) if w > h else (540, 1700)
    return chrome(link, d / "page.png", cw, ch, scale=2, wait=9000)


# -- one shot ----------------------------------------------------------------
def shot(render, i, d):
    render.progress("animation", i, "drawing")
    s, m, state = render.steps[i], render.m, "done"
    h = 720 if m["resolution"] == "720" else 1080
    w, h = (h * 16 // 9, h) if m["shape"] == "16:9" else (h, h * 16 // 9)
    voice = d / "beat0.wav"
    spoken = seconds(voice) if voice.is_file() else 0
    t = round(max(float(s["seconds"]), spoken + 0.45), 2)
    inputs, graph, sound = [], [], None

    def still(p):
        inputs.extend(["-loop", "1", "-framerate", FPS, "-t", t, "-i", p])
        return sum(x == "-i" for x in inputs) - 1

    picture = None
    if s["kind"] == "film" and s["clip"]:
        clip = d / "clip.mp4"
        with clip.open("wb") as f:
            for n in range(s["clip"]["pieces"]):
                f.write(render.studio.call("GET", f"clip/{s['clip']['key']}/{n}"))
        inputs += ["-i", clip]
        graph.append(f"[0:v]scale={w}:{h}:force_original_aspect_ratio=increase:flags=lanczos,crop={w}:{h},fps={FPS},tpad=stop_mode=clone:stop_duration={t},trim=duration={t},setpts=PTS-STARTPTS,format=rgba[p0]")
        picture = "p0"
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
        for k, (p, at) in enumerate(layers):
            n = still(p)
            graph.append(f"[{n}:v]format=rgba,fade=in:st={at}:d=0.35:alpha=1[l{k}];[c{k}][l{k}]overlay=x=0:y='H*0.03*pow(max(0,1-max(0,t-{at})/0.5),3)':shortest=1[c{k + 1}]")
        picture = f"c{len(layers)}"
    elif s["text"] or s["sub"]:
        n = still(words({**s, "look": "caption"} if s["kind"] == "site" else s, m, d / "words.png", w, h))
        fade, where = arrive("caption" if s["kind"] == "site" else s["look"], t)
        graph.append(f"[{n}:v]format=rgba,{fade}[w];[{picture}][w]overlay={where}:shortest=1[pw]")
        picture = "pw"
    graph.append(f"[{picture}]trim=duration={t},format=yuv420p[v]")

    # Sound: the clip's own, turned down while the narrator speaks.
    tidy = "aresample=48000,aformat=channel_layouts=stereo"
    if sound is not None:
        graph.append(f"[0:a]{tidy},apad,atrim=duration={t},afade=in:d=0.05,afade=out:st={t - 0.15:.2f}:d=0.15,volume={0.28 if spoken else 0.9}[a0]")
    else:
        graph.append(f"anullsrc=r=48000:cl=stereo,atrim=duration={t}[a0]")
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
