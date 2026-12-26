// Tests what a person sees who installs Vecdo on Windows, from the double click to the window of Vecdo, with real presses
// of the buttons of the installer that `pnpm win` made (win-install.nsh). It runs only on a runner of GitHub Actions,
// because it installs and removes Vecdo for the user that runs it, uses ~\vecdo, and makes a user and a small drive.
//
// A new installation; one over a Vecdo that is open; a second installer while one works; drives without room, for Vecdo
// and for the temporary files; one small file that an antivirus took away; and a user whose name has a space and letters
// that are not English. With releases, the installer over each of them: the silent way in which electron-updater runs
// it, without any window, and by hand over the last one, which is open and still in its setup. Pictures of each step go
// to dist/installer.
//
//   node apps/desktop/scripts/win-install-test.mjs                      all but the releases
//   node apps/desktop/scripts/win-install-test.mjs 0.1.5 0.1.6 0.1.7    only over these releases
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { picture, press, startAs, until, watch, windows, wordsOf } from './win-windows.mjs'

if (process.platform !== 'win32' || !process.env.GITHUB_ACTIONS) {
  throw new Error('This test installs and removes Vecdo for this user: it runs only on a runner of GitHub Actions')
}
const released = process.argv.slice(2)
const dist = join(dirname(fileURLToPath(import.meta.url)), '..', 'dist')
const pictures = join(dist, 'installer')
const setupName = readdirSync(dist).find((name) => /^Vecdo-Setup-.+\.exe$/.test(name))
if (!setupName) throw new Error(`There is no installer in ${dist}: make it first with pnpm win`)
const setup = join(dist, setupName)
const version = /^Vecdo-Setup-(.+)\.exe$/.exec(setupName)[1]
const app = join(process.env.LOCALAPPDATA, 'Programs', 'vecdo')
const vecdo = join(app, 'Vecdo.exe')
const data = join(homedir(), 'vecdo')
const appData = join(process.env.APPDATA, 'Vecdo')
const startMenu = join(process.env.APPDATA, 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Vecdo.lnk')
const desktop = join(homedir(), 'Desktop', 'Vecdo.lnk')
const kept = [join(data, 'kept.txt'), join(appData, 'kept.txt')]
mkdirSync(pictures, { recursive: true })

const same = (one, other) => one.toLowerCase() === other.toLowerCase()
const check = (ok, text) => {
  console.log(`  ${ok ? '✓' : '✗'} ${text}`)
  if (!ok) throw new Error(`Not so: ${text}`)
}
const shot = (name, window) => {
  try {
    picture(join(pictures, `${name}.png`), window)
  } catch (error) {
    console.log(`  no picture ${name}: ${error.message}`)
  }
}
/** The window of an installer that says something, by default of this one. */
const installerWindow = (words = /./, program = setup) =>
  windows().find((one) => one.kind === '#32770' && same(one.program, program) && words.test(wordsOf(one)))
const button = (window, words) => {
  const found = window.parts.find((part) => part.kind === 'Button' && words.test(part.text.replace('&', '')))
  if (!found) throw new Error(`No button ${words} in: ${wordsOf(window)}`)
  return found
}
const vecdoWindow = (program = vecdo) =>
  windows().find((one) => one.kind === 'Chrome_WidgetWin_1' && one.title === 'Vecdo' && same(one.program, program))
const open = (args = [], program = setup, env = {}) =>
  spawn(program, args, { stdio: 'ignore', env: { ...process.env, ...env } })
const ended = (child, what, seconds = 60) =>
  until(what, () => (child.exitCode === null ? null : { code: child.exitCode }), seconds)
const silently = (program) => execFileSync(program, ['/S'], { stdio: 'inherit' })

/** What "Installed apps" of Windows shows of Vecdo, for this user and for all. */
function entries() {
  const places = [
    'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall',
    'HKLM\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall',
    'HKLM\\Software\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall',
  ]
  return places.flatMap((place) => {
    const said = spawnSync('reg.exe', ['query', place, '/s'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }).stdout
    return (said ?? '')
      .split(/\r?\n(?=HKEY_)/)
      .map((text) => ({
        key: text.split(/\r?\n/)[0].trim(),
        name: /^\s+DisplayName\s+REG_SZ\s+(.*)$/m.exec(text)?.[1]?.trim() ?? '',
        version: /^\s+DisplayVersion\s+REG_SZ\s+(.*)$/m.exec(text)?.[1]?.trim() ?? '',
      }))
      .filter(({ name }) => /vecdo/i.test(name))
  })
}
const digest = (file) => (existsSync(file) ? createHash('sha256').update(readFileSync(file)).digest('hex') : null)
const uninstaller = join(app, 'Uninstall Vecdo.exe')

/** Ends Vecdo and its engine, and removes it with what it kept, so that the next test begins on a new computer. */
async function clean() {
  if (existsSync(uninstaller)) silently(uninstaller)
  // The uninstaller goes on for a moment after its files are gone.
  await until('Vecdo to be removed', () => !existsSync(app) && entries().length === 0, 120)
  await until(
    'its data to be free',
    () => {
      try {
        for (const folder of [data, appData]) rmSync(folder, { recursive: true, force: true })
        return true
      } catch {
        return false
      }
    },
    60,
  )
}
const keep = () => {
  for (const file of kept) {
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, 'kept')
  }
}
const dataStays = () =>
  check(
    kept.every((file) => existsSync(file)),
    'The data of the user stays, in ~\\vecdo and in the folder of the app',
  )

