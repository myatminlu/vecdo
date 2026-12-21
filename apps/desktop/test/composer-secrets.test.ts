// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { act, createElement, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { Composer } from '../src/renderer/composer/Composer.tsx'
import { type Chip, partsOf, SECRET_SAYS } from '../src/renderer/composer/chips.ts'
import dialogStyles from '../src/renderer/composer/SecretDialog.module.css'

// The composer as the app draws it, with a paste that looks like a password or a key, from the review of PR #201 (B4):
// after "Make it a secret" the message never has the value. jsdom has no editing of its own, so what the window does
// with the words that the composer puts in is done here, as Chromium does it: a <div> for each line after the first.
// The values are made of parts, so that no key of a known format is in the repository as it is.

const CHAT = '11111111-1111-4111-8111-111111111111'
const PEM = ['-----BEGIN OPENSSH PRIVATE KEY-----', 'b3BlbnNzaC1rZXk', 'AAAA', '-----END OPENSSH PRIVATE KEY-----']
const PASSWORD = ['Pa55', 'w0rd', '2026'].join('-')
const TOKEN = ['Ab12', 'cd34', 'ef56'].join('-')
const pathOf = (name: string) => `/data/secrets/${CHAT}/${name}`
const chip = (name: string): Chip => ({ k: 'secret', chatId: CHAT, name, path: pathOf(name) })

/** The editing of the window, as much of it as the composer uses: words and HTML go in where the selection is. */
function edit(command: string, _ui?: boolean, value = ''): boolean {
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

const flags = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
let done: (() => Promise<void>) | null = null

beforeEach(() => {
  flags.IS_REACT_ACT_ENVIRONMENT = true
  Object.defineProperty(document, 'execCommand', { configurable: true, value: edit })
})
afterEach(async () => {
  await done?.()
  done = null
  flags.IS_REACT_ACT_ENVIRONMENT = undefined
  document.body.replaceChildren()
})

type Add = (name: string, value: string) => Promise<{ name: string; path: string }>

/** The composer of a task, with its words kept like the screen of a task keeps them, and Send that sends them away. */
function Screen({ add, now }: { add: Add; now: { text: string; set: (text: string) => void } }) {
  const [text, setText] = useState('')
  now.text = text
  now.set = setText
  return createElement(Composer, {
    text,
    onText: setText,
    placeholder: 'Message',
    account: null,
    model: null,
    left: null,
    onSend: () => setText(''),
    // As a task has it: a long paste becomes a file.
    chips: { describe: async () => null as never, readSent: async () => null as never, onProblem: () => {} },
    secrets: { chatId: CHAT, add },
  })
}

/** The composer as it is drawn, with what a test does to it and sees of it. */
async function composer(add: Add) {
  const now = { text: '', set: (_text: string) => {} }
  const holder = document.createElement('div')
  document.body.append(holder)
  const root = createRoot(holder)
  await act(async () => root.render(createElement(Screen, { add, now })))
  done = () => act(async () => root.unmount())
  const box = holder.querySelector('[data-composer]') as HTMLElement
  const button = (words: string) =>
    [...document.querySelectorAll('button')].find(
      (element) => element.textContent?.includes(words) || element.getAttribute('aria-label') === words,
    ) ?? null
  return {
    text: () => now.text,
    /** The words change from elsewhere, like a draft that another window wrote. */
    set: (text: string) => act(async () => now.set(text)),
    /** The words of the message, without its chips. */
    words: () =>
      partsOf(now.text)
        .filter((part) => typeof part === 'string')
        .join(''),
    offer: () => holder.querySelector('[role="status"]')?.textContent ?? null,
    button,
    click: (words: string) =>
      act(async () => {
        const found = button(words)
        if (!found) throw new Error(`no button "${words}" in:\n${document.body.textContent}`)
        found.dispatchEvent(new MouseEvent('click', { bubbles: true }))
      }),
    /** ⌘V with these words on the clipboard, as another app put them there. */
    paste: (words: string) =>
      act(async () => {
        box.focus()
        const event = new Event('paste', { bubbles: true, cancelable: true })
        const data = { getData: (type: string) => (type === 'text/plain' ? words : ''), items: [] }
        Object.defineProperty(event, 'clipboardData', { value: data })
        box.dispatchEvent(event)
      }),
    /** A key in the box of the message. */
    key: (key: string, more: KeyboardEventInit = {}) =>
      act(async () => {
        box.focus()
        box.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...more }))
      }),
    dialog: () => document.querySelector('[role="dialog"]'),
    /** Writes into a field of the dialog, by its label, like typing does. */
    type: (label: string, value: string) =>
      act(async () => {
        const labels = [...document.querySelectorAll('[role="dialog"] label')]
        const field = labels.find((element) => element.textContent?.startsWith(label))?.querySelector('input, textarea')
        if (!field) throw new Error(`no field "${label}" in:\n${document.body.textContent}`)
        // The value as the window sets it, which React then hears of.
        const kind = field instanceof HTMLTextAreaElement ? HTMLTextAreaElement : HTMLInputElement
        Object.getOwnPropertyDescriptor(kind.prototype, 'value')?.set?.call(field, value)
        field.dispatchEvent(new Event('input', { bubbles: true }))
      }),
  }
}

