// Reads a textbook in the browser. The file itself is never uploaded; only the
// text of the pages you pick is sent to your site.
const WORDS = "one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve";
const HEAD = new RegExp(`^\\s*(chapter|unit|lesson|module|lecture)\\s+(\\d{1,3}|[ivxl]{1,6}|${WORDS})\\b[\\s:.–—-]*(.{0,70})`, "i");

export async function openBook(file, onProgress) {
  if (/\.(txt|md|markdown|tex)$/i.test(file.name) || file.type === "text/plain") return textBook(file.name, await file.text());
  if (!/\.pdf$/i.test(file.name) && file.type !== "application/pdf") throw new Error("Choose a PDF or a plain text file.");
  const pdfjs = await import("/vendor/pdf.min.mjs");
  pdfjs.GlobalWorkerOptions.workerSrc = "/vendor/pdf.worker.min.mjs";
  let doc;
  try {
    doc = await pdfjs.getDocument({ data: await file.arrayBuffer(), cMapUrl: "/vendor/cmaps/", cMapPacked: true, standardFontDataUrl: "/vendor/standard_fonts/" }).promise;
  } catch (e) { throw new Error(e?.name === "PasswordException" ? "This PDF is locked with a password." : "This PDF couldn't be opened."); }
  const cache = new Map();
  const page = async (n) => {
    if (!cache.has(n)) {
      const p = await doc.getPage(n), c = await p.getTextContent();
      cache.set(n, c.items.map((i) => (i.str ?? "") + (i.hasEOL ? "\n" : "")).join(""));
      p.cleanup();
    }
    return cache.get(n);
  };
  let chapters = await fromOutline(doc);
  if (!chapters.length) {
    const starts = [];
    for (let n = 1; n <= doc.numPages; n++) {
      if (n % 10 === 0) onProgress?.(`Looking for chapters: page ${n} of ${doc.numPages}`);
      const t = await page(n), top = t.trimStart().slice(0, 300), m = HEAD.exec(top) ?? top.split("\n").slice(0, 4).map((l) => HEAD.exec(l)).find(Boolean);
      const listed = (t.match(/chapter\s+(\d+|[ivxl]+)/gi) ?? []).length > 4; // a contents page
      if (m && !listed) starts.push({ key: `${m[1]} ${m[2]}`.toLowerCase(), title: `${cap(m[1])} ${m[2]}${m[3].trim() ? ": " + m[3].split("\n")[0].trim() : ""}`, from: n, depth: 0 });
    }
    // Running headers repeat the chapter name on every page: keep the first.
    chapters = close(starts.filter((s, i) => starts.findIndex((o) => o.key === s.key) === i), doc.numPages);
  }
  return {
    name: file.name.replace(/\.[a-z]+$/i, ""), pages: doc.numPages, chapters, unit: "page",
    async text(from, to, progress) {
      const out = [];
      for (let n = from; n <= to; n++) { out.push(await page(n)); if (n % 5 === 0) progress?.(`Reading page ${n} of ${to}`); }
      return tidy(out.join("\n\n"));
    },
  };
}
const cap = (s) => s[0].toUpperCase() + s.slice(1).toLowerCase();
const tidy = (s) => s.replace(/\u0000/g, "").replace(/(\w)-\n(\w)/g, "$1$2").replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim();

function close(list, last) {
  return list.map((c, i) => {
    const next = list.slice(i + 1).find((o) => o.depth <= c.depth);
    return { ...c, to: next ? Math.max(c.from, next.from - 1) : last };
  });
}
async function fromOutline(doc) {
  const out = [];
  const walk = async (items, depth) => {
    for (const it of items ?? []) {
      try {
        const dest = typeof it.dest === "string" ? await doc.getDestination(it.dest) : it.dest;
        if (dest) out.push({ title: it.title.trim() || "Untitled", depth, from: (typeof dest[0] === "number" ? dest[0] : await doc.getPageIndex(dest[0])) + 1 });
      } catch { /* a broken bookmark */ }
      if (depth < 1) await walk(it.items, depth + 1);
    }
  };
  await walk(await doc.getOutline(), 0);
  return out.length > 1 ? close(out, doc.numPages) : [];
}

function textBook(name, all) {
  const lines = all.split("\n"), starts = [];
  lines.forEach((l, i) => {
    const m = HEAD.exec(l) ?? /^#{1,2}\s+()()(.+)/.exec(l) ?? /^\\chapter\{()()(.+)\}/.exec(l);
    if (m) starts.push({ title: l.replace(/^#+\s*|\\chapter\{|\}$/g, "").trim().slice(0, 90), from: i + 1, depth: 0 });
  });
  return {
    name: name.replace(/\.[a-z]+$/i, ""), pages: lines.length, unit: "line", chapters: close(starts, lines.length),
    text: async (from, to) => tidy(lines.slice(from - 1, to).join("\n")),
  };
}
