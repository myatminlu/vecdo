// What the app runs in a page of the browser for an agent, in a world of its own: the page sees none of it, and it sees
// the elements of the page. The elements that `look` names, like e12, are kept there until the page is left.

/** The world of these scripts, apart from the page's own JavaScript. */
export const AGENT_WORLD = 1_001

/** How long the text of a page may be for an agent. */
export const LOOK_CHARACTERS = 15_000

const SHARED = `
  const state = (globalThis.__vecdo ??= { ids: new WeakMap(), refs: new Map(), next: 1 })
  const clean = (text) => String(text ?? '').replace(/\\s+/g, ' ').trim()
  const cut = (text, most) => (text.length > most ? text.slice(0, most - 1) + '…' : text)
  const find = (ref) => {
    const element = state.refs.get(ref)?.deref()
    return element && element.isConnected ? element : null
  }
  const nameOf = (element) =>
    clean(
      element.getAttribute('aria-label') ||
        element.labels?.[0]?.innerText ||
        element.getAttribute('placeholder') ||
        element.getAttribute('title') ||
        element.getAttribute('alt') ||
        (element.tagName === 'INPUT' ? element.value : element.innerText) ||
        element.getAttribute('name') ||
        '',
    )
  const ACTING = new Set(['link', 'button', 'select', 'textbox', 'password', 'checkbox', 'radio', 'slider', 'file',
    'clickable', 'tab', 'menuitem', 'menuitemcheckbox', 'menuitemradio', 'option', 'switch', 'combobox', 'searchbox',
    'treeitem'])
  const roleOf = (element) => {
    const role = element.getAttribute('role')
    if (role) return role
    const tag = element.tagName
    if (tag === 'A' && element.hasAttribute('href')) return 'link'
    if (tag === 'BUTTON' || tag === 'SUMMARY') return 'button'
    if (tag === 'SELECT') return 'select'
    if (tag === 'TEXTAREA') return 'textbox'
    if (tag === 'INPUT') {
      const type = (element.getAttribute('type') || 'text').toLowerCase()
      if (type === 'hidden') return 'hidden'
      if (['button', 'submit', 'reset', 'image'].includes(type)) return 'button'
      if (['checkbox', 'radio', 'file'].includes(type)) return type
      if (type === 'range') return 'slider'
      return type === 'password' ? 'password' : 'textbox'
    }
    if (element.isContentEditable && element.hasAttribute('contenteditable')) return 'textbox'
    if (/^H[1-6]$/.test(tag)) return 'heading'
    if (tag === 'IMG') return 'img'
    if (element.hasAttribute('onclick') || (element.hasAttribute('tabindex') && element.tabIndex >= 0)) return 'clickable'
    return null
  }
`

/**
 * The text of the page, with its headings, and its links, buttons and fields each with a name like e12, which stays the
 * same for an element while the page is open.
 */
