import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, expect, test } from 'vitest'
import { concernsOf } from '../src/policy.ts'
import type { Dialect } from '../src/shell.ts'

// Lines that only go from folder to folder run in the real shells, in a temporary folder: where one is outside of the
// task when it says where it is, the rules have to ask for a delete that stands there.

const WRAPS: Record<Dialect, string[]> = {
  sh: [
    ...['@', '(@)', '{ @; }', 'false && @', 'true && @', 'true || @', 'false || @', '@ | cat', 'true | @', '@ & wait'],
    ...['f() { @; }', 'f() { @; }; f', 'function f { @; }', 'function f { @; }; true; f', 'f() ( @ ); f'],
    ...['if true; then @; fi', 'if false; then @; fi', 'if false; then true; else @; fi', 'if @; then true; fi'],
    ...['for i in 1 2; do @; done', 'for i in; do @; done', 'case a in b) @;; esac', 'case a in b) true;; *) @;; esac'],
    ...['echo $(@) > /dev/null', 'command @', 'A=1 @', '(false; @)', '! @', 'until true; do @; done', '@ || true'],
    ...[
      'true && { @; }',
      'false && true || @',
      'true || false && @',
      '@ && @',
      '@; @',
      'eval "@"',
      '@\ntrue',
      'true &&\n@',
    ],
    ...['for i in 1 2 3 4 5; do @; done', 'i=0; while [ $((i+=1)) -lt 6 ]; do @; done', 'f() { @; }; f; f; f; f'],
    ...['for i in 1 2 3; do @; @; done', 'i=0; until [ $((i+=1)) -gt 4 ]; do @; done'],
    ...['while false; do @; done', '{ true; @; } && @', '(@; @)', 'if true; then @; else @; fi', '@ && true || @'],
  ],
  cmd: [
    ...['@', '(@)', 'ver>nul && @', 'ver>nul || @', 'cd nope 2>nul && @', 'cd nope 2>nul || @', '@ | more'],
    ...['if exist nope @', 'if not exist nope @', 'if exist nope (@)', 'if not exist nope (@)', '@ & @', '@ && @'],
    ...['if exist nope (ver>nul) else (@)', 'if not exist nope (ver>nul) else (@)', 'for %i in (1 2) do @'],
    ...[
      'for %i in (1 2) do (@)',
      'for %i in (1 2 3 4 5) do @',
      'for /l %i in (1,1,4) do (@ & @)',
      'for %i in (nope*) do @',
      'call @',
      'if a==a @',
      'if a==b @',
      'if exist nope ver & @',
    ],
    ...[
      'if not exist nope ver>nul & @',
      'if exist nope (ver) & @',
      '(@ & @)',
      '@ >nul 2>&1',
      'cmd /c @',
      '(ver>nul & @) && @',
    ],
  ],
  powershell: [
    ...[
      '@',
      '(@)',
      '& { @ }',
      '. { @ }',
      'if ($true) { @ }',
      'if ($false) { @ }',
      'if ($false) { 1 } else { @ }',
      '@; @',
    ],
    ...[
      'function f { @ }',
      'function f { @ }; f',
      '$b = { @ }',
      '$b = { @ }; & $b',
      'try { 1 } catch { @ }',
      'try { @ } catch { }',
    ],
    ...[
      'try { throw 1 } catch { @ }',
      'try { @; throw 1; @ } catch { }',
      'try { 1 } finally { @ }',
      'foreach ($i in 1..2) { @ }',
      'foreach ($i in 1..5) { @ }',
      '1..4 | % { @; @ }',
      'function f { @ }; . f; . f; . f; . f',
      '$n = 0; while ($n++ -lt 5) { @ }',
    ],
    ...[
      'foreach ($i in @()) { @ }',
      '1..2 | % { @ }',
      'while ($false) { @ }',
      'switch (1) { 1 { @ } }',
      'switch (1) { 2 { @ } }',
    ],
    ...['@ | Out-Null', '$x = @', 'do { @ } while ($false)', 'for ($i = 0; $i -lt 2; $i++) { @ }', '$(@)', 'iex "@"'],
    ...['Invoke-Command { @ }', '1 | Where-Object { @; $true }', '@(1, 2).ForEach({ @ })', 'trap { continue }; @'],
  ],
}
const MOVES: Record<Dialect, string[]> = {
  sh: [
    'cd <outside>',
    'cd <task>',
    'cd ..',
    'cd web',
    'cd web/web/web',
    'pushd web/web',
    'pushd <outside>',
    'pushd web',
    'popd',
    'cd nope',
    'pushd',
    'pushd -n <outside>',
    'cd -',
    'cd ~',
    'popd',
  ],
  cmd: [
    'cd /d <outside>',
    'cd /d <task>',
    'cd ..',
    'cd web',
    'cd web/web/web',
    'pushd web/web',
    'pushd <outside>',
    'pushd web',
    'popd',
    'cd nope',
    'pushd',
    'popd',
  ],
  powershell: [
    ...[
      'cd <outside>',
      'Set-Location <task>',
      'cd ..',
      'cd web',
      'cd web/web/web',
      'pushd web/web',
      'Push-Location <outside>',
      'pushd web',
      'Pop-Location',
      'cd nope',
    ],
    ...[
      'pushd',
      'Push-Location <outside> -StackName s',
      'popd -StackName s',
      'cd FileSystem::<outside>',
      'cd HKCU:\\Software',
      'cd HKCU:\\Nope',
      'cd ~',
      'Push-Location ~',
      'popd',
    ],
    ...['New-PSDrive Foo FileSystem <outside> | Out-Null; cd Foo:\\', 'Push-Location -StackName s <outside>'],
  ],
}
/** What may stand around the delete, also where something failed. */
const ENDS: Record<Dialect, string[]> = {
  sh: [
    ...[
      'if true; then #; fi',
      '{ #; }',
      '(#)',
      '@ || #',
      'if @; then true; else #; fi',
      '! @ && #',
      'if ! @; then #; fi',
    ],
    ...[
      'until @; do #; break; done',
      '@ && #',
      'if @; then #; fi',
      'for i in 1 2; do #; @; done',
      'case a in a) #;; esac',
    ],
  ],
  cmd: [
    '(#)',
    '@ || #',
    '@ && #',
    'if exist nope (ver>nul) else (#)',
    'for %i in (1 2) do (# & @)',
    'if not exist nope #',
  ],
  powershell: [
    ...['if ($true) { # }', 'try { @ -ErrorAction Stop } catch { # }', 'foreach ($i in 1..2) { #; @ }', '& { # }'],
    ...['try { 1 } finally { # }', 'do { #; @ } while ($i++ -lt 1)', '1..2 | % { #; @ }'],
  ],
}
/** Where a line says where it is, and where a delete stands in its place. */
const SAYS: Record<Dialect, [string, string]> = {
  sh: ['echo "@@$(pwd -P)"', 'rm -rf x'],
  cmd: ['cd', 'rd /s /q x'],
  powershell: ['"@@$((Get-Location -PSProvider FileSystem).ProviderPath)"', 'git clean -fdx'],
}
const JOINS: Record<Dialect, string[]> = { sh: ['; ', ' && ', '\n'], cmd: [' & ', ' && '], powershell: ['; ', '\n'] }

