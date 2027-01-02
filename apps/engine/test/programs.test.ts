import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { delimiter, isAbsolute, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, onTestFinished, test } from 'vitest'
import { systemProgram } from '../src/platform.ts'
import { sizeOf } from '../src/storage.ts'
import { temporaryFolder } from './helpers.ts'

// The engine runs programs outside the guard, as the user. Never by their names: with a name, the system takes the
// first program of that name on PATH, and an agent could have made one in a folder that comes earlier, like ~/.local/bin,
// or on Windows in the folder that the program runs in (the reviews of 2026-12-11).

const SOURCE = fileURLToPath(new URL('../src', import.meta.url))

test.skipIf(process.platform === 'win32')(
  'a program of the system runs from a folder of the system, never one that an agent put first on PATH',
  async () => {
    const folder = temporaryFolder()
    const planted = join(folder, 'bin')
    const ran = join(folder, 'ran')
    mkdirSync(planted)
    for (const name of ['du', 'ps', 'tail', 'launchctl', 'systemctl', 'gio', 'xdg-open']) {
      writeFileSync(join(planted, name), `#!/bin/sh\necho ${name} >> "${ran}"\necho 1\n`, { mode: 0o755 })
    }
    const path = process.env.PATH
    process.env.PATH = `${planted}${delimiter}${path}`
    onTestFinished(() => {
      process.env.PATH = path
    })
    for (const name of ['du', 'ps', 'tail']) {
      expect(systemProgram(name)).toMatch(new RegExp(`^/(usr/)?s?bin/${name}$`))
      expect(existsSync(systemProgram(name))).toBe(true)
    }
    // One that is not there is still named by a whole path, so that it fails as a missing one does.
    expect(systemProgram('vecdo-no-such-program')).toBe('/usr/bin/vecdo-no-such-program')
    // What the engine measures with du, like the size of a task's folder.
    writeFileSync(join(folder, 'data.bin'), Buffer.alloc(256 * 1024, 1))
    expect(await sizeOf(join(folder, 'data.bin'))).toBeGreaterThanOrEqual(256 * 1024)
    expect(existsSync(ran)).toBe(false)
  },
)

test.runIf(process.platform === 'win32')('on Windows a program of the system is one of System32', () => {
  const system32 = join(process.env.SystemRoot || 'C:\\Windows', 'System32')
  expect(systemProgram('taskkill.exe').toLowerCase()).toBe(join(system32, 'taskkill.exe').toLowerCase())
  expect(existsSync(systemProgram('taskkill.exe'))).toBe(true)
  expect(existsSync(systemProgram(join('WindowsPowerShell', 'v1.0', 'powershell.exe')))).toBe(true)
})

/**
 * The functions of Node and node-pty that start a program, also as processes.ts gives them on, through which the engine
 * starts every program (test/processes.test.ts). `exec` and `execSync` of Node run a line in a shell.
 */
const STARTERS = new Set(['execFile', 'execFileSync', 'spawn', 'spawnSync', 'fork', 'exec', 'execSync'])
const MODULES = ['node:child_process', 'child_process', 'node-pty', './processes.ts', '../processes.ts']

/** How the first argument of a start may name its program, besides a whole path. */
const ALLOWED = [/^systemProgram\(.+\)$/, /^program\('(git|gh|docker)'\)$/, /^gitProgram\(\)$/, /^process\.execPath$/]

/**
 * The starts whose program is in a variable, each looked at: where the program comes from. A new one fails the test
 * until it is added here, with where its program comes from.
 */
