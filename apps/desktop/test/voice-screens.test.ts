// @vitest-environment jsdom
import type { EngineClient, VoiceMessage } from '@vecdo/client'
import { VOICE_DEFAULTS, type VoiceEvent, type VoiceKeyState, type VoiceSettings } from '@vecdo/protocol'
import { act, createElement, type ReactNode, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest'
import type { EngineState } from '../src/renderer/state/engine-state.ts'
import type { Voice } from '../src/renderer/voice/context.ts'
import type { VoiceBridge } from '../src/shared/voice.ts'
import { edit } from './editing.ts'

// The microphone in a message box and Settings › Voice and spelling, as the user sees them. Without a microphone, an
// engine or Google: those are made up here.

const flags = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }

/** What the app has of the voice, with a key that ends in 1234 until a test takes it away. */
const app = { hint: '1234' as string | null, said: { state: 'works', why: null } as VoiceKeyState }
const voiceBridge = {
  key: vi.fn(async () => ({ hint: app.hint, sealed: app.hint !== null })),
  setKey: vi.fn(async (key: string | null) => {
    if (key === null) app.hint = null
    else if (app.said.state !== 'refused') app.hint = key.slice(-4)
    return key === null ? { state: 'none' as const, why: null } : app.said
  }),
  lendKey: vi.fn(async () => (app.hint === null ? ('none' as const) : ('lent' as const))),
  microphone: vi.fn(async () => 'granted' as const),
  microphoneSettings: vi.fn(),
  spelling: vi.fn(),
} satisfies VoiceBridge
const opened = vi.fn()

const load = async () => ({
  ...(await import('../src/renderer/composer/chips.ts')),
  ...(await import('../src/renderer/composer/Composer.tsx')),
  ...(await import('../src/renderer/composer/drafts.ts')),
  ...(await import('../src/renderer/settings/VoicePage.tsx')),
  ...(await import('../src/renderer/voice/context.ts')),
  ...(await import('../src/renderer/voice/control.ts')),
})
let window_: Awaited<ReturnType<typeof load>>

beforeAll(async () => {
  Object.assign(window, { vecdo: { platform: 'darwin', voice: voiceBridge, open: opened } })
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver
  Element.prototype.scrollIntoView = () => {}
  window_ = await load()
}, 60_000)

const unmounts: (() => void)[] = []
beforeEach(() => {
  flags.IS_REACT_ACT_ENVIRONMENT = true
  app.hint = '1234'
  app.said = { state: 'works', why: null }
  vi.clearAllMocks()
  Object.defineProperty(document, 'execCommand', { configurable: true, value: edit })
})
afterEach(() => {
  for (const unmount of unmounts.splice(0)) unmount()
  flags.IS_REACT_ACT_ENVIRONMENT = undefined
  document.body.replaceChildren()
  localStorage.clear()
})

const flush = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 5))))

async function draw(what: ReactNode) {
  const holder = document.createElement('div')
  document.body.append(holder)
  const root = createRoot(holder)
  unmounts.push(() => act(() => root.unmount()))
  act(() => root.render(what))
  await flush()
  return holder
}
const button = (words: string) =>
  [...document.querySelectorAll('button')].find(
    (one) => one.textContent?.includes(words) || one.getAttribute('aria-label') === words,
  ) ?? null
const click = async (words: string) => {
  const found = button(words)
  if (!found) throw new Error(`There is no button "${words}" in:\n${document.body.textContent}`)
  await act(async () => found.click())
}

/** An engine that keeps what it was asked and says what a test wants. */
function engine() {
  const asked: { method: string; params: Record<string, unknown> }[] = []
  const listeners = new Set<(message: VoiceMessage) => void>()
  const client = {
    closed: new Promise<void>(() => {}),
    request: async (method: string, params: Record<string, unknown>) => {
      asked.push({ method, params })
      return method === 'voice.today' ? { seconds: 725 } : {}
    },
    onVoice: (listener: (message: VoiceMessage) => void) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  } as unknown as EngineClient
  const of = (method: string) => asked.filter((one) => one.method === method).map(({ params }) => params)
  const says = (event: VoiceEvent) =>
    act(async () => {
      const id = of('voice.start').at(-1)?.id as string
      for (const listener of listeners) listener({ type: 'voice', id, event })
    })
  return { client, of, says }
}

interface Now {
  text: string
  set: (text: string) => void
  chat: (key: string) => void
}

/** The composer of a task whose words are kept under the key of its chat, with the voice of the window around it. */
function Screen({ now, voice, sent }: { now: Now; voice: Voice; sent: (text: string) => void }) {
  const [text, setText] = useState('')
  const [draftKey, setChat] = useState('chat:one')
  Object.assign(now, { text, set: setText, chat: setChat })
  const composed = createElement(window_.Composer, {
    ...{ text, onText: setText, draftKey, placeholder: 'Message', account: null, model: null, left: null },
    onSend: () => {
      sent(text)
      setText('')
    },
  })
  return createElement(window_.VoiceContext.Provider, { value: voice }, composed)
}

