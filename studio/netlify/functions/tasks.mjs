// Long jobs (up to 15 minutes): planning, rewriting a step, writing the
// animation code, making paid voices, and repairing a scene that failed.
import { requireTask } from "../../server/auth.mjs";
import * as db from "../../server/store.mjs";
import * as ai from "../../server/ai.mjs";
import { speak } from "../../server/voice.mjs";
import { startRender } from "../../server/github.mjs";

export const config = { path: "/internal/tasks", background: true };

export default async (req) => {
  const body = await req.text();
  requireTask(req, body);
  const t = JSON.parse(body);
  try { await tasks[t.kind](t); } catch (e) {
    console.error(t.kind, e);
    if (t.kind === "repair") return db.writeJson(`jobs/${t.id}/repair/${t.index}`, { attempt: t.attempt, failed: true });
    if (t.kind === "render" && !(await current(t))) return;
    const known = e.status === 401 ? "The Claude API key was rejected." : e.status === 429 ? "The Claude API limit was reached. Wait a minute and try again."
      : e.status === 402 ? "You're out of Netlify AI credits." : e.status ? `The Claude API answered with an error (${e.status}). Please try again.` : e.message;
    await db.setStatus(t.id, { phase: "failed", error: known });
  }
};

const current = async (t) => (await db.getJob(t.id)).renderId === t.renderId;

async function pool(items, size, fn) {
  let i = 0;
  await Promise.all(Array.from({ length: size }, async () => { while (i < items.length) { const n = i++; await fn(items[n], n); } }));
}

const tasks = {
  async plan({ id, url }) {
    const job = await db.getJob(id);
    job.storyboard = await ai.writeStoryboard(job, await db.readText(`jobs/${id}/source`));
    await db.saveJob(job);
    await db.writeJson(`index/${id}`, { id, title: job.storyboard.title, createdAt: job.createdAt });
    if (!job.auto) return db.setStatus(id, { phase: "ready" });
    // One click makes the whole video: carry straight on to the animations.
    job.renderId = db.newId();
    await db.saveJob(job);
    await db.setStatus(id, { phase: "writing", renderId: job.renderId, done: 0, total: job.storyboard.steps.length });
    await tasks.render({ id, renderId: job.renderId, url });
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
    const manifest = new Array(steps.length);
    await pool(steps, 3, async (step, i) => {
      if (!(await current(t))) return;
      // Unchanged steps keep the animation that already worked.
      const key = `jobs/${t.id}/scenes/${db.sha(JSON.stringify([step, job.quality]))}`;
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
    await db.writeJson(`jobs/${t.id}/manifest`, { renderId: t.renderId, voice: job.voice, resolution: job.resolution, steps: manifest });
    await db.setStatus(t.id, { phase: "queued", renderId: t.renderId });
    await startRender({ job_id: t.id, render_id: t.renderId, studio_url: t.url });
  },
  async repair({ id, renderId, index, attempt, problem }) {
    if (!(await current({ id, renderId }))) return;
    const job = await db.getJob(id), m = await db.readJson(`jobs/${id}/manifest`);
    const { key } = m.steps[index];
    const { code } = await db.readJson(key);
    const fixed = await ai.repairScene(job, job.storyboard.steps[index], code, problem);
    await db.writeJson(key, { code: fixed });
    await db.writeJson(`jobs/${id}/repair/${index}`, { attempt });
  },
};