const REVIEWED: Record<string, Record<string, string>> = {
  'adapters/antigravity.ts': { file: 'the CLI by the whole path that findCli found, or the fake of a test' },
  'adapters/codex.ts': { command: 'the CLI by the whole path that findCli found, or the fake of a test' },
  'adapters/codex-sign-in.ts': { file: 'the same CLI, which adapters/codex.ts gives it' },
  'agent-process.ts': {
    file: 'what a guard starts, by its whole path, or the CLI by the whole path that findCli found',
    path: 'the CLI by the whole path that findCli found',
  },
  'as-agent.ts': { program: 'what a guard starts, by its whole path' },
  'checks.ts': { file: 'what a guard starts, or the shell of inShell, both by their whole paths' },
  'database-servers.ts': {
    file: "docker by program('docker'), or a tool of PostgreSQL by its whole path (FOLDERS in database-postgres.ts)",
  },
  'erase.ts': { file: 'git by gitProgram, on Windows in a job of the helper, which has its whole path too (jobbed)' },
  'github.ts': { cli: "gh by program('gh'), or the fake of a test" },
  'going-on.ts': {
    program: 'caffeinate by its whole path, systemd-inhibit or Windows PowerShell by systemProgram, or the helper',
  },
  'guard.ts': {
    helper: 'the helper of Windows by its whole path',
    file: 'what the guard of Windows starts: its helper by its whole path, with ssh-add of systemProgram in it',
  },
  'install.ts': {
    file: "run checks the whole path: winget from foundProgram, the maker's script with a system interpreter, a detected native CLI, or a test fixture",
  },
  'launch.ts': { node: 'process.execPath, or the Node.js of a test' },
  'local-look.ts': {
    file: 'docker by the whole path that program found, a program of the system by systemProgram, or Windows PowerShell of inPowerShell',
  },
  'processes.ts': { program: 'what its caller gives, which this test looks at where that calls it' },
  'registered-path.ts': { file: 'the shell of inShell, whose line has chcp.com and reg.exe of systemProgram' },
  'secrets.ts': { helper: 'the helper of Windows by its whole path' },
  'task-tools.ts': { shell: 'the shell of inShell or PowerShell of inPowerShell, maybe in a job of the helper' },
  'terminals.ts': { file: 'the shell of the user by its whole path (userShell)' },
  'trash.ts': { helper: 'the helper of Windows by its whole path' },
  'watchers.ts': { cli: "gh by program('gh'), or the fake of a test" },
  'windows-helper.ts': { helper: 'the helper of Windows by its whole path' },
}

/**
 * The shells, whose line finds the programs in it by their names: every start of one, also by its whole path, is looked
 * at here with what its line runs. Those of `inShell` and `powerShell` are in variables, looked at above.
 */
const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh', 'fish', 'cmd.exe', 'powershell.exe', 'pwsh', 'pwsh.exe'])
const SHELL_LINES: Record<string, string> = {
  'agent-process.ts': 'START, the watcher of a CLI: builtins of sh, and cat and sleep by systemProgram',
}

/**
 * Names of programs: anywhere in the engine, each is only ever given to what finds it by its whole path,
 * `systemProgram` for those of the system and `foundProgram` for those found when the engine starts (`PROGRAMS`), so
 * that no command of the engine starts with one, wherever it is made.
 */
const PROGRAM_NAMES = new Set([
  ...['du', 'ps', 'tail', 'gio', 'launchctl', 'systemctl', 'systemd-inhibit', 'xdg-open', 'osascript', 'caffeinate'],
  ...['chflags', 'taskkill', 'taskkill.exe', 'rundll32', 'rundll32.exe', 'cmd.exe', 'powershell.exe', 'pwsh.exe'],
  ...['pwsh', 'winget', 'gh', 'lsof', 'sysctl', 'vm_stat', 'notifyutil', 'pmset', 'ioreg', 'xcrun', 'ss', 'perl'],
])

/**
 * The files that read the commands of agents, to ask about them, to say what becomes of them with full permission
 * (`full-permission.ts`), to show in Vecdo what one would open in another app (`open-here.ts`), to tell whether one can
 * be tried in the guard first (`tried.ts`) or whether it only asks for a list, which the engine then looks up with a
 * program by its whole path (`lists-here.ts`), to tell what a script loads (`script-loads.ts`) and where a step goes
 * (`step-names.ts`, `goes-where.ts`, `shell-values.ts` and `pushes.ts`), and to tell what all of a line runs and whether it
 * only looks, for those who read it (`lines-read.ts`), what comes in from elsewhere with it (`comes-in.ts`) and what code in
 * it starts (`code-starts.ts`), with the names of programs in them: they start none.
 */
