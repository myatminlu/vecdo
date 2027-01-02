import type { Chat, ChatEvent, Decision, Project, Turn, Workspace } from '@vecdo/protocol'
import { expect, test } from 'vitest'
import { decisionBoxOf, familyQuestions, foldedBox, membersOf } from '../src/renderer/shell/lead.ts'
import { sidebarProjects, type Task } from '../src/renderer/shell/plan.ts'
import { familyLines, plansOf, splitsOf, withFamily } from '../src/renderer/task/family.ts'
import { answeredSince, type Kept, skippedHere } from '../src/renderer/task/left-answers.ts'
import type { Block } from '../src/renderer/task/transcript.ts'
import { asking, stands } from './states.ts'

// A main chat manages the tasks it split off: they sit under it, its Decision Box entry stands for all of them, their
// questions wait in it in the order they were asked, and their lines come into it in the order they happened.

const MINUTE = 60_000
const DAY = 24 * 60 * MINUTE

const project: Project = {
  ...{ id: crypto.randomUUID(), name: 'shop', path: '/Users/me/shop', git: true, branch: 'main' },
  ...{ usedAt: 1, createdAt: 0, repositories: [], hiddenAt: null, access: 'guarded', computer: false },
}

/** A task with one chat. `lead`: the chat of its main chat. */
function task(title: string, status: Chat['status'], createdAt: number, lead: Chat | null = null): Task {
  const workspace: Workspace = {
    ...{ id: crypto.randomUUID(), projectId: project.id, name: title, branch: `vecdo/${title}`, path: `/tmp/${title}` },
    ...{ base: null, copy: false, repositories: [], leadChatId: lead?.id ?? null },
    ...{ automationId: null, createdAt, archivedAt: null },
  }
  const chat: Chat = {
    ...{ id: crypto.randomUUID(), workspaceId: workspace.id, title, createdAt, lastTurn: null, lastSeq: 0, status },
    waitingFor:
      status === 'waiting' ? { decisionId: crypto.randomUUID(), title: `${title}: may I?`, category: 'push' } : null,
    ...{ updatedAt: createdAt, context: null, continues: null },
  }
  return { workspace, chat }
}

const question = (of: Task, title: string, createdAt: number): Decision =>
  ({
    ...{ id: crypto.randomUUID(), chatId: of.chat.id, turnId: crypto.randomUUID(), accountId: 'a', category: 'push' },
    ...{ title, detail: null, options: [], multiple: false, status: 'waiting', answer: null, createdAt },
    ...{ answeredAt: null, byVecdo: false, byDecider: false, deciding: false },
  }) as unknown as Decision

/** A family: a main chat that split off three tasks, the third made a while after the first two. */
function family() {
  const main = task('Add login', 'running', 0)
  const plan = task('Plan and design', 'finished', 10 * MINUTE, main.chat)
  const api = task('API endpoints', 'running', 10 * MINUTE + 5_000, main.chat)
  const screen = task('Login screen', 'waiting', 30 * MINUTE, main.chat)
  const other = task('Fix the footer', 'waiting', 5 * MINUTE)
  return { main, plan, api, screen, other, tasks: [main, plan, api, screen, other] }
}

