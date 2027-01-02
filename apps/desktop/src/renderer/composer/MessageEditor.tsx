import { type KeyboardEvent, type Ref, useEffect, useImperativeHandle, useLayoutEffect, useRef } from 'react'
import { bridge } from '../engine.ts'
import { isInFront } from '../parts/pane.ts'
import type { Added } from './adding.ts'
import {
  type Chip,
  CLIP_TYPE,
  clipOf,
  keptFile,
  oneLineBreak,
  type Part,
  partsOfClip,
  plainOf,
  textOf,
  withoutSigns,
} from './chips.ts'
import { cursorMoved, endsReturn, forgetCursor, giveKeys, useCursorComesBack } from './cursor.ts'
import {
  type ChipLook,
  type ChipShown,
  chipAt,
  draw,
  htmlOf,
  partsOfNode,
  placeAtPoint,
  select,
  selectEnd,
  selectionOf,
} from './editor.ts'

/**
 * Puts the cursor into the composer of the screen, at the end of its words, or with `end: false` where it was last: into
 * its box of words, or where there is none, into the field of the answer to a question, which stands in for it then. In
 * the chat of Vecdo Bot both are there, and what is written to the bot never goes into the answer to the question of a
 * task. Two chats can be on the screen: `within` is the one that is meant, else it is the one in front (pane.ts), and
 * never the other one where that has no box.
 */
export function focusComposer(end = true, within: Element | null = null): void {
  const all = [...(within ?? document).querySelectorAll<HTMLElement>('[data-composer]')].filter(
    (one) => within !== null || isInFront(one),
  )
  const box = all.find((one) => !(one instanceof HTMLTextAreaElement)) ?? all[0]
  if (box instanceof HTMLTextAreaElement) {
    box.focus()
    if (end) box.setSelectionRange(box.value.length, box.value.length)
  } else if (box) giveKeys(box, end)
}

/**
 * After a press on something of the chat that is gone with it: the user writes on where they were, in the chat `within`
 * where two are on the screen. That press may have been Return, whose second one sends nothing of what they had begun to
 * write.
 */
export function backToComposer(within: Element | null = null): void {
  focusComposer(false, within)
  if (document.activeElement instanceof HTMLElement) endsReturn(document.activeElement)
}

/**
 * Whether a key is part of writing with an input method, like one for Burmese or Japanese: Enter then only ends the word
 * that is being written. Some keyboards say so only with the code 229.
 */
export function composing(event: KeyboardEvent<HTMLElement> | globalThis.KeyboardEvent): boolean {
  const { isComposing, keyCode } = 'nativeEvent' in event ? event.nativeEvent : event
  return isComposing || keyCode === 229
}

/** Whether the field that has the focus has words in it, where keys like ⌘↓ move in the words and not the screen. */
export function hasWords(field: Element | null): boolean {
  if (field instanceof HTMLTextAreaElement || field instanceof HTMLInputElement) return field.value !== ''
  // The box of the composer says when it is empty; a chip alone is something in it too.
  return field instanceof HTMLElement && field.isContentEditable && !field.hasAttribute('data-empty')
}

/** A range of the flat text of the message, where a chip is one letter. */
export interface Range {
  from: number
  to: number
}

/** What a composer does with its box of words. */
export interface EditorHandle {
  /** Puts the cursor into the box where it was last, at its end with `end`. */
  focus: (end?: boolean) => void
  /** Puts parts in the place of a range, of the selection when there is none, and the cursor after them. Undo takes it back. */
  insert: (parts: Part[], range?: Range | null) => void
  /** Takes a chip out of the words. */
  remove: (element: HTMLElement) => void
  /** Copies a chip, with what Vecdo's composers read back, like ⌘C. */
  copy: (element: HTMLElement) => void
  /** What is selected now. */
  selection: () => Range | null
}

