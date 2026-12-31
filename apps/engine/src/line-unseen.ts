import { basename, dirname, join, resolve } from 'node:path'
import { readSmall } from './databases.ts'
import { settingsFrom } from './git-settings.ts'
import { foldersIn, saysOf, statOf } from './line-names.ts'
import { callsOf } from './line-runs.ts'
import { realPath } from './platform.ts'
import { type Concern, concernsOf, NOT_READ, TOO_LONG, UNREADABLE, withFilesNow } from './policy.ts'
import { inLine } from './vecdo-bot-lines.ts'

// Why the policy cannot read a line, where neither the line nor a file that its reader is shown says so (line-files.ts):
// the policy stopped before the end, a script is nowhere, or something starts because the settings of a folder name it,
// like a hook, a helper or an alias of a repository, or the shell with which a package manager runs every script. A
// reader takes a git status for what it says, so a line with such a thing in it never counts as shown whole.
//
// Which settings do that the engine asks the policy itself, by one plain command of each kind in every folder where the
// line may work, however the line writes the program. Of hundreds of ordinary folders one has something of it.

/** A command for which the policy reads each hook of a repository, and what else its settings start at any git. */
const OF_GIT = [
  'git hook run applypatch-msg pre-applypatch post-applypatch pre-commit pre-merge-commit prepare-commit-msg',
  'commit-msg post-commit pre-rebase post-checkout post-merge pre-push pre-receive update proc-receive post-receive',
  'post-update reference-transaction push-to-checkout pre-auto-gc post-rewrite sendemail-validate fsmonitor-watchman',
  'post-index-change',
].join(' ')
/** The same for package managers, with a script that no project has: what counts is with which shell it would run. */
const OF_PACKAGES = ['npm run vecdo-none', 'pnpm -r run vecdo-none']
/** The files with the settings of package managers. */
const SETTINGS_OF_PACKAGES = ['.npmrc', '.yarnrc', 'pnpm-workspace.yaml']

/** A line as its reader gets it. */
export interface Given {
  line: string
  files: readonly { name: string; text: string }[]
  /** What the reader is told of files that the policy looked for and that are not there, each beginning with its name. */
  missing: readonly string[]
  /** The folders where a command of it may work, as far as they are known. */
  places: readonly string[]
  nameOf: (path: string) => string
  /** Whether it has taken the engine too long, which is told then: nothing more is looked for. */
  isLate: () => boolean
}

/** What the policy finds in the line, and which reasons of it nobody sees: each a sentence for the reader. */
export function unseenIn(found: readonly Concern[], { line, files, missing, places, nameOf, isLate }: Given): string[] {
  if (found.length === 0) return []
  const isCut = found.some(({ title }) => title === NOT_READ || title === TOO_LONG)
  const unseen = isCut ? ['The line itself: Vecdo stopped before its end'] : []
  const texts = [line, ...files.map(({ text }) => text)]
  const named = foldersIn(texts.join('\n'), places)
  if (!named.all) unseen.push('The line names too many folders to look at the settings of each')
  const { repositories, packages } = withSettings([...places, ...named.folders])
  const starting = [
    ...[...repositories].filter((folder) => !isLate() && (isUnreadIn(folder, [OF_GIT]) || hasLineAsAlias(folder))),
    ...[...packages].filter((folder) => !isLate() && isUnreadIn(folder, OF_PACKAGES)),
  ]
  for (const folder of starting) unseen.push(`${nameOf(folder) || 'The folder of the task'}: what its settings start`)

  const nowhere = missing.map((what) => ({ what, name: basename(what.slice(0, what.lastIndexOf(':'))) }))
  const shown = new Set(files.map(({ name }) => basename(name)))
  // What writes a script that is nowhere stands there too, or nobody knows what will be in it.
  const isNamedOnce = (name: string) => texts.reduce((sum, text) => sum + text.split(name).length - 1, 0) <= 1
  for (const rule of new Set(found.flatMap(({ title, rule = '' }) => (title === UNREADABLE ? [rule] : [])))) {
    if (isLate()) break
    const { says, name } = saysOf(outerOf(rule), { shown, places })
    if (says === 'program' && starting.length === 0 && places.some((folder) => isUnreadItself(folder, rule)))
      unseen.push(`${inLine(rule, 100)}: what its settings start`)
    if (says === 'nowhere' && isNamedOnce(basename(name)))
      unseen.push(nowhere.find((each) => each.name === basename(name))?.what ?? `${name}: it is not there now`)
    if (says === 'code')
      for (const each of nowhere) if (rule.includes(each.name) && isNamedOnce(each.name)) unseen.push(each.what)
  }
  return unseen
}

/** Whether the policy cannot read one of some commands where it stands alone in a folder. */
const isUnreadIn = (folder: string, commands: readonly string[]): boolean =>
  commands.some((line) => concernsOf(line, folder, folder).some(({ title }) => title === UNREADABLE))

/** The same of one that may run a script of a package.json: what cannot be read in that is followed there. */
function isUnreadItself(folder: string, line: string): boolean {
  if (!isUnreadIn(folder, [line])) return false
  const { scripts } = withFilesNow(() => concernsOf(line, folder, folder))
  return !scripts.some((each) => isUnreadIn(each.folder, [each.line]))
}

/** Whether a repository itself has an alias that is a line of the shell, which its name says to nobody. */
function hasLineAsAlias(repository: string): boolean {
  const dotGit = join(repository, '.git')
  const pointer = 'gitdir:'
  const said = statOf(dotGit)?.isFile() ? (readSmall(dotGit) ?? '') : null
  const own = said === null ? dotGit : resolve(repository, said.slice(said.indexOf(pointer) + pointer.length).trim())
  const common = resolve(own, readSmall(join(own, 'commondir'))?.trim() ?? '.')
  const { found, isWhole } = settingsFrom([join(common, 'config'), join(own, 'config.worktree')], readSmall)
  const settings = found.flatMap((file) => file.settings)
  return !isWhole || settings.some(([key, value]) => key.startsWith('alias.') && value.trim().startsWith('!'))
}

/** The command that a rule of the policy names: what it puts in, like $(date), comes before it. */
const outerOf = (rule: string): readonly string[] => callsOf(rule)?.at(-1)?.words ?? []

/** The repositories that folders are in, and the folders with settings of a package manager from them up. */
function withSettings(folders: readonly string[]): { repositories: Set<string>; packages: Set<string> } {
  const repositories = new Set<string>()
  const packages = new Set<string>()
  for (const start of new Set(folders.flatMap((folder) => [folder, realOf(folder)]))) {
    let isIn = false
    for (let at = start; ; at = dirname(at)) {
      if (!isIn && statOf(join(at, '.git'))) {
        repositories.add(at)
        isIn = true
      }
      if (SETTINGS_OF_PACKAGES.some((name) => statOf(join(at, name)))) packages.add(at)
      if (dirname(at) === at) break
    }
  }
  return { repositories, packages }
}

function realOf(folder: string): string {
  try {
    return realPath(folder)
  } catch {
    return folder // it is gone
  }
}
