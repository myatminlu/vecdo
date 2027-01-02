// @vitest-environment jsdom
import type { EngineClient } from '@vecdo/client'
import {
  type Chat,
  type ChatEvent,
  type FailureReason,
  goesOnAt,
  type PauseState,
  type Resumed,
  type Turn,
  type TurnEvent,
  type Workspace,
} from '@vecdo/protocol'
import { act, createElement, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeAll, expect, test, vi } from 'vitest'
import { markOf, NAME_OF_MARK } from '../src/renderer/parts/task-marks.ts'
import {
  bannerWords,
  canPause,
  jobsWords,
  NO_PAUSE,
  pausableCounts,
  pausedWords,
  pauseView,
  resumeButton,
} from '../src/renderer/shell/pause-plan.ts'
import { DEFAULT_VIEW, isUnreadChat, type Task, tabMark, taskGroups } from '../src/renderer/shell/plan.ts'
import { applyChange, NO_DATA } from '../src/renderer/state/engine-state.ts'
import { type Block, transcript } from '../src/renderer/task/transcript.ts'
import { stands, stood } from './states.ts'

// Pause all, Pause selected and Resume all (design B1): what the row of the sidebar and the banner say in each state,
// what is asked before something happens, and that a question is answered with the same request, never a second one. What
// is selected there can be hidden too, or shown again.

type UsePause = typeof import('../src/renderer/shell/Pause.tsx').usePause
let usePause: UsePause
let NotListedContext: typeof import('../src/renderer/shell/Pause.tsx').NotListedContext

/** The row, the banner and the dialogs, as the window puts them, and what the sidebar and a chat can do. */
function Window({
  of,
  hand,
}: {
  of: Parameters<UsePause>[0]
  hand: (pausing: ReturnType<UsePause>) => void
}): ReactNode {
  const pausing = usePause(of)
  hand(pausing)
  return createElement('div', null, pausing.banner, pausing.row, pausing.dialog)
}
beforeAll(async () => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  ;({ usePause, NotListedContext } = await import('../src/renderer/shell/Pause.tsx'))
}, 60_000)

const unmounts: (() => void)[] = []
/** Takes what a test has shown off the screen. */
const clear = () => {
  for (const unmount of unmounts.splice(0)) unmount()
  document.body.replaceChildren()
}
afterEach(clear)

/** 2:02 pm of a day, here. */
const AT = new Date(2026, 11, 18, 14, 2).getTime()

function task(title: string, status: Chat['status'], endedAt: number | null = null): Task {
  const workspace: Workspace = {
    ...{ id: crypto.randomUUID(), projectId: crypto.randomUUID(), name: title, branch: `vecdo/${title}` },
    ...{ path: `/tmp/${title}`, base: null, copy: false, repositories: [], leadChatId: null, automationId: null },
    ...{ createdAt: 0, archivedAt: null },
  }
  const lastTurn: Turn = {
    ...{ id: crypto.randomUUID(), chatId: crypto.randomUUID(), accountId: crypto.randomUUID(), model: 'echo' },
    ...{ effort: null, text: 'Go', about: null, createdAt: 0, endedAt, head: null, result: null, failure: null },
    ...{ byDecider: false, status: status === 'paused' ? 'paused' : 'running' },
  }
  const chat: Chat = {
    ...{ id: lastTurn.chatId, workspaceId: workspace.id, title, createdAt: 0, lastTurn, lastSeq: 1, readSeq: 1 },
    ...{ status, waitingFor: null, updatedAt: 0, context: null, continues: null },
  }
  return { workspace, chat }
}