const keeps = () => {
  const kept: { name: string; value: string }[] = []
  const add = vi.fn(async (name: string, value: string) => {
    kept.push({ name, value })
    return { name, path: pathOf(name) }
  })
  return { kept, add }
}

test('a pasted key with the line breaks of Windows becomes a chip, and the message no longer has it', async () => {
  const { kept, add } = keeps()
  const screen = await composer(add)
  await screen.paste(`Use this key:\r\n${PEM.join('\r\n')}\r\n`)
  expect(screen.words()).toBe(`Use this key:\n${PEM.join('\n')}\n`)
  expect(screen.offer()).toContain('This looks like a password.')
  await screen.click('Make it a secret')
  expect(screen.dialog()).not.toBeNull()
  await screen.click('Add secret')
  expect(kept).toEqual([{ name: 'private-key', value: PEM.join('\n') }])
  expect(partsOf(screen.text())).toEqual(['Use this key:\n', chip('private-key'), '\n'])
  expect(screen.text()).not.toContain('b3BlbnNzaC1rZXk')
  expect(screen.dialog()).toBeNull()
  expect(screen.offer()).toBeNull()
})

test('a value that the message has twice leaves neither, also when the dialog changed what is kept', async () => {
  const { kept, add } = keeps()
  const screen = await composer(add)
  await screen.paste(`again ${PASSWORD} and `)
  expect(screen.offer()).toBeNull() // nothing in these words says that it is a password
  await screen.paste(`password: ${PASSWORD}`)
  expect(screen.offer()).toContain('This looks like a password.')
  await screen.click('Make it a secret')
  // The user corrects the value in the dialog: the pasted words go all the same.
  await screen.type('Value', `${PASSWORD}!`)
  await screen.click('Add secret')
  expect(kept).toEqual([{ name: 'password', value: `${PASSWORD}!` }])
  expect(partsOf(screen.text())).toEqual(['again ', chip('password'), ' and password: ', chip('password')])
  expect(screen.words()).not.toContain(PASSWORD)
})

test('every secret of a paste is offered in one line and kept with one click, and a later paste is offered again', async () => {
  const { kept, add } = keeps()
  const screen = await composer(add)
  await screen.paste(`DB_PASSWORD=${PASSWORD}\r\nAPI_TOKEN=${TOKEN}`)
  expect(screen.offer()).toContain('This looks like 2 passwords or keys.')
  expect(screen.button('Make it a secret')).toBeNull()
  await screen.click('Make them secrets')
  expect(screen.dialog()).toBeNull()
  expect(kept).toEqual([
    { name: 'db-password', value: PASSWORD },
    { name: 'api-token', value: TOKEN },
  ])
  expect(partsOf(screen.text())).toEqual(['DB_PASSWORD=', chip('db-password'), '\nAPI_TOKEN=', chip('api-token')])
  expect(screen.offer()).toBeNull()
  // The same words again are not offered a second time; with another secret, that one is.
  const other = ['Zx9', 'qw8', 'er7', 'ty6'].join('_')
  await screen.paste(`\nDB_PASSWORD=${PASSWORD}`)
  expect(screen.offer()).toBeNull()
  await screen.paste(`\nDB_PASSWORD=${PASSWORD}\nADMIN_PASSWORD=${other}`)
  expect(screen.offer()).toContain('This looks like a password.')
  await screen.click('Not now')
  expect(screen.offer()).toBeNull()
  expect(screen.words()).toContain(other) // left as the user wanted it
})

