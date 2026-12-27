// Long jobs (up to 15 minutes): planning, rewriting a step, writing the
// animation code, making paid voices, and repairing a scene that failed.
import { requireTask, signTask } from "../../server/auth.mjs";
import * as db from "../../server/store.mjs";
import * as ai from "../../server/ai.mjs";
import { speak } from "../../server/voice.mjs";
import { Later, pause, withDeadline } from "../../server/groq.mjs";
import { startRender } from "../../server/github.mjs";
import * as film from "../../server/film.mjs";
import { readLinks } from "../../server/links.mjs";
import { clipPrice, isFilmed, linePrice, linesOf } from "../../public/price.js";

export const config = { path: "/internal/tasks", background: true };

export default async (req) => {
  const body = await req.text();
  requireTask(req, body);
  let t = JSON.parse(body);
  try { await withDeadline(12 * 60000, () => tasks[t.kind](t), (dollars) => db.addCost(t.id, dollars)); } catch (e) {
    if (e.during) t = { ...e.during, hops: 0 }; // it had moved on from planning to rendering
    if (e instanceof Later && (t.hops ?? 0) < 8) {
      // Out of time while waiting for the AI service: go on in a new run.
      const next = JSON.stringify({ ...t, hops: (t.hops ?? 0) + 1 });
      const r = await fetch(`${t.url}/internal/tasks`, { method: "POST", body: next, headers: { "content-type": "application/json", "x-studio-task": signTask(next) } });
      if (r.ok) return;
    }
    console.error(t.kind, e);
    if (t.kind === "repair") return db.writeJson(`jobs/${t.id}/repair/${t.index}`, { attempt: t.attempt, failed: true });
    if (t.kind === "render" && !(await current(t))) return;
    const known = /credit balance/i.test(e.message) ? "Your Claude API account is out of credit. Add some at platform.claude.com, then try again." : e.status === 401 ? "The API key was rejected." : e.status === 429 ? "The API limit was reached. Wait a minute and try again."
      : e.status === 402 ? "You're out of Netlify AI credits." : e.status ? `The AI service answered with an error (${e.status}). Please try again.` : e instanceof Later ? "This took too long on your current AI plan. Try a shorter video." : e.message;
    await db.setStatus(t.id, { phase: "failed", error: known });
  }
};

const current = async (t) => (await db.getJob(t.id)).renderId === t.renderId;

async function pool(items, size, fn) {
  let i = 0;
  await Promise.all(Array.from({ length: size }, async () => { while (i < items.length) { const n = i++; await fn(items[n], n); } }));
}

