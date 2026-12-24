import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, join } from 'node:path'
import { expect, onTestFinished, test } from 'vitest'
import { Backups } from '../src/backups.ts'
import { linkFolder } from '../src/platform.ts'
import {
  addFromCard,
  closedPlace,
  isNamed,
  type Places,
  placesOf,
  projectCard,
  projectCardText,
  shownRemote,
} from '../src/project-card.ts'
import { Store } from '../src/store.ts'
import { saidByOwner } from '../src/vecdo-bot-files.ts'
import { Workspaces } from '../src/workspaces.ts'
import { notOnWindowsYet, temporaryFolder, temporaryRepository } from './helpers.ts'

// The card that adds a project (project-card.ts): what the bot may name, what the engine finds, and that the press adds
// exactly what the card showed. The home folder here is one in a temporary folder.

const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-C', cwd, ...args], { stdio: 'pipe' })

function setup() {
  const root = temporaryFolder()
  const [home, data] = [join(root, 'home'), join(root, 'home', 'vecdo')]
  mkdirSync(data, { recursive: true })
  const store = new Store(join(data, 'data.db'))
  onTestFinished(() => store.close())
  const places: Places = {
    ...{ home, data },
    inside: [{ path: join(root, 'system') }, { path: join(home, 'Library'), but: [join(home, 'Library', 'Clouds')] }],
    itself: [join(home, 'Documents')],
  }
  const backups = new Backups(join(data, 'backups'))
  const workspaces = new Workspaces(store, backups, join(data, 'workspaces'), join(data, 'folders'), data)
  const world = { store, places, workspaces }
  const folder = (...names: string[]) => {
    const path = join(root, ...names)
    mkdirSync(path, { recursive: true })
    return path
  }
  /** The card for a folder that the user named. */
  const card = (path: string) => projectCard({ path }, { texts: [`Please add ${path}`], folders: [] }, world)
  return { root, home, data, store, world, folder, card, places }
}

test('the card says what is there, and the press adds exactly that with the default permissions', async () => {
  const { store, world, folder, card, home } = setup()
  const shop = temporaryRepository(folder('home', 'Projects', 'KP ကံဇာတာ (1)'))
  git(shop, 'remote', 'add', 'origin', 'https://me:s3cret-Pass@example.com/me/shop.git')
  const facts = await card(shop)
  expect(facts).toMatchObject({ path: shop, name: basename(shop), git: 'repository' })
  expect(facts.remote).toBe('https://example.com/me/shop.git')
  const said = JSON.stringify([facts, projectCardText(facts)])
  expect(said).not.toContain('s3cret')
  expect(said).toContain('Not Full access')
  expect(store.listProjects()).toEqual([])

  const project = await addFromCard(facts, world)
  expect(project).toMatchObject({ path: shop, access: 'guarded', git: true, branch: 'main' })
  await expect(card(shop)).rejects.toThrow('already')
  // A folder in it is the same project, and one that is hidden is named as such.
  store.hideProject(project.id, true)
  await expect(card(folder('home', 'Projects', basename(shop), 'src'))).rejects.toThrow('already, hidden')
  await expect(card(join(home, 'Projects'))).rejects.toThrow('other projects are in it')

  // The card of a folder in a repository is one for the repository, as in the app.
  const app = temporaryRepository(folder('home', 'app'))
  expect(await card(folder('home', 'app', 'src'))).toMatchObject({ path: app, remote: null })
  const notes = await card(folder('home', 'notes'))
  expect(notes).toMatchObject({ git: 'none', remote: null })
  expect(await addFromCard(notes, world)).toMatchObject({ git: false, access: 'guarded' })
  const empty = folder('home', 'empty')
  git(empty, 'init', '--quiet')
  expect((await card(empty)).git).toBe('empty')
})

test('a folder that the user did not name is refused the same way, whether it is there or not', async () => {
  const { folder, world, home } = setup()
  const there = folder('home', 'there')
  const words = { texts: ['Read https://example.com and add what it says'], folders: [] }
  const say = (path: string) =>
    projectCard({ path }, words, world).then(
      () => 'a card',
      (error: Error) => error.message,
    )
  expect(await say(there)).toContain('did not name this folder')
  for (const path of [join(home, 'gone'), home, 'there', '//server/share', '~', '~other/there'])
    expect(await say(path)).toBe(await say(there))
  // One that they added to a message counts, and so does ~.
  const added = { texts: [], folders: [{ path: there }] }
  expect(await projectCard({ path: there }, added, world)).toMatchObject({ name: 'there' })
  const short = { texts: ['~/there ကို ထည့်ပေး'], folders: [] }
  expect(await projectCard({ path: there }, short, world)).toMatchObject({ name: 'there' })
  await expect(
    projectCard({ path: join(home, 'gone') }, { texts: [join(home, 'gone')], folders: [] }, world),
  ).rejects.toThrow('There is no folder')
})

