import { type Chip, chipOf, lookOf, nameOf, type Part, partsOf, REF_SAYS, SECRET_SAYS } from './chips.ts'

// The words of a composer with its chips, in a box that the user edits in place (`contenteditable`). Chromium keeps the
// words in text nodes, with line breaks as "\n" because the box keeps its white space, and a chip is an element that
// cannot be edited inside, which a key deletes as a whole. These read the box into parts and draw parts into it.

/** The classes of a chip, from `Chip.module.css`. */
export interface ChipLook {
  chip: string
  file: string
  folder: string
  /** A file that stays where it is. */
  place: string
  secret: string
  /** Something that was picked from a list; `data-ref` says what, for its icon. */
  ref: string
  icon: string
  picture: string
  name: string
  remove: string
  /** One that ✕ takes out under the pointer. */
  removable: string
  /** One that shows a picture, larger than an icon. */
  pictured: string
}

/** What a chip shows besides its name: what its title says, like what is in a folder, and a picture of a picture. */
export interface ChipShown {
  detail: string | null
  picture: string | null
}

/** What a chip is said to be, for its title and for screen readers. */
function titleOf(chip: Chip, detail: string | null): string {
  if (chip.k === 'secret') return `${chip.name}\n${SECRET_SAYS}`
  if (chip.k === 'ref') return `${chip.name}\n${detail ?? REF_SAYS[chip.ref.kind]}`
  const what = chip.k === 'file' ? chip.name : chip.path
  return detail ? `${what}\n${detail}` : what
}

/** Whether a name can be cut here, and not inside a letter, like in front of its vowel in Burmese or in an emoji. */
const canCut = (name: string, at: number) =>
  !/[\p{M}\udc00-\udfff]/u.test(name.charAt(at)) && name.charAt(at - 1) !== '\u1039'

/** A name of at most `most` letters, with its middle left out, so that its end, like ".zip", still shows. */
function withoutMiddle(name: string, most: number): string {
  if (name.length <= most) return name
  const half = Math.floor((most - 1) / 2)
  let start = half
  while (start > 0 && !canCut(name, start)) start--
  let end = name.length - half
  while (end < name.length && !canCut(name, end)) end++
  return `${name.slice(0, start)}…${name.slice(end)}`
}

/** At most this many letters of a name show on a chip; its title has all of it. */
const SHOWN_NAME = 48

export const shortName = (name: string): string => withoutMiddle(name, SHOWN_NAME)

/** The names that macOS gives its screenshots, of which only the time tells one from another. */
const SCREENSHOT = /^Screen ?shot \d{4}-\d{2}-\d{2} at (.+)\.[a-z0-9]+$/i

/** At most this many letters of the name of a picture show: the picture next to it says more. */
const SHOWN_PICTURE_NAME = 24

/**
 * The name on the chip of a picture: the time of a screenshot, like "9.46.38 AM", since a row of them all starting with
 * "Screenshot 2026-12-17 at" says nothing; the start and end of any other. The whole name is in its large picture.
 */
export const pictureName = (name: string): string =>
  withoutMiddle(SCREENSHOT.exec(name)?.[1] ?? name, SHOWN_PICTURE_NAME)