/** What has to be true after every installation. */
function installedOnce() {
  check(existsSync(vecdo), `Vecdo is in ${app}`)
  const found = entries()
  check(
    found.length === 1 && found[0].version === version && found[0].key.startsWith('HKEY_CURRENT_USER'),
    `Windows lists it once, for this user: ${found.map((one) => `${one.name} ${one.version} in ${one.key}`).join('; ')}`,
  )
  check(existsSync(startMenu), 'It is in the Start menu')
}

/** What stands over something else in a window, so that a person cannot see it. */
const covered = ({ parts }) => {
  const shown = parts.filter((part) => ['Button', 'msctls_progress32'].includes(part.kind) || part.text)
  return shown.flatMap((one, at) =>
    shown
      .slice(at + 1)
      .filter(
        ({ place }) =>
          one.place[0] < place[2] && place[0] < one.place[2] && one.place[1] < place[3] && place[1] < one.place[3],
      )
      .map((other) => `"${one.text || one.kind}" and "${other.text || other.kind}"`),
  )
}

/** Follows the installer up to its last page, with pictures. Its bar has to be there, and to move, all the time. */
async function follow(name, words = /Vecdo is installed/) {
  const began = Date.now()
  let taken = 0
  let line = ''
  let strange = ''
  const bars = []
  const page = await until(
    `the last page of the installer (${words})`,
    () => {
      const window = installerWindow()
      if (!window) return null
      if (words.test(wordsOf(window))) return window
      const now = wordsOf(window).replaceAll('\n', ' | ')
      if (now !== line) console.log(`  ${((Date.now() - began) / 1000).toFixed(1)} s: ${now}`)
      line = now
      if (/(Getting ready|Closing Vecdo|Installing Vecdo|Checking the files)\.\.\./.test(now)) {
        bars.push(window.parts.some((part) => part.kind === 'msctls_progress32' && part.moves))
        if (window.parts.some((part) => part.kind === 'Button' || /Kb|Files:/.test(part.text))) strange = now
      }
      if (Date.now() - began > taken * 5000 && taken < 5) shot(`${name}-progress-${++taken}`, window)
      return null
    },
    400,
  )
  console.log(
    `  ${((Date.now() - began) / 1000).toFixed(1)} s: the last page: ${wordsOf(page).replaceAll('\n', ' | ')}`,
  )
  await sleep(500)
  shot(`${name}-end`, page)
  check(bars.every(Boolean), `A bar moved at each of ${bars.length} looks`)
  check(!strange, `It showed only its own words, and nothing to press${strange && `: ${strange}`}`)
  const hidden = covered(installerWindow(words))
  check(hidden.length === 0, `Nothing covers anything on the last page${hidden.map((one) => `: ${one}`).join('')}`)
  return page
}

