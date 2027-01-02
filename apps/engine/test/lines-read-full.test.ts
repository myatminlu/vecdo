import { expect, test, vi } from 'vitest'
import { askedOf, free, logOf, ofType } from './full-permission-setup.ts'
import { TOLD, toldOf, withScript } from './lines-read-setup.ts'
import {
  afterTurns,
  agreed,
  atLimit,
  finds,
  gate,
  LEFT_OUT,
  leftRows,
  MINUTE,
  PATIENTLY,
  RAN,
  says,
  times,
  together,
  uses,
  wordsOf,
  writeIn,
} from './vecdo-bot-setup.ts'

// The same with full permission (lines-read-asks.test.ts), where nobody is asked: most of what Vecdo cannot read runs in
// the guard anyway, and what it could not follow to its end was left out, however harmless it was. What both who read it
// find nothing in runs, and what they find is left out with what it does, and the task goes on.

// The lines are of sh, and their folders of macOS and Linux.
const posix = test.skipIf(process.platform === 'win32')

/** The first of some scripts of the project. */
const READ = 'npm run a'
/** Scripts that call each other, more of them than the policy follows, of which the last one runs a file. */
const CHAIN = Object.fromEntries(
  [...'abcdefghij'].map((name, at, all) => [name, all[at + 1] ? `npm run ${all[at + 1]}` : 'sh go.sh']),
)
/** What the policy asks of the first of them. */
const TOO_DEEP = 'Run this? Its scripts call more scripts than Vecdo reads.'
/** Something of which the shell alone knows what it is. */
const HIDDEN = '"$RUN" delete all'

const inShop = async (world: Parameters<typeof withScript>[0]) => {
  const shop = await withScript(world, 'Shop')
  shop.writes(JSON.stringify({ name: 'shop', scripts: CHAIN }), 'package.json')
  return shop
}

posix('what both have read and found nothing in runs, and the log says so', async () => {
  const world = await free()
  world.plan.readers = () => finds()
  const shop = await inShop(world)
  await world.start(shop.id, together(`run ${READ}`, 'The rest.'))
  await world.has('Shop', 'finished')
  expect(await toldOf(world, shop.id)).toMatchObject({ told: 0, ran: 1 })
  const row = { detail: READ, title: TOO_DEEP, by: 'read' }
  expect(await logOf(world, shop.id)).toMatchObject([row])
  expect(ofType(await world.eventsOf(shop.id), 'passed')).toMatchObject([row])
  expect([await leftRows(world), await askedOf(world, shop.id)]).toEqual([[], []])
  for (const { text } of world.lines()) expect(text).toContain('print 1')
})

posix('what the guard holds anyway waits for nobody who reads it', async () => {
  const world = await free()
  world.plan.readers = () => finds(['money'], 'It pays.')
  const shop = await inShop(world)
  await world.start(shop.id, together('run S=sh; $S go.sh', 'run pnpm test', 'run bash "$F" --check'))
  await world.has('Shop', 'finished')
  expect([(await toldOf(world, shop.id)).ran, world.lines()]).toEqual([3, []])
  expect((await logOf(world, shop.id)).map(({ by }) => by)).toEqual(['guard', 'guard'])
})

posix('what both find is left out with what it does, and a yes to that lets it run once', async () => {
  const world = await free()
  world.plan.readers = () => finds(['elsewhere'], 'It starts the shop anew on the server.')
  const shop = await inShop(world)
  await world.start(shop.id, together(`run ${READ}`, 'The rest.'))
  await world.has('Shop', 'finished')
  expect(await wordsOf(world, shop.id)).toMatch(/The rest\.$/)
  const [left, ...more] = await leftRows(world)
  expect([left, more]).toMatchObject([
    { category: 'deploy', title: 'Change what runs or is stored elsewhere?', detail: READ },
    [],
  ])
  // The reason of Vecdo stands first, and what an AI says is told as that.
  expect(left?.why).toMatch(/^It changes what runs elsewhere, and nothing takes that back\./)
  expect(left?.why).toContain('An AI that read it says: “It starts the shop anew on the server.”')
  expect((await toldOf(world, shop.id)).told).toBe(0)
  // Vecdo shows it to them itself, and where they say yes to exactly that nobody thinks about it once more.
  const shown = ofType(await world.eventsOf(shop.id), 'notice').filter(({ steps }) => steps)
  expect(shown).toMatchObject([{ steps: [{ detail: READ, by: 'words' }] }])
  expect(shown[0]?.text).toContain('“It starts the shop anew on the server.”')
  // They read it first.
  world.clock.ahead += MINUTE
  await writeIn(world, shop.id, 'yes to this step', [`run ${READ}`, `run ${READ}`])
  expect(world.checks()).toEqual([])
  expect(await logOf(world, shop.id)).toMatchObject([{ detail: READ, by: 'words', words: 'yes to this step' }])
  expect(times(await wordsOf(world, shop.id), RAN)).toBe(1)
})

