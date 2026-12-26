// The journey of a new user of Vecdo on Windows, walked as that user, who is no administrator (run.mjs makes them and
// starts this): from the installer to the first answer of each agent, and until Vecdo is removed. Each step says how
// long it took, what the user saw and whether it worked, and goes on when one before it did not, so that one run finds
// as much as it can. Everything goes to `out`: journey.json, walk.log and the pictures.
//
// Nobody signs in anywhere: the real agents get as far as the page of the browser, whose address is never written down
// whole, and the first answers come from the fakes of the tests of the engine, in the guard of Vecdo.
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import {
  appendFileSync,
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { homedir, userInfo } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { DEBUG, windowOf } from './window.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const out = join(here, 'out')
const { setup, onlySteps = null } = JSON.parse(readFileSync(join(here, 'journey-settings.json'), 'utf8'))
const home = homedir()
const local = join(home, 'AppData', 'Local')
const app = join(local, 'Programs', 'vecdo')
const vecdo = join(app, 'Vecdo.exe')
const node = join(app, 'resources', 'node', 'bin', 'node.exe')
const packages = join(app, 'resources', 'app', 'apps', 'desktop', 'node_modules', '@vecdo')
const data = join(home, 'vecdo')
const system = process.env.SystemRoot ?? 'C:\\Windows'
const powershell = join(system, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
const AGENTS = [
  { family: 'claude', name: 'Claude Code', program: join(home, '.local', 'bin', 'claude.exe'), cli: 'claude' },
  {
    family: 'codex',
    name: 'Codex',
    program: join(local, 'Programs', 'OpenAI', 'Codex', 'bin', 'codex.exe'),
    cli: 'codex',
  },
  { family: 'antigravity', name: 'Antigravity', program: join(local, 'agy', 'bin', 'agy.exe'), cli: 'agy' },
]
const others = (name) => AGENTS.map((agent) => agent.name).filter((other) => other !== name)

// What is written down.
const steps = []
const log = (words) => {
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
async function step(id, title, fn, { blocks = true } = {}) {
  if (onlySteps && !onlySteps.includes(id)) return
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
      if (view) await view.picture(picture('failed'))
      desk('screen', picture('failed-screen'))
    } catch {}
  }
  one.seconds = Math.round((Date.now() - began) / 100) / 10
  keep()
}

// The desktop, by desk.exe.
function desk(...args) {
  return JSON.parse(
    execFileSync(join(here, 'bin', 'desk.exe'), args, {
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
      timeout: 60_000,
    }),
  )
}
const windows = () => desk('windows')
const programs = () => desk('programs')
/** The programs of this user that belong to Vecdo or an agent. */
const ours = () =>
  programs().filter(
    ({ path, line }) => line !== null && /\\(vecdo|agy|codex|claude)[\\.]|claude\.exe|codex\.exe/i.test(path ?? ''),
  )
const named = (list) => list.map(({ name, pid }) => `${name} ${pid}`).join(', ') || 'none'
const end = (...args) => spawnSync(join(system, 'System32', 'taskkill.exe'), [...args, '/F'], { stdio: 'ignore' })

async function until(what, check, seconds, every = 500) {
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
function environment() {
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

// The window of Vecdo.
let view = null
let started = null
async function open({ seconds = 120 } = {}) {
  const began = Date.now()
  started = spawn(vecdo, [DEBUG], { env: environment(), cwd: home, stdio: 'ignore', detached: true })
  started.unref()
  view = await windowOf(seconds)
  if (!view) throw new Error(`No window of Vecdo came within ${seconds} s`)
  return Date.now() - began
}
const leave = () => {
  view?.close()
  view = null
}
/** All of Vecdo ends at once, as when Windows ends the session of the user. */
async function endAll() {
  leave()
  end('/IM', 'Vecdo.exe', '/T')
  for (const { pid } of ours()) end('/PID', String(pid), '/T')
  await until('The end of Vecdo', () => ours().length === 0, 30).catch(() => {})
}
/** Vecdo as on its first start again, with the agents that are installed. */
async function forget() {
  await endAll()
  for (const folder of [data, join(home, 'AppData', 'Roaming', 'Vecdo')])
    rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 })
}

/** A connection that only reads, as anybody has who finds the key of the engine. */
async function reading(fn) {
  const { EngineClient } = await import(pathToFileURL(join(packages, 'client', 'src', 'index.js')).href)
  const client = await EngineClient.connect(JSON.parse(readFileSync(join(data, 'engine.json'), 'utf8')))
  try {
    return await fn(client)
  } finally {
    client.close()
  }
}

// The setup.
const START = '^(Start using Vecdo|Open Vecdo|Continue|Start)$'
/** What stands at each agent in the setup, and whether the button that starts Vecdo can be pressed. */
const setUp = () =>
  view.run(
    (agents, start) => {
      const rows = agents.map(({ name, apart }) => {
        const title = [...document.querySelectorAll('p')].find((p) => p.textContent.trim() === name)
        let part = title
        while (part?.parentElement && !apart.some((other) => part.parentElement.textContent.includes(other)))
          part = part.parentElement
        // biome-ignore lint/performance/useDomNodeTextContent: only the words that show
        return { name, says: part ? part.innerText.replace(/\s+/g, ' ').trim() : 'not there' }
      })
      const button = [...document.querySelectorAll('button')].find((b) => new RegExp(start).test(b.textContent.trim()))
      return { rows, start: button ? (button.disabled ? 'disabled' : 'can be pressed') : 'not there' }
    },
    AGENTS.map(({ name }) => ({ name, apart: others(name) })),
    START,
  )
/** Follows the setup until `done`, and writes down each change of what it says. */
async function follow(see, seconds, done) {
  let before = ''
  for (const last = Date.now() + seconds * 1_000; ; await sleep(1_000)) {
    const now = await setUp()
    const words = `${now.rows.map(({ says }) => says).join(' | ')} | Start: ${now.start}`
    if (words !== before) see(words)
    before = words
    if (done(now)) return now
    if (Date.now() > last) return null
  }
}

/** The pages that browsers were started with since `known`. */
const pagesSince = (known) =>
  programs().flatMap(({ pid, name, line }) => {
    const url =
      !known.has(pid) && /^(msedge|chrome|firefox|iexplore)\.exe$/i.test(name) && /https?:\/\/[^\s"]+/.exec(line ?? '')
    return url && !/--type=/.test(line) ? [{ pid, name, url: url[0] }] : []
  })
const closeBrowsers = () => {
  for (const name of ['msedge.exe', 'chrome.exe', 'firefox.exe']) end('/IM', name, '/T')
}

/** Answers the dialog of Windows that asks for a folder. */
async function pickFolder(folder) {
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
const shown = async () => (await view.text()).replace(/\s*\n\s*/g, ' ⏎ ').slice(0, 1_500)
/** Starts a task as a user does, and gives its chat. */
async function send(words, { project, agent }) {
  await view.click({ text: 'New conversation' })
  if (project) {
    await view.click({ like: '^Folder: ' })
    await view.click({ selector: '[role="menu"] button', like: `^${project}` })
  }
  if (agent) {
    await view.click({
      selector:
        '[data-composer] ~ * button[aria-haspopup="menu"], section[aria-label="Message"] button[aria-haspopup="menu"]',
      like: 'Claude|Codex|Antigravity|Choose account',
      last: true,
    })
    await view.type(agent)
    await sleep(500)
    await view.click({ selector: '[data-model-menu] button[role="menuitem"]', like: `^\\W*\\w?${agent}` })
  }
  await view.click({ selector: '[data-composer]' })
  await view.type(words)
  const before = await reading((client) => client.request('chat.list', {}))
  await view.click({ text: 'Send' })
  return { before: new Set(before.map(({ id }) => id)) }
}
/** The chat that came after `before`, once its turn is over, or what the window says when there is none. */
async function ending({ before }, seconds, done = ({ status }) => !['new', 'running'].includes(status)) {
  for (const last = Date.now() + seconds * 1_000; ; await sleep(500)) {
    const chats = await reading((client) => client.request('chat.list', {}))
    const chat = chats.find(({ id }) => !before.has(id))
    if (chat && done(chat)) return chat
    // biome-ignore lint/performance/useDomNodeTextContent: only the words that show
    const alert = await view.run(() => document.querySelector('[role="alert"]')?.innerText ?? null)
    if (!chat && alert) throw new Error(`Vecdo says: ${alert}`)
    if (Date.now() > last)
      throw new Error(`No end within ${seconds} s: ${chat?.status ?? 'no chat'}. The window says: ${await shown()}`)
  }
}

/** Asks run.mjs, which is an administrator, for something that a user does outside Vecdo. */
async function ask(what) {
  writeFileSync(join(out, `ask-${what}`), '')
  await until(`The answer to ${what}`, () => !existsSync(join(out, `ask-${what}`)), 60)
}

const PROJECTS = [
  { name: 'with-git', git: true, path: join(home, 'Documents', 'with-git') },
  { name: 'without-git', git: false, path: join(home, 'Documents', 'without-git') },
  { name: 'မြန်မာ စာ project', git: true, path: join(home, 'Documents', 'မြန်မာ စာ project') },
]

mkdirSync(out, { recursive: true })

await step('computer', 'A new user on a new computer', async ({ see, screen }) => {
  const { username } = userInfo()
  const script =
    '$v = Get-ItemProperty "HKLM:\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion"; "$((Get-CimInstance Win32_OperatingSystem).Caption) $($v.DisplayVersion) $($v.CurrentBuildNumber).$($v.UBR) $env:PROCESSOR_ARCHITECTURE"; "administrator: $(([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole(544))"; whoami /groups | Select-String "Mandatory Label"; "antivirus of Windows: $((Get-Service WinDefend -ErrorAction SilentlyContinue).Status)"; Get-Command git, node, npm, claude, codex, agy, gh, pwsh, winget -ErrorAction SilentlyContinue | ForEach-Object { "FOUND $($_.Name) $($_.Source)" }'
  const env = environment()
  see(`The user "${username}" in ${home}`)
  const said = spawnSync(powershell, ['-NoProfile', '-NonInteractive', '-Command', script], { encoding: 'utf8', env })
  for (const line of `${said.stdout}${said.stderr}`.split(/\r?\n/).filter((line) => line.trim())) see(line.trim())
  see(`PATH: ${env.PATH}`)
  for (const { name, program } of AGENTS)
    if (existsSync(program)) throw new Error(`${name} is there already: ${program}`)
  if (existsSync(join(process.env.ProgramFiles ?? 'C:\\Program Files', 'Git', 'cmd', 'git.exe')))
    throw new Error('Git is there already')
  screen('desktop')
})

await step('install', 'The installer, opened with a double click', async ({ see, screen, of }) => {
  const child = spawn(setup, [], { env: environment(), stdio: 'ignore' })
  let exit = null
  child.on('exit', (code) => {
    exit = code
  })
  child.on('error', (error) => see(`It did not start: ${error.message}`))
  const known = new Map()
  const clicked = new Set()
  for (const last = Date.now() + 300_000; exit === null && Date.now() < last; await sleep(150)) {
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
          enabled && /^Button$/i.test(kind) && /^&?(next|install|finish|ok|close)\b/i.test(text.replace('&', '')),
      )
      if (next && !clicked.has(`${words}`)) {
        clicked.add(words)
        of(handle, 'page')
        see(`The user presses "${next.text}"`)
        desk('click', String(next.handle))
      }
    }
  }
  see(`The installer ended with ${exit}`)
  screen('after-installer')
  if (exit !== 0 || !existsSync(vecdo)) throw new Error('Vecdo is not installed')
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
  see(`Start menu: ${existsSync(join(menu, 'Vecdo.lnk'))}, desktop: ${existsSync(join(home, 'Desktop', 'Vecdo.lnk'))}`)
})

if (!existsSync(vecdo)) process.exit(1)
// The one that the installer opened has no debugging port, so the journey begins again with one that has it.
await forget()
for (const { program } of AGENTS) if (existsSync(program)) log(`The first window had installed ${program} already`)

await step('first-start', 'The first start', async ({ see, shot }) => {
  see(`The window was there after ${((await open()) / 1_000).toFixed(1)} s`)
  await until('The setup', async () => (await view.text()).includes('Set up Vecdo'), 90, 200)
  see('The setup shows')
  await shot('setup')
})

await step('agents', 'The agents install by themselves', async ({ see, shot }) => {
  await sleep(4_000)
  await shot('installing')
  const over = await follow(see, 15 * 60, ({ rows }) =>
    rows.every(({ says }) => !/Installing…|not there|Looking for/.test(says)),
  )
  await shot('installed')
  const agents = await reading((client) => client.request('agent.list', {}))
  for (const { family, path, version, defaultLogin } of agents)
    see(`${family}: ${path ?? 'no program'} ${version ?? ''} ${JSON.stringify(defaultLogin)}`)
  const missing = AGENTS.filter(({ family }) => !agents.find((agent) => agent.family === family)?.version)
  if (!over) throw new Error('Not all were installed within 15 minutes')
  if (missing.length > 0) throw new Error(`Not installed: ${missing.map(({ name }) => name).join(', ')}`)
})

await step('guard', 'The real agents start in the guard of Vecdo', async ({ see }) => {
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
  ].filter(({ command }) => existsSync(command[0]))
  mkdirSync(join(home, '.claude'), { recursive: true })
  mkdirSync(join(home, '.codex'), { recursive: true })
  mkdirSync(join(home, '.gemini'), { recursive: true })
  const file = join(out, 'programs.json')
  writeFileSync(file, JSON.stringify(list))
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
  for (const { name, ok, code, ms, said: words } of said)
    see(`${ok ? 'yes' : 'NO'} ${name} (${ms} ms${code ? `, ${code}` : ''}): ${words.replace(/\s+/g, ' ').slice(-300)}`)
  const failed = said.filter(({ ok }) => !ok).map(({ name }) => name)
  if (said.length === 0) throw new Error('Nothing was tried')
  if (failed.length > 0) throw new Error(`Not in the guard: ${failed.join(', ')}`)
})

