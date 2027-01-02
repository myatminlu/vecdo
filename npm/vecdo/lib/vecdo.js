// What `npx vecdo` does: it opens the Vecdo app of this computer, or says where to download it. It changes no file,
// asks no server and sends nothing.
import { spawn } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { posix, win32 } from 'node:path'

const SOURCE = 'https://github.com/myatminlu/vecdo'
const DOWNLOADS = `${SOURCE}/releases/latest`
const FULL_COMMAND = `The full command line of Vecdo is not on npm yet. It runs from the source:
  ${SOURCE}#try-it`

const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))

const HELP = `vecdo ${version} opens the Vecdo app.

Usage: npx vecdo

  -h, --help       show this
  -v, --version    show the version of this package, not of the app

When Vecdo is not installed, it shows where to download it. It downloads and installs nothing.

${FULL_COMMAND}`

/** Which file of the releases is the one for this computer. */
const FILES = {
  darwin: `Vecdo.dmg          a Mac with Apple silicon
  Vecdo-Intel.dmg    a Mac with an Intel processor`,
  win32: 'Vecdo-Setup-<version>.exe',
}

/**
 * Where Vecdo is once it is installed. Only these places, and never whatever the system calls Vecdo: that could be a
 * build of a developer, whose engine would take the place of the one that runs.
 */
export function places({ platform, home, env }) {
  if (platform === 'darwin') return ['/Applications/Vecdo.app', posix.join(home, 'Applications/Vecdo.app')]
  if (platform === 'win32')
    return [win32.join(env.LOCALAPPDATA || win32.join(home, 'AppData/Local'), 'Programs/vecdo/Vecdo.exe')]
  return []
}

/**
 * The environment without what npm adds for the command that it runs. The app would pass it on to its agents, and their
 * npm would then work with the settings of this one: after `npx --yes vecdo`, it installs without asking.
 *
 * What the user set stays, like NPM_TOKEN: npm writes its own names in small letters. Only a setting that the user wrote
 * like that too, like npm_config_registry, cannot be told from npm's and goes with them. EDITOR stays, which npm only
 * fills in with vi when there is none.
 */
export function withoutNpm({ platform, env }) {
  // Every npm says who it is. Without one in between, like after `npm install -g vecdo`, all of it is the user's.
  const byNpm = 'npm_config_user_agent' in env
  const own = {}
  for (const [name, value] of Object.entries(env)) {
    // An editor made with Electron may pass this on, with which the app would start as a bare Node.js.
    if (/^ELECTRON_RUN_AS_NODE$/i.test(name)) continue
    if (byNpm && /^(npm_.*|INIT_CWD|NODE|COLOR)$/.test(name)) continue
    own[name] = byNpm && /^path$/i.test(name) ? withoutNpmFolders(value, platform === 'win32' ? ';' : ':') : value
  }
  return own
}

/** npm puts its folders first. One that the user has further back stays. */
function withoutNpmFolders(path, separator) {
  const folders = path.split(separator)
  while (/[\\/](node_modules[\\/]\.bin|node-gyp-bin)$/.test(folders[0] ?? '')) folders.shift()
  return folders.join(separator)
}

/** Opens the app, which goes on when this terminal is closed. Gives why it could not, or null. */
function open(app, { platform, home, env, opener }) {
  // Not in the folder of the terminal, which can be one of a stranger: Windows also looks there for what an app loads.
  const options = { cwd: home, env: withoutNpm({ platform, env }) }
  return new Promise((resolve) => {
    if (platform === 'darwin') {
      const child = spawn(opener, [app], { ...options, stdio: ['ignore', 'ignore', 'pipe'] })
      let said = ''
      child.stderr.setEncoding('utf8').on('data', (text) => {
        said += text
      })
      child.on('error', ({ message }) => resolve(message))
      child.on('close', (code) => resolve(code === 0 ? null : said.trim() || `open ended with ${code}`))
    } else {
      const child = spawn(app, [], { ...options, detached: true, stdio: 'ignore' })
      child.on('error', ({ message }) => resolve(message))
      child.on('spawn', () => {
        child.unref()
        resolve(null)
      })
    }
  })
}

function notInstalled(computer) {
  const looked = places(computer)
  if (looked.length === 0)
    return `There is no Vecdo app for this system yet, only for macOS and Windows:
  ${DOWNLOADS}

${FULL_COMMAND}`
  return `Vecdo is not installed. It is not here:
  ${looked.join('\n  ')}

Download it from its releases:
  ${DOWNLOADS}

  ${FILES[computer.platform]}`
}

/** This computer. A test brings its own, so that it never opens the app of whoever runs it. */
const here = () => ({
  platform: process.platform,
  home: homedir(),
  env: process.env,
  exists: existsSync,
  opener: '/usr/bin/open',
})

const say = (text) => {
  console.log(text)
  return 0
}
const fail = (text) => {
  console.error(text)
  return 1
}

/** Gives the exit code: 0 when it did what it was asked, else 1. */
export async function main(args, computer = here()) {
  const [asked] = args
  if (asked === '-h' || asked === '--help') return say(HELP)
  if (asked === '-v' || asked === '--version') return say(version)
  if (asked !== undefined)
    return fail(`This package only opens the Vecdo app, it does not know ${JSON.stringify(asked)}.

${FULL_COMMAND}

See: npx vecdo --help`)

  const app = places(computer).find(computer.exists)
  if (!app) return fail(notInstalled(computer))
  const problem = await open(app, computer)
  return problem ? fail(`Vecdo could not be opened: ${problem}\nIt is here: ${app}`) : say(`Opened ${app}`)
}
