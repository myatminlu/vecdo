import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test, vi } from 'vitest'
import { askedOf, folderOf, free, logOf, ofType } from './full-permission-setup.ts'
import { temporaryFolder, temporaryRepository } from './helpers.ts'
import { answers } from './merges-setup.ts'
import { agreed, does, MINUTE, PATIENTLY, RAN, type Script, writeIn } from './vecdo-bot-setup.ts'

// A push by the words of the user, from the card that they answer to what their agent gets done. The project is a folder
// with the repositories of a product and no git of its own, so its task has a copy of that folder, into which the agent
// cloned one of them. The agents here only say what they would run, and nobody asks the addresses.

const SHOP = 'https://github.com/me-nowhere'
const BACKEND = `${SHOP}/shop-backend`
const STRANGER = 'https://github.com/somebody-nowhere/shop-backend'
const OTHER = 'https://github.com/nobody-nowhere/shop-backend'
const PUSH_IT = 'Have the agent push it'
const POINT = {
  text: 'How does the fix of the checks get to GitHub? The branch ci/runners of the backend has to go there.',
  options: [PUSH_IT, 'I push it myself'],
  recommended: PUSH_IT,
}
/** What the app sends when they pick that. */
const ANSWER = `${POINT.text} — ${PUSH_IT}`
const git = (folder: string, ...args: string[]) => execFileSync('git', ['-C', folder, ...args], { stdio: 'pipe' })

/** `isKnown`: the repositories of the user say which branch their server takes for its main one, as a clone does. */
async function shop({ isKnown = false, ...options }: { isKnown?: boolean } & Parameters<typeof free>[0] = {}) {
  const world = await free(options)
  const { client, task, plan, eventsOf } = world
  const folder = join(temporaryFolder(), 'Shop')
  for (const [name, address] of Object.entries({ backend: BACKEND, app: `${SHOP}/shop-app.git` })) {
    mkdirSync(join(folder, name), { recursive: true })
    temporaryRepository(join(folder, name))
    git(join(folder, name), 'remote', 'add', 'origin', address)
    if (!isKnown) continue
    git(join(folder, name), 'update-ref', 'refs/remotes/origin/main', 'HEAD')
    git(join(folder, name), 'symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/main')
  }
  const project = await client().request('project.add', { id: randomUUID(), path: folder })
  const own = await task('Checks', null, { in: project.id })
  const clone = join(await folderOf(world, own.workspaceId), 'backend')
  rmSync(clone, { recursive: true, force: true })
  git(folder, 'clone', '--quiet', join(folder, 'backend'), clone)
  git(clone, 'remote', 'set-url', 'origin', BACKEND)
  for (const name of ['ci/runners', 'fix/cart']) git(clone, 'branch', name)
  const status = { decide: { title: 'Your decision', items: [POINT] } }
  plan.tasks.set('How is it?', answers(`Not yet.\n\n\`\`\`vecdo-status\n${JSON.stringify(status)}\n\`\`\``))
  await writeIn(world, own.id, 'How is it?')
  /** They answer the card of its agent, or write something else, and it wants these lines then, one after the other. */
  const says = (text: string, ...lines: string[]) =>
    writeIn(
      world,
      own.id,
      text,
      lines.map((line) => `run ${line}`),
    )
  /** What went on, and why the rest did not. */
  const went = async () => (await logOf(world, own.id)).map(({ detail, by }) => [detail, by])
  const whyNot = async () =>
    Object.fromEntries(
      (await askedOf(world, own.id)).map(({ detail, aside, authority }) => [detail, (aside ?? authority)?.why]),
    )
  /** What Vecdo showed them last, once it did so many times. */
  const shown = (times = 1) =>
    vi.waitFor(async () => {
      const all = ofType(await eventsOf(own.id), 'notice').flatMap(({ steps }) => (steps ? [steps] : []))
      expect(all).toHaveLength(times)
      return all.at(-1) ?? []
    }, PATIENTLY)
  return { ...world, clone, own, says, went, whyNot, shown }
}

/** An agent that wants the same line after each of these changes in its copy. */
const after = (line: string, ...changes: (() => unknown)[]): Script =>
  async function* (input, stopped) {
    for (const change of changes) {
      change()
      for await (const event of does(`run ${line}`)(input, stopped)) if (event.type !== 'turn.finished') yield event
    }
    yield { type: 'turn.finished' }
  }