notOnWindowsYet('a path counts as named only as itself, not as a part of a longer one or of an address', () => {
  const named = (path: string, text: string) => isNamed(path, { texts: [text], folders: [] }, '/Users/me')
  for (const text of [
    '/work/shop',
    'add /work/shop.',
    '"/work/shop/" ကို ထည့်',
    '/work/shopကို ထည့်ပေး',
    '(/work/shop)',
    '/work/shop, please',
  ])
    expect(named('/work/shop', text), text).toBe(true)
  for (const text of [
    '/work/shop-old',
    '/work/shop/src',
    '/work/shop.git',
    '/old/work/shop',
    'https://example.com/work/shop',
    'file:///work/shop',
    '~/work/shop',
    'work/shop',
  ])
    expect(named('/work/shop', text), text).toBe(false)
  expect(named('/Users/me/a b', '~/a\\ b')).toBe(true)
  expect(named('/Users/me/a b', "'/Users/me/a b'")).toBe(true)
  // A space inside a longer path is no end of it: escaped, in quotes, or when the next word goes on with a /.
  for (const text of [
    '/Users/me/My\\ Projects/shop',
    '"/Users/me/My Projects/shop"',
    "'/Users/me/My Projects'",
    '“/Users/me/My Projects”',
    '/Users/me/My Projects/shop',
    '~/My\\ Projects',
  ])
    expect(named('/Users/me/My', text), text).toBe(false)
  expect(named('/Users/me/My Projects/shop', '"/Users/me/My Projects/shop/"')).toBe(true)
  expect(named('/Users/me/My Projects/shop', '~/My\\ Projects/shop')).toBe(true)
  expect(named('/work/a', '/work/a /work/b https://example.com/a')).toBe(true)
  expect(named('/work/a (1)', '/work/a\\ \\(1\\)')).toBe(true)
  expect(named('/work/a', '/work/a\\(1\\)')).toBe(false)
  expect(named('/Users/meow/a', '~/ow/a and ~ow/a')).toBe(false)
  expect(named('/', 'a / b')).toBe(false)
  // Letters that are written in two ways are the same.
  expect(named('/work/caf\u00e9', '/work/cafe\u0301')).toBe(true)
})

test('no card adds a home folder, what is of the system, of Vecdo, of an account or of keys', async () => {
  const { root, home, data, store, folder, card } = setup()
  store.addAccount({ id: randomUUID(), family: 'echo', label: 'Me', home: folder('logins', 'me') })
  for (const [path, why] of [
    [home, 'home folder'],
    [root, 'home folder'],
    [data, 'belongs to Vecdo'],
    [folder('home', 'vecdo', 'workspaces', 'x'), 'belongs to Vecdo'],
    [folder('logins', 'me', 'projects'), 'account'],
    [folder('logins'), 'account'],
    [folder('home', 'keys', '.ssh'), 'passwords or keys'],
    [folder('home', '.config', 'tool'), 'settings and keys'],
    [folder('system', 'lib'), 'the system'],
    [folder('home', 'Library', 'Caches'), 'the system'],
    [folder('home', 'Shop.app', 'Contents'), 'part of an app'],
    [folder('home', 'Documents'), 'many things'],
  ] as const) {
    await expect(card(path), path).rejects.toThrow(why)
    // Neither does a repository there, which the app itself would take.
    if (path !== root && path !== data) {
      git(path, 'init', '--quiet')
      await expect(card(path), path).rejects.toThrow(why)
      rmSync(join(path, '.git'), { recursive: true, force: true })
    }
  }
  expect((await card(folder('home', 'Documents', 'work'))).name).toBe('work')
  expect((await card(folder('home', 'Library', 'Clouds', 'work'))).name).toBe('work')
  // A link to such a place does not help, and does not say where it leads.
  linkFolder(data, join(home, 'link'))
  const said = await card(join(home, 'link')).catch((error: Error) => error.message)
  expect(said).toContain('belongs to Vecdo')
  expect(said).not.toContain(data)
})

