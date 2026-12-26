import { execFileSync } from 'node:child_process'
import { appendFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { callsIn } from '../src/shell.ts'

/** Vitest shows nothing of a test that passes. */
const say = (text: string) => appendFileSync('probe-log.txt', `${text}\n`)

// Only for a probe on Windows: what Vecdo reads of a line beside what PowerShell itself reads in it.
const SOURCE = readFileSync(join(import.meta.dirname, 'powershell-lines.test.ts'), 'utf8').replaceAll('\r\n', '\n')
const encoded = (line: string) => Buffer.from(line, 'utf16le').toString('base64')
const listOf = (name: string): string[] => {
  const from = SOURCE.indexOf(`const ${name} = [`)
  const text = SOURCE.slice(from + `const ${name} = `.length, SOURCE.indexOf('\n]\n', from) + 2)
  return new Function('encoded', 'homedir', 'join', `return ${text}`)(encoded, homedir, join) as string[]
}
/** What Vecdo works out itself, or gives another name, and no call says. */
const SILENT = /^(join-path|split-path|new-guid|new-temporaryfile|remove-item|rm|ri|del|erase|rd|rmdir|clear-item|cli|start-process|saps|start|invoke-expression|iex)$/
const plain = (name: string) => (name.split(/[\\/]/).at(-1) ?? '').toLowerCase().replace(/\.exe$/, '')

type Read = { errors: string[]; commands: { name: string | null; words: string[] }[]; ran: boolean; seen: string[] | null }

function compare(shell: string, lines: string[], values: boolean): string[] {
  const at = realpathSync.native(mkdtempSync(join(tmpdir(), 'oracle-')))
  const [home, task] = [join(at, 'home'), join(at, 'home', 'work', 'task')]
  for (const folder of ['Documents', 'Documents/sub', 'work/task/src', 'work/task/dist', 'work/other']) mkdirSync(join(home, folder), { recursive: true })
  for (const file of ['Documents/a.txt', 'Documents/b.log', 'Documents/sub/c.txt', 'work/task/a.txt', 'work/task/src/x.ts', 'work/task/dist/x.js']) writeFileSync(join(home, file), 'x')
  writeFileSync(join(task, 'list.txt'), `${join(home, 'Documents', 'a.txt')}\n`)
  writeFileSync(join(at, 'in.json'), JSON.stringify(lines))
  execFileSync(shell, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', join(import.meta.dirname, 'oracle.ps1'), '-In', join(at, 'in.json'), '-Out', join(at, 'out.json'), '-HomeFolder', home, '-Task', task], { stdio: 'inherit', timeout: 900_000 })
  const out = JSON.parse(readFileSync(join(at, 'out.json'), 'utf8').replace(/^\ufeff/, '')) as Read[]
  const problems: string[] = []
  let [ran, unread] = [0, 0]
  for (const [n, line] of lines.entries()) {
    const real = out[n]
    if (!real) { problems.push(`NOT THERE ${line}`); continue }
    if (real.errors.length > 0) { say(`ERROR ${JSON.stringify(line).slice(0, 200)} ${real.errors[0]}`); continue }
    let calls: string[][]
    try { calls = callsIn(line, 'powershell').map(({ words }) => words) } catch { unread++; continue }
    const mine = calls.map(([program = '']) => plain(program))
    for (const { name, words } of [real.commands].flat()) {
      if (!name || SILENT.test(plain(name))) continue
      const found = calls.filter(([program = '']) => plain(program) === plain(name))
      // An alias of the line stands for something else, and a name with a $ may be any.
      if (found.length === 0 && !mine.some((each) => /[$()]/.test(each)) && !/alias|\bs?nal\b|\bsal\b|function /i.test(line)) problems.push(`MISSED ${name} in ${JSON.stringify(line).slice(0, 300)}: ${JSON.stringify(calls).slice(0, 300)}`)
      else if (/^(git|npm|pnpm|gh|yarn|cargo|docker)$/.test(plain(name)) && found.length > 0 && !found.some((call) => [words].flat().every((word) => call.includes(word))))
        problems.push(`WORDS ${JSON.stringify(words)} in ${JSON.stringify(line).slice(0, 300)}: ${JSON.stringify(found).slice(0, 300)}`)
    }
    if (!values || !real.ran || real.seen === null) continue
    ran++
    // What it says of the paths has to cover what really goes: a word that it does not know covers all.
    const removed = calls.filter(([program = '']) => /^(remove-item|rm|ri|del|erase|rd|rmdir)$/.test(plain(program))).flatMap(([, ...args]) => args.filter((arg) => !arg.startsWith('-')))
    const covers = (path: string) => removed.some((word) => {
      if (/[$`]/.test(word)) return true
      const whole = word.replace(/^~(?=[\\/]|$)/, home).replaceAll(homedir(), home).replaceAll('/', '\\')
      const full = (/^[a-z]:/i.test(whole) ? whole : join(task, whole)).replace(/\\\*.*$/, '')
      const [a, b] = [join(full).toLowerCase().replace(/\\+$/, ''), join(path).toLowerCase()]
      return b === a || b.startsWith(`${a}\\`) || /[*?[]/.test(full)
    })
    for (const path of new Set([real.seen].flat())) if (path && !covers(path)) problems.push(`WRONG ${path} in ${JSON.stringify(line).slice(0, 300)}: ${JSON.stringify(calls).slice(0, 400)}`)
  }
  say(`${shell}: ${lines.length} lines, ${ran} run with a stand-in, ${unread} not read, ${problems.length} problems`)
  return problems
}

const files = (folder: string, depth = 0): string[] => {
  try {
    return readdirSync(folder, { withFileTypes: true }).flatMap((entry) =>
      entry.isDirectory() ? (depth < 6 ? files(join(folder, entry.name), depth + 1) : []) : /\.psm?1$/i.test(entry.name) ? [join(folder, entry.name)] : [])
  } catch { return [] }
}

for (const shell of ['powershell.exe', 'pwsh.exe']) {
  test(`${shell} reads the lines of the tests as Vecdo does`, () => {
    const lines = ['DELETES', 'DELETES_ON_WINDOWS', 'PUSHES', 'PLAIN'].flatMap(listOf)
    const problems = compare(shell, lines, true)
    say(problems.join('\n'))
    expect(problems.filter((each) => !/^NOT/.test(each))).toEqual([])
  }, 1_200_000)

  test(`${shell} reads the scripts of this computer as Vecdo does`, () => {
    const all = [...files('C:\\Program Files\\WindowsPowerShell\\Modules'), ...files('C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\Modules'), ...files('C:\\Program Files\\PowerShell\\7\\Modules'), ...files('C:\\Program Files\\nodejs')]
      .filter((file) => statSync(file).size < 60_000).slice(0, 600)
    const texts = all.map((file) => { const raw = readFileSync(file); return (raw[0] === 0xff && raw[1] === 0xfe ? raw.toString('utf16le') : raw.toString('utf8')).replace(/^\ufeff/, '').replaceAll('\r\n', '\n') }).filter((text) => !/^\s*using\s+module/im.test(text))
    const problems = compare(shell, texts, false)
    say(problems.slice(0, 80).join('\n'))
  }, 1_200_000)
}
