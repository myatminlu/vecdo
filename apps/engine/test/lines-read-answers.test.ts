import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { PERMISSION } from '@vecdo/protocol'
import { expect, test, vi } from 'vitest'
import { UNREADABLE } from '../src/policy.ts'
import { askedOf, ofType } from './full-permission-setup.ts'
import { asked, both, chat, READ, toldOf, withScript } from './lines-read-setup.ts'
import {
  afterTurns,
  decide,
  finds,
  LET,
  leftRows,
  listOf,
  PATIENTLY,
  RAN,
  rowOf,
  setup,
  times,
  together,
  unasked,
  uses,
  type World,
  works,
} from './vecdo-bot-setup.ts'

// What the user says to a card, sets, or stops counts more than what two models read (lines-read.ts): an answer for
// longer is one to what they saw, a no holds until they write there, and nothing that was read goes on after a Stop.

// The lines are of sh, and their folders of macOS and Linux.
const posix = test.skipIf(process.platform === 'win32')

/** What the policy asks of a line for a server, and what of one in which only readers find that something changes. */
const THERE = 'Run this on another computer?'
const CHANGES = 'Change what runs or is stored elsewhere?'

/** A line that brings this script along to a server, so that all of it stands in the line. Its other words are the same. */
const sends = (script: string) => `ssh shop-1 'bash -s -- web' <<< '${script}'`
const STARTS = sends('docker start "$1"')
const STOPS = sends('docker stop "$1"')
/** One that the policy reads itself. */
const RESTARTS = sends('systemctl restart web')

const titlesOf = (card: Awaited<ReturnType<typeof asked>>) =>
  [card, ...(card?.also ?? [])].map((one) => one?.title).toSorted()
const optionsOf = (card: Awaited<ReturnType<typeof asked>>) => card?.options.map(({ label }) => label)

posix('an answer for the task to a script that stands in the line is one to that script alone', async () => {
  const { world, disk, runs } = await chat({})
  world.plan.readers = () => finds(['elsewhere'], 'It changes the container web on shop-1.')
  await runs(STARTS)
  expect(await asked(world)).toMatchObject({ title: THERE, detail: STARTS })
  await world.answer(PERMISSION.forTask)
  await world.has('Disk', 'finished')
  await runs(STARTS, STOPS)
  expect(await asked(world)).toMatchObject({ title: THERE, detail: STOPS })
  expect((await toldOf(world, disk.id)).ran).toBe(2)
})

posix('what they allowed of a script that Vecdo reads itself lets go none that it cannot read', async () => {
  const { world, disk, runs } = await chat({})
  world.plan.readers = () => finds(['elsewhere'], 'It changes what runs on shop-1.')
  await runs(RESTARTS)
  expect(await asked(world)).toMatchObject({ title: THERE, detail: RESTARTS })
  await world.answer(PERMISSION.forTask)
  await world.has('Disk', 'finished')
  await runs(RESTARTS, STOPS)
  const card = await asked(world)
  expect(card).toMatchObject({ title: CHANGES, detail: STOPS, also: [] })
  expect(card?.consequence).toContain('“It changes what runs on shop-1.”')
  await world.answer(PERMISSION.forTask)
  await world.has('Disk', 'finished')
  expect((await toldOf(world, disk.id)).ran).toBe(3)
  await runs(STOPS, STARTS)
  expect(await asked(world)).toMatchObject({ title: CHANGES, detail: STARTS })
  expect((await toldOf(world, disk.id)).ran).toBe(4)
  await world.answer(PERMISSION.once)
  await world.has('Disk', 'finished')
  // Who does not want to be asked about changes elsewhere is not asked about these either.
  const askBefore = { push: false, publish: true, branch: false, backedUp: false, unread: false }
  await world.client().request('settings.set', { askBefore })
  await runs(sends('docker restart "$1"'))
  await afterTurns(world, disk.id, 4)
  expect([(await askedOf(world, disk.id)).length, (await toldOf(world, disk.id)).ran]).toEqual([3, 6])
})

