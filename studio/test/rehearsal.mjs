// Runs the whole studio on this computer with stand-ins for Groq, GitHub and fal.
// A film can link to https://demo.example, which is made up here.
// node test/rehearsal.mjs   then open http://localhost:8899 (password: rehearsal)
import http from "node:http";
import dns from "node:dns/promises";
import { syncBuiltinESMExports } from "node:module";
import { execFileSync, spawn } from "node:child_process";
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { extname, join, normalize } from "node:path";
import { BlobsServer } from "@netlify/blobs/server";
import * as jose from "jose";
import { board, demoPage, film, plan, rework, scene, revised, shot } from "./sample.mjs";

const PORT = 8899, site = `http://localhost:${PORT}`, repo = "you/manim";
const blobs = new BlobsServer({ directory: await mkdtemp(join(tmpdir(), "blobs-")), port: 8971, token: "t" });
await blobs.start();
const edge = "http://localhost:8971";
Object.assign(process.env, {
  NETLIFY_BLOBS_CONTEXT: Buffer.from(JSON.stringify({ siteID: "s", token: "t", edgeURL: edge, uncachedEdgeURL: edge })).toString("base64"),
  STUDIO_PASSWORD: "rehearsal", GITHUB_REPO: repo, RENDER_GITHUB_TOKEN: "x", URL: site,
  GROQ_API_KEY: "x", GROQ_BASE_URL: `${site}/fake-groq`,
  FAL_KEY: "x", FAL_BASE_URL: `${site}/fake-fal`, FILM_POLL_MS: "500",
});
dns.lookup = async () => [{ address: "93.184.215.14", family: 4 }];
syncBuiltinESMExports();

// A stand-in for fal: every order takes two seconds. FAKE_CLIP can be your own MP4;
// a prompt with the word REFUSE is turned down, as a real model might.
const clipFile = process.env.FAKE_CLIP || join(await mkdtemp(join(tmpdir(), "clip-")), "clip.mp4");
if (!process.env.FAKE_CLIP) execFileSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "testsrc2=s=720x1280:r=24:d=6", "-f", "lavfi", "-i", "sine=220:d=6", "-shortest", "-pix_fmt", "yuv420p", clipFile]);
if (!process.env.FAKE_SHOUT) execFileSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "aevalsrc='gt(t,0.3)*0.5*sin(2*PI*500*t)':d=0.9", process.env.FAKE_SHOUT = `${clipFile}.mp3`]);
const orders = [];
async function fal(rq, path, body) {
  if (rq.headers.authorization !== "Key x") return new Response("no", { status: 401 });
  if (rq.method === "POST") {
    const n = orders.push({ voice: path.includes("eleven"), at: Date.now(), refuse: /REFUSE/.test(body) }) - 1;
    console.log("fal order", n + 1, path, body.toString().slice(0, 160));
    return Response.json({ request_id: `${n}`, status_url: `${site}/fake-fal/requests/${n}/status`, response_url: `${site}/fake-fal/requests/${n}` });
  }
  const o = orders[Number(/requests\/(\d+)/.exec(path)[1])], ready = Date.now() - o.at > 2000;
  if (path.endsWith("/status")) return Response.json({ status: ready ? "COMPLETED" : "IN_PROGRESS", ...(ready && o.refuse && { error: "content policy" }) });
  if (o.voice) return Response.json({ audio: { url: `${site}/fake-shout.mp3` } });
  return Response.json({ video: { url: `${site}/fake-clip.mp4` } });
}

const { publicKey, privateKey } = await jose.generateKeyPair("RS256");
const jwk = { ...(await jose.exportJWK(publicKey)), kid: "k", alg: "RS256" };
const real = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  const u = String(url?.url ?? url);
  if (u.startsWith("https://token.actions.githubusercontent.com")) return Response.json({ keys: [jwk] });
  if (u.endsWith("/dispatches")) { render(JSON.parse(init.body).inputs); return new Response(null, { status: 204 }); }
  if (u.startsWith("https://api.github.com")) return Response.json({ state: "active" });
  if (u.startsWith("https://demo.example")) return new Response(demoPage, { headers: { "content-type": "text/html" } });
  return real(url, init);
};
function render(inputs) {
  const p = spawn("python3", [new URL("../renderer/worker.py", import.meta.url).pathname], {
    stdio: "inherit",
    env: { ...process.env, JOB_ID: inputs.job_id, RENDER_ID: inputs.render_id, STUDIO_URL: inputs.studio_url,
      ACTIONS_ID_TOKEN_REQUEST_URL: `${site}/fake-identity?x=1`, ACTIONS_ID_TOKEN_REQUEST_TOKEN: "x" },
  });
  p.on("exit", (c) => console.log("render job ended", c));
}

