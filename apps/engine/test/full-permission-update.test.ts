import { CONTINUE, PERMISSION, turningOn } from '@vecdo/protocol'
import { expect, test, vi } from 'vitest'
import { terminalSigner } from '../src/device-key.ts'
import { askedOf, logOf, ofType, SCRIPT } from './full-permission-setup.ts'
import { connect } from './helpers.ts'
import {
  LEFT_OUT,
  PATIENTLY,
  RAN,
  type Script,
  settled,
  setup,
  uses,
  type World,
  waits,
  wordsOf,
} from './vecdo-bot-setup.ts'

// Full permission for who has Vecdo already, as the owner decided on 2026-12-27: after an update an app turns it on by
// itself, once, and tells the user. What they say themselves counts from then on, whatever update comes, and nothing that
// waited for their yes runs because of it. The notice is in apps/desktop/test/full-permission.test.ts.

/** What the user has from before: what Vecdo cannot read first is asked, which full permission lets run at once. */
const before = { askBefore: { push: true, publish: true, branch: false, backedUp: false, unread: true } }
const updated = () => setup({ on: false, settings: before })

const settingsOf = ({ client }: Pick<World, 'client'>) => client().request('settings.get', {})
const begin = ({ client }: Pick<World, 'client'>) => client().request('permission.begin', { answerAfter: 15 })
const SAID = { code: 'invalid', message: 'The user has said already whether agents work with full permission' }
const passed = async ({ client }: Pick<World, 'client'>) => (await client().request('passed.list', {})).passed

test('after an update an app turns it on once, and the notice comes until it is closed, also after a restart', async () => {
  const world = await updated()
  const { client, restart } = world
  // The engine alone turns nothing on: somebody has to be there who can read of it.
  expect((await settingsOf(world)).fullPermission).toBeNull()
  await restart()
  expect((await settingsOf(world)).fullPermission).toBeNull()

  const on = { fullPermission: true, answerAfter: 15, askBefore: before.askBefore }
  expect(await begin(world)).toMatchObject({ ...on, fullPermissionBegan: { told: false, asks: [] } })
  // Another window, or the next start: it is on, and began once.
  await expect(begin(world)).rejects.toMatchObject(SAID)
  await restart()
  expect(await settingsOf(world)).toMatchObject({ ...on, fullPermissionBegan: { told: false } })
  await expect(begin(world)).rejects.toMatchObject(SAID)

  // Closed without a word, it stays on and is not told again.
  await client().request('permission.told', {})
  await restart()
  expect(await settingsOf(world)).toMatchObject({ ...on, fullPermissionBegan: { told: true } })
})

test('who turned it off keeps it off, whatever update comes', async () => {
  const world = await updated()
  const { client, restart } = world
  await begin(world)
  const off = await client().request('settings.set', { fullPermission: false })
  expect(off.fullPermissionBegan ?? null).toBeNull()
  for (const _ of ['an update', 'the next one']) {
    await restart()
    await expect(begin(world)).rejects.toMatchObject(SAID)
    expect((await settingsOf(world)).fullPermission).toBe(false)
  }
  // Nor when only their signature still says that they said something.
  await client().request('settings.set', { fullPermission: null })
  await expect(begin(world)).rejects.toMatchObject(SAID)
  expect((await settingsOf(world)).fullPermission).toBeNull()
  // Turned on again by themselves, nobody tells them what they know.
  const on = await client().request('settings.set', turningOn({ answerAfter: null }))
  expect(on.fullPermission).toBe(true)
  expect(on.fullPermissionBegan ?? null).toBeNull()
})

test('the time for questions that came with it goes with it, and one that the user set stays', async () => {
  const off = async ({ client }: World) => client().request('settings.set', { fullPermission: false })
  const world = await updated()
  await begin(world)
  // An update leaves nothing changed for who turns it off: a question waits for them as long as it did before.
  expect(await off(world)).toMatchObject({ fullPermission: false, answerAfter: null })
  await world.restart()
  expect(await settingsOf(world)).toMatchObject({ fullPermission: false, answerAfter: null })
})

