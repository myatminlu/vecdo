// @vitest-environment jsdom
import type { Aside, BotAside, Decision } from '@vecdo/protocol'
import { PERMISSION } from '@vecdo/protocol'
import { act, createElement, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { afterAll, beforeAll, expect, test, vi } from 'vitest'
import { AsideList, InsteadLine } from '../src/renderer/bot/AsideList.tsx'
import {
  asideFacts,
  asideItems,
  decidedWords,
  FIRST_ASIDE,
  firstAside,
  insteadWords,
  SetAside,
} from '../src/renderer/bot/aside.ts'
import { asideWords } from '../src/renderer/decisions/plan.ts'
import { MEANT_MS } from '../src/renderer/voice/presses.ts'

// What was set aside for the user while they handed over everything and are not asked, as the owner chose on 2026-12-24:
// the list at the end of the chat of Vecdo Bot and the same in the chat of its task. What they press lets a step happen
// that nobody can take back, so it is only ever the one that they read.

const DEPLOY = 'vercel deploy --prod'

/** So much later it is than the clock says, so that the tests need not wait for the user to read. */
let later = 0
beforeAll(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  const now = performance.now.bind(performance)
  vi.spyOn(performance, 'now').mockImplementation(() => now() + later)
  // jsdom draws nothing, so nothing stands anywhere.
  document.elementFromPoint = () => null
})
afterAll(() => void vi.restoreAllMocks())

const row = (n: number, more: Partial<BotAside> = {}): BotAside => ({
  ...{ decisionId: `d${n}`, workspaceId: `w${n}`, chatId: `c${n}`, name: `Task ${n}`, project: 'Shop' },
  ...{ category: 'deploy', title: `Deploy ${n}?`, detail: `${DEPLOY} ${n}`, why: 'It goes live.', times: 1 },
  ...{ at: 1_000 - n },
  ...more,
})
const decision = (aside: BotAside, state: Aside['state'] = 'open', more: Partial<Decision> = {}): Decision =>
  ({
    ...{ id: aside.decisionId, chatId: aside.chatId, category: aside.category, title: aside.title },
    ...{ detail: aside.detail, about: null, also: [], consequence: null, status: 'answered', answer: PERMISSION.no },
    ...{ byBot: true, bot: { did: 'answered', why: null, left: aside.why } },
    aside: { state, at: aside.at, times: aside.times },
    ...more,
  }) as unknown as Decision

/** The list over what the engine says, which changes as the engine says it, with what the window asks of it. */
async function show(
  rows: BotAside[],
  {
    known = rows.map((each) => decision(each)),
    fails = () => false,
    part = (moves: number): ReactNode => createElement(AsideList, { moves }),
  }: { known?: Decision[]; fails?: (id: string) => boolean; part?: (moves: number) => ReactNode } = {},
) {
  const holder = document.createElement('div')
  document.body.append(holder)
  const root = createRoot(holder)
  const engine = { list: rows, known }
  const asked: string[][] = []
  const opened: string[] = []
  let moves = 0
  const does = (did: string, state: Aside['state']) => async (id: string) => {
    asked.push([did, id])
    if (fails(id)) throw new Error('Its task is paused. Let it go on first, in its chat.')
    // As the engine: the decision says it at once, and the board is made anew.
    engine.known = engine.known.map((each) =>
      each.id === id && each.aside ? { ...each, aside: { ...each.aside, state } } : each,
    )
    engine.list = engine.list.filter(({ decisionId }) => decisionId !== id)
    draw()
  }
  const draw = () =>
    root.render(
      createElement(
        SetAside,
        {
          value: {
            list: engine.list,
            decisionOf: (id) => engine.known.find((each) => each.id === id) ?? null,
            folderOf: () => '/work/shop',
            letDo: does('letDo', 'allowed'),
            drop: does('drop', 'dropped'),
            openTask: (id) => void opened.push(id),
          },
        },
        part(moves),
      ),
    )
  await act(async () => draw())
  const buttons = (name: string) => [...holder.querySelectorAll('button')].filter((one) => one.textContent === name)
  const settle = () => {
    later += MEANT_MS + 1
  }
  return {
    ...{ holder, asked, opened, engine, buttons, settle },
    said: () => holder.textContent ?? '',
    rows: () => [...holder.querySelectorAll('b')].map((one) => one.textContent),
    /** What the user presses after they had the time to read it. */
    press: async (name: string, at = 0) => {
      settle()
      await act(async () => buttons(name)[at]?.click())
    },
    /** At once, like the second half of a double click. */
    pressNow: (name: string, at = 0) => act(async () => buttons(name)[at]?.click()),
    change: (to: Partial<typeof engine>, moved = 0) =>
      act(async () => {
        Object.assign(engine, to)
        moves += moved
        draw()
      }),
  }
}