export function lookScript(): string {
  return `(() => {
  ${SHARED}
  const MOST = ${LOOK_CHARACTERS}
  const lines = []
  let size = 0
  let text = false
  const add = (line, isText = false) => {
    if (size > MOST) return
    if (isText && text && lines.length > 0 && lines[lines.length - 1].length < 300) {
      lines[lines.length - 1] += ' ' + line
      size += line.length + 1
      return
    }
    lines.push(line)
    size += line.length + 1
    text = isText
  }
  const refOf = (element) => {
    let id = state.ids.get(element)
    if (!id) {
      id = 'e' + state.next++
      state.ids.set(element, id)
      state.refs.set(id, new WeakRef(element))
    }
    return id
  }
  const SKIPPED = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'HEAD', 'svg', 'SVG'])
  const walk = (node) => {
    for (const child of node.childNodes) {
      if (size > MOST) return
      if (child.nodeType === 3) {
        const words = clean(child.textContent)
        if (words) add(cut(words, 300), true)
        continue
      }
      if (child.nodeType !== 1 || SKIPPED.has(child.tagName)) continue
      const element = child
      const style = getComputedStyle(element)
      if (style.display === 'none' || style.visibility === 'hidden' || element.getAttribute('aria-hidden') === 'true') continue
      const role = roleOf(element)
      if (role === 'hidden') continue
      if (role === 'heading') {
        const level = Number(element.tagName[1]) || 2
        add('#'.repeat(level) + ' ' + cut(clean(element.innerText), 200))
        continue
      }
      if (role === 'img') {
        const alt = clean(element.getAttribute('alt'))
        if (alt) add('- picture ' + JSON.stringify(cut(alt, 100)))
        continue
      }
      if (role === 'iframe' || element.tagName === 'IFRAME') {
        add('- frame ' + JSON.stringify(cut(clean(element.title || element.src), 100)) + ', not read')
        continue
      }
      if (role && ACTING.has(role)) {
        const parts = ['-', role, JSON.stringify(cut(nameOf(element), 100)), '[' + refOf(element) + ']']
        const value = 'value' in element ? String(element.value ?? '') : ''
        if (value && !['button', 'password', 'checkbox', 'radio'].includes(role)) parts.push('value=' + JSON.stringify(cut(value, 100)))
        if (role === 'password' && value) parts.push('(filled)')
        if (element.checked || element.getAttribute('aria-checked') === 'true') parts.push('checked')
        if (element.disabled || element.getAttribute('aria-disabled') === 'true') parts.push('disabled')
        if (element.getAttribute('aria-expanded') === 'true') parts.push('expanded')
        if (role === 'link') {
          const href = element.getAttribute('href') || ''
          if (href && !href.startsWith('javascript:')) parts.push('to ' + cut(href, 120))
        }
        if (role === 'select') parts.push('options: ' + [...element.options].slice(0, 12).map((o) => clean(o.text)).join(' | '))
        add(parts.join(' '))
        text = false
        // A link or a button says what is in it with its name.
        if (!['select', 'textbox'].includes(role) && element.querySelectorAll('a, button, input, select, textarea').length === 0) continue
      }
      if (element.shadowRoot) walk(element.shadowRoot)
      walk(element)
    }
  }
  walk(document.body ?? document.documentElement)
  const room = Math.max(0, document.documentElement.scrollHeight - innerHeight)
  if (size > MOST) lines.push('(The page has more. Scroll, or use browser_run to read a part of it.)')
  if (room > 0) lines.push('(Scrolled ' + Math.round(scrollY) + ' of ' + Math.round(room) + ' pixels.)')
  return lines.join('\\n')
})()`
}

/** How much of what an element says is judged. What says more is too much for one press. */
const SAYS_LETTERS = 2_000
const SAYS_PARTS = 40

// What a click on an element does is told by all that it says, not only by its name: an icon in it may say what the text
// does not, and a button around it gets the click as well. What a field has in it says nothing of it, but what is a field
// is told by the element itself, not by the role that the page gives it: a button may say that it is a checkbox.
const ABOUT = `
  const HOLDS = new Set(['textbox', 'searchbox', 'password', 'select', 'combobox', 'checkbox', 'radio', 'slider', 'file'])
  const PRESSED_INPUT = /^(?:button|submit|reset|image)$/
  const isField = (element, role) => {
    if (!HOLDS.has(role)) return false
    if (element.tagName === 'INPUT') return !PRESSED_INPUT.test(element.type)
    if (element.tagName === 'SELECT' || element.tagName === 'TEXTAREA') return true
    const isWritten = role === 'textbox' || role === 'searchbox' || role === 'combobox'
    return isWritten && element.hasAttribute('contenteditable') && element.isContentEditable === true
  }
  const about = (element) => {
    const role = element.tagName === 'SELECT' ? 'select' : roleOf(element) || ''
    const says = new Set()
    let whole = true
    const say = (text) => {
      const words = clean(text)
      if (words === '') return
      if (words.length > ${SAYS_LETTERS} || says.size >= ${SAYS_PARTS}) whole = false
      else says.add(words)
    }
    // Its names, the one that counts first: a label comes before the hint in a field.
    const named = (one) => {
      const ids = (one.getAttribute('aria-labelledby') || '').split(/\\s+/).filter(Boolean)
      for (const id of ids) say(one.getRootNode().getElementById?.(id)?.textContent)
      say(one.getAttribute('aria-label'))
      for (const label of one.labels ?? []) say(label.innerText)
      for (const name of ['placeholder', 'title', 'alt']) say(one.getAttribute(name))
    }
    const sayAll = (one) => {
      named(one)
      say(one.innerText)
      if (one.tagName === 'INPUT' && PRESSED_INPUT.test(one.type)) say(one.value)
      for (const part of one.querySelectorAll('[aria-label], [title], [alt], [aria-labelledby]')) named(part)
      for (const title of one.querySelectorAll('svg title')) say(title.textContent)
      for (const slot of one.querySelectorAll('slot'))
        for (const node of slot.assignedNodes({ flatten: true })) say(node.textContent)
      const method = one.dataset?.method || one.dataset?.turboMethod || ''
      if (/^delete$/i.test(method)) say('Delete')
    }
    const around = outOf(element)?.closest('button, summary, a[href], [role="button"], [role="menuitem"], [role="link"]')
    const field = !around && isField(element, role)
    if (isField(element, role)) {
      named(element)
      if (says.size === 0) say(element.getAttribute('name'))
    } else sayAll(element)
    if (around) sayAll(around)
    const link = element.closest('a[href]')
    const leads = link && !link.getAttribute('href').startsWith('#') && /^https?:/.test(link.href)
    return JSON.stringify({ role, field, says: [...says], to: leads ? link.href : null, whole })
  }
  // What is around an element as the page shows it, also out of the shadow of a component.
  const outOf = (one) => one.assignedSlot ?? one.parentElement ?? one.getRootNode().host ?? null
  // What else would get a click there, null for nothing: what covers the element, or something in it that acts by itself.
  const taker = (element, x, y) => {
    let top = document.elementFromPoint(x, y)
    for (let deep = 0; top?.shadowRoot && deep < 20; deep++) {
      const inner = top.shadowRoot.elementFromPoint(x, y)
      if (!inner || inner === top) break
      top = inner
    }
    let first = null
    for (let one = top; one; one = outOf(one)) {
      if (one === element) return first
      if (first === null && (ACTING.has(roleOf(one)) || /^(?:I?FRAME|OBJECT|EMBED|LABEL)$/.test(one.tagName))) first = one
    }
    return top ?? document.documentElement
  }
`

