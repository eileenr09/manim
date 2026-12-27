// Everything the website calls. Long work is handed to tasks.mjs.
import { HttpError, login, requireSession, signTask } from "../../server/auth.mjs";
import * as db from "../../server/store.mjs";
import { voices, validVoice } from "../../server/voice.mjs";
import { provider, NO_AI } from "../../server/ai.mjs";
import { groqModel, perMinute } from "../../server/groq.mjs";
import { githubState } from "../../server/github.mjs";
import { isFilmed } from "../../public/price.js";
import { MOST, NO_FILM, beatOf, cleanFilm, engineOk, filmLimit, hasFilm } from "../../server/film.mjs";
import { cleanLink } from "../../server/links.mjs";

export const config = { path: "/api/*", rateLimit: { windowSize: 60, windowLimit: 300, aggregateBy: ["ip", "domain"] } };
export const siteUrl = (req) => (process.env.URL || new URL(req.url).origin).replace(/\/$/, "");

const json = (v, status = 200, headers = {}) => Response.json(v, { status, headers: { "cache-control": "no-store", ...headers } });
const text = (v, max, name) => {
  if (typeof v !== "string") throw new HttpError(400, `${name} is missing.`);
  if (v.length > max) throw new HttpError(400, `${name} is too long.`);
  return v.trim();
};

async function task(req, payload) {
  const body = JSON.stringify(payload);
  const r = await fetch(`${siteUrl(req)}/internal/tasks`, { method: "POST", body, headers: { "content-type": "application/json", "x-studio-task": signTask(body) } });
  if (!r.ok) {
    const error = r.status === 401
      ? "Netlify is blocking the site from working. In Netlify, open Project configuration, Visitor access, and set Production visibility to Public. Your studio password still protects your videos."
      : "The background worker didn't start. Please try again.";
    await db.setStatus(payload.id, { phase: "failed", error });
    throw new HttpError(502, error);
  }
}
async function idle(id) {
  const s = await db.getStatus(id);
  if (db.isBusy(s)) throw new HttpError(409, "This video is still being worked on.");
}
function checkBoard(b) {
  if (!Array.isArray(b?.steps) || !b.steps.length || b.steps.length > 25) throw new HttpError(400, "A video needs 1 to 25 steps.");
  return {
    title: text(b.title, 200, "Title"), summary: text(b.summary ?? "", 2000, "Summary"),
    steps: b.steps.map((s) => {
      if (!Array.isArray(s.beats) || !s.beats.length || s.beats.length > 12) throw new HttpError(400, "Every step needs some narration.");
      const beats = s.beats.map((x) => ({ say: text(x.say, 1500, "Narration"), show: text(x.show ?? "", 1500, "Picture") }));
      if (beats.some((x) => !x.say)) throw new HttpError(400, "Narration can't be empty.");
      return { title: text(s.title, 200, "Step title"), concept: text(s.concept ?? "", 1000, "Idea"), beats };
    }),
  };
}

// Parts of a song to play one after another, as [from, to] in seconds.
function songParts(cuts) {
  const good = (Array.isArray(cuts) ? cuts : []).slice(0, 8).map((c) => [Number(c?.[0]), Number(c?.[1])]);
  if (good.some(([a, b]) => !(a >= 0 && b <= 3600 && b - a >= 0.5))) throw new HttpError(400, "Each part of the song needs a start and a later end, such as 0:54-1:07.");
  return good;
}

export default async (req) => {
  try { return await route(req); } catch (e) {
    if (!(e instanceof HttpError)) console.error(e);
    return json({ error: e instanceof HttpError ? e.message : "Something went wrong. Please try again." }, e.status ?? 500);
  }
};

