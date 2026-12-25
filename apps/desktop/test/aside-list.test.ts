// @vitest-environment jsdom
import type { Aside, BotAside, Decision } from '@vecdo/protocol'
import { PERMISSION } from '@vecdo/protocol'
import { act, createElement, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { afterAll, afterEach, beforeAll, expect, test, vi } from 'vitest'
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
import type { useMeant } from '../src/renderer/parts/useMeant.ts'
import { MEANT_MS } from '../src/renderer/voice/presses.ts'

// What was set aside for the user while they handed over everything and are not asked, as the owner chose on 2026-12-24:
// the list at the end of the chat of Vecdo Bot and the same in the chat of its task. What they press lets a step happen
// that nobody can take back, so it is only ever the one that they read.

const DEPLOY = 'vercel deploy --prod'

/** The clock of the window. Only the tests move it, so that no slow computer lets the time of a guard pass. */
let clock = 10_000
/** What ends the windows of a test: what is not there any more needs no pointer. */
const closes: (() => Promise<void>)[] = []
beforeAll(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  vi.spyOn(performance, 'now').mockImplementation(() => clock)
  // jsdom draws nothing, so nothing stands anywhere.
  document.elementFromPoint = () => null
})
afterEach(async () => {
  for (const close of closes.splice(0)) await close()
  vi.unstubAllGlobals()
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
  const close = async () => {
    await act(async () => root.unmount())
    holder.remove()
  }
  closes.push(close)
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
    clock += MEANT_MS + 1
  }
  return {
    ...{ holder, asked, opened, engine, buttons, settle, close },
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
  if (!button) throw new Error('Three of them wait')
  const { stand, move, tell, press: presses } = pointer()
  stand.set(400, button)
  move(button, 400)
  await act(async () => tell('pointerdown', button, 400))
  settle()
  await act(async () => tell('click', button, 400))
  expect(asked).toHaveLength(1)
  await presses(button, 400)
  expect(asked.slice(1)).toEqual([['letDo', 'd0']])
})

/** The pointer as Chrome tells of it, in a window of which `stand` says what stands where, by how far down it is. */
function pointer() {
  const stand = new Map<number, Element>()
  document.elementFromPoint = (_, y) => stand.get(Math.round(y / 10) * 10) ?? document.body
  const tell = (name: string, on: Element, y: number, more: object = {}) => {
    const event = new MouseEvent(name, { bubbles: true, cancelable: true, clientX: 700, clientY: y, detail: 1 })
    // Chrome counts the time of an event like the clock of the window, which jsdom does not.
    for (const [key, value] of Object.entries({ pointerType: 'mouse', timeStamp: clock, ...more }))
      Object.defineProperty(event, key, { value })
    on.dispatchEvent(event)
  }
  const list = (on: Element) => on.closest('section')
  return {
    ...{ stand, tell },
    /** The user moves it there from further up. */
    move: (on: Element, y: number) => {
      for (const up of [60, 40, 20]) {
        clock += 16
        tell('pointermove', document.body, y - up)
      }
      clock += 16
      // First that it comes into the list, and then where.
      const into = list(on)
      if (into) tell('pointerenter', into, y, { bubbles: false })
      tell('pointermove', on, y)
    },
    /** The hand that presses moves it a little. */
    shake: (on: Element, y: number) => {
      clock += 16
      tell('pointermove', on, y)
    },
    press: async (on: Element, y: number, more: object = {}) => {
      tell('pointerdown', on, y, more)
      await act(async () => tell('click', on, y, more))
    },
    frames: () => new Promise((resolve) => setTimeout(resolve, 60)),
    /** Out of the list, also when only something else came over it. */
    leaves: (on: Element, y: number) => {
      const from = list(on)
      if (from) tell('pointerleave', from, y, { bubbles: false })
    },
  }
}