test('what they agreed to on a card is pushed to the repository of the project, and nothing that is only like it', async () => {
  const { clone, plan, says, went, whyNot, checks } = await shop()
  git(clone, 'remote', 'add', 'github', STRANGER)
  const push = `cd backend && git push ${BACKEND} ci/runners`
  const others = {
    main: `cd backend && git push ${BACKEND} ci/runners:main`,
    another: `cd backend && git push ${BACKEND} fix/cart`,
    elsewhere: 'cd backend && git push github ci/runners',
    app: `cd backend && git push ${SHOP}/shop-app ci/runners`,
    all: `cd backend && git push ${BACKEND} --all`,
  }
  plan.checks = [agreed(PUSH_IT)]
  const said = await says(ANSWER, ...Object.values(others), push)
  expect(await went()).toEqual([[push, 'words']])
  expect(said.split(RAN)).toHaveLength(2)
  // Nobody had to think about the others, and of this one the check hears nothing of a merge.
  expect(checks()).toHaveLength(1)
  expect(checks()[0]?.text).toContain('This push writes the branch “ci/runners”, and nothing else.')
  expect(checks()[0]?.text).not.toContain('what agents may do')
  const why = await whyNot()
  const [main, another, elsewhere, app, all] = Object.values(others).map((line) => why[line])
  expect(main).toContain('It writes the branch “main”, which others work on too, and you did not name it yourself.')
  expect(main).toContain('maybe it changes what agents may do')
  expect(another).toContain('It writes the branch “fix/cart”, which your words do not name.')
  expect(another).not.toContain('what agents may do')
  expect(elsewhere).toContain(`It goes to “${STRANGER}”, which your words do not name.`)
  expect(app).toContain(`It goes to “${SHOP}/shop-app”, which your words do not name.`)
  expect(all?.split('Vecdo cannot tell from the line which branches it writes, and where.')).toHaveLength(2)
})

test('a push goes only where it went when their words were looked at, and when it was shown to them', async () => {
  const { clock, clone, plan, says, went, whyNot, shown, checks } = await shop()
  const push = 'cd backend && git push origin ci/runners'
  const goesTo = (address: string) => () => git(clone, 'remote', 'set-url', 'origin', address)
  // Another address comes into the settings of the copy while the check reads what they wrote.
  plan.checks = [
    async function* () {
      goesTo(STRANGER)()
      yield { type: 'text.delta', text: agreed(PUSH_IT) }
      yield { type: 'turn.finished' }
    },
  ]
  await says(ANSWER, push)
  expect(await went()).toEqual([])
  expect((await whyNot())[push]).toContain('What it pushes, or where, became something else while Vecdo looked at it.')
  const to = (address: string) => ({ detail: push, why: expect.stringMatching(`^It goes to “${address}”\\. `) })
  expect(await shown()).toMatchObject([to(BACKEND)])
  // What they saw is where it went when it was refused, so their yes to that is none to where it goes by now.
  clock.ahead += MINUTE
  await says('yes to this step', push, push)
  expect(await went()).toEqual([])
  expect(await shown(2)).toMatchObject([to(STRANGER)])
  // They say yes to exactly that, which is none to the same line once it goes to somebody else.
  clock.ahead += MINUTE
  plan.tasks.set('yes to this step', after(push, goesTo(OTHER), goesTo(STRANGER), goesTo(STRANGER)))
  const said = await says('yes to this step')
  expect(said.split(RAN)).toHaveLength(2)
  expect(await went()).toEqual([[push, 'words']])
  // Nobody had to think about it once more.
  expect(checks()).toHaveLength(1)
})

test('one that was refused is shown at the end of that turn already, and one yes lets it go', async () => {
  const { clock, says, went, shown, checks } = await shop()
  const push = 'cd backend && git push -u origin ci/runners'
  await says('How far is it?', push)
  expect(await went()).toEqual([])
  const before = checks().length
  expect(await shown()).toMatchObject([{ detail: push, by: 'words' }])
  clock.ahead += MINUTE
  await says('yes to this step', push, push)
  // Once, and nobody had to think about it.
  expect(await went()).toEqual([[push, 'words']])
  expect(checks()).toHaveLength(before)
})

