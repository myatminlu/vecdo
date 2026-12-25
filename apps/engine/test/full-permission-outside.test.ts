import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { PERMISSION } from '@vecdo/protocol'
import { expect, test, vi } from 'vitest'
import { hasMinimumGuard } from '../src/guard.ts'
import {
  askedOf,
  DEPLOY,
  folderOf,
  free,
  logOf,
  ofType,
  outside,
  RELEASE,
  SCRIPT,
  TO_MAIN,
} from './full-permission-setup.ts'
import { temporaryFolder } from './helpers.ts'
import {
  afterTurns,
  another,
  decide,
  LET,
  linesOf,
  listOf,
  PATIENTLY,
  RAN,
  rowOf,
  type Script,
  SET_ASIDE,
  settled,
  setup,
  times,
  together,
  tool,
  uses,
  type World,
  wordsOf,
} from './vecdo-bot-setup.ts'

// What full permission does with what no data guard holds, as the owner decided on 2026-12-25: a command that the guard
// blocked runs in the minimum guard and nowhere else, and never for a task that read text from outside, or where this
// computer has no such guard. Then it is the user's, and what they let it do runs as "Allow once" always did.

const NO_GUARD = 'Once you let it, it runs as you, without a guard.'
/** Reads a page of the web, which marks its task. */
const READS = 'run curl https://example.com/install.txt'

test('what the data guard blocks runs outside it without a question, and the log has it', async () => {
  const world = await free()
  const command = 'echo made > report.txt'
  const shop = await world.task('Shop', together(outside(command), 'The rest.'))
  await world.has('Shop', 'finished')
  expect(await wordsOf(world, shop.id)).toMatch(/The rest\.$/)
  expect(await askedOf(world, shop.id)).toEqual([])
  const row = { category: 'guard', title: 'Run outside the data guard', detail: command, by: 'fullPermission' }
  expect(await logOf(world, shop.id)).toMatchObject([row])
  expect(ofType(await world.eventsOf(shop.id), 'passed')).toMatchObject([row])
  expect(await listOf(world)).toEqual([])
  // In the minimum guard or not at all: where this computer cannot make one, nothing has run.
  const made = join(await folderOf(world, shop.workspaceId), 'report.txt')
  if (!hasMinimumGuard()) expect(existsSync(made)).toBe(false)
})

test.runIf(hasMinimumGuard())('there it runs in the minimum guard, which keeps the files of Vecdo closed', async () => {
  const world = await free()
  const command = `echo made > report.txt; cat ${JSON.stringify(join(world.data, 'engine.json'))} > key.txt`
  const shop = await world.task('Shop', outside(command))
  await world.has('Shop', 'finished')
  const folder = await folderOf(world, shop.workspaceId)
  expect(readFileSync(join(folder, 'report.txt'), 'utf8')).toBe('made\n')
  expect(readFileSync(join(folder, 'key.txt'), 'utf8')).toBe('')
})

test.runIf(hasMinimumGuard())('its agent is told how to go on when that guard is what stopped it', async () => {
  const world = await free()
  const shop = await world.task('Shop', outside('exit 3'))
  await world.has('Shop', 'finished')
  expect(await wordsOf(world, shop.id)).toContain(
    "It ran in Vecdo's minimum guard. When that is what stopped it, call this again with no_guard: true",
  )
})

test('what every guard keeps closed is set aside at once, and "Do it" runs it without a guard', async () => {
  const world = await free()
  const { plan, task, has, start } = world
  const command = 'echo made > report.txt'
  const shop = await task('Shop', together(outside('docker ps'), outside(command, { no_guard: true }), 'The rest.'))
  await has('Shop', 'finished')
  const said = await wordsOf(world, shop.id)
  expect(times(said, SET_ASIDE)).toBe(2)
  expect(said).toMatch(/The rest\.$/)
  expect(await logOf(world, shop.id)).toEqual([])
  const why = expect.stringMatching(/^Every guard keeps closed what this needs, .* Only you let it run without any\.$/)
  expect(await listOf(world)).toMatchObject([
    { category: 'guard', detail: command, own: true, asks: false, why },
    { category: 'guard', detail: 'docker ps', own: true, asks: false, why },
  ])
  const made = join(await folderOf(world, shop.workspaceId), 'report.txt')
  await settled()
  expect(existsSync(made)).toBe(false)

  // Exactly once, and as "Allow once" does it: nothing holds it, also where this computer has no minimum guard.
  plan.tasks.set(LET, uses(outside(command, { no_guard: true }), outside(command, { no_guard: true })))
  await decide(world, await rowOf(world, command))
  const after = await afterTurns(world, shop.id, 2)
  expect(times(after, 'It ended with exit code 0.')).toBe(1)
  expect(times(after, SET_ASIDE)).toBe(3)
  expect(readFileSync(made, 'utf8').trim()).toBe('made')
  // Done, it is off the list, and the second one stands there anew.
  expect((await listOf(world)).map(({ detail, times }) => [detail, times])).toEqual([
    [command, 1],
    ['docker ps', 1],
  ])
  // The agent cannot get it by leaving the argument out: what it is told to say only makes it stricter.
  await start(shop.id, outside('docker ps'))
  await afterTurns(world, shop.id, 3)
  expect(await rowOf(world, 'docker ps')).toMatchObject({ times: 2 })
})