test('each one says whose it is, why nobody did it, and its whole command, and its task does it after one press', async () => {
  const [first, second] = [
    row(1, { times: 3, folder: 'web', also: [{ category: 'push', title: 'Push to a server?' }] }),
    row(2, { detail: 'cd /work/shop/api && vercel deploy' }),
  ]
  const { said, press, asked, opened, holder } = await show([first, second])
  expect(said()).toContain('Set aside for you · 2')
  expect(said()).toContain('Deploy 1Shop · Task 1 · wanted 3 times · It goes live.')
  expect(said()).toContain(`${DEPLOY} 1`)
  expect(said()).toContain('It runs in web.')
  expect(said()).toContain('Also in this command: Push to a server?')
  expect(said()).toContain('It changes what runs somewhere else, which Vecdo cannot undo.')
  // Without the folder of its task, as in every command of it.
  expect(said()).toContain('cd api && vercel deploy')

  await press('Shop · Task 1')
  expect(opened).toEqual(['w1'])
  await press('Do it')
  expect(asked).toEqual([['letDo', 'd1']])
  // It stays where it was, and says what became of it. The other one still waits.
  expect(said()).toContain('Set aside for you · 1')
  expect(said()).toContain('Deploy 1 · You let its task do it next.')
  expect([...holder.querySelectorAll('b')].map((one) => one.textContent)).toEqual(['Deploy 1', 'Deploy 2'])
  await press('Drop')
  expect(asked.slice(1)).toEqual([['drop', 'd2']])
  expect(said()).toContain('Set aside for you · nothing waits any more')
  expect(said()).toContain('Deploy 2 · Dropped. Its task does not do it.')
})

test('a second press at once, or one while the list changes, never lets another step happen', async () => {
  const { press, pressNow, asked, buttons, change, settle, engine } = await show([row(1), row(2), row(3)])
  // In the first moment nobody has read it.
  await pressNow('Do it')
  expect(asked).toEqual([])
  await press('Do it')
  expect(asked).toEqual([['letDo', 'd1']])
  // The next one came under the pointer.
  await pressNow('Do it')
  await pressNow('Drop')
  expect(asked).toEqual([['letDo', 'd1']])

  // Another one came in over the one that they were about to press.
  settle()
  await change({ list: [row(0), ...engine.list], known: [decision(row(0)), ...engine.known] })
  await pressNow('Do it')
  // What comes into the chat over it moves it as well.
  settle()
  await change({}, 1)
  await pressNow('Do it')
  expect(asked).toHaveLength(1)

  // Pressed down in that moment and let go after it: of the same press.
  await change({}, 1)
  const [button] = buttons('Do it')
  const mouse = (type: string) => new MouseEvent(type, { bubbles: true, cancelable: true, detail: 1 })
  await act(async () => void button?.dispatchEvent(mouse('pointerdown')))
  settle()
  await act(async () => void button?.dispatchEvent(mouse('click')))
  expect(asked).toHaveLength(1)
  await act(async () => void button?.dispatchEvent(mouse('pointerdown')))
  await act(async () => void button?.dispatchEvent(mouse('click')))
  expect(asked.slice(1)).toEqual([['letDo', 'd0']])
})

