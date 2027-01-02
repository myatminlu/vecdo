// A small DOM in Node, enough for react-dom/client to draw a card of the chat and for clicks, keys and typing to reach
// it, from the independent review of "Left to you": the tests then see what the user sees, also under StrictMode.

type Listener = { fn: (event: FakeEvent) => void; capture: boolean }

export class FakeEvent {
  type: string
  target: FakeNode | null = null
  currentTarget: FakeNode | null = null
  bubbles = true
  cancelable = true
  defaultPrevented = false
  isTrusted = true
  eventPhase = 0
  timeStamp = Date.now()
  propagationStopped = false
  key?: string
  shiftKey = false
  metaKey = false
  ctrlKey = false
  altKey = false
  isComposing = false
  keyCode = 0
  constructor(type: string, more: Record<string, unknown> = {}) {
    this.type = type
    Object.assign(this, more)
  }
  preventDefault() {
    this.defaultPrevented = true
  }
  stopPropagation() {
    this.propagationStopped = true
  }
  stopImmediatePropagation() {
    this.propagationStopped = true
  }
  getModifierState() {
    return false
  }
}

export class FakeNode {
  nodeType = 1
  nodeName = ''
  parentNode: FakeNode | null = null
  childNodes: FakeNode[] = []
  ownerDocument: FakeDocument | null = null
  nodeValue: string | null = null
  listeners = new Map<string, Listener[]>()
  get firstChild(): FakeNode | null {
    return this.childNodes[0] ?? null
  }
  get lastChild(): FakeNode | null {
    return this.childNodes.at(-1) ?? null
  }
  get nextSibling(): FakeNode | null {
    const parent = this.parentNode
    if (!parent) return null
    return parent.childNodes[parent.childNodes.indexOf(this) + 1] ?? null
  }
  get previousSibling(): FakeNode | null {
    const parent = this.parentNode
    if (!parent) return null
    return parent.childNodes[parent.childNodes.indexOf(this) - 1] ?? null
  }
  get parentElement(): FakeNode | null {
    return this.parentNode && this.parentNode.nodeType === 1 ? this.parentNode : null
  }
  appendChild<T extends FakeNode>(child: T): T {
    child.parentNode?.removeChild(child)
    this.childNodes.push(child)
    child.parentNode = this
    return child
  }
  insertBefore<T extends FakeNode>(child: T, before: FakeNode | null): T {
    if (!before) return this.appendChild(child)
    child.parentNode?.removeChild(child)
    this.childNodes.splice(this.childNodes.indexOf(before), 0, child)
    child.parentNode = this
    return child
  }
  removeChild<T extends FakeNode>(child: T): T {
    const at = this.childNodes.indexOf(child)
    if (at >= 0) this.childNodes.splice(at, 1)
    child.parentNode = null
    // Like a browser: when what has the focus goes, nothing has it, which is the body then.
    const document = child.ownerDocument
    if (document?.activeElement && child.contains(document.activeElement)) document.activeElement = document.body
    return child
  }
  contains(other: FakeNode | null): boolean {
    for (let node = other; node; node = node.parentNode) if (node === this) return true
    return false
  }
  getRootNode(): FakeNode {
    let node: FakeNode = this
    while (node.parentNode) node = node.parentNode
    return node
  }
  addEventListener(type: string, fn: (event: FakeEvent) => void, options?: boolean | { capture?: boolean }) {
    const capture = typeof options === 'boolean' ? options : Boolean(options?.capture)
    const list = this.listeners.get(type) ?? []
    list.push({ fn, capture })
    this.listeners.set(type, list)
  }
  removeEventListener(type: string, fn: (event: FakeEvent) => void, options?: boolean | { capture?: boolean }) {
    const capture = typeof options === 'boolean' ? options : Boolean(options?.capture)
    const list = this.listeners.get(type) ?? []
    this.listeners.set(
      type,
      list.filter((one) => one.fn !== fn || one.capture !== capture),
    )
  }
  get textContent(): string {
    if (this.nodeType === 3) return this.nodeValue ?? ''
    return this.childNodes.map((child) => child.textContent).join('')
  }
  set textContent(value: string) {
    if (this.nodeType === 3) {
      this.nodeValue = value
      return
    }
    for (const child of this.childNodes) child.parentNode = null
    this.childNodes = []
    if (value) this.appendChild(this.ownerDocument?.createTextNode(value) ?? new FakeText(value))
  }
}