/** What a click on "Sign in" of an agent opens, after how long. */
async function signIn(see, { name }, known) {
  const began = Date.now()
  await view.click({ like: '^(Sign in|Try again|Retry)$', near: name, apart: others(name) })
  see(`Pressed "Sign in" of ${name}`)
  const page = await until(
    `The page of ${name} in the browser`,
    async () => {
      const found = pagesSince(known)[0]
      if (found) return found
      const row = (await setUp()).rows.find((row) => row.name === name)
      if (Date.now() - began > 3_000 && !/Signing in|Waiting|Cancel/i.test(row.says))
        throw new Error(`It stopped before any page: ${row.says}`)
      return null
    },
    90,
  )
  known.add(page.pid)
  see(`${page.name} opened after ${((Date.now() - began) / 1_000).toFixed(1)} s with ${page.url}`)
  return page
}

for (const agent of AGENTS) {
  await step(
    `sign-in-${agent.family}`,
    `The sign-in of ${agent.name}, up to its page in the browser`,
    async ({ see, shot, screen }) => {
      closeBrowsers()
      const page = await signIn(see, agent, new Set(programs().map(({ pid }) => pid)))
      await sleep(4_000)
      screen('browser')
      await shot('waits')
      // The browser comes back and says that the user did not agree, as after "Cancel" on the page.
      const address = new URL(page.url)
      const back = address.searchParams.get('redirect_uri')
      if (back?.startsWith('http://')) {
        const url = new URL(back)
        url.searchParams.set('error', 'access_denied')
        url.searchParams.set('state', address.searchParams.get('state') ?? '')
        await fetch(url).then(
          ({ status }) => see(`The browser came back with a refusal to port ${url.port}: ${status}`),
          (error) => see(`Nothing listened at port ${url.port}: ${error.cause?.code ?? error.message}`),
        )
      } else see(`The page comes back to ${back}`)
      const over = await follow(
        see,
        60,
        ({ rows }) => !/Signing in|Waiting/i.test(rows.find(({ name }) => name === agent.name).says),
      )
      await shot('after-refusal')
      if (!over) throw new Error('60 s after the browser said no, Vecdo still waits for it')
    },
  )
}