test('the tasks of a main chat are numbered in the order they were made, and sit under it in the sidebar', () => {
  const { main, plan, api, screen, other, tasks } = family()
  const chats = tasks.map(({ chat }) => chat)
  const members = membersOf(main.workspace.id, tasks, chats)
  expect(members.map(({ number, task: t }) => [number, t.chat.title])).toEqual([
    [1, 'Plan and design'],
    [2, 'API endpoints'],
    [3, 'Login screen'],
  ])
  expect(membersOf(plan.workspace.id, tasks, chats)).toEqual([])
  const [shop] = sidebarProjects([project], tasks, undefined, chats)
  // The members are not there by themselves, also not the one that waits; a task that waits alone is in the Decision Box.
  expect(shop?.tasks.map(({ chat }) => chat.title)).toEqual(['Add login'])
  expect(shop?.members.get(main.workspace.id)?.map(({ task: t }) => t.workspace.id)).toEqual([
    plan.workspace.id,
    api.workspace.id,
    screen.workspace.id,
  ])
  expect(shop?.count).toBe(5)
  // A main chat stays in the sidebar also while it waits, with its tasks.
  const waiting = { ...main, chat: { ...main.chat, status: 'waiting' as const } }
  const [still] = sidebarProjects([project], [waiting, plan, api, screen, other], undefined, chats)
  expect(still?.tasks.map(({ chat }) => chat.title)).toEqual(['Add login'])
  // When the main chat is gone, its tasks stand by themselves.
  const [alone] = sidebarProjects([project], [plan, api], undefined, [plan.chat, api.chat])
  expect(alone?.tasks.map(({ chat }) => chat.title).toSorted()).toEqual(['API endpoints', 'Plan and design'])
})

test('a task whose main chat is a task of another one stands by itself in the sidebar, once', () => {
  const { main, plan, api, tasks } = family()
  // Split off from a task that Vecdo Bot leads without its main chat, and once more from one of those that the user kept.
  const deeper = task('Write the endpoints', 'running', 40 * MINUTE, api.chat)
  const deepest = task('Test the endpoints', 'finished', 50 * MINUTE, deeper.chat)
  const all = [...tasks, deeper, deepest]
  const chats = all.map(({ chat }) => chat)
  const [shop] = sidebarProjects([project], all, undefined, chats)
  expect(shop?.tasks.map(({ chat }) => chat.title)).toEqual(['Write the endpoints', 'Add login'])
  const under = (of: Task) => shop?.members.get(of.workspace.id)?.map(({ task: t }) => t.chat.title)
  expect(under(main)).toEqual(['Plan and design', 'API endpoints', 'Login screen'])
  expect(under(deeper)).toEqual(['Test the endpoints'])
  // Without the main chat above, it sits under its own as ever.
  const [without] = sidebarProjects([project], [plan, api, deeper], undefined, [plan.chat, api.chat, deeper.chat])
  expect(without?.tasks.map(({ chat }) => chat.title).toSorted()).toEqual(['API endpoints', 'Plan and design'])
})

test('the questions of the tasks wait in the main chat, the first asked first, and it stands once in the Decision Box', () => {
  const { main, api, screen, other, tasks } = family()
  const chats = tasks.map(({ chat }) => chat)
  const members = membersOf(main.workspace.id, tasks, chats)
  const push = question(screen, 'Push the branch to GitHub?', 31 * MINUTE)
  const drop = question(api, 'Delete the old sessions table?', 32 * MINUTE)
  const footer = question(other, 'Fix the footer: may I?', 6 * MINUTE)
  const waiting = [drop, footer, push]
  const asked = familyQuestions(main.workspace.id, members, waiting, chats)
  expect(asked.map(({ decision, member }) => [member?.number ?? null, decision.title])).toEqual([
    [3, 'Push the branch to GitHub?'],
    [2, 'Delete the old sessions table?'],
  ])
  const apiWaits = { ...api, chat: { ...api.chat, status: 'waiting' as const } }
  const withApi = [main, tasks[1] as Task, apiWaits, screen, other]
  const box = decisionBoxOf(withApi, chats, waiting)
  expect(box.map(({ task: t, need }) => [t.chat.title, need])).toEqual([
    ['Add login', '2 questions from its tasks'],
    ['Fix the footer', 'Fix the footer: may I?'],
  ])
  // One question says itself, with the number of its task.
  const one = decisionBoxOf(tasks, chats, [push, footer])
  const entry = one.find(({ task: t }) => t.workspace.id === main.workspace.id)
  expect(entry?.need).toBe('3 · Push the branch to GitHub?')
  // And with its name on the Board, where no task has a number.
  expect(entry?.named).toBe('Login screen: Push the branch to GitHub?')
})