export class FakeText extends FakeNode {
  constructor(value: string) {
    super()
    this.nodeType = 3
    this.nodeName = '#text'
    this.nodeValue = value
  }
  get data() {
    return this.nodeValue ?? ''
  }
  set data(value: string) {
    this.nodeValue = value
  }
}

export class HTMLElement extends FakeNode {
  tagName: string
  localName: string
  namespaceURI = 'http://www.w3.org/1999/xhtml'
  attributes = new Map<string, string>()
  className = ''
  scrollLeft = 0
  scrollTop = 0
  style: Record<string, unknown> & { setProperty: (name: string, value: string) => void }
  constructor(tag: string) {
    super()
    this.nodeType = 1
    this.tagName = tag.toUpperCase()
    this.nodeName = this.tagName
    this.localName = tag.toLowerCase()
    const style: Record<string, unknown> = {}
    this.style = Object.assign(style, {
      setProperty: (name: string, value: string) => {
        style[name] = value
      },
      removeProperty: (name: string) => {
        delete style[name]
      },
    })
  }
  setAttribute(name: string, value: unknown) {
    this.attributes.set(name.toLowerCase(), String(value))
  }
  /** Nothing is drawn, so nothing has a place. */
  getBoundingClientRect() {
    return { left: 0, top: 0, width: 0, height: 0 }
  }
  getAttribute(name: string) {
    return this.attributes.get(name.toLowerCase()) ?? null
  }
  hasAttribute(name: string) {
    return this.attributes.has(name.toLowerCase())
  }
  removeAttribute(name: string) {
    this.attributes.delete(name.toLowerCase())
  }
  get dataset(): Record<string, string> {
    const out: Record<string, string> = {}
    for (const [name, value] of this.attributes) {
      if (name.startsWith('data-'))
        out[name.slice(5).replace(/-([a-z])/g, (_, letter: string) => letter.toUpperCase())] = value
    }
    return out
  }
  get isContentEditable() {
    return false
  }
  get children(): HTMLElement[] {
    return this.childNodes.filter((child): child is HTMLElement => child instanceof HTMLElement)
  }
  focus() {
    // Like a browser: what is not in the document takes no focus.
    if (this.ownerDocument?.contains(this)) this.ownerDocument.activeElement = this
  }
  blur() {
    if (this.ownerDocument?.activeElement === this) this.ownerDocument.activeElement = this.ownerDocument.body
  }
  /** All elements under it, in the order of the document. */
  all(): HTMLElement[] {
    return this.children.flatMap((child) => [child, ...child.all()])
  }
  matches(selector: string): boolean {
    return selector.split(',').some((one) => matchOne(this, one.trim()))
  }
  closest(selector: string): HTMLElement | null {
    for (let node: FakeNode | null = this; node; node = node.parentNode)
      if (node instanceof HTMLElement && node.matches(selector)) return node
    return null
  }
  querySelector(selector: string): HTMLElement | null {
    return this.all().find((element) => element.matches(selector)) ?? null
  }
  querySelectorAll(selector: string): HTMLElement[] {
    return this.all().filter((element) => element.matches(selector))
  }
}

function matchOne(element: HTMLElement, selector: string): boolean {
  const attribute = /^\[([\w-]+)(?:="([^"]*)")?\]$/.exec(selector)
  if (attribute) {
    const value = element.getAttribute(attribute[1] ?? '')
    return attribute[2] === undefined ? value !== null : value === attribute[2]
  }
  return element.localName === selector.toLowerCase()
}

export class HTMLTextAreaElement extends HTMLElement {
  value = ''
  /** Like a browser: the default value of a textarea is its text, which React then copies to its value. */
  get defaultValue(): string {
    return this.textContent
  }
  set defaultValue(value: string) {
    this.textContent = value
  }
  selectionStart = 0
  selectionEnd = 0
  setSelectionRange() {}
}
export class HTMLInputElement extends HTMLElement {
  type = 'text'
  value = ''
  defaultValue = ''
  checked = false
  defaultChecked = false
  selectionStart = 0
  selectionEnd = 0
}
export class HTMLButtonElement extends HTMLElement {}
export class HTMLIFrameElement extends HTMLElement {}