posix('an answer for the task to what both found in a script is none to that script with other words', async () => {
  const { world, disk, runs } = await chat({})
  const sorts = (name: string) => `bash go.sh notes.txt data/${name}; bash go.sh notes.txt data/${name}-again`
  mkdirSync(join(disk.folder, 'data'))
  disk.writes('sort "$1" > "$2"\n')
  world.plan.readers = () => finds([], 'It may be anything.', false)
  await runs(sorts('one'), sorts('one'))
  // Allowed once, such a script can be let go for the task with other files of it (script-for-task.ts).
  expect(await asked(world)).toMatchObject({ title: UNREADABLE, detail: sorts('one') })
  await world.answer(PERMISSION.once)
  await world.has('Disk', 'finished')
  world.plan.readers = () => finds(['elsewhere'], 'It changes what the shop shows.')
  await runs(sorts('two'))
  const card = await asked(world)
  expect(card).toMatchObject({ title: CHANGES, detail: sorts('two'), also: [] })
  expect(card?.options).toContainEqual({ label: PERMISSION.forTask, description: null })
  await world.answer(PERMISSION.forTask)
  await world.has('Disk', 'finished')
  await runs(sorts('two'), sorts('three'))
  expect(await asked(world)).toMatchObject({ title: CHANGES, detail: sorts('three') })
  expect((await toldOf(world, disk.id)).ran).toBe(3)
})

posix('what did not show what it is is asked each time, also where only one of them says so', async () => {
  const { world, disk, runs } = await chat({})
  world.plan.readers = ({ model }) =>
    finds(model === 'opus' ? ['elsewhere', 'unseen'] : ['elsewhere'], 'It starts what a server sends.')
  await runs(READ, READ)
  for (const ran of [0, 1]) {
    const card = await asked(world)
    expect(titlesOf(card)).toEqual([CHANGES, UNREADABLE].toSorted())
    expect(optionsOf(card)).toEqual([PERMISSION.once, PERMISSION.no])
    expect((await toldOf(world, disk.id)).ran).toBe(ran)
    await world.answer(PERMISSION.once)
  }
  await world.has('Disk', 'finished')
  expect((await toldOf(world, disk.id)).ran).toBe(2)
})

posix('after a no what both find is asked each time, also what they had let go for the task before', async () => {
  const { world, disk, runs } = await chat({})
  const other = 'T=sh; $T go.sh'
  world.plan.readers = () => finds(['elsewhere'], 'It starts the shop anew.')
  await runs(READ, READ, other, READ)
  expect(await asked(world)).toMatchObject({ title: CHANGES, detail: READ })
  await world.answer(PERMISSION.forTask)
  expect(await asked(world)).toMatchObject({ title: CHANGES, detail: other })
  expect((await toldOf(world, disk.id)).ran).toBe(2)
  await world.answer(PERMISSION.no)
  const card = await asked(world)
  expect(card).toMatchObject({ title: CHANGES, detail: READ, also: [] })
  expect(optionsOf(card)).toEqual([PERMISSION.once, PERMISSION.no])
  await world.answer(PERMISSION.no)
  await world.has('Disk', 'finished')
  expect((await toldOf(world, disk.id)).ran).toBe(2)
  // What they write there is newer than their no.
  await runs(READ)
  await afterTurns(world, disk.id, 2)
  expect([(await askedOf(world, disk.id)).length, (await toldOf(world, disk.id)).ran]).toEqual([3, 3])
})

posix('a no to what is left to ask of a script for a server is one to reading too', async () => {
  const { world, disk, runs } = await chat({})
  world.plan.readers = ({ text }) =>
    text.includes('docker start') ? finds(['elsewhere'], 'It starts the container web.') : finds()
  await runs(STARTS, READ)
  expect(await asked(world)).toMatchObject({ title: THERE, detail: STARTS })
  await world.answer(PERMISSION.no)
  expect(await asked(world)).toMatchObject({ title: UNREADABLE, detail: READ })
  expect((await toldOf(world, disk.id)).ran).toBe(0)
})

posix('a no to what a script changes elsewhere holds for what its turn made there itself', async () => {
  const { world, disk, runs } = await chat({})
  world.plan.readers = ({ text }) =>
    text.includes('print 1')
      ? finds(['elsewhere'], 'It changes the container try-1 on shop-1.')
      : finds(['elsewhere'], 'It changes a container.')
  const id = 'a1b2c3d4e5f6'.repeat(6).slice(0, 64)
  const [makes, takes] = ['ssh shop-1 docker run -d --name try-1 redis:8', `ssh shop-1 docker rm -f ${id}`]
  await runs(`${makes} — prints: ${id}`, READ, takes)
  for (const [detail, answer] of [
    [makes, PERMISSION.once],
    [READ, PERMISSION.no],
    [takes, PERMISSION.no],
  ] as const) {
    await vi.waitFor(async () => expect(await asked(world)).toMatchObject({ detail }), PATIENTLY)
    await world.answer(answer)
  }
  await world.has('Disk', 'finished')
  expect((await toldOf(world, disk.id)).ran).toBe(1)
})

