import { expect, test, vi } from 'vitest'
import { askedOf, free, logOf } from './full-permission-setup.ts'
import { READ, withScript } from './lines-read-setup.ts'
import {
  afterTurns,
  DAY,
  finds,
  MINUTE,
  PATIENTLY,
  setup,
  times,
  together,
  tool,
  type World,
  wordsOf,
} from './vecdo-bot-setup.ts'

// What a follow-up does that only reads and reports: nobody is asked in it, so what Vecdo knows to change something is
// refused there. What it only cannot tell both models read, as elsewhere, and both have to find that it does nothing of
// their list. And what it is too early to say one more look may say, which it plans itself: one, that only reads too.

// The lines are of sh.
const posix = test.skipIf(process.platform === 'win32')

const REFUSED = 'This run only reads and reports'
/** A time as an agent writes it, in the time of this computer. */
const local = (at: number) => new Date(at - new Date(at).getTimezoneOffset() * MINUTE).toISOString().slice(0, 16)

/** A task with two scripts that Vecdo cannot read first, and a look that only reads, which does these lines. */
async function looks(world: World, ...lines: string[]) {
  const shop = await withScript(world, 'Shop')
  shop.writes('print 2\n', 'more.sh')
  const look = { when: local(Date.now() + DAY), title: 'Check the shop', task: together(...lines, 'The rest.') }
  await world.start(shop.id, tool('follow_up', look))
  await afterTurns(world, shop.id, 1)
  const said = async (turns: number) => {
    await afterTurns(world, shop.id, turns)
    return wordsOf(world, shop.id)
  }
  const planned = async () =>
    (await world.client().request('followup.list', {})).filter(({ chatId }) => chatId === shop.id)
  return { ...shop, said, planned }
}

for (const [how, begins] of [
  ['while the user is asked', () => setup({ on: false })],
  ['with full permission', () => free({ on: false })],
] as const)
  posix(
    `${how}, a look runs what both who read it find nothing in, and nothing that Vecdo knows to change something`,
    async () => {
      const world = await begins()
      world.plan.readers = ({ text }) => (text.includes('print 2') ? finds(['files'], 'It writes a file.') : finds())
      const more = 'S=sh; $S more.sh'
      const changes = ['git push origin HEAD', 'ssh shop-1 systemctl restart shop', 'gh release create v1']
      const shop = await looks(world, ...[READ, more, ...changes, 'ls'].map((line) => `run ${line}`))
      world.clock.ahead += DAY + MINUTE
      const said = await shop.said(2)
      expect([times(said, 'I would run it now'), times(said, REFUSED)]).toEqual([2, 1 + changes.length])
      expect(said).toMatch(/The rest\.$/)
      // Nobody is asked, nothing is left for them, and nobody was shown what Vecdo knows itself.
      expect(await askedOf(world, shop.id)).toEqual([])
      const read = world.lines().map(({ text }) => text)
      expect(read).toHaveLength(4)
      for (const line of changes) expect(read.some((text) => text.includes(line))).toBe(false)
      expect((await logOf(world, shop.id)).map(({ detail }) => detail)).toEqual([READ])
      expect(world.inputs.filter(({ readOnly }) => readOnly).length).toBeGreaterThan(0)
    },
  )

posix('where one of the two finds something in a line of a look, it does not run', async () => {
  const world = await setup({ on: false })
  // First its agent hears what one of them says, and may write it in another way.
  const shop = await looks(world, `run ${READ}`, `run ${READ}`)
  world.plan.readers = ({ model }) => (model === 'opus' ? finds(['elsewhere'], 'It starts the shop anew.') : finds())
  world.clock.ahead += DAY + MINUTE
  const said = await shop.said(2)
  const told = ['I would run it now', 'It starts the shop anew.', REFUSED].map((part) => times(said, part))
  expect(told).toEqual([0, 1, 1])
})

posix('where nobody can read a line of a look, it does not run', async () => {
  const world = await setup({ on: false })
  const shop = await looks(world, `run ${READ}`)
  world.clock.ahead += DAY + MINUTE
  const said = await shop.said(2)
  expect([times(said, 'I would run it now'), times(said, REFUSED)]).toEqual([0, 1])
})

posix(
  'a look may plan one more that only reads too, half an hour later at the earliest, and nothing else',
  async () => {
    const world = await setup({ on: false })
    const soon = local(Date.now() + DAY + 5 * MINUTE)
    const again = (title: string, more: object = {}) => tool('follow_up', { when: soon, title, task: 'ls', ...more })
    const shop = await looks(
      world,
      ...[again('Remove it', { changes: true }), again('Look again'), again('And again')],
      tool('new_task', { task: 'Fix it', name: 'Fix it' }),
    )
    world.clock.ahead += DAY + MINUTE
    const begun = Date.now()
    const said = await shop.said(2)
    // One that may change something, and a task of its own.
    expect(times(said, REFUSED)).toBe(2)
    expect(said).toContain('This look has planned "Look again" already, and it plans one at most.')
    const planned = await shop.planned()
    expect(planned.map(({ title, onlyReads, status }) => [title, onlyReads, status])).toEqual(
      expect.arrayContaining([
        ['Check the shop', true, 'started'],
        ['Look again', true, 'waiting'],
      ]),
    )
    expect(planned).toHaveLength(2)
    const next = planned.find(({ title }) => title === 'Look again')
    expect(next?.dueAt).toBeGreaterThanOrEqual(begun + 30 * MINUTE)
    // It is one that only reads, too.
    world.clock.ahead += DAY
    await shop.said(3)
    await vi.waitFor(() => expect(world.inputs.filter(({ readOnly }) => readOnly)).toHaveLength(2), PATIENTLY)
  },
)

posix('after some looks in a row without a word of the user it hears how many these are', async () => {
  const world = await setup({ on: false })
  const at = (days: number) => local(Date.now() + days * DAY)
  const third = tool('follow_up', { when: at(3), title: 'Third', task: 'ls' })
  const shop = await looks(world, tool('follow_up', { when: at(2), title: 'Second', task: third }))
  world.clock.ahead += DAY + MINUTE
  expect(await shop.said(2)).not.toContain('looks in a row')
  world.clock.ahead += DAY
  expect(await shop.said(3)).toContain('These are 2 looks in a row here without a word of the user')
})