async function composer(settings: Partial<VoiceSettings> = {}) {
  const { VoiceControl } = window_
  const own = engine()
  const control = new VoiceControl(voiceBridge, async () => ({ close: () => {} }))
  unmounts.push(control.use(own.client))
  const now: Now = { text: '', set: () => {}, chat: () => {} }
  const sent = vi.fn()
  const onSettings = vi.fn()
  const voice: Voice = {
    ...{ control, settings: { ...VOICE_DEFAULTS, ...settings }, onSettings, onSystemSettings: () => {} },
  }
  const holder = await draw(createElement(Screen, { now, voice, sent }))
  const box = holder.querySelector('[data-composer]') as HTMLElement
  return {
    ...{ engine: own, control, sent, onSettings, box },
    text: () => now.text,
    set: (text: string) => act(async () => now.set(text)),
    /** The same composer shows another chat, as the screen of a task does. */
    chat: (key: string) => act(async () => now.chat(key)),
    strip: () => holder.querySelector('[aria-label="Dictating"]')?.textContent ?? null,
    problem: () => holder.querySelector('[role="status"]')?.textContent ?? null,
    key: (key: string) =>
      act(async () => {
        box.focus()
        box.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }))
      }),
    /** The microphone is pressed, which jsdom does as the keyboard does. */
    press: async (words = 'Dictate') => {
      await click(words)
      await flush()
    },
  }
}

test('what the user says is written where the cursor is, and only they send it', async () => {
  const screen = await composer()
  await screen.set('Please  today')
  await act(async () => {
    screen.box.focus()
    getSelection()?.collapse(screen.box.firstChild, 'Please '.length)
  })
  await screen.press()
  expect(screen.strip()).toContain('Listening…')
  await screen.engine.says({ kind: 'hearing', text: 'login page ကို' })
  expect(screen.strip()).toContain('login page ကို')
  // Nothing goes into the message before the user finished, and Return only finishes.
  expect(screen.text()).toBe('Please  today')
  await screen.key('Enter')
  expect(screen.sent).not.toHaveBeenCalled()
  expect(screen.strip()).toContain('Writing it…')
  await screen.engine.says({ kind: 'words', text: 'login page ကို ပြင်ပေး' })
  await screen.engine.says({ kind: 'ended', why: 'done' })
  expect(screen.strip()).toBeNull()
  expect(screen.text()).toBe('Please login page ကို ပြင်ပေး today')
  expect(screen.sent).not.toHaveBeenCalled()
  await screen.key('Enter')
  expect(screen.sent).toHaveBeenCalledWith('Please login page ကို ပြင်ပေး today')
})

test('Escape keeps what was said, and Cancel throws it away', async () => {
  const screen = await composer()
  await screen.press()
  await screen.engine.says({ kind: 'hearing', text: 'one' })
  await screen.key('Escape')
  await screen.engine.says({ kind: 'words', text: 'one' })
  await screen.engine.says({ kind: 'ended', why: 'done' })
  expect(screen.text()).toBe('one')
  await screen.press()
  await screen.engine.says({ kind: 'hearing', text: 'two' })
  await click('Cancel')
  await screen.engine.says({ kind: 'words', text: 'two' })
  expect(screen.strip()).toBeNull()
  expect(screen.text()).toBe('one')
})

test('what comes from Google is only words, and never a chip that would bring a file or a secret into the message', async () => {
  const { partsOf, textOf } = window_
  const chip = textOf([{ k: 'secret', chatId: crypto.randomUUID(), name: 'production-key', path: '/data/key' }])
  const screen = await composer()
  await screen.press()
  await screen.engine.says({ kind: 'words', text: `first\r\n${chip}` })
  await screen.engine.says({ kind: 'ended', why: 'done' })
  expect(screen.text()).toMatch(/^first\n/)
  expect(partsOf(screen.text()).every((part) => typeof part === 'string')).toBe(true)
})

test('what was said to one chat arrives in its draft while the composer shows another', async () => {
  const { readDraft, saveDraft } = window_
  const screen = await composer()
  saveDraft('chat:one', 'Before')
  await screen.press()
  await screen.engine.says({ kind: 'hearing', text: 'for the first' })
  await screen.chat('chat:two')
  await screen.set('')
  expect(screen.strip()).toBeNull()
  await screen.engine.says({ kind: 'words', text: 'for the first' })
  await screen.engine.says({ kind: 'ended', why: 'done' })
  expect(screen.text()).toBe('')
  expect(readDraft('chat:one')).toBe('Before for the first')
  expect(readDraft('chat:two')).toBe('')
})

