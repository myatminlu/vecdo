import type { EngineClient } from '@vecdo/client'
import { STATUS_FENCE, stateOf } from '@vecdo/protocol'
import { expect, onTestFinished, test, vi } from 'vitest'
import { connect } from '../../engine/test/helpers.ts'
import { answers, shop as shopWith } from '../../engine/test/merges-setup.ts'
import { setup as engineWith, hands, PATIENTLY } from '../../engine/test/vecdo-bot-setup.ts'
import { sideOf, withoutBot } from '../src/renderer/bot/plan.ts'
import { stillFinished } from '../src/renderer/shell/clean-up-plan.ts'
import { boxOf } from '../src/renderer/shell/lead.ts'
import { DEFAULT_VIEW, taskGroups, tasksOf } from '../src/renderer/shell/plan.ts'
import { EngineState } from '../src/renderer/state/engine-state.ts'
import { listsOf } from '../src/renderer/state/same.ts'

// What the owner saw on 2026-12-30: tasks that still asked them something stood under "Done" with a check, while the
// Decision Box said 0, and one of them asked to merge a pull request that had gone in already. Here an engine runs, and the
// app is what follows it: how the tasks stand comes from the one, and where they are shown from the other.

/** An answer that asks these at its end. */
const asking = (...items: { text: string; options: string[] }[]) =>
  answers(`Built.\n\n\`\`\`${STATUS_FENCE}\n${JSON.stringify({ decide: { items } })}\n\`\`\``)

/** The lists of a window of the app on this engine, as they are at the moment. */
async function windowOn(client: EngineClient) {
  const state = new EngineState(client)
  onTestFinished(() => state.stop())
  await state.start()
  const lists = () => {
    const data = withoutBot(state.get())
    return listsOf(undefined, data, tasksOf(data.workspaces, data.chats), sideOf(state.get(), false))
  }
  return {
    /** The Decision Box: which tasks, and what each needs. */
    box: () => boxOf(lists().sidebar, lists().tasks).map(({ task: { chat }, need }) => [chat.title, need]),
    /** The tasks under the heading "Done". */
    done: () =>
      taskGroups(lists().tasks, { ...DEFAULT_VIEW, group: 'status' })
        .filter(({ name }) => name === 'Done')
        .flatMap(({ tasks }) => tasks.map(({ chat }) => chat.title))
        .toSorted(),
    /** Those that "N finished tasks · Clean up…" counts, of all that git and the folders let go. */
    finished: () => {
      const { workspaces, chats } = withoutBot(state.get())
      const all = workspaces.map(({ id }) => id)
      const names = new Map(chats.map((chat) => [chat.workspaceId, chat.title]))
      return stillFinished(all, workspaces, chats)
        .map((id) => names.get(id))
        .toSorted()
    },
  }
}

test('the first screenshot: a task that asks to merge is in the Decision Box, and under "Done" once GitHub merged it', async () => {
  const { client, own, plan, has, github, startOwn } = await shopWith({ delays: { pullsMs: 40 } })
  const window = await windowOn(client())
  const ask = 'Merge PR #12 (Shop) into main? CI is green.'
  plan.tasks.set('Ship', asking({ text: ask, options: ['Merge', 'Not yet'] }))
  await startOwn(own.id, 'Ship it')
  await has('Shop', 'finished')
  await vi.waitFor(() => expect(window.box()).toEqual([['Shop', ask]]), PATIENTLY)
  expect([window.done(), window.finished()]).toEqual([[], []])

  // Somebody merges it on GitHub. Nobody writes in the task, nor presses anything in the app.
  github({ pr: { state: 'MERGED', mergedAt: new Date(Date.now()).toISOString() } })
  await vi.waitFor(() => expect(window.box()).toEqual([]), PATIENTLY)
  expect([window.done(), window.finished()]).toEqual([['Shop'], ['Shop']])
})

test('the second screenshot: a main chat that leaves a choice to them is in the Decision Box of every window, until it is put away', async () => {
  const world = await engineWith({ answers: true })
  await hands(world).handEverything(true)
  const windows = [await windowOn(world.client()), await windowOn(await connect(world.engine()))]
  world.plan.tasks.set('Plan', asking({ text: 'Which runner?', options: ['Vitest', 'Jest', 'Neither'] }))
  const main = await world.task('Main', 'Plan it')
  await world.has('Main', 'finished')
  await world.task('Part', 'Hello', { leadChatId: main.id })
  await world.has('Part', 'finished')
  for (const window of windows) {
    await vi.waitFor(() => {
      expect(window.box()).toEqual([['Main', 'Which runner?']])
      expect(window.done()).toEqual(['Part'])
    }, PATIENTLY)
    expect(window.finished()).toEqual(['Part'])
  }

  // Put away in one of them, it is gone in both, and nothing in the task is open any more. While the main chat hears how
  // its task went, it works and asks nothing, so whoever presses it in that moment is told to look again.
  await vi.waitFor(async () => {
    const chat = await world.chatNamed('Main')
    const at = chat && stateOf(chat).asks?.at
    await world.client().request('bot.dropLeft', { chatId: main.id, at: at ?? 0 })
  }, PATIENTLY)
  for (const window of windows)
    await vi.waitFor(() => expect([window.box(), window.done()]).toEqual([[], ['Main', 'Part']]), PATIENTLY)
})