test('what works can be paused, and what is paused says since when and what is held', () => {
  const [build, ask, done] = [task('Build', 'running'), task('Ask', 'waiting'), task('Done', 'finished')]
  const working = pauseView([build, ask, done], NO_PAUSE)
  expect(working).toMatchObject({ working: [build, ask], pausing: [], paused: [], since: null, held: false })

  // Each by its mark, as on the Board: the agent of the other one waits for the user, and is paused too.
  const counts = (...tasks: Task[]) =>
    Object.fromEntries(pausableCounts(pauseView(tasks, NO_PAUSE)).map(({ is, of }) => [is, of]))
  expect(counts(build, ask, done)).toEqual({ works: 1, needs: 1 })
  expect(counts(ask, done)).toEqual({ needs: 1 })
  // What the owner saw on 2027-01-01: "7 working" beside "Pause all 15". The others only wait for a command of theirs.
  const waits = stands('watches', { waitsFor: 'command', what: 'A command still runs' })
  const many = (n: number, more: Partial<Chat>) =>
    Array.from({ length: n }, () => ({ ...build, chat: { ...build.chat, ...more } }))
  expect(counts(...many(7, {}), ...many(8, { state: waits }), done)).toEqual({ works: 7, watches: 8 })
  // After a restart "Pause all" is there too while none works yet and they only wait for their turn.
  const cutOff = task('Cut off', 'interrupted')
  const soon = { ...cutOff, chat: { ...cutOff.chat, lined: { since: AT, before: 0, waitsFor: 'turn' as const } } }
  expect(counts(build, soon)).toEqual({ works: 1, next: 1 })
  expect(counts(soon, done)).toEqual({ next: 1 })
  expect(counts(cutOff, done)).toEqual({})
  expect([build, soon, cutOff, done].map(({ chat }) => canPause(chat))).toEqual([true, true, false, false])
  // One whose turn has begun while its agent waits for its place in the line works as little, and is paused all the same.
  const next = { ...build, chat: { ...build.chat, lined: soon.chat.lined } }
  expect(counts(build, next, soon)).toEqual({ works: 1, next: 2 })
  expect(counts(next, done)).toEqual({ next: 1 })

  // While their agents end the step that runs, they are neither to pause again nor paused yet.
  const pausing = pauseView([build, ask, done], { all: AT, pausing: [build.chat.id], kept: 0 })
  expect(pausing).toMatchObject({ working: [ask], pausing: [build], held: true })

  const [one, two, three] = [task('One', 'paused', AT + 5_000), task('Two', 'paused', AT), task('Three', 'paused', AT)]
  const all = pauseView([one, two, three, done], { all: AT, pausing: [], kept: 1 })
  expect(pausedWords(all, AT)).toBe('3 paused · 2:02 pm')
  expect(bannerWords(all, AT)).toEqual({
    strong: '3 tasks paused',
    rest: 'since 2:02 pm · follow-ups and automations are held too · 1 question is kept',
  })
  // Of a pause from another day the day is said too: it never looks as if that were a few hours ago.
  const later = AT + 24 * 60 * 60_000
  expect(pausedWords(all, later)).toBe('3 paused · Dec 18')
  expect(bannerWords(all, later).rest).toMatch(/^since Dec 18, 2:02 pm · /)
  // Only some were paused: nothing else is held, and the time is that of the first.
  const some = pauseView([one, done], { all: null, pausing: [], kept: 2, own: [one.chat.id] })
  expect(some.since).toBe(AT + 5_000)
  expect(bannerWords(some, AT)).toEqual({
    strong: '1 task paused',
    rest: 'since 2:02 pm · its follow-ups are held too · 2 questions are kept',
  })
  // One that was paused by itself before "Pause all" is paused since then.
  const early = task('Early', 'paused', AT - 120_000)
  expect(pauseView([early, two], { all: AT, pausing: [], kept: 0 }).since).toBe(AT - 120_000)
  // "Pause all" stays until "Resume all", also when its tasks went on one by one.
  const held = pauseView([done], { all: AT, pausing: [], kept: 0 })
  expect(pausedWords(held, AT)).toBe('Paused · 2:02 pm')
  expect(bannerWords(held, AT).strong).toBe('Paused')
  // What the user paused by itself stays so with "Resume all", which says that before it is pressed.
  const own = pauseView([one, two, three, done], { all: AT, pausing: [], kept: 0, own: [two.chat.id] })
  expect(bannerWords(own, AT)).toEqual({
    strong: '3 tasks paused',
    rest: 'since 2:02 pm · follow-ups and automations are held too · the one you paused by itself stays so',
  })
  expect(resumeButton(own)).toEqual({ words: 'Resume all', counted: false, chatIds: null, tasks: [one, three] })
  const twoOwn = pauseView([one, two, three], {
    all: AT,
    pausing: [],
    kept: 0,
    own: [two, one].map(({ chat }) => chat.id),
  })
  expect(bannerWords(twoOwn, AT).rest).toContain('the 2 you paused by themselves stay so')
  // Without "Pause all" they paused each of them by itself: the button names those that the banner counts.
  const each = pauseView([one, two], { all: null, pausing: [], kept: 0, own: [one, two].map(({ chat }) => chat.id) })
  expect(bannerWords(each, AT).rest).toBe('since 2:02 pm · their follow-ups are held too')
  expect(resumeButton(each)).toEqual({
    ...{ words: 'Resume', counted: true, chatIds: [one.chat.id, two.chat.id], tasks: [one, two] },
  })
  expect(resumeButton(some)).toMatchObject({ words: 'Resume', counted: false, chatIds: [one.chat.id] })
  // One that an account took along when they paused that is not named: by its name it would go on with that account.
  const mixed = pauseView([one, two], { all: null, pausing: [], kept: 0, own: [one.chat.id] })
  expect(resumeButton(mixed)).toEqual({ words: 'Resume all', counted: false, chatIds: null, tasks: [two] })
  expect(bannerWords(mixed, AT).rest).toBe(
    'since 2:02 pm · their follow-ups are held too · the one you paused by itself stays so',
  )
  // One whose work they ended since is no more to go on with, but one that only rests is.
  const over = { ...one, chat: { ...one.chat, enough: { at: AT, left: [] } } }
  const rests = { ...two, chat: { ...two.chat, enough: { at: AT, left: [], now: true as const } } }
  expect(pauseView([over, rests], NO_PAUSE).paused).toEqual([rests])
  // An archived task is not counted.
  const archived = { ...one, workspace: { ...one.workspace, archivedAt: 1 } }
  expect(pauseView([archived], NO_PAUSE).paused).toEqual([])
})

