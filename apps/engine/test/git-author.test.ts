import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, onTestFinished, test, vi } from 'vitest'
import { echoAdapter } from '../src/adapters/echo.ts'
import { startEngine } from '../src/engine.ts'
import { connect, memorySecrets, temporaryFolder, temporaryRepository } from './helpers.ts'

// Whom the versions of somebody are by who never set up git: the name that they have on GitHub or gave in Vecdo, only in
// that one repository. One that git would make up of the user and the computer is told as none, so that an app asks first.

const FAKE = fileURLToPath(new URL('fakes/github-cli.mjs', import.meta.url))
const ME = { id: 7, login: 'me', name: 'Mya Thida' }

/** A computer whose git has these settings of the user, and on GitHub somebody is signed in, or nobody. */
async function setup(settings: string, signedIn: typeof ME | null = null) {
  const [home, gh] = [temporaryFolder(), temporaryFolder()]
  if (settings) writeFileSync(join(home, '.gitconfig'), settings)
  if (signedIn) writeFileSync(join(gh, 'signed-in'), JSON.stringify(signedIn))
  for (const name of ['HOME', 'USERPROFILE']) vi.stubEnv(name, home)
  for (const name of ['GIT_CONFIG_GLOBAL', 'GIT_CONFIG_PARAMETERS', 'XDG_CONFIG_HOME', 'FAKE_GH'])
    vi.stubEnv(name, undefined)
  for (const name of ['AUTHOR', 'COMMITTER'].flatMap((who) => [`GIT_${who}_NAME`, `GIT_${who}_EMAIL`]))
    vi.stubEnv(name, undefined)
  vi.stubEnv('GIT_CONFIG_NOSYSTEM', '1')
  onTestFinished(() => void vi.unstubAllEnvs())
  const echo = echoAdapter({ delayMs: 0 })
  const engine = await startEngine(
    join(temporaryFolder(), 'data'),
    { echo, claude: echo, codex: echo, antigravity: echo },
    { secrets: memorySecrets(), guard: (command) => command, githubCommand: [process.execPath, FAKE, gh] },
  )
  onTestFinished(() => engine.close())
  const client = await connect(engine)
  /** A folder of the user without git, as a project. */
  const add = async (path: string) => {
    mkdirSync(path, { recursive: true })
    writeFileSync(join(path, 'idea.txt'), 'A shop\n')
    return client.request('project.add', { id: randomUUID(), path })
  }
  return { client, home, add }
}

const git = (folder: string, ...args: string[]) =>
  execFileSync('git', ['-C', folder, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()

/** What the settings of one repository itself say, `null` where they say nothing. */
function ownSettings(folder: string): string | null {
  const own = (name: string) => git(folder, 'config', '--local', '--default', '', '--get', name)
  return own('user.name') || own('user.email') ? `${own('user.name')} <${own('user.email')}>` : null
}

test('git that is connected to a folder has the name of the user on GitHub, in this folder alone', async () => {
  const { client, home, add } = await setup('', ME)
  expect(await client.request('git.find', { author: true })).toMatchObject({ author: 'Mya Thida' })
  expect(await client.request('git.find', {})).not.toHaveProperty('author')
  const { id, path } = await add(join(home, 'shop'))
  expect(await client.request('project.connectGit', { id })).toMatchObject({ project: { git: true }, left: [] })
  // With the address that GitHub has for whoever does not want to show theirs.
  expect(ownSettings(path)).toBe('Mya Thida <7+me@users.noreply.github.com>')
  expect(git(path, 'log', '--format=%an %ae %s')).toBe('Mya Thida 7+me@users.noreply.github.com First commit')
  expect(existsSync(join(home, '.gitconfig'))).toBe(false)
})

test('where nobody said a name, Vecdo asks for it before it makes anything', async () => {
  const { client, home, add } = await setup('[user]\n\tuseConfigOnly = true\n')
  expect(await client.request('git.find', { author: true })).toMatchObject({ author: null })
  const { id, path } = await add(join(home, 'shop'))
  expect(await client.request('project.connectGit', { id })).toMatchObject({
    ...{ project: { git: false }, left: [], needsAuthor: true },
  })
  expect(existsSync(join(path, '.git'))).toBe(false)
  // Only a name and an address, which cannot say anything else to git.
  for (const author of [
    { name: 'Mya\n[core]', email: 'mya@example.com' },
    { name: 'Mya <admin@example.com>', email: 'mya@example.com' },
    { name: ' ', email: 'mya@example.com' },
    { name: 'Mya', email: 'mya' },
  ]) {
    await expect(client.request('project.connectGit', { id, author })).rejects.toThrow()
  }
  expect(existsSync(join(path, '.git'))).toBe(false)
  const author = { name: 'မြသီတာ', email: 'mya@example.com' }
  const connected = await client.request('project.connectGit', { id, author })
  expect(connected).toMatchObject({ project: { git: true } })
  expect(connected).not.toHaveProperty('needsAuthor')
  expect(ownSettings(path)).toBe('မြသီတာ <mya@example.com>')
  expect(git(path, 'log', '--format=%an')).toBe('မြသီတာ')
})

test('a name that git would make up of the computer is told as none', async () => {
  const { client } = await setup('')
  expect(await client.request('git.find', { author: true })).toMatchObject({ author: null })
})

test('the name that git knows already stays, also for whoever is connected to GitHub', async () => {
  const { client, home, add } = await setup('[user]\n\tname = Thida\n\temail = thida@example.com\n', ME)
  expect(await client.request('git.find', { author: true })).toMatchObject({ author: 'Thida' })
  const { id, path } = await add(join(home, 'shop'))
  await client.request('project.connectGit', { id })
  expect(ownSettings(path)).toBeNull()
  expect(git(path, 'log', '--format=%an')).toBe('Thida')
})

test('a clone of GitHub has the name of the user there, one from elsewhere none', async () => {
  const theirs = temporaryRepository()
  const instead = ['https://github.com/me/shop', 'https://gitlab.example/me/shop']
  const settings = `[url "file://${theirs.startsWith('/') ? '' : '/'}${theirs.replaceAll('\\', '/')}"]\n${instead
    .map((url) => `\tinsteadOf = ${url}\n`)
    .join('')}`
  const { client, home } = await setup(settings, ME)
  const [shop, other] = [join(home, 'shop'), join(home, 'other')]
  const clone = (url: string, path: string) => client.request('project.clone', { id: randomUUID(), url, path })
  expect(await clone('https://github.com/me/shop', shop)).toMatchObject({ path: shop, git: true })
  expect(ownSettings(shop)).toBe('Mya Thida <7+me@users.noreply.github.com>')
  expect(await clone('https://gitlab.example/me/shop', other)).toMatchObject({ path: other, git: true })
  expect(ownSettings(other)).toBeNull()
})

test('a folder in a home folder that is a repository itself is a project of its own', async () => {
  const { client, home, add } = await setup('[user]\n\tname = Thida\n\temail = thida@example.com\n')
  temporaryRepository(home)
  // Else Claude would work in all that the user has.
  const project = await add(join(home, 'Projects', 'shop'))
  expect(project).toMatchObject({ path: join(home, 'Projects', 'shop'), name: 'shop', git: false })
  expect(await client.request('project.connectGit', { id: project.id })).toMatchObject({ project: { git: true } })
  expect(git(project.path, 'rev-parse', '--show-toplevel')).toBe(
    git(home, 'rev-parse', '--show-toplevel').concat('/Projects/shop'),
  )
  expect(git(project.path, 'log', '--format=%an %s')).toBe('Thida First commit')
  expect(git(home, 'log', '--format=%s')).toBe('First')
})