export class FakeDocument extends FakeNode {
  activeElement: HTMLElement | null = null
  body: HTMLElement
  documentElement: HTMLElement
  defaultView: unknown = null
  oninput = null
  onchange = null
  constructor() {
    super()
    this.nodeType = 9
    this.nodeName = '#document'
    this.documentElement = this.createElement('html')
    this.body = this.createElement('body')
    this.appendChild(this.documentElement)
    this.documentElement.appendChild(this.body)
    this.activeElement = this.body
  }
  createElement(tag: string): HTMLElement {
    const name = tag.toLowerCase()
    const element =
      name === 'textarea'
        ? new HTMLTextAreaElement(tag)
        : name === 'input'
          ? new HTMLInputElement(tag)
          : name === 'button'
            ? new HTMLButtonElement(tag)
            : name === 'iframe'
              ? new HTMLIFrameElement(tag)
              : new HTMLElement(tag)
    element.ownerDocument = this
    return element
  }
  createElementNS(_ns: string, tag: string): HTMLElement {
    return this.createElement(tag)
  }
  createTextNode(value: string): FakeText {
    const text = new FakeText(value)
    text.ownerDocument = this
    return text
  }
  querySelector(selector: string) {
    return this.documentElement.matches(selector) ? this.documentElement : this.documentElement.querySelector(selector)
  }
}

/** Dispatches an event like a browser: capture from the top down to the target, then bubbling back up. */
export function dispatch(target: FakeNode, event: FakeEvent): FakeEvent {
  event.target = target
  const path: FakeNode[] = []
  for (let node: FakeNode | null = target; node; node = node.parentNode) path.push(node)
  const win = (globalThis as unknown as { window: { event?: unknown } }).window
  win.event = event
  for (const node of path.toReversed()) {
    if (event.propagationStopped) break
    event.currentTarget = node
    for (const { fn, capture } of node.listeners.get(event.type) ?? []) if (capture) fn(event)
  }
  for (const node of path) {
    if (event.propagationStopped) break
    event.currentTarget = node
    for (const { fn, capture } of node.listeners.get(event.type) ?? []) if (!capture) fn(event)
    if (!event.bubbles) break
  }
  win.event = undefined
  return event
}

/** Makes the fake DOM the global one, as the renderer of the app has it. */
export function installDom() {
  const document = new FakeDocument()
  const storage = new Map<string, string>()
  const frames: (() => void)[] = []
  const window = {
    document,
    HTMLElement,
    HTMLTextAreaElement,
    HTMLInputElement,
    HTMLIFrameElement,
    navigator: globalThis.navigator,
    event: undefined as unknown,
    addEventListener: () => {},
    removeEventListener: () => {},
    getSelection: () => null,
    open: () => null,
    location: { href: 'http://localhost/' },
  }
  document.defaultView = window
  const g = globalThis as Record<string, unknown>
  Object.assign(g, {
    window,
    document,
    HTMLElement,
    HTMLTextAreaElement,
    HTMLInputElement,
    HTMLIFrameElement,
    Node: FakeNode,
    Element: HTMLElement,
    IS_REACT_ACT_ENVIRONMENT: true,
    localStorage: {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => void storage.set(key, value),
      removeItem: (key: string) => void storage.delete(key),
    },
    requestAnimationFrame: (fn: () => void) => {
      frames.push(fn)
      return frames.length
    },
    cancelAnimationFrame: () => {},
  })
  return {
    document,
    /** Runs the frames asked for so far, and those they ask for. */
    frames: () => {
      for (let n = 0; n < 5 && frames.length > 0; n++) for (const fn of frames.splice(0)) fn()
    },
  }
}

/** The words of an element, with its buttons in brackets, to read what it shows. */
export function textOf(node: FakeNode): string {
  if (node.nodeType === 3) return node.nodeValue ?? ''
  const inner = node.childNodes.map(textOf).join('')
  if (node instanceof HTMLTextAreaElement) return `{textarea:${node.value}}`
  if (node instanceof HTMLButtonElement) return `[${inner}${node.hasAttribute('disabled') ? '|disabled' : ''}]`
  if (node instanceof HTMLElement && ['p', 'div', 'section', 'li'].includes(node.localName)) return `${inner}\n`
  return inner
}
