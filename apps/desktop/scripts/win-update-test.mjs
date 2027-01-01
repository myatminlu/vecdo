// Tests an update of Vecdo for Windows from start to end, without GitHub, like update-test.mjs on a Mac. It runs only on
// a runner of GitHub Actions (windows-setup.yml, by hand with `update`), because it installs Vecdo for the user that
// runs it and uses ~\vecdo.
//
// It needs a new version, made like a release with latest.yml, the installer and its blockmap, and the installer of an
// earlier one: a version built here with VECDO_UPDATE_URL, a setting only for this test, so that electron-updater reads
// its versions from a server of this computer, or a real release of Vecdo, in whose app-update.yml this test writes that
// server. The test serves the new release there and installs the earlier one as a user does. That one is quit while it
// is still in its setup, opened again, and the test leaves the setup as somebody does who has no account, so that the
// window shows the sidebar. Then Vecdo has to find the new version and to download it, and the sha512 has to match. The
// card in the sidebar must say that it is ready. Its Restart stops the engine and runs the installer, of which nothing
// may show, and the new version starts by itself, with the data kept and exactly the files of the release in its folder.
//
// The agents are still being installed then: the setup until 0.1.10 begins that by itself, and since then the test
// presses Install for each in Settings › Accounts. Vecdo asks before the restart that stops them. "Not now" has to let
// them go on. After "Restart now" nothing of them may run any more or have held the folder of Vecdo, and in the new
// version Settings › Accounts has to install again what was cut off.
//
// The server gives a cookie with a number with each answer, as GitHub does, and writes down what comes with each request:
// a version that is built here, and the new one, may send nothing by which it would know this installation again. What
// Vecdo asks itself goes to GitHub also in this test, so there the cookies that the app keeps are looked at. What an
// earlier release kept of such numbers is gone in the new version.
//
//   node apps/desktop/scripts/win-update-test.mjs <folder of Vecdo-Setup-<earlier>.exe> <folder of the new release>
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  createReadStream,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { createServer } from 'node:http'
import { homedir, tmpdir } from 'node:os'
import { basename, dirname, join, relative } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { picture, quit, watch, windows } from './win-windows.mjs'

if (process.platform !== 'win32' || !process.env.GITHUB_ACTIONS) {
  throw new Error(
    'This test installs Vecdo for this user and uses ~\\vecdo: it runs only on a runner of GitHub Actions',
  )
}
const [beforeFolder, releaseFolder] = process.argv.slice(2)
if (!beforeFolder || !releaseFolder) {
  throw new Error('usage: node win-update-test.mjs <folder of the earlier installer> <folder of the new release>')
}
const latest = readFileSync(join(releaseFolder, 'latest.yml'), 'utf8')
const AFTER = /^version: (\S+)$/m.exec(latest)?.[1]
const BEFORE = readdirSync(beforeFolder)
  .map((name) => /^Vecdo-Setup-(.+)\.exe$/.exec(name)?.[1])
  .find((version) => version && version !== AFTER)
if (!BEFORE || !AFTER) throw new Error(`No two versions in ${beforeFolder} and ${releaseFolder}`)
/** The server of this computer that electron-updater reads instead of GitHub. */
const FEED = 'http://127.0.0.1:45873/'
/** Where the window answers. Each start has a port of its own: see whoListens. */
let debugPort = 9333
const installed = join(process.env.LOCALAPPDATA, 'Programs', 'vecdo')
const pendingFolder = join(process.env.LOCALAPPDATA, 'vecdo-updater', 'pending')
const userData = join(process.env.APPDATA, 'Vecdo')
const data = join(homedir(), 'vecdo')
const marker = join(data, 'update-test-marker.txt')
const dist = join(dirname(fileURLToPath(import.meta.url)), '..', 'dist')
/** Where the installers of the agents put their programs. The test takes them away, so that Vecdo installs them anew. */
const agentPrograms = [
  join(homedir(), '.local', 'bin', 'claude.exe'),
  join(homedir(), '.local', 'share', 'claude'),
  join(homedir(), '.codex', 'packages'),
  join(process.env.LOCALAPPDATA, 'Programs', 'OpenAI', 'Codex'),
  join(process.env.LOCALAPPDATA, 'agy', 'bin'),
]
const step = (text) => console.log(`\n▸ ${text}`)
const at = () => new Date().toISOString().slice(11, 23)

const versionOf = () => {
  try {
    return JSON.parse(readFileSync(join(installed, 'resources', 'app', 'package.json'), 'utf8')).version
  } catch {
    return null
  }
}
const lastVersion = () => {
  try {
    return JSON.parse(readFileSync(join(userData, 'updates.json'), 'utf8')).lastVersion
  } catch {
    return null
  }
}
const vecdos = () =>
  execFileSync('tasklist.exe', ['/FI', 'IMAGENAME eq Vecdo.exe', '/FO', 'CSV', '/NH'], { encoding: 'utf8' })
    .split(/\r?\n/)
    .filter((line) => line.startsWith('"Vecdo.exe"')).length

