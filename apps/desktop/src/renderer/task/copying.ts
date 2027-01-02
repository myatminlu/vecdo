import { findStatus, type StatusSection, taskIdOf, withoutTaskLinks } from '@vecdo/protocol'
import { type Chip, CLIP_TYPE, chipOf, clipOf, type Part, plainOf, wordOf } from '../composer/chips.ts'
import { decodedUrl, readableUrl } from './markdown.ts'

// What a copy from the chat puts on the clipboard, as the owner asked on 2026-12-10: words that are ready to paste into
// any app, like Messenger, Notes, Mail or Sheets. Points of a list start with "- ", numbered ones keep their numbers,
// headings, bold, links and code lose their Markdown signs, and the lines and blank lines stay as the chat shows them.
// Next to it goes clean HTML with the same structure and none of the app's colours or fonts, which Notes, Docs and Mail
// show in their own style. Letters are copied as they are, byte for byte: nothing is normalized, and no zero-width
// character of Burmese is added or removed.

/** Words of a line, with what makes them strong, a link or code, for the HTML. */
export type Inline =
  | { kind: 'text'; text: string }
  | { kind: 'break' }
  | { kind: 'mark'; tag: Mark; children: Inline[] }
  /** `whole`: all of its words are selected, so that its address goes after them. */
  | { kind: 'link'; href: string; whole: boolean; children: Inline[] }
  | { kind: 'chip'; chip: Chip }

type Mark = 'strong' | 'em' | 'code' | 'del'

/** A part of what was copied. */
export type Block =
  | { kind: 'paragraph'; words: Inline[] }
  | { kind: 'heading'; level: number; words: Inline[] }
  | { kind: 'list'; ordered: boolean; items: Item[] }
  | { kind: 'code'; text: string }
  | { kind: 'table'; rows: Row[] }
  | { kind: 'quote'; blocks: Block[] }

/** A point of a list: its number in an ordered list, whether it is ticked in a task list, and what it says. */
export interface Item {
  number: number | null
  checked: boolean | null
  blocks: Block[]
}

/** A row of a table: a row of headings, or of cells. */
export interface Row {
  head: boolean
  cells: Inline[][]
}

/** What a copy puts on the clipboard. `clip`: for Vecdo's own composers, only when files or folders are among it. */
export interface Copied {
  plain: string
  html: string
  clip: string | null
}

/** Where the files of messages came from and the home folder, for the words of their chips, see `plainOf`. */
export interface ChipPlaces {
  fromOf: (id: string) => string | null
  home: string | null
}

const NONE: ChipPlaces = { fromOf: () => null, home: null }

/** Marked by the parts of the chat that are no words of a message, like Copy, a time or a summary of steps. */
export const SKIP = 'skip'

/**
 * Marks a part of the page whose words a copy reads, like the chat and the card of a question under it: a selection that
 * runs from one into another reads both, and nothing between them, like the composer.
 */
export const AREA = 'data-copy-area'

const TEXT = 3
const ELEMENT = 1
/** `NodeFilter.SHOW_TEXT`, for a walk over the texts of an element. */
const SHOW_TEXT = 4
/** `Node.DOCUMENT_POSITION_FOLLOWING`. */
const FOLLOWING = 4

/** Elements whose words are not what they show, or nothing to copy. */
const NEVER = new Set(['SCRIPT', 'STYLE', 'TEMPLATE', 'NOSCRIPT', 'SVG', 'CANVAS', 'IFRAME', 'TEXTAREA', 'SELECT'])
/** Where a link leads. `null` for the name of a task, which opens only in Vecdo: a copy has its words alone. */
function pageOf(link: Element): string | null {
  const href = link.getAttribute('href')
  return href && taskIdOf(href) ? null : href
}

const MARKS: Record<string, Mark> = {
  STRONG: 'strong',
  B: 'strong',
  EM: 'em',
  I: 'em',
  CODE: 'code',
  DEL: 'del',
  S: 'del',
}
const BLOCKS = new Set(['block', 'flex', 'grid', 'list-item', 'table', 'flow-root', 'table-row', 'table-cell'])

/**
 * What copying a selection gives: its blocks as plain words and as HTML. `null` when it holds nothing to copy that the
 * browser would not copy the same way, like a selection in a part of the chat that is no message.
 */
export function copiedOf(range: Range, places: ChipPlaces = NONE): Copied | null {
  const blocks = blocksOfRange(range)
  return blocks.length > 0 ? copiedOfBlocks(blocks, places) : null
}