/** The pointer as Chrome tells of it, in a window of which `stand` says what stands where, by how far down it is. */
function pointer() {
  const stand = new Map<number, Element>()
  document.elementFromPoint = (_, y) => stand.get(Math.round(y / 10) * 10) ?? document.body
  const tell = (name: string, on: Element, y: number, bubbles = true) =>
    void on.dispatchEvent(new MouseEvent(name, { bubbles, clientX: 700, clientY: y, detail: 1 }))
  return {
    stand,
    /** First that it comes into the list, and then where. */
    move: (on: Element, y: number) => {
      const list = on.closest('section')
      if (list) tell('pointerenter', list, y, false)
      tell('pointermove', on, y)
    },
    press: async (on: Element, y: number) => {
      tell('pointerdown', on, y)
      await act(async () => tell('click', on, y))
    },
    frames: () => new Promise((resolve) => setTimeout(resolve, 60)),
    away: (list: Element) => {
      tell('pointerleave', list, 0, false)
      document.elementFromPoint = () => null
    },
  }
}

test('what moves the list never brings another step under a pointer that stands still', async () => {
  const { buttons, asked, settle, holder } = await show([row(1), row(2)])
  const [first, second] = buttons('Do it')
  const list = holder.querySelector('section')
  if (!first || !second || !list) throw new Error('Two of them wait')
  const { stand, move, press, frames, away } = pointer()
  /** The button that closes a card over the list. */
  const over = document.body.appendChild(document.createElement('button'))

  // They close the card over it, and the list comes up under the second half of a double click.
  settle()
  stand.set(300, over)
  move(over, 300)
  await press(over, 300)
  stand.set(300, first)
  await press(first, 300)
  expect(asked).toEqual([])

  // They point at the second one and read it, and an answer over the list grows by a few lines. The window drew no
  // frame since.
  settle()
  const reads = async () => {
    stand.set(400, second)
    move(second, 400)
    await frames()
    settle()
    stand.set(400, first)
  }
  await reads()
  await press(first, 400)
  // It drew some, and the hand that presses moves the pointer a little.
  await reads()
  await frames()
  move(first, 401)
  await press(first, 401)
  // It moves before the next frame.
  await reads()
  move(first, 402)
  await press(first, 402)
  expect(asked).toEqual([])
  // After the time to see it, they mean it.
  settle()
  await press(first, 402)
  expect(asked).toEqual([['letDo', 'd1']])

  // Whoever goes to a button by hand need not wait.
  settle()
  stand.set(400, list)
  stand.set(300, second)
  move(second, 300)
  await press(second, 300)
  expect(asked.slice(1)).toEqual([['letDo', 'd2']])
  over.remove()
  away(list)
})

test('a pointer that rested before the list came is known, wherever it stands', async () => {
  const one = row(1)
  const inTask = () => inChat(decision(one), { instead: 'aside', answer: PERMISSION.no })
  // The list of the bot, and the card in the chat of a task, which moves with every line that its agent writes.
  for (const part of [undefined, inTask]) {
    // With the button under a pointer that did not move at all, and that the pressing hand moved a little.
    for (const y of [500, 501]) {
      const { stand, move, press, away } = pointer()
      const words = document.body.appendChild(document.createElement('p'))
      stand.set(500, words)
      move(words, 500)
      const { buttons, asked, settle, holder } = await show([one], part ? { part } : {})
      const [button] = buttons('Do it')
      const list = holder.querySelector('section')
      if (!button || !list) throw new Error('One of them waits')
      // Long after it came, more words bring it under the pointer.
      settle()
      stand.set(500, button)
      if (y !== 500) move(button, y)
      await press(button, y)
      expect(asked).toEqual([])
      settle()
      await press(button, y)
      expect(asked).toEqual([['letDo', 'd1']])
      words.remove()
      away(list)
    }
  }
})