async function route(req) {
  const parts = new URL(req.url).pathname.split("/").filter(Boolean).slice(1);
  const at = `${req.method} ${parts.map((p, i) => (parts[0] === "jobs" && i === 1 ? ":id" : p)).join("/")}`;
  if (at === "POST login") return json({ ok: true }, 200, { "set-cookie": login((await req.json()).password) });
  requireSession(req);

  if (at === "GET connections") {
    const who = provider();
    const [render, voiceList] = await Promise.all([githubState(), voices()]);
    return json({
      writer: who === "groq" ? { ok: true, detail: `Groq, using ${groqModel()}`, perMinute: await perMinute().catch(() => 0) }
        : who ? { ok: true, detail: !process.env.CLAUDE_API_KEY && process.env.ANTHROPIC_BASE_URL ? "Claude, paid with Netlify credits" : "Claude, with your own Anthropic key" }
        : { ok: false, detail: NO_AI },
      film: hasFilm() ? { ok: true, detail: `LTX-2.5 and Wan 2.2 through fal, up to $${filmLimit()} a video.` } : { ok: false, detail: NO_FILM },
      render, voices: voiceList,
      extraVoice: Boolean(process.env.OPENAI_VOICE_KEY || process.env.ELEVENLABS_API_KEY),
    });
  }
  if (at === "GET jobs") {
    const items = await Promise.all((await db.listKeys("index/")).map((k) => db.readJson(k)));
    return json(items.filter(Boolean).sort((a, b) => b.createdAt - a.createdAt).slice(0, 100));
  }
  const writes = ["POST jobs", "POST jobs/:id/plan", "POST jobs/:id/revise", "POST jobs/:id/render"];
  if (writes.includes(at) && !provider()) throw new HttpError(503, NO_AI);
  if (at === "POST jobs") {
    const b = await req.json();
    if (b.kind === "film") return newFilm(req, b);
    const source = text(b.source, 400000, "The chosen chapter");
    if (source.length < 200) throw new HttpError(400, "There's too little text in that selection to teach from.");
    const job = {
      id: db.newId(), createdAt: Date.now(),
      book: text(b.book ?? "", 300, "Book name"), section: text(b.section ?? "", 300, "Section"),
      prompt: text(b.prompt ?? "", 4000, "Prompt"),
      minutes: Math.max(1, Math.min(12, Number(b.minutes) || 4)),
      audience: ["beginner", "student", "advanced"].includes(b.audience) ? b.audience : "student",
      quality: ["best", "custom"].includes(b.quality) ? b.quality : "balanced", storyboard: null,
      auto: b.auto !== false, voice: validVoice(b.voice) ? b.voice : "builtin:af_heart", resolution: b.resolution === "720" ? "720" : "1080",
    };
    await db.writeText(`jobs/${job.id}/source`, source);
    await db.saveJob(job);
    await db.writeJson(`index/${job.id}`, { id: job.id, title: job.section || job.book || "Untitled", createdAt: job.createdAt });
    await db.setStatus(job.id, { phase: "planning" });
    await task(req, { kind: "plan", id: job.id, url: siteUrl(req) });
    return json({ id: job.id }, 201);
  }
  if (parts[0] !== "jobs" || !parts[1]) throw new HttpError(404, "Not found");
  const id = db.checkId(parts[1]);

  if (at === "GET jobs/:id") {
    const [job, status, video] = await Promise.all([db.getJob(id), db.getStatus(id), db.readJson(`jobs/${id}/video`)]);
    const cost = db.isBusy(status) ? null : await db.getCost(id);
    return json({ job, status, video, cost });
  }
  if (at === "GET jobs/:id/trouble") // what went wrong in scenes that needed fixing
    return json(await Promise.all((await db.listKeys(`jobs/${id}/trouble/`)).map((k) => db.readJson(k))));
  if (at === "DELETE jobs/:id") {
    await db.remove(`index/${id}`);
    for (const k of await db.listKeys(`jobs/${id}/`)) await db.remove(k);
    return json({ ok: true });
  }
  if (at === "PUT jobs/:id/storyboard") {
    const job = await db.getJob(id); await idle(id);
    const board = await req.json();
    if (job.kind === "film") {
      if (!Array.isArray(board?.steps) || !board.steps.length || board.steps.length > MOST) throw new HttpError(400, `A film needs 1 to ${MOST} shots.`);
      job.storyboard = { ...cleanFilm(board, job.links), logo: job.storyboard?.logo ?? null };
    } else job.storyboard = checkBoard(board);
    await db.saveJob(job);
    return json({ ok: true });
  }
  if (at === "POST jobs/:id/copy") {
    const job = await db.getJob(id); await idle(id);
    if (job.kind !== "film" || !job.storyboard) throw new HttpError(400, "Only a film with a shot list can be copied.");
    const title = text((await req.json()).title || `${job.storyboard.title} (copy)`, 120, "Title");
    const copy = { ...job, id: db.newId(), createdAt: Date.now(), renderId: null, auto: false, storyboard: { ...job.storyboard, title } };
    await db.saveJob(copy);
    await db.writeJson(`index/${copy.id}`, { id: copy.id, title, createdAt: copy.createdAt });
    await db.setStatus(copy.id, { phase: "planning" });
    await task(req, { kind: "copy", id: copy.id, from: id, url: siteUrl(req) });
    return json({ id: copy.id }, 201);
  }
  if (at === "POST jobs/:id/plan") {
    await db.getJob(id); await idle(id);
    await db.setStatus(id, { phase: "planning" });
    await task(req, { kind: "plan", id, url: siteUrl(req) });
    return json({ ok: true }, 202);
  }
  if (at === "POST jobs/:id/revise") {
    const job = await db.getJob(id); await idle(id);
    const b = await req.json(), n = job.storyboard?.steps.length ?? 0, insert = Boolean(b.insert);
    const instruction = text(b.instruction, b.whole ? 6000 : 2000, "Your instruction");
    if (!instruction) throw new HttpError(400, "Say what this step should do.");
    if (b.whole) {
      if (job.kind !== "film" || !n) throw new HttpError(400, "There's no shot list to rework yet.");
      if (b.beat) { job.beat = beatOf(b.beat); await db.saveJob(job); }
      await db.setStatus(id, { phase: "revising", whole: true });
      await task(req, { kind: "revise", id, whole: true, instruction, url: siteUrl(req) });
      return json({ ok: true }, 202);
    }
    if (!Number.isInteger(b.index) || b.index < 0 || b.index > (insert ? n : n - 1)) throw new HttpError(400, "No such step.");
    const most = job.kind === "film" ? MOST : 25;
    if (insert && n >= most) throw new HttpError(400, `A video can have up to ${most} steps.`);
    await db.setStatus(id, { phase: "revising", index: b.index, insert });
    await task(req, { kind: "revise", id, index: b.index, insert, instruction, url: siteUrl(req) });
    return json({ ok: true }, 202);
  }
  if (at === "POST jobs/:id/render") {
    const job = await db.getJob(id); await idle(id);
    if (!job.storyboard) throw new HttpError(400, "There's no storyboard yet.");
    const b = await req.json();
    const isFilm = job.kind === "film";
    if (!validVoice(b.voice) && !(isFilm && b.voice === "none")) throw new HttpError(400, "Pick a voice.");
    if (isFilm) { job.beat = beatOf(b.beat ?? job.beat); job.drums = (b.drums ?? job.drums) !== false; }
    if (isFilm && job.storyboard.steps.some(isFilmed)) {
      if (!hasFilm()) throw new HttpError(503, NO_FILM);
      if (b.engine && !engineOk(b.engine)) throw new HttpError(400, "Pick a film model.");
      job.engine = b.engine ?? job.engine;
    }
    Object.assign(job, { voice: b.voice, resolution: b.resolution === "720" ? "720" : "1080", renderId: db.newId() });
    await db.saveJob(job);
    await db.setStatus(id, { phase: "writing", renderId: job.renderId, done: 0, total: job.storyboard.steps.length });
    await task(req, { kind: "render", id, renderId: job.renderId, url: siteUrl(req) });
    return json({ ok: true }, 202);
  }
  if (parts[2] === "lines" && req.method === "GET") { // when each word of the spoken lines falls
    const keys = (await db.listKeys(`jobs/${id}/audio/`)).filter((k) => k.endsWith(".ok"));
    return json((await Promise.all(keys.map((k) => db.readJson(k)))).filter((x) => x?.words));
  }
  // A shot can use the user's own footage. It arrives in pieces and is kept like a bought clip.
  if (parts[2] === "clip" && /^[0-9a-f]{24}$/.test(parts[3] ?? "")) {
    const job = await db.getJob(id), at = `jobs/${id}/clips/${parts[3]}`; await idle(id);
    if (job.kind !== "film") throw new HttpError(400, "Only films can have your own clips.");
    if (req.method === "PUT") {
      const data = await req.arrayBuffer();
      if (!/^\d{1,2}$/.test(parts[4] ?? "") || Number(parts[4]) >= 20 || !data.byteLength || data.byteLength > 3 * 1024 * 1024) throw new HttpError(400, "Your own clips can be up to 60 MB each.");
      if (parts[4] === "0" && Buffer.from(data.slice(4, 8)).toString("latin1") !== "ftyp") throw new HttpError(400, "Add an MP4 or MOV video.");
      await db.writeBytes(`${at}/${Number(parts[4])}`, data);
      return json({ ok: true });
    }
    const pieces = Number((req.method === "POST" ? await req.json() : {}).pieces);
    if (!Number.isInteger(pieces) || pieces < 1 || pieces > 20) throw new HttpError(400, "That clip didn't arrive in full.");
    await db.writeJson(`${at}.ok`, { pieces });
    return json({ own: parts[3] });
  }
  // Music arrives in pieces, is only ever sent to this site's own render job, and is
  // deleted with the video.
  if (parts[2] === "music") {
    const job = await db.getJob(id); await idle(id);
    if (job.kind !== "film") throw new HttpError(400, "Only films can have music.");
    const key = parts[3] ?? "";
    if (req.method !== "DELETE" && !/^[0-9a-f]{16}$/.test(key)) throw new HttpError(404, "Not found");
    if (req.method === "PUT") {
      const n = Number(parts[4]), data = await req.arrayBuffer();
      if (!/^\d{1,2}$/.test(parts[4] ?? "") || n >= 12 || !data.byteLength || data.byteLength > 3 * 1024 * 1024) throw new HttpError(400, "Music files can be up to 36 MB.");
      await db.writeBytes(`jobs/${id}/music/${key}/${n}`, data);
      return json({ ok: true });
    }
    if (req.method === "POST") {
      const b = await req.json(), pieces = Number(b.pieces);
      if (!Number.isInteger(pieces) || pieces < 1 || pieces > 12) throw new HttpError(400, "That music file didn't arrive in full.");
      Object.assign(job, { music: { key, pieces, name: text(b.name ?? "", 200, "Name"), start: Math.max(0, Math.min(3600, Number(b.start) || 0)), cuts: songParts(b.cuts), lead: b.lead === true, silent: b.silent === true }, beat: beatOf(b.beat), drums: false });
    } else if (req.method === "DELETE") job.music = null;
    else throw new HttpError(404, "Not found");
    await db.saveJob(job);
    for (const k of await db.listKeys(`jobs/${id}/music/`)) if (!job.music || !k.startsWith(`jobs/${id}/music/${job.music.key}/`)) await db.remove(k);
    return json({ music: job.music, beat: job.beat, drums: job.drums });
  }
  if (at === "POST jobs/:id/cancel") {
    const job = await db.getJob(id);
    job.renderId = null; // the running render notices this and stops
    await db.saveJob(job);
    await db.setStatus(id, { phase: "ready" });
    return json({ ok: true });
  }
  if (at === "GET jobs/:id/captions.vtt") {
    const v = await db.readText(`jobs/${id}/captions`);
    if (v == null) throw new HttpError(404, "Not found");
    return new Response(v, { headers: { "content-type": "text/vtt; charset=utf-8", "cache-control": "private, no-store" } });
  }
  if (at === "GET jobs/:id/video.mp4") return video(req, id);
  throw new HttpError(404, "Not found");
}

