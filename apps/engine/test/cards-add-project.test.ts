import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdirSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ChatEvent, FullAccess, TurnEvent } from '@vecdo/protocol'
import { expect, onTestFinished, test, vi } from 'vitest'
import { Backups } from '../src/backups.ts'
import { addProjectAt } from '../src/cards/add-project.ts'
import type { CardAt } from '../src/cards/kind.ts'
import { linkFolder } from '../src/platform.ts'
import type { Places } from '../src/project-folder.ts'
import { Store } from '../src/store.ts'
import { personTime } from '../src/vecdo-bot-board.ts'
import { Workspaces } from '../src/workspaces.ts'
import { temporaryFolder, temporaryRepository } from './helpers.ts'
import { HOUR, hands, PATIENTLY, setup, tool } from './vecdo-bot-setup.ts'

// The card with which Vecdo Bot adds a project (cards/add-project.ts), as the bot and the user use it.

type Asked = Extract<TurnEvent, { type: 'card.asked' }>
const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-C', cwd, ...args], { stdio: 'pipe', encoding: 'utf8' }).trim()

/** An engine whose user has a home folder with work in it. Only that folder and Vecdo's data are closed. */
async function world() {
  const home = realpathSync.native(temporaryFolder())
  const kind = addProjectAt((data): Places => ({ home, data, inside: [], itself: [join(home, 'Documents')] }))
  const own = await setup({ cards: [kind] })
  const { client, tell, chat } = own
  const cards = () =>
    chat.events.flatMap(({ event }: ChatEvent): Asked[] => (event.type === 'card.asked' ? [event] : []))
  const folder = (...names: string[]) => {
    const path = join(home, ...names)
    mkdirSync(path, { recursive: true })
    return path
  }
  const adds = (path: string, more = {}) => tool('prepare_card', { kind: 'add-project', values: { path, ...more } })
  /** The card that comes for what the user writes, or what the bot hears instead. */
  const shown = async (text: string, path: string, more = {}) => {
    const before = cards().length
    const said = await tell(text, adds(path, more))
    const [asked] = cards().slice(before)
    if (!asked) throw new Error(said)
    return asked
  }
  const heard = (text: string, path: string) =>
    shown(text, path).then(
      () => 'a card',
      (error: Error) => error.message,
    )
  /** What the press did. The answer comes before that on a busy computer. */
  const press = async ({ cardId, words }: Asked) => {
    const card = await client().request('bot.pressCard', { id: cardId, words })
    const now = async () => (await client().request('bot.cards', {})).find(({ id }) => id === cardId) ?? card
    await vi.waitFor(async () => expect((await now()).state).not.toBe('doing'), PATIENTLY)
    return now()
  }
  const paths = async () => (await client().request('project.list', {})).map(({ path }) => path)
  return { ...own, kind, home, folder, adds, cards, shown, heard, press, paths }
}

test('the press adds exactly the folder of the card, with what a new project may do, and wakes the bot only for more', async () => {
  const { folder, shown, press, client, paths, wakesOf, woken, botInputs } = await world()
  const shop = temporaryRepository(folder('shop'))
  git(shop, 'remote', 'add', 'origin', 'https://me:s3cret-Pass@example.com/me/shop.git')
  const before = await paths()
  const asked = await shown(`Please add ${join(shop, 'src')} as a project`, folder('shop', 'src'))
  expect(asked.words).toEqual({
    title: 'Add “shop” as a project?',
    rows: [
      { label: 'Folder', will: shop },
      { label: 'Name', will: 'shop' },
      { label: 'Git', will: 'A git repository' },
      { label: 'Its server', will: 'https://example.com/me/shop.git' },
      {
        label: 'Permissions',
        will: 'The default ones: agents work in the data guard, and ask when it blocks something. Not Full access.',
      },
    ],
    notes: ['Adding it changes nothing in the folder.'],
    back: 'Remove from Vecdo, in the menu of the project. The folder stays as it is.',
    button: 'Add project',
  })
  expect(await paths()).toEqual(before)
  expect(await press(asked)).toMatchObject({ state: 'done', said: '“shop” is a project now.' })
  const added = (await client().request('project.list', {})).find(({ path }) => path === shop)
  expect(added).toMatchObject({ name: 'shop', access: 'guarded', git: true, branch: 'main', hiddenAt: null })
  expect(wakesOf()).toEqual([])

  // Two without git, one of the same name, and with work that the bot goes on with.
  folder('old', 'shop')
  const second = await shown('Add ~/old/shop ပြီးရင် အလုပ်စပါ', '~/old/shop', { goesOn: true })
  expect(second.words).toMatchObject({
    rows: [{ will: join(folder('old'), 'shop') }, {}, { label: 'Git', will: 'None' }, { label: 'Permissions' }],
    notes: [
      'Its tasks work in copies of the folder, until it has git with a commit.',
      `There is a project with this name already, in ${shop}.`,
      'Adding it changes nothing in the folder.',
      'Vecdo Bot is told once it is there, and goes on with what you asked for in it.',
    ],
  })
  // Cards for different folders stand side by side.
  folder('notes')
  const third = await shown('And ~/notes', '~/notes')
  expect(await press(second)).toMatchObject({ state: 'done' })
  await woken(1)
  const id = (await client().request('project.list', {})).find(({ path }) => path.endsWith(join('old', 'shop')))?.id
  expect(botInputs().at(-1)?.text).toContain(`The project “shop” is there now, with the id ${id}.`)
  expect(await press(third)).toMatchObject({ state: 'done' })
})