test('a paused task has its own mark and words, stands with what is on hold, and the engine says what is paused', () => {
  const paused = task('One', 'paused', AT)
  expect([markOf(paused.chat), NAME_OF_MARK.paused]).toEqual(['paused', 'Paused'])
  const groups = taskGroups([paused, task('Two', 'running')], { ...DEFAULT_VIEW, group: 'status' })
  expect(groups.map(({ name, tasks }) => [name, tasks.length])).toEqual([
    ['Working', 1],
    ['On hold', 1],
  ])
  // The user paused it themselves: it is not done, so it is not among the unread ones, however many were paused.
  const unseen = { lastSeq: 9, readSeq: 4 }
  expect(isUnreadChat({ ...unseen, status: 'paused' })).toBe(false)
  // But one that answered a question of theirs there, while its work rests on.
  expect(isUnreadChat({ ...unseen, status: 'paused', answered: true })).toBe(true)
  expect(isUnreadChat({ lastSeq: 9, readSeq: 9, status: 'paused', answered: true })).toBe(false)
  const fresh = { is: 'fresh', colour: 'red', news: 'answer' }
  expect(tabMark({ ...unseen, ...stood('paused'), answered: true }, 'red', false)).toEqual(fresh)
  expect(tabMark({ ...unseen, ...stood('paused') }, 'red', false)).toEqual({ is: 'paused', colour: 'red', news: null })
  expect(isUnreadChat({ ...unseen, status: 'stopped' })).toBe(true)
  // Nor is one that goes on by itself in a while: a restart makes nothing unread.
  const lined = { since: AT, before: 3, waitsFor: 'computer' as const }
  expect(isUnreadChat({ ...unseen, status: 'interrupted' })).toBe(true)
  expect(isUnreadChat({ ...unseen, status: 'interrupted', lined })).toBe(false)
  const next = { is: 'next', colour: 'red', news: null }
  expect(tabMark({ ...unseen, ...stood('interrupted', { lined }) }, 'red', false)).toEqual(next)
  const pause: PauseState = { all: AT, pausing: [], kept: 1 }
  expect(applyChange(NO_DATA, { kind: 'pause', pause }).pause).toEqual(pause)
  expect(jobsWords([{ title: 'Server', jobs: ['pnpm dev', 'tail -f log'] }])).toEqual({
    title: 'A command in the background would end',
    lines: ['Server: pnpm dev, tail -f log'],
  })
})

