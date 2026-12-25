import { posix } from 'node:path'
import type { Check } from '@vecdo/protocol'
import { isChecking, isCheckSetting } from './checks.ts'
import type { Files } from './goes-live.ts'

// What a pull request changes of what its checks run, beside the workflows (`changesItsChecks`). A green check says
// nothing where the pull request made "test" run `true`, left files out in the settings of the linter, or emptied the
// script that the CI starts. So such a merge is never made without the user (own-merges.ts).
//
// Tests themselves are changed by most work, so they do not count here: the review is told which of them changed. Nor is
// a script seen that only another script runs.

/** Settings by which a package manager or a language decides what a check runs, beside those that `checks.ts` knows. */
const RUNS_CHECKS =
  /(^|\/)(\.npmrc|\.yarnrc(\.yml)?|bunfig\.toml|pnpm-workspace\.yaml|lerna\.json|nx\.json|\.cargo\/config(\.toml)?)$/
/** With one of these in its folder, a project without a `package.json` has other checks (`detectChecks`). */
const KIND_OF_PROJECT = new Set(['Cargo.toml', 'go.mod'])
/** Packages in these are examples or of others, and no check runs their scripts. */
const EXAMPLES = /(^|\/)(node_modules|vendor|fixtures|examples?|templates?)\//

const WORKFLOW = /^\.github\/.+\.ya?ml$/
const SCRIPT = /\.(sh|bash|zsh|ps1|[cm]?[jt]s|py|rb|pl|php)$/
const INTERPRETER = /^(node|deno|bun|tsx|ts-node|bash|sh|zsh|pwsh|powershell|python[\d.]*|ruby|perl|php|run|source|\.)$/
/** Scripts of a package that a check may be, also with `pre` and `post`, or a part like "test:unit". */
const CHECK_SCRIPT = /^(pre|post)?(check|lint|type|test|build|verify|validate|format|ci)/i
/** The settings of tools that a `package.json` may have itself. */
const OWN_SETTINGS = ['scripts', 'jest', 'vitest', 'mocha', 'ava', 'c8', 'nyc', 'eslintConfig', 'eslintIgnore', 'pnpm']

/** The part of a `package.json` that says what its checks run. One that cannot be read differs from all others. */
function settingsOf(text: string | null): string {
  try {
    const all = JSON.parse(text ?? '{}')
    return JSON.stringify(OWN_SETTINGS.map((name) => all[name] ?? null))
  } catch {
    return `unreadable ${text}`
  }
}

/** The files that a text of commands starts as programs, as it names them: `node scripts/a.mjs`, `./check.sh`. */
export function startsIn(text: string): string[] {
  return text.split(/\n|&&|\|\||[;|&(){}]/).flatMap((command) => {
    const words = command
      .replace(/^\s*(-\s+)?(run:\s*)?[|>]?/, '')
      .split(/[\s"'`,[\]]+/)
      .filter((word) => word !== '' && !word.startsWith('-') && !/^\w+=/.test(word))
    return words.filter(
      (word, n) => (n === 0 || word.startsWith('./') || INTERPRETER.test(words[n - 1] ?? '')) && /[./]/.test(word),
    )
  })
}

/**
 * A file by which a pull request changes what its checks run, since it `parted` from the main branch. `null`: none.
 * `checks`: those that the user set for the project. `textAt` reads a file of one of both, as GitHub has it.
 */
export async function weakensChecks({
  parted,
  head,
  checks,
  textAt,
}: {
  parted: Files
  head: Files
  checks: readonly Check[]
  textAt: (path: string, side: 'parted' | 'head') => Promise<string>
}): Promise<string | null> {
  const changed = [...new Set([...parted.keys(), ...head.keys()])].filter(
    (path) => parted.get(path) !== head.get(path) && !EXAMPLES.test(path),
  )
  const setting = changed.find(
    (path) =>
      isCheckSetting(path) ||
      RUNS_CHECKS.test(path) ||
      (KIND_OF_PROJECT.has(path) && parted.has(path) !== head.has(path)),
  )
  if (setting) return setting

  const textOf = async (path: string, side: 'parted' | 'head') =>
    (side === 'head' ? head : parted).has(path) ? textAt(path, side) : null
  for (const path of changed) {
    if (posix.basename(path) !== 'package.json') continue
    const [before, after] = await Promise.all([textOf(path, 'parted'), textOf(path, 'head')])
    if (settingsOf(before) !== settingsOf(after)) return path
  }

  // Most work changes files that could be scripts. Whether one is what a check starts is said by the user's checks, the
  // workflows, the root and the packages that it is in.
  const scripts = changed.filter(
    (path) => parted.has(path) && !isChecking(path) && (SCRIPT.test(path) || !posix.basename(path).includes('.')),
  )
  if (scripts.length === 0) return null
  const started = new Set<string>()
  const add = (text: string, folder: string) => {
    for (const file of startsIn(text)) started.add(posix.join(folder, file))
  }
  for (const { command } of checks) add(command, '.')
  const isAround = (path: string) => {
    const folder = posix.dirname(path)
    return (
      posix.basename(path) === 'package.json' && (folder === '.' || scripts.some((one) => one.startsWith(`${folder}/`)))
    )
  }
  for (const path of parted.keys()) {
    if (WORKFLOW.test(path)) add(await textAt(path, 'parted'), '.')
    if (!isAround(path)) continue
    const all = (JSON.parse(await textAt(path, 'parted'))?.scripts ?? {}) as Record<string, unknown>
    for (const [name, command] of Object.entries(all))
      if (CHECK_SCRIPT.test(name) && typeof command === 'string') add(command, posix.dirname(path))
  }
  return scripts.find((path) => started.has(path)) ?? null
}
