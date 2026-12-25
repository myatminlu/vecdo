import { randomUUID } from 'node:crypto'
import type { ChatEvent, TurnEvent } from '@vecdo/protocol'
import { expect, test, vi } from 'vitest'
import { temporaryRepository } from './helpers.ts'
import { PATIENTLY, setup, tool } from './vecdo-bot-setup.ts'

// The cards with which Vecdo Bot renames a project (cards/rename-project.ts) and hides it from the sidebar
// (cards/hide-project.ts).

type Asked = Extract<TurnEvent, { type: 'card.asked' }>

async function world() {
  const own = await setup()
  const { client, tell, chat } = own
  const cards = () =>
    chat.events.flatMap(({ event }: ChatEvent): Asked[] => (event.type === 'card.asked' ? [event] : []))
  const shown = async (kind: string, values: object) => {
    const before = cards().length
    const said = await tell('As I said', tool('prepare_card', { kind, values }))
    const [asked] = cards().slice(before)
    if (!asked) throw new Error(said)
    return asked
  }
  /** What the press did. The answer comes before that on a busy computer. */
  const press = async ({ cardId, words }: Asked) => {
    const card = await client().request('bot.pressCard', { id: cardId, words })
    const now = async () => (await client().request('bot.cards', {})).find(({ id }) => id === cardId) ?? card
    await vi.waitFor(async () => expect((await now()).state).not.toBe('doing'), PATIENTLY)
    return now()
  }
  const add = async (name: string) => {
    const { id } = await client().request('project.add', { id: randomUUID(), path: temporaryRepository() })
    return client().request('project.rename', { id, name })
  }
  const get = async (id: string) => (await client().request('project.list', {})).find((project) => project.id === id)
  return { ...own, shown, press, add, get }
}

test('a project gets the name of the card, and never one that another has', async () => {
  const { client, shown, press, add, get } = await world()
  const [shop, api] = [await add('Shop'), await add('API')]
  const renames = (project: string, name: string) => shown('rename-project', { project, name })
  const asked = await renames('shop', 'KP Shop')
  expect(asked.words).toEqual({
    title: 'Rename “Shop”?',
    rows: [
      { label: 'Name', now: 'Shop', will: 'KP Shop', byBot: true },
      { label: 'Folder', now: shop.path, will: shop.path },
    ],
    notes: ['Only its name in Vecdo changes. Its folder and its tasks stay as they are.'],
    back: 'Rename…, in the menu of the project.',
    button: 'Rename',
  })
  expect((await get(shop.id))?.name).toBe('Shop')
  expect(await press(asked)).toMatchObject({ state: 'done', said: 'It has its new name now.' })
  expect(await get(shop.id)).toMatchObject({ name: 'KP Shop', path: shop.path })

  await expect(renames('API', 'kp shop')).rejects.toThrow('Another project is called “kp shop” already.')
  await expect(renames('API', 'API')).rejects.toThrow('It is called like that already.')
  await expect(renames('API', 'a\nb')).rejects.toThrow('A name is one line.')
  await expect(renames('Nothing', 'x')).rejects.toThrow('There is no project "Nothing"')
  const computer = (await client().request('project.list', {})).find((project) => project.computer)
  await expect(renames(computer?.id ?? '', 'Mac')).rejects.toThrow('keeps its name')

  // The user renames one meanwhile, or gives the name to another.
  const late = await renames('API', 'Server')
  await client().request('project.rename', { id: api.id, name: 'Backend' })
  expect(await press(late)).toMatchObject({ state: 'changed' })
  const taken = await renames('Backend', 'Server')
  await client().request('project.rename', { id: shop.id, name: 'server' })
  expect(await press(taken)).toMatchObject({ state: 'changed', said: expect.stringContaining('Another project') })
  expect((await get(api.id))?.name).toBe('Backend')
})

test('a project goes out of the sidebar and comes back, and nothing else of it changes', async () => {
  const { client, shown, press, add, get } = await world()
  const shop = await add('Shop')
  const hides = (hidden: boolean) => shown('hide-project', { project: 'Shop', hidden })
  await expect(hides(false)).rejects.toThrow('It is in the sidebar already.')
  const asked = await hides(true)
  expect(asked.words).toMatchObject({
    title: 'Hide “Shop” from the sidebar?',
    rows: [
      { label: 'Project', now: 'Shop', will: 'Shop' },
      { label: 'Folder', now: shop.path, will: shop.path },
      {
        label: 'In the sidebar',
        now: 'In the list of projects',
        will: 'Only in Hidden projects, in the menu of the sidebar',
      },
    ],
    notes: ['Its tasks go on, and their questions still come.'],
    button: 'Hide',
  })
  expect(await press(asked)).toMatchObject({ state: 'done', said: '“Shop” is hidden now.' })
  expect(await get(shop.id)).toMatchObject({ ...shop, hiddenAt: expect.any(Number) })
  await expect(hides(true)).rejects.toThrow('It is hidden already.')
  const back = await hides(false)
  expect(back.words.title).toBe('Show “Shop” in the sidebar again?')
  // They show it themselves meanwhile.
  await client().request('project.hide', { id: shop.id, hidden: false })
  expect(await press(back)).toMatchObject({ state: 'changed', said: expect.stringContaining('in the sidebar already') })
  const last = await hides(true)
  await client().request('project.remove', { id: shop.id })
  expect(await press(last)).toMatchObject({ state: 'changed', said: expect.stringContaining('The project is gone.') })
})