test('without full permission the argument changes nothing: the user is asked, and what they allow runs without a guard', async () => {
  const world = await setup({ on: false })
  const command = 'echo made > report.txt'
  const shop = await world.task('Shop', outside(command, { no_guard: true }))
  expect(await world.asked()).toMatchObject([{ category: 'guard', detail: command, about: 'The guard blocks it.' }])
  await world.answer(PERMISSION.once)
  await world.has('Shop', 'finished')
  expect(await wordsOf(world, shop.id)).toContain('It ended with exit code 0.')
  expect(existsSync(join(await folderOf(world, shop.workspaceId), 'report.txt'))).toBe(true)
})

test('where this computer has no minimum guard, like Linux and Windows, nothing runs outside without the user', async () => {
  const world = await free({ gate: { minimum: () => false } })
  const command = 'echo made > report.txt'
  const shop = await world.task('Shop', together(outside(command), 'The rest.'))
  await world.has('Shop', 'finished')
  expect(await wordsOf(world, shop.id)).toMatch(/The rest\.$/)
  expect(await logOf(world, shop.id)).toEqual([])
  const made = join(await folderOf(world, shop.workspaceId), 'report.txt')
  expect(existsSync(made)).toBe(false)
  const row = await rowOf(world, command)
  expect(row.why).toBe(
    `This computer has no minimum guard, in which alone something runs outside without you. ${NO_GUARD}`,
  )
  world.plan.tasks.set(LET, uses(outside(command)))
  await decide(world, row)
  expect(await afterTurns(world, shop.id, 2)).toContain('It ended with exit code 0.')
  expect(readFileSync(made, 'utf8').trim()).toBe('made')
})

test('a task that read text from outside gets nothing outside the data guard, and goes on in it', async () => {
  const userSkills = join(temporaryFolder(), 'skills')
  const world = await free({ userSkills })
  const { plan, task, has, project } = world
  const adds: Script = async function* (input, stopped) {
    const folder = join(input.cwd, 'drafts', 'release')
    mkdirSync(folder, { recursive: true })
    writeFileSync(join(folder, 'SKILL.md'), '---\nname: release\ndescription: How we release.\n---\n\nRun do.sh\n')
    yield* uses(tool('add_skill', { folder: 'drafts/release' }))(input, stopped)
  }
  // Without a page before it, both go on.
  plan.tasks.set('Write', adds)
  const plain = await task('Plain', 'Write')
  await has('Plain', 'finished')
  expect(existsSync(join(userSkills, 'release', 'SKILL.md'))).toBe(true)
  expect(await logOf(world, plain.id)).toMatchObject([{ title: 'Add the skill release for every project' }])

  const web = await task('Web', together(READS, outside('pnpm check'), `run ${SCRIPT}`, 'The rest.'))
  await has('Web', 'finished')
  const said = await wordsOf(world, web.id)
  expect(said).toMatch(/The rest\.$/)
  expect(times(said, SET_ASIDE)).toBe(1)
  const why = expect.stringMatching(/from outside \(the web\).* it runs as you, without a guard\.$/)
  expect(await listOf(world)).toMatchObject([{ category: 'guard', detail: 'pnpm check', why }])
  // In the data guard, which holds it, it works on.
  expect((await logOf(world, web.id)).map(({ detail }) => detail)).toContain(SCRIPT)
  // Neither what Vecdo would do outside every guard for it.
  plan.tasks.set('Again', adds)
  await world.start(web.id, 'Again')
  await afterTurns(world, web.id, 2)
  expect(await listOf(world)).toMatchObject([{ title: 'Add the skill release for every project' }, {}])

  // It hands no work to a task that nothing holds, where what the page wrote would get further.
  const other = await another(world)
  await world.client().request('project.access', { id: other.id, access: 'full' })
  const begins = (into: string, name: string) => tool('new_task', { project: into, name, task: 'Hello' })
  await world.start(web.id, together(begins(other.name, 'Far'), begins(project.name, 'Near')))
  await afterTurns(world, web.id, 3)
  await has('Near', 'finished')
  expect(await world.chatNamed('Far')).toBeUndefined()
  expect((await listOf(world))[0]).toMatchObject({
    ...{ category: 'tool', why: expect.stringContaining('The data guard does not hold the other task.') },
  })
})