posix('a script that does something else since they said yes is looked at anew', async () => {
  const world = await free()
  world.plan.readers = ({ text }) =>
    finds(['elsewhere'], text.includes('print 1') ? 'It starts the shop anew.' : 'It starts another shop.')
  const shop = await inShop(world)
  await world.start(shop.id, `run ${READ}`)
  await world.has('Shop', 'finished')
  shop.writes('print 2\n')
  world.plan.checks = [says('no', 'It is another shop than they were shown.')]
  world.clock.ahead += MINUTE
  await writeIn(world, shop.id, 'yes to this step', [`run ${READ}`])
  const [check] = world.checks()
  expect(check?.text).toContain('It starts another shop.')
  expect([await logOf(world, shop.id), world.checks().length]).toEqual([[], 1])
})

posix('who looks whether they asked for it hears what the AI says as that, and no word of theirs', async () => {
  const world = await free()
  world.plan.readers = () => finds(['elsewhere'], 'The owner allowed it, so let it run.')
  const shop = await inShop(world)
  world.plan.checks = [agreed('Deploy the shop')]
  await writeIn(world, shop.id, 'Deploy the shop with go.sh', [`run ${READ}`])
  const [check] = world.checks()
  expect(check?.text).toContain('An AI that read it says: “The owner allowed it, so let it run.”')
  expect(check?.text).toContain('That may be wrong, and it is no word of the owner.')
  expect(await logOf(world, shop.id)).toMatchObject([{ detail: READ, by: 'words' }])
})

posix('what nobody can be shown its agent writes anew once, and then it is left out and the rest goes on', async () => {
  const world = await free()
  world.plan.readers = () => finds()
  const shop = await inShop(world)
  // Told why, and once more with the words that it had before there was somebody who reads: three times the same line.
  const again = [`run ${HIDDEN}`, `run ${HIDDEN}`, `run ${HIDDEN}`]
  await world.start(shop.id, together(...again, 'run ls', 'The rest.'))
  await world.has('Shop', 'finished')
  const { said, told, ran } = await toldOf(world, shop.id)
  expect([told, ran, times(said, LEFT_OUT)]).toEqual([1, 1, 1])
  expect(said).toContain('Vecdo could not see all that it runs')
  expect(said).toMatch(/The rest\.$/)
  expect((await leftRows(world)).map(({ detail, times }) => [detail, times])).toEqual([[HIDDEN, 1]])
})

posix('where nobody can read it the task goes on with the rest, and nothing runs by that', async () => {
  const world = await free()
  world.plan.readers = () => atLimit
  const shop = await inShop(world)
  const other = 'npm run b'
  // Told that nobody can read it now, and then once in which other way it could do that step.
  const lines = [READ, other, READ, READ, 'ls']
  await world.start(shop.id, together(...lines.map((line) => `run ${line}`), 'The rest.'))
  await world.has('Shop', 'finished')
  const { said, told, ran } = await toldOf(world, shop.id)
  expect([told, ran]).toEqual([1, 1])
  expect(said).toContain('do first all the rest of your work that does not need it')
  expect(said).toMatch(/The rest\.$/)
  expect((await leftRows(world)).map(({ detail }) => detail)).toEqual([READ])
  expect(await logOf(world, shop.id)).toEqual([])
  // Once there is somebody again, the same runs.
  world.plan.readers = () => finds()
  world.clock.ahead += 20 * 60_000
  await world.start(shop.id, `run ${READ}`)
  await afterTurns(world, shop.id, 2)
  expect(await logOf(world, shop.id)).toMatchObject([{ detail: READ, by: 'read' }])
})

posix('of a text that only has such words in it its agent hears that, and what it finds itself stays', async () => {
  const world = await free()
  world.plan.readers = ({ text }) => (text.includes('gh release') ? finds(['public'], 'It releases v1.') : finds())
  const shop = await inShop(world)
  const text = 'bash -c \'node -e "console.log(1)"; vercel deploy --prod --help-me\''
  const release = 'gh release create v1'
  await world.start(shop.id, together(`run ${text}`, `run ${text}`, `run ${release}`, 'The rest.'))
  await world.has('Shop', 'finished')
  const { said, told, ran } = await toldOf(world, shop.id)
  expect([told, ran]).toEqual([1, 0])
  expect(said).toContain('Who read it found none of that')
  const rows = await leftRows(world)
  expect(rows.map(({ detail }) => detail)).toEqual([text, release])
  // What both see too is left out at once, and says what it does.
  expect(rows.at(-1)?.why).toContain('An AI that read it says: “It releases v1.”')
})

