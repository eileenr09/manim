"""Free built-in voices (Kokoro). Reads {voice, lines: [{text, out}]} from a file."""

import json
import sys

import numpy as np
import soundfile as sf
from kokoro_onnx import Kokoro

model, voices, job = sys.argv[1:]
with open(job) as f:
    job = json.load(f)
k = Kokoro(model, voices)
lang = "en-gb" if job["voice"].startswith("b") else "en-us"
for line in job["lines"]:
    audio, rate = k.create(line["text"], voice=job["voice"], speed=0.98, lang=lang)
    sf.write(line["out"], np.asarray(audio), rate)
