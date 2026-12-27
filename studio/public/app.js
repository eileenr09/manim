import { openBook } from "/book.js";
import { engineSelect, filmForm, filmVoices, lengthOf, musicBox, priceLine, reworkBox, shotFields, sizeSelect } from "/film.js";

const main = document.getElementById("main"), toastBox = document.getElementById("toast");
function h(tag, props = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props ?? {})) {
    if (k === "class") e.className = v;
    else if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
    else if (k in e && k !== "list") e[k] = v;
    else if (v !== false && v != null) e.setAttribute(k, v);
  }
  e.append(...kids.flat(9).filter((k) => k != null && k !== false));
  return e;
}
let toastTimer;
function toast(msg) { toastBox.textContent = msg; clearTimeout(toastTimer); toastTimer = setTimeout(() => { toastBox.textContent = ""; }, 5000); }
async function api(method, path, body) {
  let r;
  try { r = await fetch(`/api/${path}`, { method, body: body && JSON.stringify(body), headers: body ? { "content-type": "application/json" } : {} }); }
  catch { throw new Error("You seem to be offline."); }
  const data = await r.json().catch(() => ({}));
  if (r.status === 401 && path !== "login") { signIn(); throw new Error("Please sign in."); }
  if (!r.ok) throw new Error(data.error ?? `The site answered with an error (${r.status}).`);
  return data;
}
const busyButton = (label, fn, cls = "") => h("button", { type: "button", class: cls, onclick: async (e) => {
  const b = e.currentTarget; b.disabled = true;
  try { await fn(); } catch (err) { toast(err.message); } finally { b.disabled = false; }
} }, label);
const clock = (t) => { const s = Math.round(t); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; };
const spoken = (step) => !step.beats ? lengthOf([step]) : step.beats.reduce((n, b) => n + b.say.split(/\s+/).filter(Boolean).length, 0) / 170 * 60 + step.beats.length * 0.35;

let leave = () => {}; // stops whatever the last page was doing
function show(...kids) { main.replaceChildren(...kids); }

// The number line. `size` sets how long each step is, `mark` its dot.
function numberLine(steps, { size, mark = () => "", onpick, label }) {
  return h("div", { class: `line ${steps.length > 9 ? "many" : ""}`, role: "group", "aria-label": "Steps in this video" }, steps.map((s, i) => {
    const b = h("button", { type: "button", class: `tick ${mark(i)}`, title: s.title, onclick: () => onpick?.(i) }, h("b", {}, label ? label(i) : String(i + 1)), h("span", {}, s.title));
    b.style.flexGrow = Math.max(0.6, size ? size(i) : 1);
    return b;
  }));
}

function signIn() {
  leave(); leave = () => {};
  const pw = h("input", { type: "password", id: "pw", autocomplete: "current-password", required: true });
  show(h("h1", {}, "Turn an idea into a finished video"),
    h("form", { class: "field", style: "max-width:380px", onsubmit: async (e) => {
      e.preventDefault();
      try { await api("POST", "login", { password: pw.value }); route(); } catch (err) { toast(err.message); }
    } }, h("label", { htmlFor: "pw" }, "Studio password"), pw, h("p", { class: "soft small", style: "margin:8px 0 18px" }, "This is the STUDIO_PASSWORD you set in Netlify."), h("button", {}, "Sign in")));
  pw.focus();
}

async function home() {
  const jobs = await api("GET", "jobs");
  if (!jobs.length) return show(h("h1", {}, "Turn an idea into a finished video"),
    h("p", { class: "lede" }, "Describe an ad or a story and add your links, or choose a textbook chapter to teach. You shape the plan before it becomes a video."),
    h("p", { class: "field" }, h("a", { class: "button", href: "#/new" }, "Make your first video")));
  show(h("div", { class: "row" }, h("h1", { style: "flex:1" }, "Your videos"), h("a", { class: "button", href: "#/new" }, "New video")),
    h("ul", { class: "list" }, jobs.map((j) => h("li", {}, h("a", { href: `#/video/${j.id}` }, j.title),
      h("span", { class: "soft small" }, new Date(j.createdAt).toLocaleDateString()),
      busyButton("Delete", async (e) => { await remove(j.id); }, "plain danger")))));
}
let armed = null;
async function remove(id) {
  if (armed !== id) { armed = id; setTimeout(() => { armed = null; }, 5000); return toast("Click Delete again to remove this video for good."); }
  await api("DELETE", `jobs/${id}`); toast("Video deleted."); location.hash = "#/"; await home();
}

