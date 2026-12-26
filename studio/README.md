# Chapter Studio

A Netlify website that turns a textbook chapter and a prompt into a narrated Manim video.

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
| `VIDEO_LIMIT` | no | Dollars of AI per video after which broken scenes are no longer repaired. The default is 2. |
| `CLAUDE_MODEL` | no | Uses one specific Claude model |

The **Connections** page on the site shows what is working. Changing a variable needs a new deploy.

## Good to know

- This fork is public, so anyone can see the code and that a render ran. Textbook text, scripts and videos stay on
  your Netlify site and are not printed in the logs.
- AI-written scenes run with no network, no secrets and a time limit.
- Scanned books need OCR first. Check the facts in a video before you rely on it.
- Only use books you have the right to use.

## Try it on your own computer

`npm install && npm run build && npm run rehearsal` runs everything with stand-ins for Groq and GitHub.
Rendering in a rehearsal needs Linux, root, FFmpeg, LaTeX, and `MANIM_PYTHON`, `VOICE_PYTHON` and `VOICE_MODEL`
set as in the workflow file.