const READS_COMMANDS = new Set([
  ...['open-here.ts', 'policy.ts', 'shell.ts', 'databases.ts', 'secret-paths.ts', 'full-permission.ts'],
  'heavy-commands.ts', // which of them wait for their turn, because they use much of the computer
  ...['powershell.ts', 'tried.ts', 'step-names.ts', 'goes-where.ts', 'shell-values.ts'],
  ...['lists-here.ts', 'over-there.ts', 'shell-sums.ts', 'script-loads.ts'],
  ...['line-files.ts', 'line-gets.ts', 'line-names.ts', 'line-reader-words.ts', 'line-shown.ts', 'line-there.ts'],
  ...['plain-lines.ts', 'changes-there.ts', 'code-starts.ts', 'comes-in.ts', 'in-container.ts', 'pushes.ts'],
  ...['shell-words.ts'],
])
/** What loads a module by a name that the code gives it. */
const LOADS_BY_NAME = new Set(['require', 'createRequire', 'getBuiltinModule', 'process', 'globalThis', 'eval'])

test('the engine starts no program by its name, only by a whole path', () => {
  const problems: string[] = []
  const seen = new Set<string>()
  const shells = new Set<string>()
  let starts = 0
  for (const file of sourceFiles(SOURCE)) {
    const name = relative(SOURCE, file).replaceAll('\\', '/')
    const code = readFileSync(file, 'utf8')
    const tokens = lex(code).tokens
    const where = (token: Token) => `${name}:${code.slice(0, token.at).split('\n').length}`
    const starters = new Set<string>()
    // That this test reads the file right: a text in quotes or a regular expression never goes over lines, else a `/`
    // read wrongly, as a division or as the start of a regular expression, made it skip code that may start programs.
    for (const token of tokens) {
      const quoted = token.kind === 'text' && `'"`.includes(code[token.at] ?? '')
      if ((quoted || token.kind === 'regex') && /(^|[^\\])\n/.test(token.value)) {
        problems.push(`${where(token)}: this test reads the file wrongly from here, so write this line more plainly`)
      }
    }
    // No option `shell` of Node, like `spawn(file, args, { shell: true })`, which runs a line in a shell that finds the
    // programs in it by name, wherever the options are made: as a key or a short one, `{ cwd, shell }`, or set later.
    tokens.forEach((token, at) => {
      if (token.kind !== 'name' || token.value !== 'shell') return
      const [before, after] = [tokens[at - 1]?.value ?? '', tokens[at + 1]?.value ?? '']
      const key = enclosing(tokens, at) === '{' && ['{', ','].includes(before) && [':', ',', '}'].includes(after)
      const set = before === '.' && after === '=' && tokens[at + 2]?.value !== '='
      if (key || set) problems.push(`${where(token)}: the option shell of Node runs a line that finds programs by name`)
    })
    // What a file imports from Node and node-pty to start programs, under the names it gives them.
    for (let at = 0; at < tokens.length; at++) {
      if (tokens[at]?.value !== 'import' || tokens[at + 1]?.value !== '{') continue
      let end = at + 2
      while (end < tokens.length && tokens[end]?.value !== '}') end++
      const from = tokens[end + 2]?.value ?? ''
      if (tokens[end + 1]?.value !== 'from' || !MODULES.includes(from)) continue
      for (let part = at + 2; part < end; part++) {
        const token = tokens[part] as Token
        if (token.kind !== 'name' || token.value === 'type' || tokens[part - 1]?.value === 'as') continue
        if (!STARTERS.has(token.value)) continue
        if ((token.value === 'exec' || token.value === 'execSync') && from !== 'node-pty') {
          problems.push(`${where(token)}: ${token.value} of Node runs a line in a shell, which finds programs by name`)
        }
        starters.add(tokens[part + 1]?.value === 'as' ? (tokens[part + 2]?.value ?? '') : token.value)
      }
    }
    // Only so, so that every start is seen here: no `import * as`, default import, `import()`, `require()` or export of
    // these modules, through which the engine could start programs under names that this test does not know.
    const loadsByName = tokens.some(
      ({ kind, value }, at) =>
        kind === 'name' && (LOADS_BY_NAME.has(value) || (value === 'import' && tokens[at + 1]?.value === '(')),
    )
    tokens.forEach((token, at) => {
      if (token.kind !== 'text' || !MODULES.includes(token.value)) return
      // What reads the commands of agents looks for that name in their code, and can load nothing by one itself.
      const stands = !['from', 'import'].includes(tokens[at - 1]?.value ?? '')
      if (stands && READS_COMMANDS.has(name) && !loadsByName) return
      // The `import` or `export` of `… from '<module>'`, none for `import('<module>')` or `require('<module>')`.
      let start = tokens[at - 1]?.value === 'from' ? at - 2 : -1
      while (start >= 0 && !['import', 'export'].includes(tokens[start]?.value ?? '')) start--
      const byName = tokens[start]?.value === 'import' && ['{', 'type'].includes(tokens[start + 1]?.value ?? '')
      if (!byName) problems.push(`${where(token)}: import what starts programs from '${token.value}' by its names`)
    })
    // And the names it keeps them under: `const exec = promisify(execFile)`, also of `util.`, `execFile.bind(…)`, or
    // `run = exec` for a test to change.
    const kept = new Set<number>()
    for (let more = true; more; ) {
      more = false
      for (let at = 0; at + 2 < tokens.length; at++) {
        const [named, equals] = [tokens[at], tokens[at + 1]] as [Token, Token]
        if (named.kind !== 'name' || equals.value !== '=' || starters.has(named.value)) continue
        let call = at + 2
        while (tokens[call]?.kind === 'name' && tokens[call + 1]?.value === '.') call += 2
        const promised = tokens[call]?.value === 'promisify' && tokens[call + 1]?.value === '(' ? call + 2 : -1
        const bound = tokens[at + 3]?.value === '.' && tokens[at + 4]?.value === 'bind' ? at + 2 : -1
        const plain = ['(', '.'].includes(tokens[at + 3]?.value ?? '') ? -1 : at + 2
        const which = [promised, bound, plain].find((it) => it >= 0) ?? -1
        if (which >= 0 && starters.has(tokens[which]?.value ?? '')) {
          starters.add(named.value)
          kept.add(which)
          more = true
        }
      }
    }
    // Nor is one given on as a value under a name that this test does not know, like `run(spawn)` or `{ spawn }`: only
    // called, imported, kept under a name above, or as a type.
    const imported = new Set<number>()
    for (let at = 0; at < tokens.length; at++) {
      if (tokens[at]?.value !== 'import' || tokens[at + 1]?.value !== '{') continue
      for (let part = at + 2; part < tokens.length && tokens[part]?.value !== '}'; part++) imported.add(part)
    }
    tokens.forEach((token, at) => {
      if (token.kind !== 'name' || !starters.has(token.value) || kept.has(at) || imported.has(at)) return
      const [before, after, next] = [tokens[at - 1]?.value ?? '', tokens[at + 1]?.value ?? '', tokens[at + 2]?.value]
      const called = after === '(' || ['.', 'typeof', 'function'].includes(before)
      const named = after === '=' && next !== '=' && next !== '>'
      const key = after === ':' && ['{', ','].includes(before) && enclosing(tokens, at) === '{'
      if (!called && !named && !key) {
        problems.push(`${where(token)}: ${token.value} is given on as a value, so this test cannot see what it starts`)
      }
    })
    // The name of a program only as what is found by its whole path, or as the value of an option, like
    // `--source winget`, but not after `--` or `--why=…`, where a program may follow.
    if (READS_COMMANDS.has(name)) {
      if (starters.size > 0) problems.push(`${name}: reads the commands of agents, so it may not start programs too`)
    } else {
      tokens.forEach((token, at) => {
        const before = tokens[at - 2]
        const option = tokens[at - 1]?.value === ',' && before?.kind === 'text' && /^--\w[\w-]*$/.test(before.value)
        if (token.kind === 'text' && PROGRAM_NAMES.has(token.value) && !option && !foundByPath(tokens, at)) {
          problems.push(`${where(token)}: '${token.value}' is the name of a program: give it to systemProgram`)
        }
      })
    }
    if (starters.size === 0) continue
    // Text that a file keeps under a name, like `const SECURITY = '/usr/bin/security'`.
    const texts = new Map<string, string>()
    for (let at = 0; at + 3 < tokens.length; at++) {
      const [keyword, named, equals, value] = tokens.slice(at, at + 4) as Token[]
      if (keyword?.value === 'const' && named?.kind === 'name' && equals?.value === '=' && value?.kind === 'text') {
        texts.set(named.value, value.value)
      }
    }
    for (let at = 0; at + 1 < tokens.length; at++) {
      const token = tokens[at] as Token
      if (token.kind !== 'name' || !starters.has(token.value) || tokens[at + 1]?.value !== '(') continue
      if (['.', 'function'].includes(tokens[at - 1]?.value ?? '')) continue
      starts++
      const first = firstArgument(tokens, at + 2)
      const [only] = first
      if (!only) continue
      const source = code.slice(only.at, (first.at(-1) as Token).end).replace(/\s+/g, ' ')
      const text = first.length === 1 && only.kind === 'text' ? only.value : texts.get(source)
      if (SHELLS.has(/([\w.-]+)'?\)*$/.exec(text ?? source)?.[1] ?? '')) {
        shells.add(name)
        if (!SHELL_LINES[name]) {
          problems.push(
            `${where(token)}: ${token.value}(${source}, …) runs a line in a shell, which finds programs by name`,
          )
        }
      }
      if (text !== undefined) {
        if (!isAbsolute(text))
          problems.push(`${where(token)}: ${token.value}('${text}', …) starts a program by its name`)
      } else if (only.kind === 'template') {
        problems.push(`${where(token)}: ${token.value}(\`${only.value}\`, …) makes the name of a program from text`)
      } else if (ALLOWED.some((form) => form.test(source))) {
        // by its whole path
      } else if (first.length === 1 && only.kind === 'name' && REVIEWED[name]?.[only.value]) {
        seen.add(`${name} ${only.value}`)
      } else {
        problems.push(`${where(token)}: ${token.value}(${source}, …) starts a program that is not looked at here`)
      }
    }
  }
  expect(problems).toEqual([])
  // The scan found the starts, and each that was looked at is still there.
  expect(starts).toBeGreaterThan(50)
  const reviewed = Object.entries(REVIEWED).flatMap(([file, names]) => Object.keys(names).map((it) => `${file} ${it}`))
  expect(reviewed.filter((entry) => !seen.has(entry))).toEqual([])
  expect(Object.keys(SHELL_LINES).filter((file) => !shells.has(file))).toEqual([])
})

function sourceFiles(folder: string): string[] {
  return readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    const path = join(folder, entry.name)
    return entry.isDirectory() ? sourceFiles(path) : entry.name.endsWith('.ts') ? [path] : []
  })
}