// Buys the clips a film still needs. Every order is saved before waiting for it,
// so a new run picks up where the last one stopped instead of paying again.
const PIECE = 3 * 1024 * 1024;
async function makeClips(t, job) {
  const shots = job.storyboard.steps, clips = shots.map(() => null), waiting = [];
  for (const [i, shot] of shots.entries()) {
    if (!isFilmed(shot)) continue;
    const request = film.clipRequest(job, shot), key = shot.own || film.clipKey(request, shot.take ?? 0), at = `jobs/${t.id}/clips/${key}`;
    waiting.push({ i, request, key, at, price: clipPrice(job.engine, job.resolution, shot), done: await db.readJson(`${at}.ok`), ticket: await db.readJson(`${at}.order`) });
  }
  if (shots.some((s, i) => s.own && !waiting.find((w) => w.i === i)?.done)) throw new Error("One of your own clips didn't arrive in full. Add it to its shot again.");
  // An order fal locked or rejected was never made: take it off the bill and order it again.
  for (const w of waiting) {
    if (w.done || !w.ticket) continue;
    try { await film.checkClip(w.ticket); } catch (e) {
      if (!e.broke && !e.rejected) throw e;
      if (await db.readJson(`${w.at}.order`)) { await db.remove(`${w.at}.order`); await db.addCost(t.id, -w.price); }
      w.ticket = null;
    }
  }
  const buy = waiting.filter((w, n) => !w.done && !w.ticket && waiting.findIndex((x) => x.key === w.key) === n), cost = buy.reduce((n, w) => n + w.price, 0);
  if (buy.length && !film.hasFilm()) throw new Error(film.NO_FILM);
  if (cost + await db.getCost(t.id) > film.filmLimit()) throw new Error(`This would take the video past your limit of $${film.filmLimit()}. Use fewer or shorter film shots, a cheaper film model, or raise FILM_LIMIT in Netlify.`);
  for (const w of buy) {
    if (!(await current(t))) return null;
    if (w.ticket = await db.readJson(`${w.at}.order`)) continue; // the same shot twice in one film
    for (let n = 0; ; n++) {
      try { w.ticket = await film.submitClip(w.request); break; } catch (e) { if (!e.again || n >= 4) throw e; await pause(5000 * (n + 1)); }
    }
    await db.writeJson(`${w.at}.order`, w.ticket);
    await db.addCost(t.id, w.price);
  }
  for (const w of waiting) if (!w.done) w.ticket ??= await db.readJson(`${w.at}.order`); // shots that share a clip
  for (let round = 0; ; round++) {
    let broke = null; // locked or rejected: still save every clip that did get made
    for (const w of waiting) {
      if (w.done ||= await db.readJson(`${w.at}.ok`)) continue;
      const r = await film.checkClip(w.ticket).catch((e) => { if (!e.broke && !e.rejected) throw e; broke = e; });
      if (!r) continue;
      if (r.failed) { w.done = { failed: true }; await db.remove(`${w.at}.order`); continue; } // the next try orders it again
      const data = await film.downloadClip(r.url), pieces = Math.ceil(data.length / PIECE);
      for (let n = 0; n < pieces; n++) await db.writeBytes(`${w.at}/${n}`, data.subarray(n * PIECE, (n + 1) * PIECE));
      await db.writeJson(`${w.at}.ok`, w.done = { pieces });
    }
    if (broke) throw broke;
    const done = waiting.filter((w) => w.done).length;
    if (!(await current(t))) return null;
    await db.setStatus(t.id, { phase: "writing", renderId: t.renderId, done, total: waiting.length });
    if (done === waiting.length) break;
    await pause(Number(process.env.FILM_POLL_MS) || 5000);
  }
  if (waiting.length && waiting.every((w) => w.done.failed)) throw new Error("The film model turned down every shot. Reword what the shots show, then try again.");
  for (const w of waiting) clips[w.i] = w.done.failed ? null : { key: w.key, pieces: w.done.pieces };
  return clips;
}

async function voiceOver(job, says) {
  const audio = [];
  if (!/^(openai|eleven):/.test(job.voice)) return audio; // built-in voices are made in the render job
  for (const say of says) {
    const a = db.sha(`${job.voice}|${say}`);
    if (!(await db.readJson(`jobs/${job.id}/audio/${a}.ok`))) {
      await db.writeBytes(`jobs/${job.id}/audio/${a}`, await speak(job.voice, say));
      await db.writeJson(`jobs/${job.id}/audio/${a}.ok`, true);
    }
    audio.push(a);
  }
  return audio;
}

// Each line of the story is bought once and kept; the same words again are free.
async function makeLines(t, job) {
  const made = new Map(), list = [];
  for (const line of linesOf(job.storyboard.steps)) {
    const request = film.lineRequest(line), key = film.clipKey(request), at = `jobs/${t.id}/audio/${key}`;
    list.push({ text: line.text, request, key, at, price: linePrice(line), done: await db.readJson(`${at}.ok`), ticket: await db.readJson(`${at}.order`) });
    made.set(`${line.who}|${line.text}`, key);
  }
  const todo = list.filter((x) => !x.done);
  if (!todo.length) return made;
  if (!film.hasFilm()) throw new Error(film.NO_FILM);
  if (todo.filter((x) => !x.ticket).reduce((n, x) => n + x.price, 0) + await db.getCost(t.id) > film.filmLimit()) throw new Error(`The spoken lines would take this video past your limit of $${film.filmLimit()}. Remove some, or raise FILM_LIMIT in Netlify.`);
  for (const x of todo) if (!x.ticket) {
    x.ticket = await film.submitClip(x.request);
    await db.writeJson(`${x.at}.order`, x.ticket); await db.addCost(t.id, x.price);
  }
  for (let round = 0; todo.some((x) => !x.done); round++) {
    if (round > 100) throw new Error("The voices are taking too long. Make the video again: you won't pay for them twice.");
    for (const x of todo) if (!x.done) {
      let r;
      try { r = await film.checkClip(x.ticket); } catch (e) { await db.remove(`${x.at}.order`); await db.addCost(t.id, -x.price); throw e; }
      if (!r) continue;
      if (r.failed) { await db.remove(`${x.at}.order`); await db.addCost(t.id, -x.price); throw new Error(`The voice wouldn't say "${x.text}". Change that line and try again.`); }
      await db.writeBytes(x.at, await film.downloadClip(r.url)); await db.writeJson(`${x.at}.ok`, x.done = { text: x.text, words: r.words ?? null });
    }
    if (todo.some((x) => !x.done)) await pause(Number(process.env.FILM_POLL_MS) || 2000);
  }
  return made;
}

