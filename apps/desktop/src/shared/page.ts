// How a page that an agent showed is served to its frame, without Node.js, so that tests can check it.

/**
 * What a page may do in its frame: draw with its own CSS, JavaScript, pictures and fonts that it carries, and nothing
 * else. It loads nothing from the web and cannot reach the app, the files or the engine.
 */
export const PAGE_POLICY =
  "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:"

/**
 * The scheme of the pages. Their own address gives them their own policy: a page in `srcdoc` would get the policy of the
 * window too, which runs no script of a page.
 */
export const PAGE_SCHEME = 'vecdo-page'

/** How many pages the app keeps for the frames that show them, the newest. */
export const PAGES_KEPT = 200

/** The kinds of files of a chat that the app serves for the viewer of Chromium: PDFs, recordings, pictures. */
export const SHOWN_TYPES = /^(application\/pdf|video\/[\w.+-]+|audio\/[\w.+-]+|image\/(png|jpeg|gif|webp))$/

/** Inserts Vecdo's Escape watcher script at the top of an embedded HTML page so it runs before any page scripts. */
export function withEscapeScript(html: string, script: string): string {
  const tag = `<script>${script}</script>`
  const head = /<head\b[^>]*>/i.exec(html)
  if (head) return html.slice(0, head.index + head[0].length) + tag + html.slice(head.index + head[0].length)
  const root = /<html\b[^>]*>/i.exec(html)
  if (root)
    return `${html.slice(0, root.index + root[0].length)}<head>${tag}</head>${html.slice(root.index + root[0].length)}`
  const doctype = /^\s*<!doctype\b[^>]*>/i.exec(html)
  if (doctype) return html.slice(0, doctype[0].length) + tag + html.slice(doctype[0].length)
  return tag + html
}