/** Presses Finish with "Open Vecdo" chosen, and checks that something shows all the time until Vecdo is there. */
async function finish(name, child, page) {
  check(button(page, /^Open Vecdo$/).checked, '"Open Vecdo" is chosen already')
  check(button(page, /^Finish$/).focus, 'Enter presses Finish')
  check(!page.parts.some((part) => /^&?(Cancel|< ?&?Back|&?Next)/.test(part.text)), 'There is no other button')
  const watching = await watch()
  const pressed = Date.now()
  press(button(page, /^Finish$/))
  await until('the page to say that Vecdo opens', () => installerWindow(/Opening Vecdo/) || vecdoWindow(), 10)
  const opening = installerWindow(/Opening Vecdo/)
  if (opening) {
    shot(`${name}-opening`, opening)
    check(covered(opening).length === 0, 'Nothing covers anything while it opens')
  }
  const window = await until('the window of Vecdo', () => vecdoWindow(), 180)
  console.log(`  The window of Vecdo came ${((Date.now() - pressed) / 1000).toFixed(1)} s after Finish`)
  const { code } = await ended(child, 'the installer to end')
  check(code === 0, `The installer ended by itself with ${code}`)
  await sleep(4000)
  const seen = await watching.stop()
  const empty = seen.filter(
    ({ at, windows }) =>
      at > pressed && !windows.some((one) => same(one.program, setup) || (same(one.program, vecdo) && one.title)),
  )
  for (const { at, windows } of empty) {
    const there = windows.map((one) => `${one.program} "${one.title}" ${one.kind}`).join('; ')
    console.log(`    ${((at - pressed) / 1000).toFixed(1)} s after Finish only: ${there}`)
  }
  check(empty.length === 0, `At each of ${seen.length} looks the installer or Vecdo was on the screen`)
  check(windows().find((one) => one.handle === window.handle)?.front, 'Vecdo is in front of the other windows')
  shot(`${name}-vecdo`)
  shot(`${name}-vecdo-window`, window)
}

