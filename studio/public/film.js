// The pages for film-style videos: the form, and the shot list.
import { CAST, linesPrice, ENGINES, clipPrice, filmPrice, isFilmed, shotSeconds } from "/price.js";

const money = (d) => d < 0.995 ? `${Math.ceil(d * 100 - 1e-6)}\u00a2` : `$${d.toFixed(2)}`;
const KINDS = { film: "Film footage, made by AI", code: "Coding battle: editor and fight", headlines: "Newspaper headlines, flashing", site: "Your website, scrolling", card: "Card with logo and words" };
const PACES = { normal: "One unbroken shot", rapid: "Rapid cuts, on a beat", hold: "Slow build, no beat effects" };
const OUTS = { cut: "Straight cut", whip: "Whip-pan blur", negative: "Negative flash", black: "Dip to black, before a drop", flash: "Rush in and flash, into a matching punch" };
const LOOKS = { caption: "Bold caption at the top", neon: "Glowing sign in the middle", impact: "Slams in halfway", serif: "Elegant serif, word by word" };

export const lengthOf = (shots) => shots.reduce((n, s) => n + shotSeconds(s), 0);
export const engineSelect = (h, id, value) => h("select", { id }, Object.entries(ENGINES).map(([k, e]) => h("option", { value: k, selected: k === value }, e.name)));
export const sizeSelect = (h, id, value) => h("select", { id }, h("option", { value: "720" }, "Standard (720p)"), h("option", { value: "1080", selected: value === "1080" }, "Full HD (1080p)"));
export const filmVoices = (h, id, voices, value) => h("select", { id }, h("option", { value: "none" }, "No narrator"), voices.map((v) => h("option", { value: v.id, selected: v.id === value }, v.name)));

export function filmForm({ h, api, busyButton, voices, film }) {
  const prompt = h("textarea", { id: "fprompt", rows: 6, maxLength: 6000, placeholder: "A 15-second ad for my coding game. Start with a tired programmer at night who presses Enter, then robots fight powered by code, a K.O., and end with my logo and \u201cLevel up your code\u201d." });
  const links = h("textarea", { id: "flinks", rows: 2, placeholder: "codefighter.org" });
  const secs = h("input", { type: "number", id: "fsec", min: 6, max: 60, value: 15 });
  const shape = h("select", { id: "fshape" }, h("option", { value: "9:16" }, "Tall, for TikTok, Reels and Shorts"), h("option", { value: "16:9" }, "Wide, for YouTube and websites"));
  const engine = engineSelect(h, "feng", "ltx"), res = sizeSelect(h, "fres", "720"), voice = filmVoices(h, "fvoice", voices, "none");
  const price = h("p", { class: "soft small", role: "status", style: "margin-top:10px" });
  const guess = () => { // about two shots in three are film
    const n = Math.max(1, Math.round((Number(secs.value) || 15) / 4 * 0.67));
    price.textContent = `The film shots will cost roughly ${money(n * clipPrice(engine.value, res.value, { kind: "film", seconds: 4 }))}. You'll see the exact price with the plan, before anything is bought.`;
  };
  for (const e of [secs, engine, res]) e.addEventListener("input", guess);
  guess();
  const field = (id, label, el) => h("div", {}, h("label", { htmlFor: id }, label), el);
  return h("div", {},
    !film.ok && h("p", { class: "note" }, `You can plan a video now, but film shots need a fal account. ${film.detail}`),
    h("div", { class: "field" }, field("fprompt", "What should the video show?", prompt)),
    h("div", { class: "field" }, field("flinks", "Website links, one per line", links), h("p", { class: "soft small", style: "margin-top:6px" }, "Up to five. The video uses the facts, colours and logo it finds there, and can show the real pages.")),
    h("div", { class: "cols" }, field("fsec", "Length in seconds", secs), field("fshape", "Shape", shape), field("feng", "Film model", engine), field("fres", "Picture", res), field("fvoice", "Voice", voice)),
    h("div", { class: "field" }, busyButton("Plan the video", async () => {
      if (prompt.value.trim().length < 10) { prompt.focus(); throw new Error("Say what the video should show."); }
      const { id } = await api("POST", "jobs", { kind: "film", prompt: prompt.value, links: links.value.split(/[\s,]+/).filter(Boolean), seconds: Number(secs.value), shape: shape.value, engine: engine.value, resolution: res.value, voice: voice.value });
      location.hash = `#/video/${id}`;
    }), price));
}

