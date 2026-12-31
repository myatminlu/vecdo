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
  ...{ id, chatId: 'font', workspaceId: 'w-font', task: 'Font 0.4', project: 'Moon Font', by: 'words' },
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
    /** What the icons say to the pointer and to a screen reader, which hear the same. */
    marks: () =>
      [...holder.querySelectorAll('[role="img"]')].map((mark) => {
        expect(mark.getAttribute('title')).toBe(mark.getAttribute('aria-label'))
        expect(mark.textContent).toBe('')
        return mark.getAttribute('title')
      }),
    /** What a screen reader hears when it comes. */
    heard: () => holder.querySelector('[role="status"]')?.textContent,
    /** What a button does, for the pointer that rests on it. */
    does: (name: string) => buttons().find(({ textContent }) => textContent === name)?.title,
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
  const { text, names, marks, heard, does, press, pressNow, opened } = drawn(blocks, { onYes })
  expect(text()).toContain(long)
  expect(text()).toContain('Run outside the data guard')
  expect(text()).toContain('Why: Its agent read a page.')
  // What they allow stands there in words, and how it stands an icon says.
  expect(text()).toContain('Exactly this, once.')
  expect(text()).not.toContain('Not done')
  expect([marks(), heard()]).toEqual([['Not done'], ''])
  expect(names()).toContain('Yes, do it')
  expect(does('Yes, do it')).toBe(
    'Writes “yes to this step” here for you, as a reply to this. Or write “yes to this step” yourself.',
  )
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
  expect([marks(), heard()]).toEqual([['You said yes. Its task hears it now.'], 'You said yes. Its task hears it now.'])
  expect(names()).not.toContain('Yes, do it')
  await press('Moon Font · Font 0.4')
  expect(opened).toEqual(['w-font'])
})

test('of several each has its own yes, and one that no yes gets done has none', async () => {
  const sent: unknown[] = []
  const secret = step('c', { by: 'secret', title: 'Show a password?', detail: 'gh auth token', why: 'It shows a key.' })
  const other = step('b', { folder: 'app', chatId: 'site', task: 'Site' })
  const blocks = transcript(events(left([step('a'), other, secret])))
  const { holder, text, names, marks, press } = drawn(blocks, { onYes: async (yes) => void sent.push(yes) })
  expect(text()).toContain('3 steps are not done')
  expect(text()).toContain('It runs in the folder app.')
  expect(text()).toContain('No agent gets to see a password')
  expect(text()).toContain('Exactly these, each once.')
  // Two buttons say the same, so a screen reader hears of each which step it is for.
  const about = [...holder.querySelectorAll('button[aria-describedby]')].map(
    (button) => holder.querySelector(`[id="${button.getAttribute('aria-describedby')}"]`)?.textContent,
  )
  expect(about).toEqual(['1. Run outside the data guard', '2. Run outside the data guard'])
  expect(names().filter((name) => name?.startsWith('Yes'))).toEqual([
    'Yes to this one',
    'Yes to this one',
    'Yes to steps 1 and 2',
  ])
  await press('Yes to this one')
  expect(sent).toEqual([{ words: 'yes to this step', to: { seq: 1, words: 'cp a.ttf ~/Library/Fonts/' } }])
  expect(marks()).toEqual(['Not done', 'You said yes. Its task hears it now.'])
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
  const writes = (yes: string) => `Writes “${yes}” here for you, as a reply to this.`
  const beside = (block?: Block) => {
    const { names, does } = drawn(block ? [block] : [], { onYes: async () => {} })
    return names().flatMap((name) => (name && does(name)?.startsWith('Writes') ? [[name, does(name)]] : []))
  }
  // The button of an older one says itself which steps it is for, so it stays.
  expect(beside(first)).toEqual([['Yes, do it', writes('yes to this step')]])
  expect(beside(second)).toEqual([
    ['Yes to all 2', `${writes('yes to these steps')} Or write “yes to these steps” yourself.`],
  ])
  expect(beside(third)).toEqual([])
  // Of two, one was done since: these words are to both, and nothing is done twice.
  const [one] = transcript(events(left([step('a'), step('b')]), { type: 'notice', text: 'Done', did: [did('b')] }))
  expect(beside(one)).toEqual([
    ['Yes to step 1', `${writes('yes to this step')} Or write “yes to these steps” yourself.`],
  ])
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
  const { names, marks } = drawn(blocks, { onYes: async () => {} })
  expect(names().filter((name) => name?.startsWith('Yes'))).toEqual([])
  const asked = 'Done, because you asked for it'
  expect(marks()).toEqual(['Shown again below', 'Done', 'Done', asked, asked])
})

