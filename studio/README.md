# Chapter Studio

A Netlify website that makes two kinds of video:

- **Films and ads** from a prompt and website links, with footage by LTX-2.5 or Wan 2.2.
- **Lessons** from a textbook chapter and a prompt, narrated and animated with Manim.

## Films and ads

1. **Describe** the video and paste up to five links. The site reads the pages for facts, colours and a logo.
2. **Check the plan.** Every shot can be edited, and the price is shown. Nothing is bought until you press Make the video.
3. fal.ai runs the film model, because LTX and Wan need a large GPU that neither Netlify nor GitHub's free runners have.
   A GitHub Actions job then adds the words, real screenshots of your pages, the end card and the voice.

Video models garble lettering, so words, logos and web pages are never left to them: `renderer/film.py` draws those.
"Coding battle" shots type code into an editor under a fight with health bars. They reuse a film shot's footage for free.
Music you upload plays through the whole video, sets the beat and dips under voices; use only music you may use.
For a hype edit, "headlines" shots flash invented newspaper clippings, and film shots can be chopped into rapid cuts on a
beat. Both are made in the render job, so they add nothing to the fal bill. To match a song or a TikTok sound, set its
beats per minute, turn the drums off, and add the sound when you post.
**Change the whole edit** rewrites the shot list from one instruction and keeps the clips you own. Each shot can use its
own film model, so an edit can have many cheap Wan clips around a few LTX ones.
A shot that the model refuses becomes a card. Clips are kept, so unchanged shots aren't paid for again.

## Lessons

1. **Choose** a PDF and a chapter. The book is read in your browser; only the chosen text is sent to your site.
2. **Make the video.** One click runs everything: script, animations, voice and the finished MP4. Tick the review box
   to edit the script first, or change steps afterwards and make it again.
3. Behind the scenes, the AI writes a Manim scene per step, the voice is recorded, and a GitHub Actions job in this
   fork renders each scene in time with the voice. Scenes that crash or have overlapping text are sent back to be fixed.

Netlify hosts the site, the API calls and the finished videos. It can't run Manim, so
`.github/workflows/render-video.yml` does the rendering with this fork's own Manim.

## Set up

1. In this fork, open **Actions** and enable workflows.
2. On GitHub, create a fine-grained personal access token: only this repository, permission **Actions: Read and write**.
3. In Netlify, import this repository. The settings come from `netlify.toml`.
4. In Netlify, set **Visitor access, Production visibility** to **Public**. With Netlify's own Private or Password
   setting, GitHub can't deliver videos. `STUDIO_PASSWORD` protects the site instead.
5. In Netlify, add these environment variables, then deploy:

| Name | Needed | What it is |
|---|---|---|
| `STUDIO_PASSWORD` | yes | The password for your site, 8 or more characters. Use a long one: it guards your API spending. |
| `GITHUB_REPO` | yes | `your-name/manim` |
| `RENDER_GITHUB_TOKEN` | yes | The token from step 2 |
| `CLAUDE_API_KEY` | yes* | Your own Claude API key, billed by Anthropic. Used first when it is set. |
| `GROQ_API_KEY` | yes* | *Or your Groq key, which writes the scripts and animations. The free plan makes short videos from one section; whole chapters need Groq's Developer plan. |
| `GROQ_MODEL` | no | Another Groq model. The default is `openai/gpt-oss-120b`. |
| `AI_PROVIDER` | no | `netlify` uses Claude through Netlify AI Gateway, paid with Netlify credits |
| `OPENAI_VOICE_KEY` | no | Adds OpenAI voices |
| `ELEVENLABS_API_KEY` | no | Adds your ElevenLabs voices |
| `FAL_KEY` | for films | Your fal.ai key. fal bills you for each clip. |
| `FILM_LIMIT` | no | Dollars per film, all versions together, after which no more clips are bought. The default is 5. |
| `VIDEO_LIMIT` | no | Dollars of AI per video after which broken scenes are no longer repaired. The default is 2. |
| `CLAUDE_MODEL` | no | Uses one specific Claude model |

The **Connections** page on the site shows what is working. Changing a variable needs a new deploy.

## Good to know

- LTX-2.5 has its own community license, with limits for large companies and for products that compete with Lightricks.
  Read it before you sell a service built on this. Wan 2.2 is under Apache 2.0.
- Prices for clips are in `public/price.js`. Update them there if fal changes its prices.
- This fork is public, so anyone can see the code and that a render ran. Textbook text, scripts and videos stay on
  your Netlify site and are not printed in the logs.
- AI-written scenes run with no network, no secrets and a time limit.
- Scanned books need OCR first. Check the facts in a video before you rely on it.
- Only use books you have the right to use.

## Try it on your own computer

`npm install && npm run build && npm run rehearsal` runs everything with stand-ins for Groq, GitHub and fal.
Rendering in a rehearsal needs Linux, root, FFmpeg, LaTeX, and `MANIM_PYTHON`, `VOICE_PYTHON` and `VOICE_MODEL`
set as in the workflow file.