/** What an element is and all that it says, as the JSON of `PressedElement`, or that it is gone. */
export function aboutScript(ref: string): string {
  return `((ref) => {
  ${SHARED}
  ${ABOUT}
  const element = find(ref)
  return element ? { about: about(element) } : { missing: true }
})(${JSON.stringify(ref)})`
}

/**
 * Where to click an element, after it was scrolled into view, and what covers it there. `told`: what `aboutScript` gave,
 * when nothing else may be clicked than what it was: then it also says when that changed, and what else would get the
 * click.
 */
export function pointScript(ref: string, told: string | null = null): string {
  return `((ref, told) => {
  ${SHARED}
  ${ABOUT}
  const element = find(ref)
  if (!element) return { missing: true }
  element.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' })
  const box = element.getBoundingClientRect()
  if (box.width === 0 || box.height === 0) return { invisible: true, name: cut(nameOf(element), 80) }
  const x = box.left + box.width / 2
  const y = box.top + box.height / 2
  if (told !== null) {
    if (about(element) !== told) return { changed: true }
    const other = taker(element, x, y)
    if (other) return { taken: cut(clean(nameOf(other) || other.innerText) || other.tagName.toLowerCase(), 80) }
  }
  const top = document.elementFromPoint(x, y)
  const covered = top && top !== element && !element.contains(top) && !top.contains(element)
  return { x, y, name: cut(nameOf(element), 80), covered: covered ? cut(clean(top.innerText || top.tagName), 80) : null }
})(${JSON.stringify(ref)}, ${JSON.stringify(told)})`
}

/**
 * Makes a field ready for what an agent types: in view, with the focus and what it has selected, so that typing takes its
 * place. A list chooses the option itself. Never a password, a code or the number of a card.
 */
export function fieldScript(ref: string, text: string): string {
  return `((ref, text) => {
  ${SHARED}
  const element = find(ref)
  if (!element) return { missing: true }
  const type = (element.getAttribute('type') || '').toLowerCase()
  const auto = (element.getAttribute('autocomplete') || '').toLowerCase()
  if (type === 'password' || /one-time-code|cc-|password/.test(auto)) return { secret: true }
  element.scrollIntoView({ block: 'center', behavior: 'instant' })
  if (element.tagName === 'SELECT') {
    const option = [...element.options].find((o) => clean(o.text) === clean(text) || o.value === text)
    if (!option) return { problem: 'It has no option ' + JSON.stringify(text) + '. It has: ' + [...element.options].map((o) => clean(o.text)).join(' | ') }
    element.value = option.value
    element.dispatchEvent(new Event('input', { bubbles: true }))
    element.dispatchEvent(new Event('change', { bubbles: true }))
    return { chosen: true }
  }
  const field = element.tagName === 'INPUT' || element.tagName === 'TEXTAREA' || element.isContentEditable
  if (!field) return { problem: 'This is not a field to type into.' }
  if (element.disabled || element.readOnly) return { problem: 'This field cannot be changed now.' }
  element.focus()
  if (element.isContentEditable) {
    const range = document.createRange()
    range.selectNodeContents(element)
    const selection = getSelection()
    selection.removeAllRanges()
    selection.addRange(range)
  } else {
    element.select?.()
  }
  return { ready: true }
})(${JSON.stringify(ref)}, ${JSON.stringify(text)})`
}