test('a time for questions that the user set themselves stays when they turn it off', async () => {
  const world = await updated()
  await begin(world)
  // Also when it is the same one.
  await world.client().request('settings.set', { answerAfter: 15 })
  const off = await world.client().request('settings.set', { fullPermission: false })
  expect(off).toMatchObject({ fullPermission: false, answerAfter: 15 })
})

test.each([true, false])('who chose at the first launch hears nothing of an update: %s', async (fullPermission) => {
  const world = await setup({ on: false, settings: { fullPermission } })
  await expect(begin(world)).rejects.toMatchObject(SAID)
  expect(await settingsOf(world)).toMatchObject({ fullPermission })
  expect((await settingsOf(world)).fullPermissionBegan ?? null).toBeNull()
})

test('a terminal beside an app does not turn it on, and nobody else says how it began', async () => {
  const world = await updated()
  const { data, engine, client } = world
  const refused = { code: 'unauthorized' }
  for (const other of [await connect(engine(), terminalSigner(data)), await connect(engine(), null)]) {
    await expect(other.request('permission.begin', {})).rejects.toMatchObject(refused)
    await expect(other.request('permission.told', {})).rejects.toMatchObject(refused)
  }
  expect((await settingsOf(world)).fullPermission).toBeNull()
  await begin(world)
  const began = (await settingsOf(world)).fullPermissionBegan
  await client().request('settings.set', { fullPermissionBegan: null, review: false } as never)
  expect((await settingsOf(world)).fullPermissionBegan).toEqual(began)
})

test('what the user set to ask first still asks', async () => {
  const world = await updated()
  const { client, project, task, asked, answer } = world
  await client().request('project.fullPermission', { project: project.id, on: false })
  await begin(world)
  expect((await client().request('project.list', {})).find(({ id }) => id === project.id)?.fullPermission).toBe(false)
  await task('Shop', `run ${SCRIPT}`)
  expect(await asked()).toMatchObject([{ detail: SCRIPT }])
  await answer(PERMISSION.no)
  // This computer goes by its own word alone.
  const { id } = await client().request('project.computer', { id: crypto.randomUUID() })
  const computer = (await client().request('project.list', {})).find((one) => one.id === id)
  expect(computer?.fullPermission ?? null).toBeNull()
})

/** A task that waited for a yes when Vecdo was updated, and which asks again as its agent goes on. */
async function waiting(wants: Script = uses(`run ${SCRIPT}`)) {
  const world = await updated()
  world.plan.tasks.set(CONTINUE, wants)
  const shop = await world.task('Shop', `run ${SCRIPT}`)
  expect(await world.asked()).toMatchObject([{ detail: SCRIPT }])
  await world.restart()
  const asksAgain = () =>
    vi.waitFor(async () => expect((await askedOf(world, shop.id)).filter(waits)).toHaveLength(1), PATIENTLY)
  const nothingRan = async () => {
    await settled()
    expect(await passed(world)).toEqual([])
    const said = await wordsOf(world, shop.id)
    expect(said).not.toContain(RAN)
    expect(said).not.toContain(LEFT_OUT)
  }
  return { world, shop, asksAgain, nothingRan }
}

test.each(['before its agent goes on', 'after its agent asked again'])(
  'what waited for a yes at the update waits on, turned on %s',
  async (when) => {
    const { world, shop, asksAgain, nothingRan } = await waiting()
    if (when.startsWith('after')) await asksAgain()
    expect((await begin(world)).fullPermissionBegan).toMatchObject({ asks: [shop.id] })
    await asksAgain()
    await nothingRan()
    // Also when the engine starts once more, and in the moment in which the user closes the notice.
    await world.restart()
    await world.client().request('permission.told', {})
    await asksAgain()
    await nothingRan()

    // A task that waited for nothing works with it at once.
    const other = await world.task('Other', `run ${SCRIPT}`)
    await world.has('Other', 'finished')
    expect(await wordsOf(world, other.id)).toContain(RAN)
    expect(await logOf(world, other.id)).toMatchObject([{ detail: SCRIPT, by: 'fullPermission' }])
    expect(await askedOf(world, other.id)).toEqual([])

    // Their yes is what lets it go, and from then on nothing asks there.
    const [card] = (await askedOf(world, shop.id)).filter(waits)
    await world.client().request('decision.answer', { id: card?.id ?? '', answer: PERMISSION.once })
    await world.has('Shop', 'finished')
    expect(await wordsOf(world, shop.id)).toContain(RAN)
    expect((await settingsOf(world)).fullPermissionBegan).toMatchObject({ told: true, asks: [] })
  },
)