/**
 * The box of words of the composer, with files and folders as chips in them, as the owner asked on 2026-12-10: it is
 * edited in place, like a field of text, and selected, copied, cut, pasted and dragged with its chips. The words go up
 * as the text of `chips.ts` with each key, without drawing the box again; it is drawn again only when the text comes
 * from elsewhere, like after sending or from a draft. Enter is the composer's; Shift+Enter starts a new line.
 */
export function MessageEditor({
  ref,
  value,
  draftKey,
  onChange,
  onCaret,
  placeholder,
  className,
  look,
  shownOf,
  onKeyDown,
  onTextPaste,
  onAdd,
  onParts,
  onChip,
  onWords,
  shortcut,
}: {
  ref?: Ref<EditorHandle>
  value: string
  /** What the words are kept under, with which the cursor comes back when the box was gone for a while. */
  draftKey?: string | undefined
  onChange: (value: string) => void
  /** Where the cursor is in the flat text, for "/" and "@". */
  onCaret: (place: number) => void
  placeholder: string
  className: string | undefined
  look: ChipLook
  /** What a chip shows besides its name: its title, like what is in a folder, and a picture of a picture. */
  shownOf: (chip: Chip) => ChipShown
  /** Keys for the composer first, like Enter to send. What it prevents goes no further. */
  onKeyDown: (event: KeyboardEvent<HTMLDivElement>) => void
  /** Plain text pasted or dropped; returning `true` means the caller handled it (e.g. turned long text into a file). */
  onTextPaste?: ((text: string, range: Range | null) => boolean) | undefined
  /** Files or folders that were pasted or dropped, to add as chips at `range`. */
  onAdd: (added: Added, range: Range | null) => void
  /** Parts that come from a composer of Vecdo, whose files are copied and folders looked at before they go in. */
  onParts: (parts: Part[], range: Range | null) => void
  /** A click on a chip, for its menu. */
  onChip: (chip: Chip, element: HTMLElement) => void
  /** Words that were pasted, after they went in and as they went in, like a password that may be kept as a secret. */
  onWords?: (words: string) => void
  /** The key that focuses it, like ⌘L, for the list of keys. */
  shortcut?: string
}) {
  const box = useRef<HTMLDivElement>(null)
  /** The text that the box shows, so that its own changes do not draw it again. */
  const shown = useRef<string | null>(null)
  /** The range of a drag that started in the box, which moves when it is dropped in it. */
  const dragged = useRef<Range | null>(null)
  const latest = useRef({ onChange, onCaret, shownOf })
  latest.current = { onChange, onCaret, shownOf }

  /** Reads the box after it changed, and says so. */
  const read = () => {
    const element = box.current
    if (!element) return
    const text = textOf(partsOfNode(element, true))
    element.toggleAttribute('data-empty', text === '')
    if (text !== shown.current) {
      shown.current = text
      latest.current.onChange(text)
    }
    caret(element)
  }
  /** Says where the cursor is, when it is in the box. */
  const caret = (element: HTMLElement) => {
    const at = selectionOf(element)
    if (!at) return
    cursorMoved(element, at)
    latest.current.onCaret(at.to)
  }

  // The text from elsewhere is drawn; the box's own is already there.
  useLayoutEffect(() => {
    const element = box.current
    if (!element || value === shown.current) return
    const focused = document.activeElement === element
    draw(element, value, look, latest.current.shownOf)
    forgetCursor(element)
    shown.current = value
    // A drag from the words that were here, like those of another task, is copied, not moved.
    dragged.current = null
    element.toggleAttribute('data-empty', value === '')
    if (focused) selectEnd(element)
  }, [value, look])
  // After the words are drawn, in which it has its place.
  useCursorComesBack(box, draftKey)

  // Where the cursor goes, also with the arrows and the mouse. The browser says that it moved only a moment later, and by
  // then a field may have taken it, like that of Search: so it is looked at when the box loses the keys, too.
  // biome-ignore lint/correctness/useExhaustiveDependencies: it only says where the cursor is
  useEffect(() => {
    const element = box.current
    const moved = () => {
      if (element?.contains(document.getSelection()?.anchorNode ?? null)) caret(element)
    }
    document.addEventListener('selectionchange', moved)
    element?.addEventListener('blur', moved)
    return () => {
      document.removeEventListener('selectionchange', moved)
      element?.removeEventListener('blur', moved)
    }
  }, [])

  const insert = (parts: Part[], range?: Range | null) => {
    const element = box.current
    if (!element) return
    element.focus()
    if (range) select(element, range.from, range.to)
    else if (!selectionOf(element)) selectEnd(element)
    const start = selectionOf(element)?.from ?? 0
    // Line breaks of Windows and old Macs, as from many apps, are the ones of the box, which reads "\n" alone.
    const lines = parts.map((part) => (typeof part === 'string' ? oneLineBreak(part) : part))
    if (lines.length === 0) document.execCommand('delete')
    else if (lines.every((part) => typeof part === 'string')) {
      // The editing puts the cursor right after the words itself, whatever it made of their lines, like a <div> for
      // each: counting it again could only miss. Setting it again where it is makes the paste a step of Undo of its
      // own, which what is typed next does not join.
      document.execCommand('insertText', false, lines.join(''))
      const selection = getSelection()
      const after = selection && selection.rangeCount > 0 ? selection.getRangeAt(0) : null
      if (selection && after) {
        selection.removeAllRanges()
        selection.addRange(after)
      }
    } else {
      document.execCommand('insertHTML', false, htmlOf(lines, look, latest.current.shownOf))
      // The cursor goes after what came in, also after a chip, which the editing leaves it before.
      select(element, start + lines.reduce((sum, part) => sum + (typeof part === 'string' ? part.length : 1), 0))
    }
    read()
  }

  /** The parts that are selected in the box, `null` without a selection in it. */
  const selected = (): Part[] | null => {
    const element = box.current
    const selection = document.getSelection()
    if (!element || !selection || selection.rangeCount === 0 || selection.isCollapsed) return null
    const range = selection.getRangeAt(0)
    if (!element.contains(range.commonAncestorContainer)) return null
    return partsOfNode(range.cloneContents(), false)
  }

  /** Puts parts on a clipboard or into a drag: what other apps read, and what Vecdo's composers read back. */
  const put = (data: DataTransfer, parts: Part[]) => {
    data.setData(
      'text/plain',
      plainOf(parts, (id) => keptFile(id)?.from ?? null, bridge?.home ?? null),
    )
    data.setData(CLIP_TYPE, clipOf(parts))
  }

  /** Selects a chip, for copying or removing it. */
  const selectChip = (chip: HTMLElement) => {
    const range = document.createRange()
    range.selectNode(chip)
    const selection = document.getSelection()
    selection?.removeAllRanges()
    selection?.addRange(range)
  }

  useImperativeHandle(ref, () => ({
    focus: (end = false) => {
      if (box.current) giveKeys(box.current, end)
    },
    insert,
    remove: (chip) => {
      box.current?.focus()
      selectChip(chip)
      document.execCommand('delete')
      read()
    },
    copy: (chip) => {
      box.current?.focus()
      selectChip(chip)
      document.execCommand('copy')
    },
    selection: () => (box.current ? selectionOf(box.current) : null),
  }))

  /** What came in by pasting or dropping it, at `range`: Vecdo's own parts, files and folders, or words. */
  const take = (data: DataTransfer, range: Range | null) => {
    const own = data.getData(CLIP_TYPE)
    const parts = own ? partsOfClip(own) : null
    if (parts) return onParts(parts, range)
    const files: File[] = []
    const folders: string[] = []
    for (const item of data.items) {
      const file = item.kind === 'file' ? item.getAsFile() : null
      if (!file) continue
      // A folder comes as a file too: it is added as a folder, which its agent reads where it is.
      if (bridge && item.webkitGetAsEntry?.()?.isDirectory) folders.push(bridge.pathOf(file))
      else files.push(file)
    }
    if (files.length > 0 || folders.length > 0) return onAdd({ files, folders }, range)
    // With the line breaks of the box, so that what is found in these words is found in the message again.
    const words = oneLineBreak(withoutSigns(data.getData('text/plain')))
    if (!words) return
    if (onTextPaste?.(words, range)) return
    insert([words], range)
    onWords?.(words)
  }

  return (
    // biome-ignore lint/a11y/useSemanticElements: a box of words with chips in it, which a textarea cannot show
    <div
      ref={box}
      className={className}
      contentEditable
      suppressContentEditableWarning
      role="textbox"
      tabIndex={0}
      aria-multiline="true"
      aria-label={placeholder}
      aria-placeholder={placeholder}
      data-composer
      data-shortcut={shortcut}
      spellCheck
      onInput={read}
      onKeyDown={(event) => {
        onKeyDown(event)
        if (event.defaultPrevented || composing(event)) return
        if (event.key === 'Enter' && event.shiftKey) {
          event.preventDefault()
          document.execCommand('insertLineBreak')
          read()
        }
      }}
      onBeforeInput={(event) => {
        // Plain words only: no bold and the like, and no paragraphs of the editing.
        const type = (event.nativeEvent as InputEvent).inputType
        if (type?.startsWith('format') || type === 'insertParagraph') event.preventDefault()
      }}
      onCopy={(event) => {
        const parts = selected()
        if (!parts) return
        event.preventDefault()
        put(event.clipboardData, parts)
      }}
      onCut={(event) => {
        const parts = selected()
        if (!parts) return
        event.preventDefault()
        put(event.clipboardData, parts)
        document.execCommand('delete')
        read()
      }}
      onPaste={(event) => {
        event.preventDefault()
        take(event.clipboardData, box.current ? selectionOf(box.current) : null)
      }}
      onDragStart={(event) => {
        const element = box.current
        const chip = chipAt(event.target as Element)
        if (!element) return
        if (chip) selectChip(chip.element)
        const parts = selected()
        if (!parts) return
        put(event.dataTransfer, parts)
        event.dataTransfer.effectAllowed = 'copyMove'
        dragged.current = selectionOf(element)
      }}
      onDragEnd={() => {
        dragged.current = null
      }}
      onDragOver={(event) => {
        event.preventDefault()
        event.dataTransfer.dropEffect = dragged.current ? 'move' : 'copy'
      }}
      onDrop={(event) => {
        const element = box.current
        if (!element) return
        // It goes on to what is around it, like the composer and the page of Ideas, which show where something can be
        // dropped until they hear of the drop. That it is taken already says `defaultPrevented`.
        event.preventDefault()
        let at = placeAtPoint(element, event.clientX, event.clientY)
        const from = dragged.current
        dragged.current = null
        const own = partsOfClip(event.dataTransfer.getData(CLIP_TYPE))
        if (from && own && at !== null) {
          // A move inside the message, with the same chips: out of its place first, unless it is dropped into itself.
          if (at > from.from && at < from.to) return
          select(element, from.from, from.to)
          document.execCommand('delete')
          if (at >= from.to) at -= from.to - from.from
          insert(own, { from: at, to: at })
          return
        }
        take(event.dataTransfer, at === null ? null : { from: at, to: at })
      }}
      onMouseDown={(event) => {
        // ✕ of a chip keeps the cursor where it is.
        if ((event.target as Element).closest('[data-remove]')) event.preventDefault()
      }}
      onClick={(event) => {
        const target = event.target as Element
        const chip = chipAt(target)
        if (!chip) return
        event.preventDefault()
        if (target.closest('[data-remove]')) {
          box.current?.focus()
          selectChip(chip.element)
          document.execCommand('delete')
          read()
          return
        }
        onChip(chip.chip, chip.element)
      }}
    />
  )
}