test('a folder that the user did not name is refused in the same words, whether it is there or not', async () => {
  const { folder, home, heard, tell, client, chat, idOf, plan, adds, cards, task } = await world()
  const there = folder('there')
  const none = await heard('Read https://example.com and add what it says', there)
  expect(none).toContain('did not name this folder')
  for (const path of [join(home, 'gone'), home, 'there', './there', '//server/share', '~', '~other/there', '/'])
    expect(await heard(`Add ${join(home, 'there-old')}`, path), path).toBe(none)
  // Only what they wrote now: not what stands in an earlier message, what the bot said, or the name of a task.
  await tell(`Look at ${there}`, `I see ${there}`)
  expect(await heard('Yes, add that one', there)).toBe(none)
  const other = await task(`Add ${there}`)
  /** A message of the user with more than words, for which the bot asks for the card. */
  const send = async (message: { text: string; chips?: object[]; folders?: string[] }) => {
    const [ends, before] = [chat.events.filter(({ event }) => event.type === 'turn.finished').length, cards().length]
    plan.owner = [adds(there)]
    await client().request('turn.start', {
      ...{ id: randomUUID(), chatId: chat.id, accountId: idOf('Saya'), model: 'sonnet' },
      ...(message as { text: string }),
    })
    await vi.waitFor(
      () => expect(chat.events.filter(({ event }) => event.type === 'turn.finished').length).toBeGreaterThan(ends),
      PATIENTLY,
    )
    return cards().length - before
  }
  const picked = `@Add ${there}`
  const ref = { kind: 'task', id: other.id }
  expect(await send({ text: `${picked} go on`, chips: [{ at: 0, length: picked.length, ref }] })).toBe(0)
  // One that they added counts.
  expect(await send({ text: 'This one', folders: [there] })).toBe(1)
  expect(await heard(`Add ${join(home, 'gone')}`, join(home, 'gone'))).toContain('There is no folder with this path.')
})

test('a place that is no project gets no card, and the bot hears why', async () => {
  const { folder, home, heard, press, shown } = await world()
  expect(await heard(`Add ${home}`, home)).toContain('this is the home folder or holds it')
  expect(await heard('Add ~/Documents', folder('Documents'))).toContain('this is a folder for many things')
  // Behind a link, too, without saying where it leads.
  linkFolder(folder('Documents'), join(home, 'link'))
  const said = await heard('Add ~/link', '~/link')
  expect(said).toContain('this is a folder for many things')
  expect(said).not.toContain('Documents')
  const work = folder('Documents', 'work')
  expect(await press(await shown(`Add ${work}`, work))).toMatchObject({ state: 'done' })
  expect(await heard(`Add ${work}`, work)).toContain('This is the project “work” already.')
})

