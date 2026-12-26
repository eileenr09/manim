import { getStore } from "@netlify/blobs";
import { createHash, randomBytes } from "node:crypto";
import { HttpError } from "./auth.mjs";

const store = () => getStore({ name: "studio", consistency: "strong" });
export const newId = () => randomBytes(8).toString("hex");
export const sha = (s) => createHash("sha256").update(s).digest("hex").slice(0, 24);
export const checkId = (id) => {
  if (!/^[0-9a-f]{16}$/.test(id ?? "")) throw new HttpError(404, "Not found");
  return id;
};

export const readJson = (key) => store().get(key, { type: "json" });
export const writeJson = (key, v) => store().setJSON(key, v);
export const readText = (key) => store().get(key, { type: "text" });
export const writeText = (key, v) => store().set(key, v);
export const readBytes = (key) => store().get(key, { type: "arrayBuffer" });
export const writeBytes = (key, v) => store().set(key, v);
export async function listKeys(prefix) {
  return (await store().list({ prefix })).blobs.map((b) => b.key);
}
export const remove = (key) => store().delete(key);

export async function getJob(id) {
  const job = await readJson(`jobs/${checkId(id)}/job`);
  if (!job) throw new HttpError(404, "That video no longer exists.");
  return job;
}
export const saveJob = (job) => writeJson(`jobs/${job.id}/job`, job);

export async function setStatus(id, status) {
  await writeJson(`jobs/${id}/status`, { ...status, updatedAt: Date.now() });
}
const BUSY_LIMIT_MIN = { planning: 16, revising: 16, writing: 16, queued: 25, rendering: 30 };
export async function getStatus(id) {
  const s = (await readJson(`jobs/${id}/status`)) ?? { phase: "ready" };
  const limit = BUSY_LIMIT_MIN[s.phase];
  if (limit && Date.now() - s.updatedAt > limit * 60000) {
    return {
      ...s, phase: "failed", error: s.phase === "queued"
        ? "GitHub never started the render. Check that Actions is enabled in your fork."
        : "This stopped responding. Please try again.",
    };
  }
  return s;
}
export const isBusy = (s) => s.phase in BUSY_LIMIT_MIN;