/** The blocks of a selection, from the element that holds all of it. */
function blocksOfRange(range: Range): Block[] {
  if (range.collapsed) return []
  const reader = new Reader(range)
  const root = reader.rootOf(range.commonAncestorContainer)
  return root ? reader.blocksOfRoot(root) : []
}

/** The words of a selection in an element, as a copy of them has them, for a reply to only these. */
export function wordsIn(range: Range, element: Element): string {
  if (!touches(range, element)) return ''
  return plainOf(partsOf(blocksOfRange(partIn(range, element))), NONE.fromOf, NONE.home).trim()
}

/** The blocks of the whole of an element, like an answer for Copy at the end of its turn. */
export function blocksOfElement(element: Element): Block[] {
  const range = element.ownerDocument.createRange()
  range.selectNodeContents(element)
  return new Reader(range).blocksOfRoot(element)
}

/** The plain words, the HTML and, with chips among them, what Vecdo's composers paste back as the same chips. */
export function copiedOfBlocks(blocks: Block[], places: ChipPlaces = NONE): Copied {
  const parts = partsOf(blocks)
  const hasChips = parts.some((part) => typeof part !== 'string')
  const [only] = blocks
  return {
    plain: plainOf(parts, places.fromOf, places.home),
    // Words of one paragraph go among the words where they are pasted, not as a paragraph of their own.
    html:
      blocks.length === 1 && only?.kind === 'paragraph'
        ? `${CHARSET}${inlineHtml(only.words, places)}`
        : htmlOf(blocks, places),
    clip: hasChips ? clipOf(parts) : null,
  }
}

/**
 * Puts the selection in `container` on the clipboard of a copy event as ready words and clean HTML, instead of what the
 * browser would put there. A selection that runs out of it reads the other copy areas it reaches too, like the card of a
 * question under the chat, and nothing else, like the composer. Leaves the copy to the browser in a field, for a
 * selection that neither starts nor ends in `container`, like after ⌘A, and in parts of the chat that are no message.
 * Whether it did.
 */
export function copySelection(event: ClipboardEvent, container: Element, places: ChipPlaces = NONE): boolean {
  const data = event.clipboardData
  const target = event.target as Node | null
  if (!data) return false
  const field = target?.nodeType === ELEMENT ? (target as Element) : (target?.parentElement ?? null)
  if (field?.closest('input, textarea, [contenteditable]:not([contenteditable="false"])')) return false
  const selection = container.ownerDocument.getSelection()
  if (!selection || selection.rangeCount === 0 || selection.isCollapsed) return false
  const range = selection.getRangeAt(0)
  if (!container.contains(range.startContainer) && !container.contains(range.endContainer)) return false
  const blocks = areasOf(range, container).flatMap((area) => blocksOfRange(partIn(range, area)))
  if (blocks.length === 0) return false
  const copied = copiedOfBlocks(blocks, places)
  event.preventDefault()
  data.setData('text/plain', copied.plain)
  data.setData('text/html', copied.html)
  if (copied.clip) data.setData(CLIP_TYPE, copied.clip)
  return true
}

/** `container` and the other copy areas that a selection reaches, in the order of the page; one inside another is read with it. */
function areasOf(range: Range, container: Element): Element[] {
  const reached = [...container.ownerDocument.querySelectorAll(`[${AREA}]`)].filter((area) => touches(range, area))
  const areas = reached.includes(container)
    ? reached
    : [...reached, container].sort((one, other) => (one.compareDocumentPosition(other) & FOLLOWING ? -1 : 1))
  return areas.filter((area) => !areas.some((other) => other !== area && other.contains(area)))
}

/** The part of a selection in an element that it reaches, cut at the edges of the element. */
function partIn(range: Range, element: Element): Range {
  const part = range.cloneRange()
  if (!element.contains(range.startContainer)) part.setStart(element, 0)
  if (!element.contains(range.endContainer)) part.setEnd(element, element.childNodes.length)
  return part
}

/** Whether a node is in a selection, also in part. */
function touches(range: Range, node: Node): boolean {
  try {
    return range.intersectsNode(node)
  } catch {
    return false
  }
}

/** Reads the selected part of the page into blocks, from the elements as the window shows them. */
class Reader {
  readonly #range: Range
  readonly #window: Window | null
  /** The tick boxes of task lists, which go in front of their points instead. */
  readonly #ticks = new Set<Element>()
  /** The styles the window computed, asked once for each element of a copy. */
  readonly #styles = new Map<Element, CSSStyleDeclaration | null>()

  constructor(range: Range) {
    this.#range = range
    this.#window = range.startContainer.ownerDocument?.defaultView ?? null
  }