const always = {
  async 'A new installation, from the double click to the window of Vecdo'() {
    await clean()
    check(entries().length === 0, 'Vecdo is not on this computer')
    const child = open()
    const page = await follow('new')
    installedOnce()
    check(existsSync(desktop), 'It is on the desktop')
    check(/Start menu or your desktop/.test(wordsOf(page)), 'The page says where to find it')
    await finish('new', child, page)
  },

  async 'The installer while Vecdo is open: Cancel changes nothing, OK closes it and installs'() {
    check(vecdoWindow(), 'Vecdo is open')
    keep()
    let child = open()
    let asked = await until('the question', () => installerWindow(/still open/), 60)
    console.log(`  It says: ${wordsOf(asked).replaceAll('\n', ' | ')}`)
    shot('open-asks', asked)
    press(button(asked, /^Cancel$/))
    await ended(child, 'the installer to end after Cancel')
    check(vecdoWindow() && existsSync(vecdo), 'After Cancel, Vecdo is still open')

    child = open()
    asked = await until('the question again', () => installerWindow(/still open/), 60)
    press(button(asked, /^OK$/))
    const page = await follow('open')
    installedOnce()
    dataStays()
    // This user does not want to open it now.
    press(button(page, /^Open Vecdo$/))
    await until('the tick to go', () => !button(installerWindow(/is installed/), /^Open Vecdo$/).checked, 10)
    press(button(page, /^Finish$/))
    const { code } = await ended(child, 'the installer to end')
    await sleep(8000)
    check(code === 0 && !vecdoWindow(), 'Without the tick, Finish only ends the installer')
  },

  async 'Without its entry in the Start menu, installing it again brings it back'() {
    rmSync(startMenu)
    const child = open()
    const page = await follow('again')
    installedOnce()
    press(button(page, /^Open Vecdo$/))
    press(button(page, /^Finish$/))
    await ended(child, 'the installer to end')
  },

  async 'A second installer while one works without a window, like for an update'() {
    const first = open(['/S'])
    await sleep(2000)
    const second = open()
    const said = await until('the second one to say so', () => installerWindow(/being installed or updated/), 30)
    console.log(`  It says: ${wordsOf(said).replaceAll('\n', ' | ')}`)
    shot('second', said)
    press(button(said, /^OK$/))
    await ended(second, 'the second one to end')
    check((await ended(first, 'the first one to end', 300)).code === 0, 'The first one went on and is done')
    installedOnce()
  },

  async 'One small file that something took away: it does not say that Vecdo is installed'() {
    await clean()
    const child = open()
    const victim = join(app, 'resources', 'app', 'package.json')
    let gone = false
    await until(
      'the last page',
      () => {
        if (!gone && existsSync(victim)) {
          try {
            rmSync(victim)
            gone = true
          } catch {} // it is still written
        }
        return installerWindow(/not installed completely|is installed/)
      },
      400,
    )
    const page = await follow('incomplete', /not installed completely/)
    check(gone, 'A file went while it installed')
    press(button(page, /^Close$/))
    check((await ended(child, 'the installer to end')).code === 2, 'The installer ended with 2')
  },

  async 'A drive without room: it says how much it needs, before it changes anything'() {
    await clean()
    const script = join(tmpdir(), 'vecdo-small-drive.txt')
    writeFileSync(
      script,
      [
        `create vdisk file="${join(tmpdir(), 'vecdo-small.vhdx')}" maximum=300 type=expandable`,
        ...['attach vdisk', 'create partition primary', 'format fs=ntfs quick', 'assign letter=V'],
      ].join('\r\n'),
    )
    execFileSync('diskpart.exe', ['/s', script], { stdio: 'inherit' })
    const refused = async (name, args, env) => {
      const child = open(args, setup, env)
      const said = await until('it to say so', () => installerWindow(/MB of free space on V:/), 60)
      console.log(`  ${name}: ${wordsOf(said).replaceAll('\n', ' | ')}`)
      shot(name, said)
      press(button(said, /^Cancel$/))
      await ended(child, 'the installer to end')
    }
    await refused('no-room', ['/D=V:\\vecdo'])
    check(!existsSync('V:\\vecdo\\Vecdo.exe') && entries().length === 0, 'Nothing was installed')
    // The temporary folder there, and Vecdo on the drive that has room: an old version has to stay.
    silently(setup)
    await refused('no-room-for-temporary-files', [], { TEMP: 'V:\\', TMP: 'V:\\' })
    installedOnce()
  },

  async 'A user whose name has a space and letters that are not English'() {
    await clean()
    const name = 'မြတ် Ünï Test'
    const password = `${randomBytes(18).toString('base64')}aA1!`
    const powershell = (command) =>
      execFileSync('pwsh.exe', ['-NoProfile', '-NonInteractive', '-Command', command], {
        encoding: 'utf8',
        env: { ...process.env, VECDO_TEST_PASSWORD: password, VECDO_TEST_USER: name },
      }).trim()
    powershell(
      'New-LocalUser -Name $env:VECDO_TEST_USER -Password (ConvertTo-SecureString $env:VECDO_TEST_PASSWORD -AsPlainText -Force) | Out-Null; Add-LocalGroupMember -Group Users -Member $env:VECDO_TEST_USER',
    )
    // Where that user may read it.
    const theirSetup = join('C:\\Users\\Public', setupName)
    copyFileSync(setup, theirSetup)
    startAs(name, password, theirSetup)
    const page = await until('the last page of their installer', () => installerWindow(/is installed/, theirSetup), 400)
    shot('other-user-end', page)
    const theirs = join('C:\\Users', name)
    const theirApp = join(theirs, 'AppData', 'Local', 'Programs', 'vecdo')
    check(existsSync(join(theirApp, 'Vecdo.exe')), `Vecdo is in ${theirApp}`)
    check(existsSync(join(theirs, 'Desktop', 'Vecdo.lnk')), 'It is on their desktop')
    check(!existsSync(vecdo), 'It is not in the folder of the other user of this computer')
    press(button(page, /^Open Vecdo$/))
    press(button(page, /^Finish$/))
    await until('their installer to end', () => !installerWindow(/./, theirSetup), 60)
    // Opened as they do later. (Finish opens programs through the desktop, which here is that of the user of the runner.)
    startAs(name, password, join(theirApp, 'Vecdo.exe'))
    const window = await until('their window of Vecdo', () => vecdoWindow(join(theirApp, 'Vecdo.exe')), 180)
    await until('their engine', () => existsSync(join(theirs, 'vecdo', 'engine.json')), 120)
    await sleep(4000)
    shot('other-user-vecdo', window)
    // And removed, without their data.
    startAs(name, password, join(theirApp, 'Uninstall Vecdo.exe'), '/S')
    await until('it to be removed', () => !existsSync(theirApp), 120)
    check(existsSync(join(theirs, 'vecdo', 'data.db')), 'Removing it left their data')
  },
}