// The fields of one shot. `changed` saves; `redraw` also shows other fields.
export function shotFields({ h, shot: s, i, job, working, changed, redraw }) {
  const box = (label, key, props = {}, tag = "input") => h("div", {}, h("label", { htmlFor: `s${i}-${key}` }, label),
    h(tag, { id: `s${i}-${key}`, value: s[key], disabled: working, oninput: (e) => { s[key] = props.type === "number" ? Number(e.target.value) : e.target.value; changed(); }, ...props }));
  const pick = (label, key, options, after) => h("div", {}, h("label", { htmlFor: `s${i}-${key}` }, label),
    h("select", { id: `s${i}-${key}`, disabled: working, onchange: (e) => { s[key] = e.target.value; after(); } }, Object.entries(options).map(([v, name]) => h("option", { value: v, selected: s[key] === v || v === "face" && !!s[key]?.r }, name))));
  const kinds = job.links.length ? KINDS : { film: KINDS.film, code: KINDS.code, headlines: KINDS.headlines, card: KINDS.card };
  return [
    h("div", { class: "cols shot" }, pick("Picture", "kind", kinds, () => { if (s.kind === "site") s.link ||= job.links[0]; redraw(); }), box("Seconds", "seconds", { type: "number", min: 0.3, max: 10, step: "any" }),
      s.kind === "site" && pick("Page", "link", Object.fromEntries(job.links.map((l) => [l, l.replace(/^https:\/\/|\/$/g, "")])), changed),
      isFilmed(s) && !s.own && pick("Film model", "engine", { same: "Same as the video", ...Object.fromEntries(Object.entries(ENGINES).map(([k, e]) => [k, e.name.split(":")[0]])) }, changed),
      s.kind === "film" && pick("Editing", "pace", PACES, changed),
      s.kind === "film" && box("Start this many seconds into the clip (0: automatic)", "from", { type: "number", min: 0, max: 9, step: "any" }),
      s.kind === "film" && pick("Face", "blur", { "": "As filmed", face: "Blurred out" }, changed),
      s.kind === "film" && pick("Framing", "frame", { full: "The whole picture", top: "Closer, on the top part" }, changed),
      s.kind === "film" && job.music?.lead && pick("Ends with", "out", OUTS, changed),
      s.kind === "film" && pick("Words appear as", "look", LOOKS, changed)),
    s.kind === "film" && ownClip({ h, shot: s, i, job, working, changed, redraw }),
    s.kind === "film" && !s.own && h("div", { class: "shot" }, box("What the film shows", "show", { maxLength: 3000, rows: 4 }, "textarea")),
    s.kind === "code" && h("div", { class: "shot" }, box("Code that types itself", "code", { maxLength: 800, rows: 7, class: "mono", spellcheck: false }, "textarea")),
    s.kind === "code" && h("div", { class: "shot" }, box("Words over the fight (after a | they change on the first hit)", "cap", { type: "text", maxLength: 90 })),
    s.kind === "code" && h("div", { class: "shot" }, box("New footage for the fight (leave empty to reuse your rapid film shot for free)", "show", { maxLength: 3000, rows: 2 }, "textarea")),
    h("div", { class: "cols shot" }, box({ code: "Button", card: "Headline", headlines: "Highlighted words, up to four" }[s.kind] ?? "Words on screen (| waits a beat, *word* in colour, ~word~ in red)", "text", { type: "text", maxLength: 90 }), s.kind !== "headlines" && box({ card: "Button or web address", code: "Result after the hit" }[s.kind] ?? "Smaller second line", "sub", { type: "text", maxLength: 90 })),
    h("div", { class: "shot" }, box("The narrator says", "say", { type: "text", maxLength: 400 })),
    job.music?.lead && h("div", { class: "cols shot" }, box("Story line spoken behind it", "line", { type: "text", maxLength: 120 }), pick("Who says it", "who", Object.fromEntries(Object.entries(CAST).map(([k, c]) => [k, c.name])), changed), box("From which beat of the shot (0 is the cut)", "lineAt", { type: "number", min: 0, max: 16, step: 0.5 })),
    isFilmed(s) && !working && h("label", { class: "check shot" }, h("input", { type: "checkbox", checked: Boolean(s.mute), onchange: (e) => { s.mute = e.target.checked; changed(); } }), "Leave out this clip's own sound"),
  ];
}

