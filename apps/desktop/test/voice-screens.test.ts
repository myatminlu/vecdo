// @vitest-environment jsdom
import type { EngineClient, VoiceMessage } from '@vecdo/client'
import {
  type ChatEvent,
  VOICE_DEFAULTS,
  type VoiceAction,
  type VoiceEvent,
  type VoiceKeyState,
  type VoiceSettings,
} from '@vecdo/protocol'
import { act, type ComponentProps, createElement, type ReactNode, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeAll, beforeEach, expect, onTestFinished, test, vi } from 'vitest'
import type { EngineData, EngineState } from '../src/renderer/state/engine-state.ts'
import type { Voice } from '../src/renderer/voice/context.ts'
import type { VoiceBridge } from '../src/shared/voice.ts'
import { edit } from './editing.ts'

// The microphone in a message box, Talk over it and Settings › Voice and spelling, as the user sees them. Without a
// microphone, an engine or Google: those are made up here, and so is what the browser says of what the user can see.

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
  onAway: vi.fn(() => () => {}),
  spelling: vi.fn(),
} satisfies VoiceBridge
const opened = vi.fn()

/** Whether the window is in front, as the app says it. */
const front = { is: true, tells: new Set<(front: boolean) => void>() }
const onFront = (tell: (front: boolean) => void) => {
  front.tells.add(tell)
  tell(front.is)
  return () => void front.tells.delete(tell)
}
const goes = (is: boolean) =>
  act(async () => {
    front.is = is
    for (const tell of front.tells) tell(is)
  })

/** What the browser watches for the voice. */
const sights = new Set<Sight>()
class Sight {
  readonly #tell: (entries: object[]) => void
  constructor(tell: (entries: object[]) => void) {
    this.#tell = tell
  }
  observe() {
    sights.add(this)
  }
  disconnect() {
    sights.delete(this)
  }
  /** How much of it is on the screen, and whether anything lies over it. */
  sees(intersectionRatio: number, isVisible = true) {
    this.#tell([{ intersectionRatio, isVisible }])
  }
}
const sees = (ratio: number, clear = true) =>
  act(async () => {
    for (const sight of sights) sight.sees(ratio, clear)
  })

const load = async () => ({
  ...(await import('../src/renderer/automations/AutomationEditor.tsx')),
  ...(await import('../src/renderer/composer/chips.ts')),
  ...(await import('../src/renderer/composer/Composer.tsx')),
  ...(await import('../src/renderer/composer/drafts.ts')),
  ...(await import('../src/renderer/ideas/IdeaBox.tsx')),
  ...(await import('../src/renderer/ideas/IdeaEditor.tsx')),
  ...(await import('../src/renderer/ideas/plan.ts')),
  ...(await import('../src/renderer/settings/VoicePage.tsx')),
  ...(await import('../src/renderer/task/Conversation.tsx')),
  ...(await import('../src/renderer/task/transcript.ts')),
  ...(await import('../src/renderer/voice/context.ts')),
  ...(await import('../src/renderer/voice/control.ts')),
  ...(await import('../src/renderer/voice/Talk.tsx')),
})
let window_: Awaited<ReturnType<typeof load>>

beforeAll(async () => {
  Object.assign(window, { vecdo: { platform: 'darwin', voice: voiceBridge, open: opened, onFront } })
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver
  globalThis.IntersectionObserver = Sight as unknown as typeof IntersectionObserver
  Element.prototype.scrollIntoView = () => {}
  window_ = await load()
}, 60_000)