/** Scrolls to an element, or the page a screen down or up. */
export function scrollScript(ref: string | null, down: boolean): string {
  return `((ref, down) => {
  ${SHARED}
  if (ref) {
    const element = find(ref)
    if (!element) return { missing: true }
    element.scrollIntoView({ block: 'center', behavior: 'instant' })
    return { done: true }
  }
  scrollBy({ top: (down ? 1 : -1) * innerHeight * 0.8, behavior: 'instant' })
  return { done: true }
})(${JSON.stringify(ref)}, ${down})`
}

/** Whether the page shows a text now. */
export function showsScript(text: string): string {
  return `(document.body?.innerText ?? '').includes(${JSON.stringify(text)})`
}

const ESCAPE_OVER = 'dialog[open], [role="menu"], [role="dialog"], [role="alertdialog"], [data-dim]'

const escapeHelpers = () => `
  const OVER = ${JSON.stringify(ESCAPE_OVER)}
  const styleOf = window.getComputedStyle.bind(window)
  const queryAll = Document.prototype.querySelectorAll.bind(document)
  const activeElement = () => {
    let el = document.activeElement
    while (el && el.shadowRoot?.activeElement) el = el.shadowRoot.activeElement
    return el
  }
  const parentOf = (el) => {
    if (el.parentElement) return el.parentElement
    const root = el.getRootNode?.()
    return typeof ShadowRoot !== 'undefined' && root instanceof ShadowRoot ? root.host : null
  }
  const isHidden = (el) => {
    const selfVis = styleOf(el).visibility
    if (selfVis === 'hidden' || selfVis === 'collapse') return true
    for (let cur = el; cur; cur = parentOf(cur)) {
      if (
        cur.hasAttribute?.('hidden') ||
        cur.getAttribute?.('aria-hidden') === 'true' ||
        cur.hasAttribute?.('inert') ||
        styleOf(cur).display === 'none'
      ) {
        return true
      }
    }
    return false
  }
  const hasVisibleOver = () => {
    for (const el of queryAll(OVER)) {
      if (!isHidden(el)) return true
    }
    return false
  }
  const isEditableTarget = (raw) => {
    const start = raw instanceof Element ? raw : raw instanceof Node ? raw.parentElement : null
    for (let cur = start; cur; cur = parentOf(cur)) {
      const tag = cur.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true
      if (cur.hasAttribute?.('contenteditable')) {
        const ce = (cur.getAttribute('contenteditable') || '').toLowerCase()
        if (ce === 'false') return false
        if (ce === '' || ce === 'true' || ce === 'plaintext-only') return true
      }
      if (cur instanceof HTMLElement && cur.isContentEditable) return true
    }
    return false
  }
  const isKeptEscape = (e, overAtPress, fieldAtPress, bubbled) =>
    Boolean(
      !bubbled.has(e) ||
        e.defaultPrevented ||
        e.isComposing ||
        overAtPress ||
        fieldAtPress ||
        isEditableTarget(activeElement()) ||
        hasVisibleOver(),
    )
`

/**
 * Watches Escape inside an isolated world of BrowserTool's main frame so Vecdo only takes trusted non-repeat Escape
 * unused by editable fields, visible modals, or page scripts (including dynamically added window listeners).
 */
export function escapeWatchScript(options?: { requireTrusted?: boolean }): string {
  const requireTrusted = options?.requireTrusted ?? true
  return `(() => {
  const sym = Symbol.for('vecdo.escape')
  if (globalThis[sym]) return
  ${escapeHelpers()}
  const requireTrusted = ${JSON.stringify(requireTrusted)}
  const schedule = window.setTimeout.bind(window)
  const bubbled = new WeakSet()
  const s = (globalThis[sym] = { seq: 0, read: 0, keep: false, waiters: [], stop: () => {} })
  const onBubble = (e) => {
    if (e.key === 'Escape') bubbled.add(e)
  }
  const onKeyDown = (e) => {
    if ((requireTrusted && !e.isTrusted) || e.repeat) return
    if (e.key !== 'Escape' || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return
    const raw = e.composedPath?.()[0] ?? e.target
    const overAtPress = hasVisibleOver()
    const fieldAtPress = isEditableTarget(raw)
    schedule(() => {
      s.keep = isKeptEscape(e, overAtPress, fieldAtPress, bubbled)
      s.seq += 1
      for (const done of s.waiters.splice(0)) done()
    }, 0)
  }
  s.stop = () => {
    window.removeEventListener('keydown', onKeyDown, true)
    window.removeEventListener('keydown', onBubble)
    delete globalThis[sym]
  }
  window.addEventListener('keydown', onKeyDown, true)
  window.addEventListener('keydown', onBubble)
})()`
}

