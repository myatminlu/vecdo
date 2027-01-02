import { act } from 'react'
import { select, selectionOf } from '../src/renderer/composer/editor.ts'

// jsdom has no editing of its own, so what the window does with the words that the composer puts in is done here, as
// Chromium does it: a <div> for each line after the first. A test gives it to the page as `document.execCommand`.

/** The editing of the window, as much of it as the composer uses: words and HTML go in where the selection is. */
export function edit(command: string, _ui?: boolean, value = ''): boolean {
  const selection = getSelection()
  if (!selection || selection.rangeCount === 0) return false
  const range = selection.getRangeAt(0)
  range.deleteContents()
  if (command === 'delete') return true
  const nodes: Node[] = []
  if (command === 'insertText') {
    const [first = '', ...rest] = value.split('\n')
    nodes.push(document.createTextNode(first))
    for (const line of rest) {
      const block = document.createElement('div')
      block.append(line === '' ? document.createElement('br') : document.createTextNode(line))
      nodes.push(block)
    }
  } else if (command === 'insertHTML') {
    const holder = document.createElement('div')
    holder.innerHTML = value
    nodes.push(...holder.childNodes)
  } else return false
  const last = nodes.at(-1)
  const piece = document.createDocumentFragment()
  piece.append(...nodes)
  range.insertNode(piece)
  if (last) {
    const after = document.createRange()
    if (last.nodeType === Node.TEXT_NODE || (last as Element).tagName === 'DIV') {
      after.selectNodeContents(last)
      after.collapse(false)
    } else after.setStartAfter(last)
    selection.removeAllRanges()
    selection.addRange(after)
  }
  return true
}

/** Where the keys and the cursor go, as Chromium has it. */
export function keysLikeChromium(): void {
  // jsdom does not know what is edited in place.
  Object.defineProperty(HTMLElement.prototype, 'isContentEditable', {
    configurable: true,
    get(this: HTMLElement) {
      return this.closest('[contenteditable="true"]') !== null
    },
  })
  // When a script gives the keys to such a box, the cursor goes to its beginning, unless it is in the box already. A
  // field takes it out of the box.
  const { focus } = HTMLElement.prototype
  HTMLElement.prototype.focus = function (this: HTMLElement, options?: FocusOptions) {
    focus.call(this, options)
    if (document.activeElement !== this) return
    if (this.isContentEditable && !selectionOf(this)) select(this, 0)
    else if (this.matches('input, textarea') && this.parentNode) getSelection()?.collapse(this.parentNode, 0)
  }
}

/** ⌘V in a box with these files, or these words, on the clipboard. */
export function pasteInto(box: HTMLElement, files: File[], words = '') {
  box.focus()
  const event = new Event('paste', { bubbles: true, cancelable: true })
  const items = files.map((file) => ({
    kind: 'file',
    getAsFile: () => file,
    webkitGetAsEntry: () => ({ isDirectory: false }),
  }))
  const data = { getData: (type: string) => (type === 'text/plain' ? words : ''), items }
  Object.defineProperty(event, 'clipboardData', { value: data })
  box.dispatchEvent(event)
}

/** A file that is read when the test says so. */
export function slowFile(name: string) {
  const file = new File(['x'], name)
  let read = () => {}
  const bytes = new Promise<ArrayBuffer>((resolve) => {
    read = () => resolve(new ArrayBuffer(1))
  })
  Object.defineProperty(file, 'arrayBuffer', { value: () => bytes })
  return { file, read: () => act(async () => read()) }
}
