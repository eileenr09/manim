"""Runs in GitHub Actions: fetch a storyboard, voice it, render it, send it back.

The scene code is written by an AI, so it is treated as untrusted: it runs as
another user, with no network, no secrets in its environment and a time limit.
Nothing about the video is printed, because this repository's logs are public.
"""

from __future__ import annotations

import json
import os
import re
import shutil
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import film

HERE = Path(__file__).resolve().parent
WORK = Path(os.environ.get("STUDIO_WORK", "/tmp/studio-work"))
MANIM_PYTHON = os.environ.get("MANIM_PYTHON", sys.executable)
VOICE_PYTHON = os.environ.get("VOICE_PYTHON", sys.executable)
VOICE_MODEL = Path(os.environ.get("VOICE_MODEL", "/opt/voice"))
MAX_REPAIRS = 2
SCENE_LIMIT = 900  # seconds

FALLBACK = '''from narrated import *
import json, os

class StepScene(NarratedScene):
    """Used when an animation could not be fixed: the key lines, in step with the voice."""
    def construct(self):
        with open(os.environ["STUDIO_FALLBACK"]) as f:
            data = json.load(f)
        title = self.heading(data["title"])
        line = Line(LEFT * 2, RIGHT * 2, color=AMBER).next_to(title, DOWN, buff=0.25)
        body = None
        for i, say in enumerate(data["say"]):
            words, rows, row = say.split(), [], ""
            for w in words:
                if len(row) + len(w) > 44:
                    rows.append(row); row = ""
                row = (row + " " + w).strip()
            rows.append(row)
            new = self.fit(VGroup(*[Text(r, font_size=34) for r in rows]).arrange(DOWN, aligned_edge=LEFT, buff=0.28))
            with self.beat(i) as b:
                if i == 0:
                    self.play(Write(title), Create(line), run_time=min(1, b.duration * 0.25))
                if body is not None:
                    self.play(FadeOut(body), run_time=min(0.4, b.duration * 0.15))
                self.play(FadeIn(new, shift=UP * 0.2), run_time=min(0.8, b.duration * 0.3))
            body = new
'''


class Stopped(Exception):
    pass


class Studio:
    """The website, spoken to with GitHub's signed identity for this run."""

    def __init__(self):
        self.url = os.environ["STUDIO_URL"].rstrip("/")
        self.base = f"{self.url}/worker/{os.environ['JOB_ID']}/{os.environ['RENDER_ID']}"
        self._token, self._until, self._lock = None, 0, threading.Lock()

    def token(self):
        with self._lock:
            if time.time() > self._until:
                url = f"{os.environ['ACTIONS_ID_TOKEN_REQUEST_URL']}&audience={urllib.request.quote(self.url, safe='')}"
                req = urllib.request.Request(url, headers={
                    "Authorization": f"Bearer {os.environ['ACTIONS_ID_TOKEN_REQUEST_TOKEN']}"})
                with urllib.request.urlopen(req, timeout=30) as r:
                    self._token = json.load(r)["value"]
                self._until = time.time() + 180
            return self._token

    def call(self, method, path, body=None):
        raw = isinstance(body, bytes)
        data = body if raw or body is None else json.dumps(body).encode()
        attempt, give_up = 0, time.time() + 600
        while attempt < 5:
            req = urllib.request.Request(f"{self.base}/{path}", data=data, method=method, headers={
                "Authorization": f"Bearer {self.token()}", "User-Agent": "chapter-studio-render",
                "Content-Type": "application/octet-stream" if raw else "application/json"})
            try:
                with urllib.request.urlopen(req, timeout=60) as r:
                    return r.read()
            except urllib.error.HTTPError as e:
                if e.code == 409:
                    raise Stopped from None
                if e.code == 401 and time.time() < give_up:
                    time.sleep(20)  # Netlify's visitor password is on: wait in case it is turned off
                    continue
                if e.code == 401:
                    raise RuntimeError("Netlify is blocking this job. Set Production visibility to Public") from None
                if e.code < 500 and e.code != 429:
                    raise RuntimeError(f"The website answered {e.code}") from None
            except OSError:
                pass
            time.sleep(2 ** attempt)
            attempt += 1
        raise RuntimeError("The website could not be reached")

    def get(self, path):
        return json.loads(self.call("GET", path))


def run(cmd, **kw):
    return subprocess.run([str(c) for c in cmd], capture_output=True, text=True, **kw)


def media(*cmd):
    p = run(cmd)
    if p.returncode:
        raise RuntimeError(f"{cmd[0]} failed: {p.stderr[-300:]}")
    return p.stdout


def seconds(path):
    return float(media("ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", path))


