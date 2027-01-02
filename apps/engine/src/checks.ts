import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { basename, join } from 'node:path'
import type { Check } from '@vecdo/protocol'
import { cleanEnv } from './agent-process.ts'
import { giveWay, givingWay } from './give-way.ts'
import { type Guard, gitEnv, gitProgram, program, unguardedGit } from './guard.ts'
import { Unreached } from './missing-service.ts'
import { readOwn } from './own-files.ts'
import { gitAsksNobody, inShell, isWindows, killTree } from './platform.ts'
import { execFile, spawn } from './processes.ts'
import { noteStartFailure, shellStart } from './windows-helper.ts'

/** What a failed check printed last. Enough for the error, not the whole log. */
const OUTPUT_LENGTH = 6_000
const TIMEOUT_MS = 20 * 60_000
const KILL_AFTER_MS = 3_000
/** How long Docker may take to remove a container of the CI that was stopped. */
const STOP_CONTAINER_MS = 30_000
/** How long the rest of the output may take after the check has ended. */
const AFTER_EXIT_MS = 1_000

/** Folders of tests and snapshots, and of CI. */
const CHECKING_FOLDER =
  /(^|\/)(tests?|__tests__|__snapshots__|specs?|e2e|cypress|\.github\/workflows|\.circleci|\.buildkite)\//
/** Tests by their names. */
const TEST_NAME = new RegExp(
  `^(${[
    '.+\\.(test|spec)\\.[^/]+',
    '.+_(test|spec)\\.(go|py|rb|exs?)',
    'test_.+\\.py',
    '.+Tests?\\.(java|kt|swift|cs)',
    'conftest\\.py',
  ].join('|')})$`,
)
/** The settings of test runners, linters, type checkers and CI by their names. */
const SETTINGS_NAME = new RegExp(
  `^(${[
    '(vitest|jest|playwright|cypress|ava)\\.(config|workspace)\\.[^/]+',
    'karma\\.conf\\.[^/]+',
    '\\.mocharc(\\.[^/]+)?',
    'biome\\.jsonc?',
    '\\.eslintrc(\\.[^/]+)?',
    'eslint\\.config\\.[^/]+',
    '\\.(eslint|prettier|stylelint)ignore',
    'tsconfig(\\.[^/]+)?\\.json',
    'pyproject\\.toml',
    'setup\\.cfg',
    'tox\\.ini',
    'pytest\\.ini',
    '\\.coveragerc',
    'mypy\\.ini',
    '\\.flake8',
    '\\.?ruff\\.toml',
    'Makefile',
    'justfile',
    'Taskfile\\.ya?ml',
    'turbo\\.json',
    '\\.golangci\\.ya?ml',
    'phpunit\\.xml(\\.dist)?',
    '\\.rspec',
    '\\.rubocop\\.yml',
    '\\.gitlab-ci\\.yml',
    'azure-pipelines\\.yml',
    'Jenkinsfile',
    '\\.pre-commit-config\\.yaml',
    'lefthook\\.ya?ml',
  ].join('|')})$`,
)

/**
 * Whether a file says what is tested or how a change is checked: a test, a snapshot, or the settings of a test runner,
 * linter, type checker or CI. Checks that pass say less when such a file has changed. `package.json` counts only with
 * its scripts, see `scriptsOf`.
 */
export const isChecking = (path: string) =>
  CHECKING_FOLDER.test(path) || TEST_NAME.test(basename(path)) || isCheckSetting(path)

/** Whether a file is the settings of a test runner, linter, type checker or CI, by its name. */
export const isCheckSetting = (path: string) => SETTINGS_NAME.test(basename(path))

/** The scripts of a `package.json`, to tell whether they have changed. A file that cannot be read differs from all. */
export function scriptsOf(text: string | null): string {
  if (text === null) return 'none'
  try {
    return JSON.stringify(JSON.parse(text)?.scripts ?? null)
  } catch {
    return `unreadable ${text}`
  }
}

/** `npm init` writes this as the test of a project that has none. */
const NO_TEST = /no test specified/

/** The files by which the checks of a project are found, as they are in a folder or in a commit. */
export interface Place {
  has: (name: string) => boolean
  /** Empty for one that is not there or cannot be read. */
  text: (name: string) => string
}
const inFolder = (root: string): Place => ({
  has: (name) => existsSync(join(root, name)),
  text: (name) => read(join(root, name)),
})
/** All that `detectChecks` looks at. */
export const DETECTED_BY = [
  ...['package.json', 'pnpm-lock.yaml', 'yarn.lock', 'bun.lock', 'bun.lockb'],
  ...['Cargo.toml', 'go.mod', 'Makefile'],
]

/**
 * The checks a project seems to have: the scripts of `package.json`, or the usual commands of Rust, Go and make. A script
 * "check" usually runs the others, so it runs alone. Empty when nothing is recognized.
 */