const Part = ({
  useMeant,
  onPress,
}: {
  useMeant: typeof import('../src/renderer/parts/useMeant.ts').useMeant
  onPress: () => void
}) => createElement('section', { ref: useMeant('') }, createElement('button', { type: 'button', onClick: onPress }))

test('a press of a pointer that nobody knew yet waits like one that something came under', async () => {
  // A window of its own, in which the pointer did nothing yet.
  vi.resetModules()
  const { useMeant } = await import('../src/renderer/parts/useMeant.ts')
  const pressed: string[] = []
  const holder = document.body.appendChild(document.createElement('div'))
  const root = createRoot(holder)
  await act(async () => root.render(createElement(Part, { useMeant, onPress: () => pressed.push('it') })))
  const button = holder.querySelector('button')
  if (!button) throw new Error('No button')
  const { stand, press, away } = pointer()
  stand.set(600, button)
  later += MEANT_MS + 1
  await press(button, 600)
  expect(pressed).toEqual([])
  later += MEANT_MS + 1
  await press(button, 600)
  expect(pressed).toEqual(['it'])
  // With the keys nothing has to come under anything.
  await act(async () => button.click())
  expect(pressed).toHaveLength(2)
  away(button)
  await act(async () => root.unmount())
})

test('what its task could not be told stays open, with why, and what was not done stands there again', async () => {
  const one = row(1)
  const { press, said, asked, change, engine } = await show([one], { fails: () => asked.length === 1 })
  await press('Do it')
  expect(said()).toContain('Its task is paused. Let it go on first, in its chat.')
  expect(said()).toContain('Set aside for you · 1')
  await press('Do it')
  expect(asked).toHaveLength(2)
  expect(said()).toContain('You let its task do it next.')
  const why = 'Its task ended its answer without doing this, although you let it. Its chat may say why.'
  await change({ list: [{ ...one, why }], known: [decision(one)] })
  expect(said()).toContain(`Set aside for you · 1`)
  expect(said()).toContain(why)
  expect(said()).not.toContain('You let its task do it next.')
  await press('Do it')
  expect(asked).toHaveLength(3)
  await change({ known: engine.known.map((each) => ({ ...each, aside: { state: 'used', at: 1, times: 1 } })) })
  expect(said()).toContain('Deploy 1 · Done, as you let it.')
})

test('nobody lets a task do a command that they could not read to its end', async () => {
  const lines = Array.from({ length: 9 }, (_, n) => `echo step ${n + 1}`).join('\n')
  const cut = row(1, { detail: 'echo step 1', cut: true })
  const { said, buttons, change, press, asked, opened } = await show([cut], { known: [] })
  expect(said()).toContain('Only its beginning is here. Open its task to read all of it and to let it.')
  expect([buttons('Do it').length, buttons('Drop').length]).toEqual([0, 1])
  await press('Shop · Task 1')
  expect(opened).toEqual(['w1'])
  // Once the window has all of it, all of it can be read.
  await change({ known: [decision(cut, 'open', { detail: lines })] })
  expect(said()).not.toContain('Only its beginning is here.')
  expect(said()).not.toContain('step 9')
  await press('Show all 9 lines')
  expect(said()).toContain('step 9')
  await press('Do it')
  expect(asked).toEqual([['letDo', 'd1']])
})

