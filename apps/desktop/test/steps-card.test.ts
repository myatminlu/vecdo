// @vitest-environment jsdom
import type { ChatEvent, Decision, DidStep, LeftStep, TurnEvent } from '@vecdo/protocol'
import { act, type ComponentProps, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterAll, beforeAll, expect, test, vi } from 'vitest'
import { SetAside } from '../src/renderer/bot/aside.ts'
import { placeOf, quoteOfBlock } from '../src/renderer/task/replies.ts'
import { stepNow } from '../src/renderer/task/steps-card.ts'
import { type Block, transcript } from '../src/renderer/task/transcript.ts'
import { MEANT_MS } from '../src/renderer/voice/presses.ts'

// What Vecdo shows as left out, as the owner asked on 2026-12-29: each step once with its whole command, why, and the one
// way that gets it done, whose button writes the yes of the user as a reply to exactly that.

/** So much later it is than the clock says, so that the tests need not wait for the user to read. */
let later = 0
let Conversation: typeof import('../src/renderer/task/Conversation.tsx').Conversation
beforeAll(async () => {
  const now = performance.now.bind(performance)
  vi.spyOn(performance, 'now').mockImplementation(() => now() + later)
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver
  window.matchMedia = (query: string) =>
    ({ matches: false, media: query, addEventListener() {}, removeEventListener() {} }) as unknown as MediaQueryList
  Element.prototype.scrollIntoView = () => {}
  ;({ Conversation } = await import('../src/renderer/task/Conversation.tsx'))
}, 60_000)
afterAll(() => void vi.restoreAllMocks())

const BOT = 'the-bot'
const step = (id: string, more: Partial<LeftStep> = {}): LeftStep => ({
  ...{ id, chatId: 'font', workspaceId: 'w-font', task: 'Font 0.4', project: 'VECTOR Font', by: 'words' },
  ...{ title: 'Run outside the data guard?', detail: `cp ${id}.ttf ~/Library/Fonts/`, why: 'Its agent read a page.' },
  ...more,
})
const did = (id: string, more: Partial<DidStep> = {}): DidStep => {
  const { why: _why, by: _by, folder: _folder, ...what } = step(id)
  return { ...what, ended: 'well', byWords: true, ...more }
}
const events = (...all: TurnEvent[]): ChatEvent[] =>
  all.map((event, n) => ({ chatId: BOT, seq: n + 1, turnId: 't', at: 1_000 * (n + 1), event }))
const left = (steps: LeftStep[], more: Partial<Extract<TurnEvent, { type: 'notice' }>> = {}): TurnEvent => ({
  ...{ type: 'notice', text: `Left out: ${steps.map(({ detail }) => detail).join(', ')}`, steps },
  asks: steps.filter(({ by }) => by === 'words').map(({ id }) => id),
  ...more,
})