/** The element of a chip: its icon or picture, its name, and ✕ to remove it under the pointer. */
export function chipElement(chip: Chip, look: ChipLook, shown: ChipShown): HTMLElement {
  const element = document.createElement('span')
  element.className = `${look.chip} ${look[lookOf(chip)]} ${look.removable}`
  element.contentEditable = 'false'
  element.draggable = true
  element.dataset.chip = JSON.stringify(chip)
  if (chip.k === 'ref') element.dataset.ref = chip.ref.kind
  // A picture says its name with its large picture (`ChipPeek`), and a tooltip would lie over that.
  if (shown.picture) {
    element.classList.add(look.pictured)
    element.setAttribute('aria-label', titleOf(chip, shown.detail))
    if (shown.detail) element.dataset.detail = shown.detail
  } else element.title = titleOf(chip, shown.detail)
  let icon: HTMLElement
  if (shown.picture) {
    icon = document.createElement('img')
    icon.className = look.picture
    icon.setAttribute('src', shown.picture)
    icon.setAttribute('alt', '')
  } else {
    icon = document.createElement('span')
    icon.className = look.icon
  }
  icon.setAttribute('aria-hidden', 'true')
  const remove = document.createElement('span')
  remove.className = look.remove
  remove.dataset.remove = ''
  remove.setAttribute('role', 'button')
  remove.setAttribute('aria-label', `Remove ${nameOf(chip)}`)
  const name = document.createElement('span')
  name.className = look.name
  name.textContent = shown.picture ? pictureName(nameOf(chip)) : shortName(nameOf(chip))
  if (shown.picture) element.append(icon, name, remove)
  else element.append(icon, remove, name)
  return element
}

/** The chip of an element of the box, `null` for anything else. */
export function chipAt(element: Element | null): { chip: Chip; element: HTMLElement } | null {
  const found = element?.closest<HTMLElement>('[data-chip]')
  if (!found?.dataset.chip) return null
  try {
    const chip = chipOf(JSON.parse(found.dataset.chip))
    return chip ? { chip, element: found } : null
  } catch {
    return null
  }
}

/** The nodes of parts, for the box. */
function nodesOf(parts: Part[], look: ChipLook, shownOf: (chip: Chip) => ChipShown): Node[] {
  return parts.map((part) =>
    typeof part === 'string' ? document.createTextNode(part) : chipElement(part, look, shownOf(part)),
  )
}

/**
 * Draws the text of a composer into the box. An empty last line needs a line break of its own after it, which reading
 * leaves out again.
 */
export function draw(box: HTMLElement, text: string, look: ChipLook, shownOf: (chip: Chip) => ChipShown): void {
  const nodes = nodesOf(partsOf(text), look, shownOf)
  if (text.endsWith('\n')) nodes.push(document.createTextNode('\n'))
  box.replaceChildren(...nodes)
}

/** The HTML of parts, to put them in where the cursor is with the editing of the box, which Undo takes back. */
export function htmlOf(parts: Part[], look: ChipLook, shownOf: (chip: Chip) => ChipShown): string {
  const holder = document.createElement('div')
  holder.append(...nodesOf(parts, look, shownOf))
  return holder.innerHTML
}

/** The elements that the editing makes of lines and paragraphs, like when a text with line breaks is pasted. */
const BLOCK = /^(DIV|P|LI|H[1-6]|PRE|BLOCKQUOTE)$/

/**
 * The parts of a box, or of a piece of it, like what is selected. Line breaks of the editing, as "\n" or as <br>, and
 * blocks that pasting or dragging may leave, are new lines. `whole`: the last line break of a whole box only makes
 * room for the cursor.
 */
export function partsOfNode(root: Node, whole: boolean): Part[] {
  const parts: Part[] = []
  let words = ''
  const add = (more: string) => {
    words += more
  }
  const flush = () => {
    if (words) parts.push(words)
    words = ''
  }
  const has = () => words !== '' || parts.length > 0
  const walk = (node: Node) => {
    for (const child of node.childNodes) {
      if (child.nodeType === Node.TEXT_NODE) {
        add((child.textContent ?? '').replace(/ /g, ' '))
        continue
      }
      if (!(child instanceof HTMLElement)) continue
      const found = child.dataset.chip !== undefined ? chipAt(child) : null
      if (found) {
        flush()
        parts.push(found.chip)
        continue
      }
      if (child.dataset.chip !== undefined) continue // a broken chip
      if (child.tagName === 'BR') {
        add('\n')
        continue
      }
      const block = BLOCK.test(child.tagName)
      if (block && has() && !words.endsWith('\n')) add('\n')
      walk(child)
    }
  }
  walk(root)
  flush()
  const last = parts.at(-1)
  if (whole && typeof last === 'string' && last.endsWith('\n')) {
    const shorter = last.slice(0, -1)
    if (shorter) parts[parts.length - 1] = shorter
    else parts.pop()
  }
  return parts
}