class Render:
    def __init__(self, studio):
        self.studio = studio
        self.m = studio.get("manifest")
        self.steps = self.m["steps"]
        self.state = ["waiting"] * len(self.steps)
        self.lock = threading.Lock()

    def progress(self, stage, i=None, state=None):
        with self.lock:
            if i is not None:
                self.state[i] = state
            done = sum(s in ("done", "simplified") for s in self.state)
            self.studio.call("POST", "progress", {"stage": stage, "done": done, "steps": self.state})

    # -- voice ---------------------------------------------------------------
    def voice(self):
        self.progress("voice")
        lines = []
        for i, step in enumerate(self.steps):
            d = WORK / f"step{i}"
            d.mkdir(parents=True)
            for j, say in enumerate(step["say"]):
                src = d / f"raw{j}.audio"
                if step["audio"]:
                    src.write_bytes(self.studio.call("GET", f"audio/{step['audio'][j]}"))
                else:
                    src = d / f"raw{j}.wav"
                    lines.append({"text": say, "out": str(src)})
        if lines:
            job = WORK / "voice.json"
            job.write_text(json.dumps({"voice": self.m["voice"].split(":")[1], "lines": lines}))
            p = run([VOICE_PYTHON, HERE / "speak.py", VOICE_MODEL / "kokoro-v1.0.int8.onnx",
                     VOICE_MODEL / "voices-v1.0.bin", job])
            if p.returncode:
                raise RuntimeError("The built-in voice could not read the script")
        for i, step in enumerate(self.steps):
            d, beats = WORK / f"step{i}", []
            for j, say in enumerate(step["say"]):
                src = next(d.glob(f"raw{j}.*"))
                out = d / f"beat{j}.wav"
                media("ffmpeg", "-v", "error", "-y", "-i", src, "-ac", "1", "-ar", "48000", "-c:a", "pcm_s16le", out)
                src.unlink()
                beats.append({"file": str(out), "duration": seconds(out)})
            (d / "beats.json").write_text(json.dumps(beats))
            (d / "fallback.json").write_text(json.dumps({"title": step["title"], "say": step["say"]}))

    # -- pictures ------------------------------------------------------------
    def attempt(self, i, code, n):
        """Render one version of a scene. Returns (video, timings, problem)."""
        d = WORK / f"step{i}"
        out = d / f"try{n}"
        out.mkdir()
        for lib in ("narrated.py", "templates.py"):
            shutil.copy(HERE / lib, out / lib)
        (out / "scene.py").write_text(code)
        out.chmod(0o777)
        h = 720 if self.m["resolution"] == "720" else 1080
        env = {
            "PATH": os.environ["PATH"], "HOME": str(out), "LANG": "C.UTF-8", "PYTHONPATH": str(out),
            "STUDIO_BEATS": str(d / "beats.json"), "STUDIO_FALLBACK": str(d / "fallback.json"),
            "STUDIO_REPORT": str(out / "report.json"), "OMP_NUM_THREADS": "1",
        }
        sudo = [] if os.geteuid() == 0 else ["sudo", "-n"]
        cmd = [*sudo, "timeout", "-k", "5", SCENE_LIMIT,
               "unshare", "--net", "--pid", "--fork", "--kill-child", "--mount-proc",
               "setpriv", "--reuid=nobody", "--regid=nogroup", "--clear-groups", "--no-new-privs",
               "env", "-i", *[f"{k}={v}" for k, v in env.items()],
               MANIM_PYTHON, "-m", "manim", "render", "scene.py", "StepScene",
               "-r", f"{h * 16 // 9},{h}", "--fps", "30", "--media_dir", out / "media",
               "--progress_bar", "none", "-v", "ERROR"]
        p = run(cmd, cwd=out)
        report = out / "report.json"
        found = [v for v in (out / "media").glob("videos/**/StepScene.mp4") if not v.is_symlink()]
        if p.returncode == 124:
            return None, None, f"Rendering took longer than {SCENE_LIMIT // 60} minutes. Make the scene much simpler."
        if p.returncode or not found or not report.is_file():
            text = re.sub(r"\x1b\[[0-9;]*m", "", p.stdout + p.stderr)
            return None, None, "Manim stopped with this error:\n" + text[-5000:]
        r = json.loads(report.read_text())
        return found[0], r["timings"], "\n".join(dict.fromkeys(r["issues"]))

    def repair(self, i, attempt, problem):
        self.studio.call("POST", f"repair/{i}", {"attempt": attempt, "problem": problem})
        for _ in range(270):
            time.sleep(5)
            r = self.studio.get(f"repair/{i}")
            if r.get("attempt") == attempt:
                return None if r.get("failed") else r["code"]
        return None

    def scene(self, i):
        if self.m.get("kind") == "film":
            return film.shot(self, i, WORK / f"step{i}")
        code, best = self.steps[i]["code"], None
        self.progress("animation", i, "drawing")
        repairs = self.m.get("repairs", MAX_REPAIRS)
        for n in range(repairs + 1):
            video, timings, problem = self.attempt(i, code, n)
            if video and (best is None or problem.count("\n") + bool(problem) < best[2]):
                best = (video, timings, problem.count("\n") + bool(problem))
            if not problem:
                break
            # A scene that runs but has a small layout flaw gets one try, not two.
            if n == repairs or (best and n >= (3 if repairs > 2 else 1)):
                break
            self.progress("animation", i, "fixing")
            code = self.repair(i, n + 1, problem)
            if not code:
                break
        state = "done"
        if best is None:
            state = "simplified"
            video, timings, problem = self.attempt(i, FALLBACK, 99)
            if not video:
                raise RuntimeError(f"Step {i + 1} could not be rendered")
            best = (video, timings, 0)
        self.progress("animation", i, state)
        return best[:2]

    # -- put together --------------------------------------------------------
    def assemble(self, scenes):
        self.progress("joining")
        parts, chapters, cues, at = [], [], [], 0.0
        for i, (video, timings) in enumerate(scenes):
            part = WORK / f"part{i}.mov"
            media("ffmpeg", "-v", "error", "-y", "-i", video, "-map", "0:v", "-map", "0:a", "-c:v", "copy",
                  "-af", "apad", "-c:a", "pcm_s16le", "-ar", "48000", "-ac", "2", "-shortest", part)
            parts.append(part)
            chapters.append({"title": self.steps[i]["title"], "at": round(at, 2), "simplified": self.state[i] == "simplified"})
            for t, say in zip(timings, self.steps[i]["say"], strict=True):
                cues += captions(at + t["start"], at + t["end"], say)
            at += seconds(part)
        listing = WORK / "parts.txt"
        listing.write_text("".join(f"file '{p}'\n" for p in parts))
        final = WORK / "final.mp4"
        media("ffmpeg", "-v", "error", "-y", "-f", "concat", "-safe", "0", "-i", listing, "-c:v", "copy",
              "-af", "loudnorm=I=-16:TP=-1.5:LRA=11", "-ar", "48000", "-c:a", "aac", "-b:a", "160k",
              "-movflags", "+faststart", final)
        if self.m.get("music"):
            film.score(self, final, chapters, WORK)
        if self.m.get("kind") == "film":
            film.shouts(self, final, WORK)
        return final, chapters, "WEBVTT\n\n" + "\n".join(cues)

    def upload(self, final, chapters, vtt):
        self.progress("uploading")
        size, n = final.stat().st_size, 0
        with final.open("rb") as f:
            while piece := f.read(self.m["chunk"]):
                self.studio.call("PUT", f"video/{n}", piece)
                n += 1
        self.studio.call("POST", "finish", {
            "size": size, "seconds": seconds(final), "chapters": chapters, "captions": vtt,
            "simplified": sum(s == "simplified" for s in self.state)})