/** Two of them wait since long ago, with the pointer of that window. */
async function two() {
  const here = await show([row(1), row(2)])
  const [first, second] = here.buttons('Do it')
  const card = here.holder.querySelector('section')
  if (!first || !second || !card) throw new Error('Two of them wait')
  here.settle()
  return { ...here, ...pointer(), first, second, card }
}
const LET_1 = ['letDo', 'd1']
const LET_2 = ['letDo', 'd2']

test('what moves the list never brings another step under a pointer that stands still', async () => {
  const { first, second, asked, settle, stand, move, shake, press, frames } = await two()
  /** The button that closes a card over the list. */
  const over = document.body.appendChild(document.createElement('button'))

  // They close the card over it, and the list comes up under the second half of a double click.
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
  shake(first, 401)
  await press(first, 401)
  // It moves before the next frame.
  await reads()
  shake(first, 402)
  await press(first, 402)
  expect(asked).toEqual([])
  // After the time to see it, they mean it.
  settle()
  await press(first, 402)
  expect(asked).toEqual([LET_1])

  // Whoever goes to a button by hand need not wait.
  settle()
  stand.clear()
  stand.set(300, second)
  move(second, 300)
  await press(second, 300)
  expect(asked.slice(1)).toEqual([LET_2])
  over.remove()
})

test('the hand that presses shakes the pointer onto a button beside it, and nothing happens', async () => {
  const { first, asked, settle, stand, move, tell, shake, press, frames } = await two()
  // It rests on words, and the list moves until the button begins 1 px under it.
  move(document.body, 394)
  settle()
  stand.set(400, first)
  await frames()
  shake(first, 396)
  await press(first, 396)
  expect(asked).toEqual([])

  // The button came right under it, and the hand goes off it and on it again.
  stand.clear()
  move(document.body, 396)
  settle()
  stand.set(400, first)
  shake(document.body, 394)
  shake(first, 396)
  await press(first, 396)
  expect(asked).toEqual([])
  // One that came under it is not reached by a movement on it.
  stand.clear()
  settle()
  move(document.body, 396)
  settle()
  stand.set(400, first)
  shake(first, 397)
  shake(first, 404)
  await press(first, 404)
  expect(asked).toEqual([])

  // Chrome tells of a pointer that stands still too, when the page moves, and that is no movement.
  stand.clear()
  settle()
  move(document.body, 394)
  for (let told = 0; told < 10; told++) {
    clock += 50
    tell('pointermove', document.body, 394)
  }
  stand.set(400, first)
  shake(first, 396)
  await press(first, 396)
  expect(asked).toEqual([])

  // Who stopped just beside it, and then goes well into it, goes there by hand.
  stand.clear()
  settle()
  move(document.body, 394)
  settle()
  stand.set(400, first)
  shake(first, 396)
  shake(first, 404)
  await press(first, 404)
  expect(asked).toEqual([LET_1])
})

test('a list that moves while the user is on the way brings no other step to where they press', async () => {
  const { first, second, card, asked, settle, stand, tell, shake, press } = await two()
  let top = 200
  card.getBoundingClientRect = () => new DOMRect(0, top, 600, 400)
  /** The user sets out for a button, and meanwhile the list goes so far down. */
  const setOut = (down: number) => {
    settle()
    for (const y of [100, 200, 350]) {
      clock += 16
      tell('pointermove', document.body, y)
    }
    top += down
    stand.clear()
  }
  // They want the second one at 400, and the first one comes there.
  stand.set(300, first)
  stand.set(400, second)
  setOut(100)
  stand.set(400, first)
  stand.set(500, second)
  shake(first, 400)
  await press(first, 400)
  expect(asked).toEqual([])

  // They follow the one that they want, where no other one stood.
  stand.clear()
  stand.set(420, first)
  setOut(-20)
  stand.set(400, first)
  shake(first, 400)
  await press(first, 400)
  expect(asked).toEqual([LET_1])
})