/** The same task after its turn, as the engine says that it stands (`TaskState`). */
const over = (of: Task, state: Chat['state'], endedAt = 1): Task => {
  const lastTurn = { id: crypto.randomUUID(), chatId: of.chat.id, status: 'finished', endedAt } as Turn
  return { ...of, chat: { ...of.chat, status: 'finished', lastTurn, state } }
}

test('every task that needs the user is in the Decision Box, those that hold an agent up first', () => {
  const now = 100 * DAY
  const { main, api, other } = family()
  const pr = over(
    task('Footer', 'finished', 0),
    asking('**PR** သေးသေး ဖွင့်မလား? https://github.com/x/y/pull/3', now - MINUTE, 2),
  )
  const later = over(task('Colours', 'finished', 0), asking('Which green?', now - 1_000))
  const nothing = over(task('Icons', 'finished', 0), stands('done', { at: now }))
  const watched = over(task('Release', 'finished', 0), stands('watches', { waitsFor: 'pull', what: '#4 is open' }))
  // Its main chat is stopped and passes nothing on, so what this one asks the engine says of itself.
  const member = over(api, asking('Which table?', now - 2 * MINUTE))
  // A step that only the user can let it do, and one that Vecdo itself had to stop.
  const step = over(
    task('Deploy', 'finished', 0),
    stands('needs', { waitsFor: 'step', what: 'Waits for your yes', detail: 'Publish the page', at: now - 3 * MINUTE }),
  )
  const cut = over(
    task('Import', 'finished', 0),
    stands('needs', { waitsFor: 'you', what: 'At its limit, and does not go on by itself', at: 1 }),
  )
  const archived = over(task('Gone', 'finished', 0), asking('Merge it?', now))
  archived.workspace.archivedAt = now
  const tasks = [main, other, pr, later, nothing, watched, member, step, cut, archived]
  const chats = tasks.map(({ chat }) => chat)
  const box = decisionBoxOf(tasks, chats, [question(other, 'Fix the footer: may I?', 0)])
  expect(box.map(({ task: t, need, left }) => [t.chat.title, need, left])).toEqual([
    // What cannot go on is first, also when it is older.
    ['Fix the footer', 'Fix the footer: may I?', undefined],
    ['Import', 'At its limit, and does not go on by itself', undefined],
    ['Colours', 'Which green?', 1],
    // In one line of plain words.
    ['Footer', 'PR သေးသေး ဖွင့်မလား?', 2],
    ['API endpoints', 'Which table?', 1],
    ['Deploy', 'Publish the page', 1],
  ])
})

test('what holds nobody up is folded in the Decision Box once it is a week old, and still counted', () => {
  const now = 100 * DAY
  const asks = (title: string, days: number) =>
    over(task(title, 'finished', 0), asking(`${title}?`, now - days * DAY - 1))
  const [today, week, month] = [asks('Today', 0), asks('Week', 7), asks('Month', 30)]
  // It waits for an answer in the middle of its work: that never folds, however long it takes.
  const waits = task('Waits', 'waiting', now - 40 * DAY)
  const boxOf = (...tasks: Task[]) =>
    decisionBoxOf(
      tasks,
      tasks.map(({ chat }) => chat),
      [],
    )
  const names = (...tasks: Task[]) => {
    const { open, older } = foldedBox(boxOf(...tasks), now)
    return [open, older].map((some) => some.map(({ task: { chat } }) => chat.title))
  }
  expect(names(today, week, month, waits)).toEqual([
    ['Waits', 'Today'],
    ['Week', 'Month'],
  ])
  // So few fit without scrolling, so nothing of them is hidden.
  expect(names(week, month, waits)).toEqual([['Waits', 'Week', 'Month'], []])
  expect(names()).toEqual([[], []])
})