test('what was done names the words of the user that it was done by, and of an agent only as what they answered', () => {
  const line = (more: Partial<DidStep>) => {
    const { holder, text, marks } = drawn(transcript(events({ type: 'notice', text: 'Done', did: [did('a', more)] })))
    const ran = holder.querySelector('span[title^="cp"]')
    return { said: /You: .*$/.exec(text())?.[0], marks: marks(), ran: [ran?.textContent, ran?.getAttribute('title')] }
  }
  const words = 'ဖောင့်ကို တင်လိုက်ပါ'
  expect(line({ words }).said).toBe(`You: “${words}”`)
  // An agent asked it, and the user only answered: what the agent wrote never stands in the quote of the user.
  expect(line({ words: 'yes', wordsTo: 'Copy it?' }).said).toBe('You: “yes”, to “Copy it?”')
  // The yes to what Vecdo had shown them stands there already.
  expect(line({ words: 'yes to this step' }).said).toBeUndefined()
  // What went on by something else than their words claims none of them.
  expect(line({ byWords: false, words })).toMatchObject({ said: undefined, marks: ['Done'] })
  // How it ended the mark says, with what that means.
  expect(line({ ended: 'failed' }).marks).toEqual([
    'Tried, because you asked for it. It failed, so maybe it was not done, or only in part. Its task says more.',
  ])
  expect(line({ ended: null }).marks).toEqual([
    'It ran, because you asked for it. Vecdo cannot tell from its line how it ended. Its task says more.',
  ])
  // Of more lines the first stands there, says that there are more, and has all of them under the pointer.
  const two = 'cp a.ttf one/\ncp a.ttf two/'
  expect(line({ detail: two }).ran).toEqual(['cp a.ttf one/ …', two])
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
  const closed = drawn(blocks)
  expect(closed.names()).not.toContain('Yes, do it')
  // What stands beside the button says what a press allows, so without one it says nothing.
  expect(closed.text()).not.toContain('Exactly')
  const { names, marks } = drawn(blocks, {
    onYes: async () => {},
    asides: { a: { state: 'used', at: 2, times: 1, ended: 'well' } },
  })
  expect(names()).not.toContain('Yes, do it')
  expect(marks()).toEqual(['Done'])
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
  const { holder, marks, pressNow } = drawn(blocks, { onPassed: (one) => void shown.push(one) })
  const quote = [...holder.querySelectorAll('button')].find(({ textContent }) => textContent?.includes('Merge #12'))
  expect(quote?.textContent).toMatch(/^You, to Vecdo Bot · .*Merge #12 of Shop and put it live$/)
  const counts =
    'Vecdo Bot passed this on. For seven days it counts here as if you had written it here, unless you say no or press Stop.'
  expect(marks()).toEqual([counts])
  await pressNow(quote?.textContent ?? '')
  expect(shown).toEqual(passes)
  // Of an answer in a card only the answer is theirs, and the question stands there as what it answers.
  const answer = [{ chatId: BOT, seq: 9, at: 1_000, text: 'yes', to: 'Merge #12 and put it live?' }]
  const answered = drawn(transcript(events({ ...start, byBot: true, passes: answer })))
  expect(answered.text()).toContain('“yes”, to “Merge #12 and put it live?”')
  // A message without them says nothing of it.
  const none = drawn(transcript(events({ ...start, byBot: true })))
  expect([none.marks(), none.text().includes('to Vecdo Bot')]).toEqual([[], false])
})
