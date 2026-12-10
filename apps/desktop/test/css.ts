import { readFileSync } from 'node:fs'
import { join } from 'node:path'

/**
 * Puts a real CSS module of the renderer into the page of a jsdom test, with its class names as the test imports them,
 * so that `getComputedStyle` gives what the window would for `display` and `white-space`: jsdom makes the parts of a flex
 * row blocks and passes `white-space` on, like Chromium.
 */
export function loadCss(relative: string, names: Record<string, string>): void {
  const file = join(import.meta.dirname, '../src/renderer', relative)
  let css = readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
  css = css.replace(/([^{}]+)\{/g, (whole, selector: string) => {
    const trimmed = selector.trim()
    if (trimmed.startsWith('@') || /^(from|to|\d+%)$/.test(trimmed)) return whole
    return `${selector.replace(/\.([a-zA-Z_][\w-]*)/g, (_, name: string) => `.${names[name] ?? name}`)}{`
  })
  // The selectors of jsdom may not read :has() in a style sheet.
  css = css.replace(/[^{}]*:has\([^{}]*\{[^}]*\}/g, '')
  const style = document.createElement('style')
  style.textContent = css
  document.head.append(style)
}
