// Long jobs (up to 15 minutes): planning, rewriting a step, writing the
// animation code, making paid voices, and repairing a scene that failed.
import { requireTask, signTask } from "../../server/auth.mjs";
import * as db from "../../server/store.mjs";
import * as ai from "../../server/ai.mjs";
import { speak } from "../../server/voice.mjs";
import { Later, withDeadline } from "../../server/groq.mjs";
import { startRender } from "../../server/github.mjs";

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

const tasks = {
  async plan(t) {
    const { id, url } = t;
    const job = await db.getJob(id);
    job.storyboard = await ai.writeStoryboard(job, await db.readText(`jobs/${id}/source`), async (name, make) => {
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
  async revise({ id, index, insert, instruction }) {
    const job = await db.getJob(id);
    const step = await ai.reviseStep(job, await db.readText(`jobs/${id}/source`), index, instruction, insert);
    if (!step.beats.length) throw new Error("That step came back empty. Please try again.");
    job.storyboard.steps.splice(index, insert ? 0 : 1, step);
    await db.saveJob(job);
    await db.setStatus(id, { phase: "ready" });
  },
  async render(t) {
    const job = await db.getJob(t.id), { steps } = job.storyboard;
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
      const audio = [];
      if (!job.voice.startsWith("builtin:")) for (const b of step.beats) {
        const a = db.sha(`${job.voice}|${b.say}`);
        if (!(await db.readJson(`jobs/${t.id}/audio/${a}.ok`))) {
          await db.writeBytes(`jobs/${t.id}/audio/${a}`, await speak(job.voice, b.say));
          await db.writeJson(`jobs/${t.id}/audio/${a}.ok`, true);
        }
        audio.push(a);
      }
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