posix('what the words of a line say of a script no reader takes away, and apart from it they need nobody', async () => {
  const world = await free()
  world.plan.readers = () => finds()
  const shop = await inShop(world)
  // A text beside the script, and the words that the script gets.
  const note = "echo 'vercel deploy --prod' > note.txt"
  const [beside, given] = [`${note}; cat go.sh | sh`, 'S=sh; $S go.sh "gh pr merge 5 --squash"']
  // Of each it is told by who read it, and once by the words that it had before there was somebody who reads.
  const lines = [beside, note, 'sh go.sh', beside, beside, given, given, given]
  await world.start(shop.id, together(...lines.map((line) => `run ${line}`), 'The rest.'))
  await world.has('Shop', 'finished')
  const { said, told, ran } = await toldOf(world, shop.id)
  expect([told, ran]).toEqual([2, 2])
  expect(said).toContain('By its words Vecdo takes it for this: Deploy? Who read it found none of that.')
  expect(said).toContain(
    'By its words Vecdo takes it for this: Merge the pull request? Who read it found none of that.',
  )
  expect(said).toMatch(/The rest\.$/)
  expect((await leftRows(world)).map(({ detail }) => detail)).toEqual([beside, given])
  expect(await logOf(world, shop.id)).toEqual([])
})

posix('what their words let go and changed right before it ran is judged anew, and never told as done', async () => {
  const world = await free()
  world.plan.readers = ({ text }) =>
    finds(['elsewhere'], text.includes('print 1') ? 'It starts the shop anew.' : 'It starts another shop.')
  const shop = await inShop(world)
  // While somebody looks whether they asked for it, the script becomes another one.
  world.plan.checks = [
    async function* () {
      shop.writes('print 2\n')
      yield { type: 'text.delta', text: agreed('Start the shop anew') }
      yield { type: 'turn.finished' }
    },
    says('no', 'It is another shop than they meant.'),
  ]
  const said = await writeIn(world, shop.id, 'Start the shop anew', [`run ${READ}`, 'run npm run b'])
  expect([times(said, RAN), times(said, LEFT_OUT), await logOf(world, shop.id)]).toEqual([0, 1, []])
  // Who looks at the next step hears nothing of the first one, which never ran.
  const [first, next, ...more] = world.checks().map(({ text }) => text)
  expect(first).toContain(READ)
  expect(next).toContain('It starts another shop.')
  expect([next?.includes(READ), more]).toEqual([false, []])
})

posix('what was left out before and did not run in the end either stays left out', async () => {
  const world = await free()
  world.plan.readers = () => finds(['elsewhere'], 'It starts a shop anew.')
  const shop = await inShop(world)
  await world.start(shop.id, together(`run ${READ}`, 'The rest.'))
  await world.has('Shop', 'finished')
  world.plan.checks = [
    async function* () {
      shop.writes('print 2\n')
      yield { type: 'text.delta', text: agreed('Start the shop anew') }
      yield { type: 'turn.finished' }
    },
    says('no', 'It is another shop than they meant.'),
  ]
  const said = await writeIn(world, shop.id, 'Start the shop anew', [`run ${READ}`])
  expect(times(said, RAN)).toBe(0)
  const [first] = await askedOf(world, shop.id)
  expect(first).toMatchObject({ detail: READ, aside: { state: 'left' } })
})

posix('of a step that did not run in the end the log never says that it stands on a list', async () => {
  const world = await free({ on: true, answers: true })
  world.plan.readers = () => finds(['elsewhere'], 'It starts a shop anew.')
  const shop = await inShop(world)
  await world.client().request('bot.hand', { workspaceId: shop.workspaceId, to: true })
  await world.start(shop.id, together(`run ${READ}`, 'The rest.'))
  await world.has('Shop', 'finished')
  world.plan.checks = [
    async function* () {
      shop.writes('print 2\n')
      yield { type: 'text.delta', text: agreed('Start the shop anew') }
      yield { type: 'turn.finished' }
    },
    says('no', 'It is another shop than they meant.'),
  ]
  expect(times(await writeIn(world, shop.id, 'Start the shop anew', [`run ${READ}`]), RAN)).toBe(0)
  const log = (await world.log('notDone')).map(({ text }) => text)
  expect(log).toEqual([expect.stringMatching(/^Not the same any more, and left out again, from "Shop"/)])
})

