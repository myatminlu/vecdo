import type { Chat } from '@vecdo/protocol'
import { expect, test, vi } from 'vitest'
import { EndedPulls } from '../src/ended-pulls.ts'
import type { PullRequest } from '../src/github.ts'
import { DAY, FINISHED, HOUR, MINUTE, REPO, setup as world } from './states-setup.ts'

// What became of the pull requests that ended, for the chats that still link to them (ended-pulls.ts): known for good, also
// of tasks that were put away before Vecdo heard of it, and asked for so seldom that GitHub does not notice.

const urlOf = (number: number) => `https://github.com/${REPO}/pull/${number}`

function setup() {
  const made = world()
  const { store, clock, github, task, turn } = made
  /** The pull requests that GitHub has, by the branch or the number with which somebody asks for one. */
  const there = new Map<string | number, Partial<PullRequest>>()
  const asked: (string | number)[] = []
  /** The repositories of the other projects. `null`: the folder of the project is not there. */
  const repositories = new Map<string, string | null>()
  /** Those for which GitHub gives no answer. */
  const gone = new Set<string>()
  const open = () =>
    new EndedPulls({
      store,
      pulls: {
        known: () => ({ list: github.list, silent: github.silent }),
        of: (id) => github.list.filter(({ workspaceId }) => workspaceId === id),
      },
      github: {
        pullRequestOf: async (repository, which) => {
          asked.push(which)
          if (gone.has(repository)) throw new Error('Could not resolve to a Repository')
          const found = there.get(`${repository}#${which}`) ?? there.get(which)
          return found ? ({ title: 'It', headRefName: which, isCrossRepository: false, ...found } as PullRequest) : null
        },
      },
      origin: async (id) => {
        const repository = repositories.has(id) ? repositories.get(id) : REPO
        return repository ? `https://github.com/${repository}.git` : null
      },
    })
  /** One round, some minutes after the one before, and which it asked for. */
  const look = async (ended: EndedPulls, after = 5 * MINUTE) => {
    clock.now += after
    asked.length = 0
    await ended.look(clock.now)
    return [...asked]
  }
  /** What a client gets with the chat of a task. */
  const shown = (chatId: string, ended: EndedPulls) =>
    made
      .states({ ended })
      .withState(made.chat(chatId))
      .pulls?.map(({ number, is }) => `#${number} ${is}`)
  /** A task that was put away, whose branch had this pull request, if any. */
  const old = (name: string, pull?: Partial<PullRequest> & { number: number }, projectId?: string) => {
    const { workspaceId, chatId } = task(name, projectId ? { projectId } : {})
    turn(chatId, FINISHED)
    const { branch } = store.archiveWorkspace(workspaceId, clock.now)
    if (pull) there.set(branch, { url: urlOf(pull.number), ...pull })
    return { chatId, branch }
  }
  return { ...made, there, repositories, gone, open, look, shown, old }
}

test('one that was merged or closed is known for good, also once nothing else knows it any more', async () => {
  const { store, clock, github, did, pull, open, look, shown, states, chat } = setup()
  const { workspaceId, chatId } = did('Shop', FINISHED)
  const writes = vi.spyOn(store, 'setEndedPulls')
  const ended = open()
  pull(workspaceId, 12, 'running')
  await look(ended)
  expect([shown(chatId, ended), writes.mock.calls.length]).toEqual([['#12 running'], 0])
  const at = clock.now
  pull(workspaceId, 12, 'merged', { title: 'Search' })
  pull(workspaceId, 11, 'closed')
  await look(ended)
  store.archiveWorkspace(workspaceId, clock.now)
  // Two weeks later the engine forgets all that it knew of it.
  github.list = []
  for (const after of [15 * DAY, 5 * MINUTE, DAY]) expect(await look(ended, after)).toEqual([])
  expect(writes).toHaveBeenCalledTimes(1)
  const again = open()
  expect(states({ ended: again }).withState(chat(chatId)).pulls).toEqual([
    { number: 12, url: urlOf(12), title: 'Search', is: 'merged', at },
    { number: 11, url: urlOf(11), title: 'It', is: 'closed', at },
  ])
  // Its task is deleted, and with it all that its chats say.
  store.deleteWorkspace(workspaceId)
  pull(did('Other', FINISHED).workspaceId, 13, 'merged')
  await look(again)
  expect(Object.values(store.getEndedPulls()).flat()).toMatchObject([{ number: 13 }])
})

test('what GitHub said last counts, of one that was opened again and of one whose task was put away while it was open', async () => {
  const { store, clock, did, pull, there, open, look, shown } = setup()
  const { workspaceId, chatId } = did('Shop', FINISHED)
  const ended = open()
  pull(workspaceId, 12, 'closed')
  await look(ended)
  clock.now += MINUTE
  pull(workspaceId, 12, 'green')
  expect(shown(chatId, ended)).toEqual(['#12 green'])
  store.archiveWorkspace(workspaceId, clock.now)
  // Nobody looks at the pull requests of such a task any more. This one was merged a moment after that, and the clock of
  // GitHub is a little behind.
  there.set(12, { number: 12, url: urlOf(12), state: 'MERGED', endedAt: clock.now - MINUTE })
  expect(await look(ended)).toEqual([12])
  expect(shown(chatId, ended)).toEqual(['#12 merged'])
  expect(await look(ended, DAY)).toEqual([])
})