test('the chat says that the user paused it and when, and each time Vecdo tries again', () => {
  const event = (seq: number, event: TurnEvent, at = AT): ChatEvent => ({ chatId: 'c', turnId: 't', seq, at, event })
  const started: TurnEvent = {
    ...{ type: 'turn.started', id: 'm', text: 'Go', accountId: 'a', model: 'echo', effort: null },
  } as TurnEvent
  const blocks = transcript([
    event(1, started, AT - 60_000),
    event(2, { type: 'retry', attempt: 3, of: 10, reason: 'network', message: 'fetch failed', at: AT + 20_000 }),
    event(3, { type: 'retry', attempt: 3, of: 10, reason: 'network', message: 'fetch failed', at: null }),
    event(4, { type: 'turn.paused', by: 'user', kept: 1 }),
  ])
  const notes = blocks.flatMap((block) => (block.type === 'note' ? [block.note] : []))
  expect(notes).toEqual([
    {
      kind: 'notice',
      text: 'The connection to the provider was lost: fetch failed. Trying again in 20 s, try 3 of 10.',
      retry: { at: AT + 20_000 },
    },
    {
      kind: 'notice',
      text: 'The connection to the provider was lost: fetch failed. There is no internet now, so Vecdo waits for it and tries then. That uses none of the 10 tries.',
      retry: { at: null },
    },
    {
      ...{ kind: 'paused', by: 'user', at: AT, ms: expect.any(Number) },
      detail: 'Its question is kept and comes back when it goes on.',
    },
  ])
})

/** How the chat shows the end of its last turn, as the window draws it. */
async function endOf(note: Extract<Block, { type: 'note' }>['note']): Promise<string> {
  const { Conversation } = await import('../src/renderer/task/Conversation.tsx')
  const { renderToStaticMarkup } = await import('react-dom/server')
  return renderToStaticMarkup(
    createElement(Conversation, {
      blocks: [{ type: 'note', key: 'n1', note }],
      nameOf: (id) => ({ name: id === 'key' ? 'Work key' : 'Echo', account: null }),
      turn: null,
      folder: null,
      onContinue: () => {},
      skills: [],
      onOpenSkill: () => {},
    }),
  )
}

test('after the last try the chat offers Continue, but not after an error that trying again cannot fix', async () => {
  const ended = (reason: FailureReason) => endOf({ kind: 'failed', reason, message: 'It still fails.' })
  // At a limit it says so only where Vecdo does not go on by itself, so once that has reset the user does.
  for (const passing of ['network', 'overloaded', 'rate', 'crashed', 'other', 'limit'] as const) {
    expect(await ended(passing), passing).toContain('Continue')
  }
  for (const lasting of ['invalid', 'auth', 'model_unavailable', 'checks'] as const) {
    expect(await ended(lasting), lasting).not.toContain('Continue')
  }
})