test('what the user skips in the card of an answer the engine hears of once it still waits for them', () => {
  const endedAt = 100 * MINUTE
  const asks = over(task('Footer', 'finished', 0), asking('Which green?', endedAt), endedAt).chat
  const kept = (more: Partial<Kept> = {}) => ({
    [`${asks.id}:12:agent`]: { answers: [], message: null, sent: true, at: endedAt + MINUTE, ...more },
  })
  const skipped = { chatId: asks.id, turnId: asks.lastTurn?.id, at: endedAt }
  expect(skippedHere(kept(), [asks])).toEqual([skipped])
  // Not one that they only began, one that went as a message, which closes the questions itself, nor one from before.
  expect(skippedHere(kept({ sent: false }), [asks])).toEqual([])
  expect(skippedHere(kept({ message: crypto.randomUUID() }), [asks])).toEqual([])
  expect(skippedHere(kept({ at: endedAt - 1 }), [asks])).toEqual([])
  // Nor once the engine knows it, nor while its agent works again.
  expect(skippedHere(kept(), [{ ...asks, state: stands('done') }])).toEqual([])
  expect(skippedHere(kept(), [{ ...asks, status: 'running' }])).toEqual([])
  expect(skippedHere(kept(), [{ ...asks, id: crypto.randomUUID() }])).toEqual([])

  // The card itself takes both as dealt with: answers that went, and things that were skipped.
  const isOver = (more: Partial<Kept>) => answeredSince(kept(more), asks.id, endedAt)
  expect(isOver({})).toBe(true)
  expect(isOver({ message: crypto.randomUUID() })).toBe(true)
  expect(isOver({ sent: false })).toBe(false)
  expect(isOver({ at: endedAt - 1 })).toBe(false)
  expect(answeredSince(kept(), crypto.randomUUID(), endedAt)).toBe(false)
})

const at = (seq: number, time: number, event: Record<string, unknown>) =>
  ({ seq, at: time, event }) as unknown as ChatEvent