const ends: Record<string, (world: World, of: { turn: string; chat: string }) => Promise<unknown>> = {
  Stop: ({ client }, { turn }) => client().request('turn.stop', { id: turn }),
  'A pause': ({ client }, { chat }) => client().request('pause.start', { id: randomUUID(), chatIds: [chat] }),
}
for (const [how, end] of Object.entries(ends))
  posix(`${how} while what Vecdo finds itself is read asks nobody after it, and its agent ends at once`, async () => {
    const { world, disk, runs } = await chat({})
    world.plan.readers = () =>
      async function* (_, stopped) {
        yield { type: 'text.delta', text: '{' }
        await stopped
        yield { type: 'turn.failed', reason: 'other', message: 'Stopped' }
      }
    await runs('gh pr merge 3 --squash')
    await vi.waitFor(() => expect(world.lines().length).toBe(2), PATIENTLY)
    const { lastTurn } = (await world.chatNamed('Disk')) ?? {}
    await end(world, { turn: lastTurn?.id ?? '', chat: disk.id })
    await world.has('Disk', how === 'Stop' ? 'stopped' : 'paused')
    expect(await askedOf(world, disk.id)).toEqual([])
    // Else Vecdo would say that it did not end when it was told to.
    expect(ofType(await world.eventsOf(disk.id), 'notice')).toEqual([])
  })

posix('what they set while nobody could read a line counts at once too', async () => {
  const { world } = await chat({})
  const shop = await withScript(world, 'Shop')
  const merge = 'gh pr merge 3 --squash'
  const nobody = both(world, 'I think that is fine.', () =>
    world.client().request('settings.set', { fullPermission: true }),
  )
  await world.start(shop.id, `run ${merge}`)
  await nobody()
  await world.has('Shop', 'finished')
  expect(await world.decisions()).toEqual([])
  expect((await leftRows(world)).map(({ detail }) => detail)).toEqual([merge])
})

posix('what became another one while it was read never stands there as going on from their list', async () => {
  const world = await unasked()
  const { plan } = world
  const says = finds(['elsewhere'], 'It starts the shop anew.')
  plan.readers = () => says
  const shop = await withScript(world, 'Shop')
  await world.start(shop.id, `run ${READ}`)
  const row = await rowOf(world, READ)
  await world.has('Shop', 'finished')
  // After a restart nobody knows what was read, so it is read once more, and meanwhile the script is written anew.
  await world.restart()
  plan.readers = ({ model }) => {
    if (model === 'opus') shop.writes('print 2\n')
    return says
  }
  plan.tasks.set(LET, uses(`run ${READ}`))
  await decide(world, row)
  expect(times(await afterTurns(world, shop.id, 2), RAN)).toBe(0)
  const answers = ofType(await world.eventsOf(shop.id), 'decision.answered')
  expect(answers.filter(({ instead }) => instead === 'let')).toEqual([])
  expect(await world.log('done')).toEqual([])
  // Its agent heard how to do the new one so that nobody is needed for it, and of theirs the log says that it was not done.
  expect(answers.at(-1)).toMatchObject({ answer: PERMISSION.no, instead: 'way' })
  expect((await world.log('closed')).length).toBe(1)
  // That was no refusal of anybody, so what both find in the new script is what the user reads of it.
  plan.readers = () => says
  await world.start(shop.id, `run ${READ}`)
  await afterTurns(world, shop.id, 3)
  expect(await listOf(world)).toMatchObject([{ title: CHANGES, detail: READ, also: [] }])
})

posix('a step on their list is still the same one where only the AI puts it in other words', async () => {
  const world = await unasked()
  const { plan } = world
  let says = 'It starts the shop anew.'
  plan.readers = () => finds(['elsewhere'], says)
  const shop = await withScript(world, 'Shop')
  await world.start(shop.id, `run ${READ}`)
  const row = await rowOf(world, READ)
  await world.has('Shop', 'finished')
  // They let its task do it, and stop that before it did.
  plan.tasks.set(LET, works)
  await decide(world, row)
  const { lastTurn } = await world.has('Shop', 'running')
  await vi.waitFor(() => expect(world.working.size).toBe(1), PATIENTLY)
  await world.client().request('turn.stop', { id: lastTurn.id })
  await world.has('Shop', 'stopped')
  world.working.clear()
  says = 'It restarts the containers of the shop.'
  await world.restart()
  await world.start(shop.id, `run ${READ}`)
  await afterTurns(world, shop.id, 3)
  const [again, ...others] = await listOf(world)
  expect([again?.decisionId, again?.times, others]).toEqual([row.decisionId, 2, []])
})