/** Waits until `check` gives something, or says what it waited for. */
async function until(what, check, seconds) {
  for (const end = Date.now() + seconds * 1000; Date.now() < end; await sleep(500)) {
    const found = await check()
    if (found) return found
  }
  throw new Error(`Waited ${seconds} s for ${what}`)
}

const start = () => spawn(join(installed, 'Vecdo.exe'), [`--remote-debugging-port=${++debugPort}`], { stdio: 'ignore' })

const engineNumber = () => JSON.parse(readFileSync(join(data, 'engine.json'), 'utf8')).pid

/** Who still has the port of the window after Vecdo was closed: its engine goes on, and may have got it from the app. */
function whoListens(closed) {
  const said = execFileSync('netstat.exe', ['-ano', '-p', 'TCP'], { encoding: 'utf8' })
  const line = said.split(/\r?\n/).find((one) => one.includes(`:${debugPort} `) && one.includes('LISTENING'))
  const engine = engineNumber()
  console.log(`  Port ${debugPort}: ${line?.trim() ?? 'nobody listens'}`)
  console.log(`  Vecdo was process ${closed}, and its engine, which goes on, is process ${engine}`)
}

/** The window of the app that `start` started: a function of this file runs in it. */
async function windowOf() {
  const target = await until(
    'the window of Vecdo',
    async () => {
      const targets = await fetch(`http://127.0.0.1:${debugPort}/json/list`, { signal: AbortSignal.timeout(5000) })
        .then((response) => response.json())
        .catch(() => [])
      return targets.find((target) => target.type === 'page' && target.url.includes('index.html'))
    },
    90,
  )
  const socket = new WebSocket(target.webSocketDebuggerUrl)
  await new Promise((resolve, reject) => {
    socket.onopen = resolve
    socket.onerror = reject
    setTimeout(() => reject(new Error('The window does not answer')), 30_000).unref()
  })
  const answers = new Map()
  socket.onmessage = ({ data }) => {
    const message = JSON.parse(data)
    answers.get(message.id)?.(message)
  }
  let last = 0
  /** The answer of the window, or undefined when it does not answer in time, like while it loads. */
  const send = (method, params) => {
    const id = ++last
    const answer = new Promise((resolve) => answers.set(id, resolve))
    socket.send(JSON.stringify({ id, method, params }))
    return Promise.race([answer.then((message) => message.result), sleep(10_000)])
  }
  return {
    /** What `fn` gives in the window. */
    async run(fn, ...args) {
      const expression = `(${fn})(...${JSON.stringify(args)})`
      return (await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }))?.result?.value
    },
    /** A picture of the window in `file`. */
    async shot(file) {
      const picture = await send('Page.captureScreenshot', { format: 'png' })
      if (picture?.data) writeFileSync(file, Buffer.from(picture.data, 'base64'))
    },
    /** The names of the cookies of GitHub that the app keeps, and would send with what it asks there next. */
    async cookies() {
      const kept = (await send('Network.getCookies', { urls: ['https://github.com/'] }))?.cookies
      if (!kept) throw new Error('The window does not say which cookies the app keeps')
      return kept.map(({ name }) => `the cookie ${name} of GitHub`)
    },
    close: () => socket.close(),
  }
}

/**
 * Every program that starts and ends from now on, with its folder, which Windows tells only in the memory of the program
 * (the PEB, as it is in 64 bits). C# 5, which is what the compiler of Windows knows.
 */