test('what the tasks did comes into the main chat in the order it happened, with what waits numbered', () => {
  const { main, screen, tasks } = family()
  const chats = tasks.map(({ chat }) => chat)
  const members = membersOf(main.workspace.id, tasks, chats)
  const third = members[2]
  if (!third) throw new Error('No third task')
  const events = [
    at(1, 100, { type: 'turn.started', text: 'Build the login screen from the design' }),
    at(2, 110, { type: 'text.delta', text: 'Reading the design. ' }),
    at(3, 120, { type: 'tool.started', id: 't', kind: 'read', title: 'Read design.md' }),
    at(4, 130, { type: 'text.delta', text: 'The screen is done.\n\nTests pass.' }),
    at(5, 140, { type: 'turn.finished' }),
    at(6, 150, { type: 'turn.started', text: 'Make the button bigger' }),
    at(7, 155, { type: 'artifact', name: 'mockup', title: 'Login screen mock-up', kind: 'html' }),
    at(8, 160, { type: 'decision.asked', decisionId: 'd1', title: 'Use sessions?' }),
    at(9, 170, { type: 'decision.answered', decisionId: 'd1', answer: 'Sessions' }),
    at(10, 180, { type: 'decision.asked', decisionId: 'd2', title: 'Push the branch to GitHub?' }),
    at(11, 190, { type: 'turn.failed', reason: 'limit', message: 'Every account is at its limit' }),
  ]
  const lines = familyLines(third, events, new Map([['d2', 0]]))
  expect(lines.map(({ kind, at: time }) => [kind, time])).toEqual([
    ['said', 140],
    ['to', 150],
    ['artifact', 155],
    ['answered', 170],
    ['asked', 180],
    ['ended', 190],
  ])
  expect(lines[0]).toMatchObject({ member: 3, title: 'Login screen', text: 'The screen is done.\n\nTests pass.' })
  // What the agent said stays its answer when Vecdo checks and reviews it after, and its last answer when it fixes.
  const reviewed = (fix: string | null) =>
    familyLines(
      third,
      [
        at(1, 100, { type: 'turn.started', text: 'Build the login screen' }),
        at(2, 110, { type: 'text.delta', text: 'The screen is done.' }),
        at(3, 120, { type: 'check.started', name: 'test', command: 'pnpm test' }),
        at(4, 130, { type: 'check.finished', name: 'test', ok: true, seconds: 3, output: '' }),
        at(5, 140, { type: 'review.started', accountId: 'r', model: 'opus' }),
        at(6, 150, { type: 'review.finished', ok: fix === null, findings: fix === null ? '' : '- form.ts:4 is empty' }),
        ...(fix === null
          ? []
          : [
              at(7, 160, { type: 'text.delta', text: fix }),
              at(8, 170, { type: 'review.started', accountId: 'r', model: 'opus', fixes: true }),
              at(9, 180, { type: 'review.finished', ok: true, findings: '' }),
            ]),
        at(10, 190, { type: 'turn.finished' }),
      ],
      new Map(),
    ).map((line) => [line.kind, 'text' in line ? line.text : null])
  expect(reviewed(null)).toEqual([['said', 'The screen is done.']])
  expect(reviewed('Fixed the empty form.')).toEqual([['said', 'Fixed the empty form.']])
  expect(lines[3]).toMatchObject({ question: 'Use sessions?', answer: 'Sessions' })
  expect(lines[4]).toMatchObject({ question: 'Push the branch to GitHub?', order: 0 })
  expect(screen.chat.title).toBe('Login screen')

  // That a task went on because nobody answered is a line of Vecdo there too, and no message of the user.
  const wentOn = { asks: [{ text: 'Which green?', answer: 'Light' }], stays: [], minutes: 15 }
  const alone = [...events, at(12, 200, { type: 'turn.started', text: 'For the agent', byVecdo: true, wentOn })]
  expect(familyLines(third, alone, new Map()).at(-1)).toMatchObject({
    ...{ kind: 'letDo', text: 'Went on without you · Which green? → Light' },
  })

  // Among the blocks of the main chat by time, with the card of each split where it happened.
  const own: Block[] = [
    { type: 'user', key: '1', text: 'Add login, split it if you like', about: null, at: 50 },
    { type: 'text', key: '2', text: 'I split it into tasks.' },
    { type: 'text', key: '9', text: 'Waiting for them.' },
  ]
  const ownEvents = [
    at(1, 50, { type: 'turn.started', text: 'Add login' }),
    at(2, 60, { type: 'text.delta', text: 'I split it into tasks.' }),
    at(9, 175, { type: 'text.delta', text: 'Waiting for them.' }),
  ]
  const merged = withFamily(own, ownEvents, lines, [{ at: 90, members: [third] }])
  expect(merged.map((block) => (block.type === 'member' ? block.line.kind : block.type))).toEqual([
    'user',
    'text',
    'split',
    'said',
    'to',
    'artifact',
    'answered',
    'text',
    'asked',
    'ended',
  ])
  // The pages of the main chat and of its tasks, with how many times each was shown.
  const again = at(12, 200, { type: 'artifact', name: 'mockup', title: 'Mock-up 2', kind: 'html' })
  const pages = plansOf([
    { member: null, events: ownEvents },
    { member: third, events: [...events, again] },
  ])
  // With the project and the chat of the task that showed it, whose page it is: it may be of another project.
  expect(pages).toEqual([
    {
      ...{ name: 'mockup', title: 'Mock-up 2', kind: 'html', member: 3, version: 2, at: 200 },
      ...{ projectId: project.id, chatId: third.task.chat.id },
    },
  ])
})

