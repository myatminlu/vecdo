import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { PERMISSION } from '@vecdo/protocol'
import { expect, test, vi } from 'vitest'
import { askedOf, free, logOf } from './full-permission-setup.ts'
import { toldOf, withScript } from './lines-read-setup.ts'
import { agreed, finds, leftRows, PATIENTLY, setup, together, type World, writeIn } from './vecdo-bot-setup.ts'

// The four kinds of scripts at which tasks stood still although their user had said "go on": one that the agent wrote
// itself, one of the project, one of a package.json, and one for a server. As most agents write them the policy reads them
// itself, and then nobody is asked and no model reads. Where it cannot, both models do. What does nothing that is the
// user's runs without a card, in each way in which agents may work, and what does is theirs in each of them.

// The lines are of sh, and their folders of macOS and Linux.
const posix = test.skipIf(process.platform === 'win32')

const FILES = {
  'tidy.py': 'import json\nimport sys\n\nprint(len(json.load(open(sys.argv[1]))))\n',
  'rows.json': '[1, 2]\n',
  'look.sh': 'docker ps --filter "name=$1"\ndf -h\n',
  'scripts/report.mjs': "import { readFileSync } from 'node:fs'\n\nconsole.log(readFileSync(process.argv[2]).length)\n",
  'scripts/list.sh': 'ls "$1"\n',
  'package.json': JSON.stringify({
    scripts: { report: 'node scripts/report.mjs rows.json', list: 'cat scripts/list.sh | sh -s scripts' },
  }),
}
/** Three of them as most agents write them. */
const PLAIN = ['python3 tidy.py rows.json', 'sh look.sh web', 'node scripts/report.mjs rows.json', 'pnpm run report']
/** The same three as the policy does not read them, and what the script of each says. */
const UNREAD = {
  'S=sh; $S look.sh web': 'df -h',
  'cat scripts/list.sh | sh -s scripts': 'ls "$1"',
  'pnpm run list': 'ls "$1"',
}
const LINES = Object.keys(UNREAD)
/** A script for a server, which goes there with its line. */
const SERVER = "ssh shop-1 'bash -s -- web' < look.sh"

/** A task with all of these scripts in its folder. `computer`: a chat of This computer. */
async function withKinds(world: World, name: string, computer = false) {
  const made = await withScript(world, name, { computer })
  mkdirSync(join(made.folder, 'scripts'))
  for (const [file, text] of Object.entries(FILES)) made.writes(text, file)
  const runs = (...lines: string[]) =>
    world.start(made.id, together(...lines.map((line) => `run ${line}`), 'The rest.'))
  return { ...made, runs }
}
/** The end of the last answer, which its agent says once all of its lines are done with. */
const REST = /The rest\.$/

posix('a script that Vecdo reads itself needs nobody and no model, whatever kind it is', async () => {
  const world = await setup({ on: false })
  world.plan.readers = () => finds(['money'], 'It pays.')
  const disk = await withKinds(world, 'Disk', true)
  await disk.runs(...PLAIN)
  await world.has('Disk', 'finished')
  expect(await toldOf(world, disk.id)).toMatchObject({ told: 0, ran: PLAIN.length })
  expect([await askedOf(world, disk.id), world.lines()]).toEqual([[], []])
})

posix('where it cannot, both models get the script, and what they find nothing in runs without a card', async () => {
  const world = await setup({ on: false })
  world.plan.readers = () => finds()
  const disk = await withKinds(world, 'Disk', true)
  await disk.runs(...LINES)
  await world.has('Disk', 'finished')
  expect(await toldOf(world, disk.id)).toMatchObject({ told: 0, ran: LINES.length })
  expect(await askedOf(world, disk.id)).toEqual([])
  expect(await logOf(world, disk.id)).toMatchObject(LINES.map((detail) => ({ detail, by: 'read' })))
  const read = world.lines()
  expect(read.map(({ model }) => model)).toEqual(LINES.flatMap(() => ['sonnet', 'opus']))
  for (const [n, [line, script]] of Object.entries(UNREAD).entries()) {
    for (const { text } of read.slice(2 * n, 2 * n + 2)) {
      expect(text).toContain(line)
      expect(text).toContain(script)
    }
  }
})

