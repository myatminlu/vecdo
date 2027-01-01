// What the ways of a user of Vecdo on Windows have in common (walk.mjs, over.mjs): the desktop, the window of Vecdo, its
// setup, its conversations, and how a step is written down. It runs as that user, who is no administrator (run.mjs makes
// them). Everything goes to `out`: journey.json, walk.log and the pictures.
//
// Nobody signs in anywhere: the real agents get as far as the page of the browser, whose address is never written down
// whole, and the first answers come from the fakes of the tests of the engine, in the guard of Vecdo.
import { execFile, execFileSync, spawn, spawnSync } from 'node:child_process'
import {
  appendFileSync,
  closeSync,
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { getPriority, homedir, constants as osConstants, setPriority, userInfo } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import { windowOf } from './window.mjs'

const here = dirname(fileURLToPath(import.meta.url))
export const out = join(here, 'out')
export const {
  setup,
  // Whether this Windows can have the guard of Vecdo (windows-journey.yml). Where it cannot, agents run only with Full
  // access, and Vecdo has to say so.
  guard: GUARD,
  before = null,
} = JSON.parse(readFileSync(join(here, 'journey-settings.json'), 'utf8'))
export const home = homedir()
export const local = join(home, 'AppData', 'Local')
export const app = join(local, 'Programs', 'vecdo')
export const vecdo = join(app, 'Vecdo.exe')
export const node = join(app, 'resources', 'node', 'bin', 'node.exe')
export const packages = join(app, 'resources', 'app', 'apps', 'desktop', 'node_modules', '@vecdo')
export const data = join(home, 'vecdo')
export const system = process.env.SystemRoot ?? 'C:\\Windows'
export const powershell = join(system, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
/**
 * `login`: the name of its account. `account`: what the setup calls that. `pick`: what a user looks for in the menu of the
 * models to get it.
 */
export const AGENTS = [
  {
    family: 'claude',
    name: 'Claude Code',
    login: 'Claude',
    account: 'Claude',
    pick: 'Claude',
    program: join(home, '.local', 'bin', 'claude.exe'),
    page: /^https:\/\/([a-z]+\.)?(claude|anthropic)\.(ai|com)\//,
  },
  {
    family: 'codex',
    name: 'Codex',
    login: 'Codex',
    account: 'ChatGPT',
    pick: 'Codex',
    program: join(local, 'Programs', 'OpenAI', 'Codex', 'bin', 'codex.exe'),
    page: /^https:\/\/auth\.openai\.com\//,
  },
  {
    family: 'antigravity',
    name: 'Antigravity',
    login: 'Antigravity',
    account: 'Google',
    // Its fake has nothing left for its models of Claude, and Vecdo then sends nothing.
    pick: 'Gemini',
    program: join(local, 'agy', 'bin', 'agy.exe'),
    page: /^https:\/\/accounts\.google\.com\//,
  },
]
export const GIT = 'Git for Windows'
/** Whether the git at `path` is the one that Vecdo gets itself on a computer without one. */
export const isOwnGit = (path) => path.toLowerCase().startsWith(`${data.toLowerCase()}\\`)
/** How long Vecdo may take to get it: the runner with an ARM processor unpacks it slowly. */
const GIT_SECONDS = 15 * 60
const others = (name) => AGENTS.map((agent) => agent.name).filter((other) => other !== name)

// What is written down.
const steps = []
export const log = (words) => {
  const line = `${new Date().toISOString().slice(11, 19)} ${words}`
  console.log(line)
  appendFileSync(join(out, 'walk.log'), `${line}\n`)
}
const keep = () => writeFileSync(join(out, 'journey.json'), JSON.stringify({ steps }, null, 2))
/** Addresses only as where they lead: what a sign-in sends with them is nobody's business. */
const bare = (text) => String(text).replace(/(https?:\/\/[^\s"'<>?#]+)[?#][^\s"'<>]*/g, '$1?…')
let pictures = 0

/**
 * One step. `fn` gets `see`, which writes down what is seen, `shot`, which takes a picture of the window of Vecdo, and
 * `screen`, one of the whole screen. `blocks`: a user cannot go on when it does not work.
 */
export async function step(id, title, fn, { blocks = true } = {}) {
  const one = { id, title, blocks, ok: false, seconds: 0, seen: [], pictures: [], error: null }
  steps.push(one)
  log(`▸ ${title}`)
  const began = Date.now()
  const after = () => `${((Date.now() - began) / 1_000).toFixed(1)} s`
  const picture = (name) => {
    const file = `${String(++pictures).padStart(2, '0')}-${id}-${name}.png`
    one.pictures.push(file)
    return join(out, file)
  }
  try {
    await fn({
      see: (words) => {
        one.seen.push(`${after()}: ${bare(words)}`)
        log(`  ${after()}: ${bare(words)}`)
        keep()
      },
      shot: async (name) => (view ? view.picture(picture(name)) : undefined),
      screen: (name) => desk('screen', picture(name)),
      of: (handle, name) => desk('picture', String(handle), picture(name)),
    })
    one.ok = true
  } catch (error) {
    one.error = bare(error instanceof Error ? error.message : String(error))
    log(`  ✗ ${one.error}`)
    try {
      const open = windows().map(({ name, title, kind }) => `${name} "${title || kind}"`)
      log(`  The windows, from the front: ${bare(open.join(', '))}`)
      if (view) await view.picture(picture('failed'))
      desk('screen', picture('failed-screen'))
    } catch {}
  }
  one.seconds = Math.round((Date.now() - began) / 100) / 10
  keep()
}

// The desktop, by desk.exe.
export function desk(...args) {
  return JSON.parse(
    execFileSync(join(here, 'bin', 'desk.exe'), args, {
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
      timeout: 60_000,
    }),
  )
}
export const windows = () => desk('windows')
export const programs = () => desk('programs')
/** The programs of this user that belong to Vecdo or an agent. */
export const ours = () =>
  programs().filter(
    ({ path, line }) => line !== null && /\\(vecdo|agy|codex|claude)[\\.]|claude\.exe|codex\.exe/i.test(path ?? ''),
  )
export const named = (list) => list.map(({ name, pid }) => `${name} ${pid}`).join(', ') || 'none'
export const end = (...args) =>
  spawnSync(join(system, 'System32', 'taskkill.exe'), [...args, '/F'], { stdio: 'ignore' })

export async function until(what, check, seconds, every = 500) {
  for (const last = Date.now() + seconds * 1_000; ; await sleep(every)) {
    const found = await check()
    if (found) return found
    if (Date.now() > last) throw new Error(`${what} did not come within ${seconds} s`)
  }
}

/**
 * The environment that Windows gives a program that this user opens now: that of the registry, with the folders of PATH
 * that the installers of the agents added for the user, but of those for all users only Windows' own, because a new
 * computer has nothing else there, like Git and Node.js of the runner.
 */
export function environment() {
  const script =
    "$all = @{}; 'Machine', 'User' | ForEach-Object { $all[$_] = [Environment]::GetEnvironmentVariables($_) }; [Console]::OutputEncoding = [Text.UTF8Encoding]::new($false); ConvertTo-Json -Compress $all"
  const said = execFileSync(powershell, ['-NoProfile', '-NonInteractive', '-Command', script], { encoding: 'utf8' })
  const { Machine: machine, User: user } = JSON.parse(said)
  const of = (all, name) => Object.entries(all).find(([key]) => key.toLowerCase() === name)?.[1] ?? ''
  const whole = (path) => path.replace(/%([^%]+)%/g, (_, name) => process.env[name] ?? '')
  const folders = (path) => whole(path).split(';').filter(Boolean)
  const own = /^(comspec|driverdata|number_of_processors|os|pathext|processor_.*|psmodulepath|windir)$/i
  const profile =
    /^(systemroot|systemdrive|programfiles.*|programw6432|commonprogram.*|programdata|allusersprofile|public|userprofile|homedrive|homepath|username|userdomain.*|computername|appdata|localappdata|logonserver|sessionname)$/i
  return {
    ...Object.fromEntries(Object.entries(process.env).filter(([name]) => profile.test(name))),
    ...Object.fromEntries(
      Object.entries(machine)
        .filter(([name]) => own.test(name))
        .map(([name, value]) => [name, whole(value)]),
    ),
    ...Object.fromEntries(
      Object.entries(user)
        .filter(([name]) => !/^path$/i.test(name))
        .map(([name, value]) => [name, whole(value)]),
    ),
    TEMP: join(local, 'Temp'),
    TMP: join(local, 'Temp'),
    PATH: [
      ...folders(of(machine, 'path')).filter((folder) => folder.toLowerCase().startsWith(system.toLowerCase())),
      ...folders(of(user, 'path')),
    ].join(';'),
  }
}

// Who gives way to the user: since 0.1.8 the agents and what they start have a lower class of priority on Windows, but a
// sign-in and the browser that it opens, which stays the user's, do not.
const { PRIORITY_NORMAL, PRIORITY_BELOW_NORMAL } = osConstants.priority
// The runner starts everything with the lower one already, and what a program starts inherits that, but a user opens
// Vecdo with the usual one.
setPriority(PRIORITY_NORMAL)
const priorities = []
/** Writes down the priority of `list` now, and what it has to be. A program that has ended meanwhile says nothing. */
export function seePriority(see, what, list, lower) {
  for (const { name, pid } of list) {
    let priority
    try {
      priority = getPriority(pid)
    } catch (error) {
      see(`The priority of ${name} ${pid} is not known: ${error.code ?? error.message}`)
      continue
    }
    const right = priority === (lower ? PRIORITY_BELOW_NORMAL : PRIORITY_NORMAL)
    priorities.push({ what, lower, right, words: `${what}: ${name} has ${priority}` })
    see(`${what}: ${name} ${pid} has the priority ${priority}${right ? '' : ', which is wrong'}`)
  }
}
/**
 * The programs of an agent with `words` in their command line, and all that they started, but no browser: that gives its
 * own parts other priorities itself.
 */
export function agentPrograms({ program }, words = /./) {
  const all = programs().filter(({ name }) => !/^(msedge|chrome)\.exe$/i.test(name))
  const found = all.filter(
    ({ name, path, line }) =>
      (path ?? name).toLowerCase() === (path ? program : basename(program)).toLowerCase() && words.test(line ?? name),
  )
  for (const one of found) found.push(...all.filter((other) => other.parent === one.pid && !found.includes(other)))
  return found
}
export const givesWay = () =>
  step(
    'gives-way',
    'The agents give way to the user, and a sign-in and its browser do not',
    async ({ see }) => {
      if (!existsSync(join(packages, 'engine', 'src', 'give-way.js'))) return see('This Vecdo does not have that yet')
      for (const { words, right } of priorities) see(`${right ? 'yes' : 'NO'} ${words}`)
      const wrong = priorities.filter(({ right }) => !right).map(({ words }) => words)
      if (wrong.length > 0) throw new Error(wrong.join('. '))
      for (const lower of [true, false])
        if (!priorities.some((one) => one.lower === lower))
          throw new Error(`Nothing was seen of ${lower ? 'the agents' : 'the sign-ins'}`)
    },
    { blocks: false },
  )

// The window of Vecdo.
export let view = null
let started = null
/** Another one for each start: a program that Vecdo left behind can still hold the one before. */
let port = 9333
export async function open({ seconds = 120 } = {}) {
  const began = Date.now()
  started = spawn(vecdo, [`--remote-debugging-port=${++port}`], {
    env: environment(),
    cwd: home,
    stdio: 'ignore',
    detached: true,
  })
  started.unref()
  view = await windowOf(port, seconds, () => {
    const [window] = windows().filter(({ name, title }) => name === 'Vecdo' && title)
    const { front } = window ? desk('front', String(window.handle)) : {}
    log(
      `  Another window covers Vecdo, so the user brings it forward${front ? '' : ', but Windows leaves the other in use'}`,
    )
  })
  if (!view) throw new Error(`No window of Vecdo came within ${seconds} s`)
  return Date.now() - began
}
export const leave = () => {
  view?.close()
  view = null
}
/** All of Vecdo ends at once, as when Windows ends the session of the user. */
export async function endAll() {
  leave()
  end('/IM', 'Vecdo.exe', '/T')
  for (const { pid } of ours()) end('/PID', String(pid), '/T')
  await until('The end of Vecdo', () => ours().length === 0, 30).catch(() => {})
}
/** The app ends, as with "Quit": its engine, which is no part of it, goes on. */
export function quit() {
  leave()
  end('/IM', 'Vecdo.exe')
}
/** Vecdo as on its first start again, with the agents that are installed. */
export async function forget() {
  await endAll()
  for (const folder of [data, join(home, 'AppData', 'Roaming', 'Vecdo')])
    rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 })
}

export const version = () => {
  try {
    return JSON.parse(readFileSync(join(app, 'resources', 'app', 'package.json'), 'utf8')).version
  } catch {
    return null
  }
}

/** A connection that only reads, as anybody has who finds the key of the engine. */
export async function reading(fn) {
  const { EngineClient } = await import(pathToFileURL(join(packages, 'client', 'src', 'index.js')).href)
  // The window can be there before the engine, whose file may still be that of the one before.
  let client
  for (const last = Date.now() + 60_000; !client; await sleep(500)) {
    try {
      client = await EngineClient.connect(JSON.parse(readFileSync(join(data, 'engine.json'), 'utf8')))
    } catch (error) {
      if (Date.now() > last) throw error
    }
  }
  try {
    return await fn(client)
  } finally {
    client.close()
  }
}

// The setup, which asks one thing on each screen.
/** What its screen asks, and all the words that show. `null`: there is no setup. */
export const screenNow = () =>
  view.run(() => {
    const title = document.querySelector('form h1')
    if (!title || document.querySelector('nav[aria-label="Sidebar"]')) return null
    // biome-ignore lint/performance/useDomNodeTextContent: only the words that show
    return { title: title.textContent.trim(), says: document.body.innerText.replace(/\s+/g, ' ').trim() }
  })
export const inSetup = async () => (await screenNow()) !== null || (await inOldSetup())
export const setupShows = () => until('The setup', inSetup, 90, 200)
export const inVecdo = () => view.run(() => document.querySelector('nav[aria-label="Sidebar"]') !== null)
export const vecdoShows = () => until('The sidebar', inVecdo, 90)
/** Waits until the setup asks `question`, which is a pattern, and gives its screen. */
export const asked = (question, seconds = 30) =>
  until(
    `"${question}" in the setup`,
    async () => {
      const now = await screenNow()
      return now && new RegExp(question).test(now.title) ? now : null
    },
    seconds,
    300,
  )
/** Follows the setup until `done`, and writes down each change of what it says. `null`: that did not come. */
export async function follow(see, seconds, done) {
  let before = ''
  for (const last = Date.now() + seconds * 1_000; ; await sleep(500)) {
    const now = await screenNow()
    const words = now ? `${now.title} | ${now.says}` : 'No setup'
    // The time and the part of a download that it counts are no change.
    const still = words.replace(/\d+/g, '')
    if (still !== before) see(words.slice(0, 700))
    before = still
    if (now && done(now)) return now
    if (Date.now() > last) return null
  }
}
/** What the setup says while the program of an account is looked for or installed, on each of its screens. */
export const comes = ({ says }) => /installing what|looking at what/i.test(says)
/** From the accounts that are connected into Vecdo: with a folder that the user has, and agents that ask first. */
export async function throughSetup(see, shot, { name, path }) {
  await view.click({ text: 'Go on' })
  await asked('^How do you want to start')
  await view.click({ like: '^Just a folder' })
  await asked('^Which folder')
  await view.click({ like: '^A folder that I have' })
  await pickFolder(path)
  const { title } = await asked('^How much may ')
  see(`${name} is taken, and it asks: ${title}`)
  const first = await view.find({ like: '^(Start|Choose one of the two)$' })
  if (!first?.disabled) throw new Error(`Nothing is chosen yet, but "${first?.words}" can be pressed`)
  await view.click({ selector: 'label', like: '^Ask me first' })
  await shot('how-much')
  await view.click({ text: 'Start' })
  await vecdoShows()
}

// The setup until 0.1.10, with all of it on one page.
export const OLD_START = '^Start using Vecdo$'
/** What a row says while its sign-in waits for the browser or a code. */
export const WAITS = /Signing in|Waiting/i
export const inOldSetup = async () => (await view.text()).includes('Set up Vecdo')
/** What stands at each agent and at Git, and whether the button that starts Vecdo can be pressed. */
export const oldSetup = () =>
  view.run(
    (agents, git, start) => {
      const [gitRow, ...rows] = [git, ...agents].map(({ name, apart }) => {
        const title = [...document.querySelectorAll('p')].find((p) => p.textContent.trim() === name)
        let part = title
        while (part?.parentElement && !apart.some((other) => part.parentElement.textContent.includes(other)))
          part = part.parentElement
        // biome-ignore lint/performance/useDomNodeTextContent: only the words that show
        return { name, says: part ? part.innerText.replace(/\s+/g, ' ').trim() : 'not there' }
      })
      const button = [...document.querySelectorAll('button')].find((b) => new RegExp(start).test(b.textContent.trim()))
      return { rows, git: gitRow.says, start: button ? (button.disabled ? 'disabled' : 'can be pressed') : 'not there' }
    },
    AGENTS.map(({ name }) => ({ name, apart: [GIT, ...others(name)] })),
    { name: GIT, apart: AGENTS.map(({ name }) => name) },
    OLD_START,
  )
/** As `follow`, in the old one. */
export async function followOld(see, seconds, done) {
  let before = ''
  for (const last = Date.now() + seconds * 1_000; ; await sleep(1_000)) {
    const now = await oldSetup()
    const words = `${now.rows.map(({ says }) => says).join(' | ')} | ${now.git} | Start: ${now.start}`
    const still = words.replace(/\d+/g, '')
    if (still !== before) see(words)
    before = still
    if (done(now)) return now
    if (Date.now() > last) return null
  }
}

/** The pages that browsers were started with since `known`. */
export const pagesSince = (known) =>
  programs().flatMap(({ pid, name, line }) => {
    const url =
      !known.has(pid) && /^(msedge|chrome|firefox|iexplore)\.exe$/i.test(name) && /https?:\/\/[^\s"]+/.exec(line ?? '')
    return url && !/--type=/.test(line) ? [{ pid, name, url: url[0] }] : []
  })
/** The pages that open within `seconds`, also those that a browser which runs already takes over. */
export async function pagesWithin(seconds) {
  const { stdout } = await promisify(execFile)(join(here, 'bin', 'desk.exe'), ['browsers', String(seconds * 1_000)], {
    maxBuffer: 64 * 1024 * 1024,
  })
  const all = JSON.parse(stdout)
  const unread = all.filter(({ line }) => !line).length
  if (unread > 0) log(`  ${unread} of ${all.length} programs of browsers ended before their words could be read`)
  return all.flatMap(({ name, line, at }) => {
    const url = /https?:\/\/[^\s"]+/.exec(line)?.[0]
    return url && !/--type=/.test(line) ? [{ name, url, at }] : []
  })
}
/**
 * The pages of sign-ins that Edge itself has written down, closed as it is now: each by the one thing in it that is new
 * every time. That is never shown. A browser that only hands its page to the first can end before anybody sees it.
 */
export function pagesInEdge() {
  const folder = join(local, 'Microsoft', 'Edge', 'User Data', 'Default')
  const sessions = join(folder, 'Sessions')
  const files = [
    ...['History', 'History-journal', 'History-wal'].map((name) => join(folder, name)),
    ...(existsSync(sessions) ? readdirSync(sessions).map((name) => join(sessions, name)) : []),
  ]
  const found = new Map()
  for (const file of files.filter(existsSync))
    for (const [url, challenge] of readFileSync(file, 'latin1').matchAll(
      /https:\/\/[a-z.]+\/[\w./-]*\?[\w.~%&=+-]*?code_challenge=([\w-]{43})/g,
    ))
      found.set(challenge, url)
  return found
}
/** The browsers of the user that run now, by their first program. */
const openNow = () =>
  programs().filter(({ name, line }) => /^(msedge|chrome)\.exe$/i.test(name) && line && !/--type=/.test(line))
/**
 * Who holds their file with cookies, so that nobody else can open it: the browsers, and the window of Vecdo itself. The
 * guard has to start all the same (0x80070020).
 */
const COOKIES = {
  Edge: join(local, 'Microsoft', 'Edge', 'User Data', 'Default', 'Network', 'Cookies'),
  Chrome: join(local, 'Google', 'Chrome', 'User Data', 'Default', 'Network', 'Cookies'),
  Vecdo: join(home, 'AppData', 'Roaming', 'Vecdo', 'Network', 'Cookies'),
}
const holdsCookies = () =>
  Object.keys(COOKIES).filter((name) => {
    if (!existsSync(COOKIES[name])) return false
    try {
      closeSync(openSync(COOKIES[name], 'r'))
      return false
    } catch {
      return true
    }
  })
const browserHoldsCookies = () => holdsCookies().some((name) => name !== 'Vecdo')
const seeOpen = (see) =>
  see(`Browsers open: ${named(openNow())}. Their cookies hold: ${holdsCookies().join(', ') || 'nobody'}`)
/** What has to be so before a step that is about an open browser, or else it shows nothing. */
function needBrowser(see) {
  seeOpen(see)
  if (openNow().length === 0) throw new Error('No browser is open, so this step shows nothing')
  if (!browserHoldsCookies()) throw new Error('The browser holds no cookies, so this step shows nothing')
}
export const closeBrowsers = () => {
  for (const name of ['msedge.exe', 'chrome.exe', 'firefox.exe']) end('/IM', name, '/T')
}

/** The browser comes back from `page` to the agent that waits on this computer, with `answer`: null when none waits. */
export async function comeBack(see, page, answer) {
  const address = new URL(page.url)
  const back = address.searchParams.get('redirect_uri')
  if (!back?.startsWith('http://'))
    throw new Error(`The page does not come back to this computer, but goes to ${back}, which shows a code`)
  const url = new URL(back)
  for (const [name, value] of Object.entries(answer)) url.searchParams.set(name, value)
  url.searchParams.set('state', address.searchParams.get('state') ?? '')
  return await fetch(url).then(
    ({ status }) => {
      see(`The browser came back to port ${url.port}: ${status}`)
      return status
    },
    (error) => {
      see(`Nothing listened at port ${url.port}: ${error.cause?.code ?? error.message}`)
      return null
    },
  )
}

/** Answers the dialog of Windows that asks for a folder. */
export async function pickFolder(folder) {
  const dialog = await until(
    'The dialog of Windows for a folder',
    () => windows().find(({ kind, name }) => kind === '#32770' && name === 'Vecdo'),
    20,
  )
  const field = dialog.parts.findLast(({ kind }) => kind === 'Edit')
  const button = dialog.parts.find(({ kind, id }) => kind === 'Button' && id === 1)
  if (!field || !button)
    throw new Error(
      `The dialog has no field or button: ${JSON.stringify(dialog.parts.map(({ kind, id, text }) => [kind, id, text])).slice(0, 600)}`,
    )
  desk('text', String(field.handle), folder)
  desk('click', String(button.handle))
  await until('The end of the dialog', () => !windows().some(({ handle }) => handle === dialog.handle), 15)
}

// Conversations.
export const shown = async () => (await view.text()).replace(/\s*\n\s*/g, ' ⏎ ').slice(0, 1_500)
/** Starts a task as a user does, with the login of `agent`, and gives its chat. */
export async function send(words, { project, agent }) {
  await view.click({ text: 'New conversation' })
  await view.click({ like: '^Folder: ' })
  await view.click({ selector: '[role="menu"] button', like: `^${project}` })
  const model = {
    selector:
      '[data-composer] ~ * button[aria-haspopup="menu"], section[aria-label="Message"] button[aria-haspopup="menu"]',
    like: 'Claude|Codex|Antigravity|Choose account',
    last: true,
  }
  await view.click(model)
  await view.type(agent.pick)
  await sleep(500)
  // The models stand above the logins, and those of Antigravity can have the name of another agent.
  await view.click({
    selector: '[data-model-menu] button[role="menuitem"]',
    like: `^\\W*\\w?${agent.pick}`,
    last: agent.pick === agent.login,
  })
  const chosen = (await view.find(model))?.words ?? 'nothing'
  if (!new RegExp(`^\\W*\\w?${agent.login}`).test(chosen))
    throw new Error(`Not ${agent.login} is chosen, but ${chosen}`)
  await view.click({ selector: '[data-composer]' })
  await view.type(words)
  const before = await reading((client) => client.request('chat.list', {}))
  await view.click({ text: 'Send' })
  return { before: new Set(before.map(({ id }) => id)) }
}
/** The chat that came after `before`, once its turn is over, or what the window says when there is none. */
export async function ending({ before }, seconds, done = ({ status }) => !['new', 'running'].includes(status)) {
  for (const last = Date.now() + seconds * 1_000; ; await sleep(500)) {
    const chats = await reading((client) => client.request('chat.list', {}))
    const chat = chats.find(({ id }) => !before.has(id))
    if (chat && done(chat)) return chat
    // One error may pass. The second is what the user gets, with longer and longer waits.
    const again = /[^\n]*try 2 of \d+/.exec(await view.text())?.[0]
    if (again) {
      await view.click({ text: 'Stop' }).catch(() => {})
      throw new Error(`It does not start, and is tried again and again: ${again}`)
    }
    // biome-ignore lint/performance/useDomNodeTextContent: only the words that show
    const alert = await view.run(() => document.querySelector('[role="alert"]')?.innerText ?? null)
    if (!chat && alert) throw new Error(`Vecdo says: ${alert}`)
    if (Date.now() > last)
      throw new Error(`No end within ${seconds} s: ${chat?.status ?? 'no chat'}. The window says: ${await shown()}`)
  }
}

/** Asks run.mjs, which is an administrator, for something that a user does outside Vecdo. */
export async function ask(what) {
  writeFileSync(join(out, `ask-${what}`), '')
  await until(`The answer to ${what}`, () => !existsSync(join(out, `ask-${what}`)), 60)
}

export const PROJECTS = [
  { name: 'with-git', git: true, path: join(home, 'Documents', 'with-git') },
  { name: 'without-git', git: false, path: join(home, 'Documents', 'without-git') },
  { name: 'မြန်မာ စာ project', git: true, path: join(home, 'Documents', 'မြန်မာ စာ project') },
]

/** Adds the folder of `project`: in the sidebar, or on the page of the old setup. */
export async function addFolder(see, { name, path }) {
  if (await inVecdo()) {
    await view.click({ text: 'Add a project' })
    await view.click({ selector: '[role="menu"] button', like: '^Open a folder' })
  } else await view.click({ text: 'Add a folder' })
  await pickFolder(path)
  await until(`${name} in the list`, async () => (await view.text()).includes(name), 20)
  see(`${name} is there`)
}
/** The agents of the tests in the place of the real ones, which are signed in but Antigravity, and the projects. */
export function putFakes() {
  for (const { program } of AGENTS) {
    mkdirSync(dirname(program), { recursive: true })
    if (existsSync(program)) renameSync(program, `${program}.real`)
    copyFileSync(join(here, 'bin', 'fake.exe'), program)
  }
  for (const { path, git } of PROJECTS) {
    if (git) cpSync(join(here, 'seed'), path, { recursive: true })
    else mkdirSync(path, { recursive: true })
    writeFileSync(join(path, 'notes.txt'), 'မင်္ဂလာပါ\r\n')
  }
}

mkdirSync(out, { recursive: true })

// The steps that more than one way takes.
export const computer = () =>
  step('computer', 'A new user on a new computer', async ({ see, screen }) => {
    const { username } = userInfo()
    const script =
      '$v = Get-ItemProperty "HKLM:\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion"; "$((Get-CimInstance Win32_OperatingSystem).Caption) $($v.DisplayVersion) $($v.CurrentBuildNumber).$($v.UBR) $env:PROCESSOR_ARCHITECTURE"; "administrator: $(([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole(544))"; whoami /groups | Select-String "Mandatory Label"; "antivirus of Windows: $((Get-Service WinDefend -ErrorAction SilentlyContinue).Status)"; Get-Command git, node, npm, claude, codex, agy, gh, pwsh, winget -ErrorAction SilentlyContinue | ForEach-Object { "FOUND $($_.Name) $($_.Source)" }; "LOOKED"'
    const env = environment()
    see(`The user "${username}" in ${home}`)
    const said = spawnSync(powershell, ['-NoProfile', '-NonInteractive', '-Command', script], { encoding: 'utf8', env })
    const lines = `${said.stdout}${said.stderr}`.split(/\r?\n/).flatMap((line) => line.trim() || [])
    for (const line of lines) see(line)
    see(`PATH: ${env.PATH}`)
    for (const { name, program } of AGENTS)
      if (existsSync(program)) throw new Error(`${name} is there already: ${program}`)
    if (existsSync(join(process.env.ProgramFiles ?? 'C:\\Program Files', 'Git', 'cmd', 'git.exe')))
      throw new Error('Git is there already')
    screen('desktop')
    // Every Windows 11 brings winget. Nothing else of these is on a new computer.
    const there = lines.filter((line) => /^FOUND (?!winget)/i.test(line))
    if (!lines.includes('LOOKED')) throw new Error('Windows did not say what is on this computer')
    if (!lines.includes('administrator: False')) throw new Error('The user is an administrator')
    if (there.length > 0) throw new Error(`This is no new computer: ${there.join(', ')}`)
  })

/** Longer than anybody waits, but the runner with an ARM processor needs more than five minutes. */
const INSTALL_MS = 20 * 60_000
/** Opens the installer `file` as a user does, until it is over and Vecdo shows. */
export const install = (id, title, file) =>
  step(id, title, async ({ see, screen, of }) => {
    const child = spawn(file, [], { env: environment(), stdio: 'ignore' })
    let exit = null
    child.on('exit', (code) => {
      exit = code
    })
    child.on('error', (error) => see(`It did not start: ${error.message}`))
    const known = new Map()
    const clicked = new Set()
    for (const last = Date.now() + INSTALL_MS; exit === null && Date.now() < last; await sleep(150)) {
      for (const { handle, name, title, parts } of windows().filter(({ name }) =>
        /^(Vecdo-Setup|Un_|Au_)/i.test(name ?? ''),
      )) {
        const words = [title, ...parts.map(({ text }) => text).filter(Boolean)].join(' / ')
        if (known.get(handle) !== words) {
          see(`${name} shows: ${words}`)
          if (!known.has(handle)) screen('installer')
          known.set(handle, words)
        }
        const next = parts.find(
          ({ kind, text, enabled }) =>
            enabled &&
            /^Button$/i.test(kind) &&
            /^(next|install|finish|ok|close|retry)\b/i.test(text.replace('&', '')) &&
            // While the installer opens Vecdo, its window goes by itself, so nobody has to close it.
            !(/^&?close/i.test(text) && /Opening Vecdo|not opened yet/.test(words)),
        )
        if (next && !clicked.has(words)) {
          clicked.add(words)
          of(handle, 'page')
          see(`The user presses "${next.text}"`)
          desk('click', String(next.handle))
        }
      }
    }
    see(`The installer ended with ${exit}`)
    screen('after-installer')
    see(`Installed: ${version()}`)
    if (exit !== 0 || !file.includes(version())) throw new Error('This Vecdo is not installed')
    const opened = await until(
      'The window of Vecdo, which nobody opened yet',
      () => windows().find(({ name }) => name === 'Vecdo'),
      30,
      200,
    ).catch(() => null)
    see(opened ? 'Vecdo opened by itself' : 'Vecdo did not open by itself within 30 s')
    await sleep(3_000)
    screen('first-window')
    const menu = join(home, 'AppData', 'Roaming', 'Microsoft', 'Windows', 'Start Menu', 'Programs')
    see(
      `Start menu: ${existsSync(join(menu, 'Vecdo.lnk'))}, desktop: ${existsSync(join(home, 'Desktop', 'Vecdo.lnk'))}`,
    )
  })

/**
 * The programs of the agents that Vecdo installed, in its guard. `browser`: while one is open. On a Windows that has no
 * guard there is nothing to start, but Vecdo has to know it.
 */
export const inGuard = (id, title, { browser = false } = {}) =>
  step(id, title, async ({ see }) => {
    if (browser) needBrowser(see)
    else seeOpen(see)
    const cwd = join(home, 'Documents', 'guard-try')
    const temporary = join(local, 'Temp')
    const line = (message) => `${JSON.stringify(message)}\n`
    const [claude, codex, agy] = AGENTS.map(({ program }) => program)
    const own = { cwd, writable: [cwd, temporary] }
    const list = [
      { name: 'cmd', command: [join(system, 'System32', 'cmd.exe'), '/d', '/c', 'echo hello'], ...own },
      { name: 'PowerShell', command: [powershell, '-NoProfile', '-NonInteractive', '-Command', 'Get-Date'], ...own },
      ...AGENTS.filter(({ program }) => existsSync(program)).map(({ name, program }) => ({
        name: `${name} says its version`,
        command: [program, '--version'],
        ...own,
      })),
      {
        ...{
          name: 'Claude Code takes orders',
          cwd,
          writable: [cwd, temporary, join(home, '.claude'), join(home, '.claude.json*')],
        },
        command: [claude, '-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose'],
        ...{
          input: line({ type: 'control_request', request_id: 'one', request: { subtype: 'initialize' } }),
          until: '"control_response"',
        },
      },
      {
        ...{
          name: 'Codex takes orders',
          cwd,
          writable: [cwd, temporary, join(home, '.codex')],
          command: [codex, 'app-server'],
        },
        ...{
          input: line({ id: 1, method: 'initialize', params: { clientInfo: { name: 'journey', version: '1' } } }),
          until: '"id":1',
        },
      },
      {
        ...{ name: 'Antigravity takes orders', cwd, writable: [cwd, temporary, join(home, '.gemini')] },
        command: [agy, 'models'],
        until: 'sign in',
      },
    ].filter(({ command }) => GUARD && existsSync(command[0]))
    mkdirSync(join(home, '.claude'), { recursive: true })
    mkdirSync(join(home, '.codex'), { recursive: true })
    mkdirSync(join(home, '.gemini'), { recursive: true })
    const file = join(out, `${id}.json`)
    writeFileSync(file, JSON.stringify(list))
    // For comparison: agents run their commands in PowerShell, so what the guard adds to its start counts every time. What
    // PowerShell knows of its modules it keeps in this file, but not from within the guard. Without it every start is slow.
    const known = join(local, 'Microsoft', 'Windows', 'PowerShell', 'ModuleAnalysisCache')
    see(`What PowerShell knows of its modules: ${existsSync(known) ? `${statSync(known).size} bytes` : 'nothing kept'}`)
    const began = Date.now()
    spawnSync(powershell, ['-NoProfile', '-NonInteractive', '-Command', 'Get-Date'], { env: environment() })
    see(`PowerShell outside the guard: ${Date.now() - began} ms`)
    const { stdout, stderr } = spawnSync(node, [join(here, 'in-guard.mjs'), join(packages, 'engine'), file], {
      encoding: 'utf8',
      env: environment(),
      timeout: 600_000,
      windowsHide: true,
    })
    if (stderr.trim()) see(stderr.trim().slice(-600))
    const said = stdout
      .split(/\r?\n/)
      .filter((line) => line.startsWith('{'))
      .map((line) => JSON.parse(line))
    for (const { name, ok, code, ms, priority, said: words } of said)
      see(
        `${ok ? 'yes' : 'NO'} ${name} (${ms} ms${code ? `, ${code}` : ''}${priority ? `, priority ${priority}` : ''}):${words.replace(/\s+/g, ' ').slice(-300)}`,
      )
    if (said.length === 0) throw new Error('Nothing was tried')
    if (!GUARD) {
      if (said[0].ok) throw new Error('This Windows has the guard: windows-journey.yml says that it has none')
      return see('As expected: this Windows has no guard')
    }
    const failed = said.filter(({ ok }) => !ok).map(({ name }) => name)
    if (failed.length > 0) throw new Error(`Not in the guard: ${failed.join(', ')}`)
  })

/** A press that connects the account of an agent: its card, its row below those that are connected, or "Try again". */
export async function connect(see, { name, account }) {
  // A button that has just come takes no click yet, because that one was meant for what stood there before.
  await sleep(1_000)
  const now = await screenNow()
  const again = now?.title === `${account} is not connected`
  const row = { like: '^(Sign in|Try again|Retry)$', near: name, apart: others(name) }
  await view.click(again ? { text: 'Try again' } : now ? { like: `^(Continue with )?${account}` } : row)
  see(`Pressed "${again ? 'Try again' : now ? `Continue with ${account}` : 'Sign in'}" for ${name}`)
}

/** What a press that connects an agent opens, after how long. Its program is there already. */
export async function signIn(see, agent, known) {
  const began = Date.now()
  await connect(see, agent)
  return await pageOf(see, agent, known, began)
}

/**
 * Goes on with `code` where the browser cannot come back to this computer: the user closes its page with the error, and
 * pastes what the next one shows. `shot` takes a picture before that.
 */
export async function giveCode(see, shot, agent, known, code) {
  closeBrowsers()
  const began = Date.now()
  await view.click({ text: 'Use a code instead' })
  see('Pressed "Use a code instead"')
  const page = await pageOf(see, agent, known, began)
  const back = new URL(page.url).searchParams.get('redirect_uri')
  if (back?.startsWith('http://')) throw new Error(`The page shows no code, but comes back to ${back}`)
  await view.click({ selector: 'input', like: '^Code of the sign-in page' })
  await view.type(code)
  await shot('code')
  await view.click({ text: 'Continue' })
  see('Pasted the code and pressed "Continue"')
}

/** Why nothing goes on for an agent before its page opened, or `null` while it does. */
async function stopped({ name, account }) {
  const now = await screenNow()
  if (now) return now.says.includes(`${account} is not connected`) ? now.says : null
  const { says } = (await oldSetup()).rows.find((row) => row.name === name)
  return WAITS.test(says) ? null : says
}

/** The page that opens in the browser after a press of the user at `began`. */
export async function pageOf(see, agent, known, began) {
  const { name } = agent
  const page = await until(
    `The page of ${name} in the browser`,
    async () => {
      const found = pagesSince(known)[0]
      if (found) return found
      const why = Date.now() - began > 3_000 ? await stopped(agent) : null
      if (why) throw new Error(`It stopped before any page: ${why}`)
      return null
    },
    90,
  )
  known.add(page.pid)
  see(`${page.name} opened after ${((Date.now() - began) / 1_000).toFixed(1)} s with ${page.url}`)
  seePriority(see, `The browser that the sign-in of ${name} opened`, [page], false)
  seePriority(see, `The sign-in of ${name}`, agentPrograms(agent, /\blogin\b/), false)
  return page
}

/**
 * "HI" to an agent: until its answer. `browser`: while one is open. `git: false`: on a computer without Git, which only
 * Vecdo can have got. `told`: what the user may be told instead of an answer, when it says what to do.
 */
export const hi = (agent, project, when, id, { browser = false, git = true, told = null } = {}) =>
  step(`hi-${id}-${agent.family}`, `HI to ${agent.name} in "${project.name}"${when}`, async ({ see, shot }) => {
    if (browser) needBrowser(see)
    else seeOpen(see)
    if (!git) {
      const { path } = await reading((client) => client.request('git.find', {}))
      if (path && !isOwnGit(path)) throw new Error(`Git is on this computer, so this step shows nothing: ${path}`)
      see(path ? `Vecdo got a Git of its own: ${path}` : 'There is no Git')
    }
    const sent = await send('HI', { project: project.name, agent })
    see('Sent')
    try {
      if (!git) {
        await sleep(3_000)
        see(`Meanwhile the window says: ${await shown()}`)
        await shot('meanwhile')
      }
      const chat = await ending(sent, git ? 120 : GIT_SECONDS)
      see(
        `${chat.status}: ${chat.lastTurn?.failure ? `${chat.lastTurn.failure.reason}: ${chat.lastTurn.failure.message}` : chat.lastTurn?.result}`,
      )
      await sleep(1_000)
      await shot('answer')
      const why = chat.lastTurn?.failure?.message ?? ''
      if (chat.status !== 'finished' && !told?.test(why)) throw new Error(`The task ${chat.status}: ${why}`)
    } finally {
      see(`The window says: ${await shown()}`)
    }
  })

/** Full access for `projects`, as a user of a Windows without the guard gives it: agents run there in no other way. */
export const fullAccess = (projects) =>
  step('full-access', 'Full access for the projects, as this Windows has no guard', async ({ see, shot }) => {
    for (const { name } of projects) {
      await view.click({ selector: 'nav[aria-label="Sidebar"] button', like: `^${name}` })
      await view.click({ text: 'Settings', last: true })
      await view.click({ selector: 'button[role="switch"]', text: 'Full access' })
      await until(
        `Full access of ${name}`,
        () =>
          reading((client) => client.request('project.list', {})).then((all) =>
            all.some((project) => project.name === name && project.access === 'full'),
          ),
        10,
      )
      see(`${name} has it`)
      if (name === projects[0].name) await shot('full-access')
      await view.click({ text: 'Back to tasks' })
    }
  })

/** Edge and Chrome, as far as they are there, with a page. */
export const openBrowsers = (id = 'browser') =>
  step(id, 'The user has a browser open', async ({ see, screen }) => {
    const places = [process.env['ProgramFiles(x86)'], process.env.ProgramFiles].filter(Boolean)
    for (const path of ['Microsoft\\Edge\\Application\\msedge.exe', 'Google\\Chrome\\Application\\chrome.exe']) {
      const program = places.map((place) => join(place, path)).find(existsSync)
      see(`${basename(path)}: ${program ?? 'not on this computer'}`)
      if (program)
        spawn(program, ['--no-first-run', 'https://example.com'], {
          env: environment(),
          stdio: 'ignore',
          detached: true,
        }).unref()
    }
    await until('The cookies that a browser holds', browserHoldsCookies, 60).catch((error) => see(error.message))
    await sleep(5_000)
    screen('browsers')
    needBrowser(see)
  })

export const uninstall = () =>
  step(
    'uninstall',
    'Vecdo is removed while it runs',
    async ({ see, screen }) => {
      leave()
      const name = readdirSync(app).find((file) => /^Uninstall .+\.exe$/.test(file))
      if (!name) throw new Error('There is no uninstaller')
      spawn(join(app, name), [], { env: environment(), cwd: home, stdio: 'ignore', detached: true }).unref()
      const answered = new Set()
      const last = Date.now() + 180_000
      while (Date.now() < last) {
        const dialog = windows().find(
          ({ handle, kind, title }) => kind === '#32770' && /Vecdo/.test(title) && !answered.has(handle),
        )
        if (dialog) {
          see(
            `${dialog.title}: ${dialog.parts
              .filter(({ kind }) => kind === 'Static')
              .map(({ text }) => text)
              .join(' ')
              .trim()}`,
          )
          screen('message')
          answered.add(dialog.handle)
          const button = dialog.parts.find(({ kind, text }) => kind === 'Button' && /^&?(OK|Yes)/i.test(text))
          if (button) desk('click', String(button.handle))
          if (!existsSync(vecdo)) break
        }
        await sleep(500)
      }
      await sleep(5_000)
      see(
        `The folder of Vecdo: ${existsSync(app) ? 'still there' : 'gone'}. Its data: ${existsSync(data) ? 'still there' : 'gone'}. These run: ${named(ours())}`,
      )
      if (existsSync(vecdo)) throw new Error('Vecdo is still there')
    },
    { blocks: false },
  )

/** The end of the walk: 1 when a user could not go on at some step, or when there was none. */
export function over() {
  keep()
  log(`Over: ${steps.filter(({ ok }) => ok).length} of ${steps.length} steps worked`)
  process.exit(steps.length === 0 || steps.some(({ ok, blocks }) => blocks && !ok) ? 1 : 0)
}