test('a press where nobody saw the pointer go waits, and one after a movement told late does not', async () => {
  const { first, second, asked, settle, stand, move, tell, press } = await two()
  move(document.body, 100)
  settle()
  // A menu of the system was over the list, and its last click closed it.
  stand.set(400, first)
  await press(first, 400)
  expect(asked).toEqual([])
  settle()
  await press(first, 400)
  expect(asked).toEqual([LET_1])

  // The window was busy while the user went to the button, and hears of all of it at once.
  settle()
  stand.set(600, second)
  const steps = [450, 500, 550, 600].map((clientY, n) => ({ clientX: 700, clientY, timeStamp: clock + n * 8 }))
  clock += 400
  tell('pointermove', second, 600, { getCoalescedEvents: () => steps })
  await press(second, 600)
  expect(asked.slice(1)).toEqual([LET_2])
})

test('a card that comes over the list and goes by itself gives the button under it back only after a moment', async () => {
  const { first, asked, settle, stand, move, leaves, press } = await two()
  stand.set(400, first)
  move(first, 400)
  // Before the next frame Chrome says that the pointer left the list, which nobody moved.
  const over = document.body.appendChild(document.createElement('button'))
  stand.set(400, over)
  leaves(first, 400)
  settle()
  stand.set(400, first)
  await press(first, 400)
  expect(asked).toEqual([])
  settle()
  await press(first, 400)
  expect(asked).toEqual([LET_1])
  over.remove()
})

test('who reads what came under the pointer, and then presses, means it the first time', async () => {
  const { first, second, asked, settle, stand, move, leaves, press, frames } = await two()
  stand.set(400, second)
  move(second, 400)
  await frames()
  // Out of the list and back into it.
  leaves(second, 400)
  move(document.body, 900)
  move(second, 400)
  stand.set(400, first)
  await frames()
  settle()
  await press(first, 400)
  expect(asked).toEqual([LET_1])
})

test('where the pointer rests stops no press with the keys and none with a finger', async () => {
  const { first, second, asked, settle, stand, move, tell, press, frames, change } = await two()
  move(document.body, 400)
  settle()
  // It came under the pointer this moment. With the keys they press that one, or another.
  stand.set(400, first)
  tell('pointerenter', first.closest('section') as Element, 400, { bubbles: false })
  await frames()
  await act(async () => first.click())
  expect(asked).toEqual([LET_1])

  settle()
  stand.set(400, second)
  await frames()
  await press(second, 402, { pointerType: 'touch' })
  expect(asked.slice(1)).toEqual([LET_2])

  // They let go beside the button that they pressed too early, and take the keys later.
  const more = row(3)
  await change({ list: [more], known: [decision(more)] })
  const third = [...document.querySelectorAll('button')].find((one) => one.textContent === 'Do it')
  if (!third) throw new Error('One of them waits')
  tell('pointerdown', third, 700)
  settle()
  await act(async () => third.click())
  expect(asked.slice(2)).toEqual([['letDo', 'd3']])
})

test('a finger that touches something says nothing of where the pointer rests', async () => {
  const { first, asked, stand, move, tell, press } = await two()
  stand.set(400, first)
  move(first, 400)
  clock += 1_000
  tell('pointerdown', document.body, 900, { pointerType: 'touch' })
  clock += 1_000
  await press(first, 400)
  expect(asked).toEqual([LET_1])
})

test('a press from before the list changed is late when the window was busy, and reaches nothing', async () => {
  const { first, asked, settle, stand, move, press, change } = await two()
  stand.set(400, first)
  move(first, 400)
  settle()
  await change({}, 1)
  const timeStamp = clock + 5
  clock += MEANT_MS + 200
  await press(first, 400, { timeStamp })
  expect(asked).toEqual([])
  await press(first, 400)
  expect(asked).toEqual([LET_1])
})

test('a list that grows by itself is another one for a moment', async () => {
  let grows = () => {}
  vi.stubGlobal(
    'ResizeObserver',
    class {
      change: () => void
      constructor(change: () => void) {
        this.change = change
      }
      observe() {
        grows = this.change
      }
      disconnect() {}
    },
  )
  const { asked, settle, pressNow, press } = await show([row(1)])
  settle()
  grows()
  await pressNow('Do it')
  expect(asked).toEqual([])
  await press('Do it')
  expect(asked).toEqual([LET_1])
})