posix('what is the user’s in one of them is a card, and the rest of the work goes on after it', async () => {
  const world = await setup({ on: false })
  world.plan.readers = ({ text }) =>
    text.includes('df -h') ? finds() : finds(['money'], 'It pays the bill of the shop.')
  const disk = await withKinds(world, 'Disk', true)
  await disk.runs(...LINES)
  for (const line of LINES.slice(1)) {
    await vi.waitFor(async () => expect((await world.asked())[0]?.detail).toBe(line), PATIENTLY)
    const [card] = await world.asked()
    expect(card).toMatchObject({ title: 'Pay, or move money?' })
    expect(card?.consequence).toContain('An AI that read it says: “It pays the bill of the shop.”')
    await world.answer(PERMISSION.no)
  }
  await world.has('Disk', 'finished')
  const { said, told, ran } = await toldOf(world, disk.id)
  expect([told, ran]).toEqual([0, 1])
  expect(said).toMatch(REST)
})

posix('a script for a server that only looks there is written into the line, and then nobody is asked', async () => {
  const world = await setup({ on: false })
  world.plan.readers = () => finds()
  const disk = await withKinds(world, 'Disk', true)
  await disk.runs(SERVER, 'ssh shop-1 docker ps', 'ssh shop-1 df -h')
  await world.has('Disk', 'finished')
  const { said, told, ran } = await toldOf(world, disk.id)
  expect([told, ran]).toEqual([1, 2])
  expect(said).toContain('Who read it found that it only looks there.')
  expect(await askedOf(world, disk.id)).toEqual([])
})

posix('with full permission the guard holds them, and for a server the words of the user are enough', async () => {
  const world = await free()
  world.plan.readers = () => finds(['elsewhere'], 'It starts the container web on shop-1.')
  const shop = await withKinds(world, 'Shop')
  shop.writes('docker start "$1"\n', 'look.sh')
  await shop.runs(...PLAIN, ...LINES, SERVER)
  await world.has('Shop', 'finished')
  const { said, told, ran } = await toldOf(world, shop.id)
  expect([told, ran]).toEqual([0, PLAIN.length + LINES.length])
  expect(said).toMatch(REST)
  // Only what is for the server was read, and nobody doubts any more whether it deletes something there.
  expect(world.lines().map(({ model }) => model)).toEqual(['sonnet', 'opus'])
  const left = await leftRows(world)
  expect(left).toMatchObject([{ detail: SERVER, title: 'Run this on another computer?' }])
  expect(left[0]?.why).toContain('“It starts the container web on shop-1.”')
  world.plan.checks = [agreed('Start web on shop-1')]
  await writeIn(world, shop.id, 'Start web on shop-1 with look.sh', [`run ${SERVER}`])
  expect((await logOf(world, shop.id)).at(-1)).toMatchObject({ detail: SERVER, by: 'words' })
})

posix('where nothing holds them they are read too, and only what is the user’s is a card', async () => {
  const world = await setup({ on: false })
  await world.client().request('project.access', { id: world.project.id, access: 'full' })
  world.plan.readers = ({ text }) => (text.includes('df -h') ? finds(['money'], 'It pays the bill.') : finds())
  const shop = await withKinds(world, 'Shop')
  await shop.runs(...LINES, ...PLAIN)
  const [first = '', ...others] = LINES
  await vi.waitFor(async () => expect((await world.asked())[0]?.detail).toBe(first), PATIENTLY)
  const [card] = await world.asked()
  expect(card).toMatchObject({ title: 'Pay, or move money?' })
  expect(card?.consequence).toContain('An AI that read it says: “It pays the bill.”')
  await world.answer(PERMISSION.once)
  await world.has('Shop', 'finished')
  const { said, told, ran } = await toldOf(world, shop.id)
  expect([told, ran, (await askedOf(world, shop.id)).length]).toEqual([0, PLAIN.length + LINES.length, 1])
  expect(said).toMatch(REST)
  expect(await logOf(world, shop.id)).toMatchObject(others.map((detail) => ({ detail, by: 'read' })))
})

posix('with full permission there too they run as the user let them, and no model reads', async () => {
  const world = await free()
  await world.client().request('project.access', { id: world.project.id, access: 'full' })
  world.plan.readers = () => finds(['money'], 'It pays the bill.')
  const shop = await withKinds(world, 'Shop')
  await shop.runs(...PLAIN, ...LINES)
  await world.has('Shop', 'finished')
  expect(await toldOf(world, shop.id)).toMatchObject({ told: 0, ran: PLAIN.length + LINES.length })
  expect(await logOf(world, shop.id)).toMatchObject(LINES.map((detail) => ({ detail, by: 'fullPermission' })))
  expect([await askedOf(world, shop.id), world.lines()]).toEqual([[], []])
})
