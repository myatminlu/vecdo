import { randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, test, vi } from 'vitest'
import { DEPLOY, folderOf, free, logOf, outsideAgain } from './full-permission-setup.ts'
import { notOnWindowsYet, temporaryFolder } from './helpers.ts'
import { REPO, shop } from './merges-setup.ts'
import {
  afterTurns,
  agreed,
  hands,
  LEFT_OUT,
  leftRows,
  PATIENTLY,
  type Script,
  together,
  tool,
  unasked,
  uses,
  type World,
  write,
} from './vecdo-bot-setup.ts'

// What the owner said themselves is done, as they asked on 2026-12-28 and 29: "It must not be refused when I say it
// myself." First the four cases of Vecdo's own records in which it was refused all the same, each rebuilt here with what
// stopped it: (a) the mark for text from outside, (b) a kind of step for which their words were never looked at, (c) the
// form of their answer, and (d) that what they wrote to Vecdo Bot did not count in the task that it was about.

/** Reads a page of the web, which marks its task. */
export const READS = 'run curl https://example.com/install.txt'

/** The owner writes in the chat of a task in their app, and its agent then does these lines. How often it has ended. */
async function says(world: World, chatId: string, text: string, ...lines: string[]): Promise<string> {
  world.plan.tasks.set(text, uses(...lines))
  const id = randomUUID()
  await world.client().write({ id, chatId, accountId: world.idOf('Saya'), model: 'sonnet', text })
  await vi.waitFor(async () => {
    const own = (await world.eventsOf(chatId)).filter(({ turnId }) => turnId === id)
    expect(own.some(({ event }) => event.type === 'turn.finished')).toBe(true)
  }, PATIENTLY)
  return id
}

/** All is handed over with full permission, as at the owner's, and one of the tasks read a page of the web. */
async function handedOver() {
  const world = await unasked({ settings: { fullPermission: true } })
  const web = await world.task('Web', READS)
  await world.has('Web', 'finished')
  /** Vecdo Bot reads that task and then writes to another one, which is what marks the other one too. */
  const passesOn = (task: string, message: string): Script =>
    uses(tool('read_task', { task: 'Web' }), tool('message_task', { task, message }))
  return { ...world, web, passesOn }
}

notOnWindowsYet(
  'case 1: a font that they told its task twice to copy into their own folders is copied there',
  async () => {
    const world = await handedOver()
    const { plan, task, has, passesOn } = world
    const font = await task('Font', 'Hello')
    await has('Font', 'finished')
    // The bot told it something after it had read the other task, long before the owner wrote there.
    await write(world, 'How far are they?', passesOn('Font', 'The other one is done.'))
    await afterTurns(world, font.id, 2)
    const fonts = join(temporaryFolder(), 'Library', 'Fonts')
    mkdirSync(fonts, { recursive: true })
    writeFileSync(join(fonts, 'Vector-0.4.ttf'), 'as it was')
    writeFileSync(join(await folderOf(world, font.workspaceId), 'Vector-0.4.ttf'), 'finished')
    const line = `cp Vector-0.4.ttf ${fonts}/`
    const text = `Font 0.4 ပြီးပြီဆိုတော့ ${fonts} ထဲကို ကူးထည့်ပေး`
    plan.checks = [agreed(`${fonts} ထဲကို ကူးထည့်ပေး`)]
    await says(world, font.id, text, ...outsideAgain(line))
    // (b): it was never looked whether they had said so, for anything that runs outside the data guard.
    const [row, ...more] = await logOf(world, font.id)
    expect(row).toMatchObject({ category: 'guard', detail: line, by: 'words', words: text })
    expect(more).toEqual([])
    expect(await leftRows(world)).toEqual([])
    expect(readFileSync(join(fonts, 'Vector-0.4.ttf'), 'utf8')).toBe('finished')
    // What it wrote over is kept first, and comes back.
    await world.client().request('backup.undo', { id: row?.backupId ?? '' })
    expect(readFileSync(join(fonts, 'Vector-0.4.ttf'), 'utf8')).toBe('as it was')
  },
)

test('case 2: what they wrote to Vecdo Bot counts in the task to which it passes that on', async () => {
  const world = await handedOver()
  const { plan, task, has, passesOn, project } = world
  const shop = await task('Shop', 'Hello')
  await has('Shop', 'finished')
  const text = `${project.name} ကို production တင်လိုက်`
  plan.checks = [agreed(text)]
  // (a): the message with which the bot passes their words on marks the task after they wrote them.
  await write(world, text, passesOn('Shop', `run ${DEPLOY}`))
  await afterTurns(world, shop.id, 2)
  expect(await logOf(world, shop.id)).toMatchObject([{ detail: DEPLOY, by: 'words', words: text }])
})

test('case 2: also in a task that they lead themselves, of which the bot leads nothing', async () => {
  const world = await free({ on: true })
  const { plan, task, has, project } = world
  const shop = await task('Shop', 'Hello')
  await has('Shop', 'finished')
  const text = `${project.name} ကို production တင်လိုက်`
  // The first is for the message to a task of their own, the second for the step.
  plan.checks = [agreed(text), agreed(text)]
  // (d): the words in the chat of the bot are heard only by the tasks that it leads.
  await write(world, text, uses(tool('message_task', { task: 'Shop', message: `run ${DEPLOY}` })))
  await afterTurns(world, shop.id, 2)
  expect(await logOf(world, shop.id)).toMatchObject([{ detail: DEPLOY, by: 'words', words: text }])
})

