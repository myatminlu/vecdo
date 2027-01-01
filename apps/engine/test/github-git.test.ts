import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, onTestFinished, test, vi } from 'vitest'
import { GitHub } from '../src/github.ts'
import { askingGh, GithubForGit, gitKnowsGithub } from '../src/github-git.ts'
import { withLongPaths } from '../src/platform.ts'
import { temporaryFolder } from './helpers.ts'

// Git asks the GitHub CLI for the sign-in of the user, once they connected GitHub in Vecdo, and only where it has none of
// its own. The real git asks a stand-in for that CLI here (fakes/github-cli.mjs), and no server.

const FAKE = fileURLToPath(new URL('fakes/github-cli.mjs', import.meta.url))
const GITHUB = 'https://github.com/me/shop.git'

/** A git with these settings of the user alone, and a GitHub CLI in which somebody is signed in, or nobody. */
function setup(settings = '', signedIn = true) {
  const [folder, dataDir] = [temporaryFolder(), temporaryFolder()]
  const mine = join(folder, 'gitconfig')
  writeFileSync(mine, settings)
  vi.stubEnv('FAKE_GH', undefined)
  vi.stubEnv('GIT_CONFIG_NOSYSTEM', '1')
  vi.stubEnv('GIT_CONFIG_GLOBAL', mine)
  vi.stubEnv('GIT_CONFIG_PARAMETERS', undefined)
  onTestFinished(() => void vi.unstubAllEnvs())
  if (signedIn) writeFileSync(join(folder, 'signed-in'), JSON.stringify({ id: 7, login: 'me', name: null }))
  // A folder with a space and a quote, like that of a user.
  const command = [process.execPath, FAKE, folder]
  const forGit = () => new GithubForGit({ dataDir, github: new GitHub(command), command: () => command })
  const asked = () => (existsSync(join(folder, 'asked.log')) ? readFileSync(join(folder, 'asked.log'), 'utf8') : '')
  return { folder, dataDir, mine, command, forGit, asked }
}

/** Who signs in at a server, as git finds it out before it goes there. */
function whoAt(url: string): string | null {
  const env = { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_ASKPASS: 'false', SSH_ASKPASS: 'false' }
  try {
    const said = execFileSync('git', ['credential', 'fill'], {
      ...{ env, input: `url=${url}\n\n`, encoding: 'utf8', stdio: ['pipe', 'pipe', 'ignore'] },
    })
    return /^username=(.*)$/m.exec(said)?.[1] ?? null
  } catch {
    return null
  }
}

/** A helper of the user for a server, that knows them there. */
const helper = (name: string, url = '') =>
  `[credential${url && ` "${url}"`}]\n\thelper = "!echo username=${name}; echo password=x; :"\n`

test('git asks the GitHub CLI for GitHub alone, and the settings of the user stay as they are', async () => {
  const { forGit, mine, dataDir } = setup('[user]\n\tname = Mya\n')
  vi.stubEnv('GIT_CONFIG_PARAMETERS', withLongPaths(''))
  expect(await gitKnowsGithub()).toBe(false)
  expect(whoAt(GITHUB)).toBeNull()
  await forGit().connected()
  expect(whoAt(GITHUB)).toBe('me')
  expect(whoAt('https://gitlab.example/me/shop.git')).toBeNull()
  expect(whoAt('https://github.com.example.net/me/shop.git')).toBeNull()
  expect(readFileSync(mine, 'utf8')).toBe('[user]\n\tname = Mya\n')
  const setting = (name: string) => execFileSync('git', ['config', '--get', name], { encoding: 'utf8' }).trim()
  expect([setting('user.name'), setting('core.longpaths')]).toEqual(['Mya', 'true'])

  // Also after the engine starts again, and once is enough.
  vi.stubEnv('GIT_CONFIG_PARAMETERS', undefined)
  const again = forGit()
  expect(whoAt(GITHUB)).toBe('me')
  const variable = process.env.GIT_CONFIG_PARAMETERS
  await again.connected()
  expect(process.env.GIT_CONFIG_PARAMETERS).toBe(variable)
  expect(existsSync(join(dataDir, 'git-asks-gh'))).toBe(true)
})

test('a git that has a sign-in for GitHub of its own goes on with that one', async () => {
  const { forGit, dataDir, asked } = setup(helper('company', 'https://github.com'))
  expect(await gitKnowsGithub()).toBe(true)
  await forGit().connected()
  await forGit().before(GITHUB)
  expect(whoAt(GITHUB)).toBe('company')
  expect(process.env.GIT_CONFIG_PARAMETERS).toBeUndefined()
  expect(existsSync(join(dataDir, 'git-asks-gh'))).toBe(false)
  expect(asked()).not.toContain('git-credential')
})

test('a helper of the user for all servers is not asked for GitHub once the GitHub CLI is, but for the others', () => {
  const { command } = setup(helper('everywhere'))
  vi.stubEnv('GIT_CONFIG_PARAMETERS', askingGh(command))
  expect(whoAt(GITHUB)).toBe('me')
  expect(whoAt('https://gitlab.example/me/shop.git')).toBe('everywhere')
})

test('before a repository of GitHub is cloned it counts too, and never for one from elsewhere or for nobody', async () => {
  const { forGit, dataDir } = setup()
  const git = forGit()
  await git.before('https://gitlab.example/me/shop.git')
  await git.before('git@github.com:me/shop.git') // ssh asks no helper
  expect(existsSync(join(dataDir, 'git-asks-gh'))).toBe(false)
  await git.before(GITHUB)
  expect(whoAt(GITHUB)).toBe('me')

  // Whom the versions are by: as GitHub knows them, with the address that shows nobody theirs.
  const me = { name: 'me', email: '7+me@users.noreply.github.com' }
  expect(await git.author()).toEqual(me)
  expect([await git.author(GITHUB), await git.author('git@github.com:me/shop.git')]).toEqual([me, me])
  expect(await git.author('https://gitlab.example/me/shop.git')).toBeNull()

  const nobody = setup('', false)
  await nobody.forGit().before(GITHUB)
  expect(existsSync(join(nobody.dataDir, 'git-asks-gh'))).toBe(false)
  expect(await nobody.forGit().author()).toBeNull()
})

test('the path of the GitHub CLI may have spaces, quotes and backslashes', () => {
  expect(askingGh(["/Users/Mya's Mac/gh"], '')).toBe(
    [
      `'credential.https://github.com.helper='`,
      `'credential.https://github.com.helper=!'\\''/Users/Mya'\\''\\'\\'''\\''s Mac/gh'\\'' auth git-credential'`,
    ].join(' '),
  )
  setup()
  vi.stubEnv('GIT_CONFIG_PARAMETERS', askingGh([String.raw`C:\Users\Mya's PC\gh.exe`]))
  const helpers = execFileSync('git', ['config', '--get-all', 'credential.https://github.com.helper'], {
    encoding: 'utf8',
  })
  expect(helpers).toBe(`\n!'C:\\Users\\Mya'\\''s PC\\gh.exe' auth git-credential\n`)
})