/** How long parts are in the flat text, where a chip is one letter. */
const flatLength = (parts: Part[]) => parts.reduce((sum, part) => sum + (typeof part === 'string' ? part.length : 1), 0)

/** Where a point of the box is in its flat text. */
export function offsetOf(box: HTMLElement, node: Node, offset: number): number {
  const range = document.createRange()
  range.setStart(box, 0)
  try {
    range.setEnd(node, offset)
  } catch {
    return flatLength(partsOfNode(box, true))
  }
  return flatLength(partsOfNode(range.cloneContents(), false))
}

/** What is selected in the box, as places of its flat text. `null` when the selection is not in the box. */
export function selectionOf(box: HTMLElement): { from: number; to: number } | null {
  const selection = getSelection()
  if (!selection || selection.rangeCount === 0) return null
  const range = selection.getRangeAt(0)
  if (!box.contains(range.startContainer) || !box.contains(range.endContainer)) return null
  const from = offsetOf(box, range.startContainer, range.startOffset)
  const to = range.collapsed ? from : offsetOf(box, range.endContainer, range.endOffset)
  return { from, to }
}

/**
 * The point of the box at a place of its flat text: in a text, or before a chip. It counts exactly as `partsOfNode`
 * reads: a block that the editing made of a line, like the <div> of a pasted line, is a new line only when the words
 * before it do not end with one already, like after an empty line, which is <div><br></div>.
 */
export function pointAt(box: Node, place: number): { node: Node; offset: number } | { before: Node } | null {
  let left = place
  let seen = false
  /** The words so far end with a line break, of a text or a <br>. */
  let broken = false
  const visit = (node: Node): ReturnType<typeof pointAt> => {
    for (const child of node.childNodes) {
      if (child.nodeType === Node.TEXT_NODE) {
        const text = child.textContent ?? ''
        if (left <= text.length) return { node: child, offset: left }
        left -= text.length
        if (text.length > 0) {
          seen = true
          broken = text.endsWith('\n')
        }
        continue
      }
      if (!(child instanceof HTMLElement)) continue
      if (child.dataset.chip !== undefined || child.tagName === 'BR') {
        if (left === 0) return { before: child }
        left -= 1
        seen = true
        broken = child.tagName === 'BR'
        continue
      }
      if (BLOCK.test(child.tagName) && seen && !broken) {
        if (left === 0) return { before: child }
        left -= 1
        broken = true
      }
      const inside = visit(child)
      if (inside) return inside
    }
    return null
  }
  return visit(box)
}

/** A range of the flat text of the box. */
export function rangeOf(box: HTMLElement, from: number, to: number): Range {
  const range = document.createRange()
  const set = (place: number, end: boolean) => {
    const point = pointAt(box, place)
    if (!point) {
      if (end) range.setEnd(box, box.childNodes.length)
      else range.setStart(box, box.childNodes.length)
    } else if ('before' in point) {
      if (end) range.setEndBefore(point.before)
      else range.setStartBefore(point.before)
    } else if (end) range.setEnd(point.node, point.offset)
    else range.setStart(point.node, point.offset)
  }
  set(from, false)
  set(to, true)
  return range
}

/** Selects a range of the flat text of the box, or puts the cursor at one place of it. */
export function select(box: HTMLElement, from: number, to = from): void {
  const selection = getSelection()
  const range = rangeOf(box, from, to)
  selection?.removeAllRanges()
  selection?.addRange(range)
}

/** Puts the cursor at the end of the words of a box. */
export function selectEnd(box: HTMLElement): void {
  select(box, flatLength(partsOfNode(box, true)))
}

/** The place of the flat text of the box under the pointer, like where something is dropped. */
export function placeAtPoint(box: HTMLElement, x: number, y: number): number | null {
  const range = document.caretRangeFromPoint?.(x, y)
  if (!range || !box.contains(range.startContainer)) return null
  return offsetOf(box, range.startContainer, range.startOffset)
}