test('a long paste becomes a file, but not one with a password, which nobody would have been asked about', async () => {
  const { kept, add } = keeps()
  const screen = await composer(add)
  const log = Array.from({ length: 200 }, (_, n) => `line ${n} of the log of the server`).join('\n')
  await screen.paste(`${log}\nDB_PASSWORD=${PASSWORD}\n`)
  // It stays words, so that the offer can take the value out of them.
  expect(partsOf(screen.text()).every((part) => typeof part === 'string')).toBe(true)
  expect(screen.offer()).toContain('This looks like a password.')
  await screen.click('Make it a secret')
  await screen.click('Add secret')
  expect(kept).toEqual([{ name: 'db-password', value: PASSWORD }])
  expect(screen.words()).toContain('line 199 of the log')
  expect(screen.text()).not.toContain(PASSWORD)
  // Without one it is a file, as before.
  await screen.set('')
  await screen.paste(log)
  expect(screen.offer()).toBeNull()
  await vi.waitFor(() => expect(partsOf(screen.text())).toMatchObject([{ k: 'file' }, ' ']))
})

test('a secret that could not be kept stays offered with why, and the others are chips', async () => {
  const kept: string[] = []
  let refuse = true
  const add = async (name: string, value: string) => {
    if (name === 'api-token' && refuse) throw new Error('The engine is not there')
    kept.push(value)
    return { name, path: pathOf(name) }
  }
  const screen = await composer(add)
  await screen.paste(`DB_PASSWORD=${PASSWORD}\nAPI_TOKEN=${TOKEN}`)
  await screen.click('Make them secrets')
  expect(partsOf(screen.text())).toEqual(['DB_PASSWORD=', chip('db-password'), `\nAPI_TOKEN=${TOKEN}`])
  expect(screen.offer()).toContain('api-token was not kept: The engine is not there')
  refuse = false
  await screen.click('Make it a secret')
  await screen.click('Add secret')
  expect(kept).toEqual([PASSWORD, TOKEN])
  expect(screen.words()).toBe('DB_PASSWORD=\nAPI_TOKEN=')
  expect(screen.offer()).toBeNull()
})

test('the offer goes with its words, like after Send', async () => {
  const { add } = keeps()
  const screen = await composer(add)
  await screen.paste(`password: ${PASSWORD}`)
  expect(screen.offer()).toContain('This looks like a password.')
  await screen.key('Enter')
  expect(screen.text()).toBe('')
  expect(screen.offer()).toBeNull()
  expect(add).not.toHaveBeenCalled()
})

test('a kept secret whose value the message no longer has is never added without a word about it', async () => {
  const { kept, add } = keeps()
  const screen = await composer(add)
  await screen.paste(`password: ${PASSWORD}`)
  await screen.click('Make it a secret')
  // While the dialog is open the words become others, in which the value is written another way.
  await screen.set(`password: ${PASSWORD.split('-').join(' ')}`)
  await screen.click('Add secret')
  expect(kept).toEqual([{ name: 'password', value: PASSWORD }])
  expect(screen.offer()).toContain('Kept as password. Its value was not found in the message any more')
  expect(screen.button('Make it a secret')).toBeNull()
  expect(partsOf(screen.text()).filter((part) => typeof part !== 'string')).toEqual([chip('password')])
  await screen.click('Close')
  expect(screen.offer()).toBeNull()
})