export const detectChecks = (root: string): Check[] => detectChecksIn(inFolder(root))

export function detectChecksIn(place: Place): Check[] {
  const scripts = packageScripts(place)
  if (scripts) {
    const run = runScript(place)
    const has = (name: string) => typeof scripts[name] === 'string' && !NO_TEST.test(scripts[name])
    if (has('check')) return [{ name: 'check', command: `${run} check` }]
    const types = ['typecheck', 'type-check', 'types'].find(has)
    return ['lint', types, 'test', 'build']
      .filter((name): name is string => name !== undefined && has(name))
      .map((name) => ({ name, command: `${run} ${name}` }))
  }
  if (place.has('Cargo.toml')) return [{ name: 'test', command: 'cargo test' }]
  if (place.has('go.mod')) {
    return [
      { name: 'vet', command: 'go vet ./...' },
      { name: 'test', command: 'go test ./...' },
    ]
  }
  const make = place.text('Makefile')
  const target = ['check', 'test'].find((name) => new RegExp(`^${name}:`, 'm').test(make))
  return target ? [{ name: target, command: `make ${target}` }] : []
}

/** What has to run before the checks can run at all: the packages of a workspace that has none yet. */
export function setupFor(root: string): Check | null {
  if (!packageScripts(inFolder(root)) || existsSync(join(root, 'node_modules'))) return null
  const manager = packageManager(inFolder(root))
  const install = {
    pnpm: 'pnpm install --frozen-lockfile',
    yarn: 'yarn install --frozen-lockfile',
    bun: 'bun install --frozen-lockfile',
    npm: existsSync(join(root, 'package-lock.json')) ? 'npm ci' : 'npm install',
  }[manager]
  return { name: 'install', command: install }
}

export interface CheckResult {
  ok: boolean
  seconds: number
  output: string
  /** What it says that it could not reach on this computer. Not of one in a container, for which that is another place. */
  unreached?: Unreached
}

/**
 * Runs a check in the data guard, because an agent may have changed what it runs, or without it in a project with Full
 * access, where `guard` leaves the command as it is. Ends early when `signal` aborts, and after 20 minutes. `marks`: by
 * which Vecdo knows what it left running (program-marks.ts).
 */
