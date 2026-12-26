// Probe on a runner of GitHub only: starting with Windows and the notifications of Vecdo, with the modules of the app.
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { app, Notification, shell } from 'electron'
import { ShownNotes } from '../../src/main/shown-notes.ts'
import { startAtLogin, startsAtLogin } from '../../src/main/start-at-login.ts'

const powershell = (script) => {
  try {
    return execFileSync('powershell.exe', ['-NoProfile', '-Command', script], { encoding: 'utf8' }).trim()
  } catch (error) {
    return `failed: ${String(error.stderr ?? error).slice(0, 300)}`
  }
}
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const RUN = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Run'
const APPROVED = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\StartupApproved\\Run'
const ID = 'org.vecdo.probe'
app.setAppUserModelId(ID)
// Never awaited at the top: Electron is ready only after this module has run to its end.
app.whenReady().then(probe).catch((error) => console.log(`RESULT failed: ${error}`)).finally(() => app.exit(0))

async function probe() {

const path = 'C:\\Program Files\\Vecdo probe\\Vecdo.exe'
const raw = (options) => { const { openAtLogin, executableWillLaunchAtLogin, launchItems } = app.getLoginItemSettings(options); return JSON.stringify({ openAtLogin, executableWillLaunchAtLogin, launchItems }) }
console.log(`RESULT login at first: ${startsAtLogin(app, path)}`)
console.log(`RESULT login on: ${startAtLogin(app, path, true)}; Run has [${powershell(`(Get-ItemProperty '${RUN}').Vecdo`)}], approved [${powershell(`(Get-ItemProperty '${APPROVED}').Vecdo -join ' '`)}]`)
console.log(`RESULT raw with args: ${raw({ path, args: ['--in-background'] })}`)
console.log(`RESULT raw in quotes: ${raw({ path: `"${path}"` })}`)
// As the Task Manager turns it off.
powershell(`New-Item '${APPROVED}' -Force -ErrorAction SilentlyContinue | Out-Null; Set-ItemProperty '${APPROVED}' Vecdo ([byte[]](3,0,0,0,1,0,0,0,0,0,0,0)) -Type Binary`)
console.log(`RESULT login after the Task Manager turned it off: ${startsAtLogin(app, path)}`)
console.log(`RESULT login on again: ${startAtLogin(app, path, true)}`)
console.log(`RESULT login off: ${startAtLogin(app, path, false)}; Run has [${powershell(`(Get-ItemProperty '${RUN}').Vecdo`)}]`)

const link = join(process.env.APPDATA, 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Vecdo probe.lnk')
shell.writeShortcutLink(link, { target: process.execPath, appUserModelId: ID })
await sleep(3_000)
const inCenter = () =>
  powershell(`[Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] | Out-Null; ([Windows.UI.Notifications.ToastNotificationManager]::History.GetHistory('${ID}') | ForEach-Object { $_.Tag }) -join ', '`)
console.log(`RESULT notifications supported: ${Notification.isSupported()}`)
const heard = []
const notes = new ShownNotes((options) => {
  const shown = new Notification(options)
  for (const event of ['show', 'close', 'failed', 'click']) shown.on(event, (_, why) => heard.push(`${event}${typeof why === 'string' ? ` ${why}` : ''}`))
  return shown
})
notes.show({ id: 'question', title: 'Shop', body: 'May it push?', sound: false, actions: ['Allow'], reply: false, group: 'task' }, (answer) => heard.push(JSON.stringify(answer)))
await sleep(12_000)
console.log(`RESULT note after 12 s: events [${heard.join(', ')}], in the Action Center [${inCenter()}]`)
notes.takeAway('question')
await sleep(2_000)
console.log(`RESULT note answered elsewhere: events [${heard.join(', ')}], in the Action Center [${inCenter()}]`)
}
