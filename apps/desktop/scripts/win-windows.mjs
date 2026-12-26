// The windows that show on the computer of a test on Windows, for win-install-test.mjs and win-update-test.mjs: what is
// in them, a press of a button, pictures, and all that showed over a time. The program behind it is win-windows.cs,
// which the compiler of the .NET Framework of Windows makes here.
import { execFileSync, spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'

const folder = mkdtempSync(join(tmpdir(), 'vecdo-windows-'))
const program = join(folder, 'windows.exe')
const run = (...args) =>
  execFileSync(program, args.map(String), { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, windowsHide: true })

execFileSync(
  join(process.env.SystemRoot ?? 'C:\\Windows', 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe'),
  [
    ...['/nologo', '/target:exe', `/out:${program}`, '/r:System.Drawing.dll', '/r:System.Web.Extensions.dll'],
    join(dirname(fileURLToPath(import.meta.url)), 'win-windows.cs'),
  ],
  { stdio: 'inherit' },
)

/** The windows that show now. */
export const windows = () => JSON.parse(run('list'))
export const press = (part) => run('press', part.handle)
/** Ctrl+Q in a window, which comes to the front first. */
export const quit = (window) => run('quit', window.handle)
/** A picture of the whole screen, or of one window. */
export const picture = (file, window) => run('picture', file, ...(window ? [window.handle] : []))
/** Starts a program as another user of this computer. */
export const startAs = (user, password, path, line = '') =>
  Number(
    execFileSync(program, ['as', user, path, line], {
      encoding: 'utf8',
      env: { ...process.env, VECDO_TEST_PASSWORD: password },
    }),
  )

/** All words in a window. */
export const wordsOf = (window) =>
  [window.title, ...(window.parts ?? []).map((part) => part.text)].filter(Boolean).join('\n')

/** Waits until `check` gives something, or says what it waited for. */
export async function until(what, check, seconds) {
  for (const end = Date.now() + seconds * 1000; Date.now() < end; await sleep(250)) {
    const found = await check()
    if (found) return found
  }
  throw new Error(`Waited ${seconds} s for ${what}`)
}

let watches = 0
/** Looks ten times a second from now on. `stop` gives what showed at each time. */
export async function watch() {
  const file = join(folder, `watch-${++watches}.txt`)
  const child = spawn(program, ['watch', file], { stdio: 'inherit', windowsHide: true })
  await until('the watch to begin', () => existsSync(file) && readFileSync(file, 'utf8').includes('\n'), 30)
  return {
    async stop() {
      writeFileSync(`${file}.stop`, '')
      await until('the watch to end', () => child.exitCode !== null, 30)
      return readFileSync(file, 'utf8')
        .split('\n')
        .filter((line) => line.trim())
        .map((line) => JSON.parse(line))
    },
  }
}
