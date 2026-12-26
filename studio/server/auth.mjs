import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { createRemoteJWKSet, jwtVerify } from "jose";

const DAY = 86400;
const secret = () => {
  const p = process.env.STUDIO_PASSWORD;
  if (!p || p.length < 8) throw new HttpError(503, "Set STUDIO_PASSWORD (8 or more characters) in Netlify, then redeploy.");
  return p;
};
const mac = (msg) => createHmac("sha256", secret()).update(msg).digest("hex");
const same = (a, b) => {
  const h = (s) => createHash("sha256").update(String(s)).digest();
  return timingSafeEqual(h(a), h(b));
};

export class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

export function login(password) {
  if (!same(password ?? "", secret())) throw new HttpError(401, "That password isn't right.");
  const exp = Math.floor(Date.now() / 1000) + 30 * DAY;
  return `studio=${exp}.${mac(`session:${exp}`)}; Path=/; Max-Age=${30 * DAY}; HttpOnly; Secure; SameSite=Strict`;
}

export function requireSession(req) {
  const m = /(?:^|;\s*)studio=(\d+)\.([0-9a-f]{64})/.exec(req.headers.get("cookie") ?? "");
  if (!m || Number(m[1]) * 1000 < Date.now() || !same(m[2], mac(`session:${m[1]}`))) throw new HttpError(401, "Please sign in.");
}

// Calls from the site's own API to its background function.
export const signTask = (body) => mac(`task:${body}`);
export function requireTask(req, body) {
  if (!same(req.headers.get("x-studio-task") ?? "", signTask(body))) throw new HttpError(403, "Forbidden");
}

// The GitHub render job proves who it is with GitHub's own signed identity,
// so there is no shared secret to copy into the (public) repository.
const ISSUER = "https://token.actions.githubusercontent.com";
let jwks;
export async function requireWorker(req, audience, keys) {
  const token = (req.headers.get("authorization") ?? "").replace(/^Bearer /, "");
  const repo = process.env.GITHUB_REPO;
  if (!token || !repo) throw new HttpError(403, "Forbidden");
  keys ??= jwks ??= createRemoteJWKSet(new URL(`${ISSUER}/.well-known/jwks`));
  let claims;
  try {
    ({ payload: claims } = await jwtVerify(token, keys, { issuer: ISSUER, audience }));
  } catch { throw new HttpError(403, "Forbidden"); }
  const branch = process.env.GITHUB_BRANCH || "main";
  const want = `${repo}/.github/workflows/render-video.yml@refs/heads/${branch}`.toLowerCase();
  if (String(claims.repository).toLowerCase() !== repo.toLowerCase() || String(claims.workflow_ref).toLowerCase() !== want)
    throw new HttpError(403, "Forbidden");
}