test('a long list shows a few at first, the newest first, and what was decided keeps its place among them', async () => {
  const rows = Array.from({ length: 8 }, (_, n) => row(n + 1))
  const { said, rows: titles, press, holder, change, engine } = await show(rows)
  expect(titles()).toEqual([1, 2, 3, 4, 5].map((n) => `Deploy ${n}`))
  expect(said()).toContain('Show all 8')
  await press('Drop', 1)
  // One more came in at the end, and nothing over it moved.
  expect(titles()).toEqual([1, 2, 3, 4, 5, 6].map((n) => `Deploy ${n}`))
  await press('Show all 7')
  expect(titles()).toEqual([1, 2, 3, 4, 5, 6, 7, 8].map((n) => `Deploy ${n}`))
  // Decided in another window, one is gone.
  await change({ list: engine.list.filter(({ decisionId }) => decisionId !== 'd3') })
  expect(titles()).toEqual([1, 2, 4, 5, 6, 7, 8].map((n) => `Deploy ${n}`))
  // An engine that says nothing of it, and one where nothing is: no card at all.
  const empty = await show([])
  expect(empty.holder.innerHTML).toBe('')
  expect(holder.querySelectorAll('section')).toHaveLength(1)
})

test('those that show at first are five that wait, and all that were decided here', () => {
  const rows = Array.from({ length: 9 }, (_, n) => row(n + 1))
  const known = new Map(rows.map((each) => [each.decisionId, decision(each)]))
  const [, second] = rows
  if (!second) throw new Error('No second row')
  known.set(second.decisionId, decision(second, 'dropped'))
  const listed = rows.filter((each) => each !== second)
  const items = asideItems(listed, new Map([[second.decisionId, second]]), (id) => known.get(id) ?? null)
  expect(items.map(({ aside, state }) => [aside.decisionId, state]).slice(0, 3)).toEqual([
    ['d1', 'open'],
    ['d2', 'dropped'],
    ['d3', 'open'],
  ])
  expect(firstAside(items).filter(({ state }) => state === 'open')).toHaveLength(FIRST_ASIDE)
  expect(firstAside(items)).toHaveLength(FIRST_ASIDE + 1)
  // The engine said that it was decided before it made the list anew: nobody presses it once more.
  expect(asideItems([second], new Map(), (id) => known.get(id) ?? null)).toMatchObject([{ state: 'dropped' }])
})

test('money, a sign-in and a password say that nothing is done by this alone', async () => {
  const spend = row(1, { category: 'spend', title: 'Spend more?', detail: 'It has used $2 of its $2.', asks: true })
  const { said, press, holder } = await show([spend])
  // No command: only words.
  expect(holder.querySelector('pre')).toBeNull()
  expect(said()).toContain('It has used $2 of its $2.')
  expect(said()).toContain('Nothing is done by this alone: you are asked when its task comes to it.')
  await press('Do it')
  expect(said()).toContain('Spend more · You are asked when its task comes to it.')
  expect(decidedWords('used', true)).toBe('Its task came to it.')
})

test('the user reads what goes before they press, and whether Vecdo keeps it', () => {
  const deletes = row(1, { category: 'data', title: 'Delete files?', about: 'Old builds.' })
  expect(asideFacts({ ...deletes, backup: { kept: true, text: 'dist, 3 files.' } })).toEqual([
    'Vecdo keeps it first. dist, 3 files.',
    'Its agent says: Old builds.',
  ])
  expect(asideFacts({ ...deletes, backup: { kept: false, text: 'It is too big.' } })).toEqual([
    'Vecdo cannot undo this: what it changes or deletes may be gone.',
    'No backup. It is too big.',
    'Its agent says: Old builds.',
  ])
  // Why it is theirs says it already, and nothing is said twice.
  const why = 'No backup of Vecdo undoes it.'
  expect(asideFacts({ ...deletes, why }, { class: 'C', why })).toEqual(['Its agent says: Old builds.'])
  // Another reason says nothing of it.
  expect(asideFacts({ ...deletes, why: 'Nobody could look at it.' }, { class: 'C', why })).toHaveLength(2)
  const secret = row(2, { category: 'secret', why: 'Passwords are never the bot’s.' })
  expect(asideFacts(secret, { class: 'N', why: secret.why ?? '' })).toEqual([
    'The command gets a password or key from the keychain.',
  ])
})