await step('sign-in-cancel', 'The browser is closed without a sign-in', async ({ see, shot }) => {
  closeBrowsers()
  const [agent] = AGENTS
  await signIn(see, agent, new Set(programs().map(({ pid }) => pid)))
  await sleep(2_000)
  closeBrowsers()
  see('The user closed the browser')
  await sleep(10_000)
  const { rows, start } = await setUp()
  see(`After 10 s: ${rows[0].says} | Start: ${start}`)
  const buttons = (await view.buttons()).filter(({ disabled }) => !disabled).map(({ text }) => text)
  see(`What can be pressed: ${buttons.join(', ')}`)
  await shot('closed-browser')
  if (start === 'disabled')
    throw new Error('The button that starts Vecdo is dead while the sign-in waits for a browser that is closed')
})

await step('sign-in-all', 'All sign-ins clicked, one right after the other', async ({ see, shot, screen }) => {
  await endAll()
  await open()
  await until('The setup', async () => (await view.text()).includes('Set up Vecdo'), 90, 200)
  await follow(see, 60, ({ rows }) => rows.every(({ says }) => /Sign in/.test(says)))
  const known = new Set(programs().map(({ pid }) => pid))
  for (const { name } of AGENTS)
    await view.click({ like: '^Sign in$', near: name, apart: others(name) }).catch((error) => see(error.message))
  see('Pressed all three')
  await sleep(20_000)
  for (const { name, url } of pagesSince(known)) see(`${name} opened ${url}`)
  await setUp().then(({ rows, start }) => see(`${rows.map(({ says }) => says).join(' | ')} | Start: ${start}`))
  await shot('all')
  screen('all-screen')
  closeBrowsers()
  see('The user closed the browser. Now they wait')
  const over = await follow(see, 7 * 60, ({ rows }) => rows.every(({ says }) => !/Signing in|Waiting/i.test(says)))
  await shot('all-over')
  if (!over) throw new Error('After 7 minutes a sign-in still waits')
})

