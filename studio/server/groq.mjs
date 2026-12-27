// Writes scripts and animations with Groq. Works out from Groq's own answers
// how much this key may use per minute, and paces itself to fit.
import { AsyncLocalStorage } from "node:async_hooks";

const base = () => process.env.GROQ_BASE_URL || "https://api.groq.com/openai/v1";
export const groqModel = () => process.env.GROQ_MODEL || "openai/gpt-oss-120b";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const tokens = (s) => Math.ceil(s.length / 3.6);

// A background function may run for 15 minutes. Work that has to wait longer
// than that throws Later, and the task starts again from what it has saved.
export class Later extends Error {}
const clock = new AsyncLocalStorage();
export const withDeadline = (ms, fn, onSpend) => clock.run({ until: Date.now() + ms, onSpend }, fn);
export const spent = async (dollars) => { if (dollars > 0) await clock.getStore()?.onSpend?.(dollars); };
export async function pause(ms) {
  if (Date.now() + ms > (clock.getStore()?.until ?? Infinity)) throw new Later();
  await sleep(ms);
}

async function post(body) {
  for (let slow = 0, bad = 0; ;) {
    if (Date.now() > (clock.getStore()?.until ?? Infinity)) throw new Later();
    let r;
    try {
      r = await fetch(`${base()}/chat/completions`, {
        method: "POST", signal: AbortSignal.timeout(170000), body: JSON.stringify(body),
        headers: { authorization: `Bearer ${process.env.GROQ_API_KEY}`, "content-type": "application/json" },
      });
    } catch { if (++bad > 3) throw new Error("Groq couldn't be reached. Please try again."); await pause(4000 * bad); continue; }
    if (r.ok) return { data: await r.json(), perMinute: Number(r.headers.get("x-ratelimit-limit-tokens")) || 0 };
    const why = String((await r.json().catch(() => ({}))).error?.message ?? "");
    if (r.status === 401) throw new Error("Groq rejected the API key. Check GROQ_API_KEY in Netlify, then redeploy.");
    if (r.status === 413) throw new Error("That's too much for your Groq plan's per-minute limit. Pick a shorter section, or move to Groq's Developer plan.");
    if (r.status === 429) {
      const wait = Number(r.headers.get("retry-after")) || 20;
      if (/per day|\bTPD\b|\bRPD\b/i.test(why) && wait > 120) throw new Error("You've used up today's Groq allowance. Try again tomorrow, or move to Groq's Developer plan.");
      if (++slow > 40) throw new Error("Groq is too busy for this key right now. Please try again later.");
      await pause((wait + 1) * 1000); continue;
    }
    if ((r.status === 400 && /json|schema/i.test(why)) || r.status >= 500) { if (++bad <= 3) { await pause(2000 * bad); continue; } }
    if (r.status === 404 || /model/i.test(why)) throw new Error(`Groq can't use the model ${body.model}. Set GROQ_MODEL in Netlify to a current one.`);
    throw new Error(`Groq answered with an error (${r.status}). Please try again.`);
  }
}

let known = { at: 0, perMinute: 0 };
export async function perMinute() {
  if (Date.now() - known.at > 600000) {
    const { perMinute } = await post({ model: groqModel(), max_completion_tokens: 40, reasoning_effort: "low", messages: [{ role: "user", content: "Say ok." }] });
    known = { at: Date.now(), perMinute: perMinute || 8000 };
  }
  return known.perMinute;
}
export const isSmall = async () => (await perMinute()) < 60000;

// Some models write typographic hyphens, spaces and quotes, which break code.
const plain = (v) => typeof v === "string"
  ? v.replace(/[\u2010\u2011]/g, "-").replace(/[\u00a0\u2007\u2009\u202f]/g, " ").replace(/[\u200b\ufeff]/g, "")
  : Array.isArray(v) ? v.map(plain) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, plain(x)])) : v;

// "Best" quality uses a stronger, dearer model for the animations.
const bestModel = () => process.env.GROQ_BEST_MODEL || "qwen/qwen3.8-27b";

export async function askGroq({ best, code, system, user, schema, maxTokens }) {
  const limit = await perMinute(), used = tokens(system + user + JSON.stringify(schema));
  const model = best && code && limit >= 60000 ? bestModel() : groqModel(), oss = model.includes("gpt-oss");
  const room = Math.min(maxTokens, oss ? 60000 : 16384, 128000 - used, Math.floor(limit * 0.96) - used);
  if (room < 1200) throw new Error("That's too much for your Groq plan's per-minute limit. Pick a shorter section, or move to Groq's Developer plan.");
  let effort = limit < 60000 ? "low" : code && oss ? "high" : "medium";
  for (let go = 0; go < 3; go++) {
    const { data } = await post({
      model, max_completion_tokens: room, reasoning_effort: effort, ...(oss ? {} : { reasoning_format: "hidden" }),
      messages: [{ role: "system", content: system }, { role: "user", content: user }],
      response_format: { type: "json_schema", json_schema: { name: "answer", strict: true, schema } },
    });
    const u = data.usage, small = limit < 60000; // the free plan costs nothing
    if (u && !small) await spent((u.prompt_tokens * (oss ? 0.33 : 0.8) + u.completion_tokens * (oss ? 0.71 : 4)) / 1e6);
    const c = data.choices[0];
    if (c.finish_reason !== "length") { try { return plain(JSON.parse(c.message.content)); } catch { /* ask again */ } }
    effort = "low"; // ran out of room or came back unreadable
  }
  throw new Error("Groq's answer couldn't be read. Please try again, or ask for a shorter video.");
}