const PROGRAMS = `
using System;
using System.Collections.Generic;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;

static class Programs {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] struct Entry {
    public uint Size, Usage, Id; public IntPtr Heap; public uint Module, Threads, Parent; public int Priority; public uint Flags;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 260)] public string Name;
  }
  [DllImport("kernel32.dll")] static extern IntPtr CreateToolhelp32Snapshot(uint what, uint process);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode, EntryPoint = "Process32FirstW")] static extern bool First(IntPtr all, ref Entry entry);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode, EntryPoint = "Process32NextW")] static extern bool Next(IntPtr all, ref Entry entry);
  [DllImport("kernel32.dll")] static extern IntPtr OpenProcess(uint rights, bool inherit, uint process);
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr handle);
  [DllImport("kernel32.dll")] static extern bool GetExitCodeProcess(IntPtr process, out uint code);
  [DllImport("kernel32.dll")] static extern bool GetProcessTimes(IntPtr process, out long started, out long ended, out long kernel, out long user);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern bool QueryFullProcessImageName(IntPtr process, uint flags, StringBuilder name, ref int size);
  [DllImport("kernel32.dll")] static extern bool ReadProcessMemory(IntPtr process, IntPtr at, byte[] into, IntPtr size, out IntPtr read);
  [DllImport("ntdll.dll")] static extern int NtQueryInformationProcess(IntPtr process, int what, byte[] into, int size, out int got);

  static byte[] Read(IntPtr process, long at, int size) {
    var bytes = new byte[size];
    IntPtr read;
    return at != 0 && ReadProcessMemory(process, new IntPtr(at), bytes, new IntPtr(size), out read) ? bytes : null;
  }
  /** A UNICODE_STRING of another program. */
  static string Words(IntPtr process, long at) {
    var head = Read(process, at, 16);
    if (head == null) return null;
    var words = Read(process, BitConverter.ToInt64(head, 8), BitConverter.ToUInt16(head, 0));
    return words == null ? null : Encoding.Unicode.GetString(words);
  }
  static long Now() { return (DateTime.UtcNow.ToFileTimeUtc() / 10000) - 11644473600000L; }

  static void Main(string[] args) {
    var json = new JavaScriptSerializer();
    var known = new Dictionary<string, string>();
    using (var log = new StreamWriter(new FileStream(args[0], FileMode.Create, FileAccess.Write, FileShare.ReadWrite))) {
      log.AutoFlush = true;
      for (var stop = false; !stop; Thread.Sleep(100)) {
        stop = File.Exists(args[0] + ".stop");
        var there = new Dictionary<string, bool>();
        var all = CreateToolhelp32Snapshot(2, 0);
        var entry = new Entry();
        entry.Size = (uint)Marshal.SizeOf(typeof(Entry));
        for (var more = First(all, ref entry); more; more = Next(all, ref entry)) {
          // Its memory too, where Windows lets this user.
          var process = OpenProcess(0x0410, false, entry.Id);
          var readable = process != IntPtr.Zero;
          if (!readable) process = OpenProcess(0x1000, false, entry.Id);
          uint code = 259;
          long started = 0, ended, kernel, user;
          if (process != IntPtr.Zero) {
            GetExitCodeProcess(process, out code);
            GetProcessTimes(process, out started, out ended, out kernel, out user);
          }
          if (code == 259) {
            long parameters = 0;
            var basic = new byte[48];
            int got;
            if (readable && NtQueryInformationProcess(process, 0, basic, basic.Length, out got) == 0) {
              var pointer = Read(process, BitConverter.ToInt64(basic, 8) + 0x20, 8);
              if (pointer != null) parameters = BitConverter.ToInt64(pointer, 0);
            }
            var folder = parameters == 0 ? null : Words(process, parameters + 0x38);
            var line = parameters == 0 ? null : Words(process, parameters + 0x70);
            var key = entry.Id + "-" + started;
            there[key] = true;
            string before;
            var isNew = !known.TryGetValue(key, out before);
            if (isNew || (folder != null && line != null && folder + line != before)) {
              known[key] = folder + line;
              var one = new Dictionary<string, object> { { "key", key }, { "folder", folder }, { "line", line } };
              if (isNew) {
                var path = new StringBuilder(1024);
                var size = path.Capacity;
                if (process == IntPtr.Zero || !QueryFullProcessImageName(process, 0, path, ref size)) path.Clear();
                one["from"] = Now();
                one["id"] = entry.Id;
                one["parent"] = entry.Parent;
                one["name"] = entry.Name;
                one["path"] = path.ToString();
              }
              log.WriteLine(json.Serialize(one));
            }
          }
          if (process != IntPtr.Zero) CloseHandle(process);
        }
        CloseHandle(all);
        foreach (var key in new List<string>(known.Keys)) {
          if (there.ContainsKey(key)) continue;
          known.Remove(key);
          log.WriteLine(json.Serialize(new Dictionary<string, object> { { "key", key }, { "to", Now() } }));
        }
      }
    }
  }
}`

