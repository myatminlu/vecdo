import { randomUUID } from 'node:crypto'
import { appendFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { CONTINUE, type TurnEvent } from '@vecdo/protocol'
import { expect, test } from 'vitest'
import type { TurnBy } from '../src/store.ts'
import { type Left, leftWords, WorkLeft } from '../src/work-left.ts'
import { setup as folders, git, write } from './clean-up-setup.ts'
import { FINISHED, HOUR, MINUTE, setup } from './states-setup.ts'

// What of the work of a task did not go in, by git in its folders (`Workspaces.workLeft`) and by when somebody last asked
// for something there, for how one stands that was stopped or cut off, or whose pull request was closed (task-states.ts).

test('what did not go in is read from git, also where a closed pull request went in with another one', async () => {
  const { workspaces, addProject, make } = folders()
  const project = await addProject()
  const { workspace } = await make(project.id, 'Shop')
  const { id, path, branch } = workspace
  const commit = (name: string) => {
    write(join(path, name), `${name}\n`)
    git(path, 'add', '-A')
    git(path, 'commit', '--quiet', '-m', name)
    return git(path, 'rev-parse', 'HEAD')
  }
  const left = (merged: string[] = [], closed: string[] = []) => workspaces.workLeft(id, { merged, closed })
  const all = { commits: 0, files: 0, read: true }
  expect(await left()).toEqual(all)
  const first = commit('one.txt')
  expect([await left(), await left([], [first])]).toEqual([
    { ...all, commits: 1 },
    { ...all, commits: 1 },
  ])
  // After a squash the main branch has other commits. That these went in says the pull request, which git alone cannot see.
  expect(await left([first])).toEqual(all)
  const second = commit('two.txt')
  expect(await left([first])).toEqual({ ...all, commits: 1 })
  // What nobody committed, also where git was told not to look. What git ignores is no work.
  write(join(path, 'notes.txt'), 'Nobody has this\n')
  write(join(path, '.env'), 'OWN=1\n')
  appendFileSync(join(path, 'one.txt'), 'More\n')
  git(path, 'update-index', '--assume-unchanged', 'one.txt')
  expect(await left([first])).toEqual({ ...all, commits: 1, files: 2 })
  git(path, 'update-index', '--no-assume-unchanged', 'one.txt')
  git(path, 'checkout', '--quiet', '--', 'one.txt')
  git(path, 'clean', '--quiet', '--force', 'notes.txt')

  // Its agent went to another branch there: each commit of the two counts once.
  git(path, 'checkout', '--quiet', '-b', 'fix')
  const third = commit('three.txt')
  expect(await left([first])).toEqual({ ...all, commits: 2 })
  // Closed, and in the main branch through another one, which git proves.
  git(project.path, 'merge', '--quiet', '--no-ff', '-m', 'Both', branch)
  expect(await left([first], [second])).toEqual({ ...all, commits: 1 })
  git(project.path, 'merge', '--quiet', '--no-ff', '-m', 'The fix', 'fix')
  expect(await left([first], [second, third])).toEqual(all)
  // One whose commit is not on this computer may have anything in it.
  expect(await left([], ['1'.repeat(40)])).toEqual({ ...all, read: false })
})

test('a folder that cannot be read is never taken for one with nothing in it', async () => {
  const { workspaces, addProject, make } = folders()
  const { workspace } = await make((await addProject()).id, 'Shop')
  git(workspace.path, 'checkout', '--quiet', '--detach')
  expect(await workspaces.workLeft(workspace.id, { merged: [], closed: [] })).toMatchObject({ read: true })
  // Git on Windows hides this file, and nobody writes over a hidden one there.
  rmSync(join(workspace.path, '.git'))
  write(join(workspace.path, '.git'), 'gitdir: /nowhere\n')
  expect(await workspaces.workLeft(workspace.id, { merged: [], closed: [] })).toMatchObject({ read: false })
})

test('it is read once for each end and each state of its pull requests, and again only while something is left', async () => {
  const { clock, did, pull, turn, chat } = setup()
  const shop = did('Shop', FINISHED)
  const merged = pull(shop.workspaceId, 12, 'merged')
  const asked: string[] = []
  const now: { left: Omit<Left, 'asked'> | null } = { left: { commits: 0, files: 2, read: true } }
  let changes = 0
  const left = new WorkLeft({
    store: { askedLast: () => null },
    read: async (id, { merged, closed }) => {
      asked.push(`${id === shop.workspaceId} ${merged} ${closed}`)
      return now.left
    },
    changed: () => changes++,
    now: () => clock.now,
  })
  /** What is known at once, and what is when all was read for which that asked. */
  const look = async (pulls = [merged]) => {
    const known = left.of(chat(shop.chatId), pulls)
    await new Promise((done) => setTimeout(done, 5))
    return [known?.files, left.of(chat(shop.chatId), pulls)?.files]
  }
  expect(await look([])).toEqual([undefined, undefined])
  expect(await look([merged, pull(shop.workspaceId, 13, 'green')])).toEqual([undefined, undefined])
  expect([asked, changes]).toEqual([[], 0])
  expect(await look()).toEqual([undefined, 2])
  expect(await look()).toEqual([2, 2])
  expect([asked, changes]).toEqual([['true a '], 1])
  // It may have gone in since. Until that is read what was known counts, and the same once more is no news.
  clock.now += 6 * HOUR
  expect(await look()).toEqual([2, 2])
  expect([asked.length, changes]).toEqual([2, 1])
  clock.now += 6 * HOUR
  now.left = { commits: 0, files: 0, read: true }
  expect(await look()).toEqual([2, 0])
  expect([asked.length, changes]).toEqual([3, 2])
  // Then it is not read any more, until it did something again.
  clock.now += 24 * HOUR
  expect(await look()).toEqual([0, 0])
  expect(asked.length).toBe(3)
  turn(shop.chatId, FINISHED)
  expect(await look()).toEqual([undefined, 0])
  const closed = pull(shop.workspaceId, 12, 'closed', { sha: 'b' })
  expect(await look([closed])).toEqual([undefined, 0])
  expect(asked.slice(3)).toEqual(['true a ', 'true  b'])
  // The engine ends.
  now.left = null
  turn(shop.chatId, FINISHED)
  expect(await look([closed])).toEqual([undefined, undefined])
})

test('what somebody asked for after its work had gone in was not done, and going on with what was cut off is no such thing', async () => {
  const { store, clock, did, chat, accountId, pull } = setup()
  /** Whether something new was asked for in a task whose work had gone in, when a turn began there with this. */
  const asked = async (text: string, by: TurnBy, ...events: TurnEvent[]) => {
    const { chatId, workspaceId } = did('Shop', FINISHED)
    clock.now += MINUTE
    const merged = pull(workspaceId, 12, 'merged')
    clock.now += MINUTE
    const params = { id: randomUUID(), chatId, accountId, model: 'opus', text }
    const turn = store.startTurn(params as never, [], by)
    for (const event of [...events, { type: 'turn.stopped', by: 'user' } as const]) store.append(turn, event)
    const left = new WorkLeft({
      ...{ store, read: async () => ({ commits: 0, files: 0, read: true }), changed: () => {} },
      now: () => clock.now,
    })
    left.of(chat(chatId), [merged])
    await new Promise((done) => setTimeout(done, 5))
    return left.of(chat(chatId), [merged])?.asked
  }
  // The user or Vecdo has it go on with what was cut off, and Vecdo tells a main chat how its tasks went.
  expect(await asked(CONTINUE, 'user')).toBe(false)
  expect(await asked('Go on', 'resume')).toBe(false)
  expect(await asked('One of its tasks finished', 'vecdo')).toBe(false)
  expect(await asked('Make it blue as well', 'user')).toBe(true)
  expect(await asked('Make it blue as well', 'bot')).toBe(true)
  // Also what was written to it while it only went on.
  const written: TurnEvent = { type: 'message.added', id: randomUUID(), text: 'Make it blue as well' }
  expect(await asked(CONTINUE, 'user', written)).toBe(true)
})

test('what is left is said in a few words, the same wherever it shows', () => {
  const { did, pull } = setup()
  const { workspaceId } = did('Shop', FINISHED)
  const merged = pull(workspaceId, 12, 'merged')
  const some: Left = { commits: 1, files: 1, read: false, asked: true }
  expect(leftWords(merged, some)).toBe(
    '#12 was merged, 1 file is not committed, 1 commit did not go in, and not all of its folders can be read',
  )
  expect(leftWords(merged, { ...some, commits: 0, files: 0 })).toBe(
    '#12 was merged, and not all of its folders can be read',
  )
  // Of one that is open nothing is counted: it is not over.
  expect(leftWords(pull(workspaceId, 13, 'green'), some)).toBe('#13 is green, not merged yet')
})
