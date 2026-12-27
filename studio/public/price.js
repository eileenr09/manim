// The film models, and what one clip costs. Used by the website and the server,
// so the price shown is the price that is checked before anything is bought.
// Prices are fal.ai's list prices in dollars, checked in December 2026.
export const ENGINES = {
  wan: { name: "Wan 2.2: cheapest draft, no sound", lengths: [5], clip: 0.025, sound: false },
  ltx: { name: "LTX-2.5 Fast: good quality, with sound", lengths: [6, 8, 10], second: { 720: 0.09, 1080: 0.13 }, sound: true },
  pro: { name: "LTX-2.5 Pro: best quality, with sound", lengths: [6, 8, 10], second: { 720: 0.12, 1080: 0.17 }, sound: true },
};
const words = (s) => String(s ?? "").split(/\s+/).filter(Boolean).length;
// A shot lasts as long as planned, or longer when its narration needs it.
export const shotSeconds = (shot) => Math.max(Number(shot.seconds) || 4, shot.say ? words(shot.say) / 2.5 + 0.5 : 0);
export const clipSeconds = (engine, shot) => {
  const { lengths } = ENGINES[engine];
  return lengths.find((n) => n >= shotSeconds(shot)) ?? lengths.at(-1);
};
// A coding screen buys footage only when it asks for its own; otherwise it borrows.
export const isFilmed = (shot) => shot.kind === "film" || (shot.kind === "code" && Boolean(shot.show?.trim()));
// A shot can use a different film model from the rest of its video.
export const engineFor = (engine, shot) => Object.hasOwn(ENGINES, shot.engine ?? "") ? shot.engine : engine;
export const clipPrice = (engine, resolution, shot) => {
  if (!isFilmed(shot) || shot.own) return 0; // your own footage is free
  engine = engineFor(engine, shot);
  const e = ENGINES[engine];
  return e.clip ?? e.second[resolution === "1080" ? 1080 : 720] * clipSeconds(engine, shot);
};
// Shots with the same words and take share one clip, so it is paid for once.
export const filmPrice = (engine, resolution, shots) => {
  const seen = new Set();
  return shots.reduce((n, s) => {
    const e = engineFor(engine, s), id = JSON.stringify([e, clipSeconds(e, s), s.show, s.take ?? 0]);
    if (!isFilmed(s) || s.own || seen.has(id)) return n;
    seen.add(id);
    return n + clipPrice(engine, resolution, s);
  }, 0);
};
// A story spoken behind the pictures. Each part has a voice at ElevenLabs and a way of
// speaking, and is billed by the letter, stage direction included.
export const CAST = {
  hero: { name: "The hero", voice: "Liam", how: "[quiet, intense, determined] " },
  rival: { name: "The rival, deep and cold", voice: "Adam", how: "[slow, low, menacing] " },
  narrator: { name: "Trailer narrator", voice: "Brian", how: "[deep movie trailer voice] " },
  founder: { name: "The founder, a young woman", voice: "Jessica", how: "[warm, sincere, upbeat, talking fast] " },
  // These two say a whole script in one take, which sounds far more like a person than line by line.
  real: { name: "A real-sounding woman, calm", voice: "Sarah", how: "[casual, conversational] ", whole: true },
  real2: { name: "A real-sounding woman, livelier", voice: "Aria", how: "[casual, conversational] ", whole: true },
  real3: { name: "A real-sounding woman, loose and unpolished", voice: "Laura", how: "[talking casually to a friend on her phone, a little nervous] ", whole: true, loose: true },
  // The same take as "real", so changing between the two is free.
  anon: { name: "Anonymous, a disguised voice", voice: "Sarah", how: "[casual, conversational] ", whole: true },
  crew: { name: "Someone shouting", voice: "Callum", how: "[shouting angrily] " },
};
export const linesOf = (shots) => [...new Map(shots.filter((s) => s.line?.trim()).map((s) => { const who = CAST[s.who] ? s.who : "hero"; return [`${who}|${s.line.trim()}`, { who, text: s.line.trim() }]; })).values()];
export const linePrice = ({ who, text }) => (CAST[who].how.length + text.length) * 0.08 / 1000;
export const linesPrice = (shots) => linesOf(shots).reduce((n, l) => n + linePrice(l), 0);