const unmounts: (() => void)[] = []
beforeEach(() => {
  flags.IS_REACT_ACT_ENVIRONMENT = true
  app.hint = '1234'
  app.said = { state: 'works', why: null }
  front.is = true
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

/** A clock that only the test moves on: how long a busy computer takes for a step counts for nothing. */
function ownClock() {
  let now = Date.now()
  const clock = vi.spyOn(Date, 'now').mockImplementation(() => now)
  onTestFinished(() => void clock.mockRestore())
  return {
    passes: (ms: number) => {
      now += ms
    },
  }
}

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
function Screen({
  now,
  voice,
  sent,
  enough,
}: {
  now: Now
  voice: Voice
  sent: (text: string) => void
  enough: ReactNode
}) {
  const [text, setText] = useState('')
  const [draftKey, setChat] = useState('chat:one')
  Object.assign(now, { text, set: setText, chat: setChat })
  const composed = createElement(window_.Composer, {
    ...{ text, onText: setText, draftKey, placeholder: 'Message', account: null, model: null, left: null, enough },
    onSend: () => {
      sent(text)
      setText('')
    },
  })
  return createElement(window_.VoiceContext.Provider, { value: voice }, composed)
}

async function composer(settings: Partial<VoiceSettings> = {}, enough: ReactNode = null) {
  const { VoiceControl } = window_
  const own = engine()
  const openTask = vi.fn()
  const control = new VoiceControl({
    ...{ bridge: voiceBridge, openTask, openMicrophone: async () => ({ mute: () => {}, close: () => {} }) },
    openPlayer: () => ({ play: () => {}, hush: () => {}, close: () => {} }),
  })
  unmounts.push(control.use(own.client))
  const now: Now = { text: '', set: () => {}, chat: () => {} }
  const sent = vi.fn()
  const onSettings = vi.fn()
  const voice: Voice = {
    ...{ control, settings: { ...VOICE_DEFAULTS, ...settings }, onSettings, onSystemSettings: () => {} },
    onOpenTask: openTask,
  }
  const holder = await draw(createElement(Screen, { now, voice, sent, enough }))
  const box = holder.querySelector('[data-composer]') as HTMLElement
  return {
    ...{ engine: own, control, voice, sent, onSettings, openTask, box },
    /** Its buttons, in their order. */
    buttons: () => [...holder.querySelectorAll('button')].map((one) => one.getAttribute('aria-label')),
    text: () => now.text,
    set: (text: string) => act(async () => now.set(text)),
    /** The same composer shows another chat, as the screen of a task does. */
    chat: (key: string) => act(async () => now.chat(key)),
    strip: () => holder.querySelector('[aria-label="Dictating"]')?.textContent ?? null,
    problem: () => holder.querySelector('[role="status"]')?.textContent ?? null,
    talk: () => holder.querySelector<HTMLElement>('[aria-label="Talk"]:not(button)'),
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

test('no microphone comes into the place of a button that goes with its press, like the one that marks a task as done', async () => {
  const { buttons } = await composer({}, createElement('button', { type: 'button', 'aria-label': 'Mark as done' }))
  // All of them stand at the right, so when one goes, only what is left of it moves.
  const right = ['Mark as done', 'Dictate', 'Talk']
  expect(buttons().filter((name) => name !== null && right.includes(name))).toEqual(right)
})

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
  const dialog = document.createElement('div')
  dialog.setAttribute('role', 'dialog')
  // The terminal, a page in the chat, and a question that waits for Return.
  for (const field of [document.createElement('textarea'), document.createElement('iframe'), dialog]) {
    await screen.press()
    document.body.append(field)
    const keys = field === dialog ? dialog.appendChild(document.createElement('button')) : field
    keys.focus()
    expect(document.activeElement).toBe(keys)
    await screen.engine.says({ kind: 'words', text: 'after' })
    await screen.engine.says({ kind: 'ended', why: 'done' })
    expect(document.activeElement).toBe(keys)
    field.remove()
  }
  expect(screen.text()).toBe('Before after after after')
})

test('under a panel nobody speaks into the message box, and what was said until then is in it', async () => {
  const { TalkAtEnd } = window_
  const screen = await composer()
  await screen.set('Before')
  await screen.press()
  await screen.engine.says({ kind: 'hearing', text: 'the panel' })
  const message = document.querySelector('[aria-label="Message"]') as HTMLElement
  message.checkVisibility = () => false
  const elsewhere = document.body.appendChild(document.createElement('button'))
  elsewhere.focus()
  await draw(createElement(TalkAtEnd, { voice: screen.voice, covered: 'the panel' }))
  expect(screen.strip()).toContain('Writing it…')
  await screen.engine.says({ kind: 'words', text: 'the panel' })
  await screen.engine.says({ kind: 'ended', why: 'done' })
  expect(screen.text()).toBe('Before the panel')
  expect(document.activeElement).toBe(elsewhere)
})

/** A new idea, whose words are kept by who shows it. */
function Idea({ client }: { client: EngineClient }) {
  const [text, onText] = useState('An idea')
  return createElement(window_.IdeaEditor, { client, projects: [], ideas: [], text, onText, onAdded: () => {} })
}

test('Keep and Create only finish while the user still speaks, so that they see the words first', async () => {
  const { voice, engine: own } = await composer()
  const { AutomationEditor, VoiceContext } = window_
  const state = { client: own.client } as unknown as EngineState
  const data = {
    ...{ projects: [], automations: [], servers: [], accounts: [], chats: [], workspaces: [], settings: null },
  } as unknown as EngineData
  /** Speaks into the composer of a form and presses its button meanwhile. */
  const speaksInto = async (form: ReactNode, press: string) => {
    document.body.replaceChildren()
    const screen = await draw(createElement(VoiceContext.Provider, { value: voice }, form))
    await click('Dictate')
    await flush()
    await own.says({ kind: 'hearing', text: 'with more words' })
    await click(press)
    expect(screen.querySelector('[aria-label="Dictating"]')?.textContent).toContain('Writing it…')
    await own.says({ kind: 'words', text: 'with more words' })
    await own.says({ kind: 'ended', why: 'done' })
    expect(screen.querySelector('[data-composer]')?.textContent).toContain('with more words')
    return screen
  }
  await speaksInto(createElement(Idea, { client: own.client }), 'Keep')
  expect(own.of('idea.save')).toEqual([])
  await click('Keep')
  expect(own.of('idea.save')).toMatchObject([{ text: 'An idea with more words' }])

  const automation = createElement(AutomationEditor, {
    ...{ state, data, id: null, example: null },
    ...{ onSaved: () => {}, onOpen: () => {}, onDeleted: () => {}, onAddAccount: () => {} },
  })
  const form = await speaksInto(automation, 'Create automation')
  expect(form.textContent).not.toContain('Give it a name.')
  await click('Create automation')
  expect(form.textContent).toContain('Give it a name.')
})

test('the large box of an idea waits for what the user still says, and never keeps only that', async () => {
  const { voice, engine: own } = await composer()
  const { IdeaBox, NEW_IDEA, VoiceContext, readDraft } = window_
  const idea = {
    ...{ id: 'i1', text: 'Bigger cards', chips: [], attachments: [], folders: [], projectId: null },
    ...{ createdAt: 1, changedAt: 1, usedAt: null },
  }
  const closed = vi.fn()
  const open = async (which: typeof idea | null) => {
    document.body.replaceChildren()
    closed.mockClear()
    const box = createElement(IdeaBox, {
      ...{ client: own.client, projects: [], idea: which, first: which?.text ?? '', onClose: closed },
      // Without the dimmed window around it, which is a part of the page outside what a test draws.
      frame: ({ children }: { children: ReactNode }) => children,
    })
    await draw(createElement(VoiceContext.Provider, { value: voice }, box))
    await click('Dictate')
    await flush()
    await own.says({ kind: 'hearing', text: 'and a timeline' })
  }
  const words = () => document.querySelector('[data-composer]')?.textContent
  const come = async () => {
    await own.says({ kind: 'words', text: 'and a timeline' })
    await own.says({ kind: 'ended', why: 'done' })
  }
  for (const how of ['Done', 'Close and keep it'] as const) {
    await open(idea)
    await click(how)
    expect(closed).not.toHaveBeenCalled()
    await come()
    expect(words()).toBe('Bigger cards and a timeline')
    await click(how)
    expect(closed).toHaveBeenCalledOnce()
    expect(own.of('idea.save').at(-1)).toMatchObject({ id: 'i1', text: 'Bigger cards and a timeline' })
  }
  expect(own.of('idea.save')).toHaveLength(2)

  // The app ends while they speak: what was heard is behind the words of the idea, not in their place.
  await open(idea)
  act(() => voice.control.close())
  expect(readDraft('idea:i1')).toBe('Bigger cards and a timeline')
  localStorage.clear()

  // Discard does not leave the last words behind for the next idea.
  await open(null)
  await come()
  await click('Dictate')
  await flush()
  await click('Discard')
  expect(closed).not.toHaveBeenCalled()
  await come()
  await click('Discard')
  expect(closed).toHaveBeenCalledOnce()
  expect(readDraft(NEW_IDEA)).toBe('')
})

test('without a key the button says what is missing, with the way to the settings', async () => {
  app.hint = null
  const screen = await composer()
  await screen.press()
  expect(screen.problem()).toContain('Voice needs your key of Google AI Studio.')
  // A press in it leaves the cursor in the words.
  const down = new MouseEvent('mousedown', { bubbles: true, cancelable: true })
  button('Open Settings')?.dispatchEvent(down)
  expect(down.defaultPrevented).toBe(true)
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

const wants = (changes: Partial<VoiceAction> = {}): VoiceEvent => ({
  kind: 'action',
  action: {
    ...{ id: 'one', what: 'message', task: 'Login page', workspaceId: 'the-task', project: 'shop', question: null },
    ...{ words: 'ခလုတ်ကို ညှိပေး', state: 'asks', wait: null, why: null, ...changes },
  },
})

test('Talk shows over the message box, which stays as the user left it', async () => {
  const screen = await composer()
  await screen.set('half a message')
  await act(async () => screen.box.focus())
  await screen.press('Talk')
  expect(screen.talk()?.textContent).toContain('What it reads of them goes to Google too.')
  expect(screen.talk()?.nextElementSibling?.getAttribute('aria-label')).toBe('Message')
  expect(document.querySelector('[data-composer]')).toBe(screen.box)
  expect(document.activeElement).toBe(screen.box)
  expect(button('End the talk')?.getAttribute('aria-pressed')).toBe('true')
  await screen.engine.says({ kind: 'ready' })
  await screen.engine.says({ kind: 'said', n: 0, who: 'user', text: 'Login page ဘယ်ရောက်ပြီလဲ' })
  await screen.engine.says({ kind: 'said', n: 1, who: 'voice', text: 'ပြီးပါပြီ။' })
  expect(screen.talk()?.textContent).toMatch(/Talking.*YouLogin page ဘယ်ရောက်ပြီလဲGeminiပြီးပါပြီ။/)
  await click('Mute')
  expect(screen.talk()?.textContent).toContain('Muted')
  await click('Unmute')
  await click('End')
  expect(screen.talk()).toBeNull()
  expect(document.querySelector('[data-composer]')).toBe(screen.box)
  expect(screen.text()).toBe('half a message')
})

test('the exact words are before the user for their seconds, which count only while they see them', async () => {
  ownClock()
  const screen = await composer()
  await screen.press('Talk')
  await screen.engine.says({ kind: 'ready' })
  await screen.engine.says(wants())
  expect(screen.talk()?.textContent).toContain('Message to “Login page” · shop')
  expect(screen.talk()?.textContent).toContain('ခလုတ်ကို ညှိပေး')
  const said = () => screen.engine.of('voice.answer').map(({ say }) => say)
  // Not while a part of it is outside the window, or under a menu.
  await sees(0.5)
  await sees(1, false)
  expect(said()).toEqual([])
  expect(document.querySelector('[role="timer"]')).toBeNull()
  await sees(1)
  expect(said()).toEqual(['seen'])
  await screen.engine.says(wants({ wait: 5 }))
  expect(document.querySelector('[role="timer"]')?.textContent).toBe('5')
  // The window is put away, and comes back.
  const away = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
  document.dispatchEvent(new Event('visibilitychange'))
  away.mockRestore()
  document.dispatchEvent(new Event('visibilitychange'))
  expect(said()).toEqual(['seen', 'hidden', 'seen'])
  // Another app comes in front, beside which all of the window still shows.
  await goes(false)
  await goes(true)
  expect(said().slice(3)).toEqual(['hidden', 'seen'])
  const ring = () => screen.talk()?.querySelector('svg')?.parentElement?.title
  await screen.engine.says(wants())
  expect(ring()).toContain('while somebody speaks')
  await click('Mute')
  expect(ring()).toBe('It waits while you are muted: nobody would hear a “no”.')
  await click('Unmute')
  await screen.engine.says(wants({ state: 'doing' }))
  expect(screen.talk()?.textContent).toContain('Sending…')
  await screen.engine.says(wants({ state: 'done' }))
  expect(screen.talk()?.textContent).toContain('Sent to “Login page”')
  expect(button('Send now')).toBeNull()
})

test('words that go on under the edge of their box are told to the engine as not read', async () => {
  const screen = await composer()
  await screen.press('Talk')
  await screen.engine.says({ kind: 'ready' })
  const height = vi.spyOn(Element.prototype, 'scrollHeight', 'get').mockReturnValue(900)
  await screen.engine.says(wants({ words: 'Line after line. '.repeat(200) }))
  await sees(1)
  height.mockRestore()
  expect(screen.engine.of('voice.answer').map(({ say }) => say)).toEqual(['part'])
  const why = 'Not all of it fits here, so read it first.'
  await screen.engine.says(wants({ why }))
  expect(screen.talk()?.textContent).toContain(why)
  expect(button('Send')).not.toBeNull()
})

test('a click counts once there was time to read what it is about, also one on Cancel', async () => {
  const clock = ownClock()
  const screen = await composer()
  await screen.press('Talk')
  await screen.engine.says({ kind: 'ready' })
  await screen.engine.says(wants())
  const clicked = () =>
    screen.engine
      .of('voice.answer')
      .flatMap(({ say, actionId }) => (/yes|no/.test(String(say)) ? [[actionId, say]] : []))
  await click('Send now')
  await sees(1)
  await click('Send now')
  await click('Cancel')
  clock.passes(399)
  await click('Send now')
  await click('Cancel')
  expect(clicked()).toEqual([])
  clock.passes(1)
  await click('Send now')
  expect(clicked()).toEqual([['one', 'yes']])
  // What comes next is in the same place, and was not read yet.
  await screen.engine.says(wants({ id: 'two', what: 'stop', words: null }))
  await sees(1)
  expect(screen.talk()?.textContent).toContain('What it did stays.')
  await click('Stop now')
  await click('Cancel')
  expect(clicked()).toHaveLength(1)
  clock.passes(400)
  // Also where nobody could read it, like under a menu.
  await sees(1, false)
  await click('Stop now')
  await click('Cancel')
  expect(clicked()).toEqual([
    ['one', 'yes'],
    ['two', 'no'],
  ])
  await screen.engine.says(wants({ id: 'two', what: 'stop', state: 'cancelled' }))
  expect(screen.talk()?.textContent).toContain('Not stopped')
})

test('what only a click does says why, and counts no seconds', async () => {
  const screen = await composer()
  await screen.press('Talk')
  await screen.engine.says({ kind: 'ready' })
  const why = 'What an agent asks you, only you answer.'
  await screen.engine.says(wants({ what: 'answer', question: 'Which colour?', words: 'Blue', why }))
  expect(screen.talk()?.textContent).toContain('Answer to “Login page” · shopWhich colour?Blue')
  expect(screen.talk()?.textContent).toContain(why)
  expect(screen.talk()?.querySelector('svg')).toBeNull()
  expect(button('Answer')).not.toBeNull()
  // A new task can be opened from where it was started, also after the talk.
  await screen.engine.says(wants({ id: 'two', what: 'new', task: 'Tests', workspaceId: 'the-new-one', state: 'doing' }))
  await click('End')
  await screen.engine.says(wants({ id: 'two', what: 'new', task: 'Tests', workspaceId: 'the-new-one', state: 'done' }))
  expect(screen.talk()?.textContent).toContain('Started “Tests”')
  await click('Open')
  expect(screen.openTask).toHaveBeenCalledWith('the-new-one')
  expect(screen.talk()).toBeNull()
})

test('where no message box is on the screen Talk shows at the end of the window, and nowhere twice', async () => {
  const { TalkAtEnd } = window_
  const screen = await composer()
  const end = await draw(createElement(TalkAtEnd, { voice: screen.voice, covered: '' }))
  await screen.press('Talk')
  expect(screen.talk()).not.toBeNull()
  expect(end.textContent).toBe('')
  // The panel goes over the whole window, and the chat is under it.
  const message = document.querySelector('[aria-label="Message"]') as HTMLElement
  message.checkVisibility = () => false
  const root = createRoot(document.body.appendChild(document.createElement('div')))
  unmounts.push(() => act(() => root.unmount()))
  act(() => root.render(createElement(TalkAtEnd, { voice: screen.voice, covered: 'the panel' })))
  expect(screen.talk()).toBeNull()
  expect(end.textContent).toContain('End')
})

test('without a key Talk says so in its card, and there is none where the user turned it off or sends nothing', async () => {
  app.hint = null
  const screen = await composer()
  await screen.press('Talk')
  expect(screen.talk()?.textContent).toContain('Voice needs your key of Google AI Studio.')
  await click('Open Settings')
  expect(screen.onSettings).toHaveBeenCalled()
  expect(screen.talk()).toBeNull()
  document.body.replaceChildren()

  const off = await composer({ talk: false })
  expect(button('Talk')).toBeNull()
  expect(button('Dictate')).not.toBeNull()
  document.body.replaceChildren()
  // The words of an automation or an idea are kept, not sent.
  const { Composer, VoiceContext } = window_
  const kept = createElement(Composer, {
    ...{ text: '', onText: () => {}, placeholder: 'Message', account: null, model: null, left: null },
    ...{ onSend: () => {}, sendless: true },
  })
  const voice = { ...off.voice, settings: VOICE_DEFAULTS }
  await draw(createElement(VoiceContext.Provider, { value: voice }, kept))
  expect(button('Dictate')).not.toBeNull()
  expect(button('Talk')).toBeNull()
})

test('a message that the user only said has its mark in the chat, because a word of it may be wrong', async () => {
  const { Conversation, transcript } = window_
  const [chatId, turnId, accountId] = [crypto.randomUUID(), crypto.randomUUID(), crypto.randomUUID()]
  const words = [
    { type: 'turn.started', accountId, model: 'm', text: 'Typed' },
    { type: 'message.added', id: crypto.randomUUID(), text: 'Said while it works', byTask: true, byVoice: true },
    { type: 'turn.finished', status: 'finished' },
    { type: 'turn.started', accountId, model: 'm', text: 'Said', byTask: true, byVoice: true },
  ]
  const events = words.map((event, at) => ({ chatId, turnId, seq: at + 1, at: 1_000 + at, event }))
  const props = {
    ...{ blocks: transcript(events as unknown as ChatEvent[]), nameOf: () => ({ name: 'Work', colour: '' }) },
    ...{ turn: null, folder: null, onContinue: null },
  } as unknown as ComponentProps<typeof Conversation>
  const chat = await draw(createElement(Conversation, props))
  const marked = [...chat.querySelectorAll('[title^="You said this to Talk"]')]
  expect(marked.map((mark) => mark.textContent)).toEqual(['by voice', 'by voice'])
  expect(chat.textContent).toMatch(/Typed(?!.*by voice.*Said while).*Said while it works.*by voice.*Said.*by voice/)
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

test('a key that Google is still asked about is told when the user comes back to the page meanwhile', async () => {
  app.hint = null
  let answer = () => {}
  voiceBridge.setKey.mockImplementationOnce(async (key) => {
    await new Promise<void>((resolve) => (answer = resolve))
    app.hint = key?.slice(-4) ?? null
    return { state: 'works', why: null }
  })
  const first = await page()
  await first.type('pretended-key-of-ai-studio-9876')
  await click('Save')
  expect(first.holder.textContent).toContain('Asking Google…')
  for (const unmount of unmounts.splice(0)) unmount()
  document.body.replaceChildren()

  const again = await page()
  expect(again.holder.textContent).toContain('Asking Google…')
  expect(again.field()).toBeNull()
  await act(async () => answer())
  await flush()
  expect(again.holder.textContent).toContain('…9876')
  expect(again.holder.textContent).toContain('Works. macOS keeps it for this app alone.')
  expect(button('Remove')?.disabled).toBe(false)
})

test('each switch and choice of the page changes only itself', async () => {
  const settings = await page()
  expect(settings.holder.textContent).toContain('12 minutes today.')
  // What the user has to know before they turn it on.
  expect(settings.holder.textContent).toContain('What it reads of them to answer you goes to Google too')
  expect(settings.holder.textContent).toContain('In a project with Full access nothing does, nor for a command')
  await settings.toggle('Dictate into the message box')
  await settings.toggle('Tidy what I say')
  await settings.toggle('Talk about my tasks')
  await settings.toggle('The names of my work')
  await click('Wait 5 seconds')
  await click('I press Send')
  await click('1 hour')
  await click('No limit')
  expect(settings.engine.of('settings.set')).toEqual([
    ...[{ voice: { dictate: false } }, { voice: { tidy: true } }, { voice: { talk: false } }],
    ...[{ voice: { names: false } }, { voice: { wait: null } }, { voice: { minutesADay: null } }],
  ])
  // The checker of words is of this app alone: the engine hears nothing of it, and it stays as chosen.
  await settings.toggle('Underline English words that are not right')
  expect(voiceBridge.spelling).toHaveBeenLastCalledWith(false)
  expect(localStorage.getItem('vecdo.spelling')).toBe('off')
  expect(settings.engine.of('settings.set')).toHaveLength(6)
})