test('a pointer that rested before the list came is known, wherever it stands', async () => {
  const one = row(1)
  const inTask = () => inChat(decision(one), { instead: 'aside', answer: PERMISSION.no })
  // The list of the bot, and the card in the chat of a task, which moves with every line that its agent writes.
  for (const part of [undefined, inTask]) {
    // With the button under a pointer that did not move at all, and that the pressing hand moved a little.
    for (const y of [500, 501]) {
      const { stand, tell, move, shake, press } = pointer()
      // A list was there, went, and nobody asked about the pointer when it moved.
      const before = await show([row(9)])
      move(document.body, 100)
      await before.close()
      move(document.body, 500)
      const { buttons, asked, settle, close } = await show([one], part ? { part } : {})
      const [button] = buttons('Do it')
      const card = button?.closest('section')
      if (!button || !card) throw new Error('One of them waits')
      // Long after it came, more words bring it under the pointer.
      settle()
      stand.set(500, button)
      if (y === 500) tell('pointerenter', card, y, { bubbles: false })
      else shake(button, y)
      await press(button, y)
      expect(asked).toEqual([])
      settle()
      await press(button, y)
      expect(asked).toEqual([LET_1])
      await close()
    }
  }
})

const Part = ({ meant, onPress }: { meant: typeof useMeant; onPress: () => void }) =>
  createElement('section', { ref: meant('') }, createElement('button', { type: 'button', onClick: onPress }))

/** A window of its own, in which the pointer did nothing yet. */
async function fresh() {
  vi.resetModules()
  const [{ useMeant: meant }, { followPointer }] = await Promise.all([
    import('../src/renderer/parts/useMeant.ts'),
    import('../src/renderer/parts/pointer.ts'),
  ])
  const pressed: string[] = []
  const draw = async () => {
    const holder = document.body.appendChild(document.createElement('div'))
    const root = createRoot(holder)
    closes.push(async () => {
      await act(async () => root.unmount())
      holder.remove()
    })
    await act(async () => root.render(createElement(Part, { meant, onPress: () => pressed.push('it') })))
    const button = holder.querySelector('button')
    if (!button) throw new Error('No button')
    return button
  }
  return { pressed, draw, followPointer }
}

test('a press of a pointer that nobody knew yet waits like one that something came under', async () => {
  const { pressed, draw } = await fresh()
  const button = await draw()
  const { stand, press } = pointer()
  stand.set(600, button)
  clock += MEANT_MS + 1
  // A finger is nowhere before it touches something.
  await press(button, 600, { pointerType: 'touch' })
  expect(pressed).toHaveLength(1)
  await press(button, 600)
  expect(pressed).toHaveLength(1)
  clock += MEANT_MS + 1
  await press(button, 600)
  expect(pressed).toHaveLength(2)
  // With the keys nothing has to come under anything.
  await act(async () => button.click())
  expect(pressed).toHaveLength(3)
})

test('a list that is gone asks no more what stands under the pointer', async () => {
  const { close, move } = await two()
  const asks = vi.fn(() => null)
  document.elementFromPoint = asks
  move(document.body, 300)
  expect(asks).toHaveBeenCalled()
  await close()
  asks.mockClear()
  move(document.body, 700)
  expect(asks).not.toHaveBeenCalled()
})

test('the window follows the pointer from its beginning, before any list is there', async () => {
  const { pressed, draw, followPointer } = await fresh()
  followPointer()
  const { stand, move, tell, press, frames } = pointer()
  move(document.body, 600)
  const button = await draw()
  stand.set(600, button)
  tell('pointerenter', button.closest('section') as Element, 600, { bubbles: false })
  await frames()
  clock += MEANT_MS + 1
  // They had the time to see it.
  await press(button, 600)
  expect(pressed).toEqual(['it'])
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