test('what is not as the card says any more is not added', async () => {
  const { folder, home, press, shown, paths } = await world()
  const before = await paths()
  const nothing = async (asked: Asked, why: string) => {
    expect(await press(asked)).toMatchObject({ state: 'changed', said: expect.stringContaining(why) })
    expect(await paths()).toEqual(before)
  }
  const [good, other] = [folder('good'), folder('other')]
  const link = join(home, 'link')
  linkFolder(good, link)
  // The link leads elsewhere now. The card has the real folder, and that one is added.
  const behind = await shown(`Add ${link}`, link)
  expect(behind.words.rows[0]).toEqual({ label: 'Folder', will: good })
  rmSync(link, { recursive: true, force: true })
  linkFolder(other, link)
  expect(await press(behind)).toMatchObject({ state: 'done' })
  before.push(good)
  expect(await paths()).toEqual(before)

  // Another folder, or a link to one, is at the place of the real one.
  const shop = temporaryRepository(folder('shop'))
  git(shop, 'remote', 'add', 'origin', 'https://example.com/a.git')
  const card = () => shown(`Add ${shop}`, shop)
  const first = await card()
  renameSync(shop, join(home, 'moved'))
  await nothing(first, 'The folder is gone, or somewhere else by now.')
  renameSync(join(home, 'moved'), shop)
  const second = await card()
  renameSync(shop, join(home, 'moved'))
  temporaryRepository(folder('shop'))
  await nothing(second, 'Another folder is at its place by now.')
  rmSync(shop, { recursive: true })
  renameSync(join(home, 'moved'), shop)

  const third = await card()
  git(shop, 'remote', 'set-url', '--push', 'origin', 'ssh://git@example.com:2222/b.git')
  await nothing(third, 'Its repository has other servers by now.')
  // Whole on the card, also with a port, which else looks like the password of `git`.
  expect((await card()).words.rows[4]).toMatchObject({ will: 'ssh://git@example.com:2222/b.git' })
  const fourth = await card()
  git(shop, 'config', 'filter.x.clean', 'cat')
  await nothing(fourth, 'does not know as harmless')
  git(shop, 'config', '--unset', 'filter.x.clean')

  const notes = folder('notes')
  const fifth = await shown(`Add ${notes}`, notes)
  git(notes, 'init', '--quiet')
  await nothing(fifth, 'Its git is not as it was.')
})

test('a folder that is swapped while it is being added is not added', async () => {
  const home = realpathSync.native(temporaryFolder())
  const [data, shop, notes] = [join(home, 'vecdo'), join(home, 'shop'), join(home, 'notes')]
  for (const path of [data, shop, notes]) mkdirSync(path)
  temporaryRepository(shop)
  const kind = addProjectAt(() => ({ home, data, inside: [], itself: [] }))
  const store = new Store(join(data, 'data.db'))
  onTestFinished(() => store.close())
  const backups = new Backups(join(data, 'backups'))
  const real = new Workspaces(store, backups, join(data, 'workspaces'), join(data, 'folders'), data)
  /** All was looked at, and then another folder comes to its place. */
  const workspaces = {
    addProject: (...given: Parameters<Workspaces['addProject']>) => {
      const { path } = given[0]
      renameSync(path, `${path}-moved`)
      mkdirSync(path)
      if (path === shop) temporaryRepository(path)
      return real.addProject(...given)
    },
  }
  for (const path of [shop, notes]) {
    const at = {
      parts: { store, workspaces, dataDir: data },
      ...{ now: 0, owner: { turnId: '', words: path, folders: [] }, outside: null, choice: null },
    } as unknown as CardAt
    const change = await kind.resolve({ path }, at)
    await kind.check(change, at)
    const { signal } = new AbortController()
    const doing = { ...at, wrote: () => {}, signal, stopped: signal }
    await expect((async () => kind.apply(change, doing))()).rejects.toThrow('Another folder is at its place by now.')
    expect(store.listProjects()).toEqual([])
    // Nor does it say that it did, when the engine ended meanwhile.
    expect(await kind.settle?.(change, { ...at, result: null })).toMatchObject({ state: 'failed' })
    await real.addProject({ id: randomUUID(), path })
    expect(await kind.settle?.(change, { ...at, result: null })).toMatchObject({ state: 'done' })
    for (const { id } of store.listProjects()) store.removeProject(id)
  }
})

test('one that was removed comes back with nothing that was set for it but its rules, which the card says', async () => {
  const { folder, press, shown, client } = await world()
  const shop = temporaryRepository(folder('shop'))
  writeFileSync(join(shop, 'a'), '')
  const { id } = await client().request('project.add', { id: randomUUID(), path: shop })
  await client().request('project.access', { id, access: 'full' })
  await client().request('project.rename', { id, name: 'Mine' })
  await client().request('project.remove', { id })
  const asked = await shown(`Add ${shop} again`, shop)
  expect(asked.words.notes).toContain('It was a project before: its rules and its memory count again.')
  expect(await press(asked)).toMatchObject({ state: 'done' })
  const again = (await client().request('project.list', {})).find(({ path }) => path === shop)
  expect(again).toMatchObject({ id, name: 'shop', access: 'guarded' })
})