// A stand-in for Groq that enforces a per-minute token limit (time runs 20x faster).
const LIMIT = Number(process.env.FAKE_GROQ_LIMIT || 250000);
let spent = [], calls = 0;
function groq(body) {
  calls++;
  const size = Math.ceil(JSON.stringify(body.messages).length / 4) + body.max_completion_tokens, now = Date.now();
  const head = { "x-ratelimit-limit-tokens": String(LIMIT) };
  if (size > LIMIT) return Response.json({ error: { message: "Request too large" } }, { status: 413, headers: head });
  spent = spent.filter((s) => now - s.at < 3000);
  if (spent.reduce((n, s) => n + s.size, 0) + size > LIMIT) return Response.json({ error: { message: "Rate limit reached: tokens per minute (TPM)" } }, { status: 429, headers: { ...head, "retry-after": "1" } });
  spent.push({ at: now, size });
  const ask = body.messages.at(-1).content, props = body.response_format?.json_schema.schema.properties;
  if (body.response_format && !body.response_format.json_schema.strict) throw new Error("not strict");
  const n = Number(/Write step (\d+) only/.exec(ask)?.[1]);
  const out = !props ? "ok" : props.accent ? (/Return the whole edit/.test(ask) ? rework : film) : props.look ? shot : props.notes ? { notes: "A note. ".repeat(60) } : props.code ? { code: scene(ask) } : props.steps && !props.title ? { steps: plan.steps.filter((s) => ask.includes(`Step ${s.step}:`)) } : props.steps ? board : n ? board.steps[n - 1] : revised;
  console.log("groq", calls, props ? Object.keys(props).join() : "probe", size, body.reasoning_effort);
  return Response.json({ usage: { prompt_tokens: 2000, completion_tokens: 3000 }, choices: [{ finish_reason: "stop", message: { content: typeof out === "string" ? out : JSON.stringify(out).replace("one single", "one\u202fsingle") } }] }, { headers: head });
}

const [api, tasks, worker] = await Promise.all(["api", "tasks", "worker"].map((f) => import(`../netlify/functions/${f}.mjs`)));
const types = { ".html": "text/html", ".css": "text/css", ".js": "text/javascript", ".mjs": "text/javascript", ".woff2": "font/woff2" };
const csp = /Content-Security-Policy = "(.*)"/.exec(await readFile(new URL("../../netlify.toml", import.meta.url), "utf8"))[1];
http.createServer(async (rq, rs) => {
  const chunks = []; for await (const c of rq) chunks.push(c);
  const body = Buffer.concat(chunks), url = new URL(rq.url, site), p = url.pathname;
  const send = async (r) => { rs.writeHead(r.status, Object.fromEntries(r.headers)); rs.end(Buffer.from(await r.arrayBuffer())); };
  const req = () => new Request(url, { method: rq.method, headers: rq.headers, body: body.length ? body : undefined });
  if (p.startsWith("/fake-groq")) { await new Promise((r) => setTimeout(r, 400)); return send(groq(JSON.parse(body))); }
  if (p.startsWith("/fake-fal")) return send(await fal(rq, p, body));
  if (p === "/fake-shout.mp3") return send(new Response(await readFile(process.env.FAKE_SHOUT)));
  if (p === "/fake-clip.mp4") return send(new Response(await readFile(clipFile)));
  if (p === "/fake-identity") {
    const value = await new jose.SignJWT({ repository: repo, workflow_ref: `${repo}/.github/workflows/render-video.yml@refs/heads/main` })
      .setProtectedHeader({ alg: "RS256", kid: "k" }).setIssuer("https://token.actions.githubusercontent.com").setAudience(url.searchParams.get("audience")).setIssuedAt().setExpirationTime("5m").sign(privateKey);
    return send(Response.json({ value }));
  }
  if (p.startsWith("/api/")) return send(await api.default(req()));
  if (p.startsWith("/worker/")) return send(await worker.default(req()));
  if (p === "/internal/tasks") { tasks.default(req()).catch((e) => console.error("task", e.message)); return send(new Response(null, { status: 202 })); }
  try {
    const f = join(new URL("../public", import.meta.url).pathname, normalize(p === "/" ? "/index.html" : p));
    const data = await readFile(f);
    rs.writeHead(200, { "content-type": types[extname(f)] ?? "application/octet-stream", "content-security-policy": csp }); rs.end(data);
  } catch { rs.writeHead(404); rs.end(); }
}).listen(PORT, () => console.log(`Rehearsal running at ${site}`));