test('a chat at a limit says for which login it waits and when it goes on, and offers Continue only where that helps', async () => {
  const until = Date.now() + 3 * 60 * 60_000
  const line = { kind: 'waits', at: AT, said: 'You have hit your limit', accountId: 'a', until, over: false } as const
  const waits = await endOf(line)
  expect(waits).toContain(`Echo is at its limit. ${goesOnAt(until)}`)
  // The words of the provider are still there for who rests the mouse on it.
  expect(waits).toContain('title="You have hit your limit"')
  expect(waits).not.toContain('Continue')
  expect(await endOf({ ...line, until: null, waitsFor: 'signIn' })).toMatch(/Echo is signed out\..*goes on by itself\./)
  // What is kept for the user is theirs to use.
  expect(await endOf({ ...line, waitsFor: 'kept' })).toMatch(/press Continue\..*<button[^>]*>Continue</)
  const over = await endOf({ ...line, waitsFor: 'kept', over: true })
  expect(over).toContain('Echo reached its limit on Dec 18 at ')
  expect(over).not.toContain('Continue')
  // An API key at the end of its budget: the chat waits for another account, and it was the key that stopped it.
  const key = { ...line, reached: 'key' }
  expect(await endOf(key)).toContain(`Echo is at its limit. ${goesOnAt(until)}`)
  expect(await endOf({ ...key, over: true })).toContain('Work key reached its limit on Dec 18 at ')
})

/** The row, the banner and the dialogs as the window shows them, with an engine that answers what the test says. */
async function show(
  tasks: Task[],
  pause: PauseState,
  answers: {
    look?: string[]
    resume?: Partial<Resumed>[]
    notListed?: ReadonlySet<string>
    /** The boxes of the tasks are there already, so the row does not offer them. */
    selecting?: boolean
  } = {},
) {
  const asked: [string, Record<string, unknown>][] = []
  const problems: (string | null)[] = []
  const onSelect = vi.fn()
  const resumes = [...(answers.resume ?? [])]
  const client = {
    request: async (method: string, params: Record<string, unknown>) => {
      asked.push([method, params])
      if (method === 'pause.look') {
        const jobs = (chatId: string) => (answers.look?.includes(chatId) ? ['pnpm dev'] : [])
        const looked = tasks.map(({ chat, workspace }) => ({
          ...{ chatId: chat.id, workspaceId: workspace.id, title: chat.title, jobs: jobs(chat.id) },
        }))
        return { tasks: looked }
      }
      if (method === 'pause.resume')
        return { resumed: [], offline: false, keys: [], failed: [], pause, ...resumes.shift() }
      return pause
    },
  } as unknown as EngineClient
  let now: ReturnType<UsePause> | null = null
  const of = {
    ...{ client, tasks, pause, onProblem: (problem: string | null) => problems.push(problem) },
    onSelect: answers.selecting ? undefined : onSelect,
  }
  const hand = (pausing: ReturnType<UsePause>) => {
    now = pausing
  }
  const container = document.body.appendChild(document.createElement('div'))
  const root = createRoot(container)
  unmounts.push(() => act(() => root.unmount()))
  // What the list above the row does not show, as the sidebar says it.
  const value = answers.notListed ?? new Set<string>()
  await act(async () => root.render(createElement(NotListedContext, { value }, createElement(Window, { of, hand }))))
  const button = (words: string) => {
    const found = [...document.querySelectorAll('button')].find(
      (one) => one.textContent?.trim() === words || one.getAttribute('aria-label') === words,
    )
    if (!found) throw new Error(`no button "${words}" in: ${document.body.textContent}`)
    return found
  }
  const press = (words: string) => act(async () => button(words).click())
  const text = (part: string) => document.querySelector(`[data-pause="${part}"]`)?.textContent ?? null
  const sent = (method: string) => asked.filter(([name]) => name === method).map(([, params]) => params)
  /** What the marks of the row say of the numbers beside them. */
  const marks = () =>
    [...document.querySelectorAll('[data-pause="working"] [role="img"]')].map((one) => one.getAttribute('aria-label'))
  return {
    ...{ button, press, text, marks, sent, problems, onSelect },
    resume: (chatId: string) => act(async () => now?.resumeTask(chatId)),
    dialog: () => document.querySelector('[role="alertdialog"]')?.textContent ?? null,
  }
}