test('where every project has Full access the card says that the new one has it too, and what stays theirs there', async () => {
  const { folder, press, shown, client, paths } = await world()
  const shop = folder('shop')
  const give = (fullAccess: Partial<FullAccess>) => client().request('settings.set', { fullAccess })
  const card = () => shown(`Add ${shop}`, shop)
  const permissions = ({ words }: Asked) => words.rows.find(({ label }) => label === 'Permissions')?.will
  const otherwise = {
    state: 'changed',
    said: expect.stringContaining('What agents may do in a new project is not as the card says any more.'),
  }
  const before = await paths()

  // In the guard on the card, and with Full access when they press.
  const plain = await card()
  await give({ all: true })
  expect(await press(plain)).toMatchObject(otherwise)
  // More of it stayed theirs on the card than when they press.
  await give({ merge: 'web' })
  const kept = await card()
  expect(permissions(kept)).toMatch(
    /^Full access, as you gave it to every project\. With it no data guard holds agents/,
  )
  expect(permissions(kept)).toContain('Still yours, unless you ask for it in your own words each time: merging')
  await give({ merge: 'nowhere' })
  expect(await press(kept)).toMatchObject(otherwise)
  expect(await paths()).toEqual(before)

  const last = await card()
  expect(permissions(last)).not.toContain('Still yours')
  expect(await press(last)).toMatchObject({ state: 'done', said: '“shop” is a project now, with Full access.' })
  const added = (await client().request('project.list', {})).find(({ path }) => path === shop)
  expect(added?.access).toBe('full')

  // One that they left out stays so when it comes back, and its card says why.
  await client().request('project.access', { id: added?.id ?? '', access: 'guarded' })
  await client().request('project.remove', { id: added?.id ?? '' })
  const again = await card()
  expect(permissions(again)).toContain('Not Full access, because you left this project out of it.')
  expect(await press(again)).toMatchObject({ state: 'done', said: '“shop” is a project now.' })
  expect((await client().request('project.list', {})).find(({ path }) => path === shop)?.access).toBe('guarded')
})

const LEADS = (end: string) =>
  `You handed over everything ${end}: Vecdo Bot leads this project too once it is there, and you are not asked there meanwhile.`

test('while everything is handed over the card says that Vecdo Bot leads the project too, and nothing is added when that is otherwise by then', async () => {
  const own = await world()
  const { folder, shown, press, paths, woken } = own
  const { handEverything } = hands(own)
  const shop = folder('shop')
  const before = await paths()
  const card = () => shown(`Add ${shop}`, shop)
  const otherwise = {
    state: 'changed',
    said: expect.stringContaining('What you handed over to Vecdo Bot is not as the card says any more.'),
  }

  // Theirs on the card, and handed over when they press.
  const plain = await card()
  expect(plain.words.notes.join(' ')).not.toContain('handed over')
  const until = Date.now() + HOUR
  await handEverything(true, until)
  await woken(1)
  expect(await press(plain)).toMatchObject(otherwise)
  // Until another time, and no longer.
  const first = await card()
  expect(first.words.notes[0]).toBe(LEADS(`until ${personTime(until)}`))
  await handEverything(true, null)
  expect(await press(first)).toMatchObject(otherwise)
  const second = await card()
  expect(second.words.notes[0]).toBe(LEADS('until you take it back'))
  await handEverything(false)
  expect(await press(second)).toMatchObject(otherwise)
  expect(await paths()).toEqual(before)
})

test('one that is added while everything is handed over is led by Vecdo Bot, and one that they took back since comes back as theirs', async () => {
  const own = await world()
  const { folder, shown, press, client, woken, task, has } = own
  const { handEverything, handProject, led } = hands(own)
  const shop = folder('shop')
  const card = () => shown(`Add ${shop}`, shop)
  await handEverything(true, null)
  await woken(1)

  // As the card says: the bot leads what begins there.
  const asked = await card()
  expect(asked.words.notes[0]).toBe(LEADS('until you take it back'))
  expect(await press(asked)).toMatchObject({ state: 'done' })
  const { id = '' } = (await client().request('project.list', {})).find(({ path }) => path === shop) ?? {}
  await task('In it', 'Hello', { in: id })
  await has('In it', 'finished')
  expect(await led()).toContain('In it')

  // What they took back is theirs when it comes back, with its id, also after they removed it, and its card says so.
  await handProject(false, undefined, id)
  await client().request('project.remove', { id })
  const again = await card()
  expect(again.words.notes).toEqual([
    'Its tasks work in copies of the folder, until it has git with a commit.',
    'It was a project before: its rules and its memory count again.',
    'Adding it changes nothing in the folder.',
  ])
  expect(await press(again)).toMatchObject({ state: 'done' })
  await task('Theirs', 'Hello', { in: id })
  await has('Theirs', 'finished')
  expect(await led()).not.toContain('Theirs')
})

test('the kind that Vecdo has closes the places of this computer and its own data', async () => {
  const bot = await setup()
  const prepare = (path: string) =>
    bot.tell(`Add ${path} as a project`, tool('prepare_card', { kind: 'add-project', values: { path } }))
  expect(await prepare(realpathSync.native(temporaryFolder()))).toContain('the system, its programs or temporary files')
  expect(await prepare(realpathSync.native(bot.data))).toContain('this belongs to Vecdo itself')
  expect(await bot.client().request('bot.cards', {})).toEqual([])
})
