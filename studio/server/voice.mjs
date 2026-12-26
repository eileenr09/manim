// Voices. "builtin" ones are free and are made inside the render job; the
// others need a key in Netlify and are made here, so the key never leaves it.
export const BUILTIN = [
  { id: "builtin:af_heart", name: "Heart (US, warm)" },
  { id: "builtin:am_michael", name: "Michael (US)" },
  { id: "builtin:bf_emma", name: "Emma (UK)" },
  { id: "builtin:bm_george", name: "George (UK)" },
];
const OPENAI = ["alloy", "nova", "onyx", "sage", "shimmer"].map((v) => ({ id: `openai:${v}`, name: `OpenAI ${v}` }));

export async function voices() {
  const out = [...BUILTIN];
  if (process.env.OPENAI_VOICE_KEY) out.push(...OPENAI);
  if (process.env.ELEVENLABS_API_KEY) {
    try {
      const r = await fetch("https://api.elevenlabs.io/v1/voices", { headers: { "xi-api-key": process.env.ELEVENLABS_API_KEY } });
      if (r.ok) for (const v of (await r.json()).voices.slice(0, 30)) out.push({ id: `eleven:${v.voice_id}`, name: `ElevenLabs ${v.name}` });
    } catch { /* the built-in voices still work */ }
  }
  return out;
}
export const validVoice = (v) => /^(builtin:[a-z]{2}_[a-z]+|openai:[a-z]+|eleven:[A-Za-z0-9]+)$/.test(v ?? "");

export async function speak(voice, text) {
  const [kind, name] = voice.split(":");
  const r = kind === "openai"
    ? await fetch("https://api.openai.com/v1/audio/speech", {
        method: "POST",
        headers: { authorization: `Bearer ${process.env.OPENAI_VOICE_KEY}`, "content-type": "application/json" },
        body: JSON.stringify({ model: process.env.OPENAI_VOICE_MODEL || "gpt-4o-mini-tts", voice: name, input: text, response_format: "mp3" }),
      })
    : await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${name}?output_format=mp3_44100_128`, {
        method: "POST",
        headers: { "xi-api-key": process.env.ELEVENLABS_API_KEY, "content-type": "application/json" },
        body: JSON.stringify({ text, model_id: process.env.ELEVENLABS_MODEL || "eleven_multilingual_v2" }),
      });
  if (!r.ok) throw new Error(`The ${kind === "openai" ? "OpenAI" : "ElevenLabs"} voice service answered ${r.status}. Check that key, or pick a built-in voice.`);
  return r.arrayBuffer();
}
