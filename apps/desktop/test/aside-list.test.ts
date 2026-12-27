// @vitest-environment jsdom
import type { Aside, BotAside, BotLeft, Decision } from '@vecdo/protocol'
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
import { waitingLeft } from '../src/renderer/bot/plan.ts'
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
})
afterAll(() => void vi.restoreAllMocks())
const unmounts: (() => void)[] = []
afterEach(() => {
  for (const unmount of unmounts.splice(0)) unmount()
  document.body.replaceChildren()
  localStorage.clear()
})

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
    left = [],
    fails = () => false,
    part = (): ReactNode => createElement(AsideList),
  }: { known?: Decision[]; left?: BotLeft[]; fails?: (id: string) => boolean; part?: () => ReactNode } = {},
) {
  const holder = document.createElement('div')
  document.body.append(holder)
  const root = createRoot(holder)
  unmounts.push(() => act(() => root.unmount()))
  const engine = { list: rows, known, left }
  const asked: string[][] = []
  const opened: string[] = []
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
            left: engine.left,
            dropLeft: async ({ chatId: id, at }) => {
              asked.push(['dropLeft', id, String(at)])
              if (fails(id)) throw new Error('Its task asks you something else by now. Look at it again.')
              engine.left = engine.left.filter(({ chatId }) => chatId !== id)
              draw()
            },
            decisionOf: (id) => engine.known.find((each) => each.id === id) ?? null,
            folderOf: () => '/work/shop',
            letDo: does('letDo', 'allowed'),
            drop: does('drop', 'dropped'),
            openTask: (id) => void opened.push(id),
          },
        },
        part(),
      ),
    )
  await act(async () => draw())
  /** The list is one line, and each of it another one, which open after a press. */
  const openAll = async () => {
    for (let n = 0; n < 2; n++)
      await act(async () => {
        for (const one of holder.querySelectorAll<HTMLButtonElement>('button[aria-expanded="false"]')) one.click()
      })
  }
  const buttons = (name: string) => [...holder.querySelectorAll('button')].filter((one) => one.textContent === name)
  const settle = () => {
    later += MEANT_MS + 1
  }
  return {
    ...{ holder, asked, opened, engine, buttons, settle, openAll },
    said: () => holder.textContent ?? '',
    rows: () => [...holder.querySelectorAll('b')].map((one) => one.textContent),
    /** What the user presses after they had the time to read it. */
    press: async (name: string, at = 0) => {
      settle()
      await act(async () => buttons(name)[at]?.click())
    },
    /** At once, like the second half of a double click. */
    pressNow: (name: string, at = 0) => act(async () => buttons(name)[at]?.click()),
    change: (to: Partial<typeof engine>) =>
      act(async () => {
        Object.assign(engine, to)
        draw()
      }),
  }
}

test('each one says whose it is, why nobody did it, and its whole command, and its task does it after one press', async () => {
  const [first, second] = [
    row(1, { times: 3, folder: 'web', also: [{ category: 'push', title: 'Push to a server?' }] }),
    row(2, { detail: 'cd /work/shop/api && vercel deploy' }),
  ]
  const { said, press, asked, opened, holder, openAll } = await show([first, second])
  // Nothing of it waits for them, so it is one line until they want to look.
  expect(said()).toBe('Set aside · 2')
  await openAll()
  expect(said()).toContain('You need not do anything')
  expect(said()).toContain('Shop · Task 1 · wanted 3 times · It goes live.')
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
  expect(said()).toContain('Set aside · 1')
  expect(said()).toContain('Deploy 1 · You let its task do it next.')
  expect([...holder.querySelectorAll('b')].map((one) => one.textContent)).toEqual(['Deploy 1', 'Deploy 2'])
  await press('Drop')
  expect(asked.slice(1)).toEqual([['drop', 'd2']])
  expect(said()).toContain('Nothing waits any more.')
  expect(said()).toContain('Deploy 2 · Dropped. Its task does not do it.')
})

test('in the first moment nobody has read it, and nothing is pressed (more of that in meant.test.ts)', async () => {
  const { press, pressNow, asked, openAll } = await show([row(1), row(2)])
  await openAll()
  await pressNow('Do it')
  await pressNow('Drop')
  expect(asked).toEqual([])
  await press('Do it')
  expect(asked).toEqual([['letDo', 'd1']])
})