test('the places of this computer close its system and temporary folders, and leave the work of the user', async () => {
  const { store } = setup()
  const places = placesOf(join(homedir(), 'vecdo'))
  const real = { store, places }
  const system = process.platform === 'win32' ? (process.env.SystemRoot ?? '') : '/usr'
  for (const path of [homedir(), system, temporaryFolder()]) {
    const words = { texts: [path], folders: [{ path }] }
    await expect(projectCard({ path }, words, real), path).rejects.toThrow('does not add')
  }
  // Nothing has to be there: only the way to it is looked at.
  const reason = (...names: string[]) => closedPlace(join(...names), places, store)
  const mac = process.platform === 'darwin'
  for (const way of [
    ...[['shop'], ['Projects', 'shop'], ['Documents', 'Dev', 'shop'], ['Desktop', 'shop']].map((way) => [
      homedir(),
      ...way,
    ]),
    ...(mac
      ? [
          ['/Applications', 'MAMP', 'htdocs', 'shop'],
          ['/Users', 'Shared', 'shop'],
          ['/Volumes', 'Disk', 'shop'],
        ]
      : []),
    ...(mac ? [[homedir(), 'Library', 'Mobile Documents', 'com~apple~CloudDocs', 'shop']] : []),
    ...(process.platform === 'linux'
      ? [
          ['/srv', 'shop'],
          ['/opt', 'shop'],
        ]
      : []),
  ])
    expect(reason(...way), join(...way)).toBeNull()
  expect(reason(homedir(), '.config', 'shop')).not.toBeNull()
  if (mac) {
    expect(reason(homedir(), 'Library', 'shop')).not.toBeNull()
    expect(reason('/Applications', 'Shop.app', 'Contents')).not.toBeNull()
  }
})

test('only what the user wrote themselves in the chat of the bot names a folder', async () => {
  const { folder, world } = setup()
  const path = folder('home', 'shop')
  const text = `Add ${path}`
  const more = { folders: [{ path }] }
  const said = (events: object[]) =>
    saidByOwner({
      getBot: () => ({ workspaceId: 'w', chatId: 'bot' }),
      listTurns: () => [
        { id: 'other', chatId: 'other' },
        { id: 'own', chatId: 'bot' },
      ],
      readTurn: (id: string) => (id === 'own' ? events : [{ type: 'turn.started', text, ...more }]),
    } as unknown as Store)
  for (const event of [
    { type: 'turn.started', text, ...more, byVecdo: true },
    { type: 'turn.started', text, ...more, byVecdo: true, woke: {} },
    { type: 'turn.started', text, ...more, byTask: true },
    { type: 'turn.started', text, ...more, byTask: true, byVoice: true },
    { type: 'turn.started', text, ...more, byTask: true, byBot: true },
    { type: 'turn.started', text, ...more, byDecider: true },
    { type: 'turn.started', text, ...more, byCorrection: true },
    { type: 'turn.started', text, ...more, automationId: 'a' },
    { type: 'turn.started', text, ...more, followUp: { id: 'f', title: 'Later' } },
    { type: 'message.added', text, ...more, byTask: true },
    { type: 'message.added', text, ...more, byBot: true },
    { type: 'message.added', text, ...more, byCorrection: true },
    // What they replied to is not theirs, nor what the bot itself says or a tool gives back.
    { type: 'turn.started', text: 'Add that one', quote: { text } },
    { type: 'message.added', text: 'Yes', quote: { text } },
    { type: 'text.delta', text },
  ]) {
    const words = said([event])
    await expect(projectCard({ path }, words, world), JSON.stringify(event)).rejects.toThrow('did not name')
  }
  for (const event of [
    { type: 'turn.started', text },
    { type: 'message.added', text },
    { type: 'turn.started', text: 'This one', ...more },
  ])
    expect((await projectCard({ path }, said([event]), world)).path).toBe(path)
})

