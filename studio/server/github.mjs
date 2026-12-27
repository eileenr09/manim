const api = (path, init = {}) => fetch(`https://api.github.com/repos/${process.env.GITHUB_REPO}${path}`, {
  ...init,
  headers: {
    authorization: `Bearer ${process.env.RENDER_GITHUB_TOKEN}`,
    accept: "application/vnd.github+json", "user-agent": "chapter-studio", ...init.headers,
  },
});

export async function githubState() {
  if (!process.env.GITHUB_REPO || !process.env.RENDER_GITHUB_TOKEN) return { ok: false, detail: "Add GITHUB_REPO and RENDER_GITHUB_TOKEN in Netlify." };
  try {
    const r = await api("/actions/workflows/render-video.yml");
    if (r.status === 401) return { ok: false, detail: "The GitHub token is wrong or has expired." };
    if (!r.ok) return { ok: false, detail: "Can't see the render job. Enable Actions in your fork and check the token covers it." };
    const w = await r.json();
    return w.state === "active" ? { ok: true, detail: process.env.GITHUB_REPO } : { ok: false, detail: "Enable the “Render video” workflow in your fork's Actions tab." };
  } catch { return { ok: false, detail: "GitHub couldn't be reached." }; }
}

export async function startRender(inputs) {
  const r = await api("/actions/workflows/render-video.yml/dispatches", {
    method: "POST", body: JSON.stringify({ ref: process.env.GITHUB_BRANCH || "main", inputs }),
  });
  if (r.status === 422 && inputs.kind) throw new Error("The render job in your fork is older than this site. Merge the newest version into the main branch, then try again.");
  if (!r.ok) throw new Error(`GitHub refused to start the render (${r.status}). Check the token has Actions: read and write on your fork, and that Actions is enabled.`);
}