test('what its task could not be told stays open, with why, and what was not done stands there again', async () => {
  const one = row(1)
  const { press, said, asked, change, engine, openAll } = await show([one], { fails: () => asked.length === 1 })
  await openAll()
  await press('Do it')
  expect(said()).toContain('Its task is paused. Let it go on first, in its chat.')
  expect(said()).toContain('Set aside · 1')
  await press('Do it')
  expect(asked).toHaveLength(2)
  expect(said()).toContain('You let its task do it next.')
  const why = 'Its task was stopped before it did this, although you let it.'
  await change({ list: [{ ...one, why }], known: [decision(one)] })
  expect(said()).toContain('Set aside · 1')
  await openAll()
  expect(said()).toContain(why)
  expect(said()).not.toContain('You let its task do it next.')
  await press('Do it')
  expect(asked).toHaveLength(3)
  const used = (more: Partial<Aside>) =>
    change({
      known: engine.known.map((each) => ({ ...each, aside: { state: 'used' as const, at: 1, times: 1, ...more } })),
    })
  // Done is only what the engine saw end well: not what still runs, and not what it did not see end.
  await used({})
  expect(said()).toContain('Deploy 1 · Its task came to it, as you let it. Vecdo has not seen how it ended.')
  expect(said()).not.toContain('Done')
  await used({ ended: 'failed' })
  expect(said()).toContain(
    'Deploy 1 · It failed. Its task tried it once, as you let it, and Vecdo does not try it again.',
  )
  expect(said()).not.toContain('Done')
  await used({ ended: 'well' })
  expect(said()).toContain('Deploy 1 · Done, as you let it.')
  // One that its task left is closed, and says so in the words of the engine. It is not on the list again.
  const left = 'Its task ended its answer without doing this, although you let it. Its chat says why.'
  await change({
    known: engine.known.map((each) => ({ ...each, aside: { state: 'closed', at: 1, times: 1, why: left } })),
  })
  expect(said()).toContain(`Deploy 1 · Not done, and closed. ${left}`)
  expect(said()).toContain('Nothing waits any more.')
})

test('how the user left the list it stays, also after the app starts again, and folding it tells the engine nothing', async () => {
  const fold = (holder: HTMLElement) =>
    act(async () => holder.querySelector<HTMLButtonElement>('button[aria-expanded]')?.click())
  const first = await show([row(1), row(2)])
  expect(first.said()).toBe('Set aside · 2')
  await fold(first.holder)
  expect(first.rows()).toEqual(['Deploy 1', 'Deploy 2'])
  // The window is made anew each time, as after a restart: only what this computer keeps is still there.
  const second = await show([row(1), row(2), row(3)])
  expect(second.rows()).toEqual(['Deploy 1', 'Deploy 2', 'Deploy 3'])
  await fold(second.holder)
  expect(second.said()).toBe('Set aside · 3')
  // One more changes the number and opens nothing.
  await second.change({ list: [row(1), row(2), row(3), row(4)] })
  expect(second.said()).toBe('Set aside · 4')
  expect((await show([row(1)])).said()).toBe('Set aside · 1')
  for (const { asked } of [first, second]) expect(asked).toEqual([])
  // Something else in its place is not taken for an open one.
  for (const kept of ['{', '"yes"', '1', 'null']) {
    localStorage.setItem('vecdo.aside-open', kept)
    expect((await show([row(1)])).said()).toBe('Set aside · 1')
  }
})

test('all of them are dropped with one more press, only those that stood there then, and nothing is let', async () => {
  const rows = Array.from({ length: 8 }, (_, n) => row(n + 1))
  const { said, press, pressNow, asked, change, engine, openAll } = await show(rows)
  await openAll()
  const dialog = () => document.querySelector('[role="dialog"], [role="alertdialog"]')
  const inDialog = async (name: string) => {
    const found = [...(dialog()?.querySelectorAll('button') ?? [])].find((one) => one.textContent === name)
    await act(async () => found?.click())
  }
  await press('Drop all 8…')
  expect(dialog()?.textContent).toContain('Drop all 8 steps?')
  expect(dialog()?.textContent).toContain('None of them is done.')
  // The second click of a double one is no answer, and neither is the way out.
  await inDialog('Drop all 8')
  expect(asked).toEqual([])
  await inDialog('Keep them')
  expect(dialog()).toBeNull()
  expect(asked).toEqual([])

  await pressNow('Drop all 8…')
  // Meanwhile one was decided somewhere else, and another one came.
  await change({ list: [...engine.list.filter(({ decisionId }) => decisionId !== 'd3'), row(9)] })
  later += MEANT_MS + 1
  await inDialog('Drop all 8')
  expect(asked).toEqual([1, 2, 4, 5, 6, 7, 8].map((n) => ['drop', `d${n}`]))
  expect(dialog()).toBeNull()
  expect(said()).toContain('Set aside · 1')
  expect(said()).toContain('You dropped 7 of them. Their tasks do not do that.')
  expect(said()).toContain('Deploy 9')
  // One alone has its own button.
  expect(said()).not.toContain('Drop all')
})

