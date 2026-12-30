import type { Chat, ChatEvent, Decision, Project, Workspace } from '@vecdo/protocol'
import { expect, test } from 'vitest'
import { decisionBoxOf, familyQuestions, membersOf } from '../src/renderer/shell/lead.ts'
import { sidebarProjects, type Task } from '../src/renderer/shell/plan.ts'
import { familyLines, plansOf, splitsOf, withFamily } from '../src/renderer/task/family.ts'
import { answeredSince } from '../src/renderer/task/left-answers.ts'
import type { Block } from '../src/renderer/task/transcript.ts'

// A main chat manages the tasks it split off: they sit under it, its Decision Box entry stands for all of them, their
// questions wait in it in the order they were asked, and their lines come into it in the order they happened.

const MINUTE = 60_000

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
  expect(one.find(({ task: t }) => t.workspace.id === main.workspace.id)?.need).toBe('3 · Push the branch to GitHub?')
})

/** The same task, whose last answer ended at `endedAt` with these points for the user. */
function leaving(of: Task, endedAt: number, items: unknown[]): Task {
  const status = JSON.stringify({ done: { title: 'Done', items: ['Built'] }, decide: { title: 'Yours', items } })
  const lastTurn = {
    ...{ id: crypto.randomUUID(), chatId: of.chat.id, status: 'finished', endedAt },
    result: `It is built.\n\n\`\`\`vecdo-status\n${status}\n\`\`\``,
  } as unknown as NonNullable<Chat['lastTurn']>
  return { ...of, chat: { ...of.chat, status: 'finished', lastTurn } }
}

test('what a finished task left to the user waits in the Decision Box until it is answered, skipped or old', () => {
  const now = 100 * 24 * 60 * MINUTE
  const { main, api, other } = family()
  const pr = leaving(task('Footer', 'finished', 0), now - MINUTE, [
    { text: '**PR** သေးသေး ဖွင့်မလား? https://github.com/x/y/pull/3', options: ['Yes', 'No'] },
    'Sign in to Figma',
  ])
  const later = leaving(task('Colours', 'finished', 0), now - 1_000, ['Which green?'])
  const nothing = leaving(task('Icons', 'finished', 0), now - MINUTE, [])
  const old = leaving(task('Old', 'finished', 0), now - 15 * 24 * 60 * MINUTE, ['Merge it?'])
  // Its main chat reads its answer and passes on what the user has to decide.
  const member = leaving({ ...api, chat: { ...api.chat } }, now - MINUTE, ['Which table?'])
  const archived = leaving(task('Gone', 'finished', 0), now - MINUTE, ['Merge it?'])
  archived.workspace.archivedAt = now
  const again = { ...later, chat: { ...later.chat, id: crypto.randomUUID(), status: 'running' as const } }
  const tasks = [main, other, pr, later, nothing, old, member, archived, again]
  const chats = tasks.map(({ chat }) => chat)
  const box = (dealtWith?: (chat: Chat) => boolean) =>
    decisionBoxOf(tasks, chats, [question(other, 'Fix the footer: may I?', 0)], dealtWith, now).map(
      ({ task: t, need, left }) => [t.chat.title, need, left],
    )
  // The question that holds an agent up is first, also when it is older.
  expect(box()).toEqual([
    ['Fix the footer', 'Fix the footer: may I?', undefined],
    ['Colours', 'Which green?', 1],
    // Its other point is only told: it has no choice and asks nothing (asks.ts).
    ['Footer', 'PR သေးသေး ဖွင့်မလား?', 1],
  ])
  expect(box(({ id }) => id === later.chat.id).map(([title]) => title)).toEqual(['Fix the footer', 'Footer'])
  // The user wrote while it worked, and it answered again: only what the last answer leaves is left.
  const twice = leaving(task('Twice', 'finished', 0), now, ['Which blue?'])
  const last = twice.chat.lastTurn as NonNullable<Chat['lastTurn']>
  const before = later.chat.lastTurn?.result
  twice.chat.lastTurn = { ...last, result: `${before}\n\n${last.result}` }
  expect(decisionBoxOf([twice], [twice.chat], [], undefined, now).map(({ need }) => need)).toEqual(['Which blue?'])
  // Answers that went, or things that were skipped, after the answer ended close it; answers begun do not.
  const { id } = pr.chat
  const kept = (sent: boolean, at: number) => ({ [`${id}:12:agent`]: { answers: [], message: null, sent, at } })
  expect(answeredSince(kept(true, now), id, now - MINUTE)).toBe(true)
  expect(answeredSince(kept(false, now), id, now - MINUTE)).toBe(false)
  expect(answeredSince(kept(true, now - 2 * MINUTE), id, now - MINUTE)).toBe(false)
  expect(answeredSince(kept(true, now), crypto.randomUUID(), now - MINUTE)).toBe(false)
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
