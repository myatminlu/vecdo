// Tries the installer that `pnpm win` made, as a user would get it, on Windows like the job of CI: it installs Vecdo for
// this user without questions, starts the engine with the Node.js and from the folder that the app uses, asks it
// something, stops it, and removes Vecdo again: without questions while Vecdo and its engine run, and as the user does,
// with the message at the end, whose picture it keeps in dist. The engine works in a temporary folder, never in the data
// of the user.
import { execFileSync, spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { EngineClient } from '@vecdo/client'

if (process.platform !== 'win32') throw new Error('The installer of Windows is tried on Windows')
const dist = join(dirname(fileURLToPath(import.meta.url)), '..', 'dist')
const setup = existsSync(dist) && readdirSync(dist).find((name) => /^Vecdo-Setup-.+\.exe$/.test(name))
if (!setup) throw new Error(`There is no installer in ${dist}: make it first with pnpm win`)
/** Where the installer puts Vecdo for this user (the name of electron-builder in scripts/win.mjs). */
const app = join(process.env.LOCALAPPDATA ?? '', 'Programs', 'vecdo')
const resources = join(app, 'resources')

/** Waits until `done`, at most `ms`. */
async function until(what, done, ms = 60_000) {
  const end = Date.now() + ms
  while (!done()) {
    if (Date.now() > end) throw new Error(`${what} did not happen within ${ms / 1000} seconds`)
    await new Promise((resolve) => setTimeout(resolve, 500))
  }
}

// Installed for this user, without an administrator and without questions.
execFileSync(join(dist, setup), ['/S'], { stdio: 'inherit' })
await until('The installation', () => existsSync(join(app, 'Vecdo.exe')))
const node = join(resources, 'node', 'bin', 'node.exe')
for (const path of [node, join(resources, 'node', 'bin', 'vecdo-windows.exe'), join(resources, 'app-update.yml')]) {
  if (!existsSync(path)) throw new Error(`The installer put no ${path}, which the app needs`)
}
console.log(`Installed in ${app}`)

// Opened twice, as a tester did on 2026-12-12: the second Vecdo leaves at once with 0, without "A JavaScript error
// occurred in the main process", which waits for a click and so keeps it running, and the first one runs on.
const twice = mkdtempSync(join(tmpdir(), 'vecdo-twice-'))
const vecdo = join(app, 'Vecdo.exe')
/** Vecdo as the user starts it, with its data and its engine in a temporary folder, and what it printed. */
const start = (home = twice) => {
  const started = spawn(vecdo, [], { env: { ...process.env, VECDO_HOME: home }, stdio: ['ignore', 'pipe', 'pipe'] })
  started.said = ''
  const keep = (data) => {
    started.said += data
  }
  started.stdout.on('data', keep)
  started.stderr.on('data', keep)
  return started
}
/** Ends a process and all that it started, which an engine of Vecdo started on its own is not. */
const stop = (pid) => {
  try {
    execFileSync('taskkill.exe', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' })
  } catch {
    // It had ended already.
  }
}
const first = start()
try {
  // Running once it has started its engine, as the window asks it to on its first screen.
  await until('The start of Vecdo', () => existsSync(join(twice, 'engine.json')) || first.exitCode !== null, 120_000)
  if (first.exitCode !== null) throw new Error(`Vecdo ended at once with ${first.exitCode}: ${first.said}`)
  const second = start()
  try {
    await until('The end of the second Vecdo', () => second.exitCode !== null, 30_000)
  } catch (error) {
    throw new Error(`${error.message}: it still runs, like with a dialog of an error. It printed: ${second.said}`)
  } finally {
    stop(second.pid)
  }
  if (second.exitCode !== 0) throw new Error(`The second Vecdo ended with ${second.exitCode}: ${second.said}`)
  if (/JavaScript error|Uncaught|TypeError/.test(second.said))
    throw new Error(`The second Vecdo printed an error: ${second.said}`)
  await new Promise((resolve) => setTimeout(resolve, 3_000))
  if (first.exitCode !== null) throw new Error(`The first Vecdo ended with the second: ${first.exitCode} ${first.said}`)
  console.log('Vecdo opened a second time left at once with 0, and the first one ran on')
} finally {
  stop(first.pid)
  // Its engine, which it started apart from itself.
  const info = join(twice, 'engine.json')
  if (existsSync(info)) stop(JSON.parse(readFileSync(info, 'utf8')).pid)
}
await until('The end of Vecdo', () => first.exitCode !== null || first.signalCode !== null, 30_000)

// The engine as the app starts it (src/main/index.ts and @vecdo/engine/launch), and an answer of it.
const engine = join(resources, 'app', 'apps', 'desktop', 'node_modules', '@vecdo', 'engine')
const main = join(engine, JSON.parse(readFileSync(join(engine, 'package.json'), 'utf8')).exports['./main'])
const home = mkdtempSync(join(tmpdir(), 'vecdo-try-'))
const child = spawn(node, [main], { env: { ...process.env, VECDO_HOME: home }, stdio: 'inherit', windowsHide: true })
try {
  await until('The start of the engine', () => existsSync(join(home, 'engine.json')) || child.exitCode !== null)
  if (child.exitCode !== null) throw new Error(`The engine of the app ended with ${child.exitCode}`)
  const client = await EngineClient.connect(JSON.parse(readFileSync(join(home, 'engine.json'), 'utf8')))
  const settings = await client.request('settings.get', {})
  client.close()
  console.log(`The engine of the app answers: ${Object.keys(settings).length} settings`)
} finally {
  child.kill()
}
await until('The end of the engine', () => child.exitCode !== null || child.signalCode !== null, 30_000)

// Removed again without questions while Vecdo and its engine run, as a script would, or the user while Vecdo is open:
// the uninstaller ends both, and all that runs from its folder, so that no file stays in use, and it removes the whole
// folder. It goes on from a copy of itself, so its own end says nothing: Vecdo is gone when that copy has ended, with no
// question or message left open, and nothing of it runs. The data of Vecdo stays (deleteAppDataOnUninstall: false).
const powershell = join(
  process.env.SystemRoot ?? 'C:\\Windows',
  'System32',
  'WindowsPowerShell',
  'v1.0',
  'powershell.exe',
)
/**
 * The environment of a PowerShell 7, like this job's steps or a terminal of it, where PSModulePath has its own modules
 * first: Windows PowerShell cannot load them, and the uninstaller must still end the engine. Set here, so that the test
 * does not depend on the shell of the job.
 */
const fromPowerShell7 = {
  ...process.env,
  PSModulePath: [
    join(process.env.ProgramFiles ?? 'C:\\Program Files', 'PowerShell', '7', 'Modules'),
    process.env.PSModulePath,
  ]
    .filter(Boolean)
    .join(';'),
}
/** That of this test's own Windows PowerShell, which takes its own modules without PSModulePath. */
const forWindowsPowerShell = Object.fromEntries(
  Object.entries(process.env).filter(([name]) => name.toLowerCase() !== 'psmodulepath'),
)
/** The processes of this computer, as Windows lists them. */
const processes = () =>
  [].concat(
    JSON.parse(
      execFileSync(
        powershell,
        [
          ...['-NoProfile', '-NonInteractive', '-Command'],
          'Get-CimInstance Win32_Process | Select-Object ProcessId,Name,ExecutablePath | ConvertTo-Json -Compress',
        ],
        { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, env: forWindowsPowerShell },
      ),
    ),
  )
/** What runs from the folder of Vecdo, and the copies of its uninstaller in the temporary folder (Un_A.exe, Au_.exe). */
const left = () => {
  const all = processes()
  const inApp = all.filter(({ ExecutablePath: path }) => path?.toLowerCase().startsWith(`${app.toLowerCase()}\\`))
  const uninstalling = all.filter(({ Name: name }) => /^(Un_.|Au_)\.exe$/i.test(name ?? ''))
  return [...inApp, ...uninstalling].map(
    ({ ProcessId: pid, ExecutablePath: path, Name: name }) => `${pid} ${path ?? name}`,
  )
}
const alive = (pid) => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}
/** Waits until Vecdo is gone, and says what is left when it is not, with `explain` when it is given. */
async function removed(what, explain = () => '') {
  try {
    await until(what, () => !existsSync(app) && left().length === 0, 120_000)
  } catch (error) {
    const files = existsSync(app) ? readdirSync(app, { recursive: true }).slice(0, 20) : []
    throw new Error(
      `${error.message}. Still running: ${left().join('; ') || 'nothing'}. Files left: ${files.join(', ')}${explain()}`,
    )
  }
}
const uninstallerOf = () => {
  const name = readdirSync(app).find((file) => /^Uninstall .+\.exe$/.test(file))
  if (!name) throw new Error(`There is no uninstaller in ${app}`)
  return join(app, name)
}
const running = mkdtempSync(join(tmpdir(), 'vecdo-running-'))
const open = start(running)
await until('The start of Vecdo', () => existsSync(join(running, 'engine.json')) || open.exitCode !== null, 120_000)
if (open.exitCode !== null) throw new Error(`Vecdo ended at once with ${open.exitCode}: ${open.said}`)
const enginePid = JSON.parse(readFileSync(join(running, 'engine.json'), 'utf8')).pid
/** The folders of Electron's own data of the app, which the uninstaller must leave as they are. */
const electronData = ['Vecdo', 'vecdo'].map((name) => join(process.env.APPDATA ?? '', name)).filter(existsSync)
console.log(
  `Vecdo runs (process ${open.pid}) with its engine (process ${enginePid}); now it is uninstalled without questions`,
)
execFileSync(uninstallerOf(), ['/S'], { stdio: 'inherit', env: fromPowerShell7 })
await removed('The removal while Vecdo runs')
for (const [what, pid] of [
  ['Vecdo', open.pid],
  ['Its engine', enginePid],
]) {
  if (alive(pid)) throw new Error(`${what} (process ${pid}) still runs after the uninstall`)
}
if (!existsSync(join(running, 'data.db'))) throw new Error(`The uninstall took the data of Vecdo in ${running}`)
for (const folder of electronData) {
  if (!existsSync(folder)) throw new Error(`The uninstall deleted ${folder}, the data of the app`)
}
console.log('The uninstaller ended Vecdo and its engine, removed its whole folder, and left its data')

// As the user removes it, from Settings or the Start menu: it asks whether to uninstall Vecdo, and at the end says that
// it is done, with where the data stays. Both messages are read and answered by their windows; the last one's picture is
// dist/uninstall-message.png, as only an eye can tell how it looks.
execFileSync(join(dist, setup), ['/S'], { stdio: 'inherit' })
await until('The installation again', () => existsSync(vecdo))
const dialogsScript = join(tmpdir(), `vecdo-dialogs-${process.pid}.ps1`)
writeFileSync(
  dialogsScript,
  `param([string]$Action, [string]$Handle, [string]$File)
$ErrorActionPreference = 'Stop'
Add-Type -ReferencedAssemblies System.Drawing -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
public static class VecdoDialogs {
  public delegate bool EnumProc(IntPtr window, IntPtr data);
  [StructLayout(LayoutKind.Sequential)] public struct Rect { public int Left, Top, Right, Bottom; }
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc each, IntPtr data);
  [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr parent, EnumProc each, IntPtr data);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr window, StringBuilder text, int most);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr window, StringBuilder text, int most);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr window);
  [DllImport("user32.dll")] static extern IntPtr SendMessage(IntPtr window, uint message, IntPtr w, IntPtr l);
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr window, out Rect rect);
  [DllImport("user32.dll")] static extern bool PrintWindow(IntPtr window, IntPtr dc, uint flags);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr window, out uint process);
  [DllImport("user32.dll")] static extern int GetDlgCtrlID(IntPtr window);
  static string Read(IntPtr window, bool kind) {
    var text = new StringBuilder(4096);
    if (kind) GetClassName(window, text, text.Capacity); else GetWindowText(window, text, text.Capacity);
    return text.ToString();
  }
  // The dialogs that show: the handle, the title and the texts in each.
  public static List<string[]> Open() {
    var found = new List<string[]>();
    EnumWindows((window, data) => {
      if (IsWindowVisible(window) && Read(window, true) == "#32770") {
        var texts = new List<string> { window.ToInt64().ToString(), Read(window, false) };
        EnumChildWindows(window, (child, more) => {
          if (Read(child, true) == "Static" && Read(child, false).Length > 0) texts.Add(Read(child, false));
          return true;
        }, IntPtr.Zero);
        found.Add(texts.ToArray());
      }
      return true;
    }, IntPtr.Zero);
    return found;
  }
  // Every window of a process, shown or not: its handle, kind, title, and the texts in it.
  public static List<string> Of(uint process) {
    var found = new List<string>();
    EnumWindows((window, data) => {
      uint owner;
      GetWindowThreadProcessId(window, out owner);
      if (owner == process) {
        var texts = new List<string>();
        EnumChildWindows(window, (child, more) => {
          if (Read(child, false).Length > 0) texts.Add(Read(child, true) + ": " + Read(child, false));
          return true;
        }, IntPtr.Zero);
        found.Add(window.ToInt64() + " " + Read(window, true) + " '" + Read(window, false) + "' " +
          (IsWindowVisible(window) ? "shown" : "hidden") + (texts.Count > 0 ? " [" + string.Join(" | ", texts) + "]" : ""));
      }
      return true;
    }, IntPtr.Zero);
    return found;
  }
  // Answers a message box with its OK button, as a click on it does: with the button's own id and handle. A message box
  // with only OK gives that button the id of Cancel, so that Esc closes it too, and takes no id of OK.
  public static void Ok(long handle) {
    var window = new IntPtr(handle);
    var button = IntPtr.Zero;
    EnumChildWindows(window, (child, more) => {
      if (Read(child, true) == "Button" && (button == IntPtr.Zero || Read(child, false) == "OK")) button = child;
      return true;
    }, IntPtr.Zero);
    if (button == IntPtr.Zero) throw new Exception("The message has no button");
    SendMessage(window, 0x0111, new IntPtr(GetDlgCtrlID(button)), button);
  }
  // The picture of a window, also when no screen shows it.
  public static void Picture(long handle, string file) {
    var window = new IntPtr(handle);
    Rect rect;
    GetWindowRect(window, out rect);
    using (var bitmap = new System.Drawing.Bitmap(rect.Right - rect.Left, rect.Bottom - rect.Top)) {
      using (var graphics = System.Drawing.Graphics.FromImage(bitmap)) {
        var dc = graphics.GetHdc();
        PrintWindow(window, dc, 2);
        graphics.ReleaseHdc(dc);
      }
      bitmap.Save(file, System.Drawing.Imaging.ImageFormat.Png);
    }
  }
}
'@
switch ($Action) {
  'list' { foreach ($dialog in [VecdoDialogs]::Open()) { ConvertTo-Json -Compress -InputObject @($dialog) } }
  'ok' { [VecdoDialogs]::Ok([long]$Handle) }
  'picture' { [VecdoDialogs]::Picture([long]$Handle, $File) }
  'windows' { [VecdoDialogs]::Of([uint32]$Handle) }
}
`,
)
const dialogs = (...args) =>
  execFileSync(
    powershell,
    ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', dialogsScript, ...args],
    { encoding: 'utf8', env: forWindowsPowerShell },
  )
/** The windows of the copies of the uninstaller that still run, shown or not: what they wait for, when they do not end. */
const uninstallersWindows = () =>
  processes()
    .filter(({ Name: name }) => /^(Un_.|Au_)\.exe$/i.test(name ?? ''))
    .map(({ ProcessId: pid }) => {
      const windows = dialogs('windows', String(pid)).trim().split(/\r?\n/).filter(Boolean)
      return `. Windows of ${pid}: ${windows.join('; ') || 'none'}`
    })
    .join('')
/** Waits until a dialog that was answered has gone. */
async function closed(answered, what) {
  try {
    await until(what, () => !dialogs('list').includes(`"${answered.handle}"`), 30_000)
  } catch (error) {
    throw new Error(`${error.message}${uninstallersWindows()}`)
  }
}
/** Waits for a dialog of the uninstaller other than `answered`, and gives its handle and what it says. */
async function dialog(what, answered = null) {
  let found
  await until(
    what,
    () => {
      for (const line of dialogs('list').split(/\r?\n/).filter(Boolean)) {
        const [handle, title, ...texts] = JSON.parse(line)
        if (/Vecdo/.test(title) && handle !== answered) found = { handle, title, text: texts.join('\n') }
      }
      return found !== undefined
    },
    60_000,
  )
  return found
}
// Where its data stays, which the message names: like the folder vecdo in the home folder, here VECDO_HOME.
spawn(uninstallerOf(), [], { env: { ...fromPowerShell7, VECDO_HOME: running }, stdio: 'ignore' }).unref()
const asked = await dialog('The question whether to uninstall Vecdo')
if (!/uninstall/i.test(asked.text))
  throw new Error(`The first message was not the question: ${asked.title}: ${asked.text}`)
console.log(`It asked: ${asked.text}`)
dialogs('ok', asked.handle)
const done = await dialog('The message that Vecdo was uninstalled', asked.handle)
console.log(`At the end it said (${done.title}): ${done.text}`)
dialogs('picture', done.handle, join(dist, 'uninstall-message.png'))
for (const words of ['Vecdo was uninstalled.', 'Your project folders were not touched.', running]) {
  if (!done.text.includes(words)) throw new Error(`The message at the end does not say "${words}": ${done.text}`)
}
if (existsSync(vecdo)) throw new Error('The message came before Vecdo was removed')
dialogs('ok', done.handle)
await closed(done, 'The message at the end closing after OK')
await removed('The end of the uninstall that the user started', uninstallersWindows)
if (!existsSync(join(running, 'data.db'))) throw new Error(`The uninstall took the data of Vecdo in ${running}`)

// When something that is not Vecdo still uses its folder, like a terminal open in it, the folder stays: the message at
// the end says so, and not that all is gone. A program from elsewhere holds it here, by having it as its folder.
execFileSync(join(dist, setup), ['/S'], { stdio: 'inherit' })
await until('The installation once more', () => existsSync(vecdo))
const holder = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 600_000)'], {
  cwd: app,
  stdio: 'ignore',
  windowsHide: true,
})
try {
  spawn(uninstallerOf(), [], { env: { ...fromPowerShell7, VECDO_HOME: running }, stdio: 'ignore' }).unref()
  const question = await dialog('The question whether to uninstall Vecdo, with its folder in use')
  dialogs('ok', question.handle)
  const held = await dialog('The message that the folder of Vecdo stays', question.handle)
  console.log(`With its folder in use it said (${held.title}): ${held.text}`)
  dialogs('picture', held.handle, join(dist, 'uninstall-held.png'))
  const said = held.text.toLowerCase()
  for (const words of [
    'Vecdo was uninstalled, but some of its files in',
    app,
    'were still in use and stay there.',
    'Close what uses them, like a terminal open in that folder, then delete the folder yourself.',
    `Your project folders and your data in ${running} were not touched.`,
  ]) {
    if (!said.includes(words.toLowerCase())) throw new Error(`The message does not say "${words}": ${held.text}`)
  }
  if (existsSync(vecdo)) throw new Error('The message with the folder in use came before Vecdo was removed')
  if (!existsSync(app)) throw new Error('The message says the folder of Vecdo stays, but it is gone')
  dialogs('ok', held.handle)
  await closed(held, 'The message with the folder in use closing after OK')
  try {
    await until('The end of the uninstall with its folder in use', () => left().length === 0, 120_000)
  } catch (error) {
    throw new Error(`${error.message}. Still running: ${left().join('; ')}${uninstallersWindows()}`)
  }
} finally {
  holder.kill()
}
await until('The end of the program that held the folder', () => holder.exitCode !== null || holder.signalCode !== null)
rmSync(app, { recursive: true, force: true, maxRetries: 5 })
if (!existsSync(join(running, 'data.db'))) throw new Error(`The uninstall took the data of Vecdo in ${running}`)
rmSync(dialogsScript, { force: true })
for (const folder of [home, twice, running]) rmSync(folder, { recursive: true, force: true, maxRetries: 5 })
console.log(
  'Vecdo was installed, its engine answered, and it was removed again, also as the user removes it, and with its folder in use',
)