test('what the last answer of a task leaves is over in its main chat too once the user marked that task as done', () => {
  const { main, tasks } = family()
  const chats = tasks.map(({ chat }) => chat)
  const [member] = membersOf(main.workspace.id, tasks, chats)
  if (!member) throw new Error('No task')
  const { task } = member
  const marked = { ...member, task: { ...task, chat: { ...task.chat, enough: { at: 400, left: [] } } } }
  const rests = {
    ...member,
    task: { ...task, chat: { ...task.chat, enough: { at: 400, left: [], now: true as const } } },
  }
  const events = [
    at(1, 100, { type: 'turn.started', text: 'Build the page' }),
    at(2, 110, { type: 'text.delta', text: 'The page is there. Which day?' }),
    at(3, 120, { type: 'turn.finished' }),
    at(4, 200, { type: 'turn.started', text: 'Monday' }),
    at(5, 210, { type: 'text.delta', text: 'It is Monday now. Which hour?' }),
    at(6, 220, { type: 'turn.finished' }),
  ]
  const overIn = (of: typeof member, more: ChatEvent[] = []) =>
    familyLines(of, [...events, ...more], new Map()).flatMap((line) =>
      line.kind === 'said' ? [line.over ?? null] : [],
    )
  expect(overIn(member)).toEqual([null, null])
  expect(overIn(marked)).toEqual([null, ['left', 'decide', 'running']])
  // Not where they only let it rest, nor once they wrote there what they want.
  expect(overIn(rests)).toEqual([null, null])
  expect(overIn(marked, [at(7, 500, { type: 'turn.started', text: 'At nine' })])).toEqual([null, null])
  // What it waited for ended with that, and stays so after an Undo.
  const cut = [
    at(7, 300, { type: 'turn.started', text: 'At nine' }),
    at(8, 310, { type: 'text.delta', text: 'It is built now.' }),
    at(9, 320, { type: 'turn.finished', cut: 'rests' }),
  ]
  expect(overIn(member, cut)).toEqual([null, null, ['running']])
})

