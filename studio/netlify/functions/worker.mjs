// What the GitHub render job calls. Every request carries GitHub's signed
// identity token and must match this site's fork, workflow and render.
import { HttpError, requireWorker, signTask } from "../../server/auth.mjs";
import * as db from "../../server/store.mjs";
import { siteUrl } from "./api.mjs";

export const config = { path: "/worker/:id/:render/*" };
const CHUNK = 3 * 1024 * 1024;

export default async (req) => {
  try {
    await requireWorker(req, siteUrl(req));
    const [, id, render, what, arg, piece] = new URL(req.url).pathname.split("/").filter(Boolean);
    const job = await db.getJob(id);
    if (!render || job.renderId !== render) throw new HttpError(409, "This render was replaced or cancelled.");
    return await route(req, id, render, `${req.method} ${what}`, arg, piece);
  } catch (e) {
    if (!(e instanceof HttpError)) console.error(e);
    return Response.json({ error: e instanceof HttpError ? e.message : "Server error" }, { status: e.status ?? 500 });
  }
};

const num = (v, max) => {
  if (!/^\d{1,4}$/.test(v ?? "") || Number(v) >= max) throw new HttpError(404, "Not found");
  return Number(v);
};

async function route(req, id, renderId, at, arg, piece) {
  const ok = () => Response.json({ ok: true });
  const manifest = await db.readJson(`jobs/${id}/manifest`);
  if (at === "GET manifest") {
    if (manifest.kind === "film") return Response.json({ ...manifest, chunk: CHUNK });
    const steps = await Promise.all(manifest.steps.map(async ({ key, ...s }) => ({ ...s, code: (await db.readJson(key)).code })));
    return Response.json({ ...manifest, steps, chunk: CHUNK });
  }
  if (at === "GET audio") {
    if (!/^[0-9a-f]{24}$/.test(arg ?? "")) throw new HttpError(404, "Not found");
    const a = await db.readBytes(`jobs/${id}/audio/${arg}`);
    if (!a) throw new HttpError(404, "Not found");
    return new Response(a, { headers: { "content-type": "audio/mpeg" } });
  }
  if (at === "GET clip") {
    if (!/^[0-9a-f]{24}$/.test(arg ?? "")) throw new HttpError(404, "Not found");
    const c = await db.readBytes(`jobs/${id}/clips/${arg}/${num(piece, 700)}`);
    if (!c) throw new HttpError(404, "Not found");
    return new Response(c, { headers: { "content-type": "application/octet-stream" } });
  }
  if (at === "GET music") {
    const c = manifest.music && await db.readBytes(`jobs/${id}/music/${manifest.music.key}/${num(arg, manifest.music.pieces)}`);
    if (!c) throw new HttpError(404, "Not found");
    return new Response(c, { headers: { "content-type": "application/octet-stream" } });
  }
  if (at === "POST progress") {
    const b = await req.json();
    await db.setStatus(id, { phase: "rendering", renderId, stage: String(b.stage).slice(0, 40), done: Number(b.done) || 0, total: manifest.steps.length, steps: b.steps });
    return ok();
  }
  if (at === "POST repair") {
    const index = num(arg, manifest.steps.length), b = await req.json();
    const body = JSON.stringify({ kind: "repair", id, renderId, index, attempt: Number(b.attempt), problem: String(b.problem).slice(-3500), url: siteUrl(req) });
    const r = await fetch(`${siteUrl(req)}/internal/tasks`, { method: "POST", body, headers: { "content-type": "application/json", "x-studio-task": signTask(body) } });
    if (!r.ok) throw new HttpError(502, "Repair didn't start");
    return ok();
  }
  if (at === "GET repair") {
    const index = num(arg, manifest.steps.length);
    const r = await db.readJson(`jobs/${id}/repair/${index}`);
    if (!r) return Response.json({});
    return Response.json(r.failed ? r : { ...r, code: (await db.readJson(manifest.steps[index].key)).code });
  }
  if (at === "PUT video") {
    const n = num(arg, 700), data = await req.arrayBuffer();
    if (!data.byteLength || data.byteLength > CHUNK) throw new HttpError(400, "Bad piece");
    await db.writeBytes(`jobs/${id}/video-${renderId}/${n}`, data);
    return ok();
  }
  if (at === "POST finish") {
    const b = await req.json();
    const old = await db.readJson(`jobs/${id}/video`);
    await db.writeText(`jobs/${id}/captions`, String(b.captions));
    await db.writeJson(`jobs/${id}/video`, { renderId, size: Number(b.size), chunk: CHUNK, seconds: b.seconds, chapters: b.chapters, simplified: b.simplified, finishedAt: Date.now() });
    await db.setStatus(id, { phase: "done", renderId });
    if (old && old.renderId !== renderId) for (const k of await db.listKeys(`jobs/${id}/video-${old.renderId}/`)) await db.remove(k);
    return ok();
  }
  if (at === "POST fail") {
    await db.setStatus(id, { phase: "failed", error: String((await req.json()).error).slice(0, 500) });
    return ok();
  }
  throw new HttpError(404, "Not found");
}