await step(
  'close-in-the-middle',
  'Vecdo is closed while a sign-in waits',
  async ({ see, shot }) => {
    await view.click({ like: '^(Sign in|Try again|Retry)$', near: 'Claude Code', apart: others('Claude Code') })
    await sleep(6_000)
    const [window] = windows().filter(({ name, title }) => name === 'Vecdo' && title)
    desk('close', String(window.handle))
    await sleep(3_000)
    see(
      `After the X of the window: ${windows().some(({ name }) => name === 'Vecdo') ? 'it still shows' : 'it is hidden'}, and these run: ${named(ours())}`,
    )
    leave()
    end('/IM', 'Vecdo.exe', '/T')
    await sleep(5_000)
    see(`After Vecdo ended, these run: ${named(ours())}`)
    await open()
    await sleep(5_000)
    const { rows, start } = await setUp()
    see(`Opened again: ${rows.map(({ says }) => says).join(' | ')} | Start: ${start}`)
    await shot('opened-again')
    closeBrowsers()
    if (/Signing in/i.test(rows[0].says)) throw new Error('It says "Signing in" after a new start')
  },
  { blocks: false },
)

await step(
  'start-without',
  'Into Vecdo without any sign-in',
  async ({ see, shot }) => {
    await view.click({ like: START }, 60)
    await until('The sidebar', () => view.run(() => document.querySelector('nav[aria-label="Sidebar"]') !== null), 30)
    await sleep(2_000)
    see(`It shows: ${await shown()}`)
    await shot('no-account')
  },
  { blocks: false },
)