async function renderFilm(t, job) {
  const { steps: shots, ...style } = job.storyboard, clips = await makeClips(t, job);
  if (!clips) return;
  const phones = {};
  for (const key of new Set(shots.map((s) => s.phone).filter(Boolean))) {
    phones[key] = await db.readJson(`jobs/${t.id}/clips/${key}.ok`);
    if (!phones[key]) throw new Error("The clip for the phone didn't arrive in full. Add it again.");
  }
  const lines = await makeLines(t, job), steps = [];
  for (const [i, shot] of shots.entries()) {
    const say = shot.say && job.voice !== "none" ? [shot.say] : [];
    steps.push({ ...shot, say, audio: await voiceOver(job, say), clip: clips[i], phoneClip: shot.phone ? { key: shot.phone, pieces: phones[shot.phone].pieces } : null, spoken: lines.get(`${shot.who}|${shot.line?.trim()}`) ?? null });
  }
  if (!(await current(t))) return;
  await db.writeJson(`jobs/${t.id}/manifest`, { kind: "film", renderId: t.renderId, voice: job.voice, resolution: job.resolution, shape: job.shape, links: job.links, beat: job.beat ?? 120, drums: job.drums !== false, music: job.music ?? null, ...style, steps });
  await db.setStatus(t.id, { phase: "queued", renderId: t.renderId });
  await startRender({ job_id: t.id, render_id: t.renderId, studio_url: t.url, kind: "film" });
}