test('the dialog, the chip and its menu say what holds of a secret, never that only its agent reads it', async () => {
  const { add } = keeps()
  const screen = await composer(add)
  await screen.paste(`password: ${PASSWORD}`)
  await screen.click('Make it a secret')
  expect(screen.dialog()?.textContent).toContain(
    "Kept out of the chat and Vecdo's database. The agent of this task reads it from a file when it needs it",
  )
  expect(screen.dialog()?.textContent).not.toMatch(/only/i)
  await screen.click('Add secret')
  const made = document.querySelector('[data-composer] [data-chip]') as HTMLElement
  expect(made.title).toBe(`password\n${SECRET_SAYS}`)
  expect(SECRET_SAYS).toContain("kept out of the chat and Vecdo's database. Its agent reads it from a file")
  // Its menu names it like the chat does, and not by where its file is.
  await act(async () => void made.dispatchEvent(new MouseEvent('click', { bubbles: true })))
  expect(document.body.textContent).toContain('🔑 password · kept out of the chat')
  expect(document.body.textContent).not.toContain(pathOf('password'))
  expect(document.body.textContent).not.toMatch(/only (the|its) agent/i)
})

test('⌥⌘V keeps what was copied whole, with its lines, in a field that hides them until the eye shows them', async () => {
  const { kept, add } = keeps()
  // Not the clipboard of this computer: jsdom has none.
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { readText: async () => `${PEM.join('\r\n')}\r\n` },
  })
  const screen = await composer(add)
  await screen.paste('Deploy with ')
  await screen.key('v', { code: 'KeyV', altKey: true, metaKey: true })
  const field = screen.dialog()?.querySelector('textarea') as HTMLTextAreaElement
  expect(field.value).toBe(PEM.join('\n'))
  expect(field.rows).toBe(PEM.length)
  // Hidden like a password, a dot for each letter, and not copied out while it is.
  expect(dialogStyles.hidden).toBeTruthy()
  expect(field.classList.contains(dialogStyles.hidden ?? '')).toBe(true)
  const css = readFileSync(join(import.meta.dirname, '../src/renderer/composer/SecretDialog.module.css'), 'utf8')
  expect(css).toMatch(/\.hidden \{\s*-webkit-text-security: disc;\s*\}/)
  const copy = new Event('copy', { bubbles: true, cancelable: true })
  await act(async () => void field.dispatchEvent(copy))
  expect(copy.defaultPrevented).toBe(true)
  await screen.click('Show the value')
  expect(field.classList.contains(dialogStyles.hidden ?? '')).toBe(false)
  await screen.click('Hide the value')
  expect(field.classList.contains(dialogStyles.hidden ?? '')).toBe(true)
  await screen.click('Add secret')
  expect(kept).toEqual([{ name: 'private-key', value: PEM.join('\n') }])
  expect(partsOf(screen.text())).toEqual(['Deploy with ', chip('private-key'), ' '])
})

test('Enter in the field of the value adds the secret, and Shift+Enter or the end of a typed word does not', async () => {
  const { kept, add } = keeps()
  const screen = await composer(add)
  await screen.paste(`password: ${PASSWORD}`)
  await screen.click('Make it a secret')
  const field = screen.dialog()?.querySelector('textarea') as HTMLTextAreaElement
  const press = async (more: KeyboardEventInit) => {
    const event = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true, ...more })
    await act(async () => void field.dispatchEvent(event))
    return event
  }
  // A new line of the value, which the field makes itself, and the Enter that ends a word of an input method.
  expect((await press({ shiftKey: true })).defaultPrevented).toBe(false)
  expect((await press({ isComposing: true })).defaultPrevented).toBe(false)
  expect(kept).toEqual([])
  expect(screen.dialog()).not.toBeNull()
  await screen.type('Value', `${PASSWORD}\nsecond line`)
  expect(field.rows).toBe(2)
  expect((await press({})).defaultPrevented).toBe(true)
  expect(kept).toEqual([{ name: 'password', value: `${PASSWORD}\nsecond line` }])
  expect(screen.dialog()).toBeNull()
  expect(screen.words()).toBe('password: ')
})
