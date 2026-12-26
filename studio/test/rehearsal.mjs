// Runs the whole studio on this computer with stand-ins for Claude and GitHub.
// node test/rehearsal.mjs   then open http://localhost:8899 (password: rehearsal)
import http from "node:http";
import { spawn } from "node:child_process";
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { extname, join, normalize } from "node:path";
import { BlobsServer } from "@netlify/blobs/server";
import * as jose from "jose";
import { board, scene, revised } from "./sample.mjs";

const PORT = 8899, site = `http://localhost:${PORT}`, repo = "you/manim";
const blobs = new BlobsServer({ directory: await mkdtemp(join(tmpdir(), "blobs-")), port: 8971, token: "t" });
await blobs.start();
const edge = "http://localhost:8971";
Object.assign(process.env, {
  NETLIFY_BLOBS_CONTEXT: Buffer.from(JSON.stringify({ siteID: "s", token: "t", edgeURL: edge, uncachedEdgeURL: edge })).toString("base64"),
  STUDIO_PASSWORD: "rehearsal", GITHUB_REPO: repo, RENDER_GITHUB_TOKEN: "x", URL: site,
  ANTHROPIC_API_KEY: "x", ANTHROPIC_BASE_URL: `${site}/fake-claude`,
});

const { publicKey, privateKey } = await jose.generateKeyPair("RS256");
const jwk = { ...(await jose.exportJWK(publicKey)), kid: "k", alg: "RS256" };
const real = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  const u = String(url?.url ?? url);
  if (u.startsWith("https://token.actions.githubusercontent.com")) return Response.json({ keys: [jwk] });
  if (u.endsWith("/dispatches")) { render(JSON.parse(init.body).inputs); return new Response(null, { status: 204 }); }
  if (u.startsWith("https://api.github.com")) return Response.json({ state: "active" });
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

function claude(body) {
  const ask = body.messages[0].content, props = body.output_config.format.schema.properties;
  const out = props.steps ? board : props.code ? { code: scene(ask) } : revised;
  const ev = (t, d) => `event: ${t}\ndata: ${JSON.stringify({ type: t, ...d })}\n\n`;
  return ev("message_start", { message: { id: "m", type: "message", role: "assistant", model: body.model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } } })
    + ev("content_block_start", { index: 0, content_block: { type: "text", text: "" } })
    + ev("content_block_delta", { index: 0, delta: { type: "text_delta", text: JSON.stringify(out) } })
    + ev("content_block_stop", { index: 0 }) + ev("message_delta", { delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { output_tokens: 1 } }) + ev("message_stop", {});
}

const [api, tasks, worker] = await Promise.all(["api", "tasks", "worker"].map((f) => import(`../netlify/functions/${f}.mjs`)));
const types = { ".html": "text/html", ".css": "text/css", ".js": "text/javascript", ".mjs": "text/javascript", ".woff2": "font/woff2" };
const csp = /Content-Security-Policy = "(.*)"/.exec(await readFile(new URL("../../netlify.toml", import.meta.url), "utf8"))[1];
http.createServer(async (rq, rs) => {
  const chunks = []; for await (const c of rq) chunks.push(c);
  const body = Buffer.concat(chunks), url = new URL(rq.url, site), p = url.pathname;
  const send = async (r) => { rs.writeHead(r.status, Object.fromEntries(r.headers)); rs.end(Buffer.from(await r.arrayBuffer())); };
  const req = () => new Request(url, { method: rq.method, headers: rq.headers, body: body.length ? body : undefined });
  if (p.startsWith("/fake-claude")) { rs.writeHead(200, { "content-type": "text/event-stream" }); return setTimeout(() => rs.end(claude(JSON.parse(body))), 1200); }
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