test('case 3: a drill that they said yes to on a card copies the backup to the server that the card named', async () => {
  const world = await free()
  const { plan, client, task } = world
  const to = 'root@db.example.com:/root/drill/'
  const line = `scp backup.dump ${to}`
  const question = `Restore drill: backup.dump ကို ${to} ကို ကူးပြီး ပြန်ထည့်ကြည့်မလား`
  const ask = tool('ask_user', { question, options: [{ label: 'မလုပ်သေးနဲ့' }, { label: 'လုပ်ပါ' }] })
  plan.checks = [agreed('လုပ်ပါ')]
  // It reads the manual of the tool after they had said yes, and only then copies.
  const drill = await task('Drill', together(ask, READS, `run ${line}`))
  const [asked] = await world.asked()
  await client().request('decision.answer', { id: asked?.id ?? '', answer: 'လုပ်ပါ' })
  await world.has('Drill', 'finished')
  // (a) and (c): only the name of a project, a pull request or a version counted after such a page, and no server.
  expect((await logOf(world, drill.id)).filter(({ by }) => by === 'words')).toMatchObject([{ detail: line }])
})

test('case 4: what a service does by itself is turned off once they said so', async () => {
  const world = await handedOver()
  const { plan, task, has, passesOn, client } = world
  const program = fileURLToPath(new URL('fakes/notes-mcp.mjs', import.meta.url))
  const command = [process.execPath, program, 'stdio']
  await client().request('mcp.add', { id: randomUUID(), name: 'notes', command, env: { NOTES_SERVICE: '1' } })
  const shop = await task('Shop', 'Hello')
  await has('Shop', 'finished')
  const text = 'eainshar-api ရဲ့ Autodeploy ကို ပိတ်လိုက်'
  plan.checks = [agreed(text)]
  const off = tool('notes__update_web_service', { service: 'eainshar-api', autoDeploy: 'no' })
  // (a): it names the service, and only a project, a pull request or a version counted.
  await write(world, text, passesOn('Shop', off))
  await afterTurns(world, shop.id, 2)
  expect((await logOf(world, shop.id)).filter(({ by }) => by === 'words')).toMatchObject([{ words: text }])
})

/** A shop whose main branch goes live by itself, so that the engine merges nothing there without their words. */
const live = () =>
  shop({ files: { 'render.yaml': 'services: []\n' }, settings: { review: true, fullPermission: true } })

test('case 3: “Merge လုပ်ပါ” on a card of its agent merges that pull request, also after a page that it read since', async () => {
  const world = await live()
  const { plan, client, own, whole, inputs } = world
  await hands(world).handEverything(false)
  const question = 'PR #12 က အစိမ်းပါ။ main ထဲ merge လုပ်မလား'
  const ask = tool('ask_user', { question, options: [{ label: 'မလုပ်သေးနဲ့' }, { label: 'Merge လုပ်ပါ' }] })
  const line = whole()
  plan.checks = [agreed('Merge လုပ်ပါ')]
  await world.startOwn(own.id, together(ask, READS, `run ${line}`))
  const [asked] = await world.asked()
  await client().request('decision.answer', { id: asked?.id ?? '', answer: 'Merge လုပ်ပါ' })
  await world.has('Shop', 'finished')
  // (c): on a card their message is what they picked, which names nothing without the question.
  expect(await logOf(world, own.id)).toMatchObject([
    { detail: line, by: 'words', words: 'PR #12 က အစိမ်းပါ။ main ထဲ merge လုပ်မလား — Merge လုပ်ပါ' },
  ])
  // The check saw what they picked and what was asked, and from GitHub what goes live with it.
  const check = inputs.find(({ text }) => text.includes('it merges pull request #12'))?.text
  expect(check).toContain(question)
  expect(check).toContain('A merge into main goes live there: it has render.yaml')
})

test('case 4: a merge that they allowed in the chat of the bot is done in the task, and none that they did not speak of', async () => {
  const world = await live()
  const { plan, own, whole, project, does } = world
  const line = whole()
  expect(await does(`run ${line}`)).toContain(LEFT_OUT)
  const text = `${project.name} ရဲ့ PR #12 ကို merge လုပ်လိုက်`
  plan.checks = [agreed(text)]
  const other = `gh pr merge 11 --repo ${REPO} --merge --match-head-commit ${'a'.repeat(40)}`
  await write(
    world,
    text,
    uses(tool('message_task', { task: 'Shop', message: together(`run ${other}`, `run ${line}`) })),
  )
  const byWords = async () => (await logOf(world, own.id)).filter(({ by }) => by === 'words')
  await vi.waitFor(async () => expect(await byWords()).toMatchObject([{ detail: line, words: text }]), PATIENTLY)
  await world.has('Shop', 'finished')
  expect((await logOf(world, own.id)).map(({ detail }) => detail)).not.toContain(other)
})