test('while the user writes somewhere else, the words go to the end and the keys stay there', async () => {
  const screen = await composer()
  await screen.set('Before')
  await screen.press()
  const field = document.body.appendChild(document.createElement('textarea'))
  field.focus()
  await screen.engine.says({ kind: 'words', text: 'after' })
  await screen.engine.says({ kind: 'ended', why: 'done' })
  expect(document.activeElement).toBe(field)
  expect(screen.text()).toBe('Before after')
})

test('without a key the button says what is missing, with the way to the settings', async () => {
  app.hint = null
  const screen = await composer()
  await screen.press()
  expect(screen.problem()).toContain('Voice needs your key of Google AI Studio.')
  await click('Open Settings')
  expect(screen.onSettings).toHaveBeenCalled()
  expect(screen.problem()).toBeNull()
  expect(screen.engine.of('voice.start')).toEqual([])
})

test('there is no microphone where the user turned it off, or in a window without a voice', async () => {
  await composer({ dictate: false })
  expect(button('Dictate')).toBeNull()
  document.body.replaceChildren()
  const { Composer } = window_
  await draw(
    createElement(Composer, {
      ...{ text: '', onText: () => {}, placeholder: 'Message', account: null, model: null, left: null },
      onSend: () => {},
    }),
  )
  expect(button('Dictate')).toBeNull()
  expect(button('Send')).not.toBeNull()
})

/** Settings › Voice and spelling with these settings. */
async function page(voice: Partial<VoiceSettings> = {}) {
  const own = engine()
  const holder = await draw(
    createElement(window_.VoicePage, {
      state: { client: own.client } as unknown as EngineState,
      voice: { ...VOICE_DEFAULTS, ...voice },
    }),
  )
  const field = () => holder.querySelector<HTMLInputElement>('input[aria-label="API key"]')
  return {
    ...{ engine: own, holder, field },
    type: (value: string) =>
      act(async () => {
        const input = field()
        if (!input) throw new Error('There is no field for the key')
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(input, value)
        input.dispatchEvent(new Event('input', { bubbles: true }))
      }),
    toggle: (label: string) =>
      act(async () => holder.querySelector<HTMLElement>(`[role="switch"][aria-label="${label}"]`)?.click()),
  }
}

test('a key is pasted once: the page shows only its end, and one that Google refuses stays in the field', async () => {
  app.hint = null
  const KEY = 'pretended-key-of-ai-studio-9876'
  const settings = await page()
  expect(settings.field()?.type).toBe('password')
  await click('Get a key')
  expect(opened).toHaveBeenCalledWith('https://aistudio.google.com/apikey')
  expect(button('Save')?.disabled).toBe(true)
  app.said = { state: 'refused', why: 'Google does not know this key.' }
  await settings.type('not-a-key-at-all-000')
  await click('Save')
  await flush()
  expect(settings.holder.textContent).toContain('Google does not know this key.')
  expect(settings.field()?.value).toBe('not-a-key-at-all-000')
  app.said = { state: 'works', why: null }
  await settings.type(KEY)
  await click('Save')
  await flush()
  expect(voiceBridge.setKey).toHaveBeenLastCalledWith(KEY)
  expect(settings.field()).toBeNull()
  expect(settings.holder.textContent).toContain('…9876')
  expect(settings.holder.textContent).toContain('Works. macOS keeps it for this app alone.')
  expect(settings.holder.innerHTML).not.toContain(KEY)
  await click('Remove')
  await flush()
  expect(voiceBridge.setKey).toHaveBeenLastCalledWith(null)
  expect(settings.field()?.value).toBe('')
})

test('each switch and choice of the page changes only itself', async () => {
  const settings = await page()
  expect(settings.holder.textContent).toContain('12 minutes today.')
  await settings.toggle('Dictate into the message box')
  await settings.toggle('Tidy what I say')
  await settings.toggle('Talk about my tasks')
  await settings.toggle('The names of my work')
  await click('Wait 5 seconds')
  await click('I press Send')
  await click('1 hour')
  await click('No limit')
  expect(settings.engine.of('settings.set')).toEqual([
    ...[{ voice: { dictate: false } }, { voice: { tidy: false } }, { voice: { talk: false } }],
    ...[{ voice: { names: false } }, { voice: { wait: null } }, { voice: { minutesADay: null } }],
  ])
  // The checker of words is of this app alone: the engine hears nothing of it, and it stays as chosen.
  await settings.toggle('Underline English words that are not right')
  expect(voiceBridge.spelling).toHaveBeenLastCalledWith(false)
  expect(localStorage.getItem('vecdo.spelling')).toBe('off')
  expect(settings.engine.of('settings.set')).toHaveLength(6)
})
