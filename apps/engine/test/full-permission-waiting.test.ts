import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { type Decision, PERMISSION } from '@vecdo/protocol'
import { expect, onTestFinished, test, vi } from 'vitest'
import { echoAdapter } from '../src/adapters/echo.ts'
import { startEngine } from '../src/engine.ts'
import { DECIDE_NOW } from '../src/instructions.ts'
import {
  addAccount,
  collect,
  connect,
  isEnd,
  memorySecrets,
  newChat,
  temporaryFolder,
  textOf,
  timeLeft,
  withServer,
} from './helpers.ts'

// What waits for the user already when they turn full permission on, as the owner decided on 2026-12-25. They do it
// because tasks stand still for hours, so what stands still then goes on too: judged by the same table as what comes
// later (full-permission.ts), never as an answer of the user. And no question about the work holds a task up for good.

const NOTES = [process.execPath, fileURLToPath(new URL('fakes/notes-mcp.mjs', import.meta.url)), 'stdio']
const left = timeLeft()
const PATIENTLY = {
  interval: 20,
  get timeout() {
    return left()
  },
}

/** An engine with the echo agent, with a guard that lets everything pass, and no minimum guard. */
async function setup({ minuteMs }: { minuteMs?: number } = {}) {
  const echo = echoAdapter({ delayMs: 0 })
  const engine = await startEngine(
    join(temporaryFolder(), 'data'),
    { echo, claude: echo, codex: echo, antigravity: echo },
    { secrets: memorySecrets(), guard: (command) => command, minuteMs, vecdoBot: { minimum: () => false } },
  )
  onTestFinished(() => engine.close())
  const client = await connect(engine)
  const accountId = await addAccount(client, 'echo')
  const waiting = () => client.request('decision.list', { status: 'waiting' })
  /** A task in a project of its own, whose agent gets what `does` says and waits for the user at it. */
  const task = async () => {
    const { chat, project } = await newChat(client, withServer())
    const events = await collect(client, chat.id)
    const starts = (text: string) =>
      client.request('turn.start', { id: randomUUID(), chatId: chat.id, accountId, model: 'echo', text })
    /** What its last answer says, once `turns` have ended. */
    const said = async (turns = 1) => {
      await vi.waitFor(() => expect(events.filter(isEnd)).toHaveLength(turns), PATIENTLY)
      const before = events.filter(isEnd).at(-2)?.seq ?? 0
      return textOf(events.filter(({ seq }) => seq > before))
    }
    const asks = async (text: string): Promise<Decision> => {
      await starts(text)
      return vi.waitFor(async () => {
        const mine = (await waiting()).find(({ chatId }) => chatId === chat.id)
        if (!mine) throw new Error('Nothing asked yet')
        return mine
      }, PATIENTLY)
    }
    return { id: chat.id, project, events, starts, asks, said }
  }
  const settings = () => client.request('settings.get', {})
  /** What was left out, in its order, and that nothing stands on a list of the user. */
  const leftOut = async () => {
    expect((await client.request('bot.get', {})).board?.aside).toEqual([])
    const all = await client.request('decision.list', {})
    return all.filter(({ aside }) => aside?.state === 'left').map(({ detail }) => detail)
  }
  return { client, task, waiting, settings, leftOut }
}

test('what waits goes on when the user turns full permission on: it runs, or it is left out', async () => {
  const { client, task, waiting, settings, leftOut } = await setup()
  const { askBefore } = await settings()
  await client.request('settings.set', { askBefore: { ...askBefore, unread: true } })
  await client.request('mcp.add', { id: randomUUID(), name: 'notes', command: NOTES })
  const [script, notes, merge, outside, keeps] = [await task(), await task(), await task(), await task(), await task()]
  const [kept, ...asked] = await Promise.all([
    keeps.asks('run gh pr merge 7 --squash'),
    script.asks('run ./build.sh'),
    notes.asks('tool notes__add_note {"text": "Ship on Friday"}'),
    merge.asks('run gh pr merge 12 --squash'),
    outside.asks('tool run_outside_guard {"command": "brew install jq", "why": "It needs the program"}'),
  ])
  // One project keeps asking, whatever the others do.
  await client.request('project.fullPermission', { project: keeps.project.id, on: false })
  expect(await waiting()).toHaveLength(5)

  await client.request('settings.set', { fullPermission: true })
  expect(await script.said()).toBe('I would run it now: ./build.sh')
  expect(await notes.said()).toBe('Done')
  expect(await merge.said()).toContain('This has not been done, and it is left out')
  expect(await outside.said()).toContain('This has not been done, and it is left out')
  expect((await waiting()).map(({ id }) => id)).toEqual([kept.id])
  // What waited was taken back: nobody answered it, so nothing learns from it, and it is no "Allow" of the user.
  const all = await client.request('decision.list', {})
  expect(asked.map(({ id }) => all.find((one) => one.id === id)?.status)).toEqual(Array(4).fill('dropped'))
  // What ran is in the log, and what is theirs was left out, like when it comes later.
  const { passed } = await client.request('passed.list', {})
  expect(passed.map(({ title, by }) => [title, by])).toEqual(
    expect.arrayContaining([
      ['Run a script that Vecdo cannot read first?', 'fullPermission'],
      ['Use add_note of notes', 'fullPermission'],
    ]),
  )
  expect(passed).toHaveLength(2)
  expect((await leftOut()).sort()).toEqual(['brew install jq', 'gh pr merge 12 --squash'])

  // As in the settings, for this project too.
  await client.request('project.fullPermission', { project: keeps.project.id, on: null })
  expect(await keeps.said()).toContain('This has not been done, and it is left out')
  expect(await waiting()).toEqual([])
}, 90_000)