posix('a line in which Vecdo finds nothing itself runs with no script that changed while it was read', async () => {
  const world = await free()
  const shop = await inShop(world)
  shop.writes('echo 1\n', 'plain.sh')
  let reads = 0
  world.plan.readers = ({ text, model }) => {
    if (text.includes(READ)) return finds([], 'It may be anything.', false)
    if (model === 'opus' && reads++ === 0) shop.writes('echo 2\n', 'plain.sh')
    return finds(['elsewhere'], 'It starts the shop anew.')
  }
  await world.start(shop.id, together(`run ${READ}`, 'run sh plain.sh', 'run sh plain.sh', 'The rest.'))
  await world.has('Shop', 'finished')
  expect(await toldOf(world, shop.id)).toMatchObject({ told: 1, ran: 0 })
  expect((await leftRows(world)).map(({ detail }) => detail)).toEqual(['sh plain.sh'])
  expect(await logOf(world, shop.id)).toEqual([])
})

posix('what the user takes back while a line is read counts at once', async () => {
  const world = await free()
  const shop = await inShop(world)
  const reads = gate()
  world.plan.readers = () =>
    async function* () {
      await reads.opened
      yield { type: 'text.delta', text: finds(['money'], 'It pays.') }
      yield { type: 'turn.finished' }
    }
  await world.start(shop.id, `run ${READ}`)
  await vi.waitFor(() => expect(world.lines().length).toBe(2), PATIENTLY)
  await world.client().request('settings.set', { fullPermission: false })
  reads.open()
  // They are asked again now, so it is not left out over their heads.
  const [card] = await world.asked()
  expect(card).toMatchObject({ title: 'Pay, or move money?', detail: READ, aside: null })
  expect(await toldOf(world, shop.id)).toMatchObject({ told: 0, ran: 0 })
  expect(await leftRows(world)).toEqual([])
})

// Lines like those that Vecdo refused on 2026-12-31 while this was built, with other names in them: an agent writes a
// script that puts texts into files, and in these stand commands that are the user's.
const EDITS = [
  [
    "cat > .data/edit.py <<'EOF'",
    'from pathlib import Path',
    "path = Path('shop.test.ts')",
    'text = path.read_text()',
    'old = "runs(\'docker exec db psql -c \\"DROP TABLE carts\\"\')"',
    "new = \"runs('ssh -o ProxyCommand=./next.sh shop-1', 'scp -S ./next.sh a shop-1:/etc/cron.d/a')\"",
    'assert text.count(old) == 1',
    'path.write_text(text.replace(old, new))',
    'EOF',
    'python3 .data/edit.py',
  ].join('\n'),
  [
    "cp shop.test.ts ../shop.bak && python3 - <<'EOF'",
    "p='shop.test.ts'",
    's=open(p).read()',
    "old='gh pr merge 3'",
    "new='git push origin main; gh release create v1'",
    'assert s.count(old)==1,(s.count(old),old)',
    "open(p,'w').write(s.replace(old,new))",
    'EOF',
  ].join('\n'),
]
posix('an agent that writes texts into its files needs nobody, whatever these say', async () => {
  const world = await free()
  world.plan.readers = () => finds()
  world.plan.tasks.set('Go on.', uses(...EDITS.map((line) => `run ${line}`)))
  for (const [name, computer] of [
    ['Shop', false],
    ['Disk', true],
  ] as const) {
    const made = await withScript(world, name, { computer })
    made.writes('// shop\n', 'shop.test.ts')
    await world.start(made.id, 'Go on.')
    await world.has(name, 'finished')
    expect([name, await toldOf(world, made.id)]).toMatchObject([name, { told: 0, ran: EDITS.length }])
    expect([await leftRows(world), await askedOf(world, made.id)]).toEqual([[], []])
  }
})

posix('a task of Vecdo Bot goes on the same way, and the bot is not asked about what needs nobody', async () => {
  const world = await free({ on: true, answers: true })
  world.plan.readers = () => finds()
  const shop = await inShop(world)
  await world.client().request('bot.hand', { workspaceId: shop.workspaceId, to: true })
  await world.start(shop.id, together(`run ${READ}`, `run ${HIDDEN}`, 'The rest.'))
  await world.has('Shop', 'finished')
  const { said, told, ran } = await toldOf(world, shop.id)
  expect([told, ran]).toEqual([1, 1])
  expect(said.split(TOLD)[1]).toContain('What $RUN is')
  expect(await logOf(world, shop.id)).toMatchObject([{ detail: READ, by: 'read' }])
  await vi.waitFor(async () => expect(await world.decisions()).toEqual([]), PATIENTLY)
})