/** Notes the programs of this computer until `stop`. `of` gives those that a program started, and what these started. */
async function watchPrograms() {
  const folder = mkdtempSync(join(tmpdir(), 'vecdo-programs-'))
  const [program, source, log] = ['programs.exe', 'programs.cs', 'programs.txt'].map((name) => join(folder, name))
  writeFileSync(source, PROGRAMS)
  execFileSync(
    join(process.env.SystemRoot ?? 'C:\\Windows', 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe'),
    ['/nologo', '/target:exe', '/platform:x64', `/out:${program}`, '/r:System.Web.Extensions.dll', source],
    { stdio: 'inherit' },
  )
  spawn(program, [log], { stdio: 'inherit', windowsHide: true })
  const all = () => {
    const found = new Map()
    const text = existsSync(log) ? readFileSync(log, 'utf8') : ''
    for (const line of text.slice(0, text.lastIndexOf('\n') + 1).split(/\r?\n/)) {
      if (!line) continue
      const { folder, ...one } = JSON.parse(line)
      if (one.line === null) delete one.line
      const before = found.get(one.key) ?? { folders: [] }
      found.set(one.key, { ...before, ...one, folders: folder ? [...before.folders, folder] : before.folders })
    }
    return [...found.values()]
  }
  await until('the first look at the programs', () => all().length > 0, 30)
  return {
    all,
    /** The program with this number that runs now. A number can be used again later. */
    now: (id) => all().findLast((one) => one.id === id && !one.to),
    /** That program, also when it has ended, and all that came from it. */
    of({ key }) {
      const every = all()
      const family = new Set(every.filter((one) => one.key === key))
      for (let size = -1; size !== family.size; ) {
        size = family.size
        for (const one of every) {
          const parents = [...family].filter((parent) => parent.id === one.parent && parent !== one)
          // Two that one look found are in no order.
          if (parents.some((parent) => parent.from <= one.from + 200 && one.from <= (parent.to ?? Infinity) + 1000))
            family.add(one)
        }
      }
      return [...family]
    },
    stop() {
      writeFileSync(`${log}.stop`, '')
    },
  }
}

const AGENTS = { claude: 'Claude Code', codex: 'Codex', antigravity: 'Antigravity' }
/** The installers of agents that run now, of those that the engine started: the name of the agent, and its program. */
const installersOf = (family) =>
  new Map(
    family.flatMap((one) => {
      const agent = /\\installers\\(claude|codex|antigravity)-[^\\]*\.ps1/i.exec(one.line ?? '')?.[1]
      return agent && !one.to ? [[AGENTS[agent.toLowerCase()], one]] : []
    }),
  )
const inVecdo = (path) => `${path ?? ''}\\`.toLowerCase().includes(`${installed}\\`.toLowerCase())
/** Whether a program holds the folder of Vecdo: with itself, with where it works, or with what it was started with. */
const holdsVecdo = (one) =>
  [one.path, ...one.folders].some(inVecdo) || (one.line ?? '').toLowerCase().includes(installed.toLowerCase())

/** The files of a folder, each with its sha256. */
const filesOf = (folder) =>
  new Map(
    readdirSync(folder, { recursive: true, withFileTypes: true })
      .filter((one) => one.isFile())
      .map((one) => join(one.parentPath, one.name))
      .map((file) => [relative(folder, file), createHash('sha256').update(readFileSync(file)).digest('hex')]),
  )
/** What is in the installer of the new version, as 7-Zip of the runner unpacks it. */
function filesOfRelease() {
  const folder = mkdtempSync(join(tmpdir(), 'vecdo-release-'))
  const unpack = (...args) =>
    execFileSync(join(process.env.ProgramFiles, '7-Zip', '7z.exe'), args, { stdio: ['ignore', 'ignore', 'inherit'] })
  unpack('e', '-y', `-o${folder}`, join(releaseFolder, `Vecdo-Setup-${AFTER}.exe`), '-r', 'app-64.7z')
  unpack('x', '-y', `-o${join(folder, 'files')}`, join(folder, 'app-64.7z'))
  const files = filesOf(join(folder, 'files'))
  rmSync(folder, { recursive: true, force: true, maxRetries: 5 })
  return files
}

// What runs in the window.
const updateStatus = () => window.vecdo.updates.status()
const lookNow = () => window.vecdo.updates.check()
const sidebarShown = () => document.querySelector('nav[aria-label="Sidebar"]') !== null
/** The one of these buttons that is there, or null. */
const buttonShown = (words) =>
  [...document.querySelectorAll('button')].map((one) => one.textContent.trim()).find((one) => words.includes(one)) ??
  null
const shown = () => `${location.href}\n${document.body.textContent.slice(0, 1500)}`
function readyCard() {
  const card = [...document.querySelectorAll('[role=status]')].find((card) => card.textContent.includes('is ready'))
  if (!card) return null
  // Its title, its link and its button.
  const parts = [...card.querySelectorAll('span, button, a')].filter((part) => part.children.length === 0)
  return parts
    .map((part) => part.textContent.trim())
    .filter(Boolean)
    .join(' | ')
}
function clickRestart() {
  const card = [...document.querySelectorAll('[role=status]')].find((card) => card.textContent.includes('is ready'))
  const button = [...(card?.querySelectorAll('button') ?? [])].find((button) => button.textContent.trim() === 'Restart')
  button?.click()
  return Boolean(button)
}
/** What Vecdo asks before the restart, or null. `answer`: the button that is pressed then. */
function beforeRestart(answer) {
  const buttons = [...document.querySelectorAll('[role=alertdialog] button')]
  if (!buttons.some((one) => one.textContent.trim() === 'Restart now')) return null
  buttons.find((one) => one.textContent.trim() === answer)?.click()
  return buttons[0].closest('[role=alertdialog]').textContent
}
/**
 * Presses the button with exactly these words, in the part of the window that `where` names, once it has stood there for
 * a moment: Vecdo hears no press that came so soon that it was meant for what had stood there before.
 */
async function pressWords(where, words) {
  const find = () =>
    [...document.querySelectorAll(`${where} button`)].find((one) => one.textContent.trim() === words && !one.disabled)
  const button = find()
  if (!button) return false
  await new Promise((resolve) => setTimeout(resolve, 700))
  if (find() !== button) return false
  button.click()
  return true
}
/** The row of Settings › Accounts that says where the program of an agent is, with its buttons. */
function programRow(agent) {
  const name = [...document.querySelectorAll('span')].find(
    (one) => one.children.length === 0 && one.textContent.endsWith(' on this computer'),
  )
  if (!name?.textContent.startsWith(agent.split(' ')[0])) return null
  const row = name.parentElement.parentElement
  return {
    words: name.parentElement.textContent.slice(name.textContent.length),
    buttons: [...row.querySelectorAll('button')].map((one) => one.textContent.trim()),
  }
}

const wanted = /^sha512: (\S+)$/m.exec(latest)?.[1]
console.log(`The release of ${AFTER}: ${readdirSync(releaseFolder).join(', ')}`)
console.log(latest.trim().replace(/^/gm, '  latest.yml: '))
const served = []
/** The headers of each of these requests. */
const heard = []
/** What says the same for everybody with this version of Vecdo, this system and this language. */
const OF_ANYBODY = [
  ...['accept', 'accept-encoding', 'accept-language', 'cache-control', 'connection', 'host', 'range', 'user-agent'],
  ...['sec-fetch-dest', 'sec-fetch-mode', 'sec-fetch-site'],
]
/** Where electron-updater keeps the random number that it sends, unless patches/ takes that out. */
const numberFile = join(userData, '.updaterId')
/** By what GitHub could know this installation again: in the requests from this one on, and in what the app keeps. */
async function knownBy(from) {
  const names = new Set(heard.slice(from).flatMap((headers) => Object.keys(headers)))
  const sent = [...names].filter((name) => !OF_ANYBODY.includes(name))
  return [...sent, ...(existsSync(numberFile) ? [numberFile] : []), ...(await window.cookies())]
}
const server = createServer((request, response) => {
  const name = basename(decodeURIComponent(new URL(request.url ?? '/', 'http://localhost').pathname))
  const file = join(releaseFolder, name)
  const found = existsSync(file)
  const range = request.headers.range ? ` (${request.headers.range})` : ''
  served.push(`${request.method} ${name} ${found ? 200 : 404}${range}`)
  heard.push(request.headers)
  response.setHeader('set-cookie', `_octo=GH1.1.${heard.length}; Max-Age=31536000; path=/; SameSite=Lax`)
  if (!found) return response.writeHead(404).end()
  response.writeHead(200, { 'content-length': statSync(file).size })
  if (request.method === 'HEAD') return response.end()
  createReadStream(file).pipe(response)
})

let app = null
let window = null
let programs = null

const ended = () => app.exitCode !== null || app.signalCode !== null

/** The button that ends the setup until 0.1.10, and those that lead out of it since then for who has no account. */
const START = 'Start using Vecdo'
const WITHOUT = ['I have none of these', 'Look around without one']
const inSetup = () => window.run(buttonShown, [START, ...WITHOUT])
/** Leaves the setup as somebody does who has no account, until the window shows the sidebar. */
const leaveSetup = () =>
  until(
    'the sidebar after the setup',
    async () => {
      if (await window.run(sidebarShown)) return true
      const words = await inSetup()
      if (words) await window.run(pressWords, 'body', words)
      return false
    },
    180,
  )

/** Opens Settings › Accounts from the tasks. */
async function openAccounts() {
  await until('Settings', () => window.run(pressWords, 'nav[aria-label="Sidebar"]', 'Settings'), 30)
  await until('Accounts in Settings', () => window.run(pressWords, 'nav[aria-label="Settings"]', 'Accounts'), 30)
}
/** The row of an agent there once `check` holds, which is looked for in its tab. */
async function rowOnce(agent, what, check, seconds) {
  let said = 'nothing'
  const look = async () => {
    const row = await window.run(programRow, agent)
    if (!row) await window.run(pressWords, '[role=tablist]', agent)
    if (row) said = `"${row.words}" [${row.buttons.join('] [')}]`
    if (row?.words.startsWith('Install failed')) throw new Error(`${agent} was not installed`)
    return row && check(row) ? said : null
  }
  return until(`${agent} ${what}`, look, seconds).catch((error) => {
    throw new Error(`${error.message}. Settings say of ${agent}: ${said}`)
  })
}
// Only a program that runs says its version, behind its path or, while Vecdo updates it by itself and for ten minutes
// after that, in front of what became of the update. One that an installer left broken has a path, and no Install.
const runs = (row) => /\bversion \d/i.test(row.words)
const canInstall = (row) => row.buttons.includes('Install')
/** Presses Install of an agent there, which has to begin. `false`: there is no Install. */
async function install(agent) {
  if (!(await window.run(pressWords, 'body', 'Install'))) return false
  console.log(`  ${at()} Install: ${await rowOnce(agent, 'to begin', (row) => !canInstall(row), 30)}`)
  return true
}

/** What Vecdo asks before the restart, or null when it quits without a question. */
async function question() {
  const said = await until(
    'Vecdo to ask, or to quit',
    async () => {
      if (ended()) return { asked: null }
      const asked = await Promise.race([window.run(beforeRestart, null), sleep(1000)])
      return asked && { asked }
    },
    90,
  )
  return said.asked
}

let ok = false
try {
  step(`Vecdo ${BEFORE}, installed as a user does`)
  const earlier = join(installed, 'Uninstall Vecdo.exe')
  if (existsSync(earlier)) execFileSync(earlier, ['/S'])
  await until('an earlier Vecdo of a test to go', () => !existsSync(installed), 120)
  for (const path of [data, userData, pendingFolder, ...agentPrograms])
    rmSync(path, { recursive: true, force: true, maxRetries: 5 })
  execFileSync(join(beforeFolder, `Vecdo-Setup-${BEFORE}.exe`), ['/S'], { stdio: 'inherit' })
  await until('the install', () => versionOf() === BEFORE, 120)
  console.log(`  installed: ${versionOf()} in ${installed}`)
  const updateConfig = join(installed, 'resources', 'app-update.yml')
  const isRelease = /^provider: github$/m.test(readFileSync(updateConfig, 'utf8'))
  if (isRelease) {
    console.log(`  ${BEFORE} is a real release: only where it looks for updates is changed`)
    writeFileSync(updateConfig, `provider: generic\nurl: ${FEED}\nupdaterCacheDirName: vecdo-updater\n`)
  }
  const where = readFileSync(updateConfig, 'utf8')
  console.log(where.trim().replace(/^/gm, '  app-update.yml: '))
  const url = /^url: (http:\/\/127\.0\.0\.1:(\d+)\/)$/m.exec(where)
  if (!/^provider: generic$/m.test(where) || !url) throw new Error('The app does not read a server of this computer')
  mkdirSync(data, { recursive: true })
  writeFileSync(marker, 'kept')

  // What a user is told who is stuck in the setup of an old version: quit Vecdo, open it again, leave the setup, and
  // then Restart in the card. The server is not there yet, so this start finds nothing to download.
  step('The first start: Ctrl+Q while the setup is still there')
  programs = await watchPrograms()
  app = start()
  window = await windowOf()
  /** Until 0.1.10 the setup installs the agents by itself, and who left it does not see it again. */
  const isOldSetup = (await until('the setup', inSetup, 180)) === START
  console.log(`  The setup ${isOldSetup ? 'installs the agents by itself' : 'asks for an account first'}.`)
  await until('the engine', () => existsSync(join(data, 'engine.json')), 60)
  window.close()
  window = null
  const isWindow = (one) => one.kind === 'Chrome_WidgetWin_1' && one.title === 'Vecdo'
  quit(await until('the window of Vecdo on the screen', () => windows().find(isWindow), 60))
  await until('Vecdo to end by itself', () => app.exitCode !== null && vecdos() === 0, 60)
  console.log(`  Vecdo ended by itself with ${app.exitCode}`)
  whoListens(app.pid)

  step(`The release of ${AFTER} on the server, and Vecdo opened again, out of its setup without an account`)
  await new Promise((resolve) => server.listen(Number(url[2]), '127.0.0.1', resolve))
  console.log(`  served at ${url[1]}`)
  app = start()
  window = await windowOf()
  // Only the app itself may do this: the engine takes it from nobody who has just the key in engine.json.
  await leaveSetup()
  console.log('  The window shows the sidebar.')

  step(`It finds ${AFTER}, downloads it and checks its sha512`)
  let seen = ''
  const status = await until(
    `Vecdo ${AFTER} to be ready`,
    async () => {
      const status = await window.run(updateStatus)
      const state = status?.state
      if (state?.kind && state.kind !== seen) {
        seen = state.kind
        console.log(`  ${at()} ${state.kind}${state.message ? `: ${state.message}` : ''}`)
      }
      if (state?.kind === 'failed') throw new Error(`The update failed: ${state.message}`)
      return state?.kind === 'ready' ? status : null
    },
    300,
  )
  console.log(`  The app is ${status.version}, and ${status.state.version} is ready.`)
  console.log(served.map((line) => `  served: ${line}`).join('\n'))
  if (status.version !== BEFORE || status.state.version !== AFTER) throw new Error('Not the versions of the test')
  if (!served.includes(`GET Vecdo-Setup-${AFTER}.exe 200`)) throw new Error('It did not download the installer')
  const pending = readdirSync(pendingFolder)
  console.log(`  ${pendingFolder}: ${pending.join(', ')}`)
  const downloaded = pending.find((name) => name.endsWith('.exe'))
  const digest = createHash('sha512')
    .update(readFileSync(join(pendingFolder, downloaded)))
    .digest('base64')
  console.log(`  ${downloaded}: sha512 ${digest === wanted ? 'equals' : 'DIFFERS FROM'} that of latest.yml`)
  if (digest !== wanted) throw new Error('The download is not the installer of the release')

  step(`What ${BEFORE} says of this installation when it asks`)
  // While a version is ready, Vecdo looks at the feed of GitHub itself, whose answer brings a cookie with a number.
  const { checkedAt } = await window.run(updateStatus)
  await window.run(lookNow)
  await until(
    'Vecdo to look at the feed itself',
    async () => (await window.run(updateStatus))?.checkedAt > checkedAt,
    60,
  )
  for (const name of ['user-agent', 'accept-language'])
    console.log(`  ${name}: ${[...new Set(heard.map((headers) => headers[name]))].join(' | ')}`)
  const told = await knownBy(0)
  console.log(`  After ${heard.length} requests, what is only of this installation: ${told.join(', ') || 'nothing'}`)
  // Releases until 0.1.11 do that.
  if (told.length > 0 && !isRelease) throw new Error(`GitHub could know this installation by ${told.join(', ')}`)

  step('The card in the sidebar says so')
  const card = await until('the card of the update in the sidebar', () => window.run(readyCard), 30)
  console.log(`  The card: "${card}"`)
  if (!card.includes(`Vecdo ${AFTER} is ready`) || !card.includes('Restart'))
    throw new Error('Not the card of the update')

  if (!isOldSetup) {
    step('Install in Settings › Accounts, so that the restart finds the agents being installed')
    await openAccounts()
    for (const agent of Object.values(AGENTS)) {
      await rowOnce(agent, 'to have Install', canInstall, 60)
      if (!(await install(agent))) throw new Error(`${agent} has no Install any more`)
    }
    await until('the tasks', () => window.run(pressWords, 'nav[aria-label="Settings"]', 'Back to tasks'), 30)
    await until('the card of the update, still in the sidebar', () => window.run(readyCard), 30)
  }

  step('Restart in the card: the engine stops, the installer runs, and Vecdo starts again')
  const watching = await watch()
  const engine = programs.now(engineNumber())
  const vecdo = programs.now(app.pid)
  if (!engine || !vecdo) throw new Error('The engine and the app are not among the programs')
  // The programs themselves tell what a restart cuts off: 0.1.7 stops them without a question.
  let running = installersOf(programs.of(engine))
  if (!(await window.run(clickRestart))) throw new Error('The card has no Restart')
  let asked = await question()
  if (!asked && running.size > 0) {
    const stopped = `Vecdo ${BEFORE} asks nothing before it stops the installers of ${[...running.keys()].join(', ')}`
    if (!isRelease) throw new Error(stopped)
    console.log(`  ${at()} ${stopped}`)
  }
  if (asked) {
    console.log(`  ${at()} it asks first: "${asked}"`)
    await window.shot(join(dist, 'update-test-asks.png'))
    const before = installersOf(programs.of(engine))
    console.log(`  Installers that run: ${[...before.keys()].join(', ') || 'none yet'}`)
    await window.run(beforeRestart, 'Not now')
    await until('the question to go', async () => (await window.run(beforeRestart, null)) === null, 10)
    await sleep(1500)
    if (ended() || !programs.now(vecdo.id) || programs.now(engineNumber())?.key !== engine.key)
      throw new Error('"Not now" stopped Vecdo')
    // One may have finished by itself meanwhile, but not all at once.
    running = installersOf(programs.of(engine))
    const goOn = [...before].filter(([agent, one]) => running.get(agent)?.key === one.key).map(([agent]) => agent)
    if (!(await window.run(clickRestart))) throw new Error('After "Not now" the card has no Restart')
    asked = await question()
    console.log(`  ${at()} "Not now": Vecdo goes on, and so do the installers of ${goOn.join(', ') || 'no agent'}`)
    if (asked && before.size > 0 && goOn.length === 0) throw new Error('"Not now" stopped the installers')
    if (asked) console.log(`  It asks again: "${asked}"`)
  }
  // Vecdo also names one whose installer is still being fetched, and has no program yet.
  const cut = Object.values(AGENTS).filter((agent) => running.has(agent) || asked?.includes(agent))
  console.log(`  ${at()} Restart. Installers that ran just before: ${[...running.keys()].join(', ') || 'none'}`)
  await until(
    'the app to quit',
    async () => {
      if (!ended()) await Promise.race([window.run(beforeRestart, 'Restart now'), sleep(1000)])
      return ended()
    },
    90,
  )
  console.log(`  ${at()} the app quit (${app.exitCode ?? app.signalCode})`)
  const sinceQuit = heard.length
  await until(`${AFTER} to be installed`, () => versionOf() === AFTER, 300)
  console.log(`  ${at()} installed: ${versionOf()}`)
  await until(`${AFTER} to start by itself`, () => lastVersion() === AFTER, 120)
  console.log(`  ${at()} ${AFTER} started: updates.json says lastVersion ${lastVersion()}`)
  console.log(`  Vecdo.exe processes: ${vecdos()}`)
  await sleep(5000)
  const looks = await watching.stop()
  const there = new Set(looks[0].windows.map((one) => one.handle))
  const isVecdo = (one) => one.program.toLowerCase() === join(installed, 'Vecdo.exe').toLowerCase()
  const others = looks
    .flatMap(({ windows }) => windows)
    .filter((one) => !there.has(one.handle) && !isVecdo(one))
    .map((one) => `${one.program} "${one.title}"`)
  if (others.length > 0) throw new Error(`The update showed windows: ${[...new Set(others)].join('; ')}`)
  if (!looks.at(-1).windows.some(isVecdo)) throw new Error('The new version shows no window')
  console.log(`  In ${looks.length} looks no window but Vecdo's own, which is there again`)
  console.log(`  The data in ~\\vecdo kept: ${existsSync(marker)}`)
  if (!existsSync(marker)) throw new Error('The data in ~\\vecdo is gone')

  step('What the engine of before had started, like the installers of agents')
  const family = programs.of(engine)
  const quitAt = programs.of(vecdo).find((one) => one.key === vecdo.key).to
  for (const one of family) {
    // Of the many short ones only those that lived until the restart, or held the folder of Vecdo.
    if (one.to && one.to < quitAt - 15_000 && !holdsVecdo(one)) continue
    const end = one.to ? `ended ${((one.to - quitAt) / 1000).toFixed(1)} s from when the app quit` : 'STILL RUNS'
    const where = one.folders.join(' and ') || 'a folder that nobody told'
    console.log(`  ${one.name} ${one.id}, ${end}: ${one.path}, in ${where}`)
  }
  console.log(`  It had started ${family.length - 1} programs`)
  // Also what lost the one that started it before the watch saw that one.
  const newEngine = await until(
    'the engine of the new version',
    () => existsSync(join(data, 'engine.json')) && programs.now(engineNumber()),
    60,
  )
  const anew = new Set(programs.of(newEngine).map((one) => one.key))
  const ofAgents = (one) => /claude|codex|antigravity|\\installers\\/i.test(`${one.path} ${one.line}`)
  const left = [...family, ...programs.all().filter((one) => ofAgents(one) && !anew.has(one.key))].filter(
    (one) => !one.to,
  )
  if (left.length > 0) throw new Error(`Still runs: ${left.map((one) => `${one.name} (${one.line})`).join('; ')}`)
  // Vecdo ends before its installer replaces anything. Half a second is for the look that saw it.
  const held = family.filter((one) => holdsVecdo(one) && one.to > quitAt + 500)
  if (held.length > 0)
    throw new Error(`Held the folder of Vecdo: ${held.map((one) => one.line ?? one.name).join('; ')}`)
  console.log('  None of them runs any more, and none held the folder of Vecdo after Vecdo had quit.')

  step(`The files in ${installed} are those of ${AFTER}`)
  const [release, here] = [filesOfRelease(), filesOf(installed)]
  const missing = [...release.keys()].filter((file) => !here.has(file))
  const different = [...release]
    .filter(([file, hash]) => here.has(file) && here.get(file) !== hash)
    .map(([file]) => file)
  const more = [...here.keys()].filter((file) => !release.has(file))
  console.log(
    `  ${release.size} files in the installer, ${here.size} in the folder, more there: ${more.join(', ') || 'none'}`,
  )
  if (
    missing.length + different.length > 0 ||
    more.some((file) => !['Uninstall Vecdo.exe', 'uninstallerIcon.ico'].includes(file))
  ) {
    const said = [`missing ${missing}`, `different ${different}`, `more ${more}`]
    throw new Error(`Not the files of the release: ${said.join('; ').slice(0, 2000)}`)
  }

  step(`${AFTER} closed and opened again: its window, and Settings › Accounts`)
  window.close()
  window = null
  quit(await until('the window of the new version', () => windows().find(isWindow), 60))
  await until('the new version to end by itself', () => vecdos() === 0, 60)
  app = start()
  window = await windowOf()
  // Who was through the setup before the update never sees the new one. Who only looked around without an account does.
  if (isOldSetup) await until('the sidebar of the new version, without the setup', () => window.run(sidebarShown), 90)
  else {
    await until('the setup, which comes again for who has no account', inSetup, 90)
    await leaveSetup()
  }
  const opened = (await window.run(updateStatus))?.version
  console.log(`  ${at()} the window of ${opened} shows the sidebar, ${isOldSetup ? 'without' : 'after'} the setup`)
  if (opened !== AFTER) throw new Error(`The window is of ${opened}`)
  // It looked for a newer version at both starts.
  await until('the new version to look at the feed', () => heard.length >= sinceQuit + 2, 60)
  const still = await knownBy(sinceQuit)
  console.log(
    `  After its ${heard.length - sinceQuit} requests, what is only of this installation: ${still.join(', ') || 'nothing'}`,
  )
  if (still.length > 0) throw new Error(`GitHub could know ${AFTER} by ${still.join(', ')}`)
  await openAccounts()
  const again = []
  for (const agent of cut) {
    const here = await rowOnce(
      agent,
      'to say its version, or to have Install',
      (row) => runs(row) || canInstall(row),
      60,
    )
    console.log(`  ${agent}: ${here}`)
    if (await install(agent)) again.push(agent)
    else console.log(`  ${agent} runs: its installer had done all before the restart stopped it.`)
  }
  await window.shot(join(dist, 'update-test-again.png'))
  for (const agent of again) {
    const here = await rowOnce(agent, 'to be installed again', runs, 600)
    console.log(`  ${at()} ${agent} is installed again: ${here}`)
  }
  await window.shot(join(dist, 'update-test-installed.png'))
  if (again.length === 0) {
    const nothing = 'No agent was cut off by the restart, so this run proves nothing about installing one again'
    // A release may be faster with its agents. What is built here has to prove it.
    if (!isRelease) throw new Error(nothing)
    console.log(`  ${nothing}.`)
  }
  ok = true
  console.log(`\n✓ Vecdo ${BEFORE} updated itself to ${AFTER} from latest.yml, checked its sha512, and started again.`)
} catch (error) {
  // What the screen and the window showed, in the log and as pictures of the job.
  try {
    picture(join(dist, 'update-test-screen.png'))
  } catch {}
  if (window && app?.exitCode === null) {
    console.log(`\nThe window showed: ${await window.run(shown)}`)
    await window.shot(join(dist, 'update-test.png'))
  }
  throw error
} finally {
  programs?.stop()
  app?.kill()
  spawnSync('taskkill.exe', ['/IM', 'Vecdo.exe', '/T', '/F'], { stdio: 'ignore' })
  const info = join(data, 'engine.json')
  if (existsSync(info)) {
    const { pid } = JSON.parse(readFileSync(info, 'utf8'))
    spawnSync('taskkill.exe', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' })
  }
  server.close()
}
process.exit(ok ? 0 : 1)