/** The line in the chat of a task where nobody answered, over a decision that may stand on the list. */
const inChat = (known: Decision | null, answered: { instead?: string; answer: string }, question = 'Deploy 1?') =>
  createElement(InsteadLine, { question, answered, at: 0, decision: known, folder: '/work/shop' })

test('in the chat of its task the user decides it too, and else a quiet line says what became of it', async () => {
  const one = row(1)
  const aside = { instead: 'aside', answer: PERMISSION.no }
  let now: Decision | null = decision(one)
  const { said, press, asked, change, buttons, holder } = await show([one], { part: () => inChat(now, aside) })
  expect(said()).toContain('Set aside for you')
  expect(said()).toContain(`${DEPLOY} 1`)
  // It is this task: its name leads nowhere.
  expect(said()).not.toContain('Task 1')
  await press('Do it')
  expect(asked).toEqual([['letDo', 'd1']])
  now = decision(one, 'allowed')
  await change({})
  expect(said()).toContain('Deploy 1 · It was set aside for you, and you let the task do it once.')
  expect(buttons('Do it')).toEqual([])
  // Its command is a press away.
  expect(holder.querySelector('pre')).toBeNull()
  await act(async () => holder.querySelector('button')?.click())
  expect(holder.querySelector('pre')?.textContent).toBe(`${DEPLOY} 1`)
  // A window that does not know it yet, and one without the list, only tell of it.
  now = null
  await change({})
  expect(said()).toContain('Set aside for you to decide. The task goes on with the rest.')
  expect(buttons('Do it')).toEqual([])
})

test('a line says who answered in the place of the user, and never the bot where it was Vecdo or nobody', () => {
  const one = decision(row(1))
  const at = (state: Aside['state'], more: Partial<Aside> = {}) => ({
    ...one,
    aside: { state, at: 0, times: 1, ...more },
  })
  const aside = { instead: 'aside', answer: PERMISSION.no }
  expect(insteadWords(aside, at('open'))).toBe('Set aside for you to decide. The task goes on with the rest.')
  expect(insteadWords(aside, at('used'))).toBe('It was set aside for you, and is done since.')
  expect(insteadWords(aside, { ...at('used'), category: 'signIn' })).toContain('you were asked about it since')
  expect(insteadWords(aside, { ...at('allowed'), category: 'spend' })).toContain('you are asked when the task comes')
  // Also when only a part of its line is one of these, and for files that go to the Trash, as the engine has it.
  const withKey = { ...at('allowed'), also: [{ category: 'secret' as const, title: 'Read a password?' }] }
  expect(insteadWords(aside, withKey)).toContain('you are asked when the task comes')
  const trash = { items: [], size: 0 } as unknown as Decision['trash']
  expect(asideWords({ ...at('allowed'), trash })).toBe('you are asked when its task comes to it')
  const again = at('same', { of: 'd0' })
  expect(insteadWords(aside, again, at('open'))).toContain('It is on your list already.')
  expect(insteadWords(aside, again, at('dropped'))).toBe('You dropped this before. The task goes on without it.')
  expect(insteadWords({ instead: 'chose', answer: 'Vitest' }, null)).toBe('Vecdo answered for you: Vitest')
  expect(insteadWords({ instead: 'let', answer: PERMISSION.once }, null)).toContain('as you let it do this')
  // An answer of the user, or of the bot itself, is none of these.
  expect(insteadWords({ answer: 'Vitest' }, null)).toBeNull()

  expect(asideWords(at('open'))).toBe('waits on your list')
  expect(asideWords(at('used'))).toBe('done, as you let it')
  // The question that came when its task was let to ask: they answer it like every other.
  expect(asideWords(at('allowed', { of: 'd0' }))).toBe('')
  expect(asideWords({ category: 'push' })).toBe('')
})