test('a main chat shows what a task said also after the checks and the review of Vecdo, which come after its answer', () => {
  const { main, tasks } = family()
  const [member] = membersOf(
    main.workspace.id,
    tasks,
    tasks.map(({ chat }) => chat),
  )
  if (!member) throw new Error('No task')
  const said = (events: ChatEvent[]) =>
    familyLines(member, events, new Map()).flatMap((line) => (line.kind === 'said' ? [line.text] : []))
  const check = (seq: number, ok: boolean) => [
    at(seq, seq * 10, { type: 'check.started', name: 'test', command: 'pnpm test' }),
    at(seq + 1, seq * 10 + 5, { type: 'check.finished', name: 'test', ok, seconds: 1, output: ok ? '' : 'x' }),
  ]
  const review = (seq: number, ok: boolean, fixes = false) => [
    at(seq, seq * 10, {
      ...{ type: 'review.started', accountId: crypto.randomUUID(), model: 'echo' },
      ...(fixes ? { fixes } : {}),
    }),
    at(seq + 1, seq * 10 + 5, { type: 'review.finished', ok, findings: ok ? '' : '- A problem' }),
  ]
  // The checks pass and the review finds nothing: the answer before them is what the task said.
  expect(
    said([
      at(1, 10, { type: 'turn.started', text: 'Plan it' }),
      at(2, 20, { type: 'tool.started', id: 'a', kind: 'edit', title: 'plan.md' }),
      at(3, 30, { type: 'text.delta', text: 'The plan is written.' }),
      ...check(4, true),
      ...review(6, true),
      at(8, 80, { type: 'turn.finished' }),
    ]),
  ).toEqual(['The plan is written.'])
  // A check fails and the agent answers again, with or without a tool between: its last answer, never both run together.
  expect(
    said([
      at(1, 10, { type: 'turn.started', text: 'Plan it' }),
      at(2, 20, { type: 'text.delta', text: 'The plan is written.' }),
      ...check(3, false),
      at(5, 50, { type: 'notice', text: 'A check failed (test), so the agent fixes it.' }),
      at(6, 60, { type: 'text.delta', text: 'That check passes now.' }),
      ...check(7, true),
      at(9, 90, { type: 'turn.finished' }),
    ]),
  ).toEqual(['That check passes now.'])
  // The review finds a problem, and the agent fixes it without a word: what it said before still stands.
  expect(
    said([
      at(1, 10, { type: 'turn.started', text: 'Plan it' }),
      at(2, 20, { type: 'text.delta', text: 'The plan is written.' }),
      ...review(3, false),
      at(5, 50, { type: 'tool.started', id: 'fix', kind: 'edit', title: 'plan.md' }),
      ...review(6, true),
      at(8, 80, { type: 'turn.finished' }),
    ]),
  ).toEqual(['The plan is written.'])
  // The review of the second fix still finds a problem, so the agent says at the end what is left: that is its last
  // answer, not what it said of a fix. A report that could not be written leaves what it said of its last fix.
  const left = (report: string | null) =>
    said([
      at(1, 10, { type: 'turn.started', text: 'Plan it' }),
      at(2, 20, { type: 'text.delta', text: 'The plan is written.' }),
      ...review(3, false),
      at(5, 50, { type: 'notice', text: 'The agent works on what the review found.' }),
      at(6, 60, { type: 'tool.started', id: 'one', kind: 'edit', title: 'plan.md' }),
      at(7, 70, { type: 'text.delta', text: 'The first step is fixed.' }),
      ...review(8, false, true),
      at(10, 100, { type: 'notice', text: 'The agent works once more on what the review of its fixes found.' }),
      at(11, 110, { type: 'tool.started', id: 'two', kind: 'edit', title: 'plan.md' }),
      at(12, 120, { type: 'text.delta', text: 'It is fixed again.' }),
      ...check(13, true),
      ...review(15, false, true),
      ...(report === null
        ? [at(17, 170, { type: 'notice', text: 'The agent could not say what is left: no account is free' })]
        : [
            at(17, 170, { type: 'text.delta', text: 'Let me read it once more.' }),
            at(18, 180, { type: 'tool.started', id: 'look', kind: 'read', title: 'plan.md' }),
            at(19, 190, { type: 'text.delta', text: report }),
          ]),
      at(20, 200, { type: 'turn.finished' }),
    ])
  expect(left('The plan is written, and one problem is left: the last step has no owner.')).toEqual([
    'The plan is written, and one problem is left: the last step has no owner.',
  ])
  expect(left(null)).toEqual(['It is fixed again.'])
  // A question about work that the user had paused is only answered: the answer is told, and not once more that it rests.
  const rests = familyLines(
    member,
    [
      at(1, 10, { type: 'turn.started', text: 'Plan it' }),
      at(2, 20, { type: 'text.delta', text: 'I begin.' }),
      at(3, 30, { type: 'turn.paused', by: 'user', kept: 0 }),
      at(4, 40, { type: 'turn.started', text: 'What did you change?' }),
      at(5, 50, { type: 'text.delta', text: 'Only the plan.' }),
      at(6, 60, { type: 'turn.paused', by: 'user', kept: 0, still: 'paused' }),
    ],
    new Map(),
  )
  expect(rests.map((line) => [line.kind, 'text' in line ? line.text : ''])).toEqual([
    ['ended', ''],
    ['to', 'What did you change?'],
    ['said', 'Only the plan.'],
  ])
  // What it wrote before it did something is no answer, and each turn has its own.
  expect(
    said([
      at(1, 10, { type: 'turn.started', text: 'Plan it' }),
      at(2, 20, { type: 'text.delta', text: 'The plan is written.' }),
      at(3, 30, { type: 'turn.finished' }),
      at(4, 40, { type: 'turn.started', text: 'Check it once more' }),
      at(5, 50, { type: 'text.delta', text: 'Let me look.' }),
      at(6, 60, { type: 'tool.started', id: 'b', kind: 'read', title: 'plan.md' }),
      ...check(7, true),
      at(9, 90, { type: 'turn.finished' }),
    ]),
  ).toEqual(['The plan is written.'])
})

test('the tasks a main chat split off at about one time are one card, those of later another one', () => {
  const { main, tasks } = family()
  const members = membersOf(
    main.workspace.id,
    tasks,
    tasks.map(({ chat }) => chat),
  )
  expect(splitsOf(members).map((split) => split.members.map(({ number }) => number))).toEqual([[1, 2], [3]])
})