/** With releases only what is about them, because a run without them tests the rest. */
const cases = released.length > 0 ? {} : always
for (const before of released) {
  const old = join(tmpdir(), `Vecdo-Setup-${before}.exe`)
  const get = async () => {
    if (existsSync(old)) return
    const url = `https://github.com/myatminlu/vecdo/releases/download/v${before}/Vecdo-Setup-${before}.exe`
    writeFileSync(old, Buffer.from(await (await fetch(url)).arrayBuffer()))
  }
  cases[`Over ${before}, as electron-updater does it: no window at all, and Vecdo opens again`] = async () => {
    await clean()
    await get()
    silently(old)
    check(entries().length === 1, `${before} is installed: ${entries()[0]?.name}`)
    keep()
    const was = digest(uninstaller)
    const watching = await watch()
    const began = Date.now()
    // The arguments of NsisUpdater.doInstall with quitAndInstall(true, true).
    const child = open(['--updated', '/S', '--force-run'])
    const { code } = await ended(child, 'the installer to end', 400)
    console.log(`  It took ${((Date.now() - began) / 1000).toFixed(1)} s and ended with ${code}`)
    await until('Vecdo to open again', () => vecdoWindow(), 180)
    const seen = await watching.stop()
    const there = new Set(seen[0].windows.map((one) => one.handle))
    const others = new Map(
      seen.flatMap(({ windows }) =>
        windows
          .filter((one) => !there.has(one.handle) && !same(one.program, vecdo))
          .map((one) => [one.handle, `${one.program} "${one.title}" ${one.kind}`]),
      ),
    )
    check(others.size === 0, `No window but Vecdo's came in ${seen.length} looks: ${[...others.values()].join('; ')}`)
    check(code === 0 && (before === version || digest(uninstaller) !== was), 'The new version is there')
    installedOnce()
    dataStays()
  }
}
if (released.length > 0) {
  const before = released.at(-1)
  cases[`By hand over ${before}, which is open and still in its setup`] = async () => {
    await clean()
    silently(join(tmpdir(), `Vecdo-Setup-${before}.exe`))
    keep()
    open([], vecdo).unref()
    await until(`the window of ${before}`, () => vecdoWindow(), 180)
    await sleep(8000)
    shot(`over-${before}-before`)
    check(existsSync(join(data, 'engine.json')), 'Its engine works')
    const was = digest(uninstaller)
    const child = open()
    const asked = await until('the question', () => installerWindow(/still open/), 60)
    shot(`over-${before}-asks`)
    press(button(asked, /^OK$/))
    const page = await follow(`over-${before}`)
    check(before === version || digest(uninstaller) !== was, 'The new version is there')
    installedOnce()
    dataStays()
    await finish(`over-${before}`, child, page)
  }
}

const problems = []
for (const [name, run] of Object.entries(cases)) {
  console.log(`\n▸ ${name}`)
  try {
    await run()
  } catch (error) {
    problems.push(`${name}: ${error.message}`)
    console.log(`  ✗ ${error.message}`)
    shot(`problem-${problems.length}`)
    for (const one of windows()) console.log(`    ${one.program} ${one.kind} ${wordsOf(one).replaceAll('\n', ' | ')}`)
    spawnSync('taskkill.exe', ['/IM', setupName, '/T', '/F'], { stdio: 'ignore' })
  }
}
await clean().catch((error) => problems.push(`At the end: ${error.message}`))
if (problems.length > 0) {
  console.error(`\n${problems.length} problems:\n${problems.join('\n')}`)
  process.exit(1)
}
console.log('\n✓ Who installs Vecdo sees that it installs, that it is done, and its window')
process.exit(0)