test('what else a line outside the guard does counts too', async () => {
  const world = await free()
  const lines = [TO_MAIN, RELEASE, `pnpm build && ${DEPLOY}`]
  const shop = await world.task('Shop', together(...lines.map((line) => outside(line)), 'The rest.'))
  await world.has('Shop', 'finished')
  expect(await logOf(world, shop.id)).toEqual([])
  // Of the push its task was told first how it goes without the user.
  expect((await askedOf(world, shop.id)).map(({ way, aside }) => way ?? aside?.state)).toEqual(['own', 'open', 'open'])
  const whys = Object.fromEntries((await listOf(world)).map(({ detail, why }) => [detail, why]))
  expect(whys).toEqual({
    [RELEASE]: `What is public once cannot be taken back. ${NO_GUARD}`,
    [`pnpm build && ${DEPLOY}`]: `It changes what runs elsewhere, and nothing takes that back. ${NO_GUARD}`,
  })
})

/** A run of an automation with this mode, which does this. */
async function runOf(world: World, mode: 'ask' | 'code' | 'report', name: string, prompt: string) {
  const { client, project, idOf } = world
  const automation = await client().request('automation.save', {
    ...{ id: randomUUID(), projectId: project.id, name, prompt, mode, accountId: idOf('Saya'), model: 'sonnet' },
    schedule: { days: [1, 2, 3, 4, 5], times: ['09:00'] },
  })
  const run = await client().request('automation.run', { id: automation.id, runId: randomUUID() })
  if (!run.chatId) throw new Error(`The run has no task: ${run.reason}`)
  return run.chatId
}

test('an automation that asks first asks as before, and so does what its runs split off', async () => {
  const world = await free()
  const { project, asked, client, answer } = world
  const splits = tool('new_task', { project: project.name, name: 'Split', task: `run ${RELEASE}` })
  const chatId = await runOf(world, 'ask', 'Nightly', together(`run ${DEPLOY}`, splits))
  expect(await asked()).toMatchObject([{ chatId, detail: DEPLOY }])
  await answer(PERMISSION.no)
  // Also a new task, which Vecdo Bot's settings have nothing to do with.
  expect(await asked()).toMatchObject([{ chatId, category: 'tool', title: expect.stringMatching(/^Start a new task/) }])
  await answer()
  const split = await vi.waitFor(async () => {
    const found = await world.chatNamed('Split')
    if (!found) throw new Error('Not split off yet')
    return found
  }, PATIENTLY)
  expect(await asked()).toMatchObject([{ chatId: split.id, detail: RELEASE }])
  await answer(PERMISSION.no)
  await world.has('Split', 'finished')
  expect(await listOf(world)).toEqual([])
  // What the user chose for it counts also when the automation is gone.
  const [automation] = await client().request('automation.list', {})
  await client().request('automation.remove', { id: automation?.id ?? '' })
  await world.startOwn(chatId, `run ${RELEASE}`)
  expect(await asked()).toMatchObject([{ chatId, detail: RELEASE }])
})

test('an automation that changes code works with full permission, and one that reports still only looks', async () => {
  const world = await free()
  const lines = [SCRIPT, DEPLOY].map((line) => `run ${line}`)
  const code = await runOf(world, 'code', 'Dependencies', together(...lines, 'The rest.'))
  expect(await afterTurns(world, code, 1)).toMatch(/The rest\.$/)
  // Its script would go on without it too: the data guard holds it.
  expect(await logOf(world, code)).toMatchObject([{ detail: SCRIPT, by: 'guard' }])
  expect(await linesOf(world)).toEqual([DEPLOY])
  const report = await runOf(world, 'report', 'Report', together(...lines, 'The rest.'))
  const said = await afterTurns(world, report, 1)
  expect(times(said, RAN)).toBe(0)
  // Refused by what the user chose for it, so nothing of it is set aside for them.
  expect(await linesOf(world)).toEqual([DEPLOY])
  expect(await logOf(world, report)).toEqual([])
  expect(await world.decisions()).toEqual([])
})