  /**
   * The element that holds the whole selection, up to the nearest block, so that words in one paragraph or point come
   * as they are, without the sign of their point. `null` inside a part that is no message, which the browser copies.
   */
  rootOf(node: Node): Element | null {
    let root: Element | null = node.nodeType === ELEMENT ? (node as Element) : node.parentElement
    while (root && !this.#isBlock(root) && root.parentElement) root = root.parentElement
    for (let at: Element | null = root; at; at = at.parentElement) if (this.#isSkipped(at)) return null
    return root
  }

  /** The blocks of the selection within its root. */
  blocksOfRoot(root: Element): Block[] {
    // A part that says its words itself, like a line of a main chat, says them also for a selection inside it.
    const said = root.getAttribute('data-copy-text')
    if (said !== null) {
      return said && this.#hasSelectedWords(root) ? [{ kind: 'paragraph', words: [{ kind: 'text', text: said }] }] : []
    }
    // Parts side by side, like the options of a question, as points.
    if (root.getAttribute('data-copy') === 'list') return present(this.#points(root))
    const tag = root.tagName
    if (tag === 'LI') {
      // Words of one point come as they are. With more of it, like its points under it, it keeps its own sign.
      const inside: Block[] = []
      this.#blocksIn(root, inside)
      const list = root.parentElement
      const [only] = inside
      if ((inside.length === 1 && only?.kind === 'paragraph') || !list || !/^(UL|OL)$/.test(list.tagName)) return inside
      return present(this.#list(list))
    }
    if (tag === 'UL' || tag === 'OL') return present(this.#list(root))
    if (tag === 'PRE') return present(this.#code(root))
    if (tag === 'TABLE' || tag === 'THEAD' || tag === 'TBODY' || tag === 'TFOOT' || tag === 'TR') {
      const table = root.closest('table')
      return table ? present(this.#table(table)) : []
    }
    if (/^(P|H[1-6]|TD|TH)$/.test(tag)) {
      const words = this.#wordsOf(root)
      return words.length > 0 ? [{ kind: 'paragraph', words }] : []
    }
    const blocks: Block[] = []
    this.#blocksIn(root, blocks)
    return blocks
  }

  /** The blocks among the children of an element, with the words between them as paragraphs. */
  #blocksIn(element: Element, out: Block[]): void {
    let words = new Words()
    const flush = () => {
      const done = words.done()
      if (done.length > 0) out.push({ kind: 'paragraph', words: done })
      words = new Words()
    }
    for (const child of element.childNodes) {
      if (!this.#touches(child)) continue
      if (child.nodeType === TEXT) {
        words.text(this.#sliceOf(child as Text), this.#whiteSpaceOf(element))
        continue
      }
      if (child.nodeType !== ELEMENT) continue
      const inner = child as Element
      if (this.#isSkipped(inner)) continue
      if (this.#isBlock(inner)) {
        flush()
        this.#block(inner, out)
      } else this.#inline(inner, words)
    }
    flush()
  }

  /** A block among others, as what it is. */
  #block(element: Element, out: Block[]): void {
    const tag = element.tagName
    const said = element.getAttribute('data-copy-text')
    if (said !== null) {
      if (said && this.#hasSelectedWords(element))
        out.push({ kind: 'paragraph', words: [{ kind: 'text', text: said }] })
      return
    }
    if (/^H[1-6]$/.test(tag)) {
      const words = this.#wordsOf(element)
      const level = integerOf(element.getAttribute('data-level')) ?? Number(tag[1])
      if (words.length > 0) out.push({ kind: 'heading', level, words })
    } else if (tag === 'P' || tag === 'TD' || tag === 'TH' || tag === 'DT' || tag === 'DD') {
      const words = this.#wordsOf(element)
      if (words.length > 0) out.push({ kind: 'paragraph', words })
    } else if (tag === 'UL' || tag === 'OL') out.push(...present(this.#list(element)))
    else if (tag === 'PRE') out.push(...present(this.#code(element)))
    else if (tag === 'TABLE') out.push(...present(this.#table(element)))
    else if (tag === 'BLOCKQUOTE') {
      const blocks: Block[] = []
      this.#blocksIn(element, blocks)
      if (blocks.length > 0) out.push({ kind: 'quote', blocks })
    } else if (element.getAttribute('data-copy') === 'list') out.push(...present(this.#points(element)))
    else if (tag !== 'HR') this.#blocksIn(element, out)
  }

  /** Parts that the chat shows side by side, like the options of a question, as the points of a list. */
  #points(element: Element): Block | null {
    const items: Item[] = []
    for (const child of element.children) {
      if (!this.#touches(child) || this.#isSkipped(child)) continue
      const blocks: Block[] = []
      if (this.#isBlock(child)) this.#block(child, blocks)
      else {
        const words = this.#wordsOf(child)
        if (words.length > 0) blocks.push({ kind: 'paragraph', words })
      }
      if (blocks.length > 0) items.push({ number: null, checked: null, blocks })
    }
    return items.length > 0 ? { kind: 'list', ordered: false, items } : null
  }

  /** A list with the real numbers of its points, also when only some of them are selected. */
  #list(element: Element): Block | null {
    const ordered = element.tagName === 'OL'
    let next = ordered ? (integerOf(element.getAttribute('start')) ?? 1) : null
    const items: Item[] = []
    for (const child of element.children) {
      if (child.tagName !== 'LI') continue
      const value = ordered ? integerOf(child.getAttribute('value')) : null
      const number = value ?? next
      if (next !== null) next = (number ?? next) + 1
      if (!this.#touches(child) || this.#isSkipped(child)) continue
      const tick = child.querySelector(
        ':scope > input[type="checkbox"], :scope > p:first-child > input[type="checkbox"]',
      )
      if (tick) this.#ticks.add(tick)
      const blocks: Block[] = []
      this.#blocksIn(child, blocks)
      if (blocks.length === 0) continue
      items.push({ number, checked: tick ? (tick as HTMLInputElement).checked : null, blocks })
    }
    return items.length > 0 ? { kind: 'list', ordered, items } : null
  }

  /** A block of code: its selected letters exactly. */
  #code(element: Element): Block | null {
    let text = ''
    const walk = (node: Node) => {
      for (const child of node.childNodes) {
        if (!this.#touches(child)) continue
        if (child.nodeType === TEXT) text += this.#sliceOf(child as Text)
        else if (child.nodeType === ELEMENT && !this.#isSkipped(child as Element)) {
          if ((child as Element).tagName === 'BR') text += '\n'
          else walk(child)
        }
      }
    }
    walk(element)
    text = text.replace(/\n$/, '')
    return text ? { kind: 'code', text } : null
  }

  /** A table, by the rows and cells that are selected. */
  #table(element: Element): Block | null {
    const rows: Row[] = []
    for (const row of element.querySelectorAll('tr')) {
      if (row.closest('table') !== element || !this.#touches(row) || this.#isSkipped(row)) continue
      const cells: Inline[][] = []
      let head = true
      for (const cell of row.children) {
        if (cell.tagName !== 'TD' && cell.tagName !== 'TH') continue
        if (!this.#touches(cell) || this.#isSkipped(cell)) continue
        const words = this.#wordsOf(cell)
        if (words.length === 0 && this.#onlyAtItsEdge(cell)) continue
        if (cell.tagName === 'TD') head = false
        cells.push(words)
      }
      if (cells.length > 0) rows.push({ head, cells })
    }
    return rows.length > 0 ? { kind: 'table', rows } : null
  }

  /**
   * Whether a cell without selected words is only reached at its edge: the selection ends at its start, like a triple
   * click on the paragraph above a table, or starts at the end of its words. An empty cell that the selection goes
   * through stays, so that the columns stay in their places.
   */
  #onlyAtItsEdge(cell: Element): boolean {
    const range = this.#range
    if (cell.contains(range.endContainer)) return true
    return cell.contains(range.startContainer) && hasLetters(cell.textContent ?? '')
  }

  /**
   * Whether some words or a picture of an element are selected, not only its edge, like a selection that ends at the
   * start of a card or begins after its last letter. What is not copied does not count: a selection that only reaches
   * the name or a button on the folded line of a question has none of its question.
   */
  #hasSelectedWords(element: Element): boolean {
    for (const child of element.childNodes) {
      if (!this.#touches(child)) continue
      if (child.nodeType === TEXT) {
        if (hasLetters(this.#sliceOf(child as Text))) return true
      } else if (child.nodeType === ELEMENT && !this.#isSkipped(child as Element)) {
        if ((child as Element).tagName === 'IMG' || this.#hasSelectedWords(child as Element)) return true
      }
    }
    return false
  }

  /** Whether all the words of an element are selected, like all of a link. A picture alone counts as whole. */
  #isWhole(element: Element): boolean {
    const walker = element.ownerDocument.createTreeWalker(element, SHOW_TEXT)
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const text = node as Text
      if (!hasLetters(text.data)) continue
      if (!this.#touches(text) || trimmed(this.#sliceOf(text)) !== trimmed(text.data)) return false
    }
    return true
  }

  /** The words of an element as one paragraph, where a block inside it, rare in a line, starts a new line. */
  #wordsOf(element: Element): Inline[] {
    const words = new Words()
    this.#inlineChildren(element, words)
    return words.done()
  }

  #inlineChildren(element: Element, words: Words): void {
    for (const child of element.childNodes) {
      if (!this.#touches(child)) continue
      if (child.nodeType === TEXT) words.text(this.#sliceOf(child as Text), this.#whiteSpaceOf(element))
      else if (child.nodeType === ELEMENT && !this.#isSkipped(child as Element)) this.#inline(child as Element, words)
    }
  }

  /** An element among words: a mark, a link, a chip, a picture, a tick box, or more words. */
  #inline(element: Element, words: Words): void {
    const tag = element.tagName
    const href = tag === 'A' ? pageOf(element) : null
    const said = element.getAttribute('data-copy-text')
    if (said !== null) {
      if (!this.#hasSelectedWords(element)) return
      // A link that shows less than was written, like the number of a pull request, stays one.
      if (href) words.open({ kind: 'link', href, whole: true, children: [] })
      words.text(said, 'pre')
      if (href) words.close()
      return
    }
    const chip = element.getAttribute('data-chip')
    if (chip !== null) {
      const found = chipOf(parsed(chip))
      if (found) words.chip(found)
      return
    }
    if (tag === 'BR') {
      words.break()
      return
    }
    if (tag === 'IMG') {
      words.text(element.getAttribute('alt') ?? '', 'normal')
      return
    }
    if (tag === 'INPUT') {
      const input = element as HTMLInputElement
      if (input.type === 'checkbox' && !this.#ticks.has(input)) words.text(input.checked ? '☑ ' : '☐ ', 'pre')
      return
    }
    const block = this.#isBlock(element)
    if (block) words.break()
    const mark = MARKS[tag]
    if (mark) words.open({ kind: 'mark', tag: mark, children: [] })
    else if (href) words.open({ kind: 'link', href, whole: this.#isWhole(element), children: [] })
    this.#inlineChildren(element, words)
    if (mark || href) words.close()
    if (block) words.break()
  }

  /** Whether a node is in the selection, also in part. */
  #touches(node: Node): boolean {
    return touches(this.#range, node)
  }

  /** The selected letters of a text. */
  #sliceOf(text: Text): string {
    const range = this.#range
    const start = range.startContainer === text ? range.startOffset : 0
    const end = range.endContainer === text ? range.endOffset : text.data.length
    return text.data.slice(start, end)
  }

  #style(element: Element): CSSStyleDeclaration | null {
    const known = this.#styles.get(element)
    if (known !== undefined) return known
    let style: CSSStyleDeclaration | null = null
    try {
      style = this.#window?.getComputedStyle(element) ?? null
    } catch {
      // No window, like for a part that is not in a page.
    }
    this.#styles.set(element, style)
    return style
  }

  /** Whether an element is a block as the window shows it, like a paragraph, or among words, like a link. */
  #isBlock(element: Element): boolean {
    const display = this.#style(element)?.display
    if (display) return BLOCKS.has(display)
    return /^(DIV|P|UL|OL|LI|PRE|TABLE|TR|TD|TH|BLOCKQUOTE|H[1-6]|SECTION|ARTICLE|HEADER|FOOTER|HR)$/.test(
      element.tagName,
    )
  }

  /** How the window shows the spaces and line breaks of a text in an element. */
  #whiteSpaceOf(element: Element): WhiteSpace {
    const value = this.#style(element)?.whiteSpace ?? (element.closest('pre') ? 'pre' : 'normal')
    if (value === 'pre' || value === 'pre-wrap' || value === 'break-spaces') return 'pre'
    return value === 'pre-line' ? 'pre-line' : 'normal'
  }

  /** What is not copied: what the window does not show, what is no words, and the parts marked as no message. */
  #isSkipped(element: Element): boolean {
    if (NEVER.has(element.tagName.toUpperCase())) return true
    if (element.getAttribute('data-copy') === SKIP || element.getAttribute('aria-hidden') === 'true') return true
    if ((element as HTMLElement).hidden) return true
    const style = this.#style(element)
    return style?.display === 'none' || style?.visibility === 'hidden'
  }
}

/** How spaces and line breaks show: collapsed, kept, or only the line breaks kept. */
type WhiteSpace = 'normal' | 'pre' | 'pre-line'

/**
 * The words of one paragraph, collected in order, with the spaces that the window shows: in a normal paragraph, runs of
 * spaces and line breaks are one space, and there are none at the start or the end of a line. Only the spaces of ASCII
 * are touched, never a no-break or a zero-width space.
 */
class Words {
  readonly #root: Inline[] = []
  readonly #open: Inline[][] = [this.#root]
  /** A space that shows only when more words come on the same line. */
  #space = false
  /** The last that was put is such a space, which a next one joins, like the space before a link. */
  #spaced = false
  #lineStart = true

  text(text: string, whiteSpace: WhiteSpace): void {
    if (!text) return
    if (whiteSpace === 'pre') {
      this.#put(text)
      this.#lineStart = text.endsWith('\n')
      return
    }
    const lines = whiteSpace === 'pre-line' ? text.split('\n') : [text]
    lines.forEach((line, index) => {
      if (index > 0) this.break()
      this.#collapsed(line)
    })
  }

  /** Words whose runs of spaces and line breaks show as one space, and as none at the start of a line. */
  #collapsed(text: string): void {
    const words = text.replace(/[ \t\n\r\f]+/g, ' ')
    let from = 0
    let to = words.length
    if (words.startsWith(' ')) {
      from = 1
      this.#spaceAhead()
    }
    const trailing = to > from && words.endsWith(' ')
    if (trailing) to -= 1
    this.#put(words.slice(from, to))
    if (trailing) this.#spaceAhead()
  }

  #spaceAhead(): void {
    if (!this.#lineStart && !this.#spaced) this.#space = true
  }

  /** Puts the space that waits, where words come after it. */
  #spaceNow(into: Inline[]): void {
    if (!this.#space) return
    into.push({ kind: 'text', text: ' ' })
    this.#space = false
    this.#spaced = true
  }

  #put(text: string): void {
    if (!text) return
    const into = this.#open.at(-1) as Inline[]
    this.#spaceNow(into)
    this.#spaced = false
    this.#lineStart = false
    const last = into.at(-1)
    if (last?.kind === 'text') last.text += text
    else into.push({ kind: 'text', text })
  }

  break(): void {
    if (this.#isEmpty() && this.#lineStart) return
    this.#space = false
    this.#spaced = false
    ;(this.#open.at(-1) as Inline[]).push({ kind: 'break' })
    this.#lineStart = true
  }

  chip(chip: Chip): void {
    const into = this.#open.at(-1) as Inline[]
    this.#spaceNow(into)
    this.#spaced = false
    this.#lineStart = false
    into.push({ kind: 'chip', chip })
  }

  /** A mark or a link, whose words come next. A space before it goes before it, not into it. */
  open(inline: Inline & { children: Inline[] }): void {
    const into = this.#open.at(-1) as Inline[]
    this.#spaceNow(into)
    into.push(inline)
    this.#open.push(inline.children)
  }

  close(): void {
    if (this.#open.length > 1) this.#open.pop()
  }

  #isEmpty(): boolean {
    return !hasWords(this.#root)
  }

  /** The words, without empty marks and without line breaks at the start or the end. */
  done(): Inline[] {
    const pruned = prune(this.#root)
    while (pruned[0]?.kind === 'break') pruned.shift()
    while (pruned.at(-1)?.kind === 'break') pruned.pop()
    return hasWords(pruned) ? pruned : []
  }
}

/** Without marks and links that hold no words. */
function prune(words: Inline[]): Inline[] {
  return words.flatMap((word): Inline[] => {
    if (word.kind !== 'mark' && word.kind !== 'link') return word.kind === 'text' && !word.text ? [] : [word]
    const children = prune(word.children)
    return hasWords(children) ? [{ ...word, children }] : []
  })
}

/** Whether there is more than spaces and line breaks of ASCII. A no-break or zero-width space is a letter. */
const hasLetters = (text: string) => /[^ \t\n\r\f]/.test(text)

/** Whether there are words, not only spaces and line breaks of ASCII. */
const hasWords = (words: Inline[]): boolean =>
  words.some((word) =>
    word.kind === 'text'
      ? hasLetters(word.text)
      : word.kind === 'chip' || (word.kind !== 'break' && hasWords(word.children)),
  )

/** Without spaces and line breaks of ASCII at the start and the end. */
const trimmed = (text: string) => text.replace(/^[ \t\n\r\f]+|[ \t\n\r\f]+$/g, '')

const present = (block: Block | null): Block[] => (block ? [block] : [])

const integerOf = (value: string | null): number | null =>
  value && /^-?\d+$/.test(value.trim()) ? Number(value) : null

function parsed(json: string): unknown {
  try {
    return JSON.parse(json)
  } catch {
    return null
  }
}

// ---- Plain words ----

/**
 * The words of a whole link: its text as the chat shows it, and its address after it unless the text is the address,
 * like `www.example.com` or a mail address.
 */
function linkText(href: string, text: string): string {
  // Whether the text is the address: also when one of them has %-codes and the other the letters, like Markdown makes of
  // `မြန်မာ` or `filter[status]`, and the other way round, like an address copied from the bar of a browser. Read back
  // as the chat does it, also around a code that is no letter.
  const bare = (value: string) =>
    decodedUrl(value)
      .replace(/^(?:https?:\/\/|mailto:)/i, '')
      .replace(/\/$/, '')
  if (!text) return readableUrl(href)
  if (bare(text) === bare(href)) return text
  return `${text} (${readableUrl(href)})`
}

/** The words of inline parts as lines, each a list of parts, where chips stay chips for Vecdo's own composers. */
function linesOf(words: Inline[]): Part[][] {
  const lines: Part[][] = [[]]
  const add = (part: Part) => {
    const line = lines.at(-1) as Part[]
    const last = line.at(-1)
    if (typeof part === 'string' && typeof last === 'string') line[line.length - 1] = last + part
    else line.push(part)
  }
  const walk = (inline: Inline[]) => {
    for (const word of inline) {
      if (word.kind === 'text') {
        word.text.split('\n').forEach((piece, index) => {
          if (index > 0) lines.push([])
          if (piece) add(piece)
        })
      } else if (word.kind === 'break') lines.push([])
      else if (word.kind === 'chip') add(word.chip)
      // A part of a link is the letters that are selected, without its address.
      else if (word.kind === 'link') add(word.whole ? linkText(word.href, flat(word.children)) : flat(word.children))
      else walk(word.children)
    }
  }
  walk(words)
  return lines
}

/** The words of inline parts on one line, like a cell or a link, with the readable words of chips. */
function flat(words: Inline[]): string {
  return linesOf(words)
    .map((line) =>
      line
        .map((part) =>
          typeof part === 'string' ? part : part.k === 'file' ? part.name : part.k === 'ref' ? wordOf(part) : part.path,
        )
        .join(''),
    )
    .join(' ')
}

/** The plain lines of blocks, each with what goes in front of it. */
function plainLines(blocks: Block[], indent: string, tight: boolean): Part[][] {
  const out: Part[][] = []
  blocks.forEach((block, index) => {
    if (index > 0 && !tight) out.push([])
    out.push(...blockLines(block, indent))
  })
  return out
}

function blockLines(block: Block, indent: string): Part[][] {
  const prefixed = (lines: Part[][], first: string, rest: string) =>
    lines.map((line, index) => [index === 0 ? first : rest, ...line].filter((part) => part !== ''))
  switch (block.kind) {
    case 'paragraph':
    case 'heading':
      return prefixed(linesOf(block.words), indent, indent)
    case 'code':
      return block.text.split('\n').map((line) => (indent || line ? [indent + line] : []))
    case 'quote':
      return plainLines(block.blocks, indent, false)
    case 'table':
      // Cells apart by tabs and rows by lines, as Sheets and Excel read a paste.
      return block.rows.map((row) => [row.cells.map((cell) => flat(cell).replace(/[\t\n]/g, ' ')).join('\t')])
    case 'list':
      return block.items.flatMap((item) => {
        const sign = item.number === null ? '- ' : `${item.number}. `
        const tick = item.checked === null ? '' : item.checked ? '☑ ' : '☐ '
        const inner = `${indent}  `
        const lines = item.blocks.flatMap((inside, index) => {
          if (inside.kind === 'list') {
            const nested = blockLines(inside, inner)
            // Like "2. - a point under it", when the point has no words of its own or they are not selected.
            const [first, ...rest] = nested
            const head = first?.[0]
            if (index > 0 || !first || typeof head !== 'string' || !head.startsWith(inner)) return nested
            return [[`${indent}${sign}${tick}`, head.slice(inner.length), ...first.slice(1)], ...rest]
          }
          const own = blockLines(inside, '')
          return own.map((line, at) => {
            if (index === 0 && at === 0) return [`${indent}${sign}${tick}`, ...line]
            return line.length === 0 ? [] : [inner, ...line]
          })
        })
        return lines.length > 0 ? lines : [[`${indent}${sign}${tick}`.trimEnd()]]
      })
  }
}

/** The plain words of blocks, as parts: words, and the chips of files and folders. */
export function partsOf(blocks: Block[]): Part[] {
  const lines = plainLines(blocks, '', false)
  const parts: Part[] = []
  lines.forEach((line, index) => {
    if (index > 0) parts.push('\n')
    parts.push(...line)
  })
  // One run of words for each line, as the composers read them.
  return parts.reduce<Part[]>((joined, part) => {
    const last = joined.at(-1)
    if (typeof part === 'string' && typeof last === 'string') joined[joined.length - 1] = last + part
    else joined.push(part)
    return joined
  }, [])
}

// ---- HTML ----

/** So that apps that read HTML in another code read Burmese right. */
const CHARSET = '<meta charset="utf-8">'

const escaped = (text: string) =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

function inlineHtml(words: Inline[], places: ChipPlaces): string {
  return words
    .map((word) => {
      if (word.kind === 'text') return escaped(word.text).replace(/\n/g, '<br>')
      if (word.kind === 'break') return '<br>'
      if (word.kind === 'chip') return escaped(plainOf([word.chip], places.fromOf, places.home))
      // Only addresses of the web and of mail stay links: nothing else should run where the HTML is pasted.
      if (word.kind === 'link')
        return /^(https?:|mailto:)/i.test(word.href)
          ? `<a href="${escaped(word.href)}">${inlineHtml(word.children, places)}</a>`
          : inlineHtml(word.children, places)
      return `<${word.tag}>${inlineHtml(word.children, places)}</${word.tag}>`
    })
    .join('')
}

function blockHtml(block: Block, places: ChipPlaces): string {
  switch (block.kind) {
    case 'paragraph':
      return `<p>${inlineHtml(block.words, places)}</p>`
    case 'heading': {
      const level = Math.min(6, Math.max(1, block.level))
      return `<h${level}>${inlineHtml(block.words, places)}</h${level}>`
    }
    case 'code':
      return `<pre><code>${escaped(block.text)}</code></pre>`
    case 'quote':
      return `<blockquote>${block.blocks.map((inside) => blockHtml(inside, places)).join('')}</blockquote>`
    case 'table':
      return `<table>${block.rows
        .map((row) => {
          const tag = row.head ? 'th' : 'td'
          return `<tr>${row.cells.map((cell) => `<${tag}>${inlineHtml(cell, places)}</${tag}>`).join('')}</tr>`
        })
        .join('')}</table>`
    case 'list': {
      const first = block.items[0]?.number ?? 1
      const open = block.ordered ? (first === 1 ? '<ol>' : `<ol start="${first}">`) : '<ul>'
      const items = block.items.map((item) => {
        const tick = item.checked === null ? '' : item.checked ? '☑ ' : '☐ '
        const [only, ...more] = item.blocks
        // A point of one paragraph is its words, as in a tight list.
        const inside =
          only?.kind === 'paragraph' && more.length === 0
            ? inlineHtml(only.words, places)
            : item.blocks
                .map((inner, index) =>
                  index === 0 && inner.kind === 'paragraph'
                    ? inlineHtml(inner.words, places)
                    : blockHtml(inner, places),
                )
                .join('')
        return `<li>${escaped(tick)}${inside}</li>`
      })
      return `${open}${items.join('')}${block.ordered ? '</ol>' : '</ul>'}`
    }
  }
}

/** Clean HTML of blocks: only the elements of their structure, without classes, colours or fonts. */
export function htmlOf(blocks: Block[], places: ChipPlaces = NONE): string {
  return `${CHARSET}${blocks.map((block) => blockHtml(block, places)).join('')}`
}

// ---- Status ----

/** Where the task stands, which an answer ends with, by kind: nothing while it is half written or is no status. */
export function statusIn(text: string): StatusSection[] {
  const found = findStatus(text)
  return found && found.end !== null && found.status ? found.status : []
}

/** Points of a status as a copy of its card gives them: the title of each kind, and its points. */
export function statusBlocks(status: StatusSection[]): Block[] {
  return status.flatMap(({ title, items }): Block[] => [
    { kind: 'paragraph', words: [{ kind: 'text', text: title }] },
    {
      kind: 'list',
      ordered: false,
      items: items.map((item) => ({
        number: null,
        checked: null,
        blocks: [{ kind: 'paragraph', words: [{ kind: 'text', text: item }] }],
      })),
    },
  ])
}

// ---- Markdown ----

/**
 * The Markdown of an answer as the agent wrote it, for Copy with ⌥, with where the task stands as points in Markdown
 * instead of the data of its block, and tasks by their names alone: their ids only Vecdo reads.
 */
export function markdownOf(written: string): string {
  const text = withoutTaskLinks(written)
  const found = findStatus(text)
  if (!found || found.end === null || !found.status) return text
  const status = found.status
    .map(({ title, items }) => [`**${title}**`, ...items.map((item) => `- ${item}`)].join('\n'))
    .join('\n\n')
  const before = text.slice(0, found.start)
  const after = text.slice(found.end)
  return [before.replace(/\n+$/, ''), status, after.replace(/^\n+/, '')].filter(Boolean).join('\n\n')
}