async function create(kind) {
  const { voices, film } = await api("GET", "connections");
  const tabs = h("div", { class: "tabs" }, [["new", "Film or ad", "From a prompt and links"], ["lesson", "Lesson", "From a textbook chapter"]].map(([to, name, what]) =>
    h("a", { href: `#/${to}`, "aria-current": kind === to ? "page" : null }, h("strong", {}, name), h("span", {}, what))));
  if (kind === "new") return show(h("h1", {}, "New video"), tabs, filmForm({ h, api, busyButton, voices, film }));
  let book, title = "";
  const status = h("p", { class: "soft", role: "status", style: "margin-top:12px" });
  const pick = h("div");
  const file = h("input", { type: "file", accept: ".pdf,.txt,.md,.tex,application/pdf,text/plain", onchange: () => file.files[0] && load(file.files[0]) });
  const name = h("strong", {}, "Choose your textbook"), hint = h("span", { class: "soft" }, "Drop a PDF or text file here, or click to browse. The book stays on your computer; only the chapter you pick is sent.");
  const drop = h("label", { class: "drop", ondragover: (e) => { e.preventDefault(); drop.classList.add("over"); }, ondragleave: () => drop.classList.remove("over"),
    ondrop: (e) => { e.preventDefault(); drop.classList.remove("over"); if (e.dataTransfer.files[0]) load(e.dataTransfer.files[0]); } }, file, name, hint);
  const from = h("input", { type: "number", min: 1, "aria-label": "From" }), to = h("input", { type: "number", min: 1, "aria-label": "To" });
  const prompt = h("textarea", { id: "prompt", rows: 4, maxLength: 4000, placeholder: "Teach the main ideas of this chapter. Start with an everyday example, and work through one problem slowly." });
  const minutes = h("input", { type: "number", id: "min", min: 1, max: 12, value: 4 });
  const audience = h("select", { id: "aud" }, h("option", { value: "beginner" }, "A complete beginner"), h("option", { value: "student", selected: true }, "A student on the course"), h("option", { value: "advanced" }, "Someone who wants depth"));
  const quality = h("select", { id: "qual" }, h("option", { value: "balanced" }, "Standard: ready-made animations"), h("option", { value: "custom" }, "Custom: every animation from scratch"), h("option", { value: "best" }, "Best: from scratch, strongest model"));

  const voice = h("select", { id: "nvoice" }, voices.map((v) => h("option", { value: v.id }, v.name)));
  const res = h("select", { id: "nres" }, h("option", { value: "1080" }, "Full HD (1080p)"), h("option", { value: "720" }, "Quick draft (720p)"));
  const review = h("input", { type: "checkbox" });

  const price = h("p", { class: "soft small", role: "status", style: "margin-top:10px" });
  const guess = () => { // rough cost with a Claude key, from real videos
    const pages = book ? Math.max(1, (to.value - from.value + 1) * (book.unit === "page" ? 1 : 0.02)) : 0;
    const steps = Math.max(3, Math.min(16, Math.round(minutes.value * 1.4))), q = quality.value;
    const cents = (5 + pages * 0.15) * (q === "best" ? 2 : 1) + steps * (q === "best" ? 13 : q === "custom" ? 6.5 : 1.8);
    price.textContent = book ? `Estimated AI cost with a Claude key: ${cents < 95 ? `about ${Math.round(cents / 5) * 5}\u00a2` : `about $${(cents / 100).toFixed(2)}`}` : "";
  };
  for (const e of [minutes, quality]) e.addEventListener("input", guess);

  async function load(f) {
    status.textContent = "Opening the book"; pick.replaceChildren(); book = null;
    try { book = await openBook(f, (m) => { status.textContent = m; }); } catch (e) { status.textContent = e.message; return; }
    name.textContent = book.name; hint.textContent = `${book.pages} ${book.unit}s. Click to choose another book.`;
    status.textContent = book.chapters.length ? "" : `No chapters were found, so type the ${book.unit}s you want.`;
    const choose = (c) => { from.value = c.from; to.value = c.to; title = c.title; guess(); };
    from.max = to.max = book.pages; from.value = 1; to.value = Math.min(book.pages, book.unit === "page" ? 30 : book.pages); title = "";
    from.oninput = to.oninput = () => { title = ""; pick.querySelectorAll(":checked").forEach((r) => { r.checked = false; }); guess(); };
    guess();
    pick.replaceChildren(h("div", { class: "field" },
      book.chapters.length ? [h("label", { as: "p" }, "Chapter"), h("div", { class: "chapters", role: "radiogroup", "aria-label": "Chapter" }, book.chapters.map((c) =>
        h("label", { class: c.depth ? "sub" : "" }, h("input", { type: "radio", name: "ch", onchange: () => choose(c) }), h("span", {}, c.title), h("span", { class: "soft small" }, `${c.from}–${c.to}`))))] : null,
      h("div", { class: "pages" }, h("span", {}, book.unit === "page" ? "PDF pages" : "Lines"), from, h("span", {}, "to"), to)));
  }
  async function submit() {
    if (!book) throw new Error("Choose a textbook first.");
    const a = Number(from.value), b = Number(to.value);
    if (!(a >= 1 && b >= a && b <= book.pages)) throw new Error(`Pick ${book.unit}s between 1 and ${book.pages}.`);
    let source = await book.text(a, b, (m) => { status.textContent = m; });
    status.textContent = "";
    if (source.length < 200) throw new Error("Those pages have no readable text. If the book is scanned, run it through OCR first.");
    if (source.length > 400000) { source = source.slice(0, 400000); toast("That's a very long selection, so only the first part is used."); }
    const { id } = await api("POST", "jobs", { book: book.name, section: title || `${book.unit}s ${a} to ${b}`, source, prompt: prompt.value, minutes: Number(minutes.value), audience: audience.value, quality: quality.value, voice: voice.value, resolution: res.value, auto: !review.checked });
    location.hash = `#/video/${id}`;
  }
  show(h("h1", {}, "New video"), tabs, drop, status, pick,
    h("div", { class: "field" }, h("label", { htmlFor: "prompt" }, "What should the video teach, and how?"), prompt),
    h("div", { class: "cols" }, h("div", {}, h("label", { htmlFor: "min" }, "Length in minutes"), minutes), h("div", {}, h("label", { htmlFor: "aud" }, "Made for"), audience), h("div", {}, h("label", { htmlFor: "qual" }, "Quality"), quality), h("div", {}, h("label", { htmlFor: "nvoice" }, "Voice"), voice), h("div", {}, h("label", { htmlFor: "nres" }, "Picture"), res)),
    h("label", { class: "check field" }, review, "Let me review the script before the video is made"),
    h("div", { class: "field" }, busyButton("Make the video", submit), h("p", { class: "soft small", style: "margin-top:10px" }, "One click does it all: the script, the drawings and animations, the voice, and the finished MP4."), price));
}