await step('fakes', 'The agents of the tests in the place of the real ones, signed in', async ({ see, shot }) => {
  await forget()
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
  await open()
  await until('The setup', async () => (await view.text()).includes('Set up Vecdo'), 90, 200)
  await follow(see, 60, ({ rows }) => /Signed in/.test(rows[0].says) && /Signed in/.test(rows[1].says))
  await shot('signed-in')
  const antigravity = AGENTS[2]
  closeBrowsers()
  const page = await signIn(see, antigravity, new Set(programs().map(({ pid }) => pid)))
  const address = new URL(page.url)
  const back = new URL(address.searchParams.get('redirect_uri') ?? '')
  back.searchParams.set('code', 'fake')
  back.searchParams.set('state', address.searchParams.get('state') ?? '')
  see(`The browser came back signed in: ${(await fetch(back)).status}`)
  closeBrowsers()
  const all = await follow(see, 60, ({ rows }) => rows.every(({ says }) => /Signed in/.test(says)))
  await shot('all-signed-in')
  if (!all) throw new Error('Not all are signed in')
})

await step(
  'projects',
  'Three folders: with Git, without it, and with a space and Burmese letters',
  async ({ see, shot }) => {
    for (const { name, path } of PROJECTS) {
      await view.click({ text: 'Add a folder' })
      await pickFolder(path)
      await until(`${name} in the list`, async () => (await view.text()).includes(name), 20)
      see(`${name} is there`)
    }
    await shot('projects')
    await view.click({ like: START }, 30)
    await until('The sidebar', () => view.run(() => document.querySelector('nav[aria-label="Sidebar"]') !== null), 60)
    await sleep(2_000)
    await shot('first-screen')
    for (const { name, path, git } of await reading((client) => client.request('project.list', {})))
      see(`${name}: ${path}, git: ${git}`)
  },
)

/** "HI" to an agent: until its answer, or what the user is told instead. */
const hi = (agent, project, when, id) =>
  step(`hi-${id}-${agent.family}`, `HI to ${agent.name} in "${project.name}"${when}`, async ({ see, shot }) => {
    const sent = await send('HI', { project: project.name, agent: agent.name })
    see('Sent')
    try {
      const chat = await ending(sent, 120)
      see(
        `${chat.status}: ${chat.lastTurn?.failure ? `${chat.lastTurn.failure.reason}: ${chat.lastTurn.failure.message}` : chat.lastTurn?.result}`,
      )
      await sleep(1_000)
      await shot('answer')
      if (chat.status !== 'finished')
        throw new Error(`The task ${chat.status}: ${chat.lastTurn?.failure?.message ?? ''}`)
    } finally {
      see(`The window says: ${await shown()}`)
    }
  })