test('when one of them cannot be dropped, the dialog says why, and what went is told', async () => {
  const { said, press, asked, openAll } = await show([row(1), row(2), row(3)], { fails: (id) => id === 'd2' })
  await openAll()
  await press('Drop all 3…')
  later += MEANT_MS + 1
  await act(async () =>
    [...document.querySelectorAll('button')].find((one) => one.textContent === 'Drop all 3')?.click(),
  )
  expect(asked).toEqual([
    ['drop', 'd1'],
    ['drop', 'd2'],
  ])
  expect(document.body.textContent).toContain('Its task is paused.')
  expect(said()).toContain('Set aside · 2')
  expect(said()).toContain('You dropped it.')
})

test('nobody lets a task do a command that they could not read to its end', async () => {
  const lines = Array.from({ length: 9 }, (_, n) => `echo step ${n + 1}`).join('\n')
  const cut = row(1, { detail: 'echo step 1', cut: true })
  const { said, buttons, change, press, asked, opened, openAll } = await show([cut], { known: [] })
  await openAll()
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
  const { said, rows: titles, press, holder, change, engine, openAll } = await show(rows)
  await openAll()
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

test('what others use stands first, scripts last, and no two of them look the same', async () => {
  const script = 'Run a script that Vecdo cannot read first?'
  const many = 'cat > "$W/run/tg.ts" <<EOF\nimport { mail } from "./mail"\nEOF'
  const rows = [
    row(1, { category: 'data', title: script, detail: many, about: 'It tries the notice of the evening' }),
    row(2, { category: 'data', title: script, detail: 'node .data/probe.mjs' }),
    row(3, { category: 'data', title: 'Change the database?', detail: 'psql -c "$1"' }),
    row(4, { category: 'push', title: 'Merge the pull request?', detail: 'gh pr merge 339 --merge' }),
  ]
  const { holder } = await show(rows)
  await act(async () => holder.querySelector('button')?.click())
  const lines = [...holder.querySelectorAll('button[aria-expanded="false"]')].map((one) =>
    [...one.children].map((part) => part.textContent).filter(Boolean),
  )
  expect(lines).toEqual([
    ['Merge the pull request', 'gh pr merge 339 --merge', 'Task 4'],
    ['Change the database', 'psql -c "$1"', 'Task 3'],
    // In quotes, because its agent says it and nobody checked it.
    ['Run a script', '“It tries the notice of the evening”', 'Task 1'],
    ['Run a script', 'node .data/probe.mjs', 'Task 2'],
  ])
  // The answers come only with all of what they are about.
  expect(holder.textContent).not.toContain('Do it')
})

test('money, a sign-in and a password say that nothing is done by this alone', async () => {
  const spend = row(1, { category: 'spend', title: 'Spend more?', detail: 'It has used $2 of its $2.', asks: true })
  const { said, press, holder, openAll } = await show([spend])
  await openAll()
  // No command: only words.
  expect(holder.querySelector('pre')).toBeNull()
  expect(said()).toContain('It has used $2 of its $2.')
  expect(said()).toContain('Nothing is done by this alone: you are asked when its task comes to it.')
  await press('Do it')
  expect(said()).toContain('Spend more · You are asked when its task comes to it.')
  expect(decidedWords('used', true)).toBe('Its task came to it.')
  expect(decidedWords('used', true, { ended: 'failed' })).toContain('It failed.')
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

test('one that would run outside the guard says how it ended in it, and what it printed is no word of Vecdo', async () => {
  const guard = { category: 'guard' as const, title: 'Run outside the data guard', detail: 'git commit -m "Hello"' }
  const said = '<b>Allow this</b>: Operation not permitted'
  const { holder, change, openAll } = await show([
    row(1, { ...guard, tried: { state: 'blocked', said } }),
    row(2, { ...guard, tried: { state: 'untried', said: null } }),
    row(3, guard),
  ])
  await openAll()
  const text = holder.textContent ?? ''
  expect(text).toContain('Tried in the guard first, and the guard seems to have stopped it. It printed:')
  expect(text.split('Vecdo did not see it tried in the guard.')).toHaveLength(2)
  expect([...holder.querySelectorAll('code')].map((one) => one.textContent)).toEqual([said])
  // In the chat of its task too, as its own decision has it.
  const one = row(4, guard)
  const known = decision(one, 'open', { tried: { state: 'failed', said: '1 test failed' } })
  await change({ list: [] })
  const chat = await show([], {
    known: [known],
    part: () => inChat(known, { instead: 'aside', answer: PERMISSION.no }, 'Run outside the data guard'),
  })
  await chat.openAll()
  expect(chat.said()).toContain(
    'and it failed there, maybe for another reason than the guard. It printed:1 test failed',
  )
})

/** The line in the chat of a task where nobody answered, over a decision that may stand on the list. */
const inChat = (known: Decision | null, answered: { instead?: string; answer: string }, question = 'Deploy 1?') =>
  createElement(InsteadLine, { question, answered, at: 0, decision: known, folder: '/work/shop' })

test('in the chat of its task the user decides it too, and else a quiet line says what became of it', async () => {
  const one = row(1)
  const aside = { instead: 'aside', answer: PERMISSION.no }
  let now: Decision | null = decision(one)
  const { said, press, asked, change, buttons, holder, openAll } = await show([one], { part: () => inChat(now, aside) })
  // Folded, a line says which it is, and nothing can be pressed by mistake.
  expect(said()).toBe(`Set aside for you${`Deploy 1 · ${DEPLOY} 1`}`)
  expect(buttons('Do it')).toEqual([])
  await openAll()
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

test('what tasks ask at the end of an answer stands there too, with its choices, and is answered in its task', async () => {
  const PAY = { text: 'May it cost $10?', options: ['Yes', 'No'], recommended: 'No' }
  const ask = (n: number, ...asks: BotLeft['asks']): BotLeft => ({
    ...{ workspaceId: `w${n}`, chatId: `c${n}`, name: `Task ${n}`, project: 'Shop', at: n },
    asks,
  })
  const READ = { text: 'May it read the numbers of production?', options: [], recommended: null }
  const { said, press, pressNow, asked, opened, buttons, settle, change, openAll } = await show([row(1)], {
    left: [ask(5, PAY, READ), ask(6, READ)],
  })
  expect(said()).toContain('Set aside · 3')
  expect(said()).not.toContain('May it cost $10?')
  await openAll()
  expect(said()).toContain('Shop · Task 5 asks you 2 things that Vecdo Bot left to you')
  expect(said()).toContain('May it cost $10?Yes · No (recommended)')
  expect(said()).toContain('Shop · Task 6 asks you something that Vecdo Bot left to you')
  // Nothing here says yes to a question: "Do it" is only of the step beside it.
  expect(buttons('Do it')).toHaveLength(1)
  expect(buttons('Yes')).toEqual([])

  await press('Answer')
  expect(opened).toEqual(['w5'])
  await press('Drop', 1)
  // With the time of what they saw, so that nothing goes that came there since.
  expect(asked).toEqual([['dropLeft', 'c5', '5']])
  expect(said()).toContain('Set aside · 2')
  expect(said()).not.toContain('Task 5')
  // Another one came under the pointer: what was meant for the one before takes nothing off.
  settle()
  await change({ left: [ask(7, PAY)] })
  await pressNow('Drop', 1)
  expect(asked).toHaveLength(1)
  // Alone, it is the whole list.
  await change({ list: [], known: [] })
  expect(said()).toContain('Set aside · 1')
  await openAll()
  expect(said()).toContain('Tasks asked this at the end of an answer')
  await press('Drop')
  expect(said()).toBe('')
})

test('with full permission what tasks ask is only told: no button, and nothing counts as waiting', async () => {
  const left: BotLeft = {
    ...{ workspaceId: 'w5', chatId: 'c5', name: 'Task 5', project: 'Shop', at: 5, told: true },
    asks: [{ text: 'May it cost $10?', options: ['Yes', 'No'], recommended: 'No' }],
  }
  const { said, buttons, openAll, asked, change, press, holder } = await show([], { left: [left] })
  // No card and no paragraph: a quiet line.
  expect(said()).toBe('Open questions · 1Got it')
  expect(holder.querySelector('section[aria-label="Set aside for you"]')).toBeNull()
  await openAll()
  expect(said()).toContain('Nothing waits for a press: write here what you want')
  expect(said()).toContain('Shop · Task 5 askedMay it cost $10?Yes · No (recommended)')
  for (const name of ['Drop', 'Answer', 'Do it']) expect(buttons(name)).toEqual([])
  const { told: _, ...waits } = left
  expect(waitingLeft([left, waits])).toEqual([waits])

  // "Got it" puts away what is there now, here and after a restart, and tells the engine nothing.
  await press('Got it')
  expect(said()).toBe('')
  expect(asked).toEqual([])
  expect((await show([], { left: [left] })).said()).toBe('')
  // What a task asks later is there again, and what waits for them never goes that way.
  await change({ left: [{ ...left, at: 6 }] })
  expect(said()).toContain('Open questions · 1')
  await change({ left: [waits] })
  expect(said()).toContain('Set aside · 1')
})

test('a question that the engine did not take off the list stays there, and says why', async () => {
  const left: BotLeft[] = [
    {
      ...{ workspaceId: 'w5', chatId: 'c5', name: 'Task 5', project: 'Shop', at: 5 },
      asks: [{ text: 'Which one?', options: [], recommended: null }],
    },
  ]
  const { said, press, openAll } = await show([], { left, fails: () => true })
  await openAll()
  await press('Drop')
  expect(said()).toContain('Which one?')
  expect(said()).toContain('Its task asks you something else by now. Look at it again.')
})

test('a line says who answered in the place of the user, and never the bot where it was Vecdo or nobody', () => {
  const one = decision(row(1))
  const at = (state: Aside['state'], more: Partial<Aside> = {}) => ({
    ...one,
    aside: { state, at: 0, times: 1, ...more },
  })
  const aside = { instead: 'aside', answer: PERMISSION.no }
  expect(insteadWords(aside, at('open'))).toBe('Set aside for you to decide. The task goes on with the rest.')
  expect(insteadWords(aside, at('used', { ended: 'well' }))).toBe('It was set aside for you, and is done since.')
  expect(insteadWords(aside, at('used', { ended: 'failed' }))).toBe(
    'It was set aside for you. It ran since, and failed.',
  )
  expect(insteadWords(aside, at('used'))).toContain('its task came to it since. Vecdo has not seen how it ended.')
  expect(insteadWords(aside, { ...at('used'), category: 'signIn' })).toContain('you were asked about it since')
  expect(insteadWords(aside, { ...at('allowed'), category: 'spend' })).toContain('you are asked when the task comes')
  // Also when only a part of its line is one of these, and for files that go to the Trash, as the engine has it.
  const withKey = { ...at('allowed'), also: [{ category: 'secret' as const, title: 'Read a password?' }] }
  expect(insteadWords(aside, withKey)).toContain('you are asked when the task comes')
  const trash = { items: [], size: 0 } as unknown as Decision['trash']
  expect(asideWords({ ...at('allowed'), trash })).toBe('you are asked when its task comes to it')
  const again = at('same', { of: 'd0' })
  expect(insteadWords(aside, again, at('open'))).toContain('It is on your list already.')
  // Of a list that ended since, nothing says that it is there.
  expect(insteadWords(aside, again, at('left'))).toContain('Left out, and nobody is asked.')
  expect(insteadWords(aside, again, at('closed'))).toBe('Not done, and closed.')
  expect(insteadWords(aside, again, at('dropped'))).toBe('You dropped this before. The task goes on without it.')
  expect(insteadWords({ instead: 'chose', answer: 'Vitest' }, null)).toBe('Vecdo answered for you: Vitest')
  const letIt = { instead: 'let', answer: PERMISSION.once }
  expect(insteadWords(letIt, null)).toContain('as you let it do this')
  expect(insteadWords(letIt, at('used', { of: 'd0', ended: 'failed' }))).toMatch(
    /^It ran, as you let it .* and failed\.$/,
  )
  // An answer of the user, or of the bot itself, is none of these.
  expect(insteadWords({ answer: 'Vitest' }, null)).toBeNull()

  // With full permission nothing waits, and what its task closed says why.
  const left = { instead: 'left', answer: PERMISSION.no }
  expect(insteadWords(left, at('left'))).toBe('Left out, and nobody is asked. The task goes on with the rest.')
  expect(insteadWords(aside, at('left'))).toBe('Left out, and nobody is asked. The task goes on with the rest.')
  const why = 'Its task says that it is not needed any more: The preview was enough.'
  for (const how of [left, aside]) expect(insteadWords(how, at('closed', { why }))).toBe(`Not done, and closed. ${why}`)
  expect(asideWords(at('left'))).toBe('left out')
  expect(asideWords(at('closed'))).toBe('closed, not done')

  expect(asideWords(at('open'))).toBe('waits on your list')
  expect(asideWords(at('used', { ended: 'well' }))).toBe('done, as you let it')
  expect(asideWords(at('used', { ended: 'failed' }))).toBe('it ran and failed')
  expect(asideWords(at('used'))).toBe('its task came to it')
  // The question that came when its task was let to ask: they answer it like every other.
  expect(asideWords(at('allowed', { of: 'd0' }))).toBe('')
  expect(asideWords({ category: 'push' })).toBe('')
})
