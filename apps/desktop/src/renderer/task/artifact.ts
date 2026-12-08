// A page that an agent showed, as the frame that shows it gets it. No React here, so that tests can check it.

import { PAGE_POLICY as POLICY } from '../../shared/page.ts'

/** The page with the policy first, so that it holds before anything of the page runs. */
export function framed(html: string): string {
  const meta = `<meta http-equiv="Content-Security-Policy" content="${POLICY}">`
  const head = /<head[^>]*>/i.exec(html)
  if (head) return html.slice(0, head.index + head[0].length) + meta + html.slice(head.index + head[0].length)
  return `<!doctype html><html><head><meta charset="utf-8">${meta}</head><body>${html}</body></html>`
}

/** The shapes a page may ask for in the chat, wide to tall. */
const ASPECTS: Record<string, number> = { '2:1': 2, '16:9': 16 / 9, '4:3': 4 / 3, '1:1': 1 }

/**
 * The shape of a page in the chat: what its `<meta name="embed-aspect" content="4:3">` asks for, like the pages of
 * Conductor, else 16:9.
 */
export function aspectOf(html: string): number {
  const meta = /<meta\s+name=["'](?:conductor-|vecdo-)?embed-aspect["']\s+content=["']\s*(\d+:\d+)\s*["']/i.exec(html)
  return ASPECTS[meta?.[1] ?? ''] ?? 16 / 9
}