test('turned off, everything is asked as before, and what waits stays', async () => {
  const { client, task, waiting } = await setup()
  await client.request('settings.set', { fullPermission: true })
  await client.request('settings.set', { fullPermission: false })
  const shop = await task()
  const merge = await shop.asks('run gh pr merge 12 --squash')
  // Whatever else is set, only turning it on takes back what waits.
  await client.request('settings.set', { fullPermission: false, answerAfter: 60 })
  await client.request('project.fullPermission', { project: shop.project.id, on: null })
  expect((await waiting()).map(({ id }) => id)).toEqual([merge.id])
  await client.request('decision.answer', { id: merge.id, answer: PERMISSION.once })
  expect(await shop.said()).toBe('I would run it now: gh pr merge 12 --squash')
}, 60_000)

test('a question goes on after its time, also where its agent recommends nothing, and only with full permission', async () => {
  const { client, task, waiting } = await setup({ minuteMs: 100 })
  const shop = await task()
  await client.request('settings.set', { answerAfter: 1 })
  // Without full permission it waits for the user, whatever the time is.
  const font = await shop.asks('ask Which font? | Inter | Geist')
  await new Promise((resolve) => setTimeout(resolve, 400))
  expect(await waiting()).toHaveLength(1)

  // It waited before, and its time begins now.
  await client.request('settings.set', { fullPermission: true })
  expect(await shop.said()).toBe(`You said: ${DECIDE_NOW}`)
  const all = await client.request('decision.list', {})
  expect(all.find(({ id }) => id === font.id)).toMatchObject({ status: 'answered', byVecdo: true })
  const answered = shop.events.flatMap(({ event }) => (event.type === 'decision.answered' ? [event] : []))
  expect(answered).toEqual([expect.objectContaining({ decisionId: font.id, instead: 'late' })])
  // The answer says already that nobody answered, so no notice says it once more.
  const notices = () => shop.events.flatMap(({ event }) => (event.type === 'notice' ? [event.text] : []))
  expect(notices()).toEqual([])

  // Turned off, a question like it waits again.
  await client.request('settings.set', { fullPermission: false })
  const size = await shop.asks('ask Which size? | Small | Large')
  await client.request('decision.answer', { id: size.id, answer: 'Large' })
  expect(await shop.said(2)).toBe('You said: Large')
}, 60_000)

test('a question waits for the user again when the time went that came with full permission', async () => {
  const { client, task, waiting } = await setup({ minuteMs: 100 })
  const shop = await task()
  await client.request('permission.begin', { answerAfter: 12 })
  await shop.asks('ask Which colour? | Teal (Recommended) | Red')
  await client.request('settings.set', { fullPermission: false })
  await new Promise((resolve) => setTimeout(resolve, 1_600))
  expect(await waiting()).toHaveLength(1)
}, 60_000)

test('a question that waits already takes the time that the user sets now', async () => {
  const { client, task } = await setup({ minuteMs: 100 })
  const shop = await task()
  await client.request('settings.set', { answerAfter: 600 })
  await shop.asks('ask Which colour? | Teal (Recommended) | Red')
  await client.request('settings.set', { answerAfter: 1 })
  expect(await shop.said()).toBe(
    'You said: Nobody answered in time, so Vecdo went on with the option you recommended: Teal (Recommended)',
  )
  const notices = shop.events.flatMap(({ event }) => (event.type === 'notice' ? [event.text] : []))
  expect(notices).toEqual([
    'Nobody answered in 1 minute, so the agent goes on with what it recommended: Teal (Recommended)',
  ])
}, 60_000)

test('a command that was left out shows as that in its chat, and not as one that failed', async () => {
  const { client, task } = await setup()
  const shop = await task()
  const steps = () => shop.events.flatMap(({ event }) => (event.type === 'tool.finished' ? [event] : []))
  // The user said no to this one: somebody decided it.
  const merge = await shop.asks('run gh pr merge 12 --squash')
  await client.request('decision.answer', { id: merge.id, answer: PERMISSION.no })
  await shop.said()
  expect(steps()).toEqual([{ type: 'tool.finished', id: expect.any(String), ok: false }])

  await client.request('settings.set', { fullPermission: true })
  await shop.starts('run gh pr merge 12 --squash')
  await shop.said(2)
  await shop.starts('run git push origin main')
  expect(await shop.said(3)).toContain('Push only the branch of this task')
  await shop.starts('run ./build.sh')
  await shop.said(4)
  expect(steps().slice(1)).toEqual([
    { type: 'tool.finished', id: expect.any(String), ok: false, instead: 'left' },
    { type: 'tool.finished', id: expect.any(String), ok: false, instead: 'way' },
    { type: 'tool.finished', id: expect.any(String), ok: true },
  ])
}, 60_000)