posix('what they let a task do from their list is what they read of its script there, and no other one', async () => {
  const world = await unasked()
  const { plan } = world
  plan.readers = ({ text }) =>
    finds(['loses'], text.includes('first') ? 'It deletes the history of a try.' : 'It deletes that of the shop.')
  const shop = await withScript(world, 'Shop')
  shop.writes('print first\n')
  await world.start(shop.id, `run ${READ}`)
  const row = await rowOf(world, READ)
  expect(row.consequence).toContain('“It deletes the history of a try.”')
  await world.has('Shop', 'finished')
  shop.writes('print second\n')
  plan.tasks.set(LET, uses(`run ${READ}`))
  await decide(world, row)
  expect(times(await afterTurns(world, shop.id, 2), RAN)).toBe(0)
  const [next, ...others] = await listOf(world)
  expect([next?.detail, others]).toEqual([READ, []])
  expect(next?.consequence).toContain('“It deletes that of the shop.”')
  expect(await world.log('done')).toEqual([])
  // Of the one that they read now it counts.
  await decide(world, next as typeof row)
  expect(times(await afterTurns(world, shop.id, 3), RAN)).toBe(1)
})

posix('what they let a task do from their list is done also after a no to another step of it', async () => {
  const world = await unasked()
  const { plan } = world
  const other = 'T=sh; $T go.sh'
  plan.readers = () => finds(['elsewhere'], 'It starts the shop anew.')
  const shop = await withScript(world, 'Shop')
  await world.start(shop.id, together(`run ${READ}`, `run ${other}`))
  const [row, beside] = [await rowOf(world, READ), await rowOf(world, other)]
  await world.has('Shop', 'finished')
  await decide(world, beside, PERMISSION.no)
  plan.tasks.set(LET, uses(`run ${READ}`, `run ${READ}`))
  await decide(world, row)
  // Once, as they let it: after their no the same line once more is a new step on their list.
  expect(times(await afterTurns(world, shop.id, 2), RAN)).toBe(1)
  expect([(await world.log('done')).length, await world.log('notDone')]).toEqual([1, []])
  expect((await listOf(world)).map(({ detail }) => detail)).toEqual([READ])
})

posix('after a no a run that may push its own branch asks before a script that only readers say does it', async () => {
  const world = await setup({ on: false })
  const { client, project, idOf } = world
  writeFileSync(join(project.path, 'go.sh'), 'print 1\n')
  for (const args of [
    ['add', '-A'],
    ['commit', '--quiet', '-m', 'A script'],
  ])
    execFileSync('git', ['-C', project.path, ...args], { stdio: 'pipe' })
  await client().request('project.access', { id: project.id, access: 'full' })
  const askBefore = { push: true, publish: true, branch: true, backedUp: false, unread: false }
  await client().request('settings.set', { askBefore })
  const other = 'T=sh; $T go.sh'
  world.plan.readers = ({ text }) =>
    text.includes('T=sh')
      ? finds(['push'], 'It pushes the branch of the task.')
      : finds(['files'], 'It empties the folder Documents.')
  const its = {
    id: randomUUID(),
    projectId: project.id,
    accountId: idOf('Saya'),
    model: 'sonnet',
    mode: 'code' as const,
  }
  const lines = [other, READ, other].map((line) => `run ${line}`)
  const { id } = await client().request('automation.save', {
    ...{ ...its, name: 'Nightly', prompt: together(...lines) },
    schedule: { days: [1, 2, 3, 4, 5], times: ['09:00'] },
  })
  const { chatId } = await client().request('automation.run', { id, runId: randomUUID() })
  expect(await asked(world)).toMatchObject({ detail: READ })
  expect((await toldOf(world, chatId ?? '')).ran).toBe(1)
  await world.answer(PERMISSION.no)
  expect(await asked(world)).toMatchObject({ title: 'Push its own branch?', detail: other })
  expect((await toldOf(world, chatId ?? '')).ran).toBe(1)
})