/** Reports whether the page's current Escape press was kept by an input, visible modal or page listener. */
export function escapeCheckScript(): string {
  return `(() => {
  ${escapeHelpers()}
  const sym = Symbol.for('vecdo.escape')
  const s = globalThis[sym]
  const readResult = () => {
    if (s && s.seq > s.read) {
      s.read = s.seq
      return s.keep
    }
    return Boolean(isEditableTarget(activeElement()) || hasVisibleOver())
  }
  if (!s || s.seq > s.read) return Promise.resolve(readResult())
  return new Promise((resolve) => {
    let settled = false
    const finish = () => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      const index = s.waiters.indexOf(finish)
      if (index !== -1) s.waiters.splice(index, 1)
      resolve(readResult())
    }
    const timer = setTimeout(finish, 150)
    s.waiters.push(finish)
  })
})()`
}

/**
 * What says of itself that somebody chooses with it, like in a list, a switch or a calendar that a page made itself, and
 * what is drawn on, like a plan whose corners are set with clicks.
 */
const CHOICES = [
  ...['option', 'listbox', 'combobox', 'radio', 'checkbox', 'switch', 'menuitemradio', 'menuitemcheckbox'],
  ...['slider', 'spinbutton', 'gridcell'],
]
  .map((role) => `[role="${role}"]`)
  .concat('[aria-pressed]', 'canvas')
  .join(', ')
/** What somebody writes or chooses in. */
const FIELDS = 'input, select, textarea, [contenteditable]:not([contenteditable="false"])'

/**
 * Notes once something was typed, chosen or dropped in the page, by whoever, for `restScript`. That counts until the next
 * page comes, also when the field is empty again or gone, like in a form of several steps: what was written there then
 * stands in the page alone. An editor of its own says only `beforeinput` or `paste`, and what a script or a part of the
 * page chose counts too, although no hand did it.
 *
 * It also compares what the fields say while a script of an agent runs (`filledScript`), which may fill them in without
 * any event, press the button, and find them empty again. None of that leaves the page.
 */
export function typedWatchScript(): string {
  return `(() => {
  const sym = Symbol.for('vecdo.typed')
  if (globalThis[sym]) return
  const FIELDS = ${JSON.stringify(FIELDS)}
  const isTicked = (field) => field.type === 'checkbox' || field.type === 'radio'
  const says = (field) => {
    if (isTicked(field)) return field.checked
    return field.options ? [...field.options].map((option) => option.selected).join() : (field.value ?? field.innerHTML)
  }
  // One that came with the script says itself what was in it at first, but a list.
  const first = (field) => {
    if (isTicked(field)) return field.defaultChecked
    return field.options ? says(field) : (field.defaultValue ?? '')
  }
  // Also in the parts that the page keeps apart.
  const all = (root, found = []) => {
    for (const one of root.querySelectorAll('*')) {
      if (one.matches(FIELDS)) found.push(one)
      if (one.shadowRoot) all(one.shadowRoot, found)
    }
    return found
  }
  const typed = (globalThis[sym] = {
    any: false,
    said: null,
    keep: () => void (typed.said = new Map(all(document).map((field) => [field, says(field)]))),
    compare: (fields = all(document)) => {
      const isOther = (field) => says(field) !== (typed.said.get(field) ?? first(field))
      typed.any ||= [...typed.said.keys(), ...fields].some(isOther)
    },
  })
  const note = () => void (typed.any = true)
  const chooses = (e) => void (e.composedPath().some((one) => one.matches?.(${JSON.stringify(CHOICES)})) && note())
  const sends = (e) => {
    if (!typed.said || typed.any) return
    const roots = e.composedPath().filter((one) => one.querySelectorAll && !one.matches)
    typed.compare(roots.flatMap((root) => [...root.querySelectorAll(FIELDS)]))
  }
  const hear = (names, heard) => names.forEach((name) => window.addEventListener(name, heard, { capture: true, passive: true }))
  hear(['beforeinput', 'input', 'change', 'paste', 'cut', 'drop'], note)
  hear(['click', 'keydown'], chooses)
  hear(['pointerdown', 'mousedown', 'click', 'keydown', 'keypress', 'keyup', 'submit'], sends)
})()`
}