test('a no there is no yes to full permission: what they refused stays refused until they write there', async () => {
  const { world, shop, asksAgain, nothingRan } = await waiting()
  await begin(world)
  await asksAgain()
  const [card] = (await askedOf(world, shop.id)).filter(waits)
  await world.client().request('decision.answer', { id: card?.id ?? '', answer: PERMISSION.no })
  await world.has('Shop', 'finished')
  await nothingRan()
  expect((await settingsOf(world)).fullPermissionBegan?.asks).toEqual([shop.id])
  // Also when Vecdo starts once more. Only what they write there lets it go on.
  await world.restart()
  expect((await settingsOf(world)).fullPermissionBegan?.asks).toEqual([shop.id])
  await world.start(shop.id, `run ${SCRIPT}`)
  await vi.waitFor(async () => expect(await wordsOf(world, shop.id)).toContain(RAN), PATIENTLY)
  expect((await settingsOf(world)).fullPermissionBegan?.asks).toEqual([])
})

test('a yes to one of two that wait lets only that one go', async () => {
  const other = `${SCRIPT} again`
  const { world, shop } = await waiting(async function* (input) {
    const said = await Promise.all([SCRIPT, other].map((line) => input.permit(line)))
    yield { type: 'text.delta', text: said.map(({ allowed }) => String(allowed)).join() }
    yield { type: 'turn.finished' }
  })
  await begin(world)
  const cards = async () => (await askedOf(world, shop.id)).filter(waits)
  await vi.waitFor(async () => expect(await cards()).toHaveLength(2), PATIENTLY)
  const answer = async (detail: string, said: string) => {
    const card = (await cards()).find((one) => one.detail === detail)
    await world.client().request('decision.answer', { id: card?.id ?? '', answer: said })
  }
  await answer(SCRIPT, PERMISSION.once)
  await settled()
  expect(await cards()).toMatchObject([{ detail: other }])
  expect((await settingsOf(world)).fullPermissionBegan?.asks).toEqual([shop.id])
  await answer(other, PERMISSION.no)
  await world.has('Shop', 'finished')
  expect(await wordsOf(world, shop.id)).toContain('true,false')
  expect(await passed(world)).toEqual([])
  expect((await settingsOf(world)).fullPermissionBegan?.asks).toEqual([shop.id])
})

test('it goes on with full permission once the user writes there', async () => {
  const { world, shop, asksAgain, nothingRan } = await waiting()
  await begin(world)
  await asksAgain()
  await nothingRan()
  const { client } = world
  const last = (await client().request('chat.list', {})).find(({ id }) => id === shop.id)?.lastTurn
  await client().request('turn.stop', { id: last?.id ?? '' })
  // To stop it says nothing of what it may do.
  expect((await settingsOf(world)).fullPermissionBegan?.asks).toEqual([shop.id])
  await world.start(shop.id, `run ${SCRIPT}`)
  await vi.waitFor(async () => expect(await wordsOf(world, shop.id)).toContain(RAN), PATIENTLY)
  expect((await settingsOf(world)).fullPermissionBegan?.asks).toEqual([])
  expect(await logOf(world, shop.id)).toMatchObject([{ detail: SCRIPT, by: 'fullPermission' }])
  expect(ofType(await world.eventsOf(shop.id), 'decision.answered')).toEqual([])
})
