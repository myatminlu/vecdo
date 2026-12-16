// @vitest-environment jsdom
import { afterEach, expect, test, vi } from 'vitest'
import { artifactEscapeScript, escapeCheckScript, escapeWatchScript } from '../src/main/page-scripts.ts'
import { withEscapeScript } from '../src/shared/page.ts'

const run = <T>(code: string): T => (new Function(`return (${code})`) as () => T)()
const checkEscape = () => run<Promise<boolean>>(escapeCheckScript())
const waitTurn = () => new Promise((resolve) => setTimeout(resolve, 10))

const cleanups: (() => void)[] = []

const watcherState = () =>
  (globalThis as unknown as Record<PropertyKey, { seq: number; read: number; stop?: () => void } | undefined>)[
    Symbol.for('vecdo.escape')
  ]

const installWatcher = (options?: { requireTrusted?: boolean }) => {
  run<void>(escapeWatchScript({ requireTrusted: false, ...options }))
}

const installArtifact = (token: string, options?: { requireTrusted?: boolean }) => {
  const stop = run<() => void>(artifactEscapeScript(token, { requireTrusted: false, ...options }))
  cleanups.push(stop)
  return stop
}

const pressEscape = (target: EventTarget, options: KeyboardEventInit = {}) => {
  const event = new KeyboardEvent('keydown', {
    key: 'Escape',
    code: 'Escape',
    bubbles: true,
    cancelable: true,
    ...options,
  })
  target.dispatchEvent(event)
  return event
}

afterEach(() => {
  watcherState()?.stop?.()
  while (cleanups.length > 0) cleanups.pop()?.()
  vi.restoreAllMocks()
  document.body.innerHTML = ''
})

test('watcher keeps Escape when a modal closes and calls stopPropagation', async () => {
  installWatcher()
  const dialog = document.createElement('div')
  dialog.setAttribute('role', 'dialog')
  const button = document.createElement('button')
  dialog.appendChild(button)
  document.body.appendChild(dialog)
  button.focus()

  dialog.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      dialog.remove()
      event.stopPropagation()
    }
  })

  pressEscape(button)
  expect(await checkEscape()).toBe(true)

  const outside = document.createElement('button')
  document.body.appendChild(outside)
  outside.focus()
  pressEscape(outside)
  expect(await checkEscape()).toBe(false)
})

test('before watcher is installed, escapeCheckScript falls back to active field and visible overlays', async () => {
  const button = document.createElement('button')
  document.body.appendChild(button)
  button.focus()
  expect(await checkEscape()).toBe(false)

  const hiddenDialog = document.createElement('div')
  hiddenDialog.setAttribute('role', 'dialog')
  hiddenDialog.setAttribute('hidden', '')
  document.body.appendChild(hiddenDialog)
  expect(await checkEscape()).toBe(false)

  const input = document.createElement('input')
  document.body.appendChild(input)
  input.focus()
  expect(await checkEscape()).toBe(true)

  button.focus()
  const dialog = document.createElement('div')
  dialog.setAttribute('role', 'dialog')
  document.body.appendChild(dialog)
  expect(await checkEscape()).toBe(true)
})

test('default escapeWatchScript ignores untrusted synthetic events and repeat: true does not desync state', async () => {
  installWatcher({ requireTrusted: true })
  const button = document.createElement('button')
  document.body.appendChild(button)
  button.focus()

  // Untrusted event (isTrusted === false in jsdom) does not advance s.seq when requireTrusted is true.
  pressEscape(button)
  await waitTurn()
  const state = watcherState()
  expect(state?.seq).toBe(0)
  expect(state?.read).toBe(0)
  expect(await checkEscape()).toBe(false)

  // With requireTrusted disabled, repeat: true must be ignored without advancing s.seq ahead of s.read.
  state?.stop?.()
  installWatcher({ requireTrusted: false })
  const state2 = watcherState()
  const prevent = (event: KeyboardEvent) => event.preventDefault()
  window.addEventListener('keydown', prevent)
  try {
    pressEscape(button, { repeat: true })
    await waitTurn()
    expect(state2?.seq).toBe(0)
  } finally {
    window.removeEventListener('keydown', prevent)
  }

  // Subsequent non-repeat Escape must wait cleanly for the new press rather than reading stale s.keep.
  pressEscape(button)
  expect(await checkEscape()).toBe(false)
})

test('dynamically added window keydown listener and non-modal stopPropagation keep Escape', async () => {
  installWatcher()
  const button = document.createElement('button')
  document.body.appendChild(button)
  button.focus()

  const dynamicWindowPrevent = (event: KeyboardEvent) => {
    if (event.key === 'Escape') event.preventDefault()
  }
  window.addEventListener('keydown', dynamicWindowPrevent)
  try {
    const pending = checkEscape()
    pressEscape(button)
    expect(await pending).toBe(true)
  } finally {
    window.removeEventListener('keydown', dynamicWindowPrevent)
  }

  // Non-modal element (no role="dialog") stops propagation alone, without preventDefault.
  const custom = document.createElement('div')
  const child = document.createElement('button')
  custom.appendChild(child)
  document.body.appendChild(custom)
  child.focus()
  custom.addEventListener('keydown', (event) => {
    event.stopPropagation()
  })
  pressEscape(child)
  expect(await checkEscape()).toBe(true)

  // Descendant input blurs itself and calls stopPropagation without preventDefault or any dialog role.
  const input = document.createElement('input')
  document.body.appendChild(input)
  input.focus()
  input.addEventListener('keydown', (event) => {
    input.blur()
    event.stopPropagation()
  })
  pressEscape(input)
  expect(await checkEscape()).toBe(true)

  // Subsequent unused Escape resolves false.
  button.focus()
  pressEscape(button)
  expect(await checkEscape()).toBe(false)
})