// Your own footage in place of a clip made by AI: a screen recording of a game, for example.
function ownClip({ h, shot: s, i, job, working, changed, redraw }) {
  const said = h("p", { class: "soft small", role: "status" }, s.own ? "This shot uses your own clip. It costs nothing." : "Free. MP4 or MOV, up to 60 MB, such as a screen recording.");
  const file = h("input", { type: "file", id: `s${i}-own`, accept: "video/mp4,video/quicktime,.mp4,.mov", disabled: working, onchange: async () => {
    const f = file.files[0]; if (!f) return;
    try {
      s.own = await sendClip(job.id, f, (p) => { said.textContent = `Uploading, ${p}%`; });
      await changed(); redraw();
    } catch (e) { said.textContent = e.message; } finally { file.value = ""; }
  } });
  return h("div", { class: "shot" }, h("label", { htmlFor: `s${i}-own` }, s.own ? "Swap your clip for another" : "Use your own clip instead"), file, said,
    s.own && !working && h("button", { type: "button", class: "plain danger", onclick: () => { s.own = ""; changed(); redraw(); } }, "Stop using my clip"));
}
export async function sendClip(id, file, progress = () => {}) {
  if (file.size > 60e6) throw new Error("Your own clips can be up to 60 MB each.");
  const key = [...crypto.getRandomValues(new Uint8Array(12))].map((b) => b.toString(16).padStart(2, "0")).join(""), size = 3 * 1024 * 1024, pieces = Math.ceil(file.size / size);
  for (let n = 0; n <= pieces; n++) {
    progress(Math.round(n / pieces * 100));
    const r = n < pieces ? await fetch(`/api/jobs/${id}/clip/${key}/${n}`, { method: "PUT", body: file.slice(n * size, (n + 1) * size) })
      : await fetch(`/api/jobs/${id}/clip/${key}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ pieces }) });
    if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error ?? "The upload was interrupted. Please try again.");
  }
  return key;
}

export const priceLine = (engine, res, shots) => {
  const n = shots.filter((s) => isFilmed(s) && !s.own).length;
  return n ? `Up to ${money(filmPrice(engine, res, shots) + linesPrice(shots))} at fal for ${n} film ${n === 1 ? "shot" : "shots"}. Shots you haven't changed since the last time are free.` : "Free: there are no film shots.";
};

export function reworkBox({ h, api, toast, job, save, refresh, beat }) {
  const box = h("textarea", { id: "rework", rows: 3, maxLength: 6000, placeholder: "Make it 24 short shots, every one different, cut to the song. Keep the clips I already have." });
  return h("section", { class: "step" }, h("div"), h("div", {}, h("h2", {}, h("label", { htmlFor: "rework", style: "font-weight:600;margin:0" }, "Change the whole edit")),
    h("p", { class: "soft small", style: "margin:4px 0 10px" }, "Rewrites the shot list and buys nothing. Film shots you keep are still free to use."), box,
    h("button", { type: "button", style: "margin-top:12px", onclick: async (e) => {
      if (!box.value.trim()) return box.focus();
      e.currentTarget.disabled = true; const b = e.currentTarget;
      try { await save(); await api("POST", `jobs/${job.id}/revise`, { whole: true, instruction: box.value, beat: Number(beat()) }); await refresh(); } catch (err) { b.disabled = false; toast(err.message); }
    } }, "Rework the edit")));
}

// Finds the speed of a song and where its beats fall, here in the browser: how
// suddenly the sound gets louder, compared with itself one beat later.
export async function findBeat(data) {
  const ctx = new OfflineAudioContext(1, 1, 22050), audio = await ctx.decodeAudioData(data);
  const x = audio.getChannelData(0), hop = 110, rate = audio.sampleRate / hop, n = Math.min(Math.floor(x.length / hop), Math.round(rate * 90));
  const rise = new Float32Array(n);
  // The whole sound, its sharp top end (hats) and its low end (kicks), each on its own.
  const raw = new Float32Array(n); let was = [0, 0, 0], slow = 0;
  for (let i = 0; i < n; i++) {
    let e = 0, f = 0, g = 0;
    for (let j = Math.max(1, i * hop); j < (i + 1) * hop; j++) { e += x[j] ** 2; f += 4 * (x[j] - x[j - 1]) ** 2; slow += 0.04 * (x[j] - slow); g += 2 * slow ** 2; }
    const now = [e, f, g].map((v) => Math.log1p(1000 * v / hop));
    raw[i] = i ? now.reduce((sum, v, k) => sum + Math.max(0, v - was[k]), 0) : 0; was = now;
  }
  const mean = raw.reduce((a, b) => a + b, 0) / n;
  for (let i = 0; i < n; i++) rise[i] = 0.5 * raw[i] + 0.25 * ((raw[i - 1] ?? 0) + (raw[i + 1] ?? 0)) - mean;
  const at = (lag) => { const k = Math.floor(lag), f = lag - k; let s = 0; for (let i = 0; i + k + 1 < n; i++) s += rise[i] * (rise[i + k] * (1 - f) + rise[i + k + 1] * f); return s / n; };
  let best = { score: -Infinity, bpm: 120 };
  for (let bpm = 80; bpm <= 170; bpm += 0.5) {
    const lag = 60 * rate / bpm, score = (at(lag) + at(2 * lag) + 1.5 * at(4 * lag) + at(8 * lag) + 0.5 * at(lag / 2) + 0.5 * at(lag / 4)) * Math.exp(-0.5 * (Math.log2(bpm / 125) / 0.6) ** 2);
    if (score > best.score) best = { score, bpm };
  }
  const bpm = Math.round(best.bpm), beat = 60 / bpm;
  let phase = 0, top = -Infinity;
  for (let p = 0; p < beat; p += 0.01) { let s = 0; for (let t = p; t * rate < n - 1; t += beat) s += rise[Math.round(t * rate)]; if (s > top) { top = s; phase = p; } }
  return { bpm, phase, length: audio.duration };
}

// "0:54.1-1:07.6, 1:21-1:34" as [from, to] pairs in seconds.
export function songParts(text) {
  const secs = (x) => x.trim().split(":").reduce((n, v) => n * 60 + Number(v), 0);
  return text.split(",").filter((x) => x.trim()).map((x) => {
    const [a, b] = x.split(/[-\u2013]/).map(secs);
    if (!(a >= 0 && b > a)) throw new Error("Write each part of the song as start-end, such as 0:54-1:07.");
    return [a, b];
  });
}

export function musicBox({ h, api, toast, job, working, refresh, save }) {
  const start = h("input", { type: "number", id: "mstart", min: 0, step: 0.1, value: 0, disabled: working });
  const parts = h("input", { type: "text", id: "mparts", placeholder: "0:54.1-1:07.6, 1:21-1:34", disabled: working }), lead = h("input", { type: "checkbox", disabled: working });
  const said = h("p", { class: "soft small", role: "status", style: "margin-top:8px" });
  const file = h("input", { type: "file", id: "mfile", accept: "audio/*,.mp3,.m4a,.wav", disabled: working, onchange: async () => {
    const f = file.files[0]; if (!f) return;
    try {
      if (f.size > 36e6) throw new Error("Music files can be up to 36 MB.");
      const cuts = songParts(parts.value);
      said.textContent = "Listening for the beat"; await save();
      const data = await f.arrayBuffer();
      let found; try { found = await findBeat(data.slice(0)); } catch { throw new Error("That file couldn't be read as music. Try an MP3 or WAV."); }
      // Begin exactly on a beat, so the first cut and the song line up.
      const beat = 60 / found.bpm, from = cuts.length ? cuts[0][0] : found.phase + Math.max(0, Math.ceil((Number(start.value) - found.phase) / beat - 0.01)) * beat;
      if (from > found.length - 2) throw new Error("The song is over before that point. Start it earlier.");
      const key = [...crypto.getRandomValues(new Uint8Array(8))].map((b) => b.toString(16).padStart(2, "0")).join(""), size = 3 * 1024 * 1024, pieces = Math.ceil(data.byteLength / size);
      for (let n = 0; n < pieces; n++) {
        said.textContent = `Uploading, ${Math.round(n / pieces * 100)}%`;
        const r = await fetch(`/api/jobs/${job.id}/music/${key}/${n}`, { method: "PUT", body: data.slice(n * size, (n + 1) * size) });
        if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error ?? "The upload was interrupted. Please try again.");
      }
      await api("POST", `jobs/${job.id}/music/${key}`, { name: f.name, pieces, start: from, cuts, lead: lead.checked, beat: found.bpm });
      toast(`Music added at ${found.bpm} beats a minute.`); await refresh();
    } catch (e) { said.textContent = ""; toast(e.message); } finally { file.value = ""; }
  } });
  return h("section", { class: "step" }, h("div"), h("div", {}, h("h2", {}, "Music"),
    job.music ? h("div", { class: "row" }, h("p", {}, `${job.music.name}, from ${job.music.start.toFixed(1)} seconds in${job.music.cuts?.length > 1 ? `, ${job.music.cuts.length} parts joined` : ""}`),
      !working && h("button", { type: "button", class: "plain danger", onclick: async () => { try { await save(); await api("DELETE", `jobs/${job.id}/music`); await refresh(); } catch (e) { toast(e.message); } } }, "Remove"))
      : [h("p", { class: "soft" }, "It plays through the whole video, dips under voices, and sets the beat for the cuts. Only add music you're allowed to use in this video."),
        h("div", { class: "cols shot" }, h("div", {}, h("label", { htmlFor: "mstart" }, "Start the song at (seconds)"), start), h("div", {}, h("label", { htmlFor: "mfile" }, "Audio file"), file)),
        h("div", { class: "shot" }, h("label", { htmlFor: "mparts" }, "Or only these parts, joined together"), parts),
        h("label", { class: "check shot" }, lead, "Let the song lead: full volume, clip sounds low, and an effect on every beat"), said]));
}