test('the row: what works, with Select for some of it and Pause all, each time as a request of its own', async () => {
  const tasks = [task('Build', 'running'), task('Ask', 'waiting'), task('Done', 'finished')]
  const window = await show(tasks, NO_PAUSE)
  // Each number has the mark of what it counts, and together they are the one on the button.
  expect(window.marks()).toEqual(['Working: 1', 'Needs you now: 1'])
  expect(window.text('working')).toBe('11SelectPause all 2')
  expect(window.text('banner')).toBeNull()

  // Which tasks are selected is not of this row (selection/): it only shows their boxes, and pauses nothing by that.
  await window.press('Select')
  expect(window.onSelect).toHaveBeenCalledOnce()
  expect(window.sent('pause.start')).toEqual([])

  await window.press('Pause all 2')
  await window.press('Pause all 2')
  const sent = window.sent('pause.start')
  expect(sent).toEqual([
    { id: expect.any(String), chatIds: null, except: [] },
    { id: expect.any(String), chatIds: null, except: [] },
  ])
  expect(new Set(sent.map(({ id }) => id)).size).toBe(2)

  clear()
  const selecting = await show(tasks, NO_PAUSE, { selecting: true })
  expect(selecting.text('working')).toBe('11Pause all 2')
})

test('Pause all and Resume all are about every task, and say how many while the filtered list does not show some', async () => {
  const [build, ask, done] = [task('Build', 'running'), task('Ask', 'waiting'), task('Done', 'finished')]
  const without = (...hidden: Task[]) => new Set(hidden.map(({ workspace }) => workspace.id))
  // The list shows only "Ask" and leaves "Build" out.
  const window = await show([build, ask, done], NO_PAUSE, { notListed: without(build, done) })
  expect(window.text('working')).toBe('11SelectPause all 2')
  expect(window.button('Pause all 2').title).toContain('Also 1 that the list does not show.')
  await window.press('Pause all 2')
  // It still pauses all: what the button does never changes with a filter.
  expect(window.sent('pause.start')).toEqual([{ id: expect.any(String), chatIds: null, except: [] }])

  clear()
  const [one, two] = [task('One', 'paused', AT), task('Two', 'paused', AT)]
  const paused = await show([one, two, done], { all: AT, pausing: [], kept: 0 }, { notListed: without(one, two) })
  expect(paused.text('paused')).toBe('2 paused · Dec 18Resume all 2')
  await paused.press('Resume all 2')
  expect(paused.sent('pause.resume')).toMatchObject([{ chatIds: null }])
  // Where the filter leaves out nothing that they are about, they are as always.
  clear()
  const none = await show([build, done], NO_PAUSE, { notListed: without(done) })
  expect(none.text('working')).toBe('1SelectPause all')
  expect(none.button('Pause all').title).not.toContain('does not show')
})

test('while tasks are paused, the row and the banner say how many, since when and what is held', async () => {
  const paused = [task('One', 'paused', AT), task('Two', 'paused', AT)]
  const later = await show(paused, { all: AT, pausing: [], kept: 1 })
  expect(later.text('paused')).toBe('2 paused · Dec 18Resume all')
  expect(later.text('banner')).toBe(
    '2 tasks pausedsince Dec 18, 2:02 pm · follow-ups and automations are held too · 1 question is keptResume all',
  )
  expect(later.text('working')).toBeNull()
})