export function runCheck(
  command: string,
  cwd: string,
  guard: Guard,
  writable: string[],
  signal: AbortSignal,
  { timeoutMs = TIMEOUT_MS, marks = {} }: { timeoutMs?: number; marks?: Record<string, string> } = {},
): Promise<CheckResult> {
  const started = Date.now()
  const shell = shellStart(guard(inShell(command), writable))
  const [file = '', ...args] = givingWay(shell.command)
  // Tools run once and without questions when they see CI.
  const env = { ...cleanEnv({ ...gitAsksNobody(), ...marks }), CI: '1', FORCE_COLOR: '0', NO_COLOR: '1' }
  const child = spawn(file, args, {
    cwd,
    env,
    detached: !isWindows,
    ...shell.options,
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  giveWay(child.pid)
  let output = ''
  const unreached = new Unreached()
  const keep = (data: Buffer) => {
    output = (output + data).slice(-OUTPUT_LENGTH)
    unreached.add(data)
  }
  child.stdout.on('data', keep)
  child.stderr.on('data', (data: Buffer) => {
    keep(data)
    noteStartFailure(String(data)) // for the diagnostics, when Windows did not start a program
  })
  // The whole group, so that nothing the check started keeps running.
  const kill = () => {
    for (const [signalName, after] of [
      ['SIGTERM', 0],
      ['SIGKILL', KILL_AFTER_MS],
    ] as const) {
      setTimeout(() => {
        killTree(child, signalName)
      }, after).unref()
    }
  }
  let why = ''
  const timer = setTimeout(() => {
    why = `\nStopped after ${timeoutMs / 60_000} minutes.`
    kill()
  }, timeoutMs)
  const onAbort = () => {
    why = '\nStopped.'
    kill()
  }
  signal.addEventListener('abort', onAbort, { once: true })
  if (signal.aborted) onAbort()
  return new Promise((resolve) => {
    let ended = false
    const end = (ok: boolean, more = '') => {
      if (ended) return
      ended = true
      clearTimeout(timer)
      signal.removeEventListener('abort', onAbort)
      const seconds = Math.round((Date.now() - started) / 100) / 10
      resolve({ ok, seconds, output: `${output}${more}${why}`.trim().slice(-OUTPUT_LENGTH), unreached })
    }
    child.on('error', (error) => end(false, `\n${error.message}`))
    child.on('exit', (code) => {
      // What it left running, like a server, would keep the output open, and is not wanted anyway.
      kill()
      setTimeout(() => end(code === 0 && !why), AFTER_EXIT_MS).unref()
      child.on('close', () => end(code === 0 && !why))
    })
  })
}

function packageScripts(place: Place): Record<string, string> | null {
  try {
    const json = JSON.parse(place.text('package.json'))
    return json && typeof json === 'object' ? (json.scripts ?? {}) : null
  } catch {
    return null // no package.json, or one that cannot be read
  }
}

function packageManager(place: Place): 'pnpm' | 'yarn' | 'bun' | 'npm' {
  if (place.has('pnpm-lock.yaml')) return 'pnpm'
  if (place.has('yarn.lock')) return 'yarn'
  if (place.has('bun.lock') || place.has('bun.lockb')) return 'bun'
  return 'npm'
}

function runScript(place: Place): string {
  return { pnpm: 'pnpm run', yarn: 'yarn run', bun: 'bun run', npm: 'npm run' }[packageManager(place)]
}

/** Never through a link that the agent put in the workspace, and never waiting for a pipe. */
function read(file: string): string {
  try {
    return readOwn(file)
  } catch {
    return ''
  }
}

/**
 * Runs a command of the CI of a project in a Linux container that the engine starts itself, outside the data guard,
 * which gives Docker to nothing else but through the filter of a task (docker-filter.ts): the files of exactly the
 * commit `sha` go into the container as a copy, and no folder of this computer is mounted in it, so nothing in it can
 * change a file here. A stop or the time limit removes the container. Needs Docker, and an image with a shell, like
 * node:26.
 */
export function runInContainer({
  repository,
  sha,
  image,
  command,
  signal,
  timeoutMs = TIMEOUT_MS,
}: {
  repository: string
  sha: string
  image: string
  command: string
  signal: AbortSignal
  timeoutMs?: number
}): Promise<CheckResult> {
  const started = Date.now()
  const name = `vecdo-ci-${randomUUID()}`
  const env = cleanEnv({ NO_COLOR: '1' })
  // The copy: only what the commit has, without .git and without what git ignores.
  const archive = spawn(gitProgram(), [...unguardedGit(repository), 'archive', '--format=tar', sha], {
    env: gitEnv(env),
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  const docker = spawn(
    program('docker'),
    [
      ...['run', '--rm', '--interactive', '--init', '--name', name, '--security-opt', 'no-new-privileges'],
      ...['--env', 'CI=1', '--env', 'NO_COLOR=1', image],
      ...['sh', '-ec', 'mkdir -p /work && cd /work && tar -xf - && exec sh -c "$1"', 'vecdo-ci', command],
    ],
    { env, stdio: ['pipe', 'pipe', 'pipe'] },
  )
  let output = ''
  const keep = (data: Buffer) => {
    output = (output + data).slice(-OUTPUT_LENGTH)
  }
  docker.stdout.on('data', keep)
  docker.stderr.on('data', keep)
  archive.stderr.on('data', keep)
  archive.stdout.pipe(docker.stdin)
  // A container that the client left goes too.
  docker.stdin.on('error', () => {})
  const stop = () => {
    archive.kill('SIGKILL')
    docker.kill('SIGTERM')
    execFile(program('docker'), ['rm', '--force', name], { env, timeout: STOP_CONTAINER_MS }, () => {})
  }
  let why = ''
  const timer = setTimeout(() => {
    why = `\nStopped after ${timeoutMs / 60_000} minutes.`
    stop()
  }, timeoutMs)
  const onAbort = () => {
    why = '\nStopped.'
    stop()
  }
  signal.addEventListener('abort', onAbort, { once: true })
  if (signal.aborted) onAbort()
  let copied: boolean | null = null
  archive.on('exit', (code) => {
    copied = code === 0
  })
  archive.on('error', (error) => {
    copied = false
    keep(Buffer.from(`\n${error.message}`))
  })
  return new Promise((resolve) => {
    let ended = false
    const end = (ok: boolean, more = '') => {
      if (ended) return
      ended = true
      clearTimeout(timer)
      signal.removeEventListener('abort', onAbort)
      const seconds = Math.round((Date.now() - started) / 100) / 10
      resolve({ ok, seconds, output: `${output}${more}${why}`.trim().slice(-OUTPUT_LENGTH) })
    }
    docker.on('error', (error) => end(false, `\n${error.message}`))
    docker.on('close', (code) => end(code === 0 && copied !== false && !why))
  })
}

/** Whether Docker runs on this computer, which a CI in a container needs. */
export function dockerRuns(): Promise<boolean> {
  return new Promise((resolve) => {
    execFile(
      program('docker'),
      ['info', '--format', '{{.ServerVersion}}'],
      { timeout: 20_000, env: cleanEnv({}) },
      (error) => resolve(error === null),
    )
  })
}