await hi(AGENTS[1], PROJECTS[0], ', without Git on the computer', 'no-git')
await hi(AGENTS[1], PROJECTS[1], ', without Git on the computer', 'no-git-folder')
await step('git', 'Git is installed, and Vecdo is opened again', async ({ see }) => {
  await ask('git')
  await endAll()
  await open()
  await until('The sidebar', () => view.run(() => document.querySelector('nav[aria-label="Sidebar"]') !== null), 60)
  see(`Git: ${JSON.stringify(await reading((client) => client.request('git.find', {})))}`)
})
for (const agent of AGENTS) await hi(agent, PROJECTS[0], '', 'git')
await hi(AGENTS[0], PROJECTS[1], '', 'folder')
await hi(AGENTS[1], PROJECTS[2], '', 'burmese')

await step('browser', 'The user has a browser open', async ({ see, screen }) => {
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
  await sleep(15_000)
  screen('browsers')
})
for (const agent of AGENTS) await hi(agent, PROJECTS[0], ' while a browser is open', 'browser')
closeBrowsers()

await step('stop', 'Stop while an agent works, and going on', async ({ see, shot }) => {
  const sent = await send('wait', { project: PROJECTS[0].name, agent: 'Codex' })
  const chat = await ending(sent, 60, ({ status }) => status === 'running')
  await sleep(4_000)
  const began = Date.now()
  await view.click({ text: 'Stop' })
  const stopped = await ending(sent, 30, ({ status }) => status !== 'running')
  see(`${stopped.status} after ${Date.now() - began} ms`)
  await shot('stopped')
  await view.click({ selector: '[data-composer]' })
  await view.type('HI again')
  await view.click({ text: 'Send' })
  const again = await ending(
    sent,
    60,
    ({ status, lastTurn }) => status !== 'running' && lastTurn?.id !== chat.lastTurn?.id,
  )
  see(`${again.status}: ${again.lastTurn?.result}`)
  await shot('went-on')
  if (again.status !== 'finished')
    throw new Error(`It did not go on: ${again.lastTurn?.failure?.message ?? again.status}`)
})

await step('close-while-working', 'Vecdo is closed and opened again while an agent works', async ({ see, shot }) => {
  const sent = await send('wait', { project: PROJECTS[0].name, agent: 'Codex' })
  await ending(sent, 60, ({ status }) => status === 'running')
  leave()
  end('/IM', 'Vecdo.exe', '/T')
  await sleep(3_000)
  see(`After Vecdo ended, these run: ${named(ours())}`)
  const ms = await open()
  await until('The sidebar', () => view.run(() => document.querySelector('nav[aria-label="Sidebar"]') !== null), 60)
  see(`The window was there after ${(ms / 1_000).toFixed(1)} s`)
  const chat = await ending(sent, 30, () => true)
  see(`The task is ${chat.status}`)
  await sleep(2_000)
  await shot('opened-again')
  if (chat.status !== 'running') throw new Error(`The task is ${chat.status}`)
})

await step(
  'session-ends',
  'Windows ends the session while an agent works, and the user comes back',
  async ({ see, shot }) => {
    await endAll()
    await open()
    await until('The sidebar', () => view.run(() => document.querySelector('nav[aria-label="Sidebar"]') !== null), 90)
    await sleep(6_000)
    const chats = await reading((client) => client.request('chat.list', {}))
    see(`The tasks: ${chats.map(({ title, status }) => `${title}: ${status}`).join(', ')}`)
    see(`It shows: ${await shown()}`)
    await shot('after-session')
    const accounts = await reading((client) => client.request('account.list', {}))
    see(
      `The accounts: ${accounts.map(({ label, info }) => `${label}: ${info?.signedIn ? 'signed in' : 'not signed in'}`).join(', ')}`,
    )
    if (accounts.length !== 3) throw new Error('The accounts are gone')
  },
)

await step(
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

keep()
log(`Over: ${steps.filter(({ ok }) => ok).length} of ${steps.length} steps worked`)
process.exit(steps.some(({ ok, blocks }) => blocks && !ok) ? 1 : 0)