async function newFilm(req, b) {
  const prompt = text(b.prompt ?? "", 6000, "Prompt"), typed = Array.isArray(b.links) ? b.links.slice(0, 5).map((l) => text(l, 2000, "Link")).filter(Boolean) : [];
  const links = [...new Set(typed.map((l) => { const c = cleanLink(l); if (!c) throw new HttpError(400, `\u201c${l.slice(0, 80)}\u201d isn't a public web address.`); return c; }))];
  if (prompt.length < 10) throw new HttpError(400, "Say what the video should be about.");
  const job = {
    id: db.newId(), kind: "film", createdAt: Date.now(), book: "", section: "New film", prompt, links,
    seconds: Math.max(6, Math.min(60, Number(b.seconds) || 15)), shape: b.shape === "16:9" ? "16:9" : "9:16",
    engine: engineOk(b.engine) ? b.engine : "ltx", voice: validVoice(b.voice) ? b.voice : "none",
    resolution: b.resolution === "1080" ? "1080" : "720", auto: false, storyboard: null, // films cost money, so the plan is always shown first
  };
  await db.saveJob(job);
  await db.writeJson(`index/${job.id}`, { id: job.id, title: prompt.slice(0, 60), createdAt: job.createdAt });
  await db.setStatus(job.id, { phase: "planning" });
  await task(req, { kind: "plan", id: job.id, url: siteUrl(req) });
  return json({ id: job.id }, 201);
}

// The MP4 is stored in pieces and served one piece per range request, which
// keeps every response well inside Netlify's response size limit.
async function video(req, id) {
  const v = await db.readJson(`jobs/${id}/video`);
  if (!v) throw new HttpError(404, "Not found");
  const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.get("range") ?? "bytes=0-");
  let start = 0, end = v.size - 1;
  if (m && m[1]) { start = Number(m[1]); if (m[2]) end = Math.min(end, Number(m[2])); }
  else if (m && m[2]) start = Math.max(0, v.size - Number(m[2]));
  if (start > end) return new Response(null, { status: 416, headers: { "content-range": `bytes */${v.size}` } });
  const n = Math.floor(start / v.chunk);
  end = Math.min(end, (n + 1) * v.chunk - 1);
  const piece = await db.readBytes(`jobs/${id}/video-${v.renderId}/${n}`);
  if (!piece) throw new HttpError(404, "Not found");
  return new Response(piece.slice(start - n * v.chunk, end - n * v.chunk + 1), {
    status: 206,
    headers: { "content-type": "video/mp4", "accept-ranges": "bytes", "content-range": `bytes ${start}-${end}/${v.size}`, "cache-control": "private, no-store" },
  });
}