const tasks = {
  async plan(t) {
    const { id, url } = t;
    const job = await db.getJob(id);
    if (job.kind === "film") job.storyboard = await ai.writeFilm(job, await readLinks(job.links));
    else job.storyboard = await ai.writeStoryboard(job, await db.readText(`jobs/${id}/source`), async (name, make) => {
      const key = `jobs/${id}/draft/${name}`, saved = await db.readJson(key);
      if (saved) return saved;
      const fresh = await make();
      await db.writeJson(key, fresh);
      await db.setStatus(id, { phase: "planning", slow: true });
      return fresh;
    });
    for (const k of await db.listKeys(`jobs/${id}/draft/`)) await db.remove(k);
    await db.saveJob(job);
    await db.writeJson(`index/${id}`, { id, title: job.storyboard.title, createdAt: job.createdAt });
    if (!job.auto) return db.setStatus(id, { phase: "ready" });
    // One click makes the whole video: carry straight on to the animations.
    job.renderId = db.newId();
    await db.saveJob(job);
    await db.setStatus(id, { phase: "writing", renderId: job.renderId, done: 0, total: job.storyboard.steps.length });
    const next = { kind: "render", id, renderId: job.renderId, url };
    try { await tasks.render(next); } catch (e) { e.during = next; throw e; }
  },
  // A second version of a film brings its footage, voices and song along, so none is bought again.
  async copy({ id, from }) {
    const keys = [];
    for (const part of ["clips", "audio", "music"]) keys.push(...await db.listKeys(`jobs/${from}/${part}/`));
    await pool(keys.filter((k) => !k.endsWith(".order")), 4, async (k) => {
      const data = await db.readBytes(k);
      if (data) await db.writeBytes(k.replace(`jobs/${from}/`, `jobs/${id}/`), data);
    });
    await db.setStatus(id, { phase: "ready" });
  },
  async revise({ id, index, insert, instruction, whole }) {
    const job = await db.getJob(id);
    if (whole) {
      job.storyboard = await ai.reworkFilm(job, instruction);
      await db.saveJob(job);
      return db.setStatus(id, { phase: "ready" });
    }
    const isFilm = job.kind === "film";
    const step = isFilm ? await ai.reviseShot(job, index, instruction, insert) : await ai.reviseStep(job, await db.readText(`jobs/${id}/source`), index, instruction, insert);
    if (!isFilm && !step.beats.length) throw new Error("That step came back empty. Please try again.");
    job.storyboard.steps.splice(index, insert ? 0 : 1, step);
    await db.saveJob(job);
    await db.setStatus(id, { phase: "ready" });
  },
  async render(t) {
    const job = await db.getJob(t.id), { steps } = job.storyboard;
    if (job.kind === "film") return renderFilm(t, job);
    let done = 0;
    const manifest = new Array(steps.length), small = await ai.smallPlan();
    const keyOf = (step) => `jobs/${t.id}/scenes/${db.sha(JSON.stringify([step, job.quality]))}`;
    if (job.quality === "balanced") {
      // Ready-made animations first: one cheap request covers every new step.
      const fresh = [];
      for (const [index, step] of steps.entries()) if (!(await db.readJson(keyOf(step)))) fresh.push({ step, index });
      for (let i = 0; i < fresh.length; i += small ? 1 : 12) {
        const planned = await ai.planScenes(job, fresh.slice(i, i + (small ? 1 : 12)));
        for (const { step, index } of fresh) if (planned[index]) await db.writeJson(keyOf(step), { code: planned[index], ready: true });
        if (await current(t)) await db.setStatus(t.id, { phase: "writing", renderId: t.renderId, done: 0, total: steps.length });
      }
    }
    await pool(steps, small ? 1 : 3, async (step, i) => {
      if (!(await current(t))) return;
      // Unchanged steps keep the animation that already worked.
      const key = keyOf(step);
      let scene = await db.readJson(key);
      if (!scene) await db.writeJson(key, scene = { code: await ai.writeScene(job, step, i) });
      const audio = await voiceOver(job, step.beats.map((b) => b.say));
      manifest[i] = { key, title: step.title, say: step.beats.map((b) => b.say), audio };
      done++;
      if (await current(t)) await db.setStatus(t.id, { phase: "writing", renderId: t.renderId, done, total: steps.length });
    });
    if (!(await current(t))) return;
    for (const k of await db.listKeys(`jobs/${t.id}/repair/`)) await db.remove(k);
    await db.writeJson(`jobs/${t.id}/manifest`, { renderId: t.renderId, voice: job.voice, resolution: job.resolution, steps: manifest, repairs: ai.provider() !== "groq" ? 2 : small ? 3 : 4 });
    await db.setStatus(t.id, { phase: "queued", renderId: t.renderId });
    await startRender({ job_id: t.id, render_id: t.renderId, studio_url: t.url });
  },
  async repair({ id, renderId, index, attempt, problem }) {
    if (!(await current({ id, renderId }))) return;
    const job = await db.getJob(id), m = await db.readJson(`jobs/${id}/manifest`);
    const { key } = m.steps[index];
    const { code, ready } = await db.readJson(key);
    if (await db.getCost(id) > (Number(process.env.VIDEO_LIMIT) || 2)) throw new Error("spending limit");
    await db.writeJson(`jobs/${id}/trouble/${index}-${attempt}`, { index, attempt, problem, code });
    const step = job.storyboard.steps[index];
    // A ready-made animation that won't run is replaced by one drawn from scratch.
    const fixed = ready ? await ai.writeScene(job, step, index) : await ai.repairScene(job, step, code, problem);
    await db.writeJson(key, { code: fixed });
    await db.writeJson(`jobs/${id}/repair/${index}`, { attempt });
  },
};
