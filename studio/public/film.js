// The pages for film-style videos: the form, and the shot list.
import { ENGINES, clipPrice, filmPrice, shotSeconds } from "/price.js";

const money = (d) => d < 0.995 ? `${Math.ceil(d * 100 - 1e-6)}\u00a2` : `$${d.toFixed(2)}`;
const KINDS = { film: "Film footage, made by AI", headlines: "Newspaper headlines, flashing", site: "Your website, scrolling", card: "Card with logo and words" };
const PACES = { normal: "One unbroken shot", rapid: "Rapid cuts, on a beat" };
const LOOKS = { caption: "Bold caption at the top", neon: "Glowing sign in the middle", impact: "Slams in halfway" };

export const lengthOf = (shots) => shots.reduce((n, s) => n + shotSeconds(s), 0);
export const engineSelect = (h, id, value) => h("select", { id }, Object.entries(ENGINES).map(([k, e]) => h("option", { value: k, selected: k === value }, e.name)));
export const sizeSelect = (h, id, value) => h("select", { id }, h("option", { value: "720" }, "Standard (720p)"), h("option", { value: "1080", selected: value === "1080" }, "Full HD (1080p)"));
export const filmVoices = (h, id, voices, value) => h("select", { id }, h("option", { value: "none" }, "No narrator"), voices.map((v) => h("option", { value: v.id, selected: v.id === value }, v.name)));

export function filmForm({ h, api, busyButton, voices, film }) {
  const prompt = h("textarea", { id: "fprompt", rows: 6, maxLength: 6000, placeholder: "A 15-second ad for my coding game. Start with a tired programmer at night who presses Enter, then robots fight powered by code, a K.O., and end with my logo and \u201cLevel up your code\u201d." });
  const links = h("textarea", { id: "flinks", rows: 2, placeholder: "codefighter.org" });
  const secs = h("input", { type: "number", id: "fsec", min: 6, max: 60, value: 15 });
  const shape = h("select", { id: "fshape" }, h("option", { value: "9:16" }, "Tall, for TikTok, Reels and Shorts"), h("option", { value: "16:9" }, "Wide, for YouTube and websites"));
  const engine = engineSelect(h, "feng", "ltx"), res = sizeSelect(h, "fres", "720"), voice = filmVoices(h, "fvoice", voices, "none");
  const price = h("p", { class: "soft small", role: "status", style: "margin-top:10px" });
  const guess = () => { // about two shots in three are film
    const n = Math.max(1, Math.round((Number(secs.value) || 15) / 4 * 0.67));
    price.textContent = `The film shots will cost roughly ${money(n * clipPrice(engine.value, res.value, { kind: "film", seconds: 4 }))}. You'll see the exact price with the plan, before anything is bought.`;
  };
  for (const e of [secs, engine, res]) e.addEventListener("input", guess);
  guess();
  const field = (id, label, el) => h("div", {}, h("label", { htmlFor: id }, label), el);
  return h("div", {},
    !film.ok && h("p", { class: "note" }, `You can plan a video now, but film shots need a fal account. ${film.detail}`),
    h("div", { class: "field" }, field("fprompt", "What should the video show?", prompt)),
    h("div", { class: "field" }, field("flinks", "Website links, one per line", links), h("p", { class: "soft small", style: "margin-top:6px" }, "Up to five. The video uses the facts, colours and logo it finds there, and can show the real pages.")),
    h("div", { class: "cols" }, field("fsec", "Length in seconds", secs), field("fshape", "Shape", shape), field("feng", "Film model", engine), field("fres", "Picture", res), field("fvoice", "Voice", voice)),
    h("div", { class: "field" }, busyButton("Plan the video", async () => {
      if (prompt.value.trim().length < 10) { prompt.focus(); throw new Error("Say what the video should show."); }
      const { id } = await api("POST", "jobs", { kind: "film", prompt: prompt.value, links: links.value.split(/[\s,]+/).filter(Boolean), seconds: Number(secs.value), shape: shape.value, engine: engine.value, resolution: res.value, voice: voice.value });
      location.hash = `#/video/${id}`;
    }), price));
}

// The fields of one shot. `changed` saves; `redraw` also shows other fields.
export function shotFields({ h, shot: s, i, job, working, changed, redraw }) {
  const box = (label, key, props = {}, tag = "input") => h("div", {}, h("label", { htmlFor: `s${i}-${key}` }, label),
    h(tag, { id: `s${i}-${key}`, value: s[key], disabled: working, oninput: (e) => { s[key] = props.type === "number" ? Number(e.target.value) : e.target.value; changed(); }, ...props }));
  const pick = (label, key, options, after) => h("div", {}, h("label", { htmlFor: `s${i}-${key}` }, label),
    h("select", { id: `s${i}-${key}`, disabled: working, onchange: (e) => { s[key] = e.target.value; after(); } }, Object.entries(options).map(([v, name]) => h("option", { value: v, selected: s[key] === v }, name))));
  const kinds = job.links.length ? KINDS : { film: KINDS.film, headlines: KINDS.headlines, card: KINDS.card };
  return [
    h("div", { class: "cols shot" }, pick("Picture", "kind", kinds, () => { if (s.kind === "site") s.link ||= job.links[0]; redraw(); }), box("Seconds", "seconds", { type: "number", min: 1, max: 10, step: 0.5 }),
      s.kind === "site" && pick("Page", "link", Object.fromEntries(job.links.map((l) => [l, l.replace(/^https:\/\/|\/$/g, "")])), changed),
      s.kind === "film" && pick("Editing", "pace", PACES, changed),
      s.kind === "film" && pick("Words appear as", "look", LOOKS, changed)),
    s.kind === "film" && h("div", { class: "shot" }, box("What the film shows", "show", { maxLength: 3000, rows: 4 }, "textarea")),
    h("div", { class: "cols shot" }, box({ card: "Headline", headlines: "Highlighted words, up to four" }[s.kind] ?? "Words on screen", "text", { type: "text", maxLength: 90 }), s.kind !== "headlines" && box(s.kind === "card" ? "Button or web address" : "Smaller second line", "sub", { type: "text", maxLength: 90 })),
    h("div", { class: "shot" }, box("The narrator says", "say", { type: "text", maxLength: 400 })),
  ];
}

export const priceLine = (engine, res, shots) => {
  const n = shots.filter((s) => s.kind === "film").length;
  return n ? `Up to ${money(filmPrice(engine, res, shots))} at fal for ${n} film ${n === 1 ? "shot" : "shots"}. Shots you haven't changed since the last time are free.` : "Free: there are no film shots.";
};
