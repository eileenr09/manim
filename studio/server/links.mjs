// Reads the web pages someone wants a video about. The addresses are typed in by
// a person, so only public https pages are opened, and every redirect is checked.
import { lookup } from "node:dns/promises";
import { BlockList, isIP } from "node:net";

const closed = new BlockList();
for (const [net, bits] of [["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12],
  ["192.0.0.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["224.0.0.0", 3]]) closed.addSubnet(net, bits, "ipv4");
// Only 2000::/3 is public; these parts of it can wrap or stand in for private IPv4.
for (const [net, bits] of [["2001::", 32], ["2002::", 16], ["2001:db8::", 32]]) closed.addSubnet(net, bits, "ipv6");
const isPublic = (ip) => isIP(ip) === 4 ? !closed.check(ip, "ipv4") : /^[23]/.test(ip) && ip.split(":")[0].length === 4 && !closed.check(ip, "ipv6");

export function cleanLink(v) {
  let u;
  try { u = new URL(/^[a-z][a-z0-9+.-]*:/i.test(v.trim()) ? v.trim() : `https://${v.trim()}`); } catch { return null; }
  if (u.protocol === "http:") u.protocol = "https:";
  if (u.protocol !== "https:" || u.port || u.username || u.password || isIP(u.hostname.replace(/[[\]]/g, "")) || !u.hostname.includes(".")) return null;
  u.hash = "";
  return u.href;
}

async function open(address, resolve) {
  for (let hop = 0; hop < 5; hop++) {
    const url = cleanLink(address);
    if (!url) throw new Error("not a public web address");
    const found = await resolve(new URL(url).hostname, { all: true });
    if (!found.length || !found.every((a) => isPublic(a.address))) throw new Error("not a public web address");
    const r = await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(15000), headers: { "user-agent": "Mozilla/5.0 (compatible; ChapterStudio)", accept: "text/html,text/plain" } });
    const to = r.status >= 300 && r.status < 400 && r.headers.get("location");
    if (!to) return { r, url };
    await r.body?.cancel();
    address = new URL(to, url).href;
  }
  throw new Error("too many redirects");
}

async function start(r, max) { // the first part of a page is plenty
  const parts = []; let size = 0;
  for await (const p of r.body ?? []) { parts.push(p); size += p.length; if (size >= max) break; }
  return Buffer.concat(parts).toString("utf8");
}

const NAMED = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "-", mdash: "-", rsquo: "'", lsquo: "'", ldquo: '"', rdquo: '"', hellip: "...", copy: "(c)" };
const decode = (s) => s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (all, e) => {
  if (e[0] !== "#") return NAMED[e.toLowerCase()] ?? all;
  const n = /^#x/i.test(e) ? parseInt(e.slice(2), 16) : Number(e.slice(1));
  return n > 31 && n <= 0x10ffff ? String.fromCodePoint(n) : " ";
});
const attrs = (tag) => Object.fromEntries([...tag.matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g)].map((m) => [m[1].toLowerCase(), decode(m[2] ?? m[3] ?? m[4] ?? "")]));

export function digest(html, url) {
  const meta = {}, icons = [];
  for (const [tag] of html.matchAll(/<(?:meta|link)\b[^>]*>/gi)) {
    const a = attrs(tag);
    if (/^<meta/i.test(tag)) { const k = (a.name ?? a.property ?? "").toLowerCase(); if (k && a.content) meta[k] ??= a.content; }
    else if (/icon/i.test(a.rel ?? "") && !/mask/i.test(a.rel) && a.href) icons.push({ href: a.href, rank: /apple/i.test(a.rel) ? 1000 : /svg/i.test(`${a.type}${a.href}`) ? 900 : parseInt(a.sizes) || 16 });
  }
  const icon = icons.sort((a, b) => b.rank - a.rank)[0];
  let logo = null;
  if (icon && icon.rank >= 96) try { logo = cleanLink(new URL(icon.href, url).href); } catch { /* no logo */ }
  const colors = {};
  for (const [c] of html.matchAll(/#[0-9a-f]{6}\b/gi)) colors[c.toLowerCase()] = (colors[c.toLowerCase()] ?? 0) + 1;
  const text = decode(html.replace(/<(script|style|noscript|svg|template)\b[\s\S]*?<\/\1\s*>/gi, " ").replace(/<!--[\s\S]*?-->/g, " ").replace(/<\/?(p|div|li|h\d|br|section|tr|button|a)\b[^>]*>/gi, "\n").replace(/<[^>]+>/g, " "))
    .split("\n").map((l) => l.replace(/\s+/g, " ").trim()).filter((l, i, all) => l && all.indexOf(l) === i).join("\n");
  return {
    url, logo, text,
    title: meta["og:title"] ?? decode(/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] ?? "").trim(),
    about: meta.description ?? meta["og:description"] ?? "",
    colors: [meta["theme-color"], ...Object.entries(colors).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([c]) => c)].filter(Boolean),
  };
}

// Never throws: a page that can't be read is reported, and the prompt still works.
export async function readLinks(links, resolve = lookup) {
  return Promise.all(links.map(async (link) => {
    try {
      const { r, url } = await open(link, resolve);
      if (!r.ok) throw new Error(`it answered ${r.status}`);
      if (!/text\/|html/.test(r.headers.get("content-type") ?? "")) throw new Error("it isn't a web page");
      return digest(await start(r, 1500000), url);
    } catch (e) { return { url: link, failed: e.name === "TimeoutError" ? "it took too long" : e.cause ? "it couldn't be reached" : e.message }; }
  }));
}