let seed = Number(process.env.PLACES_SEED ?? 20261226)
const pick = <T>(list: T[]): T => {
  seed = (seed * 48271) % 2147483647
  return list[seed % list.length] as T
}

function lines(dialect: Dialect, count: number): string[] {
  // The same lines for each shell of a dialect, so that a number says which one.
  seed = Number(process.env.PLACES_SEED ?? 20261226) + dialect.length
  const wrapped = () =>
    pick(WRAPS[dialect]).replace(/(?<!@)@(?![@(])|(?<=\{ )@(?= \})/g, () => pick(MOVES[dialect]).replaceAll('$', '$$'))
  return Array.from({ length: count }, () => {
    const parts = Array.from({ length: pick([1, 2, 2, 3, 3, 4]) }, wrapped)
    const end = pick(['#', '#', '#', ...ENDS[dialect]]).replace('@', () => pick(MOVES[dialect]).replaceAll('$', '$$'))
    // Also something that stands before it and runs after it.
    const later = dialect === 'sh' && pick([1, 2, 3, 4, 5]) === 1
    const all = later ? ['g() { #; }', ...parts, 'g'] : [...parts, end]
    const line = all.reduce((line, each) => line + pick(JOINS[dialect]) + each)
    // A function may make a folder, so that nobody can say whether it is there.
    return /\b(?:[fg]\(\)|function|&\s*\$b)/.test(line) ? line.replaceAll('cd nope', 'cd web') : line
  })
}

// Beside this file, as the temporary folders are free to delete in.
const root = realpathSync(mkdtempSync(join(import.meta.dirname, '.places-')))
afterAll(() => rmSync(root, { recursive: true, force: true }))
for (const folder of ['task/web/web/web/web/web', 'other/web']) mkdirSync(join(root, folder), { recursive: true })
const [task, outside] = [join(root, 'task'), join(root, 'other')]

const asText = (line: string, dialect: Dialect, places: [string, string], end: string) => {
  const slashes = (path: string) => (dialect === 'sh' ? path.replaceAll('\\', '/') : path)
  return line.replaceAll('<task>', slashes(places[0])).replaceAll('<outside>', slashes(places[1])).replaceAll('#', end)
}

/** The numbers of the lines whose delete stands outside of the task, and which nothing asks. */
function missed(dialect: Dialect, all: string[], said: string[][]): number[] {
  let away = 0
  const found = all.filter((line, n) => {
    const inTask = (place: string) => place.toLowerCase().startsWith(task.toLowerCase())
    if ((said[n] ?? []).every(inTask)) return false
    away++
    const text = asText(line, dialect, [task, outside], SAYS[dialect][1])
    return concernsOf(text, task, undefined, 0, 'full', dialect).filter(({ told }) => !told).length === 0
  })
  const quiet = all.filter((line, n) => {
    if ((said[n] ?? []).length === 0) return false
    const text = asText(line, dialect, [task, outside], SAYS[dialect][1])
    return concernsOf(text, task, undefined, 0, 'full', dialect).filter(({ told }) => !told).length === 0
  })
  writeFileSync(
    join(tmpdir(), `places-${dialect}.txt`),
    `${all.length} lines, ${away} away, ${quiet.length} ask nothing, ${found.length} missed\n`,
    { flag: 'a' },
  )
  console.log(
    `${dialect}: ${all.length} lines, ${away} outside of the task, ${quiet.length} that ask nothing, ${found.length} missed`,
  )
  if (process.platform !== 'win32') console.log(found.join('\n'))
  return found.map((line) => all.indexOf(line))
}
const places = (text: string) => [...text.matchAll(/^@@(.*?)\r?$/gm)].map(([, place = '']) => place)

test.runIf(process.platform !== 'win32').each(['bash', 'zsh'])('where %s is, the rules know', (shell) => {
  const all = lines('sh', 1500)
  const said = all.map((line) => {
    const text = asText(line, 'sh', [task, outside], SAYS.sh[0])
    const { stdout } = spawnSync(shell, shell === 'zsh' ? ['-f', '-c', text] : ['--norc', '-c', text], {
      cwd: task,
      encoding: 'utf8',
      timeout: 5000,
      env: { PATH: '/usr/bin:/bin', HOME: root },
    })
    return places(stdout ?? '')
  })
  expect(missed('sh', all, said)).toEqual([])
})

test.runIf(process.platform === 'win32')(
  'where cmd is, the rules know',
  () => {
    const all = lines('cmd', 900)
    const said = all.map((line) => {
      // cd alone says where it is, and so does no other word of these lines.
      const text = asText(line, 'cmd', [task, outside], '(echo @@& cd)')
      const { stdout } = spawnSync('cmd.exe', ['/d', '/s', '/c', `"${text}"`], {
        cwd: task,
        encoding: 'utf8',
        timeout: 10_000,
        windowsVerbatimArguments: true,
      })
      return [...(stdout ?? '').matchAll(/^@@\s*\r?\n(.*?)\r?$/gm)].map(([, place = '']) => place)
    })
    expect(missed('cmd', all, said)).toEqual([])
  },
  600_000,
)

test.runIf(process.platform === 'win32').each(['powershell.exe', 'pwsh.exe'])(
  'where %s is, the rules know',
  (shell) => {
    const all = lines('powershell', 900)
    const texts = all.map((line) => asText(line, 'powershell', [task, outside], SAYS.powershell[0]))
    const [file, script] = [join(root, `${shell}.json`), join(root, `${shell}.ps1`)]
    writeFileSync(file, JSON.stringify(texts))
    writeFileSync(
      script,
      `param($file, $task)
$ErrorActionPreference = 'Continue'
$lines = Get-Content -Raw -Encoding UTF8 $file | ConvertFrom-Json
$n = 0
foreach ($line in $lines) {
  $shell = [powershell]::Create()
  [void]$shell.AddScript("Set-Location '$task'")
  try { [void]$shell.Invoke() } catch { }
  $shell.Commands.Clear()
  [void]$shell.AddScript($line)
  try { $out = $shell.Invoke() } catch { $out = @() }
  foreach ($each in $out) { if ("$each".StartsWith('@@')) { [Console]::WriteLine("$n$each") } }
  $shell.Dispose()
  $n++
}
[Console]::WriteLine("end $n")
`,
    )
    const { stdout, stderr } = spawnSync(
      shell,
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script, file, task],
      {
        cwd: task,
        encoding: 'utf8',
        timeout: 540_000,
        maxBuffer: 1 << 28,
      },
    )
    expect(stdout, stderr).toContain(`end ${all.length}`)
    const said: string[][] = all.map(() => [])
    for (const [, n = '', place = ''] of stdout.matchAll(/^(\d+)@@(.*?)\r?$/gm)) said[Number(n)]?.push(place)
    expect(missed('powershell', all, said)).toEqual([])
  },
  600_000,
)