type Props = Partial<ComponentProps<typeof Conversation>>
function drawn(
  blocks: Block[],
  { asides = {}, ...props }: Props & { asides?: Record<string, Decision['aside']> } = {},
) {
  const holder = document.createElement('div')
  const root = createRoot(holder)
  const opened: string[] = []
  const draw = (now: Block[]) => {
    const decisionOf = (id: string) => (asides[id] ? ({ id, aside: asides[id] } as Decision) : null)
    const value = {
      ...{ list: [], decisionOf, folderOf: () => null, letDo: async () => {}, drop: async () => {} },
      openTask: (id: string) => void opened.push(id),
    }
    const rest = { nameOf: () => ({ name: 'Saya', account: null }), turn: null, folder: null, onContinue: null }
    const chat = createElement(Conversation, { ...rest, blocks: now, chatId: BOT, ...props })
    act(() => root.render(createElement(SetAside, { value }, chat)))
  }
  draw(blocks)
  const buttons = () => [...holder.querySelectorAll('button')]
  const pressNow = (name: string) =>
    act(async () => {
      const button = buttons().find(({ textContent }) => textContent === name)
      if (!button) throw new Error(`There is no button "${name}": ${buttons().map((one) => one.textContent)}`)
      button.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
  return {
    ...{ holder, opened, draw, pressNow, names: () => buttons().map(({ textContent }) => textContent) },
    text: () => holder.textContent ?? '',
    /** After the user had the time to read it. */
    press: (name: string) => {
      later += MEANT_MS + 1
      return pressNow(name)
    },
  }
}

test('one step shows its whole command and why, and the button replies to exactly this message, once', async () => {
  const long = `cp Vector.ttf ${'very-'.repeat(120)}long/`
  const sent: unknown[] = []
  let fails = true
  const onYes = async (...args: unknown[]) => {
    sent.push(args)
    if (fails) throw new Error('The connection to the engine was lost.')
  }
  const blocks = transcript(events({ type: 'text.delta', text: 'Hello' }, left([step('a', { detail: long })])))
  const { text, names, press, pressNow, opened } = drawn(blocks, { onYes })
  expect(text()).toContain(long)
  expect(text()).toContain('Run outside the data guard')
  expect(text()).toContain('Why: Its agent read a page.')
  expect(text()).toContain('Exactly this, once. Or write “yes to this step” here.')
  expect(names()).toContain('Yes, do it')
  // A press that was meant for what stood there before reaches nothing.
  await pressNow('Yes, do it')
  expect(sent).toEqual([])
  await press('Yes, do it')
  expect(sent).toEqual([[{ words: 'yes to this step', to: { seq: 2 } }, expect.any(String)]])
  expect(text()).toContain('The connection to the engine was lost.')
  // Again it is the same message, so that it goes once.
  fails = false
  await press('Try again')
  expect(sent[1]).toEqual(sent[0])
  expect(text()).toContain('You said yes. Its task hears it now.')
  expect(names()).not.toContain('Yes, do it')
  await press('VECTOR Font · Font 0.4')
  expect(opened).toEqual(['w-font'])
})

test('of several each has its own yes, and one that no yes gets done has none', async () => {
  const sent: unknown[] = []
  const secret = step('c', { by: 'secret', title: 'Show a password?', detail: 'gh auth token', why: 'It shows a key.' })
  const other = step('b', { folder: 'app', chatId: 'site', task: 'Site' })
  const blocks = transcript(events(left([step('a'), other, secret])))
  const { text, names, press } = drawn(blocks, { onYes: async (yes) => void sent.push(yes) })
  expect(text()).toContain('3 steps are not done')
  expect(text()).toContain('It runs in the folder app.')
  expect(text()).toContain('No agent gets to see a password')
  expect(text()).toContain('Exactly these, each once. Or write “yes to these steps” here.')
  expect(names().filter((name) => name?.startsWith('Yes'))).toEqual([
    'Yes to this one',
    'Yes to this one',
    'Yes to steps 1 and 2',
  ])
  await press('Yes to this one')
  expect(sent).toEqual([{ words: 'yes to this step', to: { seq: 1, words: 'cp a.ttf ~/Library/Fonts/' } }])
  // The last one is named too, so that the yes is about nothing of which they said it before.
  await press('Yes to step 2')
  expect(sent[1]).toEqual({ words: 'yes to this step', to: { seq: 1, words: 'cp b.ttf ~/Library/Fonts/' } })
})

test('all of a card is one press, and what did not go is tried again as it was, never as more', async () => {
  const sent: unknown[] = []
  let fails = true
  const onYes = async (yes: unknown) => {
    sent.push(yes)
    if (fails) throw new Error('No connection.')
  }
  const blocks = transcript(events(left([step('a'), step('b')])))
  const { names, press } = drawn(blocks, { onYes })
  const yeses = () => names().filter((name) => name?.startsWith('Yes') || name === 'Try again')
  await press('Yes to this one')
  // The button for all of them still says that it is for all of them.
  expect(yeses()).toEqual(['Try again', 'Yes to this one', 'Yes to all 2'])
  fails = false
  await press('Try again')
  expect(sent[1]).toEqual(sent[0])
  expect(yeses()).toEqual(['Yes to step 2'])

  const both = drawn(blocks, { onYes })
  await both.press('Yes to all 2')
  expect(sent.at(-1)).toEqual({ words: 'yes to these steps', to: { seq: 1 } })
})

test('what they can write is told only on the newest card, because the engine takes it for the steps of that one', () => {
  const secret = step('c', { by: 'secret', title: 'Show a password?', detail: 'gh auth token', why: 'It shows a key.' })
  const [first, second, third] = transcript(events(left([step('a')]), left([step('b'), step('d')]), left([secret])))
  const beside = (block?: Block) => {
    const { text, names } = drawn(block ? [block] : [], { onYes: async () => {} })
    // The button says itself which steps it is for, so it stays.
    return {
      words: /Exactly .*? once\.(?: Or write “.*?” here\.)?/.exec(text())?.[0],
      yes: names().includes('Yes, do it'),
    }
  }
  expect(beside(first)).toEqual({ words: 'Exactly this, once.', yes: true })
  expect(beside(second)).toMatchObject({ words: 'Exactly these, each once. Or write “yes to these steps” here.' })
  expect(beside(third)).toEqual({ words: undefined, yes: false })
  // Of two, one was done since: these words are to both, and nothing is done twice.
  const [one] = transcript(events(left([step('a'), step('b')]), { type: 'notice', text: 'Done', did: [did('b')] }))
  expect(beside(one).words).toBe('Exactly this, once. Or write “yes to these steps” here.')
})

test('what went on since stands on the card and in a line, and what is shown again is asked only there', () => {
  const again = { ...step('a'), id: 'a2' }
  const blocks = transcript(
    events(left([step('a'), step('b')]), left([again]), { type: 'notice', text: 'Done', did: [did('a2'), did('b')] }),
  )
  const [first, second, third] = blocks
  expect(first).toMatchObject({ type: 'steps', again: ['a'], did: { b: { id: 'b' } } })
  expect(second).toMatchObject({ type: 'steps', again: [], did: { a2: { id: 'a2' } } })
  expect(third).toMatchObject({ type: 'did', steps: [{ id: 'a2' }, { id: 'b' }] })
  const { text, names } = drawn(blocks, { onYes: async () => {} })
  expect(names().filter((name) => name?.startsWith('Yes'))).toEqual([])
  expect(text()).toContain('Shown again below')
  expect(text()).toContain('Because you asked for it: Run outside the data guard')
})

test('how a step stands comes from what the engine saw, also before the chat says it', () => {
  const shown = { did: {}, again: [] as string[] }
  const now = (aside: Partial<NonNullable<Decision['aside']>> | null, more: Partial<typeof shown> = {}) =>
    stepNow({ id: 'a' }, { ...shown, ...more }, aside as NonNullable<Decision['aside']> | null)
  expect(now(null)).toBe('open')
  expect(now({ state: 'left' })).toBe('open')
  expect(now({ state: 'used' })).toBe('goes')
  expect(now({ state: 'used', ended: 'well' })).toBe('done')
  expect(now({ state: 'used', ended: 'failed' })).toBe('failed')
  expect(now({ state: 'dropped' })).toBe('dropped')
  expect(now({ state: 'closed' })).toBe('closed')
  expect(now({ state: 'left' }, { again: ['a'] })).toBe('again')
  expect(now(null, { did: { a: did('a', { ended: null }) } })).toBe('ran')
})

test('without a way to send there is no button, and a step that is not open any more asks nothing', () => {
  const blocks = transcript(events(left([step('a')])))
  expect(drawn(blocks).names()).not.toContain('Yes, do it')
  const { names, text } = drawn(blocks, {
    onYes: async () => {},
    asides: { a: { state: 'used', at: 2, times: 1, ended: 'well' } },
  })
  expect(names()).not.toContain('Yes, do it')
  expect(text()).toContain('Done')
})

test('a reply quotes it as a message of Vecdo, and its quote is found again', () => {
  const blocks = transcript(events({ type: 'text.delta', text: 'Hello' }, left([step('a')])))
  const card = blocks.find(({ type }) => type === 'steps') as Block
  expect(quoteOfBlock(card, BOT)).toEqual({
    ...{ chatId: BOT, seq: 2, who: 'vecdo', at: 2_000, text: 'Left out: cp a.ttf ~/Library/Fonts/' },
  })
  expect(placeOf({ chatId: BOT, seq: 2 }, blocks, BOT)).toBe('2')
  expect(placeOf({ chatId: BOT, seq: 1 }, blocks, BOT)).toBe('1')
})

test('under a message of Vecdo Bot stand the own words of the user that it passed on, and a click shows where', async () => {
  const passes = [{ chatId: BOT, seq: 7, at: 1_000, text: 'Merge #12 of Shop and put it live' }]
  const shown: unknown[] = []
  const start = { type: 'turn.started' as const, accountId: 'a', model: 'sonnet', text: 'Go on with the merge.' }
  const blocks = transcript(events({ ...start, byBot: true, passes }))
  const { holder, text, pressNow } = drawn(blocks, { onPassed: (one) => void shown.push(one) })
  expect(text()).toContain('What you wrote to Vecdo Bot counts here as if you had written it here.')
  const quote = [...holder.querySelectorAll('button')].find(({ textContent }) => textContent?.includes('Merge #12'))
  expect(quote?.textContent).toMatch(/^You · .*Merge #12 of Shop and put it live$/)
  await pressNow(quote?.textContent ?? '')
  expect(shown).toEqual(passes)
  // A message without them says nothing of it.
  expect(drawn(transcript(events({ ...start, byBot: true }))).text()).not.toContain('as if you had written')
})