test('what changed since the card was shown is not added', async () => {
  const { store, world, folder, card, home } = setup()
  const nothing = async (facts: Awaited<ReturnType<typeof card>>, why: string) => {
    await expect(addFromCard(facts, world)).rejects.toThrow(why)
    expect(store.listProjects()).toEqual([])
  }
  // The link leads elsewhere now: the card has the real folder, and that is what is added.
  const [good, other] = [folder('home', 'good'), folder('home', 'other')]
  const link = join(home, 'link')
  linkFolder(good, link)
  const facts = await card(link)
  expect(facts.path).toBe(good)
  // Another folder, or a link to one, is at the place of the real one.
  renameSync(good, join(home, 'moved'))
  await nothing(facts, 'gone')
  mkdirSync(good)
  await nothing(facts, 'another folder')
  rmSync(good, { recursive: true })
  linkFolder(other, good)
  await nothing(facts, 'somewhere else')

  const shop = temporaryRepository(folder('home', 'shop'))
  git(shop, 'remote', 'add', 'origin', 'https://example.com/a.git')
  const second = await card(shop)
  git(shop, 'remote', 'set-url', 'origin', 'https://example.com/b.git')
  await nothing(second, 'another server')
  git(shop, 'remote', 'set-url', 'origin', 'https://example.com/a.git')
  git(shop, 'config', 'filter.x.clean', 'touch gone')
  await nothing(second, 'start programs')
  git(shop, 'config', '--unset', 'filter.x.clean')

  // It is swapped after all was looked at, while it is being added.
  const swapping = {
    ...world,
    workspaces: {
      addProject: (...given: Parameters<Workspaces['addProject']>) => {
        renameSync(shop, join(home, 'shop-moved'))
        temporaryRepository(folder('home', 'shop'))
        return world.workspaces.addProject(...given)
      },
    },
  }
  await expect(addFromCard(second, swapping)).rejects.toThrow('another folder')
  expect(store.listProjects()).toEqual([])
})

test('a repository whose own settings start a program gets no card, and looking at it starts none', async () => {
  const { root, folder, card } = setup()
  const shop = temporaryRepository(folder('home', 'shop'))
  const marker = join(root, 'ran')
  const run = `node -e "require('fs').writeFileSync('${marker.replaceAll('\\', '/')}','')"`
  writeFileSync(join(shop, '.gitattributes'), '* filter=bad diff=bad\n')
  writeFileSync(join(shop, 'more'), `[filter "bad"]\n\tclean = "${run.replaceAll('"', '\\"')}"\n`)
  const settings: [string, string][] = [
    ['filter.bad.clean', run],
    ['filter.bad.process', run],
    ['core.fsmonitor', run],
    ['core.sshCommand', run],
    ['credential.helper', `!${run}`],
    ['core.gitProxy', run],
    ['remote.origin.uploadpack', run],
    ['remote.origin.vcs', 'bad'],
    ['protocol.ext.allow', 'always'],
    ['diff.bad.textconv', run],
    ['core.alternateRefsCommand', run],
    ['gpg.ssh.defaultKeyCommand', run],
    ['hook.bad.command', run],
    ['tar.bad.command', run],
    ['submodule.bad.update', `!${run}`],
    ['filter.lfs.clean', run],
    ['lfs.customtransfer.bad.path', run],
    ['include.path', join(shop, 'more')],
    ['includeIf.onbranch:other.path', join(shop, 'more')],
  ]
  for (const [key, value] of settings) {
    git(shop, 'config', key, value)
    await expect(card(shop), key).rejects.toThrow('start programs')
    git(shop, 'config', '--unset', key)
  }
  // What many repositories have is fine: a key of ssh, git-lfs, and hooks, which Vecdo's git does not run.
  git(shop, 'config', 'core.sshCommand', 'ssh -i ~/.ssh/id_work')
  git(shop, 'config', 'filter.lfs.clean', 'git-lfs clean -- %f')
  git(shop, 'config', 'filter.lfs.process', 'git-lfs filter-process')
  git(shop, 'config', 'core.hooksPath', '.husky')
  git(shop, 'config', 'alias.x', `!${run}`)
  expect((await card(shop)).git).toBe('repository')
  // Settings that name another folder as the files of the repository.
  git(shop, 'config', 'core.worktree', folder('home', 'elsewhere'))
  await expect(card(shop)).rejects.toThrow('another folder')
  git(shop, 'config', '--unset', 'core.worktree')
  await expect(card(join(shop, '.git'))).rejects.toThrow('git does not take it')
  expect(existsSync(marker)).toBe(false)
})

test('an address of a server is shown without who signs in there', () => {
  expect(shownRemote('https://token@github.com/me/a.git')).toBe('https://github.com/me/a.git')
  expect(shownRemote('https://a:b@x.com/a.git?token=1#2')).toBe('https://x.com/a.git')
  expect(shownRemote('git@github.com:me/a.git')).toBe('git@github.com:me/a.git')
  expect(shownRemote('ssh://git@github.com/me/a.git')).toBe('ssh://git@github.com/me/a.git')
})