async function video(id) {
  let alive = true, opened = false, timer, last = "", saveTimer, dirty = false, job, saving = Promise.resolve();
  const save = () => { // edits are saved in order, a moment after typing stops
    clearTimeout(saveTimer);
    if (!dirty) return saving;
    dirty = false;
    const board = structuredClone(job.storyboard);
    return saving = saving.catch(() => {}).then(() => api("PUT", `jobs/${id}/storyboard`, board));
  };
  const edited = () => { dirty = true; clearTimeout(saveTimer); saveTimer = setTimeout(() => save().catch((e) => { dirty = true; toast(e.message); }), 900); };
  leave = () => { alive = false; clearTimeout(timer); if (dirty) save().catch(() => {}); };
  const { voices } = await api("GET", "connections");
  const busy = ["planning", "revising", "writing", "queued", "rendering"];

  async function tick() {
    if (!alive) return;
    try {
      const d = await api("GET", `jobs/${id}`);
      if (!alive) return;
      const sig = JSON.stringify([d.status, d.video?.renderId]);
      if (sig !== last) { last = sig; job = d.job; draw(d); }
      if (busy.includes(d.status.phase)) timer = setTimeout(tick, 3000);
    } catch (e) { if (!alive) return; if (!job) show(h("p", {}, e.message)); timer = setTimeout(tick, 6000); }
  }
  const refresh = () => { clearTimeout(timer); last = ""; return tick(); };

  function draw({ status, video: film, cost }) {
    const board = job.storyboard, working = busy.includes(status.phase), body = [], isFilm = job.kind === "film";
    body.push(h("h1", {}, board?.title ?? job.section), h("p", { class: "lede" }, board?.summary ?? (isFilm ? job.prompt.slice(0, 200) : `From ${job.book}`)));
    if (cost >= 0.005) body.push(h("p", { class: "soft small", style: "margin-top:8px" }, `AI cost so far: ${cost < 1 ? `${Math.round(cost * 100)}\u00a2` : `$${cost.toFixed(2)}`}`));
    if (status.phase === "failed") body.push(h("div", { class: "note bad", role: "alert" }, h("p", {}, status.error),
      !board && busyButton("Try again", async () => { await api("POST", `jobs/${id}/plan`); await refresh(); }, "plain")));
    if (status.phase === "planning") body.push(h("div", { class: "stage" }, h("h2", {}, isFilm ? "Reading your links and planning the shots" : "Reading the chapter and writing the script"), h("p", { class: "soft", style: "margin-top:8px" }, status.slow ? "Your Groq plan allows a little at a time, so this takes a while. You can leave this page and come back." : job.auto ? "Next come the drawings, the voice and the finished video. You can leave this page and come back." : "You can leave this page and come back.")));
    if (["writing", "queued", "rendering"].includes(status.phase)) body.push(progress(status, board));
    else if (film) body.push(player(film));
    // While the video is being made there is nothing to do; afterwards, editing is optional.
    const making = ["writing", "queued", "rendering"].includes(status.phase);
    if (board && !making) body.push(film ? h("details", { class: "edit", open: status.phase === "revising" || opened, ontoggle: (e) => { opened = e.target.open; } }, h("summary", {}, "Change something and make it again"), editor(board, working, status, film)) : editor(board, working, status, film));
    show(...body);
  }

  function progress(s, board) {
    const words = (job.kind === "film" ? { writing: ["Filming the shots", s.total ? `${s.done} of ${s.total} film shots are back. Each one takes a minute or more.` : "Getting ready."], queued: ["Starting the edit", "GitHub is setting up. This takes a minute or two."], rendering: s.stage === "animation" ? ["Adding the words, pages and cards", `${s.done} of ${s.total} shots finished.`] : null }[s.phase] : null) ?? { writing: ["Writing the animations", `${s.done} of ${s.total} steps written.`], queued: ["Starting the renderer", "GitHub is setting up Manim. This takes a few minutes."] }[s.phase]
      ?? { voice: ["Recording the narration", "The voice sets the pace of every animation."], animation: ["Drawing the animations", `${s.done} of ${s.total} steps drawn.`], joining: ["Joining the steps together", "Nearly there."], uploading: ["Saving the video", "Nearly there."] }[s.stage] ?? ["Rendering", ""];
    const st = (i) => s.steps?.[i];
    return h("div", { class: "stage" }, h("h2", {}, words[0]), h("p", { class: "soft", style: "margin-top:8px" }, words[1]),
      numberLine(board.steps, { size: (i) => spoken(board.steps[i]), mark: (i) => ["done", "simplified"].includes(st(i)) ? "on" : ["drawing", "fixing"].includes(st(i)) ? "busy" : "" }),
      busyButton("Stop", async () => { await api("POST", `jobs/${id}/cancel`); await refresh(); }, "plain"));
  }

  function player(film) {
    const src = `/api/jobs/${id}/video.mp4?v=${film.renderId}`;
    const v = h("video", { class: job.shape === "9:16" ? "tall" : "", controls: true, preload: "metadata", src, playsInline: true }, h("track", { kind: "captions", srclang: "en", label: "English", src: `/api/jobs/${id}/captions.vtt?v=${film.renderId}` }));
    const ends = film.chapters.map((c, i) => film.chapters[i + 1]?.at ?? film.seconds);
    const line = numberLine(film.chapters, { size: (i) => ends[i] - film.chapters[i].at, label: (i) => clock(film.chapters[i].at), onpick: (i) => { v.currentTime = film.chapters[i].at + 0.05; v.play(); } });
    v.addEventListener("timeupdate", () => [...line.children].forEach((t, i) => t.classList.toggle("on", v.currentTime >= film.chapters[i].at && v.currentTime < ends[i])));
    return h("div", { class: "stage" }, v, line, h("div", { class: "row" }, busyButton("Download MP4", async () => {
      const parts = [];
      for (let at = 0; at < film.size; at += film.chunk) {
        const r = await fetch(src, { headers: { range: `bytes=${at}-${Math.min(film.size, at + film.chunk) - 1}` } });
        if (!r.ok) throw new Error("The download was interrupted. Please try again.");
        parts.push(await r.arrayBuffer());
      }
      const url = URL.createObjectURL(new Blob(parts, { type: "video/mp4" }));
      h("a", { href: url, download: `${(job.storyboard?.title ?? "video").replace(/[^\p{L}\p{N} _-]/gu, "")}.mp4` }).click();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    }), job.kind === "film" && busyButton("Make a copy", async () => { const { id } = await api("POST", `jobs/${job.id}/copy`, {}); location.hash = `#/video/${id}`; }, "plain"), film.simplified > 0 && h("p", { class: "soft small" }, `${film.simplified} ${film.simplified === 1 ? "step" : "steps"} couldn't be ${job.kind === "film" ? "filmed, so it shows a card" : "animated and shows its key lines"} instead. Change that step below and make it again.`)));
  }

  function editor(board, working, status, film) {
    const isFilm = job.kind === "film", noun = isFilm ? "shot" : "step";
    const total = () => clock(board.steps.reduce((n, s) => n + spoken(s), 0));
    const length = h("span", {}, total());
    const cost = h("p", { class: "soft small", role: "status", style: "flex-basis:100%" });
    const changed = () => { length.textContent = total(); reprice(); edited(); };
    const restructure = async () => { dirty = true; await save(); await refresh(); };
    const ask = (label, placeholder, index, insert) => {
      const box = h("input", { type: "text", maxLength: 2000, placeholder, "aria-label": placeholder });
      return h("form", { class: "ask", onsubmit: async (e) => {
        e.preventDefault(); if (!box.value.trim()) return box.focus();
        try { await save(); await api("POST", `jobs/${id}/revise`, { index, insert, instruction: box.value }); await refresh(); } catch (err) { toast(err.message); }
      } }, box, h("button", { disabled: working }, label));
    };
    const steps = board.steps.map((s, i) => h("section", { class: "step", id: `step-${i}` }, h("div", { class: "n" }, i + 1), h("div", {},
      h("input", { class: "title", value: s.title, maxLength: 200, disabled: working, "aria-label": `Title of step ${i + 1}`, oninput: (e) => { s.title = e.target.value; changed(); } }),
      isFilm && shotFields({ h, shot: s, i, job, working, changed, redraw: restructure }),
      isFilm && film && !working && s.kind === "film" && h("label", { class: "check shot" }, h("input", { type: "checkbox", onchange: (e) => { s.take = (s.take || 0) + (e.target.checked ? 1 : -1); changed(); } }), "Film this shot again, for a different take"),
      !isFilm && h("p", { class: "soft" }, s.concept),
      !isFilm && h("div", { class: "heads" }, h("span", {}, "The voice says"), h("span", {}, "The animation shows")),
      !isFilm && s.beats.map((b, j) => h("div", { class: "beat" },
        h("textarea", { value: b.say, maxLength: 1500, disabled: working, "aria-label": `Step ${i + 1}, narration ${j + 1}`, oninput: (e) => { b.say = e.target.value; if (b.say.trim()) changed(); } }),
        h("textarea", { class: "show", value: b.show, maxLength: 1500, disabled: working, "aria-label": `Step ${i + 1}, picture ${j + 1}`, oninput: (e) => { b.show = e.target.value; changed(); } }))),
      status.phase === "revising" && !status.insert && status.index === i ? h("p", { class: "note", role: "status" }, `Rewriting this ${noun}.`)
        : !working && [ask(`Rewrite ${noun}`, `Say how to change this ${noun}`, i, false),
          h("div", { class: "row" },
            i > 0 && busyButton("Move up", async () => { board.steps.splice(i - 1, 0, board.steps.splice(i, 1)[0]); await restructure(); }, "plain"),
            i < board.steps.length - 1 && busyButton("Move down", async () => { board.steps.splice(i + 1, 0, board.steps.splice(i, 1)[0]); await restructure(); }, "plain"),
            board.steps.length > 1 && busyButton(`Remove ${noun}`, async () => { board.steps.splice(i, 1); await restructure(); }, "plain danger"))])));
    const engine = isFilm && engineSelect(h, "eng", job.engine);
    const voice = isFilm ? filmVoices(h, "voice", voices, job.voice) : h("select", { id: "voice" }, voices.map((v) => h("option", { value: v.id, selected: v.id === job.voice }, v.name)));
    const res = isFilm ? sizeSelect(h, "res", job.resolution) : h("select", { id: "res" }, h("option", { value: "1080" }, "Full HD (1080p)"), h("option", { value: "720", selected: job.resolution === "720" }, "Quick draft (720p)"));
    const pulse = isFilm && h("input", { type: "number", id: "beat", min: 60, max: 200, value: job.beat ?? 120 });
    const drums = isFilm && h("select", { id: "drums" }, h("option", { value: "on" }, "On"), h("option", { value: "off", selected: job.drums === false }, "Off, I'll add a sound"));
    const reprice = () => { if (isFilm) cost.textContent = priceLine(engine.value, res.value, board.steps); };
    if (isFilm) { engine.addEventListener("input", reprice); res.addEventListener("input", reprice); reprice(); }
    return h("div", { class: "field" }, h("h2", {}, isFilm ? "Shot list, about " : "Storyboard, about ", length), h("p", { class: "soft" }, "Edit anything here before you make the video. Changes save as you type."),
      !["writing", "queued", "rendering"].includes(status.phase) && numberLine(board.steps, { size: (i) => spoken(board.steps[i]), onpick: (i) => document.getElementById(`step-${i}`).scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" }) }),
      isFilm && status.whole && status.phase === "revising" && h("p", { class: "note", role: "status" }, "Reworking the whole edit. This takes a minute or two."),
      isFilm && !working && reworkBox({ h, api, toast, job, save, refresh, beat: () => pulse.value }),
      steps,
      status.phase === "revising" && status.insert ? h("p", { class: "note", role: "status" }, `Writing a new ${noun}.`)
        : !working && h("section", { class: "step" }, h("div"), h("div", {}, h("h2", {}, `Add a ${noun} at the end`), ask(`Add ${noun}`, isFilm ? "What should the new shot show?" : "What should the new step teach?", board.steps.length, true))),
      isFilm && musicBox({ h, api, toast, job, working, refresh, save }),
      !working && h("div", { class: "bar" }, isFilm && [h("div", {}, h("label", { htmlFor: "eng" }, "Film model"), engine), h("div", {}, h("label", { htmlFor: "beat" }, "Beats per minute"), pulse), h("div", {}, h("label", { htmlFor: "drums" }, "Drums on rapid cuts"), drums)], h("div", {}, h("label", { htmlFor: "voice" }, "Voice"), voice), h("div", {}, h("label", { htmlFor: "res" }, "Picture"), res),
        busyButton("Make the video", async () => { await save(); await api("POST", `jobs/${id}/render`, { voice: voice.value, resolution: res.value, ...(isFilm && { engine: engine.value, beat: Number(pulse.value), drums: drums.value === "on" }) }); scrollTo(0, 0); await refresh(); }), isFilm && cost));
  }
  await tick();
}

async function connections() {
  const c = await api("GET", "connections");
  const row = (name, s, extra) => h("div", {}, h("dt", {}, name), h("dd", {}, h("strong", { class: s.ok ? "" : "bad" }, s.ok ? "Connected. " : "Not connected. "), s.detail, extra && h("p", { class: "soft small" }, extra)));
  show(h("h1", {}, "Connections"), h("p", { class: "lede" }, "Keys live in Netlify under Project configuration, Environment variables. After you change one, redeploy the site."),
    h("dl", {}, row("Writer", c.writer, "Writes the script and the animations. Uses CLAUDE_API_KEY, or GROQ_API_KEY if there is no Claude key. Netlify credits aren't used for this."),
      row("Film", c.film, "Makes the footage for films and ads. Uses FAL_KEY, and is billed by fal for each clip."),
      row("Renderer", c.render, "Runs Manim and the film edit in your GitHub fork. Needs GITHUB_REPO and RENDER_GITHUB_TOKEN."),
      row("Voices", { ok: true, detail: `${c.voices.length} to choose from.` }, "Four are built in and free. Add OPENAI_VOICE_KEY or ELEVENLABS_API_KEY for more.")));
}

async function route() {
  leave(); leave = () => {};
  const [, page, id] = location.hash.split("/");
  document.querySelectorAll("nav a").forEach((a) => a.toggleAttribute("aria-current", a.hash === (page === "lesson" ? "#/new" : page ? `#/${page}` : "#/")));
  show(h("p", { class: "soft", role: "status" }, "Loading"));
  try {
    if (page === "new" || page === "lesson") { await api("GET", "jobs"); await create(page); }
    else if (page === "video") await video(id);
    else if (page === "connections") await connections();
    else await home();
  } catch (e) { if (!main.querySelector("#pw")) show(h("p", {}, e.message), busyButton("Try again", route)); }
}
addEventListener("hashchange", () => { route(); scrollTo(0, 0); });
route();