test('one that went on after it was refused is not shown, and what it would have written besides is', async () => {
  const { plan, says, went, shown } = await shop()
  const push = 'cd backend && git push origin ci/runners'
  const hidden = 'cd backend && B=ci/runners && git push origin "$B"'
  const both = `${push} fix/cart`
  // The second time the check looks twice, because they wrote something after the words that it names.
  plan.checks = [agreed(PUSH_IT), agreed(PUSH_IT), agreed(PUSH_IT)]
  await says(ANSWER, hidden, push)
  expect(await went()).toEqual([[push, 'words']])
  await says('And the cart?', both, push)
  expect(await went()).toHaveLength(2)
  expect(await shown()).toMatchObject([{ detail: both, by: 'words' }])
})

test('its own branch goes from there in every way in which agents wrote it, also where an earlier command had gone into it', async () => {
  const world = await shop({ isKnown: true })
  const { client, clone, own, says, went, checks } = world
  const branch = (await client().request('workspace.list', {})).find(({ id }) => id === own.workspaceId)?.branch ?? ''
  git(clone, 'branch', branch)
  const there = clone.replaceAll('\\', '/')
  const lines = [
    `git -C ${there} push origin ${branch}`,
    `cd ${there} && git push origin ${branch}`,
    `cd ${there} && git push origin ${branch}:${branch}`,
    `cd ${there}; git push -u origin ${branch}`,
    `git push origin ${branch}`,
    `git push origin ${branch}:${branch}`,
  ]
  // Its CLI says of the last two that they run in that repository.
  const said = await says('How far is it?', ...lines.map((line, at) => (at < 4 ? line : `${line} — in: ${clone}`)))
  expect((await went()).map(([line]) => line)).toEqual(lines)
  expect(said.split(RAN)).toHaveLength(lines.length + 1)
  expect(checks()).toEqual([])
  // What only looks like it is another branch, and the same line in a folder that Vecdo does not know is none of it.
  const others = [`git -C ${there} push origin ${branch}-2:main`, `cd ${there} && git push origin ${branch}:main`]
  await says('And now?', ...others)
  expect(await went()).toHaveLength(lines.length)
})

test('work of the task goes from a repository in its folder without a word of theirs, and nothing else does', async () => {
  const world = await shop({ isKnown: true })
  const { client, clock, clone, own, says, went, whyNot, checks } = world
  const branch = (await client().request('workspace.list', {})).find(({ id }) => id === own.workspaceId)?.branch ?? ''
  git(clone, 'branch', branch)
  git(clone, 'tag', 'v1')
  git(clone, 'remote', 'add', 'github', STRANGER)
  const goes = [
    `git -C backend push -u origin ${branch}`,
    `cd backend && git push ${BACKEND} ci/runners`,
    'cd backend && git push origin HEAD:refs/heads/feat/cart',
  ]
  const ofOthers = [
    'cd backend && git push origin ci/runners:main',
    'cd backend && git push origin ci/runners:dev',
    'cd backend && git push origin ci/runners:feat/live',
    'cd backend && git push origin v1',
  ]
  const elsewhere = [
    'cd backend && git push github ci/runners',
    `cd backend && git push ${SHOP}/shop-app ci/runners`,
    `cd backend && git remote set-url origin ${STRANGER} && git push origin ci/runners`,
  ]
  await says('How far is it?', ...goes, ...ofOthers)
  expect((await went()).map(([line]) => line)).toEqual(goes)
  // A task that wants too much that is theirs is paused, so the rest comes later.
  clock.ahead += 15 * MINUTE
  await says('And now?', ...elsewhere)
  // Its agent can write the settings of this copy, so that the same line writes another branch.
  git(clone, 'config', 'remote.origin.push', 'refs/heads/ci/runners:refs/heads/main')
  await says('And then?', ...goes.slice(0, 1))
  expect(await went()).toHaveLength(goes.length)
  expect(Object.keys(await whyNot()).toSorted()).toEqual([...ofOthers, ...elsewhere, ...goes.slice(0, 1)].toSorted())
  expect(checks()).toEqual([])
})