test('of two in two repositories with the same number, each is asked for in its own', async () => {
  const { store, clock, github, did, pull, there, open, look, shown } = setup()
  const { workspaceId, chatId } = did('Shop', FINISHED)
  const ended = open()
  const own = pull(workspaceId, 12, 'green')
  const api = { ...own, repo: 'acme/api', url: 'https://github.com/acme/api/pull/12' }
  github.list = [{ ...own, repo: REPO }, api]
  await look(ended)
  store.archiveWorkspace(workspaceId, clock.now)
  there.set(`${REPO}#12`, { number: 12, url: urlOf(12), state: 'MERGED', endedAt: clock.now })
  there.set('acme/api#12', { number: 12, url: api.url, state: 'CLOSED', endedAt: clock.now })
  await look(ended)
  expect(shown(chatId, ended)?.toSorted()).toEqual(['#12 closed', '#12 merged'])
})

test('those of tasks that were put away before are asked for once each, the last ones first, a few in a round', async () => {
  const { github, open, look, shown, old } = setup()
  const tasks = Array.from({ length: 13 }, (_, n) => {
    if (n === 12) return old('Without one')
    return old(`Task ${n}`, { number: n + 1, state: n === 3 ? 'CLOSED' : 'MERGED', endedAt: 1_000 })
  })
  const newest = tasks.map(({ branch }) => branch).toReversed()
  const ended = open()
  // While GitHub gives no answer nobody asks it for these.
  github.silent = 1
  expect(await look(ended)).toEqual([])
  github.silent = null
  expect(await look(ended)).toEqual(newest.slice(0, 10))
  expect(await look(ended)).toEqual(newest.slice(10))
  expect(tasks.map(({ chatId }) => shown(chatId, ended)?.join())).toEqual([
    ...['#1 merged', '#2 merged', '#3 merged', '#4 closed'],
    ...Array.from({ length: 8 }, (_, n) => `#${n + 5} merged`),
    undefined,
  ])
  // Never again, also not the one without any, nor after a restart.
  for (const known of [ended, open()]) expect(await look(known, 7 * HOUR)).toEqual([])
})

test('one that is still open, or of which nobody gives an answer, is asked for again after some hours', async () => {
  const { there, repositories, gone, project, open, look, shown, old } = setup()
  const [api, web] = [project('api'), project('web')]
  repositories.set(api, 'me/api')
  repositories.set(web, null)
  gone.add('me/api')
  const isOpen = old('Open', { number: 5, state: 'OPEN' })
  const [first, second, third] = [api, api, web].map((projectId, n) => old(`Task ${n}`, undefined, projectId).branch)
  const ended = open()
  // The other task of a repository that gives no answer waits with it, and without a folder there is nothing to ask.
  expect(await look(ended)).toEqual([second, isOpen.branch])
  expect(await look(ended, 5 * HOUR)).toEqual([])
  repositories.set(web, 'me/web')
  gone.clear()
  there.set(isOpen.branch, { number: 5, url: urlOf(5), state: 'MERGED', endedAt: 1_000 })
  expect((await look(ended, HOUR)).toSorted()).toEqual([first, second, third, isOpen.branch].toSorted())
  expect(shown(isOpen.chatId, ended)).toEqual(['#5 merged'])
  expect(await look(ended, DAY)).toEqual([])
})

test('one of a fork, or of a branch with another name, is not the one of a task', async () => {
  const { open, look, shown, old } = setup()
  const pull = { number: 5, state: 'MERGED', endedAt: 1_000 } as const
  const tasks = [old('Fork', { ...pull, isCrossRepository: true }), old('Other', { ...pull, headRefName: 'main' })]
  const ended = open()
  expect(await look(ended)).toHaveLength(2)
  expect(tasks.map(({ chatId }) => shown(chatId, ended))).toEqual([undefined, undefined])
})

test('once the engine ends, what GitHub still says is not written, and is asked for again after the start', async () => {
  const { store, open, look, shown, old } = setup()
  const { chatId, branch } = old('Shop', { number: 5, state: 'MERGED', endedAt: 1_000 })
  old('Another', { number: 6, state: 'MERGED', endedAt: 1_000 })
  const ended = open()
  const writes = vi.spyOn(store, 'setEndedPulls')
  const looking = look(ended)
  ended.close()
  // One was asked for already, and none after that.
  expect([(await looking).length, writes.mock.calls.length]).toEqual([1, 0])
  const next = open()
  expect(await look(next)).toContain(branch)
  expect(shown(chatId, next)).toEqual(['#5 merged'])
})

test('clients hear what became of one also when its task was put away, once', async () => {
  const { store, clock, did, pull, there, open, look, states } = setup()
  const { workspaceId } = did('Shop', FINISHED)
  const none = did('None', FINISHED)
  pull(workspaceId, 12, 'green')
  const ended = open()
  const made = states({ ended })
  const heard: string[] = []
  made.begin()
  made.onChange(({ title, state, pulls }: Chat) => {
    heard.push(`${title} ${state?.is} ${pulls?.map(({ number, is }) => `#${number} ${is}`)}`)
  })
  for (const id of [workspaceId, none.workspaceId]) store.archiveWorkspace(id, clock.now)
  made.look()
  there.set(12, { number: 12, url: urlOf(12), state: 'MERGED', endedAt: clock.now })
  await look(ended)
  made.look()
  made.look()
  expect(heard).toEqual(['Shop undefined #12 green', 'Shop undefined #12 merged'])
})