interface Token {
  kind: 'name' | 'text' | 'template' | 'regex' | 'number' | 'mark'
  /** A name, a mark, or what is between the quotes of a text. */
  value: string
  at: number
  end: number
}

/** Words after which a `/` starts a regular expression, not a division. */
const BEFORE_REGEX = new Set(['return', 'typeof', 'case', 'do', 'else', 'in', 'of', 'new', 'delete', 'void', 'throw'])

/**
 * The tokens of TypeScript, as far as this test needs them: names, texts, marks, without comments. A template is one
 * token, followed by the tokens of its expressions, so that a start in one is seen too. `inside`: from just after the
 * `${` of a template, up to the `}` that closes it.
 */
function lex(code: string, from = 0, inside = false): { tokens: Token[]; end: number } {
  const tokens: Token[] = []
  /** The last token of this level, not of the expressions of a template: whether a `/` after it divides. */
  let last: Token | undefined
  let depth = 0
  let at = from
  while (at < code.length) {
    const char = code[at] as string
    const start = at
    const push = (kind: Token['kind'], end: number, value = code.slice(start, end)) => {
      last = { kind, value, at: start, end }
      tokens.push(last)
      at = end
    }
    if (/\s/.test(char)) at++
    else if (code.startsWith('//', at)) at = code.includes('\n', at) ? code.indexOf('\n', at) : code.length
    else if (code.startsWith('/*', at)) at = code.indexOf('*/', at + 2) + 2 || code.length
    else if (char === "'" || char === '"') {
      let end = at + 1
      while (end < code.length && code[end] !== char) end += code[end] === '\\' ? 2 : 1
      push('text', end + 1, code.slice(at + 1, end))
    } else if (char === '`') {
      let end = at + 1
      let plain = true
      const expressions: Token[] = []
      while (end < code.length && code[end] !== '`') {
        if (code[end] === '\\') end += 2
        else if (code.startsWith('${', end)) {
          plain = false
          const expression = lex(code, end + 2, true)
          expressions.push(...expression.tokens)
          end = expression.end
        } else end++
      }
      push(plain ? 'text' : 'template', end + 1, code.slice(at + 1, end))
      tokens.push(...expressions)
    } else if (/[A-Za-z_$#]/.test(char)) {
      let end = at + 1
      while (/[\w$]/.test(code[end] ?? '')) end++
      push('name', end)
    } else if (/\d/.test(char)) {
      let end = at + 1
      while (/[\w.]/.test(code[end] ?? '')) end++
      push('number', end)
    } else if (char === '/' && regexMayStart(last)) {
      let end = at + 1
      for (let inClass = false; end < code.length && (inClass || code[end] !== '/'); end++) {
        if (code[end] === '\\') end++
        else if (code[end] === '[') inClass = true
        else if (code[end] === ']') inClass = false
      }
      end++
      while (/[a-z]/.test(code[end] ?? '')) end++
      push('regex', end)
    } else {
      if (inside && char === '{') depth++
      if (inside && char === '}' && depth-- === 0) return { tokens, end: at + 1 }
      push('mark', at + 1)
    }
  }
  return { tokens, end: at }
}

function regexMayStart(last: Token | undefined): boolean {
  if (!last) return true
  if (last.kind === 'name') return BEFORE_REGEX.has(last.value)
  return last.kind === 'mark' && !')]}'.includes(last.value)
}

/** The tokens of the first argument of a call, from the one after its `(`. */
function firstArgument(tokens: Token[], from: number): Token[] {
  let depth = 0
  let end = from
  for (; end < tokens.length; end++) {
    const { kind, value } = tokens[end] as Token
    if (kind !== 'mark') continue
    if ('([{'.includes(value)) depth++
    else if (')]}'.includes(value) && depth-- === 0) break
    else if (value === ',' && depth === 0) break
  }
  return tokens.slice(from, end)
}

/** The bracket that the token at `at` is directly in, `(`, `[` or `{`, or '' when it is in none. */
function enclosing(tokens: Token[], at: number): string {
  let depth = 0
  for (let back = at - 1; back >= 0; back--) {
    const { kind, value } = tokens[back] as Token
    if (kind !== 'mark') continue
    if (')]}'.includes(value)) depth++
    else if ('([{'.includes(value) && depth-- === 0) return value
  }
  return ''
}

/**
 * Whether the token at `at` is somewhere in what is given to a function that finds a program by its whole path, like
 * `systemProgram(join('a', 'b'))`, or that is told that path, like `takeProgram`, or in the list of the programs found
 * when the engine starts.
 */
function foundByPath(tokens: Token[], at: number): boolean {
  let depth = 0
  for (let back = at - 1; back >= 0; back--) {
    const { kind, value } = tokens[back] as Token
    if (kind !== 'mark') continue
    if (')]}'.includes(value)) depth++
    else if ('([{'.includes(value) && depth-- === 0) {
      depth = 0
      const before = tokens[back - 1]?.value ?? ''
      if (value === '(' && ['systemProgram', 'foundProgram', 'takeProgram', 'program'].includes(before)) return true
      if (value === '[' && before === '=' && tokens[back - 2]?.value === 'PROGRAMS') return true
    }
  }
  return false
}