test('hidden overlays do not trap Escape while contenteditable=plaintext-only and shadow inputs keep it', async () => {
  installWatcher()
  const button = document.createElement('button')
  document.body.appendChild(button)
  button.focus()

  const overlays = [
    Object.assign(document.createElement('div'), { hidden: true }),
    (() => {
      const el = document.createElement('div')
      el.setAttribute('aria-hidden', 'true')
      return el
    })(),
    (() => {
      const el = document.createElement('div')
      el.style.display = 'none'
      return el
    })(),
    (() => {
      const el = document.createElement('div')
      el.style.visibility = 'hidden'
      return el
    })(),
  ]
  for (const el of overlays) {
    el.setAttribute('role', 'dialog')
    document.body.appendChild(el)
  }
  const hiddenParent = document.createElement('div')
  hiddenParent.style.display = 'none'
  const nestedDialog = document.createElement('div')
  nestedDialog.setAttribute('role', 'dialog')
  hiddenParent.appendChild(nestedDialog)
  document.body.appendChild(hiddenParent)

  pressEscape(button)
  expect(await checkEscape()).toBe(false)

  // <input>, <textarea>, contenteditable="true", and contenteditable="plaintext-only" keep Escape,
  // whereas an explicit contenteditable="false" island does not.
  const input = document.createElement('input')
  document.body.appendChild(input)
  input.focus()
  pressEscape(input)
  expect(await checkEscape()).toBe(true)

  const area = document.createElement('textarea')
  document.body.appendChild(area)
  area.focus()
  pressEscape(area)
  expect(await checkEscape()).toBe(true)

  const rich = document.createElement('div')
  rich.setAttribute('contenteditable', 'true')
  document.body.appendChild(rich)
  rich.focus()
  pressEscape(rich)
  expect(await checkEscape()).toBe(true)

  const plain = document.createElement('div')
  plain.setAttribute('contenteditable', 'plaintext-only')
  const innerSpan = document.createElement('span')
  plain.appendChild(innerSpan)
  document.body.appendChild(plain)
  button.focus()
  pressEscape(innerSpan)
  expect(await checkEscape()).toBe(true)

  const disabledIsland = document.createElement('span')
  disabledIsland.setAttribute('contenteditable', 'false')
  plain.appendChild(disabledIsland)
  button.focus()
  pressEscape(disabledIsland)
  expect(await checkEscape()).toBe(false)

  // Open shadow DOM input keeps Escape.
  const host = document.createElement('div')
  const shadow = host.attachShadow({ mode: 'open' })
  const shadowInput = document.createElement('input')
  shadow.appendChild(shadowInput)
  document.body.appendChild(host)
  shadowInput.focus()
  pressEscape(shadowInput)
  expect(await checkEscape()).toBe(true)
})

test('artifactEscapeScript keeps zero global state and posts only on unused plain Escape', async () => {
  const keysBefore = Object.keys(globalThis)
  const symbolsBefore = Object.getOwnPropertySymbols(globalThis)
  const post = vi.fn()
  vi.spyOn(window.parent, 'postMessage').mockImplementation(post)

  installArtifact('tok-123')

  expect(Object.keys(globalThis)).toEqual(keysBefore)
  expect(Object.getOwnPropertySymbols(globalThis)).toEqual(symbolsBefore)

  const button = document.createElement('button')
  document.body.appendChild(button)
  button.focus()

  // Repeat press is ignored.
  pressEscape(button, { repeat: true })
  await waitTurn()
  expect(post).not.toHaveBeenCalled()

  // Dynamic window preventDefault is respected.
  const prevent = (event: KeyboardEvent) => event.preventDefault()
  window.addEventListener('keydown', prevent)
  pressEscape(button)
  await waitTurn()
  window.removeEventListener('keydown', prevent)
  expect(post).not.toHaveBeenCalled()

  // Non-modal stopPropagation alone (without preventDefault) prevents posting.
  const custom = document.createElement('div')
  const child = document.createElement('button')
  custom.appendChild(child)
  document.body.appendChild(custom)
  child.focus()
  custom.addEventListener('keydown', (event) => event.stopPropagation())
  pressEscape(child)
  await waitTurn()
  expect(post).not.toHaveBeenCalled()

  // Input blur + stopPropagation is respected.
  const input = document.createElement('input')
  document.body.appendChild(input)
  input.focus()
  input.addEventListener('keydown', (event) => {
    input.blur()
    event.stopPropagation()
  })
  pressEscape(input)
  await waitTurn()
  expect(post).not.toHaveBeenCalled()

  // Unused plain Escape posts the verified token once.
  button.focus()
  pressEscape(button)
  await waitTurn()
  expect(post).toHaveBeenCalledTimes(1)
  expect(post).toHaveBeenCalledWith({ type: 'vecdo:page-escape', token: 'tok-123' }, '*')
})

test('withEscapeScript inserts watcher before page scripts while preserving doctype', () => {
  expect(withEscapeScript('<!doctype html><html><head><script>init()</script></head></html>', 'WATCH()')).toBe(
    '<!doctype html><html><head><script>WATCH()</script><script>init()</script></head></html>',
  )
  expect(withEscapeScript('<!doctype html><html><body>hi</body></html>', 'WATCH()')).toBe(
    '<!doctype html><html><head><script>WATCH()</script></head><body>hi</body></html>',
  )
  expect(withEscapeScript('<!doctype html><body>hi</body>', 'WATCH()')).toBe(
    '<!doctype html><script>WATCH()</script><body>hi</body>',
  )
  expect(withEscapeScript('<p>fragment</p>', 'WATCH()')).toBe('<script>WATCH()</script><p>fragment</p>')
})