test('what the user paused by itself goes on by its name: the button names those, and "Resume all" leaves them', async () => {
  const [one, two, done] = [task('One', 'paused', AT), task('Two', 'paused', AT), task('Done', 'finished')]
  const ids = [one, two].map(({ chat }) => chat.id)
  const each = await show([one, two, done], { all: null, pausing: [], kept: 0, own: ids })
  expect(each.text('paused')).toBe('2 paused · Dec 18Resume 2')
  expect(each.text('banner')).toBe('2 tasks pausedsince Dec 18, 2:02 pm · their follow-ups are held tooResume 2')
  // Which ones, for the pointer that rests on it.
  expect(each.button('Resume 2').title).toBe('One\nTwo')
  await each.press('Resume 2')
  expect(each.sent('pause.resume')).toEqual([{ id: expect.any(String), chatIds: ids }])

  clear()
  const alone = await show([one, done], { all: null, pausing: [], kept: 0, own: [one.chat.id] })
  expect(alone.text('paused')).toBe('1 paused · Dec 18Resume')

  // "Resume all" is about all: that it leaves one is no problem, and that another could not go on is one.
  clear()
  const why = 'You paused or stopped it by itself, so it goes on when you let that one go on.'
  const failed: Resumed['failed'] = [
    { chatId: one.chat.id, title: 'One', reason: 'own', why },
    { chatId: two.chat.id, title: 'Two', reason: 'login', why: 'Main is paused' },
  ]
  const held = { all: AT, pausing: [], kept: 0, own: [one.chat.id] }
  const all = await show([one, two], held, { resume: [{ failed }, { failed }] })
  await all.press('Resume all')
  expect(all.sent('pause.resume')).toMatchObject([{ chatIds: null }])
  expect(all.problems.at(-1)).toBe('Two could not go on: Main is paused')
  // By its name it is one, whatever kept it.
  await all.resume(one.chat.id)
  expect(all.problems.at(-1)).toContain(`One could not go on: ${why}`)
})

test('before a command in the background ends, the user chooses: leave those tasks out, or pause anyway', async () => {
  const [server, build] = [task('Server', 'running'), task('Build', 'running')]
  const window = await show([server, build], NO_PAUSE, { look: [server.chat.id] })
  await window.press('Pause all')
  expect(window.sent('pause.start')).toEqual([])
  expect(window.dialog()).toContain('A command in the background would end')
  expect(window.dialog()).toContain('Server: pnpm dev')
  await window.press('Leave it out')
  expect(window.sent('pause.start')).toEqual([{ id: expect.any(String), chatIds: null, except: [server.chat.id] }])
  expect(window.dialog()).toBeNull()

  await window.press('Pause all')
  await window.press('Pause anyway')
  expect(window.sent('pause.start').at(-1)).toEqual({ id: expect.any(String), chatIds: null, except: [] })
})

test('with only such a task chosen, nothing is left to pause without it', async () => {
  const server = task('Server', 'running')
  const only = await show([server], NO_PAUSE, { look: [server.chat.id] })
  await only.press('Pause all')
  expect(only.dialog()).toContain('Server: pnpm dev')
  expect(() => only.button('Leave it out')).toThrow()
})

test('Resume all asks about the internet and about API keys in the same request, and says what could not go on', async () => {
  const paused = [task('Free', 'paused', AT), task('Paid', 'paused', AT)]
  const keys = [{ chatId: paused[1]?.chat.id ?? '', title: 'Paid', account: 'Key of the shop' }]
  const failed = [{ chatId: paused[0]?.chat.id ?? '', title: 'Free', why: 'Main is paused' }]
  const window = await show(
    paused,
    { all: AT, pausing: [], kept: 0 },
    { resume: [{ offline: true }, { keys }, { failed }] },
  )
  await window.press('Resume all')
  expect(window.dialog()).toContain('The internet is not there')
  await window.press('Resume anyway')
  expect(window.dialog()).toContain('A task works with an API key')
  expect(window.dialog()).toContain('Paid: Key of the shop')
  await window.press('Without them')
  expect(window.dialog()).toBeNull()
  const sent = window.sent('pause.resume')
  expect(sent).toEqual([
    { id: expect.any(String), chatIds: null },
    { id: expect.any(String), chatIds: null, offline: true },
    { id: expect.any(String), chatIds: null, keys: false, offline: true },
  ])
  // One request, answered step by step: its id stays, so that nothing is resumed twice.
  expect(new Set(sent.map(({ id }) => id)).size).toBe(1)
  expect(window.problems.at(-1)).toBe('Free could not go on: Main is paused')

  // Continue in the chat of one task: the user chose it, so its key is not asked about again.
  await window.resume(paused[1]?.chat.id ?? '')
  expect(window.sent('pause.resume').at(-1)).toEqual({
    ...{ id: expect.any(String), chatIds: [paused[1]?.chat.id], keys: true },
  })
})
