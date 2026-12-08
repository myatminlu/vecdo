// A page that an agent showed, as the frame that shows it gets it. No React here, so that tests can check it.

/**
 * What a page may do in its frame: draw with its own CSS, JavaScript, pictures and fonts that it carries, and nothing
 * else. It loads nothing from the web and cannot reach the app, the files or the engine.
 */
const POLICY =
  "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:"

/** The page with the policy first, so that it holds before anything of the page runs. */
export function framed(html: string): string {
  const meta = `<meta http-equiv="Content-Security-Policy" content="${POLICY}">`
  const head = /<head[^>]*>/i.exec(html)
  if (head) return html.slice(0, head.index + head[0].length) + meta + html.slice(head.index + head[0].length)
  return `<!doctype html><html><head><meta charset="utf-8">${meta}</head><body>${html}</body></html>`
}