def captions(start, end, text):
    """Split one beat into readable captions, timed by length."""
    words, rows, row = text.split(), [], ""
    width = len(text) / max(1, -(-len(text) // 74)) + 6  # even lengths, no stray last word
    for w in words:
        if row and len(row) + len(w) > width:
            rows.append(row)
            row = ""
        row = f"{row} {w}".strip()
    rows.append(row)
    total, out = sum(map(len, rows)), []
    for r in rows:
        stop = start + (end - start) * len(r) / total
        total, safe = total - len(r), r.replace("&", "&amp;").replace("<", "&lt;").replace("-->", "to")
        out.append(f"{stamp(start)} --> {stamp(stop)}\n{safe}\n")
        start = stop
    return out


def stamp(t):
    ms = round(t * 1000)
    return f"{ms // 3600000:02}:{ms // 60000 % 60:02}:{ms // 1000 % 60:02}.{ms % 1000:03}"


def main():
    studio = Studio()
    if sys.argv[1:] == ["report-failure"]:
        studio.call("POST", "fail", {"error": "The render job couldn't be set up on GitHub. Try again, or open the run in your fork's Actions tab."})
        return 0
    try:
        shutil.rmtree(WORK, ignore_errors=True)
        WORK.mkdir(parents=True)
        r = Render(studio)
        r.voice()
        r.progress("animation")
        with ThreadPoolExecutor(int(os.environ.get("STUDIO_PARALLEL", os.cpu_count() or 2))) as ex:
            scenes = list(ex.map(r.scene, range(len(r.steps))))
        r.upload(*r.assemble(scenes))
        print("Video finished.")
    except Stopped:
        print("This render was cancelled or replaced.")
    except Exception as e:  # noqa: BLE001
        print(f"Render failed ({type(e).__name__}). Details are on the website.")
        studio.call("POST", "fail", {"error": f"{e}"[:500]})
    return 0


if __name__ == "__main__":
    sys.exit(main())