/**
 * Run before a script of an agent and `after` it, in the same page: what it filled in counts as typed. Of one that never
 * ends nobody knows that, so then something may have been typed.
 */
export function filledScript(after: boolean): string {
  return `((after) => {
  const typed = globalThis[Symbol.for('vecdo.typed')]
  if (!typed) return
  if (!after) {
    if (typed.said) typed.any = true
    return typed.keep()
  }
  if (typed.said) typed.compare()
  typed.said = null
})(${after})`
}

/**
 * What a page says before it rests (page-rest.ts): whether anybody pressed something in it, which Chromium knows also of
 * its frames, whether something was typed or chosen in it, and where it is scrolled to. Where nobody watched what was
 * typed, or a script of an agent still runs, something may have been.
 */
export function restScript(): string {
  return `(() => {
  const typed = globalThis[Symbol.for('vecdo.typed')]
  return {
    pressed: navigator.userActivation.hasBeenActive,
    holds: !typed || typed.any || typed.said !== null,
    x: window.scrollX,
    y: window.scrollY,
  }
})()`
}

/**
 * Whether a page says that something in it would be lost, as it says it to a browser that is about to leave it: like work
 * that it did not save yet or an upload that still goes on. It is asked last, because a page may also end its work then
 * or save a draft, as when it is left.
 */
export function leaveScript(): string {
  return `(() => {
  const leaving = document.createEvent('BeforeUnloadEvent')
  leaving.initEvent('beforeunload', false, true)
  window.dispatchEvent(leaving)
  return leaving.defaultPrevented || Boolean(leaving.returnValue)
})()`
}

/**
 * Scrolls a page that loaded again to where it was, as it grows, like one that first fetches what it shows: for some
 * seconds, and not once somebody, or the page itself, went elsewhere.
 */
export function scrollBackScript({ x, y }: { x: number; y: number }): string {
  return `(() => {
  const [left, top] = [${Number(x)}, ${Number(y)}]
  const until = performance.now() + 3000
  let at = { x: 0, y: 0 }
  const scroll = () => {
    if (window.scrollX !== at.x || window.scrollY !== at.y) return
    window.scrollTo({ left, top, behavior: 'instant' })
    at = { x: window.scrollX, y: window.scrollY }
    const there = Math.abs(at.x - left) < 1 && Math.abs(at.y - top) < 1
    if (!there && performance.now() < until) setTimeout(scroll, 50)
  }
  scroll()
})()`
}

/**
 * Self-contained Escape monitor injected at the start of embedded HTML artifacts (`vecdo-page://`). Keeps zero mutable
 * state on `window`/`globalThis` and notifies the parent window only when a plain Escape goes unused.
 */
export function artifactEscapeScript(token: string, options?: { requireTrusted?: boolean }): string {
  const requireTrusted = options?.requireTrusted ?? true
  return `(() => {
  ${escapeHelpers()}
  const token = ${JSON.stringify(token)}
  const requireTrusted = ${JSON.stringify(requireTrusted)}
  const addEvent = window.addEventListener.bind(window)
  const removeEvent = window.removeEventListener.bind(window)
  const post = window.parent.postMessage.bind(window.parent)
  const schedule = window.setTimeout.bind(window)
  const bubbled = new WeakSet()
  const onBubble = (e) => {
    if (e.key === 'Escape') bubbled.add(e)
  }
  const onKeyDown = (e) => {
    if ((requireTrusted && !e.isTrusted) || e.repeat) return
    if (e.key !== 'Escape' || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return
    const raw = e.composedPath?.()[0] ?? e.target
    const overAtPress = hasVisibleOver()
    const fieldAtPress = isEditableTarget(raw)
    schedule(() => {
      const kept = isKeptEscape(e, overAtPress, fieldAtPress, bubbled)
      if (!kept) post({ type: 'vecdo:page-escape', token }, '*')
    }, 0)
  }
  addEvent('keydown', onKeyDown, true)
  addEvent('keydown', onBubble)
  return () => {
    removeEvent('keydown', onKeyDown, true)
    removeEvent('keydown', onBubble)
  }
})()`
}
