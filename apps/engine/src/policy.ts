import { type Dirent, existsSync, lstatSync, readdirSync, readlinkSync, type Stats, statSync } from 'node:fs'
import { homedir, tmpdir, userInfo } from 'node:os'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import type { DecisionCategory, Way } from '@vecdo/protocol'
import { bareAwk } from './awk-code.ts'
import { begunByPython, begunByScript, isStarter, isPlain as saysNoCode } from './code-starts.ts'
import { mayRunWhatComes } from './comes-in.ts'
import {
  builtImage,
  type Client,
  changesEngine,
  changesEnv,
  changesEnvIn,
  clientIn,
  clientInside,
  clientWhere,
  composeStart,
  DATABASE_IMAGES,
  dockerGlobals,
  engineWhere,
  type Inside,
  type NamedDatabase,
  opensTunnel,
  readSmall,
  remakeOf,
  shown,
  staysInside,
  toolWhere,
  type Where,
  WRAPPERS,
  withoutWrappers,
  wordsShown,
} from './databases.ts'
import {
  asDropping,
  type DatabaseAt,
  type Reached,
  reachedByClient,
  type Taken,
  takenByClient,
  takenByTool,
} from './databases-taken.ts'
import { isEnvFile } from './env-files.ts'
import { blobId, gitObjects, treeEntries } from './git-objects.ts'
import { gitSettings, hooksInSettings, pathInSettings, settingsFrom } from './git-settings.ts'
import { givenTo } from './given-to.ts'
import { programFolders } from './guard.ts'
import { leavesClients } from './in-container.ts'
import { hasOne, isOf, lettersOf, NAME, placesWith, setOf, wordsIn } from './letters.ts'
import { elementsIn } from './line-runs.ts'
import { mayBecomeMore } from './line-starts.ts'
import { comesInto, askedThere as sshIn } from './line-there.ts'
import { secretsOf } from './masking.ts'
import { onlyEdits as onlyEditsFiles, onlyReads } from './only-edits.ts'
import { onlyLookedFor, onlyShown, readsOf, textsShown } from './only-shown.ts'
import { askedOfSsh, isGitServer, isHost } from './over-ssh.ts'
import {
  type Done,
  dockerDeletes,
  doneThere,
  doneWith,
  type Input,
  inputsHere,
  isDataFile,
  isDataName,
  isForData,
  mayRead,
  type ValuesHere,
  waysHere,
} from './over-there.ts'
import { readItself } from './own-files.ts'
import { isLater, type Part } from './parts.ts'
import { isInside as isWithin, realPath, SYSTEM_FOLDERS as SYSTEM_PLACES, withDrive } from './platform.ts'
import { isRefName, type Push, pushWords, type Spec, type WrittenRef } from './pushes.ts'
import { type GitFolders, writtenBy } from './refs.ts'
import { isHarmless } from './repository-settings.ts'
import { type Beginning, SaidIn } from './said-in-line.ts'
import { holdsSecrets, namesSecret, ROOT_CERTIFICATES, saysSecret, secretWords, USES_KEYS } from './secret-paths.ts'
import { codeOfSed, ranBySed } from './sed-code.ts'
import {
  AS_TEXT,
  ASSIGNMENT,
  type Call,
  callsIn,
  cmdLine,
  type Dialect,
  HOME_WORD,
  isScriptName,
  powerShellRuns,
  programOf,
  SHELLS,
  type ShellText,
  shellRuns,
  spacedOut,
  ownWords as wordsWithoutFiles,
} from './shell.ts'
import { behindPerl, namedByOptions, PASSED, variableAt } from './shell-words.ts'
import { isHarmlessName, kubectlWords, showsAlways, showsWith, UNKNOWN } from './shows-only.ts'
import { perlShows, perlStartsNothing } from './shows-perl.ts'
import { clientEffect, clientEscapes, DESTROYS_DATA, type Fill, isUnseen } from './sql.ts'
import { knowsHost } from './ssh-hosts.ts'
import { notesOf, temporaryOf } from './temporaries.ts'
import {
  keptForLater,
  REGISTERED,
  registersStart,
  startsByPlace,
  startsSomewhere,
  type Written,
} from './windows-later.ts'

/** Why the user is asked before a command runs. */
export interface Concern {
  category: Exclude<DecisionCategory, 'question'>
  title: string
  /**
   * What "Always allow in this project" allows from then on: a kind of action, like `gh pr merge` for every pull request,
   * or else this command, without the rest of its line.
   */
  rule?: string
  /** The task's own branch or its pull request, which can be undone: asked only when the user wants that. */
  own?: true
  /**
   * A push that Vecdo can tell reaches neither the main branch of its server, nor a branch that releases or goes live,
   * nor a tag. What the user allows again and again is learned of these alone (`learned.ts`).
   */
  apart?: true
  /**
   * Data on this computer that the project can make again, like a database on localhost or in a container of Docker: not
   * asked, as the owner decided on 2026-12-10, but told in the chat with this text, what goes and how to make it again.
   */
  told?: string
  /**
   * Only that Vecdo cannot read a script or a program first, and nothing that it can read says more: nothing comes in
   * from elsewhere to run, and no word of the line is something that is asked. The data guard holds it all the same, so
   * there it goes without a question and is told at the end of the turn, and with Full access it is asked once for the
   * task, as the owner decided on 2026-12-23, until the user wants to be asked (`askBefore.unread`).
   */
  unread?: true
  /**
   * Why what Vecdo cannot read is asked every time all the same, instead of `unread`: with full permission it counts what
   * that may do, and not only that Vecdo cannot read it (`full-permission.ts`).
   */
  still?: Still
  /** It runs later, outside every guard, like a job of cron or what a terminal of the user starts with. */
  later?: true
  /** It agrees with something as the user, like a review that approves a pull request, or may, as a variable says it. */
  approves?: true
  /** The shell puts something in its words when it runs, so that its `rule` does not say all of what it does. */
  varies?: true
  /**
   * The command that it is about, with all of its words, and the texts in which that stands: the line, and in it a script
   * or another line that it runs, and so on. Who reads only the line does not see these (`ranIn` in step-names.ts).
   * `dialects`: of each text the shell that reads it, where one of them is not sh.
   */
  itself?: { command: string; texts: readonly string[]; dialects?: readonly Dialect[] }
  /**
   * What the command takes away, exactly as its own words name it, so that the engine can keep it first
   * (`Backups.keep`): only of a command that stands alone in its line, with nothing in it that Vecdo cannot tell.
   */
  goes?: Goes
  /** It would have said what goes, but its line does more than this one command, so what is there when it runs is open. */
  notAlone?: true
  /** Why nothing of it is ever kept first, where the command itself says so, like a push over the main branch. */
  never?: string
  /**
   * A copy to another computer that writes over nothing there: a new file with data, in a place for copies of a computer
   * that the ssh of the user knows, by a line in which `set -C` keeps each file that is there (`over-there.ts`).
   */
  adds?: true
  /** How the same can be done so that Vecdo can tell more of it, and it may need nobody (`wayWords`). */
  way?: Way
  /**
   * It says no more than that Vecdo cannot tell which files go, in whose repository git works, or whether a line for
   * another computer only looks there: nothing that it knows of that is the user's, and all that it may be stands in the
   * line (said-in-line.ts, changes-there.ts). So whoever reads all of the line may tell it in its place (line-fates.ts).
   */
  untold?: true
  /**
   * The one file that it sends to another computer (`oneFileOf`), by its whole path and alone in its line. That way is only
   * the better one then: nothing is hidden in it as it stands, so the own words of the user may ask for it too (`permit`
   * in decisions.ts).
   */
  sends?: string
  /**
   * Where a push that is no push of the task's own branch goes, and what it writes there, for who compares that with the
   * words of the user (their-pushes.ts). It lets nothing go by itself.
   */
  pushes?: Push
  /**
   * What the answer brings about, in exact words, where those of its category would be wrong, like what deleting
   * stashed changes or a worktree loses.
   */
  consequence?: string
  /** The same for a phone of the user, where `consequence` says where a folder is on the computer (phone-view.ts). */
  onPhone?: string
  /**
   * `git worktree remove` of the worktree `target`, from `folder`, which Vecdo looks at before it asks
   * (`worktree-removal.ts`): one that loses nothing is only told.
   */
  worktree?: { folder: string; target: string; force: boolean }
}

/**
 * What a line shows of what Vecdo cannot read in it. `comes`: something comes in from elsewhere, or is decoded from what
 * nobody can read, and may be what runs. `live`: it names a database elsewhere or an environment that people use. `says`:
 * what its own words say that is asked, which it may run. `null`: they say that something of it is asked, but not what,
 * like git $(echo push), or they are too many to read, or take too long.
 */
export interface Still {
  comes?: true
  live?: true
  says?: readonly Concern[] | null
}

/**
 * What a command takes away, as the engine keeps it before the command runs. `files`: these paths, with what it makes
 * besides, so that an Undo takes that away again (`made`), and `anywhere` on this computer, where the user asked for it
 * in their own words (copies.ts), and else only in the folders of the project. `branches`: the
 * commits of `names`, which are deleted or put elsewhere, with `renamed`, which only loses its name, and of `refs`,
 * which git is told by their full names, like refs/tmp/x. `stash`: entries of the stash. `worktree`: the folder of a
 * worktree. `push`: what `branches` are on the server `remote`, which a forced push replaces or `deletes` removes; `null`
 * for the remote or the branch that git itself takes for the branch it is on. `database`: one database of this computer.
 */
export type Goes =
  | { kind: 'files'; paths: string[]; made?: string[]; anywhere?: true }
  | { kind: 'branches'; folder: string; names: string[]; renamed?: string; refs?: string[] }
  | { kind: 'stash'; folder: string; entries: number[] | 'all' }
  | { kind: 'worktree'; folder: string; path: string }
  | { kind: 'push'; folder: string; remote: string | null; branches: string[] | null; deletes: boolean }
  | { kind: 'database'; at: DatabaseAt }

/** Scripts call scripts. Deeper than this is not followed. */
const MAX_DEPTH = 6

/**
 * Looks for things that cannot be undone or leave this computer: pushing, publishing, deploying, deleting data or git
 * history. Everything else an agent does in its workspace needs no permission.
 *
 * Agents are told to ask as well. This catches what they forget, it does not stop someone who hides a command.
 * `workspace` is the folder of the task, or all its folders with its own first, when it changes other repositories too.
 * `folder` is where the command starts, when that is not the task's own folder. `computer`: what is asked outside the
 * folders of the task, see `Outside`.
 */
export function concernOf(
  command: string,
  workspace: string | readonly string[],
  folder?: string,
  computer: Outside = false,
): Concern | null {
  return concernsOf(command, workspace, folder, 0, computer)[0] ?? null
}

/**
 * Whether a reviewer or the Decider, which may only look, may run a command: one without a concern that reaches no
 * other computer, as the review of #167 asked, so also not ssh or kubectl exec that only read.
 */
export function forReadOnlyTurns(command: string, cwd: string, folder?: string, dialect: Dialect = 'sh'): boolean {
  return (
    concernsOf(command, cwd, folder, 0, false, dialect).length === 0 &&
    !reachesOtherComputers(command, folder ?? cwd, 0, dialect)
  )
}

/** Programs that only take away what their words name. */
const ONLY_TAKES = new Set(['rm', 'rmdir', 'unlink'])
/** The same of git: these start no other program, but the hooks and what the settings of the repository name. */
const GIT_ONLY_TAKES = new Set(['branch', 'stash'])

/**
 * Whether a line of sh starts nothing but the one program of the system that takes away what Vecdo keeps first (`goes`):
 * only then does an Undo take back all that it does, where no data guard holds it. By a list of what is known, so what is
 * not known starts more: a program by a path or with variables of the line, git where a hook or a setting of the
 * repository runs something, and a path or a repository on the way through a folder of the task, where its agent can put
 * another one in the place of the one that was kept. Gives the folder in which that program works, `null` for all else.
 */
export function onlyTakes(command: string, workspace: readonly string[]): string | null {
  if (judging !== null || command.length > MAX_LINE) return null
  const place = { workspace, folder: workspace[0] ?? '', computer: 'full', dialect: 'sh', line: command } as const
  try {
    const placed = placedIn(callsOf(command, 'sh'), place)
    const isPlain = placed.every(
      ({ call, also }) => !also?.length && !call.inputs?.length && !call.outputs?.length && !call.stdin && !call.piped,
    )
    const [only, another] = placed.filter(({ call }) => call.words[0] !== 'cd')
    if (!isPlain || !only || another) return null
    return withCalls(placed, (each) => each(only.call, () => onlyTakesHere(only)))
  } catch {
    return null
  }
}

function onlyTakesHere({ call, at }: Placed): string | null {
  if (at.unsure || at.fed !== undefined) return null
  const program = (call.words[0] ?? '').replace(/^\/(usr\/)?bin\//, '')
  const args = call.words.slice(1)
  const own = ownPlaces(at)
  const isTheirs = (path: string) => {
    for (let up = path; ; up = dirname(up)) {
      if (own.some((folder) => isInside(up, folder) || `${up}${sep}`.startsWith(`${folder}${sep}`))) return true
      if (up === dirname(up)) return false
    }
  }
  if (ONLY_TAKES.has(program))
    return operands(args).every(
      (word) =>
        plainPath(word, at) && !isTheirs(placeOf(word, at)) && !(GOES_IN.test(word) && isLink(placeOf(word, at))),
    )
      ? at.folder
      : null
  if (program !== 'git') return null
  const { at: there, command } = gitParts(args, at)
  if (!GIT_ONLY_TAKES.has(command) || there.unsure) return null
  if (!at.workspace.includes(there.folder) && isTheirs(there.folder)) return null
  if (gitCommands(args, at, {}).length > 0 || gitHookScripts(args, at).length > 0) return null
  // Nor where the settings of git define a hook of any kind, or are in part in a file that its agent can write.
  const repository = gitFolders(there.folder)
  if (!repository || hooksInSettings(there.folder).length > 0) return null
  const closed = [join(repository.common, 'config'), join(repository.gitDir, 'config.worktree')]
  const open = gitConfigFiles(there.folder).filter(({ file }) => !closed.includes(file))
  const isOpen = open.some(({ file, place }) => [file, place, real(place)].some(isTheirs))
  return isOpen ? null : there.folder
}

/**
 * The name of a program as the system finds it: PowerShell and cmd, and the file systems of macOS and Windows, do not
 * tell capitals from small letters, so SECURITY is security there, as the re-review of the freedom fixes found.
 */
function nameOfProgram(path: string, dialect: Dialect): string {
  const name = programOf(path)
  return dialect !== 'sh' || process.platform === 'darwin' || process.platform === 'win32' ? name.toLowerCase() : name
}

/** The options of Start-Process that take a value, besides -FilePath and -ArgumentList, with their other names. */
const START_PROCESS_VALUED = [
  'verb',
  'workingdirectory',
  'windowstyle',
  'redirectstandardinput',
  'redirectstandardoutput',
  'redirectstandarderror',
  'rsi',
  'rso',
  'rse',
  'credential',
  'environment',
]
/** Its options that take none. */
const START_PROCESS_SWITCHES = ['wait', 'nonewwindow', 'nnw', 'passthru', 'usenewenvironment', 'loaduserprofile', 'lup']

/** The files that run when Windows opens them. */
const OPENED_RUNS = /\.(exe|com|scr|cmd|bat|msi|vbs|vbe|jse?|wsf|hta|(ba|z)?sh)$/i

/** The calls of a command line, with what a launcher runs in its place, see `launchedBy`. */
function callsOf(command: string, dialect: Dialect): Call[] {
  return callsIn(command, dialect).flatMap((call) => launchedBy(call, dialect))
}

/**
 * The words of the command that a program of Windows runs by an argument of its own: forfiles for each file of a folder,
 * whose names, like @path, stand for all that is in it, and wmic process call create.
 */
function namedIn(name: 'forfiles' | 'wmic', args: string[]): string[] {
  const place = (word: RegExp) => args.findIndex((arg) => word.test(arg))
  const [runs, folder] = [place(name === 'wmic' ? /^create$/i : /^[/-]c$/i), place(/^[/-]p$/i)]
  if (runs < 0) return []
  const each = `"${(folder < 0 ? '.' : (args[folder + 1] ?? '')).replace(/[\\/]+$/, '')}\\*"`
  // All that comes after it, as cmd /c gives its words without the quotes that they had.
  const line = args.slice(runs + 1).join(' ')
  return line
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => (name === 'forfiles' ? word.replace(/"?@(?:path|file|relpath|fname)"?/gi, () => each) : word))
}

/**
 * The calls that a launcher of cmd or PowerShell runs, in its place: call, start, if and else of cmd, and Start-Process,
 * which ran what they name without a question before, also for reviewers, as found after the re-review of cc88d93.
 * Where Vecdo cannot tell a title, a condition or the value of an option from the program, like start "x" git push of
 * cmd, which shows x as a title, each way counts. Arguments that Vecdo cannot read, like @(…) or $args, run like
 * Invoke-Expression of what a command prints: asked.
 */
function launchedBy(call: Call, dialect: Dialect, depth = 0): Call[] {
  if (dialect === 'sh' || depth > MAX_DEPTH) return [call]
  const words = dialect === 'cmd' ? spacedOut(call.words) : call.words
  if (words.join('\0') !== call.words.join('\0')) call = { ...call, words }
  const [first = '', ...rest] = words
  const name = nameOfProgram(first, dialect)
  let from = call.from
  const as = (words: string[], run = call): Call[] =>
    words.length > 0 ? launchedBy({ ...run, words, ...(from === undefined ? {} : { from }) }, dialect, depth + 1) : []
  // A program of its own, so that the line stays where it is wherever that goes.
  const own: Call = { ...call, part: { within: call.part ?? null, runs: 'maybe' } }
  if (name === 'conhost') return as(rest, own)
  if (name === 'forfiles' || name === 'wmic') return [call, ...as(namedIn(name, rest), own)]
  // What Windows opens: a program or a script of cmd runs then, while other files open in their app.
  if (name === 'invoke-item' || name === 'ii' || name === 'explorer') {
    const opened = rest.filter((word) => OPENED_RUNS.test(word))
    return opened.length > 0 ? opened.flatMap((word) => as([word])) : [call]
  }
  // Every rest of the words as a call of its own, not followed further, so that a long line stays fast: a launcher in it
  // is judged by the rests after it too.
  const eachWay = (words: string[]): Call[] => words.map((_, at) => ({ ...call, words: words.slice(at) }))
  // Windows Terminal, whose own words, like split-pane, Vecdo does not tell from the program.
  if (name === 'wt') {
    const option = rest.findIndex((word) => /^(?:-d|--startingdirectory)$/i.test(word))
    if (option >= 0) from = rest[option + 1]
    return [
      call,
      ...eachWay(rest).map((each) => ({ ...each, part: own.part, ...(from === undefined ? {} : { from }) })),
    ]
  }
  if (dialect === 'cmd') {
    // @ keeps cmd from printing the command, like @del of a script, and do is that of for %f in (…) do del %f.
    if (first.startsWith('@')) return as([first.slice(1), ...rest].filter(Boolean))
    if (name === 'call' || name === 'else' || name === 'do') return as(rest)
    if (name === 'start') {
      const options = (words: string[]) => {
        let n = 0
        while (n < words.length && /^\//.test(words[n] ?? '')) {
          // /d "C:\x", or /dC:\x in one word.
          const [, inline] = /^\/d(.*)$/is.exec(words[n] ?? '') ?? []
          if (inline !== undefined) from = inline || words[n + 1] || from
          n += /^\/(d|node|affinity)$/i.test(words[n] ?? '') ? 2 : 1
        }
        return words.slice(n)
      }
      const named = options(rest)
      const titled = options(named.slice(1))
      return [...as(named, own), ...as(titled, own)]
    }
    if (name === 'if') {
      let n = /^\/i$/i.test(rest[0] ?? '') ? 1 : 0
      if (/^not$/i.test(rest[n] ?? '')) n++
      const [word = '', next = ''] = rest.slice(n)
      if (/^(exist|defined|errorlevel|cmdextversion)$/i.test(word)) n += 2
      else if (next === '==') n += 3
      else if (word.endsWith('==') || next.startsWith('==')) n += 2
      else if (word.includes('==')) n += 1
      else if (/^(equ|neq|lss|leq|gtr|geq)$/i.test(next)) n += 3
      else return eachWay(rest)
      return as(rest.slice(n))
    }
    return [call]
  }
  if (name !== 'start-process' && name !== 'saps' && name !== 'start') return [call]
  // -FilePath and -ArgumentList by any start of their names or their other names, or in their places. The values of its
  // other options, like -WorkingDirectory $PSScriptRoot, are neither; a start of a name that PowerShell finds ambiguous
  // fails there.
  const valued = (option: string) =>
    START_PROCESS_VALUED.some((name) => name.startsWith(option)) &&
    !START_PROCESS_SWITCHES.some((name) => name.startsWith(option))
  let file: string | undefined
  const list: string[] = []
  const places: string[] = []
  for (let n = 0; n < rest.length; n++) {
    const [, option, inline] = /^-(\w+)(:.*)?$/s.exec(rest[n] ?? '') ?? []
    const name = option?.toLowerCase()
    const value = () => (inline !== undefined ? inline.slice(1) : rest[++n])
    if (name === undefined) places.push(rest[n] ?? '')
    else if ('filepath'.startsWith(name) || name === 'path' || name === 'pspath') file = value()
    else if ('argumentlist'.startsWith(name) || name === 'args') list.push(value() ?? '')
    else if (/^wo/.test(name) && 'workingdirectory'.startsWith(name)) from = value()
    else if (inline === undefined && valued(name)) n++
  }
  const split = (words: string[]) =>
    words.flatMap((word) => word.split(',')).flatMap((part) => part.trim().split(/\s+/).filter(Boolean))
  const unread = [file ?? '', ...places, ...list].some((word) => /[$`]|^(\(\)|\{\})$/.test(word))
  const [program = '', ...more] = file !== undefined ? [file, ...places] : places
  const runs = [
    ...as([program, ...split([...more, ...list])], own),
    // A value of an option in the place of the file, like RunAs of -Verb RunAs git: each later word as the file too.
    ...(file !== undefined
      ? []
      : eachWay(more).map((each) => ({
          ...{ ...each, part: own.part, words: split([...each.words, ...list]) },
          ...(from === undefined ? {} : { from }),
        }))),
  ]
  return unread ? [...runs, { ...call, words: ['invoke-expression', '$()'] }] : runs
}

/** Programs of languages that run code given in their words. */
const INTERPRETERS = /^(python\d*(\.\d+)?|node|nodejs|deno|bun|ruby|perl|php|lua|tclsh|osascript)$/

/**
 * Whether an option of a program of a language gives it code to run: -c, -e and their long names, -p of node and bun,
 * which prints what code gives, and -r of php. Not -r of node and ruby, which loads a module like a file of the project.
 * PowerShell is read itself, by `powerShellRuns`, as the re-review of cc88d93 found pwsh -c refused and -Command not.
 */
function givesCode(program: string, arg: string): boolean {
  if (/^-(c|e|x|-eval|-exec|-command)$|^--?(command|exec|eval)=/i.test(arg)) return true
  if (program === 'php' && arg === '-r') return true
  return /^(node|nodejs|bun)$/.test(program) && /^(-p|--print)(=|$)/.test(arg)
}

/** Settings of git that run a program of their own, like core.sshCommand, an alias with !, a pager or a helper. */
const GIT_RUNS =
  /^protocol\.|sshcommand$|^alias\.|^core\.(pager|editor|askpass|fsmonitor|hookspath)$|\.helper$|^(diff|merge|filter)\..*\.(command|driver|textconv|clean|smudge|process)$|^gpg\.|^url\.|^remote\..*\.(uploadpack|receivepack|proxy)$|^core\.gitproxy$|^http\.proxy$|^pager\.|^hook\./i
/** Variables that make git, a client of a database or another program run a program of their choice. */
const RUNS_PROGRAM =
  /^(GIT_ALLOW_PROTOCOL|GIT_SSH|GIT_SSH_COMMAND|GIT_PAGER|GIT_EXTERNAL_DIFF|GIT_ASKPASS|GIT_EDITOR|GIT_SEQUENCE_EDITOR|GIT_PROXY_COMMAND|GIT_CONFIG_PARAMETERS|GIT_CONFIG_COUNT|GIT_CONFIG_KEY_\d+|GIT_CONFIG_VALUE_\d+|PAGER|PSQL_PAGER|MYSQL_PAGER|MANPAGER|LESSOPEN|EDITOR|VISUAL|DOCKER_CONFIG|DOCKER_HOST|DOCKER_CONTEXT|CONTAINER_HOST|KUBECONFIG)$/

/** Of these the ones whose value is a command that shows, edits or compares a text: a line by itself, like cat. */
const FOR_TEXTS = new Set(
  `GIT_PAGER PAGER PSQL_PAGER MYSQL_PAGER MANPAGER GIT_EDITOR GIT_SEQUENCE_EDITOR EDITOR VISUAL
  GIT_EXTERNAL_DIFF`.split(/\s+/),
)

/**
 * Whether the value of a setting of git says all that it does, like core.pager=cat or core.hooksPath=/dev/null
 * (`settingCommands`): not one that leads git to a server in another way, like url.….insteadOf.
 */
function saysItself(key: string): boolean {
  const [section = '', ...rest] = key.toLowerCase().split('.')
  const last = rest.at(-1) ?? ''
  if (section === 'core') return ['pager', 'editor', 'fsmonitor', 'hookspath'].includes(last)
  if (section === 'credential') return last === 'helper'
  if (section === 'gpg') return last === 'program'
  return ['pager', 'sequence', 'protocol', 'diff', 'merge', 'filter', 'hook'].includes(section)
}

/**
 * Whether an option of git itself, before its command, may lead it somewhere that nobody can tell from it: to settings
 * that stand elsewhere, or by one that Vecdo does not know as harmless. What those do that say it themselves
 * `gitCommands` tells.
 */
function mayLeadGit(options: readonly string[], n: number): boolean {
  const option = options[n] ?? ''
  if (option.startsWith('--config-env') || option.startsWith('--exec-path=')) return true
  if (!option.startsWith('-c')) return false
  const [key = '', ...value] = (option === '-c' ? (options[n + 1] ?? '') : option.slice(2)).split('=')
  return !saysItself(key) && (key.toLowerCase().startsWith('alias.') || !isHarmless(key, value.join('=')))
}

/** Whether git runs an alias of its settings that is a shell command, like alias.x = !ssh prod. */
function shellAlias(folder: string, name: string): boolean {
  return aliasesIn(folder, name).some((value) => value.startsWith('!'))
}

/** Programs that end without leaving something behind that listens on a port. */
const ENDS = new Set(
  `cd pushd popd echo printf cat sleep true false test [ pwd ls which command type set unset export source . grep egrep
  rg head tail sort uniq wc sed awk tr cut date env mkdir touch cp mv rm ln chmod git psql mysql mariadb sqlite3 duckdb
  redis-cli valkey-cli mongosh mongo pg_dump pg_restore dropdb createdb mysqladmin sqlcmd jq`.split(/\s+/),
)

/** Programs that run what a file of the project says, which a turn that may only look cannot follow. */
const RUNS_FILE = new Set(['make', 'gmake', 'just', 'task', 'mage'])

/**
 * Whether a command reaches another computer or a cluster, also in what a shell, eval, env -S, a script of the project,
 * a script of package.json or the shell of a client of a database runs, like sh -c "ssh prod …" or \\! ssh prod of
 * psql. What a turn that may only look cannot follow, like make or a program that git runs by its settings, counts as
 * reaching one, as the re-review of the freedom fixes asked.
 */
function reachesOtherComputers(command: string, cwd: string, depth = 0, dialect: Dialect = 'sh'): boolean {
  if (judging === null) {
    if (command.length > MAX_LINE) return true
    try {
      return reachesIn(command, cwd, depth, dialect)
    } catch {
      return true
    }
  }
  return reachesIn(command, cwd, depth, dialect)
}

function reachesIn(command: string, cwd: string, depth: number, dialect: Dialect): boolean {
  if (depth > MAX_DEPTH) return true
  const calls = callsOf(command, dialect)
  const placed = placedIn(calls, { workspace: [cwd], folder: cwd, computer: false, dialect, line: command })
  return withCalls(placed, (each) => eachPlace(placed).some(({ call, at }) => each(call, () => reaches(call, at))))

  // `source`: the call of the line, where the words of this one are what a variable in it stands for.
  function reaches(call: Call, at: Place, source = call): boolean {
    const ran = runs(call.words)
    const inner = (text: string | null | undefined, language: Dialect = 'sh', folder = cwd) =>
      typeof text === 'string' && text !== '' && reachesOtherComputers(text, folder, depth + 1, language)
    if (ran.inner !== null) return inner(ran.inner)
    const { path, args: rest, env } = ran
    const asks = (line: string) => concernsOf(line, cwd, at.folder, depth + 1).length > 0 || inner(line)
    const isLed = ([name, value]: [string, string]) => {
      if (!RUNS_PROGRAM.test(name)) return false
      if (FOR_TEXTS.has(name)) return asks(value)
      // With a key that it names and nothing else, see SSH in repository-settings.ts.
      if (name === 'GIT_SSH_COMMAND') return !isHarmless('core.sshcommand', value)
      return !GIT_UNREAD_VARIABLES.test(name) || !givesGitNothing(name, value)
    }
    if (Object.entries(env).some(isLed)) return true
    // What variables run or load, see `hiddenLines` and `loadsCode`.
    if (dialect === 'sh' && (hiddenLines(call, at).some((line) => inner(line)) || loadsCode(env, at))) return true
    // A program whose name a variable has, like $PY of PY=.venv/bin/python.
    if (dialect === 'sh' && /[$`]/.test(path)) {
      const named = standsFor(path, call, at)
      return named?.some((words) => reaches({ ...call, words: [...words, ...rest] }, at, source)) ?? true
    }
    const program = nameOfProgram(path, dialect)
    const verb = rest.find((word) => !word.startsWith('-')) ?? ''
    // A script of the project: what it runs counts, and one that cannot be read could run anything. Not the programs
    // that the packages of the project installed, nor others that are installed, which count by their names. In sh every
    // program named with a folder, like scripts/x.sh, and in cmd a script of the folder by its name.
    const named =
      dialect === 'sh'
        ? path.includes('/')
        : !call.shown && (/[\\/]|\.(cmd|bat)$/i.test(path) || windowsScripts(path, program, at).length > 0)
    if (named && !/node_modules[\\/]\.bin[\\/]/.test(path)) {
      if (/\.(ba|z|k)?sh$/i.test(path)) return inner(scriptFile(path, at) ?? 'unread')
      if (/\.psm?1$/i.test(path)) return inner(scriptFile(path, at) ?? 'unread', 'powershell')
      if (/\.(cmd|bat)$/i.test(path)) return inner(scriptFile(path, at) ?? 'unread', 'cmd')
      if (dialect !== 'sh') return true
      if (!isOfTool(path, at) && !wasThere(path, at)) return inner(ownScript(path, at) ?? 'unread', 'sh', at.folder)
    }
    if (path === 'unread') return true
    if (RUNS_FILE.has(program)) return true
    if (SHELLS.has(program)) {
      // -n only reads, like bash -n deploy.sh.
      if (shellRuns(rest) === 'nothing') return false
      const option = rest.findIndex((arg) => /^-\w*c\w*$/.test(arg))
      if (option >= 0) return inner(rest[option + 1])
      const file = rest.find((arg) => !arg.startsWith('-'))
      if (file) return inner(scriptFile(file, at) ?? 'unread')
      // What comes through a pipe cannot be read here, like echo 'ssh prod …' | sh.
      return call.piped === true || inner(call.stdin)
    }
    // Code that the line gives a program of a language, like node -e, python3 - <<'EOF' or npx tsx -e: by what it starts.
    const given = runsCode(call, at)
    if (given?.inline) return codeReaches(program, [...rest, ...Object.values(env)], given, at)
    // Code that comes in with something in it that nobody knows, like <<EOF with $(…).
    if (given?.unknown && given.files.length === 0 && (call.stdin !== '' || call.piped === true)) return true
    // Behind a file or a module these options are its own, like -p of node tsc -p tsconfig.json.
    const isKnown = given !== null && !given.unknown
    if (!isKnown && INTERPRETERS.test(program) && rest.some((arg) => givesCode(program, arg))) return true
    // What the line gives all programs behind it, like export GIT_PAGER=…
    const passesOn = (word: string) => {
      const [, name] = ASSIGNMENT.exec(word) ?? []
      return name !== undefined && isLed([name, word.slice(word.indexOf('=') + 1)])
    }
    if (dialect === 'sh' && GIVES_VALUES.has(program) && rest.some(passesOn)) return true
    // A program whose name is in a variable or made by a command, like $S or $(echo ssh).
    if (/[$`]/.test(path)) return true
    // What a tool prints to set up a shell, but not the hooks of direnv and mise, which run what the files of a project
    // say when the folder changes.
    if (program === 'eval') {
      const text = rest.join(' ')
      return !(printsSetup(text.trim(), at) && !/\b(direnv|mise|rtx)\b/.test(text)) && inner(text)
    }
    // A file that the shell itself runs, read like a script, but one that sets up a shell and that nothing changed since
    // the chat or the engine began, like ~/.zshrc, which is read in no turn (setupPlaces), as the re-review of 65dbce5
    // asked (L-3). And osascript, which no turn that only looks needs.
    if (program === 'source' || (program === '.' && dialect === 'sh')) {
      if (rest[0] === undefined) return false
      // And what it runs in its turn that changed, read like a script (R6-1).
      const setup = setupPlaces(rest[0], at)
      if (setup !== null) {
        const { changed, unknown } = setupChain(setup, at)
        return unknown || changed.some((path) => inner(scriptText(path) ?? 'unread', 'sh', at.folder))
      }
      return inner(scriptFile(rest[0], at) ?? 'unread', 'sh', at.folder)
    }
    if (program === 'osascript') return true
    // What options of a program and other tools run, like tar -I …, find -exec …, watchexec … or su -c …, as the review
    // of c8796fd found (B9).
    // A reviewer schedules nothing, like crontab or launchctl load (S5).
    if (scheduled(program, rest, call, at, dialect) !== null) return true
    // Nor keeps what runs later in a terminal of the user, like a startup file of a shell or an alias of gh (A4).
    if (runsLater(program, rest, call, at, dialect) !== null) return true
    const code = codeLines(program, rest, fedByInput(call))
    const lines = [
      ...commandsOfOptions(program, rest),
      ...findCommands(program, rest),
      ...toolLines(program, rest),
      ...(program === 'trap' && dialect === 'sh' ? trapLines(rest) : []),
    ]
    if (code.unread || [...lines, ...code.lines].some((line) => inner(line))) return true
    // What comes through a pipe cannot be read here, like '…' | Invoke-Expression or … | powershell -Command -.
    if (program === 'invoke-expression' || program === 'iex') {
      return rest.length === 0 && call.piped === true ? true : inner(rest.join(' ') || call.stdin, 'powershell')
    }
    if (program === 'powershell' || program === 'pwsh') {
      const { line, file } = powerShellRuns(rest)
      if (call.piped === true && (file ?? line ?? '-').trim() === '-') return true
      if (file !== undefined) return inner(scriptFile(file, at) ?? 'unread', 'powershell')
      return inner(line ?? call.stdin, 'powershell')
    }
    if (program === 'cmd') {
      const line = cmdLine(rest)
      if (line === null && call.piped === true) return true
      return inner(line ?? call.stdin, 'cmd')
    }
    // PowerShell's own way to run commands on other computers.
    if (/^(invoke-command|icm)$/.test(program)) {
      return rest.some((arg) =>
        /^-(computername|cn|session|hostname|vmname|vmid|containerid|connectionuri|uri)$/i.test(arg),
      )
    }
    if (/^(enter-pssession|etsn|new-pssession|nsn|invoke-wsmanaction|enter-pshostprocess)$/.test(program)) return true
    if (program === 'git') {
      const { options } = gitParts(rest, at)
      if (options.some((_, n) => mayLeadGit(options, n))) return true
      // What its options, the variables of the line and the settings of the repository run (S6).
      if (gitCommands(rest, at, env).some((line) => line === null || inner(line))) return true
      const named = rest.find(
        (arg, at) =>
          !arg.startsWith('-') &&
          !['-c', '-C', '--config-env', '--git-dir', '--work-tree', '--namespace'].includes(rest[at - 1] ?? ''),
      )
      if (named && shellAlias(cwd, named)) return true
      if (hooksFor(call, () => gitHookScripts(rest, at)).some((text) => text === null || inner(text))) return true
    }
    const client = clientIn(call)
    if (client) {
      // A database that is not provably here is another computer, also to read it.
      if (clientWhere(client, { folder: cwd, task: [cwd] }) !== 'here') return true
      // A pager of the client is a program of its own choice.
      if (client.args.some((arg) => /^--pager(=|$)/.test(arg) || /^pager[\s=]/i.test(arg))) return true
      const { commands, server } = clientEscapes(client, calls, calls.indexOf(source), cwd)
      if ([...commands, ...server].some((text) => inner(text))) return true
    }
    if (['npm', 'pnpm', 'yarn', 'bun'].includes(program)) return packageReaches(program, rest, cwd, depth)
    // turbo, nx and lerna: the scripts and targets they run, and what lerna exec runs in each package.
    const tasks = tasksOf(program, rest)
    if (tasks) {
      const lines =
        tasks.exec !== undefined
          ? execFolders(cwd, tasks.filters).flatMap(({ folder }) =>
              (tasks.exec ?? []).map((line) => ({ folder, line })),
            )
          : tasksIn(cwd, tasks.names, tasks.filters)
      return lines.some(({ folder, line }) => line === null || inner(line, 'sh', folder))
    }
    if (['ssh', 'scp', 'sftp', 'mosh', 'telnet', 'rsh', 'autossh'].includes(program)) return true
    if (program === 'rsync') return rest.some((word) => /^rsync:\/\/|^([\w.-]+@)?[\w.-]{2,}:/.test(word))
    if (program === 'kubectl' || program === 'oc') {
      return /^(exec|cp|port-forward|attach|debug|run|proxy)$/.test(kubectlWords(rest)[0] ?? '')
    }
    if (program === 'docker' || program === 'podman') {
      // Another folder of settings may hold another current context, like one over ssh.
      const { options } = dockerGlobals(rest, 0)
      if (options.some((option) => /^--config(=|$)/.test(option))) return true
      return engineWhere(program, options, { ...engineVariables(at), ...env }) !== 'here'
    }
    if (program === 'fly' || program === 'flyctl') return /^(ssh|proxy|console)$/.test(verb)
    if (program === 'heroku') return /^(run|ps:exec|pg:psql)$/.test(verb)
    if (program === 'gcloud') return /\b(compute\s+ssh|start-iap-tunnel|sql\s+connect)\b/.test(rest.join(' '))
    if (program === 'aws') return /\bssm\s+start-session\b/.test(rest.join(' '))
    if (program === 'az') return /\b(ssh|bastion)\b/.test(rest.join(' '))
    return false
  }

  /**
   * The same of code that stands in the line: each command that it starts is looked at like a line of its own. `args`: its
   * words, and the values of the variables that it gets.
   */
  function codeReaches(
    program: string,
    args: readonly string[],
    { text, whole, unknown, words }: NonNullable<ReturnType<typeof runsCode>>,
    at: Place,
  ): boolean {
    const texts = whole ? [text] : words.length === 1 ? templatesOf(words[0] ?? '', at) : []
    if (unknown || texts.length === 0 || texts.some((each) => each.includes(ANY))) return true
    // Perl loads a module with -M and -m, and takes a file whose name begins or ends with | for a program.
    const mayStart = (arg: string) => ['-M', '-m', '|'].some((sign) => arg.startsWith(sign)) || arg.endsWith('|')
    if (program === 'perl' && args.some((arg) => !words.includes(arg) && mayStart(arg))) return true
    return texts.some((each) => {
      if (program === 'perl') return !perlShows(each) && !perlStartsNothing(each)
      const isPython = /^python/.test(program)
      const begun = isPython ? begunByPython(each) : OF_SCRIPT.has(program) ? begunByScript(each) : null
      if (!begun || begun.isHidden || begun.reaches.length > 0) return true
      // The name of a module that it gets from its line, like of require(process.argv[1]), and words that it may run.
      const gets = args.filter((arg) => !words.includes(arg))
      if (gets.some(isStarter)) return true
      if (begun.runsWords && gets.some((arg) => !templatesOf(arg, at).every(saysNoCode))) return true
      // A variable that it gives these may make them start another program.
      const isLed = (word: string) => RUNS_PROGRAM.test(word) || Object.hasOwn(LOADS_CODE, word)
      if (begun.lines.length > 0 && begun.words.some(isLed)) return true
      return begun.lines.some(
        (line) =>
          concernsOf(line, cwd, at.folder, depth + 1).length > 0 || reachesOtherComputers(line, at.folder, depth + 1),
      )
    })
  }
}

/**
 * What is asked about the folders outside those of the task, which belong to the user. `false`: nothing more, in a
 * project in the data guard, which keeps them from being deleted. `'full'`: deleting there, in a project with Full
 * access, where nothing guards them, as the owner decided on 2026-12-09 and the re-review of cc88d93 asked: the same
 * question as in This computer. `true`: everything of `COMPUTER_RULES`, in a chat of This computer.
 */
export type Outside = boolean | 'full'

/** Every concern of a command line, in the order of its parts, so that none hides behind another. */
export function concernsOf(
  command: string,
  workspace: string | readonly string[],
  folder?: string | null,
  depth = 0,
  computer: Outside = false,
  dialect: Dialect = 'sh',
  doubt: Doubt = false,
): Concern[] {
  if (judging !== null) return lineConcerns(command, workspace, folder, depth, computer, dialect, doubt)
  // The line of an agent: one longer than Vecdo reads, or one that it cannot read, or not in time, is asked, never let
  // through, and the engine does not wait long on it, as the re-review of ead0d89 found 1 MB lines stopping it for a
  // minute.
  if (command.length > MAX_LINE) return [{ ...data(TOO_LONG), rule: command }]
  try {
    return lineConcerns(command, workspace, folder, depth, computer, dialect, doubt)
  } catch {
    return [{ ...data(NOT_READ), rule: command }]
  }
}

/** Whether a push of the task's own branch says where it goes too, see `pushesIn`. */
let ownToo = false

/**
 * Each push of a line of the task in `folder` that takes nothing away, also of its own branch: where it goes and what it
 * writes there, for who looks later at what the task did (own-branches.ts). Nobody is asked by it.
 */
export function pushesIn(line: string, folder: string): Push[] {
  ownToo = true
  try {
    return concernsOf(line, folder).flatMap(({ pushes }) => pushes ?? [])
  } finally {
    ownToo = false
  }
}

/**
 * The longest line that Vecdo reads, and how long it reads one, before it asks instead: `BUDGET_MS` of the work of the
 * engine's own thread, which a busy computer does not stretch, as the re-review of 65dbce5 found of the clock (L-2), and
 * at most `WAIT_MS` of the clock, also waiting for git.
 */
export const MAX_LINE = 64 * 1024
const BUDGET_MS = 3000
const WAIT_MS = 10_000
export const TOO_LONG = 'Run this? It is longer than Vecdo reads first.'
export const NOT_READ = 'Run this? Vecdo could not read it first.'
/** Its scripts call scripts deeper than `MAX_DEPTH`. */
export const TOO_DEEP = 'Run this? Its scripts call more scripts than Vecdo reads.'

/** How long the engine's own thread has worked, in ms; of the process where Node has no time of a thread. */
export function worked(): number {
  const { user, system } = typeof process.threadCpuUsage === 'function' ? process.threadCpuUsage() : process.cpuUsage()
  return (user + system) / 1000
}

/** What the line judged now may take of `BUDGET_MS`, see `withFilesNow`. */
let budget = BUDGET_MS

/** Stops reading a line that takes longer than `BUDGET_MS` of work or `WAIT_MS` of the clock, which is then asked. */
function inTime(): void {
  if (judging === null) return
  const { started } = judging
  if (worked() - started.work > budget || Date.now() - started.clock > WAIT_MS)
    throw new Error('The line took too long to read.')
}

function lineConcerns(
  command: string,
  workspace: string | readonly string[],
  folder: string | null | undefined,
  depth: number,
  computer: Outside,
  dialect: Dialect,
  doubt: Doubt,
): Concern[] {
  // Deeper than Vecdo reads is asked, never let through, as the re-review of cc88d93 found.
  if (depth > MAX_DEPTH) return [{ ...data(TOO_DEEP), rule: command }]
  const calls = callsOf(command, dialect)
  const found: Concern[] = []
  const folders = typeof workspace === 'string' ? [workspace] : workspace
  // Whether something in the line, or the line around it, may change where a database is: its variables, the .env files
  // of tools, a tunnel.
  // Of one in a container, whether anything in it may lead a client there to another one than without it.
  const inside = typeof doubt === 'object' ? doubt : undefined
  const doubtful = inside
    ? changesEnvIn(command) || !leavesClients(command, calls, inside)
    : doubt !== false || changesEnvIn(command) || calls.some((call) => changesEnv(call) || opensTunnel(call))
  const start: Place = {
    workspace: folders,
    folder: folder ?? folders[0] ?? '',
    computer,
    dialect,
    doubtful,
    ...(inside ? { inside } : {}),
    ...(doubt === false && !changesEnvIn(command) && !calls.some(changesEngine) ? { sameEngine: true } : {}),
    ...(doubt === 'elsewhere' ? { elsewhere: true } : {}),
    ...((standing && unsureOutside) || beginsUnsure ? { unsure: true } : {}),
    ...(folder === null ? { unsaid: true } : {}),
    line: command,
  }
  // For this line alone, and not for what it runs from a file.
  beginsUnsure = false
  const placed = placedIn(calls, start)
  const listed = new Set(dialect === 'sh' ? [...elementsIn(calls).values()].flat() : [])
  // What goes is only said of a command that stands alone in the line of the agent, but for cd: after anything else,
  // what is there when it runs is not what is there now, like a commit made, or a stash dropped, just before it.
  const goesThere = ({ call }: Placed) => CHANGES_FOLDER.has(nameOfProgram(runs(call.words).path, dialect))
  const doing = placed.filter((each) => !goesThere(each))
  const alone = depth === 0 && doing.length === 1 && !doing[0]?.also
  const exact = (concern: Concern): Concern => {
    const { goes, sends, ...rest } = concern
    // What they said of a copy lets nothing else of its line go, nor a file of a folder that nobody can tell.
    if (sends !== undefined)
      return alone && placed.every((each) => !goesThere(each) || isPlainCd(each)) ? concern : rest
    return alone || goes === undefined ? concern : { ...rest, notAlone: true }
  }
  const outside = unsureOutside
  /** What PowerShell runs by a variable, which is asked only where the line says something that is asked, as in sh. */
  const byVariable = new Set<Concern>()
  /** What is told of a call with the values that the line gives it, which it is told of the whole line too. */
  const again = new Set<Concern>()
  /** The calls of the line that Vecdo cannot read. */
  const cannotRead: Call[] = []
  return withCalls(placed, (each) => {
    for (const { call, at } of eachPlace(placed)) {
      const before = found.length
      unsureOutside = at.unsure === true
      found.push(...each(call, () => concernsOfCall(call, at, depth, dialect)).map(exact))
      // After what it runs is read, and what the calls before it run, which may write what this one runs.
      if (standing) found.push(...each(call, () => showRuns({ call, at })))
      // A program or its command named by a variable, by the value that the line gives it; one that Vecdo cannot tell is
      // asked in the line of the agent itself, like in sh -c, but not in a file of its own, where it is usual (S-10).
      // For whoever is shown what runs, not of ( … ) > "$LOG", which has no word of its own but the name of its output.
      const isCall = dialect === 'sh' && (!standing || ownWords(call).own.length > 0)
      const byName = isCall ? namedByVariable(call, command) : undefined
      const scripts = byName === null ? scriptsLike(call, at) : null
      const given = scripts ?? byName
      const named = isCall && given === undefined ? namedByInput(call, at) : given
      const judge = () => {
        const inPlace = () => concernsOf(named ?? '', folders, at.folder, depth + 1, computer, dialect, doubtful)
        const judged = partOfLine(calledFrom ?? command, inPlace, true)
        for (const one of judged) if (one.told !== undefined) again.add(one)
        return judged
      }
      const judged = typeof named === 'string' ? (standing ? each(call, judge) : judge()) : []
      found.push(...judged)
      // One of the scripts that it may be nobody can read first, so nobody knows what it is.
      const isUnseen = named === null || (scripts !== null && judged.some(({ title }) => title === UNREADABLE))
      // But of a list, like "$X/a" of A=("$X/a" b), a word is no program: it runs where a command begins with "${A[@]}".
      const isHidden = isUnseen && !listed.has(call)
      if (isHidden && depth === 0) {
        const says = hidesAsked(call, command, at, dialect)
        found.push(alwaysAsked(unreadable(wordsShown(call.words)), says?.length === 0 ? null : { says }))
      } else if (depth === 0 && dialect === 'powershell' && hidesWhatRuns(call)) {
        const concern = unreadable(wordsShown(call.words))
        const { path, args } = runs(call.words)
        const asks = !/[$`]/.test(path) || args.some((arg) => ASKING.test(arg))
        if (!asks) byVariable.add(concern)
        found.push(asks ? alwaysAsked(concern, { says: null }) : concern)
      }
      if (found.slice(before).some(isUnread)) cannotRead.push(call)
    }
    unsureOutside = outside
    // Each time with all calls where they may run together: at first where they run when everything runs.
    const ways = Math.max(...placed.map(({ also }) => also?.length ?? 0), 0)
    const ofCalls = found.length
    for (let way = 0; way <= ways; way++) {
      const there = placed.map(({ call, at, also }) => ({ call, at: (way > 0 && also?.[way - 1]) || at }))
      found.push(...databaseConcerns(command, there, depth))
    }
    // Nobody can say of these in which call they are.
    const isUntold = found.slice(ofCalls).some(isUnread)
    if (placed.some(({ also }) => also)) keepOnce(found)
    if (again.size > 0) {
      const isTold = ({ title }: Concern) => found.some((one) => one.told && one.title === title && !again.has(one))
      found.splice(0, found.length, ...found.filter((one) => !(again.has(one) && isTold(one))))
    }
    // Of the whole line of the agent, once all that it runs is read: what comes in from elsewhere may be what it runs.
    const [unread, asked] = [found.some((each) => each.unread), found.some(({ still, later }) => still && !later)]
    if (depth > 0 || !(unread || asked)) return found
    const others = dialect !== 'sh' && found.some((each) => each.unread && !byVariable.has(each))
    const still = stillAsked(command, placed, dialect, asked || others, isUntold ? [] : cannotRead)
    return found.map((concern) => alwaysAsked(concern, still))
  })
}

/** Whether a concern is one of what Vecdo cannot read: what runs later has its reason already. */
const isUnread = ({ unread, still, later }: Concern): boolean => unread === true || (still !== undefined && !later)

/**
 * Takes out what stands there already, as a call was judged for more than one place: also where only one of them says
 * how the same is done in another way, which then counts for it, and where only one of them is for who reads the line,
 * which then counts for none (`Concern.untold`).
 */
function keepOnce(found: Concern[]): void {
  const known = new Map<string, Concern>()
  for (const one of found) {
    const { notAlone: _, itself: __, way, untold, ...concern } = one
    const said = JSON.stringify(concern)
    const before = known.get(said)
    if (!before) known.set(said, one)
    else {
      const { untold: also, ...rest } = before
      known.set(said, { ...rest, ...(way && !rest.way ? { way } : {}), ...(untold && also ? { untold } : {}) })
    }
  }
  found.splice(0, found.length, ...known.values())
}

/** What Vecdo cannot read as one that is asked every time, whatever `Concern.unread` would let pass, and why (`Still`). */
function alwaysAsked(concern: Concern, still: Still | null): Concern {
  // What runs later has its reason already.
  if (!still || concern.later || !(concern.unread || concern.still)) return concern
  const { unread: _, still: own, ...rest } = concern
  if (!own) return { ...rest, still }
  const says = own.says === null || still.says === null ? null : [...(own.says ?? []), ...(still.says ?? [])]
  return { ...rest, still: { ...own, ...still, says } }
}

/** A concern of what runs later, where no guard holds it: asked every time, also what Vecdo cannot read. */
const runsThen = (concern: Concern): Concern => ({ ...alwaysAsked(concern, {}), later: true })

/**
 * Why a line in which Vecdo cannot read something is asked every time, `null` where nothing in it says so: all that it
 * shows, as with full permission each of it counts. `asked`: it is asked every time anyway, like all that Vecdo cannot
 * read in PowerShell and cmd but a program by a variable, like & $python -m pytest (`hidesWhatRuns`).
 */
function stillAsked(
  command: string,
  placed: readonly Placed[],
  dialect: Dialect,
  asked: boolean,
  cannotRead: readonly Call[],
): Still | null {
  const lines = [...(judging?.lineList ?? []), command]
  const shown = shownIn(command, placed, dialect)
  // Of sh by what its programs do and where that goes, with those of its scripts, and of another shell by its words.
  const isSh = dialect === 'sh' && judging?.allSh !== false
  const calls = (judging?.calls ?? placed).map(({ call }) => call)
  const comes = isSh ? mayRunWhatComes([...new Set(calls)], shown, runs) : comesIn(lines)
  const live = namesLive(lines, command, textsShown(shown))
  const anyway = asked || comes || live
  // `null` where its texts are too many to read, or take longer than there is time for: they are in the line, so what they
  // say may be asked, and nobody can tell.
  let says: Concern[] | null = null
  const program = (call: Call) => nameOfProgram(runs(call.words).path, 'sh')
  const given =
    dialect === 'sh' && cannotRead.length > 0
      ? givenTo(
          cannotRead,
          placed.map(({ call }) => call),
          command,
          program,
        )
      : null
  const its = given === null ? placed : placed.filter(({ call }) => given.calls.has(call))
  const { texts, rests } = textsIn(command, its, shown, given?.names)
  try {
    says = its.some(({ call }) => hidesInWords(call, command))
      ? null
      : saysAsked(new Set([...texts, ...rests]), placed, dialect)
  } catch (error) {
    if (!anyway) throw error
  }
  if (!anyway && says?.length === 0 && texts.size <= MANY_TEXTS) return null
  return { ...(comes ? { comes } : {}), ...(live ? { live } : {}), says }
}

/**
 * What gets something from elsewhere in a line of PowerShell or cmd: a program that downloads or talks to another computer,
 * or a socket. One of sh is read by its calls (comes-in.ts).
 */
const COMES_IN =
  /(?<![\w./-])(?:[\w./~-]*\/)?(?:curl|wget2?|aria2c|axel|httpie|https?|lynx|w3m|links|ftp|lftp|ssh|scp|sftp|mosh|rsync|rclone|nc|ncat|netcat|socat|telnet|iwr|irm|invoke-webrequest|invoke-restmethod|start-bitstransfer|certutil|bitsadmin)(?:\.exe)?(?![\w./:-])|\bdownload(?:string|file|data)\b|\/dev\/(?:tcp|udp)\/|\b(?:git\s[^\n;|&]*\b(?:clone|archive)|gh\s+(?:api|gist|release|repo|run)|(?:aws|gsutil|gcloud|az|kubectl|oc)\s[^\n;|&]*\b(?:cp|sync|exec|run)|(?:docker|podman)\s+(?:-H|--host|-c|--context)\b|DOCKER_(?:HOST|CONTEXT)=)/i
/** An address on this computer, like of a dev server on localhost. */
const FROM_HERE = /:\/\/(?:[^\s/@"']*@)?(?:localhost|127\.0\.0\.1|\[::1\]|0\.0\.0\.0)(?=[:/\s"'?#]|$)/i
/** An address of a database, and the file of an environment that people use, like .env.production. */
const DATABASE_ADDRESS =
  /\b(?:postgres(?:ql)?|mysql|mariadb|mongodb(?:\+srv)?|rediss?|libsql|mssql|sqlserver|clickhouse):\/\/[^\s"'`;|&)]*/gi
const LIVE_FILE = /\.env\.(?:prod|production|staging|stage|live)\b/i
/** How a time begins that at takes, besides one in digits: now, noon, midnight, teatime, a day or a month. */
const TIMES_OF_AT = new Set(
  'now noo mid tea tod tom nex sun mon tue wed thu fri sat jan feb mar apr may jun jul aug sep oct nov dec'.split(' '),
)
/** What makes text that nobody can read into what a line runs. */
const DECODES =
  /\bbase(?:64|32)\b[^\n;|&]*(?:\s-\w*[dD]|--decode)|\bopenssl\b[^\n;|&]*\s-(?:d|a)\b|\bxxd\b[^\n;|&]*\s-\w*r|frombase64string|-enc(?:odedcommand)?\b|\\x[0-9a-f]{2}|\\[0-3][0-7]{2}/i

/**
 * Whether lines get something from elsewhere, or decode what nobody can read: what runs unread may be that, like
 * curl … | sh, asked as before.
 */
function comesIn(lines: readonly string[]): boolean {
  return lines.some((line) =>
    once('comes in', line, () => {
      if (DECODES.test(line)) return true
      if (!COMES_IN.test(line)) return false
      // Each address of the line is on this computer, and nothing but a program for web pages gets something.
      const addresses = line.match(/\b[a-z][a-z0-9+.-]*:\/\/[^\s"'`;|&)]*/gi) ?? []
      const others = line.replace(/(?<![\w./-])(?:curl|wget)(?![\w./:-])/gi, ' ')
      return addresses.length === 0 || !addresses.every((address) => FROM_HERE.test(address)) || COMES_IN.test(others)
    }),
  )
}

/**
 * Whether lines name a database elsewhere or an environment that people use, which what runs unread may change, like
 * DATABASE_URL=postgres://db.example.com/shop "$X", asked as before. Not an address that the line of the agent only looks
 * for or shows, like postgres:// of grep, see `shownIn`.
 */
function namesLive(lines: readonly string[], own: string, shown: readonly string[]): boolean {
  // What a command prints for a part of it, like the password from its file, has blanks that end no address.
  const addressesIn = (text: string) =>
    (text.replace(/\$\([^()]*\)/g, '$1').match(DATABASE_ADDRESS) ?? []).filter((each) => !FROM_HERE.test(each))
  return lines.some((line) => {
    if (LIVE_FILE.test(line)) return true
    const addresses = once('addresses', line, () => addressesIn(line))
    if (line !== own || addresses.length === 0) return addresses.length > 0
    const left = [...addresses]
    for (const address of shown.flatMap(addressesIn)) {
      const at = left.indexOf(address)
      if (at >= 0) left.splice(at, 1)
    }
    return left.length > 0
  })
}

/**
 * The calls of a line whose words are only looked for or shown, see `onlyShown`: none where the line may give their
 * programs another meaning, like after PATH=./bin:$PATH.
 */
function shownIn(line: string, placed: readonly Placed[], dialect: Dialect): ReadonlySet<Call> {
  if (dialect !== 'sh' || buildsNames(line) || touches('PATH', line)) return new Set()
  return onlyShown(
    placed.map(({ call }) => call),
    line,
  )
}

/**
 * How many texts of a line Vecdo reads as commands to see whether one is asked, see `saysAsked`: as many as a page of HTML
 * has that the line writes, which takes a quarter of a second. A line with more than `MANY_TEXTS` is asked every time all
 * the same, and only full permission goes by what they say. `MOST_IN_CODE`: how many of the words of a code.
 */
const MOST_TEXTS = 600
const MANY_TEXTS = 40
const MOST_IN_CODE = 40

/**
 * Whether a function of the line gets a program with commands of which Vecdo cannot tell which one, like
 * f push git $n origin main: what it runs then is asked every time, as git $n is by itself.
 */
function hidesInWords({ words }: Call, line: string): boolean {
  if (!mayDefine(words[0] ?? '', [line])) return false
  return words.some((word, n) => n > 0 && /[$`]/.test(verbOf(programOf(word), words.slice(n + 1)) ?? ''))
}

/**
 * The texts of a line that may be commands, of the calls whose words what Vecdo cannot read may get (given-to.ts), and of
 * the variables that it names: words with blanks, what follows the name of a program, and values. `rests`:
 * those that Vecdo knows as such, which are no sign that the line has too many to read. Not what only looks for them or
 * says them on the screen (`shown`).
 */
function textsIn(
  command: string,
  placed: readonly Placed[],
  shown: ReadonlySet<Call>,
  names?: ReadonlySet<string>,
): { texts: Set<string>; rests: Set<string> } {
  const texts = new Set<string>()
  const rests = new Set<string>()
  const addValues = (text: string, isGiven: (name: string) => boolean) => {
    for (const [, name = '', , value = ''] of text.matchAll(/(?<![\w$])([A-Za-z_]\w*)\+?=(["'])((?:(?!\2).)*)\2/gs))
      if (/\s/.test(value.trim()) && isGiven(name)) texts.add(value)
  }
  for (const { call } of placed) {
    const isHanding = handsOn(call.words, command)
    const onlyTexts = new Set(shown.has(call) ? textsShown(new Set([call])) : [])
    // Of a text that it gets whole, like the script after sh <<'EOF', each value counts.
    if (names)
      for (const text of [...call.words, call.stdin])
        if (!onlyTexts.has(text)) addValues(withoutEdits(text, [call]), () => true)
    for (const [n, word] of call.words.entries()) {
      if (onlyTexts.has(word)) continue
      const text = word.replace(/^[A-Za-z_]\w*\+?=/, '')
      for (const one of /\s/.test(text.trim()) ? (textsInJson(text) ?? [text]) : []) texts.add(one)
      // A program with commands after another word, which may run it.
      if (n > 0 && HAS_COMMANDS.has(programOf(word))) texts.add(wordsShown(call.words.slice(n)))
      // A function of the line may run any of its words, like run rm -rf dist of run() { "$@"; }.
      else if (n > 0 && isHanding) rests.add(wordsShown(call.words.slice(n)))
    }
    // What another of its group leaves of a text begins at any of its lines.
    const lines = isShared(call) ? call.stdin.split('\n') : []
    for (let n = 1; n < lines.length; n++) {
      const text = lines.slice(n).join('\n')
      if (text.trim()) rests.add(text)
    }
  }
  const own = withoutEdits(
    command,
    placed.map(({ call }) => call),
  )
  addValues(own, (name) => names?.has(name) !== false)
  return { texts, rests }
}

/**
 * The texts with blanks in JSON that a program gets as a word, and each list of words in it as one: that as a whole is no
 * command. `null` for what is none.
 */
function textsInJson(word: string): string[] | null {
  if (!['{', '['].includes(word.trimStart()[0] ?? '')) return null
  const texts: string[] = []
  const look = (value: unknown): void => {
    if (typeof value === 'string' && /\s/.test(value.trim())) texts.push(value)
    if (typeof value !== 'object' || value === null) return
    if (Array.isArray(value) && value.length > 1 && value.every((one) => typeof one === 'string'))
      texts.push(value.join(' '))
    for (const one of Object.values(value)) look(one)
  }
  try {
    look(JSON.parse(word))
    return texts
  } catch {
    return null
  }
}

/**
 * A line without the Python in it that only reads, compares and writes files (only-edits.ts), which agents give python3
 * after <<'EOF', or write into a file of its own first: nothing runs the texts in that, so they are none of the line.
 */
function withoutEdits(line: string, calls: readonly Call[]): string {
  const isPython = (call: Call) =>
    /^python[\d.]*$/.test(programOf(runs(call.words).path)) ||
    (programOf(call.words[0] ?? '') === 'cat' && call.outputs?.length === 1 && /\.py$/.test(call.outputs[0] ?? ''))
  return calls
    .filter((call) => call.stdin.length > 2 && !call.expands && isPython(call) && onlyEditsFiles(call.stdin))
    .reduce((text, { stdin }) => text.split(stdin).join('\n'), line)
}

/**
 * What the texts in a line ask, which something that Vecdo cannot read may run as a command, like
 * CMD="git push origin main"; eval "$CMD", run git push origin main with a run that Vecdo does not know, or a
 * statement that deletes data, like $PSQL -c 'drop table users'; `null` where they are too many to read, or one hides a
 * command itself, like git "$@". The texts of PowerShell and cmd it reads only for full permission, so that their lines
 * are asked as before (`stillAsked`).
 */
function saysAsked(texts: ReadonlySet<string>, placed: readonly Placed[], dialect: Dialect): Concern[] | null {
  if (texts.size > MOST_TEXTS) return null
  const at = placed[0]?.at
  if (at === undefined) return []
  if (dialect === 'sh' && [...texts].some((text) => hiddenIn(text, at) === null)) return null
  // A text of PowerShell or cmd may be a line of its own shell or of another one.
  const dialects: Dialect[] = dialect === 'sh' ? ['sh'] : [dialect, 'sh']
  return [...texts].flatMap((text) => [
    ...(DESTROYS_DATA.test(text) ? [data('Delete database data?')] : []),
    ...dialects.flatMap((each) => askedIn(text, at, each)),
  ])
}

/** What a line is asked for besides what Vecdo cannot read in it. */
function askedIn(line: string, at: Place, dialect: Dialect = 'sh'): Concern[] {
  // Nothing says that the text runs, so what it would run is not shown, see `withFilesNow`.
  const outer = standing
  standing = null
  try {
    return concernsOf(line, at.workspace, at.folder, 1, at.computer, dialect, doubtOf(at)).filter(
      ({ unread, told }) => !unread && !told,
    )
  } finally {
    standing = outer
  }
}

/** Programs without commands of their own that are asked by what they are given, like ssh prod … or psql -c …. */
const ASKED_BY_WORDS = new Set(
  'ssh scp sftp rsync mosh psql mysql mariadb mongosh mongo redis-cli sqlite3 dropdb crontab launchctl osascript'.split(
    ' ',
  ),
)
/** What names a database in code. */
const DATABASE_IN_CODE =
  /\b(sqlite3?|psql|psycopg\d?|asyncpg|pymysql|mysql2?|mariadb|pg|postgres\w*|mongo\w*|redis|prisma|knex|sequelize|typeorm|drizzle|sqlalchemy)\b/i
/** How many words after the name of a program in code are read as its own. */
const WORDS_IN_CODE = 12

/**
 * What code does that is asked, in a language that Vecdo does not read, like after python3 - <<'EOF', as far as clear
 * words of it say so: each program that it names is judged with the words after it as a line of sh, so that ['git',
 * 'push', 'origin', 'main'] is git push origin main. It finds what code says, not what it hides.
 */
export function concernsOfCode(code: string, workspace: string | readonly string[], folder?: string): Concern[] {
  const words = code.split(/[^\w.@/:=%+~-]+/).filter(Boolean)
  const lines = new Set<string>()
  for (const [n, word] of words.entries()) {
    const program = programOf(word)
    if (HAS_COMMANDS.has(program) || ASKED_BY_WORDS.has(program)) lines.add(words.slice(n, n + WORDS_IN_CODE).join(' '))
  }
  if (lines.size > MOST_IN_CODE) return [data(TOO_LONG)]
  const found = [...lines].flatMap((line) => concernsOf(line, workspace, folder)).filter(({ unread }) => !unread)
  return DATABASE_IN_CODE.test(code) && DESTROYS_DATA.test(code) ? [...found, data('Delete data?')] : found
}

/** Words of a command that changes something elsewhere or takes something away, like push of $X push origin main. */
const ASKING =
  /^(?:push|publish|unpublish|deploy|deployments?|merge|release|promote|rollback|rollout|apply|destroy|delete|del|remove|rm|rmi|drop|truncate|purge|prune|reset|restore|down|uninstall|revoke|db|sql|psql)$|:(?:deploy|prod(?:uction)?|publish|release|push|reset|drop)\b|^(?:db|prod(?:uction)?):|^-(?=\w*r)(?=\w*f)[a-z]+$/i

/**
 * What a call whose program, or whose command, Vecdo cannot tell may do that is asked, by what the line shows:
 * git $(echo push) … hides the command of a program that has some to ask about, and $X push origin main says what it
 * does, `null` for both, as Vecdo cannot tell what they do. Where the line shows the name of the program, like $ADB of
 * ADB="$SDK/adb", only what that one does counts.
 */
function hidesAsked(call: Call, line: string, at: Place, dialect: Dialect): Concern[] | null {
  if (dialect !== 'sh') return null
  const ran = runs(call.words)
  if (!/[$`*?[]/.test(ran.path)) return null
  const programs = shownPrograms(ran.path, line)
  if (programs === null) return ran.args.some((arg) => ASKING.test(arg)) ? null : []
  return programs.flatMap((program) => askedIn(`${program} ${wordsShown(ran.args)}`, at))
}

/** The same of all calls in a text of sh that stands in the line, like that of bash -c or what comes in after <<. */
function hiddenIn(text: string, at: Place): Concern[] | null {
  const hidden = callsOf(text, 'sh').filter((call) => namedByVariable(call, text) === null)
  const says = hidden.map((call) => hidesAsked(call, text, at, 'sh'))
  return says.includes(null) ? null : says.flatMap((each) => each ?? [])
}

/** Whether a call gives its words to a function of its line, or makes them those of the line itself, like set -- a b. */
const handsOn = ([first = '', ...args]: readonly string[], line: string): boolean =>
  first === 'set' ? args.includes('--') : mayDefine(first, [line])

/** The words that a text of sh gets, where it names them, like "$@" and ${1}. */
const GIVEN_WORDS = /^\$(?:[@*]|\{[@*](?::\d+)?\})$/
const GIVEN_WORD = /\$(?:([1-9])|\{([1-9])\})/g

/** Words in which those that a text gets stand in the place of "$@", "$1" and the like. */
const withGiven = (words: readonly string[], given: readonly string[]): string[] =>
  words.flatMap((word) =>
    GIVEN_WORDS.test(word)
      ? given
      : [word.replace(GIVEN_WORD, (_, bare?: string, braced?: string) => given[Number(bare ?? braced) - 1] ?? '')],
  )

/**
 * What a text of sh may run that it does not say itself: where it has something like "$@", git "$@" or eval "$1", which
 * Vecdo cannot tell, each of the words that the line gives it, like those of sh -c '"$@"' _ rm -rf dist and of
 * sh with-env.sh git push, and each that it gives its own functions, may begin a command. `null` where nobody can tell.
 * In a file (`isFile`), a program is often named by a variable, and nothing says that this hides something.
 */
function mayRunIn(text: string, given: readonly string[], at: Place, isFile: boolean): Concern[] | null {
  const calls = callsOf(text, 'sh')
  const own = calls.map((call) => ownWords(call).own)
  const open = own.filter((words, n) => {
    const { path, args } = runs([...words])
    const runsText = path === 'eval' || SHELLS.has(nameOfProgram(path, 'sh'))
    return namedByVariable(calls[n] as Call, text) === null || (runsText && args.some((arg) => arg.includes('$')))
  })
  if (open.length === 0) return []
  const hidden = isFile ? [] : hiddenIn(text, at)
  if (hidden === null) return null
  const lines = new Set<string>()
  const handed = own.flatMap((words) => (handsOn(words, text) ? [withGiven(words.slice(1), given)] : []))
  for (const words of [given, ...handed])
    for (let from = 0; from < words.length; from++) {
      const rest = words.slice(from)
      for (const each of [rest, ...open.map((call) => withGiven(call, rest))]) lines.add(wordsShown(each))
      // As eval reads them.
      lines.add(rest.join(' '))
    }
  const start = { ...at, line: text }
  const placed = placedIn(calls, start)
  if (!isFile) {
    const { texts, rests } = textsIn(text, placed, shownIn(text, placed, 'sh'))
    for (const one of [...texts, ...rests]) lines.add(one)
  }
  const says = saysAsked(lines, [{ call: calls[0] as Call, at: start }], 'sh')
  return says && [...hidden, ...says]
}

/**
 * Whether PowerShell runs something here that Vecdo cannot tell, also after it put in what the line says of its variables
 * (`powershell.ts`): a program by a variable, like & $runner push, a script in a folder that nobody says, or the command
 * of a program that has some to ask about, like git $args.
 */
function hidesWhatRuns(call: Call): boolean {
  const [first = '', sign = ''] = call.words
  if (call.shown || (/^\$env:/i.test(first) && /=$/.test(sign))) return false
  const { path, args, inner } = runs(call.words)
  if (inner !== null) return false
  const program = nameOfProgram(path, 'powershell')
  if (/[$`]/.test(path))
    return (
      /[$`]/.test(path.split(/[\\/]/).at(-1) ?? '') || (languageOf(path) !== undefined && !HAS_COMMANDS.has(program))
    )
  return /[$`]/.test(verbOf(program, args) ?? '')
}

/** What $(which node) and the like print: the program of that name, as a shell finds it by the name alone. */
const PRINTS_PROGRAM = /\$\(\s*(?:which|command\s+-v|type\s+-p)\s+["']?([\w.+-]+)["']?\s*(?:2>\s*\/dev\/null\s*)?\)/

/** $HOME as a value names it. */
const HOME_NAMED = /\$(?:HOME(?!\w)|\{HOME\})/g

/** A value with the name of the program in place of $(which node), where the line does not make `which` another one. */
function printedProgram(value: string | undefined, line: string): string | undefined {
  const own = ['which', 'command', 'type'].some((name) => mayDefine(name, [line])) || /\b(alias|enable)\b/.test(line)
  return own ? value : value?.replace(PRINTS_PROGRAM, '$1')
}

/** The programs that a word with a variable may name, with the words after them, where the line shows them all. */
function shownPrograms(word: string, line: string, depth = 0): string[] | null {
  const text = word.trim()
  const printed = PRINTS_PROGRAM.exec(text)
  if (printed && printed[0] === text) return printedProgram(text, line) === text ? null : [printed[1] ?? '']
  const [first = '', ...rest] = text.split(/\s+/)
  // The last part of a path, whatever its folder is.
  const name = first.slice(first.lastIndexOf('/') + 1)
  if (/^[\w.+-]+$/.test(name)) return [[name, ...rest.map((each) => (/[$`]/.test(each) ? 'x' : each))].join(' ')]
  const variable = /^\$(?:([A-Za-z_]\w*)|\{([A-Za-z_]\w*)\})$/.exec(text)
  const given = variable?.[1] ?? variable?.[2]
  if (!given || depth > 3 || setsOtherwise(given, line.replace(forLoopsOf(given), ' '))) return null
  const looped = forLists(given, line)
  const values = [...valuesOfWhole(given, line), ...(looped ?? [])]
  if (looped === null || values.length === 0) return null
  const named = values.map((value) => shownPrograms(value, line, depth + 1))
  return named.some((each) => each === null) ? null : [...new Set(named.flatMap((each) => each ?? []))]
}

/** The values that a line gives a variable, see `valuesOf`, also $(which node) without quotes as a whole. */
function valuesOfWhole(name: string, line: string): string[] {
  const whole = [...line.matchAll(new RegExp(`(?<![\\w$])${name}="?(\\$\\([^()"]*\\))"?(?=[\\s;&|)]|$)`, 'g'))]
  return whole.length > 0 && whole.length === valuesOf(name, line).length
    ? whole.map(([, value = '']) => value)
    : [...valuesOf(name, line)]
}

/** A call of a line, with where it runs. */
interface Placed {
  call: Call
  at: Place
  /** The other places where it may run, as the line may not go everywhere that it says, see `goAlong`. */
  also?: Place[]
}

/** The calls with one place each, for every place where they may run. */
const eachPlace = (placed: readonly Placed[]): Placed[] =>
  placed.flatMap(({ call, at, also = [] }) => [at, ...also].map((place) => ({ call, at: place })))

/**
 * A line of sh without the texts after <<'EOF', in which nothing is a command, like "in that case" of a commit message
 * or 1 << 2 of python: also in "$(cat <<'EOF' … EOF)", but not where a << stands in quotes itself or after a #.
 */
export function withoutQuotedTexts(line: string): string {
  const inCat = String.raw`("\$\(cat\s+<<-?[ \t]*(['"])(\w+)\2[ \t]*\n)(?:[\s\S]*?\n)??(\t*\3\n?[ \t]*\)")`
  const plain = String.raw`((?<!<)<<(?!<)-?[ \t]*(['"])(\w+)\6[^\n]*\n)(?:[\s\S]*?\n)??(\t*\7)(?=\n|$)`
  const others = String.raw`\\[\s\S]|'[^']*'|"(?:\\[\s\S]|[^"\\])*"|(?<![^\s;|&(])#[^\n]*`
  const all = new RegExp(`${inCat}|${plain}|${others}`, 'g')
  return line.replace(all, (found: string, a?: string, _b?, _c?, d?: string, e?: string, _f?, _g?, h?: string) =>
    a !== undefined ? a + d : e !== undefined ? e + h : found,
  )
}

/** A line of sh without what stands in quotes, in the text of a heredoc or after a #. */
function withoutTexts(line: string): string {
  const word = String.raw`(?<!<)<<(?!<)-?[ \t]*(['"]?)([\w.-]+)\1([^\n]*)\n(?:[\s\S]*?\n)??[ \t]*\2(?=\n|$|\))`
  const others = String.raw`\\[\s\S]|'[^']*'|"(?:\\[\s\S]|[^"\\])*"|(?<![^\s;|&(])#[^\n]*`
  return withoutQuotedTexts(line).replace(new RegExp(`${word}|${others}`, 'g'), (found, _quote, end?, rest?: string) =>
    end !== undefined ? ` ${withoutTexts(rest ?? '')}\n` : found.startsWith('#') ? '' : '""',
  )
}

/**
 * Whether each cd and pushd of a line counts for all that comes after it, by a rule of what does and never of what does
 * not: only one that begins a statement outside of ( … ), { … }, a branch, a loop and a function, with nothing in its
 * statement that runs it aside, like & after it or | behind it; or after && in the last statement without an ||. As the
 * last look at this found cd web && npm run dev & npm run check, which runs check in the folder of before.
 */
function movesPlainly(line: string, moves: number): boolean {
  const bare = withoutTexts(line)
  const isMove = /(?<![^\s;&|(){}`!])(cd|pushd|chdir)(?![^\s;&|)}`])/g
  if ([...bare.matchAll(isMove)].length !== moves || /(?<![\w-])popd(?![\w-])|\bcd\s+-(\s|;|&|$)/.test(bare))
    return false
  const last = bare.trimEnd().length
  let end = 0
  return bare.split(/(?<!;);(?!;)|\n/).every((statement) => {
    const start = end
    end += statement.length + 1
    const [first] = statement.matchAll(isMove)
    if (!first) return true
    const before = bare.slice(0, start + first.index)
    if (/[(){}`]|(?<![^\s;&|])(if|then|else|elif|case|for|while|until|do|select|function|coproc)(?!\S)/.test(before))
      return false
    // Of > and <, & is no end of a command, like 2>&1 and &>.
    const rest = statement.replace(/[<>]&|&>/g, '').replaceAll('&&', ' and ')
    if (rest.includes('&') || /^\s*(cd|pushd|chdir)\b[^&|]*\|(?!\|)/.test(rest)) return false
    return (
      /^\s*$/.test(statement.slice(0, first.index)) || (end > last && !statement.includes('||') && !rest.includes('|'))
    )
  })
}

/** Whether a call may change the folder in another way than cd itself: command cd, or a file or a text that runs here. */
function movesFolder({ words }: Call, at: Place): boolean {
  const { path, args } = runs(words)
  const moves = /\b(cd|pushd|popd|chdir|source|eval)\b|(^|[\s;&|])\.\s/
  if (CHANGES_FOLDER.has(path) || path === 'popd') return true
  if (path === 'eval') return moves.test(args.join(' '))
  if (path !== 'source' && path !== '.') return false
  const text = diskText(placeOf(args[0] ?? '', at))
  return text === null || moves.test(text) || /\bcd\b/.test(at.line ?? '')
}

/** Where a line may be: the folder, and those that popd and Pop-Location go back to from there. */
interface Spot {
  at: Place
  left: readonly Place[]
}

/** In how many places a line may be before Vecdo cannot tell where. */
const MANY_SPOTS = 8

/** The places of both, each once, those of `spots` first. */
function eitherOf(spots: Spot[], others: readonly Spot[]): Spot[] {
  const isSame = (one: Place, other: Place) =>
    one === other || (one.folder === other.folder && !one.unsure === !other.unsure && !one.inGit === !other.inGit)
  const isKnown = (known: readonly Spot[], { at, left }: Spot) =>
    known.some(
      (spot) =>
        isSame(spot.at, at) &&
        spot.left.length === left.length &&
        spot.left.every((place, n) => isSame(place, left[n] ?? at)),
    )
  let all = spots
  for (const spot of others) if (!isKnown(all, spot)) all = [...all, spot]
  const [first] = all
  return all.length > MANY_SPOTS && first ? [anywhere(first.at)] : all
}

/** Somewhere that Vecdo cannot tell, with nothing known of where popd goes from there. */
function anywhere(at: Place): Spot {
  return { at: { ...at, unsure: true }, left: [] }
}

/**
 * Whether what is judged in `known` is judged at least as strictly as in each of `spots`: there itself, in a folder
 * around it, from which .. leaves the task sooner, or where Vecdo cannot tell the place.
 */
function covers(known: readonly Spot[], spots: readonly Spot[]): boolean {
  const isAround = (one: Place, other: Place) =>
    one.unsure === true || (!other.unsure && !one.inGit === !other.inGit && isWithin(one.folder, other.folder))
  return spots.every(({ at, left }) =>
    known.some(
      (spot) =>
        isAround(spot.at, at) &&
        spot.left.length <= left.length &&
        spot.left.every((place, n) => isAround(place, left[left.length - spot.left.length + n] ?? at)),
    ),
  )
}

/** What a call of a line does to the folder of those after it: the name and the words of cd, pushd, popd and the like. */
interface Move {
  name: string
  rest: string[]
  /** It may not go anywhere, like after another word, as command or time, or with words that it does not take. */
  maybe?: true
}

/** Where output goes without a file that may not be made. */
const SINK = /^(?:\/dev\/(?:null|stdout|stderr|tty|fd\/\d)|nul|\$null)$/i
/** A drive alone, which cmd and PowerShell go to: the folder of it where they were last. */
const DRIVE = /^[a-z]:$/i
/** The options of the commands of PowerShell that go somewhere, but for those that take no value. */
const GOES_VALUED = /^(?!pa(?:s|$)|v|d|u)/

/** The words of cd, pushd, popd and the like that are no options, nor their values. */
function namesIn(rest: readonly string[], dialect: Dialect): string[] {
  if (dialect !== 'powershell') return rest.filter((word) => !(dialect === 'sh' ? /^-/ : /^[-/]/).test(word))
  const names: string[] = []
  for (let n = 0; n < rest.length; n++) {
    const word = rest[n] ?? ''
    const [, option, inline] = /^-([a-z]+)(?::(.*))?$/is.exec(word) ?? []
    const name = option?.toLowerCase()
    if (name === undefined) names.push(word)
    else if (/^(?:pat?h?|l.*|pspath)$/.test(name)) names.push(inline || (rest[++n] ?? ''))
    else if (GOES_VALUED.test(name) && !inline) n++
  }
  return names
}

/** What runs a text in the shell of the line, and the words of a text that goes somewhere. */
const RUNS_TEXT = new Set(['eval', 'invoke-expression', 'iex'])
const GOES = /(?<![\w-])(?:cd|chdir|pushd|popd|sl|(?:set|push|pop)-location)(?![\w-])/i

function moveOf({ words, inputs = [], outputs = [] }: Call, dialect: Dialect): Move | null {
  const moves = (name: string) => CHANGES_FOLDER.has(name) || name === 'popd' || name === 'pop-location'
  const [program = '', ...all] = words
  const name = dialect === 'sh' ? program : nameOfProgram(program, dialect)
  if (dialect !== 'sh' && DRIVE.test(program) && all.length === 0) return { name: 'drive', rest: [program] }
  // PowerShell has them without a space as names of their own.
  if (dialect === 'powershell' && /^cd(?:\.\.|\\|~)$/i.test(program)) return { name: 'cd', rest: [program.slice(2)] }
  if (moves(name)) {
    // The files of < and > stand after the other words.
    const files = [...inputs, ...outputs]
    const rest = all.slice(0, Math.max(all.length - files.length, 0))
    const names = namesIn(rest, dialect).filter((word) => !/^\+\d+$/.test(word))
    const most = /^pop/.test(name) ? 0 : 1
    // cd of cmd takes a name with spaces without quotes.
    const isMore = names.length > most && !(dialect === 'cmd' && /^c/.test(name))
    const fails = isMore || files.some((file) => !SINK.test(file))
    return { name, rest, ...(fails ? { maybe: true } : {}) }
  }
  if (RUNS_TEXT.has(name)) return GOES.test(all.join(' ')) ? { name, rest: all, maybe: true } : null
  if (dialect !== 'sh' || !words.some(moves)) return null
  const { path, args } = runs(words)
  return moves(path) ? { name: path, rest: args, maybe: true } : null
}

/** What went on while Vecdo went along a line, for what runs again or later in it. */
interface Along {
  /** Where each call may run. */
  spots: Spot[][]
  /** Everywhere that the line may be. */
  all: Spot[]
  /** Where each part that may begin again ended. */
  again: Map<Part, Spot[]>
  /** Where something that runs later, like a function, may leave the line. */
  strays: Spot[]
  /** Something in the line runs again or later. */
  returns: boolean
  /** What runs again or later begins nowhere else than was known before. */
  settled: boolean
  /** How often Vecdo went along it before. */
  times: number
}

function isFolder(path: string): boolean {
  try {
    return statSync(path, { throwIfNoEntry: false })?.isDirectory() === true
  } catch {
    return false
  }
}

/** The folders to which env -C and sudo -D go before they start their program, each from the one before it. */
function foldersOfEnv(words: readonly string[]): string[] {
  const folders: string[] = []
  const wrappers = words.slice(0, withoutWrappers(words).start)
  let short: RegExp | undefined
  for (const [n, word] of wrappers.entries()) {
    const name = programOf(word)
    if (WRAPPERS.has(name))
      short = name === 'env' ? /^-[a-z0]*C(.*)$/s : name === 'sudo' ? /^-[A-Za-z]*D(.*)$/s : undefined
    const found = short?.exec(word) ?? (short && /^--chdir(?:=(.*))?$/s.exec(word))
    const folder = found && (found[1] || words[n + 1])
    if (folder) folders.push(folder)
  }
  return folders
}

/** The folder in which pwsh -WorkingDirectory begins. */
function folderOfPwsh(words: readonly string[], dialect: Dialect): string | undefined {
  const at = words.findIndex((word) => /^pwsh(?:-preview)?$/.test(nameOfProgram(word, dialect)))
  for (let n = at + 1; at >= 0 && n < words.length; n++) {
    const [, name = '', inline] = /^(?:--?|\/)(\w+)(?::(.*))?$/s.exec(words[n] ?? '') ?? []
    if (/^(?:wd|wo\w*)$/i.test(name)) return inline || words[n + 1]
    // What comes after these is its text or its script.
    if (/^(?:c|command|cwa|commandwithargs|e|ec|encodedcommand|f|file)$/i.test(name)) return undefined
  }
  return undefined
}

/** Leaves what it stands in, like exit in cd web || exit 1. */
const LEAVES = new Set(['exit', 'return', 'break', 'continue', 'throw', 'goto'])
/** The words of the shell itself, which make no folder, and what takes folders away, which are not there after it. */
const MAKES_NONE = new Set(
  'for select case esac done fi while until if else { } ( ) exit return break continue wait sleep kill trap'.split(' '),
)
const TAKES_AWAY = new Set(['rm', 'rmdir', 'rd', 'remove-item', 'ri'])
/** Goes well wherever it runs, so that what comes after && runs. */
const GOES_WELL = new Set(['echo', 'printf', 'true', ':', 'export', 'write-host', 'write-output'])

/**
 * Goes along the calls of a line with every place where it may be: a command that may not run, or that has a shell of
 * its own, leaves the line where it was or where that command goes, and what comes after it is judged for both. `before`:
 * what the same found the last time, for what runs again or later. What begins somewhere new each time, like cd .. in a
 * loop, may be anywhere.
 */
function goAlong(calls: readonly Call[], start: Place, before?: Along): Along {
  const { dialect } = start
  const found: Along = {
    spots: [],
    all: [],
    again: new Map(),
    strays: [],
    returns: false,
    settled: before !== undefined,
    times: before === undefined ? 0 : before.times + 1,
  }
  let spots: Spot[] = [{ at: start, left: [] }]
  // What a text or a file gives the names of the line, nobody knows yet.
  const takesIn = calls.some(({ words }) =>
    GIVES_NAMES.has(words.find((word) => !ASSIGNMENT.test(word) && !PASSED.has(word)) ?? ''),
  )
  const open: { part: Part; before: Spot[]; from: Spot[]; sure: boolean; during: Spot[]; leaves?: true }[] = []
  /** Something in the line runs later, from wherever the line is then. */
  let runsLater = false
  const parts = new Set<Part>()
  /** The call before: the part in which it stands, and whether it goes well for sure, which is looked at only then. */
  let last: { within: Part | null; goesWell: () => boolean } | undefined
  /** Where the last try { … } began, whose catch runs there where its first command failed. */
  let tried: Spot[] = []
  /** The folders that mkdir of the line makes and rm takes away, and whether something else in it may have made any. */
  const made = new Set<string>()
  const gone = new Set<string>()
  let mayMake = false
  const looked = new Map<string, boolean>()
  const isOnDisk = (folder: string) => {
    const known = looked.get(folder) ?? isFolder(folder)
    looked.set(folder, known)
    return known
  }
  const isMadeHere = (folder: string) => made.has(folder) || [...made].some((path) => isWithin(folder, path))
  const isGone = (folder: string) => [...gone].some((path) => isWithin(path, folder))
  const isThere = ({ folder }: Place) =>
    isMadeHere(folder) || (!isGone(folder) && (start.workspace.includes(folder) || isOnDisk(folder)))
  const isOutside = ({ folder }: Place) => !start.workspace.some((path) => isWithin(path, folder))
  /** Nothing is where it goes, so that it stays: told where Vecdo sees that, or where staying is outside of the task. */
  const mayFail = (from: Place, to: Place) =>
    !to.unsure && to !== from && !isThere(to) && (isOutside(from) || (!mayMake && isOnDisk(from.folder)))

  const end = () => {
    const ended = open.pop()
    if (!ended) return
    const { part } = ended
    parts.delete(part)
    const after = part.tries ? eitherOf(spots, ended.during) : spots
    if (part.loops) {
      const isNew = before !== undefined && !covers(ended.from, after)
      if (isNew) found.settled = false
      found.again.set(part, isNew ? [anywhere(start)] : after)
    }
    if (part.runs === 'later' && eitherOf(ended.before, after) !== ended.before)
      found.strays = eitherOf(found.strays, after)
    if (part.tries) tried = ended.before
    if (ended.leaves) spots = ended.before
    else spots = eitherOf(after, ended.sure ? [] : ended.before)
  }
  const begin = (part: Part) => {
    const outer = spots
    const follows = part.after === '&&' && last !== undefined && last.within === part.within
    const sure = part.runs === 'surely' || (follows && last?.goesWell() === true)
    if (part.after === '||') {
      const around = open.findLast((each) => each.part === part.within)
      spots = eitherOf(spots, around?.part.fails ? around.during : tried)
    }
    if (part.loops || part.runs === 'later') found.returns = true
    if (part.runs === 'later') runsLater = true
    if (part.loops) spots = eitherOf(spots, before?.again.get(part) ?? [])
    if (part.runs === 'later') spots = eitherOf(spots, before?.all ?? [])
    open.push({ part, before: outer, from: spots, sure, during: part.early ? spots : [] })
    parts.add(part)
  }

  for (const call of calls) {
    // The parts that ended before this call, and those that begin with it.
    const path: Part[] = []
    let part = call.part ?? null
    for (; part && !parts.has(part); part = part.within) path.unshift(part)
    while (open.length > 0 && open.at(-1)?.part !== part) end()
    for (const each of path) begin(each)
    const [program = '', ...args] = call.words
    const isTrap = dialect === 'sh' && program === 'trap'
    if (isTrap) found.returns = runsLater = true
    const froms = [call.from, ...(dialect === 'sh' ? foldersOfEnv(call.words) : []), folderOfPwsh(call.words, dialect)]
    const started = froms.reduce<Spot[]>(
      (all, from) => (from === undefined ? all : all.map(({ at, left }) => ({ at: inFolder(at, from), left }))),
      spots,
    )
    found.spots.push(isTrap ? eitherOf(spots, before?.all ?? []) : started)
    for (const each of open) if (each.part.fails) each.during = eitherOf(each.during, spots)

    const move = moveOf(call, dialect)
    if (move) {
      const from = spots
      // Another drive only with /d: cd alone changes where cmd is on that drive, and stays on its own.
      if (dialect === 'cmd' && /^c/.test(move.name) && !move.rest.some((word) => /^\/d$/i.test(word))) {
        const [drive] = namesIn(move.rest, dialect)
        const isOther = ({ at }: Spot) => !at.folder.toLowerCase().startsWith((drive ?? '').slice(0, 2).toLowerCase())
        if (/^[a-z]:/i.test(drive ?? '') && spots.some(isOther)) move.maybe = true
      }
      const named = takesIn ? move : withNamed(move, call, start)
      spots = from.flatMap((spot) => {
        const next = movedBy(named, spot)
        return move.maybe || mayFail(spot.at, next.at) ? [next, spot] : [next]
      })
      spots = eitherOf([], spots)
      if (before && !open.some((each) => each.part.runs === 'later')) spots = eitherOf(spots, before.strays)
    }
    found.all = eitherOf(eitherOf(found.all, found.spots.at(-1) ?? []), spots)
    for (const each of open) if (each.part.tries) each.during = eitherOf(each.during, spots)

    const name = dialect === 'sh' ? program : nameOfProgram(program, dialect)
    const makes = dialect === 'sh' && name === 'mkdir'
    const takes = TAKES_AWAY.has(name)
    // mkdir makes one that is not there yet, in a folder that is.
    const isNew = (at: Place, arg: string) => {
      const { folder } = inFolder(at, arg)
      return !at.unsure && !isThere({ ...at, folder }) && isThere({ ...at, folder: dirname(folder) })
    }
    const names = args.filter((arg) => !arg.startsWith('-'))
    const isMade =
      makes &&
      (names.length < args.length
        ? args.some((arg) => /^-\w*p|^--parents$/.test(arg))
        : !mayMake && spots.every(({ at }) => names.every((arg) => isNew(at, arg))))
    if (makes || takes)
      for (const { at } of spots)
        for (const arg of names) {
          const { folder } = inFolder(at, arg)
          if (makes) made.add(folder)
          else {
            made.delete(folder)
            gone.add(folder)
          }
        }
    const isOwn = KEEPS_FILES.has(name) || MAKES_NONE.has(name) || (args.length === 0 && ASSIGNMENT.test(program))
    if (!move && !takes && !isOwn) mayMake = true
    const there = spots
    const goesWell = () => (move ? there.every(({ at }) => !at.unsure && isThere(at)) : isMade || GOES_WELL.has(name))
    last = call.part?.runs === 'surely' ? { within: call.part.within, goesWell } : undefined
    if (LEAVES.has(name)) {
      const left = open.findLast((each) => !each.sure)
      if (left?.part.after === '||') left.leaves = true
    }
  }
  while (open.length > 0) end()
  if (before && runsLater && !(covers(before.all, found.all) && covers(before.strays, found.strays))) {
    found.settled = false
    // One or two more times may find all places, like those of a function that is called after a cd.
    if (found.times >= GROWS_TIMES) {
      found.all = [anywhere(start)]
      if (found.strays.length > 0) found.strays = [anywhere(start)]
    }
  }
  return found
}

/** How often Vecdo goes along a line whose parts run again or later, before it cannot tell where they do. */
const MANY_TIMES = 5
/** So often new places may come for what runs later, and after that it may be anywhere. */
const GROWS_TIMES = 3

/** How many times a line may go into another folder, and how long the path of one may be, to be looked for on the disk. */
const MANY_MOVES = 100
const LONGEST_PATH = 4_096

/** A place of PowerShell that is no folder, like a key of the registry: programs run in the folder of before there. */
const NO_FOLDER =
  /^(?:(?:[\w.]+\\)?(?:registry|environment|alias|function|variable|certificate|wsman)::|(?:hk\w+|env|alias|function|variable|cert|wsman):)/i

/** What runs a file or a text in the shell of the line, which may give its names any value. */
const GIVES_NAMES = new Set(['.', 'source', 'eval', 'trap'])

/** A move to "$D/x" with the path in the place of its name, where that is one whatever the line did before. */
function withNamed(move: Move, call: Call, at: Place): Move {
  const [target = ''] = namesIn(move.rest, at.dialect)
  const isNamed = at.dialect === 'sh' && !standing && target[0] === '$' && !RUNS_TEXT.has(move.name)
  // A $ in '…' is text, and no folder is called so.
  const isText = call.marked?.get(target)?.includes(AS_TEXT) !== false
  const path = isNamed && !isText ? pathNamed(target, at) : null
  return path === null ? move : { ...move, rest: move.rest.map((word) => (word === target ? path : word)) }
}

/**
 * The path that a word of sh names, where it is one and the same wherever the line is and whatever it did: below the folder
 * of temporary files, as the guard gives it, or below one that the line says as a whole path before anything else, like
 * D=/tmp/a; cd "$D/b". `null` for every other, which may be empty, or the folder in which the line was then.
 */
function pathNamed(word: string, at: Place): string | null {
  const line = at.line ?? ''
  const one = variableAt(word, 0)
  if (one?.rest !== '') return null
  const { name } = one
  const others = [...(judgedNow()?.lines ?? [])].filter((each) => each !== line)
  if (others.some((each) => touches(name, each))) return null
  let folder: string | undefined
  if (name === 'TMPDIR') folder = touches(name, line) ? undefined : temporaryOf(at.workspace)
  else if (setFirst(line, at).has(name) && !setsOtherwise(name, line)) {
    const values = valuesOf(name, line)
    folder = values.length === 1 ? values[0] : undefined
  }
  const path = `${folder ?? ''}${word.slice(one.end)}`
  return folder?.startsWith('/') && /^[\p{L}\p{N}\p{M}_@%+=:,./-]+$/u.test(path) ? path : null
}

/** Where a line is after cd, pushd, popd or the like. */
function movedBy({ name, rest }: Move, { at, left }: Spot): Spot {
  const unsure = { ...at, unsure: true }
  if (RUNS_TEXT.has(name)) return { at: unsure, left: left.map((place) => ({ ...place, unsure: true })) }
  if (name === 'drive') {
    const isHere = sep === '\\' && at.folder.slice(0, 2).toLowerCase() === rest[0]?.toLowerCase()
    return { at: isHere ? at : unsure, left }
  }
  // Without options of cd: -P of sh, /d of cmd, -Path of PowerShell.
  const names = namesIn(rest, at.dialect)
  const target = at.dialect === 'cmd' && /^c/.test(name) && names.length > 0 ? names.join(' ') : names[0]
  // Another stack than that of popd alone, by its name.
  const isNamed = at.dialect === 'powershell' && rest.some((word) => /^-s/i.test(word))
  if (name === 'popd' || name === 'pop-location') {
    const back = left.at(-1)
    // One of another line, or by its number or the name of its list; and for whoever is shown what runs, any.
    const isKnown = back !== undefined && !standing && !rest.some((word) => /^[-+]/.test(word))
    return { at: isKnown ? back : unsure, left: isNamed ? left : left.slice(0, -1) }
  }
  const pushes = name === 'pushd' || name === 'push-location'
  // pushd -n of bash goes nowhere, but popd goes there then, and other shells do not know it.
  if (pushes && at.dialect === 'sh' && rest.includes('-n'))
    return { at: unsure, left: [...left, target === undefined ? unsure : inFolder(at, target)] }
  const stack = isNamed ? (pushes ? left : []) : pushes ? [...left, at] : left
  if (pushes && (target === undefined || /^[-+]\d/.test(target))) {
    if (at.dialect !== 'sh') return { at, left: stack }
    // In sh, with nothing or a number, it goes to one that it left, and puts the others in another order.
    return { at: unsure, left: stack.map((place) => ({ ...place, unsure: true })) }
  }
  if (at.dialect === 'powershell' && /^\w{2,}:|::/.test(target ?? ''))
    return { at: NO_FOLDER.test(target ?? '') ? at : unsure, left: stack }
  // A name without / . or .. first goes to a folder of CDPATH where it has one, as the re-review of ad28958 found
  // export CDPATH=/tmp/x; cd scripts; ./test.sh run /tmp/x/scripts/test.sh: a folder that Vecdo cannot tell. Not a
  // whole path with a drive on Windows, like C:/work of Git Bash, which is not searched either.
  const whole = /^([/~]|\.\.?(\/|$))/.test(target ?? '') || (sep === '\\' && /^[A-Za-z]:[\\/]/.test(target ?? ''))
  const searched = at.dialect === 'sh' && target !== undefined && !whole && hasCdPath(at)
  // cd without a folder goes home, as the re-review of the freedom fixes found.
  return { at: searched ? unsure : inFolder(at, target ?? '~'), left: stack }
}

/**
 * The calls of a line with where each runs, after a cd before it: also in other places, where the line may be there too
 * (`also`), so that what it does counts by the strictest of them.
 */
function placedIn(calls: Call[], start: Place): Placed[] {
  let along = goAlong(calls, start)
  if (along.returns && along.all.some(({ at }) => at !== start)) {
    for (let times = 1; times < MANY_TIMES && !along.settled; times++) along = goAlong(calls, start, along)
    if (!along.settled) along.spots = along.spots.map(() => [anywhere(start)])
  }
  if (!standing)
    return calls.map((call, n) => {
      const [first, ...others] = along.spots[n] ?? []
      const also = others.map(({ at }) => at)
      return { call, at: first?.at ?? start, ...(also.length > 0 ? { also } : {}) }
    })
  // For whoever is shown what runs, Vecdo does not tell for which calls another cd counts, as the hunt for this found
  // (cd scripts && ls); sh build.sh. Nor where a name goes from a folder that it cannot tell, or one that fails.
  const moves = calls.filter(({ words: [word = ''] }) => /^(cd|pushd|chdir)$/.test(word)).length
  // Nor of a line that goes into more folders than anybody writes: to look for each of them could take minutes.
  if (moves > MANY_MOVES) return calls.map((call) => ({ call, at: { ...start, unsure: true } }))
  const plainly = moves === 0 || movesPlainly(start.line ?? '', moves)
  let lost = false
  return calls.map((call, n) => {
    const [first = { at: start, left: [] }, ...others] = along.spots[n] ?? []
    const at = lost || others.length > 0 ? { ...first.at, unsure: true } : first.at
    const move = moveOf(call, start.dialect)
    if (move && !/^pop/.test(move.name) && !move.maybe) {
      const { at: next } = movedBy(move, { at, left: [] })
      const isWhole = /^[/~]/.test(move.rest.find((word) => !word.startsWith('-')) ?? '~')
      const isThere = next.folder.length <= LONGEST_PATH && lstatOf(realOf(next.folder))?.isDirectory() === true
      if (next !== at) lost = (at.unsure === true && !isWhole) || !plainly || !isThere
    } else if (move || movesFolder(call, at)) lost = true
    return { call, at }
  })
}

/**
 * While a line is judged: its calls and those of the lines that it runs, which may write a script that it runs, like
 * echo '…' > x.sh before sh x.sh, as the re-review of ead0d89 found; and the calls that are being judged, which run it.
 */
let judging: {
  calls: Placed[]
  running: Call[]
  /** When reading the line began, in the work of the thread and on the clock, see `inTime`. */
  started: { work: number; clock: number }
  /** The lines of the calls, each once. */
  lines: Set<string>
  /** One of them sets HOME, see `setsHome`. */
  home: boolean
  /** What git said about the repositories of the line, see `gitKeeps`, and how often it ran. */
  git: Map<string, unknown>
  gitRuns: number
  /** What does not change while the line is judged, found once, see `once`. */
  memo: Map<string, Map<string, unknown>>
  /** The calls that may change what git runs, see `changesWhatGitRuns`: of the first `seen` calls. */
  gitWriters: { seen: number; found: { placed: Placed; always: boolean }[] }
  /** The lines in their order, and how many of the first `seen` name a variable or build names, see `linesAbout`. */
  lineList: string[]
  about: Map<string, { seen: number; count: number }>
  /** What the words of a call name, see `namingOf`, for each place, with the `versionOf` they were found for. */
  naming: WeakMap<Place, Map<string, { version: string; naming: Naming }>>
  /** Where each call is in its line, and whether that line runs its calls once and in their order, see `runsAfter`. */
  order: WeakMap<Call, { line: { straight: boolean }; index: number }>
  /** The words of calls that write nothing where launchd or systemd start it, see `autostartWrites`, for each place. */
  autostart: WeakMap<Place, Set<string>>
  /** What each call judged so far writes to each file, and whether that read what grows, see `writesTo`. */
  written: Map<string, { placed: Placed; write: Write | undefined; varies: boolean }[]>
  /** The whole paths of the words of a call, see `placeOf`, for each place. */
  places: WeakMap<Place, Map<string, string>>
  /** Each line judged so far is one of sh. */
  allSh: boolean
} | null = null

/**
 * What does not change while one line is judged, found once for it: what the disk says, like the place of a path
 * through the links on its way or the text of a file, and what Vecdo reads of a line, like the values of a variable.
 * Found again for each write and each run, a long line of many of them took seconds and then was asked, as the re-check
 * of 8f5084e found. Outside a judgement it is found each time. `kind` tells what is found, `key` of what.
 */
function once<T>(kind: string, key: string, find: () => T): T {
  const memo = judging?.memo
  if (!memo) return find()
  judgingWork.looks++
  let kept = memo.get(kind)
  if (!kept) {
    kept = new Map()
    memo.set(kind, kept)
  }
  // With whether finding it read what grows while the line is judged, which reading it again does too (`writesTo`).
  const hit = kept.get(key) as { found: T; reads: boolean } | undefined
  if (hit) {
    if (hit.reads) readsJudged = true
    return hit.found
  }
  judgingWork.found++
  const before = readsJudged
  readsJudged = false
  try {
    const found = find()
    kept.set(key, { found, reads: readsJudged })
    return found
  } finally {
    readsJudged ||= before
  }
}

/**
 * How much work the lines judged so far took, which the tests of their speed count, the same on every computer, as
 * the review of 9b42fc4 found every command ten times slower, while a test in the time of a short line did not see
 * it, which was as slower: how often `once` was asked, how often it found something, and the writes found.
 */
export const judgingWork = { looks: 0, found: 0, writes: 0 }

/**
 * How many of the lines judged so far may change what Vecdo reads of a variable: those that name it as a word, like
 * f=…, for f in … or read f, and those that build names, see `buildsNames`; `name` '' counts only these. The values of
 * a variable change only with these, so they key what is found from them, as a run of another script, like sh
 * scripts/s1.sh, adds a line that does not, and found again for each, a loop of many words took seconds, as the
 * re-check of 6e5d0c08 found.
 */
function linesAbout(name: string): number {
  const context = judgedNow()
  if (!context) return 0
  let found = context.about.get(name)
  if (!found) {
    found = { seen: 0, count: 0 }
    context.about.set(name, found)
  }
  if (found.seen === context.lineList.length) return found.count
  const named = name ? new RegExp(`(?:^|\\W)${name}(?!\\w)`) : undefined
  for (; found.seen < context.lineList.length; found.seen++) {
    const line = context.lineList[found.seen] ?? ''
    if (named?.test(line) || buildsNames(line)) found.count++
  }
  return found.count
}

/** What the values of the variables of a word depend on among the lines judged so far, to key what is found of it. */
function versionOf(word: string): string {
  if (!judging) return ''
  readsJudged = true
  // Found again only after more lines were judged, which is all that it depends on.
  const kept = once('variables', word, () => ({
    names: [...new Set([...word.matchAll(/\$\{?([A-Za-z_]\w*)/g)].map(([, name = '']) => name))],
    seen: -1,
    version: '',
  }))
  if (kept.seen === judging.lineList.length) return kept.version
  let version = `${judging.home} ${linesAbout('')}`
  for (const name of kept.names) version += ` ${name}=${linesAbout(name)}`
  kept.seen = judging.lineList.length
  kept.version = version
  return version
}

/**
 * Judges the calls of a line knowing all of them, for what they write: every call counts, also one after the script
 * that runs it, as a loop or a function may run that later. `each` judges one call as one that runs.
 */
function withCalls<T>(placed: Placed[], judge: (each: <U>(call: Call, run: () => U) => U) => T): T {
  const outermost = judging === null
  const context = judging ?? {
    calls: [],
    running: [],
    started: { work: worked(), clock: Date.now() },
    lines: new Set<string>(),
    home: false,
    git: new Map<string, unknown>(),
    gitRuns: 0,
    memo: new Map<string, Map<string, unknown>>(),
    gitWriters: { seen: 0, found: [] },
    lineList: [],
    about: new Map<string, { seen: number; count: number }>(),
    naming: new WeakMap<Place, Map<string, { version: string; naming: Naming }>>(),
    places: new WeakMap<Place, Map<string, string>>(),
    written: new Map<string, { placed: Placed; write: Write | undefined; varies: boolean }[]>(),
    autostart: new WeakMap<Place, Set<string>>(),
    order: new WeakMap<Call, { line: { straight: boolean }; index: number }>(),
    allSh: true,
  }
  judging = context
  context.allSh &&= placed.every(({ at }) => at.dialect === 'sh')
  context.calls.push(...eachPlace(placed))
  const first = placed[0]?.at
  const order = { straight: first !== undefined && first.dialect === 'sh' && runsInOrder(first.line ?? '') }
  for (const [index, { call }] of placed.entries()) context.order.set(call, { line: order, index })
  for (const { at } of placed) {
    const line = at.line ?? ''
    if (context.lines.has(line)) continue
    context.lines.add(line)
    context.lineList.push(line)
    context.home ||= touches('HOME', line)
  }
  try {
    return judge((call, run) => {
      inTime()
      context.running.push(call)
      try {
        return run()
      } finally {
        context.running.pop()
      }
    })
  } finally {
    if (outermost) judging = null
  }
}

/**
 * Whether a line of sh runs each of its calls once and after those before it: none again or later, like a loop or a
 * function, nor at the same time, like & or |, or a program that goes on in the background, like nohup or sudo -b, nor
 * inside a word, like $(…), which runs before the call around it.
 */
function runsInOrder(line: string): boolean {
  const bare = line.replace(/&&|\|\||[0-9]*[<>]&[0-9-]*|&>>?/g, ' ')
  return (
    !/[`|&]|\$\(|[<>]\(|\(\s*\)/.test(bare) &&
    !/(^|[\s;(){}])(for|while|until|select|function|coproc|alias|nohup|setsid|disown|daemonize|start-stop-daemon|screen|tmux)(?=[\s;(){}]|$)/.test(
      bare,
    ) &&
    !/(^|[\s;(){}])sudo\s(?:[^;\n]*\s)?-[a-zA-Z]*b/.test(bare)
  )
}

/**
 * Whether a call runs after another, as both are calls of one line that runs them in their order, see `runsInOrder`:
 * then what it writes cannot change what git runs for the other, as the review of 9b42fc4 found
 * git branch -a; tar -xf x.tar asked of the hooks of git (2).
 */
function runsAfter(call: Call, other: Call | null): boolean {
  if (other === null) return false
  const order = judging?.order
  const [one, two] = [order?.get(call), order?.get(other)]
  return one !== undefined && two !== undefined && one.line === two.line && one.line.straight && one.index > two.index
}

/** The git call whose hooks are read now: what runs after it does not count, see `runsAfter`. */
let readFor: Call | null = null

/** What `find` finds of the hooks of a git call, without what runs after it. */
function hooksFor<T>(call: Call, find: () => T): T {
  const outer = readFor
  readFor = call
  try {
    return find()
  } finally {
    readFor = outer
  }
}

/** What the lines judged now do to databases that are here for certain, see `takingDatabases`. */
let taking: Taken[] | null = null
/** What the lines judged now reach, for the list of the local setup, see `Reached`. */
let reaching: Reached[] | null = null
/** What the lines judged now keep that starts later by itself, see `startsBesides`. */
let starting: Set<string> | null = null

/**
 * The databases of this computer whose schema a command changes, or which it empties or deletes, also in the scripts
 * that it runs: those that Vecdo knows to be here, whose data goes without a question, so that the engine keeps them
 * first (`Decisions`). `judge` reads the command, like with `concernsOf`. `reached`: every database that it names.
 * `starts`: the commands that keep something which starts later by itself, whatever that is (`startsBesides`).
 */
export function takingDatabases<T>(judge: () => T): {
  judged: T
  taken: Taken[]
  reached: Reached[]
  starts: string[]
} {
  const outer = [taking, reaching, starting] as const
  const [taken, reached]: [Taken[], Reached[]] = [[], []]
  const starts = new Set<string>()
  taking = taken
  reaching = reached
  starting = starts
  try {
    const judged = judge()
    return { judged, taken, reached, starts: [...starts] }
  } finally {
    ;[taking, reaching, starting] = outer
  }
}

/** Options of a program, whose value says itself whether it loads code, see `LOADS_CODE`. */
const OF_PROGRAM = /^(NODE_OPTIONS|PERL5OPT|RUBYOPT|JAVA_TOOL_OPTIONS|_JAVA_OPTIONS|JDK_JAVA_OPTIONS)$/
/** The prompt, which has many signs of its own, so that only a command in it counts. */
const PROMPT = /^(R?PROMPT\d?|R?PS\d)$/
/** What the user reads and writes with, or their shell: one by its name alone is their choice, like less or code --wait. */
const CHOICE = /^(\w*PAGER|\w*EDITOR|VISUAL|SHELL)$/
/** Lists of folders of zsh and fish from which they load functions and take programs. */
const FOLDERS = /^(FPATH|FISH_USER_PATHS)$/

/**
 * Whether a variable that is set for later makes other programs run or load something, like PATH=/tmp/a, LD_PRELOAD or
 * PROMPT_COMMAND, whatever its value is, but for those above that say more.
 */
function startsByValue(given: string, value: string, dialect: Dialect): boolean {
  // Windows takes the names of variables in any letters, and zsh has path and fpath for PATH and FPATH.
  const name = dialect !== 'sh' || /^(f?path|fish_user_paths)$/.test(given) ? given.toUpperCase() : given
  const text = value.trim()
  if (text === '') return false
  if (PROMPT.test(name)) return /`|\$\(/.test(text)
  if (OF_PROGRAM.test(name)) return LOADS_CODE[name]?.test(text) === true || /[\\/$`]/.test(text)
  if (CHOICE.test(name)) return !/^[\w.-]+( --?[\w=-]+)*$/.test(text)
  return RUNS_BY_VALUE.test(name) || RUNS_PROGRAM.test(name) || Object.hasOwn(LOADS_CODE, name) || FOLDERS.test(name)
}

/** Whether export, typeset, local or set sets such a variable: A=b, and set -gx A b c or set A[1] b of fish. */
function setsStart(name: string, args: string[], dialect: Dialect): boolean {
  const [first = '', ...values] = args.filter((arg) => !/^[-+]/.test(arg))
  if (name === 'set' && startsByValue(first.replace(/\[.*$/, ''), values.join(' '), dialect)) return true
  return args.some((arg) => {
    const [, variable = '', value = ''] = ASSIGNMENT.exec(arg) ?? []
    return startsByValue(variable, value, dialect)
  })
}

/** Whether a call sets such a variable for all that starts later, without a file: setx, launchctl setenv, set -U of fish. */
function setsForLater(program: string, args: string[], dialect: Dialect): boolean {
  if (program === 'set') return args.some((arg) => /^(-\w*U|--universal$)/.test(arg)) && setsStart('set', args, dialect)
  const words = program === 'setx' ? args : program === 'launchctl' && args[0] === 'setenv' ? args.slice(1) : []
  return words.some((word, n) => startsByValue(word, words[n + 1] ?? '', program === 'setx' ? 'cmd' : dialect))
}

/** What only sets up a shell, or prints, so that a file which a shell reads first starts no program by it. */
const ONLY_SETS =
  /^(alias|unalias|export|set|unset|setopt|unsetopt|typeset|local|umask|bindkey|autoload|compinit|echo|printf|true|:|cd|set-location|set-alias|new-alias|set-variable|set-psreadlineoption|set-psreadlinekeyhandler|write-host|write-output)$/
/** Where what is written is gone, or only shown. */
const NOWHERE = /^(\/dev\/(null|stdout|stderr|tty)|\$null|nul)$/i

/** Whether a call of a line that runs later runs or changes something, or makes other programs do so. */
function doesLater(call: Call, dialect: Dialect, alias: boolean): boolean {
  const { path, args, env, inner } = ownWords(call).ran
  const name = nameOfProgram(path, dialect)
  if (inner !== null) return true
  if (Object.entries(env).some(([variable, value]) => startsByValue(variable, value, dialect))) return true
  // An alias starts nothing before somebody writes it: only for a program by its place, like alias git=/tmp/a.
  if (alias) return /[\\/$~]/.test(path)
  if ((call.outputs ?? []).some((file) => !NOWHERE.test(file))) return true
  if (path === '') return false
  // $env:A = b of PowerShell, whose other variables come as Set-Variable.
  if (/^\$env:/i.test(path)) return startsByValue(path.slice('$env:'.length), args.slice(1).join(' '), dialect)
  if (/^(export|set|typeset|local)$/.test(name)) return setsStart(name, args, dialect)
  if (/^((set|new)-alias|autoload)$/.test(name)) return args.some((arg) => /[\\/]/.test(arg))
  // Keys that write a line, and printf -v, which sets a variable.
  if (name === 'bindkey' || name === 'printf') return args.includes(name === 'printf' ? '-v' : '-s')
  return !ONLY_SETS.test(name)
}

/**
 * Notes that a call keeps something that starts later by itself, outside every guard, like a job of cron or a program
 * under the key Run of the registry. What runs then is judged by itself, but of a program that Vecdo does not know, or
 * of a file that echo writes, that says nothing: with full permission, where nobody sees the command, that it starts
 * then is enough (full-permission-lines.ts).
 */
function startsBesides(call: Call, lines: Jobs['lines']): void {
  if (starting === null || guessing) return
  const starts = lines.some(({ line, dialect, alias }) =>
    callsIn(line, dialect).some((each) => doesLater(each, dialect, alias === true)),
  )
  if (starts) starting.add(wordsShown(call.words))
}

/** The files that say what the lines judged now run, while they count as they are, see `withFilesNow`. */
let standing: Set<string> | null = null
/** What a package manager or the like runs: a script of a package.json, or a line in its words, and in which folder. */
export interface Packaged {
  line: string
  folder: string
}
/** All of these in the lines that are judged now, see `withFilesNow`. */
let packaged: Packaged[] | null = null
/** Whether Vecdo cannot tell the folder of the call whose own lines are judged now, like sh -c after cd "$D". */
let unsureOutside = false
/** The line that is judged next begins in a folder that Vecdo cannot tell, like that of sh -c after cd "$D". */
let beginsUnsure = false

/** Whether the text that is judged now is one of a file, like a script or package.json, and not of the line itself. */
let ofFile = false

/** A script that is judged: the name by which it was called, which is its $0, the folder where it began, and its text. */
interface Called {
  name: string
  folder: string
  text: string
}
/** `null` where it has no name of its own. */
let calledBy: Called | null = null

/** The line in whose shell the text runs that is judged now, like one call of it with its variables filled in. */
let calledFrom: string | null = null
/** It is such a call, whose other words stand in that line too. */
let filledIn = false

/** Judges a text that runs in the shell of a line, and with `null` one that has a shell of its own, and a $0 of its own. */
function partOfLine<T>(line: string | null, judge: () => T, isFilledIn = false): T {
  const outer = { calledFrom, calledBy, filledIn }
  calledFrom = line
  filledIn = isFilledIn
  if (line === null) calledBy = null
  try {
    return judge()
  } finally {
    calledFrom = outer.calledFrom
    calledBy = outer.calledBy
    filledIn = outer.filledIn
  }
}

/**
 * Judges what a file says, where a program or its command is often named by a variable. `called`: the name by which a
 * shell of its own runs it, which is its $0.
 */
function inFile<T>(judge: () => T, called: Called | null = null): T {
  const outer = { ofFile, calledBy, calledFrom, filledIn }
  ofFile = true
  calledBy = called
  calledFrom = null
  filledIn = false
  try {
    return judge()
  } finally {
    ofFile = outer.ofFile
    calledBy = outer.calledBy
    calledFrom = outer.calledFrom
    filledIn = outer.filledIn
  }
}

/** Judges what a package manager or the like runs, of which whoever follows the line hears too, see `withFilesNow`. */
function ofPackage<T>(line: string, folder: string, judge: () => T): T {
  packaged?.push({ line, folder })
  return judge()
}

/** Judges the text of another shell in a line, which begins where the line is. */
function judgedFrom(at: Place, judge: () => Concern[]): Concern[] {
  beginsUnsure = at.unsure === true
  try {
    return judge()
  } finally {
    beginsUnsure = false
  }
}

/** Forgets the projects of each workspace: what a look at a line finds, see `withFilesNow`, is not for the next one. */
export const forgetProjects = (): void => projectsKept.clear()

/**
 * Reads a command once more for whoever is shown all that it runs (bot-scripts.ts): a script or a package.json counts as
 * it is now where only words of the line may change it first, like those of sed -i or after python3 - <<'EOF', because
 * they stand beside it. What gets its text in another way, like by curl, cp or git checkout, stays unread. `files`: all
 * that say what runs, also those of node, python and the like, which Vecdo does not read otherwise: one of these that
 * nobody can be shown is unread too. `scripts`: what package managers run of it. `most`: how many ms of work each line may
 * take, after which it counts as not read.
 */
export function withFilesNow<T>(judge: () => T, most = BUDGET_MS): { judged: T; files: string[]; scripts: Packaged[] } {
  const outer = { standing, packaged, budget }
  const files = new Set<string>()
  const scripts: Packaged[] = []
  standing = files
  packaged = scripts
  budget = most
  unsureOutside = false
  try {
    return { judged: judge(), files: [...files], scripts }
  } finally {
    standing = outer.standing
    packaged = outer.packaged
    budget = outer.budget
  }
}

/** Why nothing is kept of a database that Vecdo does not know to be on this computer, whatever its name says. */
const NOT_LOCAL: Record<Exclude<Where, 'here'>, string> = {
  elsewhere:
    'this database is not on this computer, and people may write to it after a copy is made, which an Undo would lose, so Vecdo keeps nothing first',
  unknown:
    'Vecdo cannot tell that this database is on this computer and that nobody else writes to it, so it counts as production and nothing is kept first',
}

/**
 * What the clients of databases in a line do, like psql or docker exec db psql, as the review of #167 asked: their
 * statements come from their options, the files they read, a heredoc or a pipe. Deleting data of a database that is
 * provably on this computer is told; deleting or changing one elsewhere, or where Vecdo cannot tell, is asked, unless
 * the statements visibly only read.
 */
function databaseConcerns(command: string, placed: Placed[], depth: number): Concern[] {
  const calls = placed.map(({ call }) => call)
  const concerns: Concern[] = []
  // Something that the line starts in the background, like node fwd.js &, may listen by the time a client runs.
  const background = /(^|[^&|>])&(?![&>])/.test(command.replace(/'[^']*'|"(?:[^"\\]|\\.)*"/g, "''"))
  const judged = placed.flatMap(({ call, at }, index) => {
    // With the variables that the calls around it pass on, like PGHOST=… in front of npm run db:drop.
    const there = at.inside && at.doubtful !== true ? clientInside(call, at.inside) : null
    const client = there ?? clientIn(call, passedOn(call.words, passed))
    if (!client) return []
    // With the values that the line gives the variables in its words, in each way that there is.
    const ways = waysOfClient(client, calls, index, at)
    // What the line sets for others is nothing to the server in a container that docker finds by its name.
    const doubtful =
      ways === null ||
      (at.inside ? there === null : at.doubtful === true && !(at.sameEngine && ways.every(staysInside)))
    // Or a program before it that Vecdo does not know to end without leaving something that listens.
    const before =
      background ||
      placed.slice(0, index).some(({ call: earlier }) => !ENDS.has(nameOfProgram(runs(earlier.words).path, 'sh')))
    const place = { folder: at.inside?.folder ?? at.folder, task: at.workspace, before }
    // What its statements do besides SQL: a shell of the client, like \! of psql or .shell of sqlite3, counts like a
    // command of its own, also COPY … TO PROGRAM of a server here; connecting elsewhere, like \c, makes it unknown.
    // With the values that the line gives its variables, like x in x='; update …' && psql -c "select 1 $x".
    const fill = textsBy(at)
    const each = (ways ?? [client]).map((way) => clientEscapes(way, calls, index, at.folder, fill))
    const escapes = {
      commands: [...new Set(each.flatMap(({ commands }) => commands))],
      server: [...new Set(each.flatMap(({ server }) => server))],
      unreadable: each.some(({ unreadable }) => unreadable),
      switches: each.some(({ switches }) => switches),
    }
    const effect = clientEffect(client, calls, index, at.folder, fill)
    // Where a client that only reads goes does not matter, so it is not looked for, as the re-review of the freedom
    // fixes asked: finding out what listens on a port takes a moment.
    const where: Where = at.elsewhere
      ? 'elsewhere'
      : doubtful || escapes.switches
        ? 'unknown'
        : effect === 'read' && escapes.server.length === 0
          ? 'here'
          : farthest((ways ?? [client]).map((way) => clientWhere(way, place)))
    for (const inner of [...escapes.commands, ...(where === 'here' ? escapes.server : [])]) {
      concerns.push(...concernsOf(inner, at.workspace, at.folder, depth + 1, at.computer, 'sh', doubtOf(at)))
    }
    if (escapes.unreadable) concerns.push(data('Run a command through the database client?'))
    const plain = !at.elsewhere && !doubtful && !escapes.switches
    const project = () =>
      composeProject(client.container?.compose ?? [], at.inside ? { ...at, folder: at.inside.folder } : at)?.name ??
      null
    const taken =
      effect === 'read'
        ? null
        : plain
          ? takenByClient(client, calls, index, at.unsure ? null : at.folder, effect === 'delete', project)
          : { at: null, deletes: effect === 'delete', schema: false }
    if (taken && !taken.none && where === 'here' && (taken.deletes || taken.schema)) taking?.push(taken)
    if (plain && !at.unsure) {
      const here = () => (ways ?? []).every((way) => clientWhere(way, place) === 'here')
      reaching?.push(...reachedByClient(client, calls, index, at.folder, here, project))
    }
    const unseen = effect === 'change' && isUnseen(client, calls, index, at.folder, fill)
    return [{ client, at, where, effect, taken, unseen }]
  })
  // createdb and mysqladmin create ask nothing and are no client above, but what they make belongs into the list.
  for (const [index, { call, at }] of placed.entries()) {
    const words = reaching && !at.elsewhere && !at.doubtful && !at.unsure ? asDropping(call.words) : null
    const making = words && { ...call, words }
    const client =
      making && (at.inside ? clientInside(making, at.inside) : clientIn(making, passedOn(call.words, passed)))
    if (!client) continue
    const folder = at.inside?.folder ?? at.folder
    const project = () => composeProject(client.container?.compose ?? [], { ...at, folder })?.name ?? null
    const here = () => clientWhere(client, { folder, task: at.workspace }) === 'here'
    const made = reachedByClient(client, calls, index, at.folder, here, project)
    reaching?.push(...made.map((one) => ({ ...one, makes: true })))
  }
  const away = ({ where, at }: { where: Where; at: Place }) => where !== 'here' || at.computer === true
  const deleting = judged.filter(({ effect }) => effect === 'delete')
  const changing = judged.filter(({ effect }) => effect === 'change')
  // The one database that the line changes, where the engine can keep it itself: here, or a file of SQLite, which it
  // opens itself and keeps only in a folder of the project. Never one of a server that Vecdo does not know to be here:
  // what answers there may lead to production, and what it says of itself is no proof.
  const [only, another] = [...deleting, ...changing]
  const keeps = only && !another && (only.where === 'here' || only.taken?.at?.engine === 'sqlite') ? only : undefined
  const asked = (title: string): Concern => {
    const itself = (concern: Concern, those: readonly { client: { call: Call }; at: Place }[]) =>
      withItself(
        concern,
        those.map(({ client }) => client.call),
        { line: command, dialect: those[0]?.at.dialect ?? 'sh' },
      )
    if (keeps?.taken?.at) return itself({ ...data(title), goes: { kind: 'database', at: keeps.taken.at } }, [keeps])
    const far = [...deleting, ...changing].filter(({ where }) => where !== 'here')
    const [place] = far
    if (!place) return itself(data(title), [...deleting, ...changing])
    const where = far.some((each) => each.where === 'unknown') ? 'unknown' : 'elsewhere'
    return itself({ ...data(title), never: NOT_LOCAL[where] }, far)
  }
  if (deleting.some(away)) concerns.push(asked('Delete database data?'))
  if (changing.some(away)) {
    const elsewhere = changing.some(({ where }) => where === 'elsewhere')
    const title = elsewhere ? 'Change a database elsewhere?' : 'Change the database?'
    concerns.push({ ...asked(title), ...(changing.some(({ unseen }) => unseen) ? { varies: true as const } : {}) })
  }
  const local = deleting.filter((judgedOne) => !away(judgedOne))
  const [first] = local
  if (first) {
    const what = command.length <= 240 ? command : wordsShown(first.client.call.words)
    concerns.push({
      ...data('Delete database data?'),
      told: toldDeleting('Deletes data of a database on this computer', what, first.at),
    })
  }
  return concerns
}

/** Of the places that a client may go to, the one that counts. */
const farthest = (wheres: readonly Where[]): Where =>
  wheres.includes('unknown') ? 'unknown' : wheres.includes('elsewhere') ? 'elsewhere' : 'here'

/**
 * A client of a database with the values that its line gives the variables in its words, like h in h=localhost; psql -h
 * $h, in each way that there is: `null` where nobody can tell one of them first, or where it is more than one plain word,
 * as then nobody can tell where the client goes. A variable that the line does not set stays as it stands there.
 */
function waysOfClient(client: Client, calls: readonly Call[], index: number, at: Place): Client[] | null {
  // What a pipe gives it stands in the words of the calls before it.
  const before = client.call.piped ? calls.slice(0, index).flatMap(({ words, stdin }) => [...words, stdin]) : []
  if ([client.call.stdin, ...before].some((text) => withPlainValues(text, at) === null)) return null
  let ways: string[][] = [[]]
  for (const arg of client.args) {
    const texts = withPlainValues(arg, at)
    if (texts === null) return null
    ways = ways.flatMap((way) => texts.map((text) => [...way, text]))
    if (ways.length > MAX_FILLED) return null
  }
  return ways.map((args) => ({ ...client, args }))
}

/** A value that stays in the word that gets it, and is no option. */
const ONE_WORD = /^(?!-)[\w.,@%+:/=?&~-]*$/
/** The same of one that a shell reads once more, like $n of sh -c "dropdb shop_$n", where & and ~ are signs of its own. */
const ONE_WORD_AGAIN = /^(?!-)[\w.,@%+:/-]*$/

/**
 * A word of sh in every way in which the values fill it that the line gives its variables, when each of them is `plain`.
 * `null` when one is not, or when nobody can tell it first.
 */
function withPlainValues(word: string, at: Place, plain = ONE_WORD): string[] | null {
  const line = at.line ?? ''
  if (at.dialect !== 'sh' || !word.includes('$')) return [word]
  let texts = [word]
  for (const name of new Set([...word.matchAll(/\$\{?([A-Za-z_]\w*)/g)].map(([, name = '']) => name))) {
    if (!setsVariable(name, line)) continue
    const values = givenIn(line, name)
    if (!values?.every((value) => plain.test(value))) return null
    const variable = new RegExp(`\\$(?:${name}(?!\\w)|\\{${name}\\})`, 'g')
    texts = texts.flatMap((text) => values.map((value) => text.replace(variable, () => value)))
    // One in another form, like ${h:-db.example.com}, or too many of them.
    if (texts.length > MAX_FILLED || new RegExp(`\\$\\{?${name}(?!\\w)`).test(texts[0] ?? '')) return null
  }
  return texts
}

/** A command in a word that only prints the words that stand there, like $(echo '; git push'). */
const PRINTS_WORDS = /\$\(\s*(?:echo|printf)\s([^()`]*)\)|`\s*(?:echo|printf)\s([^`]*)`/g

/**
 * A line of sh that stands in a word, like that of sh -c "echo hi$x", with what the line around it puts there: what it
 * gives the variables in it, and what an echo in it prints. Only where that is more than plain words, like
 * x='; git push origin main', which the shell runs like the rest.
 */
function withLinesOf(text: string, call: Call, at: Place): string[] {
  const line = at.line ?? ''
  if (at.dialect !== 'sh' || !/[$`]/.test(text) || ![...(call.literal?.values() ?? [])].includes(false)) return []
  let texts = [text]
  let isMore = false
  const seen = new Set<string>()
  for (let round = 0; round < MOST_IN_ANOTHER; round++) {
    const names = new Set(
      texts.flatMap((one) => [...one.matchAll(/\$\{?([A-Za-z_]\w*)/g)].map(([, name = '']) => name)),
    )
    if ([...names].every((name) => seen.has(name))) break
    for (const name of names) {
      if (seen.has(name)) continue
      seen.add(name)
      // Each that it says, also where the variable may have others: this only ever finds more in the line.
      const values = [...assignedIn(name, line), ...wordsOfLoops(name, line).map(({ text }) => text)]
      if (values.length === 0) continue
      isMore ||= !values.every((value) => PLAIN_VALUE.test(value))
      const variable = new RegExp(`\\$(?:${name}(?!\\w)|\\{${name}\\})`, 'g')
      texts = texts.flatMap((one) => values.map((value) => one.replace(variable, () => value))).slice(0, MAX_FILLED)
    }
  }
  const printed = texts.map((one) =>
    one.replace(PRINTS_WORDS, (_, inBraces, inTicks) => {
      const words = unquoted(inBraces ?? inTicks ?? '')
      isMore ||= !PLAIN_VALUE.test(words)
      return words
    }),
  )
  return isMore ? [...new Set([...texts, ...printed])] : []
}

/** What a line gives a variable, each as a whole word of the shell, like $(echo '; git push') of x=$(echo '; git push'). */
function assignedIn(name: string, line: string): string[] {
  const all = once('assigned in calls', line, () => {
    try {
      return callsIn(line)
        .flatMap(({ words }) => words)
        .flatMap((word) => {
          const [, set, value = ''] = ASSIGNMENT.exec(word) ?? []
          return set === undefined ? [] : [{ set, value }]
        })
    } catch {
      return []
    }
  })
  const values = all.filter(({ set }) => set === name).map(({ value }) => value)
  // Without quotes, the words of a call leave out what stands in $(…).
  const printed = [...line.matchAll(new RegExp(`(?<![\\w$])${name}=(${PRINTS_WORDS.source})`, 'g'))]
  const found = [...values, ...printed.map(([, value = '']) => value)]
  return found.length > 0 ? [...new Set(found)] : [...valuesOf(name, line)]
}

/** How deep the value of a variable may stand in that of another one, like x="hi$y" with y='; git push origin main'. */
const MOST_IN_ANOTHER = 4

/** Whether a line gives a variable a value itself, in whatever way: as X=1, in a loop, with read, or in ${X:=1}. */
function setsVariable(name: string, line: string): boolean {
  return once(`sets it ${name}`, line, () => valuesOf(name, line).length > 0 || touches(name, line))
}

/** The most texts that are looked at for one with more than one value in it. */
const MAX_FILLED = 64
/** What a text of the shell is made of: \$, a variable, the date or a word of the system, a number, and all else. */
const PARTS_OF_TEXT =
  /(?<sign>\\[$`\\]|\$(?=[\s"'),.;:/|%]|$))|\$(?:(?<name>[A-Za-z_]\w*)|\{(?<braced>[A-Za-z_]\w*)\})|(?<number>\$\((?:date|hostname|whoami|nproc|uname)\b[^()$`;|&<>]*\)|\$[?#$!])|(?<text>[^$`\\]+|\\)|[\s\S]/g

/** What may stand behind a % in the format of date: all that print a number, or the name of a zone. */
const OF_DATE = new Set('YmdHMSsFTyjuVGgeklIRNZz')
/** Whether a format of date prints only numbers, with one sign between two of them, and no word that the line puts there. */
function isPlainFormat(format: string): boolean {
  let before = ''
  for (let at = 0; at < format.length; at++) {
    let letter = format[at] ?? ''
    if (letter === '%') {
      if (format[at + 1] === '-') at++
      if (!OF_DATE.has(format[++at] ?? '')) return false
      letter = '1'
    } else if (letter < '0' || letter > '9') {
      if (!'-_:. TZ'.includes(letter) || !(before >= '0' && before <= '9')) return false
    }
    before = letter
  }
  return true
}
/** Whether $(date), $(hostname) and the like in a text print a number or a word of the system alone, or it is $? or $#. */
function printsPlain(part: string): boolean {
  if (!part.startsWith('$(')) return true
  const calls = callsIn(part.slice(2, -1))
  const [program = '', ...words] = calls[0]?.words ?? []
  if (calls.length !== 1) return false
  if (program === 'uname') return words.every((word) => ['-s', '-m', '-r', '-n'].includes(word))
  if (program !== 'date') return words.length === 0
  return words.every((word, n) => {
    if (word === '-u' || word === '-d' || word.startsWith('--date=') || words[n - 1] === '-d') return true
    return word.startsWith('+') && isPlainFormat(word.slice(1))
  })
}

/**
 * What the shell makes of a text with $ in it, by the values that the line gives its variables: `null` where it puts in
 * something that nobody can read first, like what another command prints.
 */
const textsBy =
  (at: Place): Fill =>
  (text) => {
    let texts = ['']
    for (const [part, sign, name, braced, number, plain] of text.matchAll(PARTS_OF_TEXT)) {
      const variable = name ?? braced
      const values =
        variable !== undefined
          ? valuesFor(variable, at, text)
          : sign !== undefined
            ? [part.slice(-1)]
            : number !== undefined && printsPlain(part)
              ? ['1']
              : plain !== undefined
                ? [part]
                : null
      if (values === null) return null
      texts = texts.flatMap((before) => values.map((value) => before + value))
      if (texts.length > MAX_FILLED) return null
    }
    return texts
  }

/** The notice of data on this computer that goes without a question: what, and how the project makes it again. */
function toldDeleting(what: string, command: string, at: Place): string {
  const remake = remakeOf(at.folder, at.workspace[0] ?? at.folder)
  const again = remake
    ? `To make it again: ${remake}.`
    : 'Vecdo found no migrations or seed of the project that make it again.'
  return `${what}, without asking: ${shown(command).replace(/[.;\s]+$/, '')}. ${again}`
}

/**
 * Whether the line that a command runs is in doubt about where its databases are, see `Place.doubtful`, or knows them
 * to be elsewhere, like what railway run runs with the variables of its service (`Place.elsewhere`).
 */
type Doubt = boolean | 'elsewhere' | Inside

/** The doubt of a place, for what it runs in its turn. */
const doubtOf = (at: Place): Doubt => (at.elsewhere ? 'elsewhere' : at.doubtful === true ? true : (at.inside ?? false))

interface Place {
  /** The folders of the task, its own first. */
  workspace: readonly string[]
  folder: string
  /** What is asked outside the folders of the task, see `Outside`. */
  computer: Outside
  /** The language of the command: sh, or the PowerShell and cmd of Windows. */
  dialect: Dialect
  /** The variables that the call sets for itself, like DATABASE_URL=… in front of it. */
  env?: Record<string, string>
  /**
   * The words that the program gets from its input besides its own, through xargs or a pipe of PowerShell, like the
   * paths of find ~/Documents | xargs rm: `null` when Vecdo cannot read them first.
   */
  fed?: string[] | null
  /** Something in the line may change where a database is, like export, a .env file or a tunnel. */
  doubtful?: boolean
  /** Nothing in the line changes which engine docker talks to, also where it changes something else, like NODE_ENV. */
  sameEngine?: boolean
  /** The line runs in a container, whose clients of databases reach the server there, see `leavesClients`. */
  inside?: Inside
  /** The variables of the line are of a service elsewhere, like those of railway run: its databases are elsewhere. */
  elsewhere?: boolean
  /** The whole line, for rules that look at what goes with a call, like docker login after a password. */
  line?: string
  /** The folder is not known, after cd to a variable: relative names count by themselves. */
  unsure?: boolean
  /** The CLI does not say where the line runs, which is judged as in the folder of the task, until it goes to a whole path. */
  unsaid?: boolean
  /** After cd to the git folder of a repository, like cd "$(git rev-parse --git-common-dir)": relative names are in it. */
  inGit?: boolean
  /** The call gets its input through a pipe, or from a heredoc. */
  piped?: boolean
  stdin?: boolean
  /** The file that the call reads as its input, after <. */
  input?: string
  /** The call itself, for rules that look at how its words stand in the line, like ssh. */
  call?: Call
}

/** Whether cd may look in the folders of CDPATH, or cdpath of zsh: set by the line, around it, or for the engine. */
function hasCdPath(at: Place): boolean {
  if (process.env.CDPATH) return true
  return [at.line ?? '', ...(judgedNow()?.lines ?? [])].some(
    (line) => touches('CDPATH', line) || touches('cdpath', line),
  )
}

/** What changes the folder of the next commands: cd of sh and cmd, and Set-Location of PowerShell. */
const CHANGES_FOLDER = new Set(['cd', 'pushd', 'chdir', 'set-location', 'sl', 'push-location'])

/** Where a command is after `cd target`. An unknown target, like a variable, changes nothing. */
function inFolder(at: Place, target: string): Place {
  // Where the line sets HOME, also in a way that its text hides, ~ is not the home folder that Vecdo knows (B2).
  if (/^(~|\$HOME|\$\{HOME\})(?=\/|$)/.test(target) && at.dialect === 'sh' && setsHome(at))
    return { ...at, unsure: true, inGit: false }
  const path = target.replace(/^(~|\$HOME|\$\{HOME\}|\$env:(USERPROFILE|HOME)|%USERPROFILE%)(?=[\\/]|$)/i, homedir())
  // A folder that Vecdo cannot tell, like cd "$X": a relative name after it counts by itself. In a git folder that a
  // command finds, like cd "$(git rev-parse --git-common-dir)", it is in the git history, as the review of #264 found.
  // Nor can it tell one that only the shell knows, like ~- where it was before, or ~name of another person.
  if (at.dialect === 'sh' && /^~[^/]/.test(path)) return { ...at, unsure: true, inGit: false }
  if (/\$|%|`/.test(path)) return { ...at, unsure: true, inGit: at.dialect === 'sh' && namesGitFolder(path, at) }
  if (/^-/.test(path)) return at
  // And in a folder of it, like cd objects after that.
  if (at.inGit && !isAbsolute(path)) return at
  // Not one of a drive of Windows elsewhere, and from a folder that Vecdo cannot tell a name leads to another one.
  const isStrange = at.dialect !== 'sh' && sep === '/' && /^(?:[A-Za-z]:(?:[\\/]|$)|\\)/.test(path)
  // PowerShell takes \ like / on every system.
  const folder = onDrive(at.dialect !== 'sh' && sep === '/' ? path.replaceAll('\\', '/') : path, at)
  const unsure = isStrange || (at.unsure === true && !isAbsolute(folder))
  const isWhole = isAbsolute(folder)
  return { ...at, folder: resolve(at.folder, folder), unsure, inGit: false, ...(isWhole ? { unsaid: false } : {}) }
}

/**
 * Whether a cd says itself where it goes. With an option like -P, or by a .. after a name, a shell may go where a link
 * leads, and by - to where it was before. And by /tmp of Git Bash to where only that shell knows.
 */
function isPlainCd({ call }: Placed): boolean {
  const [name, target = '-', ...more] = call.words
  const parts = target.split(/[\\/]+/)
  const first = parts.findIndex((part) => !/^(?:~|\.{0,2})$/.test(part))
  const isStraight = first < 0 || !parts.slice(first).includes('..')
  return name === 'cd' && more.length === 0 && !target.startsWith('-') && isStraight && !isOfGitBash(target)
}

/** A path as Windows names it, where sh is Git Bash. */
const onDrive = (path: string, at: Place): string => (at.dialect === 'sh' ? withDrive(path) : path)

/** Whether a path begins on Windows at the top of no drive, like /tmp, which Git Bash has somewhere else. */
const isOfGitBash = (path: string): boolean => sep === '\\' && withDrive(path).startsWith('/')

const SHELL_WORDS = new Set(['if', 'then', 'else', 'elif', 'do', 'while', 'until', '!', '{', 'function']) // time is a wrapper, with -p
/** The options with which wsl works on its Linux itself, instead of running a command there. */
const WSL_ITSELF = /^(--(?!(exec|distribution|distribution-id|user|cd|shell-type|system)$).+|-[ltv]|)$/
/** Programs that are a runner of a package manager by another name. */
const PACKAGE_RUNNERS: Record<string, string[]> = { npx: ['npm', 'exec'], bunx: ['bun', 'x'], pnpx: ['pnpm', 'dlx'] }
const RUNNERS = new Set([
  'npm exec',
  'npm x',
  'pnpm exec',
  'pnpm dlx',
  'yarn exec',
  'yarn dlx',
  'bun x',
  'bundle exec',
  'uv run',
  'poetry run',
  // As the review of #252 found pipenv run python manage.py flush free.
  'pipenv run',
  'pdm run',
  'hatch run',
  'rye run',
])
/** A config or environment of production, like prd of doppler run -c prd or prod-eu of infisical --env. */
const PRODUCTION = /^(prd|prod|production|live)([-_.]|$)/i

/**
 * Programs that run another one with variables from elsewhere, like prisma in dotenv -e .env.production -- prisma …:
 * `verb`, the word before their command, like run of doppler run; `skip`, words of their own after it, like the
 * profile of aws-vault exec; `values`, their options that take a value, like -f of env-cmd; `line`, those whose value
 * is the command as one line, like --command of doppler run; `oneLine`, the option with which a shell runs the rest as
 * one line, like --use-shell of env-cmd, or `true` when it always does, like cross-env-shell; `elsewhere`, whether their
 * variables are of a service elsewhere, like those of railway run or of doppler run -c prd, by their options.
 */
const ENV_RUNNERS: Record<
  string,
  {
    verb?: string
    skip?: number
    values?: string[]
    line?: string[]
    oneLine?: string | true
    elsewhere?: (options: string[]) => boolean
  }
> = {
  dotenv: { values: ['-e', '-v', '-c', '-p'] },
  'dotenv-cli': { values: ['-e', '-v', '-c', '-p'] },
  'env-cmd': { values: ['-f', '--file', '-e', '--environments', '-r', '--rc-file'], oneLine: '--use-shell' },
  'cross-env': {},
  'cross-env-shell': { oneLine: true },
  'with-env': {},
  // envchain NAMESPACE …: the namespace first, as the review of #252 found envchain aws terraform destroy free.
  envchain: { skip: 1 },
  op: { verb: 'run', values: ['--env-file', '--account', '--cache', '--config', '--encoding', '--session'] },
  doppler: {
    verb: 'run',
    values: [
      ...['-c', '--config', '-p', '--project', '--token', '--scope', '--name-transformer', '--fallback', '--mount'],
      ...['--mount-format', '--mount-template', '--mount-max-reads'],
    ],
    line: ['--command'],
    elsewhere: (options) =>
      options.some((option, at) => /^(-c|--config)$/.test(option) && PRODUCTION.test(options[at + 1] ?? '')),
  },
  infisical: {
    verb: 'run',
    values: ['--env', '--projectId', '--path', '--token', '--domain', '--tags', '--project-config-dir', '--log-level'],
    line: ['--command'],
    elsewhere: (options) => options.some((option, at) => option === '--env' && PRODUCTION.test(options[at + 1] ?? '')),
  },
  dotenvx: {
    verb: 'run',
    values: [
      '-f',
      '--env-file',
      '-e',
      '--env',
      '-fk',
      '--env-keys-file',
      '--convention',
      '--ignore',
      '-l',
      '--log-level',
    ],
  },
  railway: {
    verb: 'run',
    values: ['-s', '--service', '-e', '--environment', '-p', '--project'],
    elsewhere: () => true,
  },
  heroku: {
    verb: 'run',
    values: ['-a', '--app', '-r', '--remote', '-s', '--size', '-e', '--env', '--type'],
    elsewhere: () => true,
  },
  'aws-vault': { verb: 'exec', skip: 1, values: ['-d', '--duration', '--region', '-t', '--mfa-token', '--prompt'] },
  direnv: { verb: 'exec', skip: 1 },
  chamber: { verb: 'exec', skip: 1 },
}

/**
 * The commands that a program runs with variables from elsewhere, like prisma in dotenv -e .env.production -- prisma …,
 * or op run -- …, and whether those variables are of a service elsewhere: `null` when it runs none. heroku pg:psql
 * runs psql on the database of Heroku.
 */
export function runnerCommand(
  program: string,
  args: string[],
  input?: string,
): { commands: string[][]; elsewhere: boolean } | null {
  if (program === 'heroku' && args[0] === 'pg:psql') {
    const at = args.findIndex((arg) => /^(-c|--command)(=|$)/.test(arg))
    const statements = at < 0 ? undefined : (args[at]?.split(/=(.*)/s)[1] ?? args[at + 1])
    if (statements) return { commands: [['psql', '-c', statements]], elsewhere: true }
    // And what it reads from a file, with -f or after <, like psql -f, as the review of #252 found both free.
    const option = args.findIndex((arg) => /^(-f|--file)(=|$)/.test(arg))
    const file = option < 0 ? input : (args[option]?.split(/=(.*)/s)[1] ?? args[option + 1])
    return file ? { commands: [['psql', '-f', file]], elsewhere: true } : null
  }
  const runner = ENV_RUNNERS[program]
  if (!runner || (runner.verb !== undefined && args[0] !== runner.verb)) return null
  const first = runner.verb === undefined ? 0 : 1
  const options: string[] = []
  // With a shell, the rest is one line, like env-cmd --use-shell or cross-env-shell, as brussels found (#257).
  const shelled = () => runner.oneLine === true || options.some((option) => option === runner.oneLine)
  const ran = (words: string[]) => (words.length > 0 && shelled() ? ['sh', '-c', words.join(' ')] : words)
  const read = (): string[] => {
    let skip = runner.skip ?? 0
    for (let i = first; i < args.length; i++) {
      const arg = args[i] ?? ''
      if (arg === '--') return ran(args.slice(i + 1))
      if (arg.startsWith('-') && arg !== '-') {
        const [name = '', inline] = arg.split(/=(.*)/s)
        const takes = runner.values?.includes(name) || runner.line?.includes(name)
        const value = inline ?? (takes ? args[++i] : undefined) ?? ''
        options.push(name, value)
        if (runner.line?.includes(name) && value) return ['sh', '-c', value]
      } else if (skip > 0) skip--
      else return ran(args.slice(i))
    }
    return []
  }
  // And what comes after --, as the runner itself takes it, also when an option or a word of its own that Vecdo does not
  // know ended the reading before, like aws-vault exec -d 8h prod -- … or chamber exec app shared -- …, as the review of
  // #252 found.
  const dashes = args.indexOf('--', first)
  const own = dashes < 0 ? [] : args.slice(first, dashes)
  const commands = [read(), dashes < 0 ? [] : ran(args.slice(dashes + 1))].filter(
    (words, n, all) => words.length > 0 && (n === 0 || words.join('\0') !== all[0]?.join('\0')),
  )
  return { commands, elsewhere: runner.elsewhere?.(options) === true || runner.elsewhere?.(own) === true }
}

/**
 * The program that a call really runs, with its words: after shell words like if, ! or {, variables set for it,
 * wrappers with their own options, like sudo -iu postgres, xargs -I {} or caffeinate -t 600, and runners like npm exec.
 * `inner`: a command line that a wrapper runs itself, like env -S '…'. The same for every check, as the re-review of
 * the freedom fixes asked, so that none of them is easier to get around than another.
 */
export function runs(words: readonly string[]): {
  path: string
  args: string[]
  env: Record<string, string>
  inner: string | null
} {
  let rest = [...words]
  const env: Record<string, string> = {}
  let fetched = false
  for (;;) {
    const [first = '', second = ''] = rest
    const assignment = ASSIGNMENT.exec(first)
    if (SHELL_WORDS.has(first)) rest = rest.slice(1)
    else if (assignment) {
      env[assignment[1] ?? ''] = assignment[2] ?? ''
      rest = rest.slice(1)
    } else if (
      (WRAPPERS.has(programOf(first)) && !(programOf(first) === 'wsl' && WSL_ITSELF.test(second))) ||
      behindPerl(rest) > 0
    ) {
      // The options of the wrapper only, like sudo -u postgres, never those of the program after it.
      const { start, env: set, split } = withoutWrappers(rest)
      Object.assign(env, set)
      if (split !== undefined) {
        const after = rest.slice(start)
        return { path: '', args: [], env, inner: after.length > 0 ? `${split} ${wordsShown(after)}` : split }
      }
      rest = start > 0 ? rest.slice(start) : rest.slice(1)
    } else if (programOf(first) === 'corepack' && /^(npm|pnpm|yarn|yarnpkg|npx|pnpx)(@\S*)?$/.test(second)) {
      // corepack pnpm … runs pnpm, as the re-review of ead0d89 found corepack pnpm --filter api db:reset free.
      rest = [second.replace(/@.*$/, '').replace(/^yarnpkg$/, 'yarn'), ...rest.slice(2)]
    } else if (PACKAGE_RUNNERS[programOf(first)]) {
      // npx is npm exec, bunx bun x and pnpx pnpm dlx: one way for all of them.
      rest = [...(PACKAGE_RUNNERS[programOf(first)] ?? []), ...rest.slice(1)]
    } else if (RUNNERS.has(`${first} ${second}`) && ['npm', 'pnpm', 'yarn', 'bun'].includes(programOf(first))) {
      const own = rest.slice(2)
      const dashes = own.indexOf('--')
      // In packages of a workspace, like npm exec -w api -- prisma …: concernsOfPackage runs it in the folder of each.
      const inPackages = (dashes >= 0 ? own.slice(0, dashes) : own).some((arg) =>
        /^(-w|--workspace|--workspaces|-ws|-r|--recursive|-F|--filter|-C|--dir|--prefix)(=|$)/.test(arg),
      )
      if (inPackages) break
      // The program with its words after the runner's own options, a -- and the version of its package, or the line
      // of -c, as the re-review of cc88d93 asked, with the variables set for it.
      const set = Object.entries(env).map(([name, value]) => `${name}=${value}`)
      return { path: '', args: [], env, inner: execLine(own, set) }
    } else if (RUNNERS.has(`${first} ${second}`)) {
      rest = rest.slice(2)
      while (rest[0]?.startsWith('-')) rest = rest.slice(/^(-p|--package)$/.test(rest[0] ?? '') ? 2 : 1)
      fetched = true
    } else break
  }
  const [named = '', ...args] = rest
  // A package with its version, like prisma@6 of npx, runs prisma, as the re-review of the freedom fixes found.
  const path = fetched ? named.replace(/(?<=[^/@])@[^/]*$/, '') : named
  return { path, args, env, inner: null }
}

function concernsOfCall(call: Call, at: Place, depth: number, dialect: Dialect): Concern[] {
  const outer = passed
  passed = dialect === 'sh' ? passedOn(call.words, outer) : outer
  try {
    // What a shell runs of the variables that the call sets, like PS4 or BASH_ENV, as the re-review of ad28958 found.
    const hidden =
      dialect === 'sh'
        ? hiddenLines(call, at).flatMap((line) =>
            concernsOf(line, at.workspace, at.folder, depth + 1, at.computer, 'sh', doubtOf(at)),
          )
        : []
    const own = concernsOfCallItself(call, at, depth, dialect)
    return (hidden.length > 0 ? [...hidden, ...own] : own).map((concern) => withItself(concern, [call], at))
  } finally {
    passed = outer
  }
}

/** A concern with the calls that it is about and the text in which they stand, around what these run themselves. */
function withItself(
  concern: Concern,
  calls: readonly Call[],
  { line, dialect }: Pick<Place, 'line' | 'dialect'>,
): Concern {
  const command = calls.map(({ words }) => wordsShown(words)).join('; ')
  const { itself = { command, texts: [] } } = concern
  if (line === undefined || itself.texts[0] === line) return { ...concern, itself }
  const dialects = [dialect, ...textsOf(itself).map((text) => text.dialect)]
  const isOther = dialects.some((one) => one !== 'sh')
  return { ...concern, itself: { ...itself, texts: [line, ...itself.texts], ...(isOther ? { dialects } : {}) } }
}

/** The texts in which what a concern is about stands, each with the shell that reads it. */
export const textsOf = ({ texts, dialects }: NonNullable<Concern['itself']>): ShellText[] =>
  texts.map((text, n) => ({ text, dialect: dialects?.[n] ?? 'sh' }))

/**
 * The variables that the programs which a call runs get from the calls around it, like APP_DATABASE=… in front of
 * pnpm db:reset, whose script runs prisma with it, as hyderabad's rows of #176 found a database elsewhere deleted with
 * only a notice. Set while a call is judged, see `passedOn`.
 */
let passed: Record<string, string> = {}

/**
 * What a call passes on to what it runs: the variables that it sets for itself over those that it got, as a shell does.
 * Not those that it got through env -i, sudo without -E, doas or su, which start from another set.
 */
function passedOn(words: readonly string[], outer: Record<string, string>): Record<string, string> {
  const { start, env } = withoutWrappers(words)
  const wrappers = words.slice(0, start)
  const programs = wrappers.map((word) => programOf(word))
  const clears =
    programs.some((program) => program === 'doas' || program === 'su') ||
    (programs.includes('sudo') && !wrappers.some((word) => /^-[a-zA-Z]*E|^--preserve-env/.test(word))) ||
    (programs.includes('env') &&
      wrappers.some((word) => /^-[a-zA-Z]*i[a-zA-Z]*$|^--ignore-environment$|^-$/.test(word)))
  if (!clears && Object.keys(env).length === 0) return outer
  return { ...(clears ? {} : outer), ...env }
}

/**
 * The commands that variables run where a call sets them, also by export, which the re-review of ad28958 found free
 * (hidden commands): the file of BASH_ENV and ENV and those of ZDOTDIR, which a shell runs when it starts, as if they
 * were sourced, where they are or the line writes them; what a prompt, like PS4 of set -x, runs when the shell shows
 * it; and PROMPT_COMMAND. Each a line of sh.
 */
function hiddenLines(call: Call, at: Place): string[] {
  const ran = runs(call.words)
  const set = Object.entries(ran.env)
  if (/^(export|declare|typeset|local|readonly)$/.test(programOf(ran.path))) {
    for (const arg of ran.args) {
      const assignment = ASSIGNMENT.exec(arg)
      if (assignment) set.push([assignment[1] ?? '', assignment[2] ?? ''])
    }
  }
  const lines: string[] = []
  const sourced = (file: string) => {
    if (/[$`]/.test(file)) return lines.push('. $HIDDEN')
    const path = placeOf(file, at)
    if (existsSync(path) || writtenText(path) !== undefined) lines.push(wordsShown(['.', path]))
  }
  for (const [name, value] of set) {
    if (value === '') continue
    if (name === 'BASH_ENV' || name === 'ENV') sourced(value)
    else if (name === 'ZDOTDIR')
      for (const file of ['.zshenv', '.zprofile', '.zshrc', '.zlogin', '.zlogout']) sourced(`${value}/${file}`)
    else if (/^(PS[0-4]|PROMPT|RPROMPT|RPS[12]|SPROMPT)$/.test(name) && /[$`]/.test(value))
      lines.push(`: "${value.replace(/["\\]/g, '\\$&')}"`)
    else if (name === 'PROMPT_COMMAND') lines.push(value)
    // A function that bash takes from its variables, like env 'BASH_FUNC_ls%%=() { …; }' bash -c ls, which then runs
    // in place of the program, as the freedom fixes A3 found: its body, as a line of its own.
    else if (/^BASH_FUNC_/.test(name) && /^\s*\(\)/.test(value)) lines.push(value.replace(/^\s*\(\)\s*/, ''))
  }
  return lines
}

/**
 * Variables that load code into a program, like NODE_OPTIONS=--require ./x.js or LD_PRELOAD, by the values that do: a
 * reviewer runs none, like python -c (hidden commands).
 */
const LOADS_CODE: Record<string, RegExp> = {
  NODE_OPTIONS: /(^|\s)(-r|--require|--import|--loader|--experimental-loader)(\s|=|$)/,
  LD_PRELOAD: /\S/,
  LD_AUDIT: /\S/,
  DYLD_INSERT_LIBRARIES: /\S/,
  PERL5OPT: /-[MmdI]/,
  RUBYOPT: /-[rI]/,
  JAVA_TOOL_OPTIONS: /agent|OnError|OnOutOfMemoryError/i,
  _JAVA_OPTIONS: /agent|OnError|OnOutOfMemoryError/i,
  JDK_JAVA_OPTIONS: /agent|OnError|OnOutOfMemoryError/i,
}

/** Whether a call, or the line before it, sets a variable that loads code into a program, see `LOADS_CODE`. */
function loadsCode(env: Record<string, string>, at: Place): boolean {
  const given = mayGive(Object.keys(LOADS_CODE), at)
  return Object.entries(LOADS_CODE).some(([name, loads]) => {
    if (Object.hasOwn(env, name)) return loads.test(env[name] ?? '')
    if (!given) return false
    const values = valuesFor(name, at)
    return values === null || values.some((value) => value !== (process.env[name] ?? '') && loads.test(value))
  })
}

/**
 * What a call does itself, see `concernsOfCall`, and what it keeps to run later in a terminal of the user, outside the
 * data guard, judged like a job (A4): also in a task, where the guard keeps the files that are there, but a missing one
 * may be made, like the settings of gh of one who never set any. Besides what the call runs itself, which ( … ) >> or
 * bash -c … >> before a startup file return early, as the review of #267 found.
 */
function concernsOfCallItself(call: Call, at: Place, depth: number, dialect: Dialect): Concern[] {
  const own = concernsOfCallBody(call, at, depth, dialect)
  // Its own words, without the files of its redirects.
  const { ran } = ownWords(call)
  const program = ran.inner === null ? nameOfProgram(ran.path, dialect) : programOf(call.words[0] ?? '')
  const later = runsLater(program, ran.inner === null ? ran.args : call.words.slice(1), call, at, dialect)
  if (starting !== null && !guessing && setsForLater(program, ran.args, dialect)) starting.add(wordsShown(call.words))
  if (later === null) return own
  // An alias of gh runs only when somebody writes it.
  if (program !== 'gh') startsBesides(call, later.lines)
  const outside: Outside = at.computer === false ? 'full' : at.computer
  const found: Concern[] = []
  // A job gets none of the variables of the line that keeps it.
  const around = passed
  passed = {}
  try {
    for (const { line, dialect: language, folder } of later.lines)
      found.push(...concernsOf(line, at.workspace, folder, depth + 1, outside, language, doubtOf(at)).map(runsThen))
  } finally {
    passed = around
  }
  if (later.unread) found.push(runsThen(unreadable(wordsShown(call.words))))
  return [...own, ...found]
}

function concernsOfCallBody(call: Call, at: Place, depth: number, dialect: Dialect): Concern[] {
  const { words, stdin, piped } = call
  const ran = runs(words)
  // What a wrapper runs itself, like env -S 'git push --force', with what comes in after <, like
  // npx prisma db execute --stdin < drop.sql, as the review of #252 found.
  if (ran.inner !== null) {
    if (namesLine(call, ran.inner)) return [unreadable(wordsShown(words))]
    const input = call.inputs?.at(-1)
    const line = input === undefined ? ran.inner : `${ran.inner} < ${quoted(input)}`
    return judgedFrom(at, () =>
      [line, ...withLinesOf(line, call, at)].flatMap((each) =>
        concernsOf(each, at.workspace, at.folder, depth + 1, at.computer, 'sh', doubtOf(at)),
      ),
    )
  }
  const { path } = ran
  if (dialect === 'sh' && xargsOf(call, path)?.names) return [unreadable(wordsShown(words))]
  const program = nameOfProgram(path, dialect)
  // The files that it reads and writes are no words of a program whose command and options say what it does, like
  // "$log" of gh api … > "$log", which was taken for an option that changes something.
  const args = HAS_COMMANDS.has(program) ? ownWords(call).ran.args : ran.args
  // What a shell, PowerShell or cmd runs, from its words, a file or its input, as the re-review of cc88d93 asked: judged
  // like the line of sh -c, and asked when Vecdo cannot read it first, like curl … | sh or echo "$X" | sh.
  // `file`: a file of its own, like sh deploy.sh, in which a program named by a variable is usual.
  // `given`: the words that it gets, like those behind sh deploy.sh, and the name that is its $0 in sh -c.
  // `called`: the name by which a shell of its own runs it, which is its $0. `shellOf`: the line in whose shell it runs.
  const script = (
    inner: string | null,
    language: Dialect,
    file = false,
    given: readonly string[] = [],
    called?: Omit<Called, 'text'>,
    shellOf: string | null = null,
  ): Concern[] => {
    const unread = unreadable(wordsShown(words))
    if (inner === null) return [unread]
    const isUnknown = unknownScript(inner, language, file)
    // What it may run that it does not say itself, like git "$@", and nothing of what it says stays unread for that.
    const says = language === 'sh' ? mayRunIn(inner, given, at, file || ofFile) : []
    const own = says?.length !== 0 ? [alwaysAsked(unread, { says })] : isUnknown ? [unread] : []
    if (!inner.trim() || wholeIsUnknown(inner, language) || (isUnknown && language !== 'sh')) return own
    const judge = () =>
      judgedFrom(at, () => concernsOf(inner, at.workspace, at.folder, depth + 1, at.computer, language, doubtOf(at)))
    return [...own, ...(file ? inFile(judge, called && { ...called, text: inner }) : partOfLine(shellOf, judge))]
  }
  // What comes in. Of what others of its group read too, like head of { head -1; sh; } <<EOF, nobody can tell what is
  // left: it counts as not read, besides all that the whole of it says.
  const incoming = (language: Dialect, given: readonly string[] = []): Concern[] => {
    const all = script(allInputOf(call, dialect, at), language, fromFile(call), given)
    return isShared(call) && !all.some(({ unread }) => unread) ? [...all, unreadable(wordsShown(words))] : all
  }

  // What goes into a function of the line, like f() { sh; }; echo '…' | f: each of its calls may run it, as the re-review
  // of 65dbce5 found (S-11).
  const fed = piped === true || stdin !== '' || (call.inputs?.length ?? 0) > 0
  if (fed && dialect === 'sh' && mayDefine(program, [at.line ?? '', ...(judgedNow()?.lines ?? [])]))
    return [unreadable(wordsShown(words))]
  if (program === 'powershell' || program === 'pwsh') {
    // -File runs a file, and -Command - or -File -, or no command at all, what comes in.
    const { line = null, file } = powerShellRuns(args)
    if (file === '-' || line?.trim() === '-' || (file === undefined && line === null)) return incoming('powershell')
    return script(file !== undefined ? scriptFile(file, at) : line, 'powershell', file !== undefined)
  }
  if (program === 'cmd') {
    const line = cmdLine(args)
    return line === null ? incoming('cmd') : script(line, 'cmd')
  }
  if (program === 'invoke-expression' || program === 'iex') {
    // Its words, or what a pipe gives it, like irm … | iex.
    const own = args.filter((arg) => !/^-command$/i.test(arg)).join(' ')
    return own ? script(own, 'powershell') : incoming('powershell')
  }
  // A script of the project, like .\deploy.ps1: what it runs counts.
  // Each is read before the first is judged, as what one of them runs may write the next.
  const scripts = windowsScripts(path, program, at).map((file) => ({ file, text: scriptFile(file, at) }))
  const ofScripts = scripts.flatMap(({ file, text }) => script(text, languageOf(file) ?? 'powershell', true))
  // Without its ending the path may be a program too, which counts as one.
  if (ofScripts.length > 0 || (scripts.length > 0 && languageOf(path) !== undefined)) return ofScripts

  if (SHELLS.has(program)) {
    // With the doubt of the line around it, like a shell in a container whose settings Vecdo does not see.
    const takes = shellRuns(args)
    if (takes === 'nothing') return []
    const xargs = xargsOf(call, path)
    if (xargs && !isShellOfItsOwn(xargs, args)) return script(null, 'sh')
    if (takes === 'input') return incoming('sh', args.slice(args.findIndex((arg) => /^-[a-z]*s$/.test(arg)) + 1))
    const own = 'line' in takes ? takes.line : takes.file
    // Behind xargs, more comes in than stands there.
    const given = [...args.slice(args.indexOf(own) + 1), ...(xargs ? ['$_'] : [])]
    return 'line' in takes
      ? [own, ...withLinesOf(own, call, at)].flatMap((line) => script(line, 'sh', false, given))
      : script(scriptFile(own, at), 'sh', true, given, { name: own, folder: at.folder })
  }
  // source and . run a file in the shell itself, like source <(curl …).
  if (program === 'source' || (program === '.' && dialect === 'sh')) {
    if (args[0] === undefined) return []
    // A file that sets up a shell, but what it runs in its turn that changed is read like a script, as the re-review of
    // ad28958 found ~/.zshrc running a ~/.fzf.zsh that a turn made (R6-1).
    const setup = setupPlaces(args[0], at)
    if (setup !== null) {
      const { changed, unknown } = setupChain(setup, at)
      return [
        ...(unknown ? [unreadable(wordsShown(words))] : []),
        ...changed.flatMap((path) => script(scriptText(path), 'sh', true)),
      ]
    }
    return script(scriptFile(args[0], at), 'sh', true, args.slice(1))
  }
  if (program === 'eval') {
    const text = args.join(' ').trim()
    if (printsSetup(text, at)) return []
    return [text, ...withLinesOf(text, call, at)].flatMap((line) => script(line, 'sh'))
  }
  // What osascript runs in a shell, like do shell script "…", besides what it does itself, as the re-review of cc88d93
  // asked.
  // Through xargs, its statements may come in, like xargs -0 osascript -e.
  const apple =
    program !== 'osascript'
      ? null
      : xargsOf(call, path)
        ? { text: null, commands: null }
        : appleScriptOf(args, call, at, dialect)
  const ofAppleScript =
    apple === null
      ? []
      : apple.commands === null
        ? [{ ...data(UNREADABLE), rule: wordsShown(words) }]
        : [...appleScriptConcerns(apple.text ?? ''), ...apple.commands.flatMap((line) => script(line, 'sh'))]
  // Programs that run another one with variables from elsewhere, like dotenv -e .env.production -- prisma …: what they run
  // counts, and where its database is cannot be known.
  const inner = runnerCommand(program, args, call.inputs?.at(-1))
  if (inner) {
    // And what the runner does itself, like heroku run, which runs on a server of Heroku.
    const found = RULES[program]?.(args, at) ?? null
    const own = (found === null ? [] : Array.isArray(found) ? found : [found]).map((concern) => ({
      ...concern,
      rule: concern.rule ?? [program, ...args].join(' '),
    }))
    const doubt = inner.elsewhere ? 'elsewhere' : true
    // Each concern once, which both ways to read the words may find.
    const seen = new Set<string>()
    const ran = inner.commands
      .flatMap((words) => concernsOf(wordsShown(words), at.workspace, at.folder, depth + 1, at.computer, 'sh', doubt))
      .filter((concern) => {
        const key = `${concern.category}\0${concern.title}\0${concern.told ?? ''}`
        return !seen.has(key) && seen.add(key) !== undefined
      })
    return [...own, ...ran]
  }
  // A script of the task, named with its folder, like ./deploy.sh, or one without .sh that sh runs, also one that the
  // line writes, like ./x after curl -o x …, as the re-review of ead0d89 found.
  const ownText = ownScript(path, at)
  if (ownText !== undefined) return script(ownText, 'sh', true, args, { name: path, folder: at.folder })
  // A program of Windows that the line brought from elsewhere, like .\tool.exe after curl.exe -o tool.exe ….
  if (runsBrought(path, program, args, at)) return [alwaysAsked(unreadable(wordsShown(words)), { says: null })]
  if (['npm', 'pnpm', 'yarn', 'bun'].includes(program)) return concernsOfPackage(program, args, at, depth)
  // turbo, nx and lerna run the scripts and targets of the projects of a workspace, as the re-reviews of the freedom
  // fixes found, from any folder of it; lerna exec a program in each.
  const tasks = tasksOf(program, args)
  const ofTasks =
    tasks === null
      ? []
      : tasks.exec !== undefined
        ? execFolders(at.folder, tasks.filters).flatMap(({ folder, doubt }) => {
            // Each concern once, which more than one way to read the words may find.
            const seen = new Set<string>()
            return (tasks.exec ?? [])
              .flatMap((line) =>
                ofPackage(line, folder, () =>
                  concernsOf(line, at.workspace, folder, depth + 1, at.computer, 'sh', doubt || doubtOf(at)),
                ),
              )
              .filter((concern) => {
                const key = `${concern.category}\0${concern.title}\0${concern.told ?? ''}`
                return !seen.has(key) && seen.add(key) !== undefined
              })
          })
        : tasksIn(at.folder, tasks.names, tasks.filters).flatMap(({ folder, line, doubt }) =>
            line === null
              ? [unreadable(wordsShown(words))]
              : ofPackage(line, folder, () =>
                  inFile(() =>
                    concernsOf(line, at.workspace, folder, depth + 1, at.computer, 'sh', doubt || doubtOf(at)),
                  ),
                ),
          )

  // What options of the program run, like tar -I 'sh -c …' or rsync -e …, what find runs for each file that it finds,
  // and what git runs besides itself, each as a line of its own, as the re-reviews of 65dbce5 (S-13) and ad28958 asked.
  const isGit = program === 'git'
  const ofCommands = [
    ...commandsOfOptions(program, isTar(program) ? withTarOptions(args, withoutWrappers(words).env, at) : args),
    ...findCommands(program, args),
    ...toolLines(program, args),
    ...(program === 'trap' && dialect === 'sh' ? trapLines(args) : []),
    ...(isGit ? gitCommands(args, at, withoutWrappers(words).env) : []),
  ].flatMap((line) => script(line, 'sh', false, [], undefined, program === 'trap' ? (at.line ?? null) : null))
  // Of sed, any of its words may be the code whose lines these are.
  const ofCode = () => codeOf(program, args, fedByInput(call), at).flatMap((line) => script(line, 'sh'))
  ofCommands.push(...(/^g?sed$/.test(program) ? guessed(ofCode) : ofCode()))
  if (isGit && changesWhatGitRuns(call, at))
    ofCommands.push({ ...data(CHANGED_GIT), still: {}, rule: wordsShown(words) })
  // The hooks that it runs, like a script of its own (S6).
  if (isGit)
    for (const text of hooksFor(call, () => gitHookScripts(args, at))) ofCommands.push(...script(text, 'sh', true))
  // What a job runs later, outside the data guard, so judged like with Full access at least (S5).
  const jobs = scheduled(program, args, call, at, dialect)
  if (jobs !== null) {
    startsBesides(call, jobs.lines)
    const later: Outside = at.computer === false ? 'full' : at.computer
    // A job gets none of the variables of the line that schedules it.
    const around = passed
    passed = {}
    try {
      for (const { line, dialect: language, folder } of jobs.lines)
        ofCommands.push(
          ...concernsOf(line, at.workspace, folder, depth + 1, later, language, doubtOf(at)).map(runsThen),
        )
    } finally {
      passed = around
    }
    if (jobs.unread) ofCommands.push(runsThen(unreadable(wordsShown(words))))
    if (jobs.deletes)
      ofCommands.push({
        ...data(program === 'crontab' ? 'Delete the jobs that cron runs?' : 'Delete jobs of the Task Scheduler?'),
        rule: wordsShown(words),
      })
  }

  const here = {
    ...at,
    // What the line itself may set, like export DOCKER_HOST=$X, over what the calls around it pass on.
    env: { ...passed, ...engineVariables(at), ...withoutWrappers(words).env },
    piped: piped ?? false,
    stdin: stdin !== '',
    fed: fedOf(call, path, at),
    ...(call.inputs?.length ? { input: call.inputs.at(-1) } : {}),
    call,
  }
  // A file with passwords or keys, named by any program that may show or copy it, as the review of #167 asked; or all of
  // a folder that holds such files, like grep -r … ~ or tar of the home folder. Besides what the program does itself,
  // as the re-review of cc88d93 asked, so that a yes to the one is never a yes to the other.
  // What a container runs names the paths of its own disk: by their names alone, like over ssh, as the re-review of
  // cc88d93 found docker compose exec api sh -c 'cat ~/.npmrc' judged by the home folder of this computer.
  const container = CONTAINER_PROGRAMS.has(program)
  // The variables that a container gets, like -e AWS_SHARED_CREDENTIALS_FILE=/root/.aws/credentials, read nothing.
  // The key that ssh itself uses goes nowhere, but what comes in after < does, like the .env of ssh shop-1 'cat > x' < .env.
  const sent = program === 'ssh' ? (call.inputs ?? []) : []
  const checked = container
    ? withoutEnvOfContainers(ran.args)
    : program === 'git'
      ? withoutSshCommand(ran.args)
      : program === 'ssh'
        ? sent
        : ran.args
  const secrets =
    (!USES_KEYS.has(program) || sent.length > 0) &&
    secretWords(checked, at.folder, {
      program,
      unsure: at.unsure,
      dialect,
      onDisk: !container,
    }).length > 0
      ? [{ ...secret('Read a password or key?'), rule: [program, ...args].join(' ') }]
      : readsAllOf(program, ran.args, at.folder)
        ? [{ ...secret('Read files with passwords or keys?'), rule: [program, ...args].join(' ') }]
        : []
  const outside = at.computer === true ? COMPUTER_RULES : at.computer === 'full' ? DELETING_RULES : {}
  const found = RULES[program]?.(args, here) ?? outside[program]?.(args, here) ?? null
  const ruled = [
    ...(found === null ? [] : Array.isArray(found) ? found : [found]),
    // The git history of the project outside the folders of the task, in every mode.
    ...(changesHistory(call, program, args, here) ? [history(CHANGES_HISTORY)] : []),
  ]
  const own = [
    ...secrets,
    ...ofTasks,
    ...ofAppleScript,
    // A file with secrets that the program names itself is asked once, like find ~/.ssh -exec cat {} +.
    ...ofCommands.filter(
      (concern) => !secrets.some((own) => own.category === concern.category && own.title === concern.title),
    ),
    ...ruled.map((concern) => ({
      ...{ ...concern, rule: concern.rule ?? [program, ...args].join(' ') },
      ...(program === 'gh' && [...(call.literal?.values() ?? [])].includes(false) ? { varies: true as const } : {}),
    })),
  ]
  // A tool of a database that runs in a container, like docker exec api npx prisma migrate reset: its settings there
  // are not those of the folder, so where its database is cannot be told, as the re-review of the freedom fixes asked.
  if (container && program !== 'kubectl' && program !== 'oc') {
    const sub = args.findIndex((arg) => arg === 'exec' || arg === 'run')
    const start = sub < 0 ? -1 : args.findIndex((arg, at) => at > sub && IN_CONTAINER.test(programOf(arg)))
    if (start >= 0) {
      // With the values that this line gives them, where its shell puts them in, like $n of sh -c "dropdb shop_$n".
      const filled = args
        .slice(start)
        .map((word) =>
          call.literal?.get(word) !== false
            ? [word]
            : /[`]|\$\(/.test(word)
              ? null
              : withPlainValues(word, at, ONE_WORD_AGAIN),
        )
      const words = args.slice(start).map((word, n) => (filled[n]?.length === 1 ? (filled[n]?.[0] ?? word) : word))
      const others = words.flatMap((word, n) =>
        withLinesOf(word, call, at).map((line) => words.map((other, m) => (m === n ? line : other))),
      )
      const isShell = /^(sh|bash|zsh|dash|ash)$/.test(programOf(words[0] ?? ''))
      const takes = isShell ? shellRuns(words.slice(1)) : 'nothing'
      // What comes in from this computer, which a shell runs that gets no line and no file of its own.
      const text = cameIn(call, dialect, at)
      const lines = typeof takes === 'object' && 'line' in takes ? takes.line : takes === 'input' ? text : null
      const calls = lines ? callsIn(lines, 'sh') : []
      // Files with secrets in the container count by their names, never by the files of this computer.
      const ofThisDisk = (concern: Concern) => concern.category !== 'secret' || !PATH_SECRETS.has(concern.title)
      const reads = [words, ...calls.map((call) => call.words)].some(
        ([name = '', ...rest]) => secretWords(rest, '/', { program: programOf(name), onDisk: false }).length > 0,
      )
      const theirs =
        reads && secrets.length === 0
          ? [{ ...secret('Read a password or key?'), rule: [program, ...args].join(' ') }]
          : []
      // A shell in the container of a database, like sh -c 'psql -U "$POSTGRES_USER" -c …': its clients reach that
      // database, as docker exec … psql does, unless something in its lines may lead them elsewhere (`leavesClients`).
      const inside: Inside = {
        words: [
          ...Object.entries(here.env).map(([name, value]) => `${name}=${value}`),
          program,
          ...args.slice(0, start),
        ],
        folder: at.folder,
        ...(text === null ? { unseen: true } : text === '' ? {} : { text }),
      }
      const isSure =
        isShell &&
        !(at.elsewhere || at.unsure || filled.includes(null)) &&
        (at.doubtful !== true || at.sameEngine === true)
      // With what comes in, like the script of docker exec -i web sh < "$file".
      const input = call.inputs?.at(-1)
      const given =
        takes === 'input' && text
          ? ` <<'${END_OF_INPUT}'\n${text}\n${END_OF_INPUT}`
          : input === undefined
            ? ''
            : ` < ${quoted(input)}`
      const there = [words, ...others].flatMap((each) =>
        concernsOf(
          `${each.map(quoted).join(' ')}${given}`,
          at.workspace,
          at.folder,
          depth + 1,
          at.computer,
          'sh',
          isSure ? inside : true,
        ),
      )
      return [...theirs, ...there.filter(ofThisDisk), ...own]
    }
  }
  return own
}

/** Ends the lines that come into a shell in a container, where Vecdo writes them behind it. */
const END_OF_INPUT = 'VECDO_END_OF_INPUT'

/**
 * What comes into a call from this computer, as `inputOf` reads it, and also what cat gives it of files: `null` when
 * Vecdo cannot read it first, '' when nothing comes in.
 */
function cameIn(call: Call, dialect: Dialect, at: Place): string | null {
  const { producer, piped, stdin } = call
  const [name = '', ...files] = producer?.words ?? []
  if (!piped || stdin !== '' || programOf(name) !== 'cat' || files.length === 0) return inputOf(call, dialect, at)
  const texts = files.map((file) => (file.startsWith('-') ? null : scriptFile(file, at)))
  return texts.includes(null) ? null : texts.join('')
}

/** The words of docker and the like without the variables for the container, like -e NAME=value or --env=NAME=value. */
function withoutEnvOfContainers(args: string[]): string[] {
  return args.filter((arg, at) => !/^(-e|--env)(=|$)/.test(arg) && !/^(-e|--env)$/.test(args[at - 1] ?? ''))
}

/** Programs that run commands in containers, whose words name the paths of the containers' own disks. */
const CONTAINER_PROGRAMS = new Set(['docker', 'podman', 'docker-compose', 'nerdctl', 'kubectl', 'oc'])

/** The questions about files with secrets that their paths make. */
const PATH_SECRETS = new Set(['Read a password or key?', 'Read files with passwords or keys?'])

/** Tools of databases and what starts them, as they run in a container. Not the clients, which are judged apart. */
const IN_CONTAINER =
  /^(sh|bash|zsh|dash|ash|npx|bunx|pnpm|yarn|bun|bundle|php|prisma|drizzle-kit|sequelize|sequelize-cli|rails|rake|knex|supabase|typeorm|alembic|flask|django-admin|python|python3)$/

/**
 * Programs that read every file in a folder, with the option that makes them do so: `true` when they always do. tar only
 * when it makes an archive, find only when it runs something on what it finds.
 */
const READS_ALL: Record<string, RegExp | true> = {
  grep: /^(-[a-zA-Z]*[rR][a-zA-Z0-9]*|--recursive|--dereference-recursive)$/,
  egrep: /^(-[a-zA-Z]*[rR][a-zA-Z0-9]*|--recursive)$/,
  fgrep: /^(-[a-zA-Z]*[rR][a-zA-Z0-9]*|--recursive)$/,
  rg: true,
  ag: true,
  ack: true,
  tar: /^(-?[a-zA-Z]*c[a-zA-Z]*|--create)$/,
  zip: /^(-[a-zA-Z]*r[a-zA-Z]*|--recurse-paths)$/,
  '7z': /^a$/,
  cp: /^(-[a-zA-Z]*[rRa][a-zA-Z]*|--recursive|--archive)$/,
  rsync: /^(-[a-zA-Z]*[ra][a-zA-Z]*|--recursive|--archive)$/,
  scp: /^-[a-zA-Z]*r[a-zA-Z]*$/,
  find: /^-(exec|execdir|ok|okdir)$/,
  // PowerShell and cmd, as the re-review of the freedom fixes found: PowerShell takes any start of a name, like -rec,
  // findstr letters together, like /si, and xcopy switches without spaces, like /s/e.
  'get-childitem': /^-(r(e(c(u(r(se?)?)?)?)?)?|de(p(th?)?)?)$/i,
  gci: /^-(r(e(c(u(r(se?)?)?)?)?)?|de(p(th?)?)?)$/i,
  findstr: /^[/-][a-z]*s[a-z]*$/i,
  'select-string': true,
  sls: true,
  'compress-archive': true,
  robocopy: /^\/(s|e|mir)$/i,
  xcopy: /^\/(.*\/)?(s|e)(\/.*)?$/i,
}

/** Whether a call reads all of a folder that holds files with secrets, like the home folder or ~/.config. */
function readsAllOf(program: string, args: readonly string[], folder: string): boolean {
  const reads = READS_ALL[program]
  if (!reads) return false
  // The first word of tar may be its options without a dash, like czf.
  if (
    reads !== true &&
    !args.some((arg, at) => reads.test(arg) || (program === 'tar' && at === 0 && reads.test(arg)))
  ) {
    return false
  }
  // Not the pattern of grep, rg, ag or ack, unless -e or -f gives it.
  const searches = ['grep', 'egrep', 'fgrep', 'rg', 'ag', 'ack'].includes(program)
  const given = args.some((arg) => /^(-e|--regexp|-f|--file)(=|$)/.test(arg) || /^-e./.test(arg))
  const pattern = searches && !given ? args.findIndex((arg) => !arg.startsWith('-')) : -1
  return args.some((arg, at) => at !== pattern && !arg.startsWith('-') && holdsSecrets(arg, folder))
}

/**
 * `npm run something`, where what counts is the command behind it, and the like of every package manager: in each
 * package that it works in, the script, the program of exec, or the command of the package manager itself.
 */
function concernsOfPackage(program: string, args: string[], at: Place, depth: number): Concern[] {
  const own = concernsOfPackageItself(program, args, at, depth)
  // A shell of the settings that runs every script, like script-shell=./x.sh of .npmrc, which a turn before may have
  // written, as the review of c8796fd found (S6).
  if (!/^(npm|pnpm|yarn)$/.test(program) || args.includes('--help') || !runsScripts(program, args, at)) return own
  if (!otherScriptShell(at)) return own
  const concern = unreadable([program, ...args].join(' '))
  return own.some((one) => sameConcern(one, concern)) ? own : [concern, ...own]
}

/**
 * Whether npm, pnpm or yarn run scripts with a shell that is not one of the system, by script-shell of a .npmrc or
 * .yarnrc of the folder, one above it or the home folder, or npm_config_script_shell: also one that Vecdo cannot tell.
 */
function otherScriptShell(at: Place): boolean {
  const system = (value: string) =>
    /^(\/(usr\/)?(local\/)?bin\/|\/opt\/homebrew\/bin\/)?(sh|bash|zsh|dash|ksh)$/.test(value) ||
    /^([a-z]:\\[^"$%]*\\)?(cmd|pwsh|powershell|bash|sh)(\.exe)?$/i.test(value)
  const names = ['npm_config_script_shell', 'NPM_CONFIG_SCRIPT_SHELL', 'YARN_SCRIPT_SHELL']
  // Values of the line only where it may give them, else that of the engine, which counts as the system's.
  const given = mayGive(names, at)
  for (const name of names) {
    const value = at.env?.[name]
    if (value !== undefined && !system(value)) return true
    if (!given) continue
    const values = valuesFor(name, at)
    if (values === null || values.some((value) => value !== (process.env[name] ?? '') && !system(value))) return true
  }
  const files: string[] = []
  for (let folder = at.folder; ; folder = dirname(folder)) {
    files.push(join(folder, '.npmrc'), join(folder, '.yarnrc'))
    if (dirname(folder) === folder) break
  }
  files.push(join(homedir(), '.npmrc'), join(homedir(), '.yarnrc'))
  for (const file of new Set(files)) {
    if (!present(file)) continue
    const text = settingsText(file)
    if (text === null) return true
    for (const [, raw = ''] of text.matchAll(/^[ \t]*script[-_]shell[ \t]*[= \t][ \t]*(.*?)[ \t]*$/gm))
      if (!system(raw.replace(/^"(.*)"$|^'(.*)'$/, '$1$2'))) return true
  }
  return false
}

function concernsOfPackageItself(program: string, args: string[], at: Place, depth: number): Concern[] {
  if (args.includes('--help')) return []
  if (depth > MAX_DEPTH) return [tooDeep(program, args)]
  // The packages of a workspace that it works in, like --filter api, -r or yarn workspaces foreach: the same command
  // in the folder of each, as the re-review of cc88d93 asked, without doubt where Vecdo found the package by its name
  // or folder. A filter that chooses none that Vecdo finds works in any of them, in doubt.
  const selection = selectionOf(program, args, at.folder)
  if (selection) {
    const { plain, folders, found, unread } = selection
    const each = found ? folders : folders.length > 0 ? folders : [at.folder]
    // The same concern of each package once, like the publish of pnpm -r publish; and where a file of the workspace is
    // one that Vecdo cannot read first, what any package may run (S-8).
    const all = [
      ...(unread && runsScripts(program, plain, at) ? [unreadable([program, ...args].join(' '))] : []),
      ...each.flatMap((folder) =>
        concernsOfPackage(program, plain, { ...at, folder, doubtful: at.doubtful === true || !found }, depth + 1),
      ),
    ]
    return all.filter((concern, at) => all.findIndex((other) => sameConcern(other, concern)) === at)
  }
  const run = packageRun(program, args, at)
  const { place, words, name, extra, ran, unread } = run
  const judged = (line: string) =>
    ofPackage(line, place.folder, () =>
      concernsOf(line, place.workspace, place.folder, depth + 1, place.computer, 'sh', doubtOf(place)),
    )
  const judge = (line: string) => inFile(() => judged(line))
  // The scripts that it runs before and after, like pretest of npm test or prepare of npm install, as the review of
  // c8796fd found npm t and npm rum free with a script that pushes (B5); each concern once.
  const { script, others } = scriptsRun(program, run)
  const distinct = (concerns: Concern[]) =>
    concerns.filter((concern, at) => concerns.findIndex((other) => sameConcern(other, concern)) === at)
  const around = () => others.flatMap(judge)
  // exec, x and dlx run a program, like pnpm exec prisma migrate reset --force or npx -c '…'; after run, a script of
  // that name, as the re-review of 65dbce5 found npm run x free with rm -rf ~/Documents in it (S-9). yarn and pnpm may
  // take x or exec for a script of that name, as the review of c8796fd found (B5).
  if (!ran && EXEC_COMMANDS.has(name)) {
    const line = execLine(extra)
    return distinct([...(line === null ? [] : judged(line)), ...(program !== 'npm' && script ? judge(script) : [])])
  }
  // --dry-run publishes nothing, but its scripts still run, like prepack of npm publish --dry-run.
  const said = ONLY_CHECKS.test(name) ? [] : [name]
  const own = args.includes('--dry-run') ? null : (registry(words, place) ?? byName(said, place))
  const owns = (own === null ? [] : Array.isArray(own) ? own : [own]).map((concern) => ({
    ...concern,
    rule: concern.rule ?? [program, ...args].join(' '),
  }))
  const withExtra = (line: string) => (extra.length > 0 ? `${line} ${wordsShown(extra)}` : line)
  // A package.json that Vecdo cannot read first may have any script of that name, as the re-review of 65dbce5 found it
  // taken for one without scripts (S-8).
  if (unread && runsScripts(program, args, at)) return [unreadable([program, ...args].join(' ')), ...owns]
  // A command of the package manager itself, like publish, whatever scripts its packages have, as the re-review of
  // cc88d93 asked; and the script of its name, which it runs as a hook, like publish after publishing.
  if (!ran && PACKAGE_COMMANDS.has(name) && !SCRIPT_COMMANDS.has(PACKAGE_ALIASES[name] ?? name)) {
    return distinct([...owns, ...(script ? judge(script) : []), ...around()])
  }
  // A script with what comes after its name, as the review of #167 asked, like pnpm db migrate reset --force.
  if (script) return distinct([...judge(withExtra(script)), ...around()])
  // Without a script of that name, pnpm, yarn and bun run the program of the project, like pnpm prisma migrate reset;
  // yarn and bun also after run, like yarn run prisma migrate reset --force (#176).
  const binary = runsProgram(program, ran, name) ? judged(wordsShown([name, ...extra])) : []
  return distinct([...binary, ...owns, ...around()])
}

/**
 * Whether what a command of a package manager runs reaches another computer, in each package that it works in: its
 * script, what exec runs, or the program of the project, like npm exec -w api -- ssh prod.
 */
function packageReaches(program: string, args: string[], cwd: string, depth: number): boolean {
  if (depth > MAX_DEPTH) return true
  const selection = selectionOf(program, args, cwd)
  if (selection) {
    const { plain, folders, unread } = selection
    const at: Place = { workspace: [cwd], folder: cwd, computer: false, dialect: 'sh' }
    if (unread && runsScripts(program, plain, at)) return true
    return (folders.length > 0 ? folders : [cwd]).some((folder) => packageReaches(program, plain, folder, depth + 1))
  }
  const at: Place = { workspace: [cwd], folder: cwd, computer: false, dialect: 'sh' }
  const run = packageRun(program, args, at)
  const { place, name, extra, ran, unread } = run
  const inner = (line: string | null) =>
    line !== null && line !== '' && reachesOtherComputers(line, place.folder, depth + 1)
  // Also the scripts that it runs before and after, see `scriptsRun`.
  const { script, others } = scriptsRun(program, run)
  if (others.some(inner)) return true
  if (!ran && EXEC_COMMANDS.has(name)) return inner(execLine(extra)) || (program !== 'npm' && inner(script))
  if (unread && runsScripts(program, args, at)) return true
  if (script) return inner(extra.length > 0 ? `${script} ${wordsShown(extra)}` : script)
  return runsProgram(program, ran, name) && (ran || !PACKAGE_COMMANDS.has(name)) && inner(wordsShown([name, ...extra]))
}

/**
 * Whether a package manager runs the program of the project by `name` where it has no script of that name: pnpm, yarn
 * and bun do by the name alone, and yarn and bun also after run, as hyderabad's rows of #176 found yarn run prisma
 * migrate reset --force free. npm and pnpm run only scripts after run.
 */
function runsProgram(program: string, ran: boolean, name: string): boolean {
  return name !== '' && program !== 'npm' && (!ran || program === 'yarn' || program === 'bun')
}

/** Whether two concerns ask or tell the same. */
function sameConcern(one: Concern, other: Concern): boolean {
  return (
    one.category === other.category &&
    one.title === other.title &&
    one.rule === other.rule &&
    one.own === other.own &&
    one.told === other.told &&
    one.worktree?.target === other.worktree?.target &&
    one.worktree?.folder === other.worktree?.folder
  )
}

/** A command of a package manager whose scripts call scripts deeper than Vecdo reads: asked, never let through. */
function tooDeep(program: string, args: string[]): Concern {
  return { ...data(TOO_DEEP), rule: [program, ...args].join(' ') }
}

/** What exec, x and dlx of npm, pnpm, yarn and bun run, as `npx` and `bunx` do. */
const EXEC_COMMANDS = new Set(['exec', 'x', 'dlx'])
/** Commands of npm, pnpm, yarn and bun that only look, or set up the package manager, and run no script of a project. */
const LOOKS_ONLY = new Set(
  `ls list ll la outdated why explain view info show v help whoami root bin search doctor licenses sbom query
  completion token owner team access star stars dist-tag deprecate login logout config get set prefix ping cache
  store`.split(/\s+/),
)

/** Whether a command of a package manager may run a script of a project: not exec, nor one that only looks. */
function runsScripts(program: string, args: string[], at: Place): boolean {
  const { name, ran } = packageRun(program, args, at)
  if (ran) return true
  if (EXEC_COMMANDS.has(name) || LOOKS_ONLY.has(name)) return false
  // Only its version or help, like npm --version; npm without a command runs nothing either.
  return name !== '' || (program !== 'npm' && !args.some((arg) => /^(-v|-h|--version|--help)$/.test(arg)))
}

/** Commands of npm and pnpm that run the script of their name. */
const SCRIPT_COMMANDS = new Set(['test', 't', 'tst', 'start', 'stop', 'restart'])

/**
 * Other names of the commands of npm, pnpm, yarn and bun, by the command that they stand for, as the review of c8796fd
 * found npm t, npm rum deploy and npm it free with a script that pushes (B5).
 */
const PACKAGE_ALIASES: Record<string, string> = {
  t: 'test',
  tst: 'test',
  i: 'install',
  in: 'install',
  ins: 'install',
  inst: 'install',
  insta: 'install',
  instal: 'install',
  isnt: 'install',
  isnta: 'install',
  isntal: 'install',
  isntall: 'install',
  add: 'install',
  a: 'install',
  'clean-install': 'ci',
  ic: 'ci',
  'install-clean': 'ci',
  'isntall-clean': 'ci',
  it: 'install-test',
  cit: 'install-ci-test',
  'clean-install-test': 'install-ci-test',
  sit: 'install-ci-test',
  rb: 'rebuild',
  ln: 'link',
  up: 'update',
  upgrade: 'update',
  udpate: 'update',
  ddp: 'dedupe',
  un: 'uninstall',
  unlink: 'uninstall',
  remove: 'uninstall',
  rm: 'uninstall',
  r: 'uninstall',
}

/** The words of npm that run a script by its name, like npm run-script build or npm rum build. */
function runsByName(program: string, word: string): boolean {
  return word === 'run' || word === 'run-script' || (program === 'npm' && (word === 'rum' || word === 'urn'))
}

/** The scripts of a project that npm, pnpm, yarn and bun run when they install it, or a package into it. */
const INSTALL_SCRIPTS = ['preinstall', 'install', 'postinstall', 'prepublish', 'preprepare', 'prepare', 'postprepare']

/**
 * The scripts of package.json that a command runs besides the one of its name, as the package managers run them, like
 * pretest and posttest of npm test, or prepare of npm install, which Vecdo read nowhere before: by the command that it
 * stands for (`PACKAGE_ALIASES`). Each where any of the package managers runs it, as they differ.
 */
const LIFECYCLE: Record<string, string[]> = {
  install: INSTALL_SCRIPTS,
  ci: INSTALL_SCRIPTS,
  update: INSTALL_SCRIPTS,
  uninstall: INSTALL_SCRIPTS,
  dedupe: INSTALL_SCRIPTS,
  prune: INSTALL_SCRIPTS,
  rebuild: INSTALL_SCRIPTS,
  link: INSTALL_SCRIPTS,
  deploy: INSTALL_SCRIPTS,
  import: INSTALL_SCRIPTS,
  'install-test': [...INSTALL_SCRIPTS, 'pretest', 'test', 'posttest'],
  'install-ci-test': [...INSTALL_SCRIPTS, 'pretest', 'test', 'posttest'],
  test: ['pretest', 'test', 'posttest'],
  start: ['prestart', 'start', 'poststart'],
  stop: ['prestop', 'stop', 'poststop'],
  restart: ['prerestart', 'restart', 'postrestart', 'prestop', 'stop', 'poststop', 'prestart', 'start', 'poststart'],
  pack: ['prepack', 'prepare', 'postpack'],
  publish: ['prepublishOnly', 'prepack', 'prepare', 'postpack', 'prepublish', 'publish', 'postpublish'],
  version: ['preversion', 'version', 'postversion'],
}

/**
 * The scripts of package.json that a command of a package manager runs, by their names: `main`, whose words get what
 * comes after its name, and the others before and after it (`LIFECYCLE`), like pretest of npm t, or prebuild and
 * postbuild of npm run build and of pnpm build. A command of another name, like npm t, also by its own name, in case a
 * package manager takes it for a script.
 */
function scriptsRun(
  program: string,
  { name, ran, extra, scripts }: { name: string; ran: boolean; extra: string[]; scripts: Record<string, unknown> },
): { main: string; script: string | null; others: string[] } {
  const scriptOf = (key: string) => {
    const value = Object.hasOwn(scripts, key) ? scripts[key] : null
    return typeof value === 'string' && value !== '' ? value : null
  }
  const command = ran ? '' : (PACKAGE_ALIASES[name] ?? (name === '' && program === 'yarn' ? 'install' : name))
  const main = SCRIPT_COMMANDS.has(command) ? command : name
  const script = scriptOf(main) ?? scriptOf(name)
  // npm audit fix installs too.
  const lifecycle = command === 'audit' && extra.includes('fix') ? INSTALL_SCRIPTS : LIFECYCLE[command]
  const around = lifecycle ?? (script !== null ? [`pre${main}`, `post${main}`] : [])
  const others = [...new Set([...(main !== name ? [name] : []), ...around])].filter((key) => key !== main)
  return { main, script, others: others.flatMap((key) => scriptOf(key) ?? []) }
}

/**
 * The line that exec, x or dlx runs, after their own options: the program and its words, like prisma migrate reset of
 * npm exec prisma@6 -- migrate reset, or the line of the shell of -c; with `set`, the variables set for it, before it.
 * `null` when there is none.
 */
function execLine(words: string[], set: string[] = []): string | null {
  const dashes = words.indexOf('--')
  const own = dashes >= 0 ? words.slice(0, dashes) : words
  const call = own.findIndex((word) => word === '-c' || word === '--call' || word.startsWith('--call='))
  if (call >= 0) {
    const line = own[call]?.startsWith('--call=') ? own[call].slice('--call='.length) : own[call + 1]
    if (!line) return null
    return set.length > 0 ? wordsShown([...set, 'sh', '-c', line]) : line
  }
  let start = -1
  for (let i = 0; i < own.length; i++) {
    const word = own[i] ?? ''
    if (!word.startsWith('-')) {
      start = i
      break
    }
    // -p prisma and --package prisma name what to install, not what runs.
    if (/^(-p|--package|-w|--workspace|-C|--dir|--prefix|-F|--filter)$/.test(word)) i++
  }
  // A -- right after the package is the runner's, like npm exec prisma@6 -- migrate; after more words it is the
  // program's own, like npx dotenv -e .env -- prisma …; before the program it ends the runner's options.
  const line =
    start < 0
      ? words.slice(dashes + 1)
      : start === own.length - 1 && dashes >= 0
        ? [own[start] ?? '', ...words.slice(dashes + 1)]
        : words.slice(start)
  if (dashes < 0 && start < 0) return null
  if (line.length === 0) return null
  // A package with its version runs its program, like prisma@6; one of a scope may be named by it, like @prisma/cli.
  const [first = '', ...rest] = line
  const bare = first.replace(/(?<=[^/@])@[^/]*$/, '')
  const scoped = /^@([^/]+)\/(.+)$/.exec(bare)
  const programs = scoped ? [scoped[2] ?? '', scoped[1] ?? ''] : [bare]
  return programs.map((program) => wordsShown([...set, program, ...rest])).join(' ; ')
}

/**
 * The packages of a workspace that a command of a package manager works in, and the command for each: `null` when it
 * works in its own folder. `found`: whether Vecdo found each package by its name or folder. `more`: it may work in others
 * besides them.
 */
function selectionOf(
  program: string,
  args: string[],
  folder: string,
): { plain: string[]; folders: string[]; found: boolean; more?: boolean; unread?: boolean } | null {
  const filters: string[] = []
  let every = false
  let root = false
  let base = folder
  const plain: string[] = []
  const named = (option: string) =>
    program === 'npm' ? /^(-w|--workspace)$/.test(option) : /^(-F|--filter)$/.test(option)
  const everyOne = program === 'pnpm' ? /^(-r|--recursive)$/ : /^(--workspaces|-ws)$/
  let command = -1
  // run and exec take the options of the package manager before what they run, like bun run --filter api db:reset.
  let open = false
  for (let i = 0; i < args.length; i++) {
    const arg = args[i] ?? ''
    // npm takes its workspaces after the name of the script too; the others only before it.
    if (command >= 0 && program !== 'npm' && !open) {
      plain.push(arg)
      continue
    }
    if (arg === '--') {
      plain.push(...args.slice(i))
      break
    }
    const [option = '', value] = arg.split('=', 2)
    if (named(option)) {
      filters.push(value ?? args[++i] ?? '')
      continue
    }
    if (everyOne.test(option)) {
      every = true
      continue
    }
    if (program === 'pnpm' && /^(-w|--workspace-root)$/.test(option)) {
      root = true
      continue
    }
    // -C apps/web of pnpm and the like: the workspace of that folder, which the chosen packages already are.
    if (FOLDER_OPTIONS.includes(option)) {
      base = resolve(base, value ?? args[++i] ?? '')
      continue
    }
    plain.push(arg)
    if (arg.startsWith('-')) {
      if (value === undefined && PACKAGE_VALUES.includes(option)) plain.push(args[++i] ?? '')
    } else if (command < 0) {
      command = plain.length - 1
      open = ['run', 'run-script', 'exec', 'x', 'dlx'].includes(arg)
    } else open = false
  }
  // yarn workspace api db:reset, yarn workspaces foreach -A run db:reset and yarn workspaces run db:reset of yarn 1.
  if (program === 'yarn') {
    const [first, second] = plain.filter((arg) => !arg.startsWith('-'))
    if (first === 'workspace' && second) {
      const at = plain.indexOf(second)
      filters.push(second)
      plain.splice(0, at + 1)
    } else if (first === 'workspaces' && (second === 'foreach' || second === 'run')) {
      const rest = plain.slice(plain.indexOf(second) + 1)
      let i = 0
      for (; i < rest.length && rest[i]?.startsWith('-'); i++) {
        const [option = '', value] = (rest[i] ?? '').split('=', 2)
        if (/^(--include|--from)$/.test(option)) filters.push(value ?? rest[++i] ?? '')
        else if (/^(--exclude|-j|--jobs|--since)$/.test(option) && value === undefined) i++
      }
      if (filters.length === 0) every = true
      plain.splice(0, plain.length, ...rest.slice(i))
    }
  }
  if (filters.length === 0 && !every && !root) return null
  const top = workspaceRoot(base)
  if (root && filters.length === 0 && !every) return { plain, folders: [top], found: true }
  const { projects: packages, unread } = projectsOf(top)
  const chosen =
    every && filters.length === 0
      ? packages
      : packages.filter((one) => filters.some((filter) => matches(one, filter, top)))
  // With a... of pnpm also what a needs, and with -w or --include-workspace-root also the root.
  const more =
    filters.some((filter) => /\.\.\.|[\^![]/.test(filter)) ||
    (root && filters.length > 0) ||
    args.some((arg) => /^(-iwr|--include-workspace-root)(=|$)/.test(arg))
  if (chosen.length > 0) return { plain, folders: chosen.map((one) => one.folder), found: true, more, unread }
  // None found: any of them, so that none goes unseen.
  return { plain, folders: packages.map((one) => one.folder), found: false, unread }
}

/** Whether a filter of a package manager, turbo, nx or lerna chooses a package: by its name, without its scope, or folder. */
function matches({ name, folder }: { name: string; folder: string }, filter: string, root: string): boolean {
  const bare = filter
    .replace(/^\{(.*)\}$/, '$1')
    .replace(/\.\.\.$|^\.\.\.|\^\.\.\.$/g, '')
    .replace(/^!/, '')
  if (bare === '' || filter.startsWith('!')) return false
  if (name === bare || name.replace(/^@[^/]+\//, '') === bare || resolve(root, bare) === folder) return true
  if (!bare.includes('*')) return false
  const pattern = bare
    .split('*')
    .map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&'))
    .join('.*')
  return new RegExp(`^${pattern}$`).test(name)
}

/**
 * The folder of the workspace that a folder belongs to, like the root of a monorepo for apps/api: the nearest one with
 * pnpm-workspace.yaml, workspaces in package.json, nx.json, turbo.json or lerna.json.
 */
function workspaceRoot(folder: string): string {
  let at = folder
  for (let up = 0; up < 8; up++) {
    if (
      ['pnpm-workspace.yaml', 'nx.json', 'turbo.json', 'lerna.json'].some(
        (file) => projectFile(join(at, file)).text !== undefined,
      )
    )
      return at
    // Also one that Vecdo cannot read first, which may list workspaces.
    const manifest = projectJson(join(at, 'package.json'))
    if (manifest === null || manifest?.workspaces) return at
    const parent = dirname(at)
    if (parent === at) break
    at = parent
  }
  return folder
}

/**
 * The projects of each workspace lately, for a few seconds, as the re-review of cc88d93 found the walk slow: with the
 * files that it read, which a line that writes one of them makes others.
 */
const projectsKept = new Map<
  string,
  { at: number; projects: { name: string; folder: string }[]; unread: boolean; files: string[] }
>()

/**
 * The packages of a workspace of npm, pnpm, yarn or bun in a folder, by their names and folders: from the list of
 * pnpm-workspace.yaml or the workspaces of package.json, with * and ** of one or more levels; and the projects of nx,
 * with a project.json. Also those of a package.json or project.json that the line writes. `unread`: one of their files
 * is one that Vecdo cannot read first, so that any package may be there, as the re-review of 65dbce5 found (S-8).
 */
function projectsOf(root: string): { projects: { name: string; folder: string }[]; unread: boolean } {
  const named = namedProjectFiles(root)
  const kept = projectsKept.get(root)
  if (
    kept &&
    Date.now() - kept.at < 5_000 &&
    named.files.length === 0 &&
    !named.unknown &&
    kept.files.every((file) => writtenText(file) === undefined)
  )
    return kept
  const files: string[] = []
  let unread = named.unknown
  let written = named.files.length > 0
  const text = (path: string) => {
    files.push(path)
    const found = projectFile(path)
    if (found.text === null) unread = true
    if (found.written) written = true
    return found.text
  }
  const json = (path: string) => {
    const found = text(path)
    try {
      return typeof found === 'string' ? JSON.parse(found) : undefined
    } catch {
      return undefined
    }
  }
  const globs: string[] = []
  const pnpm = text(join(root, 'pnpm-workspace.yaml')) ?? ''
  for (const [, glob] of pnpm.matchAll(/^[ \t]*-[ \t]*["']?([^"'#\n]+?)["']?[ \t]*$/gm)) if (glob) globs.push(glob)
  const manifest = json(join(root, 'package.json'))
  const listed = Array.isArray(manifest?.workspaces) ? manifest.workspaces : manifest?.workspaces?.packages
  if (Array.isArray(listed)) globs.push(...listed.filter((glob: unknown): glob is string => typeof glob === 'string'))
  const lerna = json(join(root, 'lerna.json'))?.packages
  if (Array.isArray(lerna)) globs.push(...lerna.filter((glob: unknown): glob is string => typeof glob === 'string'))
  const nx = text(join(root, 'nx.json')) !== undefined
  // The projects of nx are wherever a project.json is, up to a few levels.
  if (nx) globs.push('*', '*/*', '*/*/*')
  const folders = new Set<string>()
  const subfolders = (folder: string) => {
    try {
      return readdirSync(folder, { withFileTypes: true })
        .filter(
          (entry) =>
            entry.isDirectory() &&
            !['node_modules', 'dist', 'build'].includes(entry.name) &&
            !entry.name.startsWith('.'),
        )
        .map((entry) => entry.name)
    } catch {
      return []
    }
  }
  const walk = (folder: string, parts: string[], depth: number) => {
    if (depth > 4 || folders.size > 2_000) return
    const [part, ...more] = parts
    if (part === undefined) {
      folders.add(folder)
      return
    }
    if (part === '*' || part === '**') {
      for (const name of subfolders(folder)) {
        walk(join(folder, name), more, depth + 1)
        if (part === '**') walk(join(folder, name), parts, depth + 1)
      }
      if (part === '**') walk(folder, more, depth + 1)
      return
    }
    walk(join(folder, part), more, depth + 1)
  }
  for (const glob of globs.filter((glob) => !glob.startsWith('!'))) walk(root, glob.replace(/^\.\//, '').split('/'), 0)
  if (nx) folders.add(root)
  // A package that the line makes, like echo '…' > packages/new/package.json, may be one too.
  for (const file of named.files) folders.add(dirname(file))
  const projects = [...folders].flatMap((folder) => {
    let name: unknown = json(join(folder, 'package.json'))?.name
    const project = text(join(folder, 'project.json'))
    if (project !== undefined) {
      try {
        name = (project === null ? null : JSON.parse(project)?.name) ?? name ?? basename(folder)
      } catch {
        name ??= basename(folder)
      }
    }
    return typeof name === 'string' ? [{ name, folder }] : []
  })
  if (projectsKept.size > 50) projectsKept.clear()
  // What the line writes holds for this line only.
  if (written) projectsKept.delete(root)
  else projectsKept.set(root, { at: Date.now(), projects, unread, files })
  return { projects, unread }
}

/**
 * The package.json and project.json files below the root of a workspace that the calls of the line name, which may be
 * new packages: `unknown` when one is named in a way that Vecdo cannot read, like "$d/package.json".
 */
function namedProjectFiles(root: string): { files: string[]; unknown: boolean } {
  const context = judgedNow()
  if (!context) return { files: [], unknown: false }
  const files = new Set<string>()
  let unknown = false
  for (const { call, at } of context.calls) {
    if (context.running.includes(call)) continue
    for (const word of call.words) {
      if (!/(^|[\\/])(package|project)\.json$/.test(word)) continue
      if (/[$`*?[{]/.test(word)) unknown = true
      else {
        const path = placeOf(word, at)
        if (isInside(path, root) && dirname(path) !== root) files.add(path)
      }
    }
  }
  return { files: [...files], unknown }
}

/**
 * The command lines of a task of a project, like db:reset of turbo, nx or lerna: its script in package.json, and a
 * target of nx in project.json that runs commands or a script. `null` for one of those files that Vecdo cannot read
 * first, which may have any (S-8).
 */
function taskLines(folder: string, name: string): (string | null)[] {
  const lines: (string | null)[] = []
  const script = scriptOf(folder, name)
  if (script !== undefined) lines.push(script)
  const project = projectJson(join(folder, 'project.json'))
  if (project === null) lines.push(null)
  try {
    const target = project?.targets?.[name]
    const executor = String(target?.executor ?? '')
    const options = target?.options ?? {}
    if (/(^|:)run-commands$/.test(executor) || (executor === '' && (options.command || options.commands))) {
      const commands = [options.command, ...(Array.isArray(options.commands) ? options.commands : [])]
      for (const command of commands) {
        const line = typeof command === 'string' ? command : command?.command
        if (typeof line === 'string' && line !== '') lines.push(line)
      }
    } else if (/(^|:)run-script$/.test(executor) && typeof options.script === 'string') {
      const own = scriptOf(folder, options.script)
      if (own !== undefined) lines.push(own)
    }
  } catch {
    // Not valid right now.
  }
  return lines
}

/** The script of a name in the package.json of a folder: `null` when Vecdo cannot read the file first (S-8). */
function scriptOf(folder: string, name: string): string | null | undefined {
  const manifest = projectJson(join(folder, 'package.json'))
  if (manifest === null) return null
  const scripts = manifest?.scripts
  const script = scripts && typeof scripts === 'object' && Object.hasOwn(scripts, name) ? scripts[name] : undefined
  return typeof script === 'string' && script !== '' ? script : undefined
}

/**
 * The task lines of `names` of the projects that filters choose, like turbo run db:reset --filter=api: each with its
 * folder, and in doubt when no filter found its project, as then those of every project count, so that none goes
 * unseen.
 */
function tasksIn(
  folder: string,
  names: string[],
  filters: string[],
  every = false,
): { folder: string; line: string | null; doubt: boolean }[] {
  const root = workspaceRoot(folder)
  const { projects, unread } = projectsOf(root)
  const linesOf = (chosen: { folder: string }[], doubt: boolean) =>
    chosen.flatMap(({ folder: own }) =>
      every
        ? [{ folder: own, line: '', doubt }]
        : names.flatMap((name) => taskLines(own, name).map((line) => ({ folder: own, line, doubt }))),
    )
  // Where a file of the workspace is one that Vecdo cannot read first, any package may be there: what runs in it is not
  // known, and lerna exec may run in the folder of the call too.
  const missing = unread ? [{ folder, line: every ? '' : null, doubt: true }] : []
  const chosen =
    filters.length > 0 ? projects.filter((one) => filters.some((filter) => matches(one, filter, root))) : projects
  const found = linesOf(chosen, false)
  if (found.length > 0 || filters.length === 0) return [...found, ...missing]
  return [...linesOf(projects, true), ...missing]
}

/**
 * The folders of the packages that lerna exec runs its command in. Where Vecdo finds none, lerna may still know some, so
 * the command counts in the folder of the call, in doubt, as the re-review of ead0d89 found it judged nowhere.
 */
function execFolders(folder: string, filters: string[]): { folder: string; doubt: boolean }[] {
  const found = tasksIn(folder, [], filters, true)
  return found.length > 0 ? found : [{ folder, doubt: true }]
}

/** Whether a word is the same word however sh reads it, in quotes or not, like prisma or --scope=api. */
function plainWord(word: string): boolean {
  return /^[\w@%+=:,./-]+$/.test(word)
}

/** A word as sh reads it back as that one word, like 'it'\''s'. */
function quoted(word: string): string {
  return `'${word.replaceAll("'", "'\\''")}'`
}

/** The scripts and the packages that turbo, nx or lerna run, like turbo run db:reset --filter=api. `null` for others. */
function tasksOf(program: string, args: string[]): { names: string[]; filters: string[]; exec?: string[] } | null {
  if (!['turbo', 'nx', 'lerna'].includes(program)) return null
  const values = (...names: string[]) =>
    args.flatMap((arg, at) => {
      const [option = '', value] = arg.split('=', 2)
      if (!names.includes(option)) return []
      return (value ?? args[at + 1] ?? '').split(',').filter(Boolean)
    })
  // Every word that is no option, also one that may be the value of an option, like api of --scope api: which options
  // take a value differs between versions, and a name too many finds no script, while one too few misses it.
  const plain = args.filter((arg) => !arg.startsWith('-') && arg !== 'run')
  if (program === 'turbo') return { names: plain, filters: values('--filter', '-F') }
  if (program === 'lerna' && plain[0] === 'exec') {
    // After --, the command alone, as the re-review of ead0d89 found lerna exec --scope api -- prisma … read as the
    // program api. Without --, the options of lerna come first, some with a value, like --scope api: each word that may
    // be the program counts.
    // lerna runs the words joined with spaces in a shell, as the re-review of 65dbce5 found
    // lerna exec -- 'prisma migrate reset --force' free (S-12): one word may hold a whole line.
    const after = args.slice(args.indexOf('exec') + 1)
    const dashes = after.indexOf('--')
    // And as words, each a word of its own, as the review of c8796fd found lerna exec -- sh -c '…' free that way (S1).
    const ways = dashes >= 0 ? [after.slice(dashes + 1)] : programStarts(after, LERNA_VALUED, LERNA_SWITCHES)
    const lines = ways.flatMap((words) =>
      words.length === 0
        ? []
        : words.every(plainWord)
          ? [words.join(' ')]
          : [words.join(' '), words.map(quoted).join(' ')],
    )
    return lines.length === 0 ? null : { names: [], filters: values('--scope'), exec: lines }
  }
  if (program === 'nx' && plain[0] === 'exec') {
    // nx exec runs a command in each project like lerna exec, in a shell too (S-12): each word in double quotes, as
    // "sh" "-c" "…", where $ and ` still count, as the review of c8796fd found nx exec -- sh -c '…' free when its words
    // were joined (B1). And joined, like older versions.
    const after = args.slice(args.indexOf('exec') + 1)
    const dashes = after.indexOf('--')
    const ways = dashes >= 0 ? [after.slice(dashes + 1)] : programStarts(after, NX_EXEC_VALUED, new Set())
    const lines = ways.flatMap((words) =>
      words.length === 0
        ? []
        : words.every(plainWord)
          ? [words.join(' ')]
          : [words.map((word) => `"${word}"`).join(' '), words.join(' ')],
    )
    return lines.length === 0 ? null : { names: [], filters: values('-p', '--projects'), exec: lines }
  }
  if (program === 'lerna') return args.includes('run') ? { names: plain, filters: values('--scope') } : null
  if (plain.includes('run-many') || plain.includes('affected')) {
    return { names: values('-t', '--target', '--targets'), filters: values('-p', '--projects') }
  }
  // nx run api:db-reset, nx api:db-reset, nx db-reset api. A target may have a colon itself, like db:reset, or a
  // configuration after one, like build:production: every way counts.
  const names = plain.flatMap((word) => {
    const [, ...target] = word.split(':')
    return [word, target.join(':'), target[0] ?? '']
  })
  return plain.length > 0
    ? { names: [...new Set(names.filter(Boolean))], filters: plain.map((word) => word.split(':')[0] ?? '') }
    : null
}

/** Options of nx exec with a value, like --projects api. */
const NX_EXEC_VALUED = new Set(['-p', '--projects', '--exclude', '--parallel', '--nxBail', '--output-style'])

/** Options of lerna exec with a value, like --scope api, and those without one. --since may have one or not. */
const LERNA_VALUED = new Set([
  '--scope',
  '--ignore',
  '--concurrency',
  '--loglevel',
  '--max-buffer',
  '--npm-client',
  '--profile-location',
])
const LERNA_SWITCHES = new Set([
  '--stream',
  '--parallel',
  '--no-bail',
  '--bail',
  '--no-prefix',
  '--profile',
  '--no-progress',
  '--no-sort',
  '--reject-cycles',
  '--no-private',
  '--include-dependents',
  '--include-dependencies',
  '--exclude-dependents',
  '--include-merged-tags',
  '--ci',
  '--no-ci',
])

/**
 * The ways a command may start after the options of a runner, like lerna exec --scope api prisma …: past the value of an
 * option that takes one, and both ways after one that Vecdo does not know, or that may have a value, like --since.
 */
function programStarts(words: string[], valued: Set<string>, switches: Set<string>): string[][] {
  const starts = new Set<number>()
  const seen = new Set<number>()
  const walk = (n: number) => {
    if (n >= words.length || seen.has(n)) return
    seen.add(n)
    const word = words[n] ?? ''
    if (!word.startsWith('-')) {
      starts.add(n)
      return
    }
    const option = word.split('=', 1)[0] ?? ''
    if (word.includes('=') || switches.has(option)) walk(n + 1)
    else if (valued.has(option)) walk(n + 2)
    else {
      walk(n + 1)
      walk(n + 2)
    }
  }
  walk(0)
  return [...starts].sort((a, b) => a - b).map((n) => words.slice(n))
}

/** Options of npm, pnpm, yarn and bun with a value, like --reporter silent. */
const PACKAGE_VALUES = [
  '--reporter',
  '--loglevel',
  '--registry',
  '--store-dir',
  '--cache-dir',
  '--network-concurrency',
  '--child-concurrency',
  '--workspace-concurrency',
  '--use-node-version',
  '--resolution-mode',
  '--test-pattern',
  '--changed-files-ignore-pattern',
]

/** The options of npm, pnpm, yarn and bun that make them work in another folder. */
const FOLDER_OPTIONS = ['-C', '--dir', '--prefix', '--cwd']

/** The options by which these choose packages, and whether they stand only before the name of the command. */
const CHOOSES_PACKAGES = new Map([
  ['npm', { options: ['-w', '--workspace'], isBefore: false }],
  ['pnpm', { options: ['-F', '--filter', '--filter-prod'], isBefore: true }],
  ['bun', { options: ['-F', '--filter'], isBefore: true }],
  ['turbo', { options: ['-F', '--filter'], isBefore: false }],
  ['lerna', { options: ['--scope', '--ignore'], isBefore: false }],
])

/**
 * Where a call says in which packages it works, like ./packages/* of pnpm --filter './packages/*' build. That names no
 * file that it writes: what the scripts of these packages write their own lines tell.
 */
function choosesPackages(program: string, args: readonly string[]): number[] {
  const chooses = CHOOSES_PACKAGES.get(program)
  const found: number[] = []
  for (let n = 0; chooses && n < args.length; n++) {
    const arg = args[n] ?? ''
    if (arg === '--') break
    if (!arg.startsWith('-')) {
      // What stands behind the name of a script is for that, but run and exec have that name behind them.
      if (chooses.isBefore && !['run', 'run-script', 'exec', 'x'].includes(arg)) break
      continue
    }
    const [option = '', value] = arg.split('=', 2)
    if (chooses.options.includes(option)) found.push(value === undefined ? ++n : n)
    else if (value === undefined && [...FOLDER_OPTIONS, ...PACKAGE_VALUES].includes(option)) n++
  }
  return found
}

/** The commands of npm, pnpm, yarn and bun themselves, which are no program of the project. */
const PACKAGE_COMMANDS = new Set(
  `install i add remove rm uninstall un update up upgrade outdated list ls why link unlink pack publish run run-script
  exec dlx x create init test t start stop restart build audit config get set store cache info view version patch
  patch-commit rebuild prune dedupe deploy env workspace workspaces import fetch licenses doctor setup server root bin
  help login logout whoami owner team access token star stars search unpublish deprecate dist-tag ci clean-install
  install-test it explain query sbom completion pm npm`.split(/\s+/),
)

/** What `npm run something` and the like run: the folder, the words, the name and the script of package.json. */
function packageRun(
  program: string,
  args: string[],
  at: Place,
): {
  place: Place
  words: string[]
  name: string
  script: string | null
  extra: string[]
  filtered: boolean
  filters: string[]
  ran: boolean
  /** Its package.json is one that Vecdo cannot read first, which may have any script. */
  unread: boolean
  /** The scripts of its package.json. */
  scripts: Record<string, unknown>
} {
  const folders = FOLDER_OPTIONS
  const packages = ['-F', '--filter', '--workspace', ...(program === 'npm' ? ['-w'] : [])]
  let place = at
  let filtered = false
  const filters: string[] = []
  const words: string[] = []
  // The options of the program itself up to the name of what it runs, after run, or workspace and a name of yarn. All
  // after that name is for what it runs, like --force of pnpm prisma migrate reset --force.
  let named = -1
  for (let i = 0; i < args.length; i++) {
    const arg = args[i] ?? ''
    if (!arg.startsWith('-')) {
      words.push(arg)
      const before = words.length === 1 && runsByName(program, arg)
      const workspace = words[0] === 'workspace' && words.length <= 2
      if (workspace && words.length === 2) {
        filtered = true
        filters.push(arg)
      }
      if (!before && !workspace) {
        named = i
        break
      }
      continue
    }
    const [option = '', value] = arg.split('=', 2)
    if (folders.includes(option)) place = inFolder(place, value ?? args[i + 1] ?? '')
    if (packages.includes(option)) {
      filtered = true
      filters.push(value ?? args[i + 1] ?? '')
    }
    if (/^--(workspaces|recursive)$|^-(ws|r)$/.test(option)) filtered = true
    if (value === undefined && [...folders, ...packages, ...PACKAGE_VALUES].includes(option)) i++
  }
  const name = named >= 0 ? (args[named] ?? '') : ''
  const after = named >= 0 ? args.slice(named + 1) : []
  const extra = after[0] === '--' ? after.slice(1) : after
  // Words of the whole line too, for what is judged by them, like publish.
  words.push(...extra.filter((arg) => !arg.startsWith('-')))
  // npm takes its own options after the name of the script too, before a --, like --prefix apps/api of
  // npm run db:reset --prefix apps/api, as the re-review of ead0d89 found.
  if (program === 'npm' && after[0] !== '--') {
    const own = after.indexOf('--') >= 0 ? after.slice(0, after.indexOf('--')) : after
    own.forEach((arg, n) => {
      const [option = '', value] = arg.split('=', 2)
      if (option === '--prefix') place = inFolder(place, value ?? own[n + 1] ?? '')
    })
  }
  // Not one that Vecdo cannot read first, like one over 200 KB or one that the line downloads (S-8).
  const manifest = projectJson(resolve(place.folder, 'package.json'))
  const scripts = manifest?.scripts && typeof manifest.scripts === 'object' ? manifest.scripts : {}
  const script = Object.hasOwn(scripts, name) ? scripts[name] : null
  const found = typeof script === 'string' && script !== '' ? script : null
  // npm takes -w and --workspace after the name of the script too.
  if (program === 'npm') {
    extra.forEach((arg, at) => {
      if (/^(-w|--workspace)$/.test(arg)) filters.push(extra[at + 1] ?? '')
      else if (arg.startsWith('--workspace=')) filters.push(arg.slice('--workspace='.length))
    })
    if (extra.some((arg) => /^(-w|--workspace(=.*)?|-ws|--workspaces)$/.test(arg))) filtered = true
  }
  return {
    place,
    words: words[0] === 'workspace' ? words.slice(2) : words,
    name,
    script: found,
    extra,
    filtered,
    filters,
    ran: runsByName(program, words[0] ?? ''),
    unread: manifest === null,
    scripts,
  }
}

/** Whether a call gets its input from a file after <, like sh -s < deploy.sh. */
function fromFile({ stdin, inputs = [] }: Call): boolean {
  return stdin === '' && inputs.length > 0
}

/**
 * The words that a program gets from its input besides its own: through xargs, or a pipe of PowerShell, like
 * Get-ChildItem … | Remove-Item, as the re-review of cc88d93 asked. `undefined` when it gets none, `null` when Vecdo
 * cannot read them first. find and Get-ChildItem give paths in the folders that they look in.
 */
function fedOf(call: Call, path: string, at: Place): string[] | null | undefined {
  const { dialect } = at
  const xargs = dialect === 'sh' ? xargsOf(call, path) : null
  if (!xargs && !(dialect === 'powershell' && call.piped === true)) return undefined
  if (xargs?.fromFile) return null
  const [name = '', ...args] = call.producer?.words ?? []
  const program = nameOfProgram(name, dialect)
  if (call.stdin === '' && program === 'find') return findRoots(args)
  if (call.stdin === '' && dialect === 'powershell' && /^(get-childitem|gci|ls|dir)$/.test(program)) {
    const folders = args.filter(
      (arg, n) => !arg.startsWith('-') && !/^-(filter|include|exclude|depth)$/i.test(args[n - 1] ?? ''),
    )
    return folders.length > 0 ? folders : ['.']
  }
  const input = inputOf(call, dialect, at)
  return input === null ? null : input.split(/\s+/).filter(Boolean)
}

/**
 * The option of xargs that says which letters what comes in takes the place of: -I x, -Ix, -i and -J, also after others
 * in the same word, like -0I{}, and --replace, which GNU takes by the start of its name too.
 */
const REPLACES = /^(?:-[0oprtx]*([IiJ])(.*)|--r[a-z]*(?:=(.*))?)$/s

/**
 * Whether xargs runs the program with words from its input: then whether they take the place of a word of its own, like
 * xargs -I{} sh -c '{}', and of which letters in it, whether these name the program itself or stand before it, like
 * xargs -I{} {} -c x or env X={}, and whether the words come from a file, like xargs -a list.txt.
 */
function xargsOf(
  call: Call,
  path: string,
): { replaces: boolean; stands: string | null; names: boolean; fromFile: boolean } | null {
  const before = call.words.slice(0, Math.max(0, call.words.indexOf(path)))
  const at = before.findIndex((word) => programOf(word) === 'xargs')
  if (at < 0) return null
  const options = before.slice(at + 1)
  const replacing = options.findIndex((word) => REPLACES.test(word))
  const [, letter, joined, long] = REPLACES.exec(options[replacing] ?? '') ?? []
  // -i and --replace take {} where they name nothing.
  const isNext = /^[IJ]$/.test(letter ?? '') && !joined
  const stands = replacing < 0 ? null : (isNext ? options[replacing + 1] : joined || long) || '{}'
  const others = [...options.filter((_, n) => n !== replacing && !(isNext && n === replacing + 1)), path]
  return {
    replaces: replacing >= 0,
    stands,
    names: stands !== null && others.some((word) => word.includes(stands)),
    fromFile: options.some((word) => /^(-a|--arg-file)(=|$)/.test(word) || /^-a./.test(word)),
  }
}

/**
 * Whether a shell behind xargs runs a line or a file of its own, which gets what comes in as its words, like
 * xargs -I{} sh -c 'ls "$1"' _ {}. Else what comes in may become the script itself, like xargs -I{} sh -c '{}' or
 * xargs sh, which nobody can read first.
 */
function isShellOfItsOwn({ stands }: { stands: string | null }, args: string[]): boolean {
  const takes = shellRuns(args)
  if (typeof takes === 'string') return false
  const own = 'line' in takes ? takes.line : takes.file
  const before = args.slice(0, args.indexOf(own) + 1)
  return own.trim() !== '' && (stands === null || !before.some((word) => word.includes(stands)))
}

/** Whether what comes in through xargs may be the line that a wrapper runs, like xargs -I{} env -S '{}'. */
function namesLine(call: Call, line: string): boolean {
  const at = call.words.findIndex((word) => programOf(word) === 'xargs')
  // As if a program stood behind the last word, so that all of them count.
  const xargs = at < 0 ? null : xargsOf({ ...call, words: [...call.words, '\0'] }, '\0')
  return xargs !== null && (xargs.names || (xargs.stands !== null && line.includes(xargs.stands)))
}

/**
 * What tools print to set up a shell, which eval runs, like pyenv init - or brew shellenv: variables and functions only.
 * Their words only, never a ; or a $.
 */
const SETS_UP_SHELL =
  /^([\w./-]*\/)?(ssh-agent(\s+-[sc])?|brew\s+shellenv(\s+\w+)?|(pyenv|rbenv|nodenv|jenv|goenv|plenv|phpenv|scalaenv|swiftenv|tfenv)\s+(init|virtualenv-init)(\s+(-{1,2}[\w-]*|zsh|bash|sh|fish|ksh))*|fnm\s+env(\s+[\w=.-]+)*|direnv\s+(hook|export)\s+\w+|(mise|rtx)\s+(activate|env|hook-env)(\s+[\w.=-]+)*|conda\s+shell\.\w+\s+hook|(micromamba|mamba)\s+shell\s+hook(\s+[\w=.-]+)*|opam\s+env(\s+--[\w-]+(=[\w.-]+)?)*|(zoxide|starship|atuin|mcfly|navi|broot)\s+init(\s+[\w.=-]+)*|thefuck\s+--alias(\s+\w+)?|fzf\s+--(zsh|bash|fish)|path_helper(\s+-[sc])?|dircolors(\s+-[bc])?|luarocks\s+path|(kubectl|helm|gh|docker|npm|pnpm|rustup|poetry|pip|pip3|deno|bun|kind|minikube|op|glab|uv|uvx|ruff)\s+completion(\s+-{0,2}[\w-]+)*)$/

/**
 * The files that set up a shell, which source runs, by their place after ~ and the variables of `SETUP_VARIABLES`:
 * the usual files of the home folder and /etc, those of nvm, cargo, sdkman, rvm, asdf, conda, nix, the Google Cloud SDK
 * and oh-my-zsh, and the bin/activate of a Python environment.
 */
const SETUP_FILES = [
  /^~\/\.(zshrc|zshenv|zprofile|zlogin|bashrc|bash_profile|bash_login|bash_aliases|profile|kshrc|fzf\.(bash|zsh)|iterm2_shell_integration\.(zsh|bash))$/,
  /^\/etc\/(profile|bashrc|bash\.bashrc|zshrc|zprofile|zshenv|zlogin|profile\.d\/[\w.-]+\.sh)$/,
  /^(~\/\.nvm|\$NVM_DIR|\$\(brew --prefix nvm\)|\/(opt\/homebrew|usr\/local)\/opt\/nvm)\/(nvm\.sh|bash_completion|etc\/bash_completion\.d\/nvm)$/,
  /^(~\/\.cargo|\$CARGO_HOME)\/env$/,
  /^~\/\.(ghcup|deno|elan|wasmtime|local\/bin)\/env$/,
  /^(~\/\.sdkman|\$SDKMAN_DIR)\/bin\/sdkman-init\.sh$/,
  /^(~\/\.rvm|\/usr\/local\/rvm)\/scripts\/rvm$/,
  /^(~\/\.asdf|\$ASDF_DIR|\$\(brew --prefix asdf\)\/libexec|\/(opt\/homebrew|usr\/local)\/opt\/asdf\/libexec)\/asdf\.sh$/,
  /^(~|\/opt|\/opt\/homebrew|\/opt\/homebrew\/Caskroom\/miniconda)\/(miniconda3|anaconda3|miniforge3|mambaforge|conda|base)\/(etc\/profile\.d\/(conda|mamba)\.sh|bin\/activate)$/,
  /^\$CONDA_PREFIX\/etc\/profile\.d\/(conda|mamba)\.sh$/,
  /^(~\/\.nix-profile|\/nix\/var\/nix\/profiles\/default)\/etc\/profile\.d\/nix(-daemon)?\.sh$/,
  /^(~|\$\(brew --prefix\)\/share|\/opt\/homebrew\/share|\/usr\/local\/share)\/google-cloud-sdk\/(path|completion)\.(zsh|bash)\.inc$/,
  /^(~\/\.oh-my-zsh|\$ZSH)\/oh-my-zsh\.sh$/,
  /^\/opt\/ros\/\w+\/setup\.(bash|zsh|sh)$/,
  /^(\$VIRTUAL_ENV|~\/\.(virtualenvs|pyenv\/versions|local\/share\/virtualenvs)\/[\w.-]+)\/bin\/activate$/,
]

/** The variables of the places of `SETUP_FILES`: one that the line sets counts by its value, see `setupPlaces`. */
export const SETUP_VARIABLES = ['NVM_DIR', 'CARGO_HOME', 'SDKMAN_DIR', 'ASDF_DIR', 'CONDA_PREFIX', 'ZSH', 'VIRTUAL_ENV']

/** Their places when neither the line nor the engine sets them, as the tools make them; the others have none. */
const SETUP_DEFAULTS: Record<string, string> = {
  NVM_DIR: '~/.nvm',
  CARGO_HOME: '~/.cargo',
  SDKMAN_DIR: '~/.sdkman',
  ASDF_DIR: '~/.asdf',
  ZSH: '~/.oh-my-zsh',
}

/**
 * The files that set up a shell count without reading them only when nothing changed them since `unchangedSince`, the
 * start of the engine: what an agent changes or makes, or a link to an older file that it puts in a place, gets the
 * time of then, which only the clock of the system sets back. `brew`: where Homebrew may be, for $(brew --prefix) and
 * $(brew --prefix nvm), on a Mac with Apple's chips, with Intel, and on Linux. Tests set both.
 */
export const setupFiles = {
  unchangedSince: Date.now() - process.uptime() * 1000,
  /**
   * Whether the time of change tells anything: on Windows a program may set it (NtSetInformationFile), so that there
   * every file that sets up a shell is read like a script.
   */
  byTime: process.platform !== 'win32',
  brew: ['/opt/homebrew', '/usr/local', '/home/linuxbrew/.linuxbrew'],
  /**
   * Whether a turn of any chat may have changed a file at a time, in ms, by the times of the turns that the engine keeps,
   * so that what a turn changed counts also after the engine started again, as the re-review of ad28958 asked (S6-2).
   * The engine sets it with `byTurns`.
   */
  changedByTurn: (_time: number): boolean => false,
}

/**
 * How long after a turn ended what it started may still change files, like a check or a process that it left running.
 */
const TURN_AFTER_MS = 10 * 60_000

/**
 * How long before the start of a turn the time of a file it changed may be: the system stamps files by a clock that
 * may be a tick behind that of the engine, like the coarse clock of Linux, or cut to the second, like HFS+.
 */
const TURN_BEFORE_MS = 2_000

/**
 * `setupFiles.changedByTurn` from the times of the turns, from their start until a while after they end, or until now
 * while one runs: read again every few seconds, as turns start and end.
 */
export function byTurns(times: () => { start: number; end: number | null }[]): (time: number) => boolean {
  let kept: { at: number; spans: [number, number][] } | null = null
  return (time) => {
    if (kept === null || Date.now() - kept.at > 5_000) {
      const spans: [number, number][] = []
      const sorted = times()
        .map(({ start, end }): [number, number] => [
          start - TURN_BEFORE_MS,
          end === null ? Number.POSITIVE_INFINITY : end + TURN_AFTER_MS,
        ])
        .sort((one, other) => one[0] - other[0])
      for (const span of sorted) {
        const last = spans.at(-1)
        if (last && span[0] <= last[1]) last[1] = Math.max(last[1], span[1])
        else spans.push(span)
      }
      kept = { at: Date.now(), spans }
    }
    let low = 0
    let high = kept.spans.length - 1
    while (low <= high) {
      const middle = (low + high) >> 1
      const [start, end] = kept.spans[middle] ?? [0, 0]
      if (time < start) high = middle - 1
      else if (time > end) low = middle + 1
      else return true
    }
    return false
  }
}

/** When the chat that is judged began, while `sinceChat` judges for it. */
let chatBegan: number | undefined

/**
 * Judges for a chat that began at `began`, in ms: a file that sets up a shell counts without reading it only as it was
 * before the chat began, and before the engine started, as the re-review of 65dbce5 asked (R5-1), so that also what a
 * turn of an older chat changed after the engine started again is read.
 */
export function sinceChat<T>(began: number | undefined, judge: () => T): T {
  const before = chatBegan
  chatBegan = began
  try {
    return judge()
  } finally {
    chatBegan = before
  }
}

/**
 * The places of a file that sets up a shell, with the variables that neither the line nor the engine sets at the places
 * that the tools make: `null` when one is not known, like $VIRTUAL_ENV of no environment. Each place of Homebrew counts.
 */
function placesOfSetup(word: string, at: Place): string[] | null {
  const brew = /^\$\(brew --prefix(?: (\w+))?\)(.*)$/.exec(word)
  if (brew) return setupFiles.brew.map((prefix) => join(prefix, brew[1] ? `opt/${brew[1]}` : '', brew[2] ?? ''))
  const variable = /^\$(\w+)(?=\/|$)/.exec(word)?.[1]
  const value = variable === undefined ? undefined : (process.env[variable] ?? SETUP_DEFAULTS[variable])
  const place =
    variable === undefined ? word : value === undefined ? null : `${value}${word.slice(variable.length + 1)}`
  return place === null || /[$`]/.test(place) ? null : [placeOf(place, at)]
}

/**
 * Whether a file that sets up a shell is as it was when the engine started: the file as the system finds it, every link
 * on the way to it, like ~/.cargo/env made a link to an older script, and the folders on the way, as one that was moved
 * into its place, like mv ~/Projects/tool ~/.nvm, keeps the times of its files, as the re-review of ad28958 found (S6-3).
 * Also not while a turn of any chat ran, also before the engine started again (S6-2).
 */
function unchangedSinceStart(path: string): boolean {
  if (!setupFiles.byTime) return false
  const since = Math.min(setupFiles.unchangedSince, chatBegan ?? Number.POSITIVE_INFINITY)
  const old = (time: number) => time <= since && !setupFiles.changedByTurn(time)
  try {
    // Every link on the way, also those that a link leads to, like ~/.zshrc → ~/dotfiles/zshrc where ~/dotfiles/zshrc
    // was made a link to another file after: what a dotfile manager links stays free while nothing changes it.
    let place = path
    for (let hops = 0; ; hops++) {
      if (hops > 40) return false
      const link = firstLink(place)
      if (link === null) break
      if (!old(lstatSync(link).ctimeMs)) return false
      place = join(resolve(dirname(link), readlinkSync(link)), relative(link, place))
    }
    return old(statSync(place).ctimeMs) && foldersOnTheWay(place).every((folder) => old(statSync(folder).ctimeMs))
  } catch {
    return false
  }
}

/**
 * The folders above a file up to one that many programs change, whose time tells nothing: the home folder, ~/.config,
 * ~/.local, ~/.cache, the places of Homebrew with their Cellar and opt, and those near the root, like /etc or /usr/local.
 */
function foldersOnTheWay(path: string): string[] {
  const home = homedir()
  const busy = new Set([
    ...['.config', '.local', '.local/share', '.cache'].map((folder) => join(home, folder)),
    ...setupFiles.brew.flatMap((prefix) => [prefix, join(prefix, 'Cellar'), join(prefix, 'opt')]),
  ])
  const folders: string[] = []
  for (let folder = dirname(path); ; folder = dirname(folder)) {
    if (busy.has(folder) || isInside(home, folder) || folder.split(sep).length <= 3) return folders
    folders.push(folder)
  }
}

/** The first link on the way to a path, from the root: `null` when there is none. */
function firstLink(path: string): string | null {
  const parts = resolve(path).split(sep)
  for (let n = 2; n <= parts.length; n++) {
    const place = parts.slice(0, n).join(sep) || sep
    if (lstatSync(place).isSymbolicLink()) return place
  }
  return null
}

/**
 * The folders of tools that a line may put on PATH, like /opt/homebrew/bin or ~/.pyenv/bin of the usual setup of
 * pyenv: none of them is one that a task in the data guard can write, so a program found there by its name is the tool,
 * and not a script of the task.
 */
const TOOL_FOLDERS = [
  /^\/(usr\/(local\/)?|opt\/homebrew\/|opt\/local\/|home\/linuxbrew\/\.linuxbrew\/)?s?bin$/,
  /^\/(usr\/local\/go|nix\/var\/nix\/profiles\/default|run\/current-system\/sw|snap)\/bin$/,
  /^~\/(bin|go\/bin|\.local\/bin|\.(cargo|pyenv|rbenv|nodenv|goenv|jenv|plenv|volta|bun|deno|asdf|ghcup|elan|wasmtime|poetry|nix-profile|dotnet|npm-global|yarn)\/(bin|shims|tools))$/,
  /^~\/(miniconda3|anaconda3|miniforge3|mambaforge)\/(bin|condabin)$/,
]

/**
 * Whether a value of PATH adds only folders of tools to the PATH that was, like "$PYENV_ROOT/bin:$PATH" with
 * PYENV_ROOT="$HOME/.pyenv" in the line: a folder of the task or a temporary one, an empty part, which is the folder
 * of the call, and one that Vecdo cannot tell, like ./bin, $PWD/bin or "$(pyenv root)/shims", may hold a program with
 * the name of a tool. `homeSet`: a line changed HOME, so that ~ and $HOME are not the home folder.
 */
function onlyToolsOnPath(value: string, line: string, homeSet: boolean): boolean {
  const home = homedir()
  return value.split(':').every((entry) => {
    if (/^\$(PATH|\{PATH\})$/.test(entry)) return true
    // A variable of the line by its last value, like PYENV_ROOT of PYENV_ROOT="$HOME/.pyenv", unless the line sets it
    // otherwise too, like read PYENV_ROOT; HOME is the home folder.
    const word = entry
      .replace(/^\$(?:\{(\w+)\}|(\w+))/, (whole, braced?: string, bare?: string) => {
        const name = braced ?? bare ?? ''
        if (name === 'HOME') return homeSet ? whole : '~'
        return setsOtherwise(name, line) ? whole : (valuesOf(name, line).at(-1) ?? whole)
      })
      .replace(/^(\$HOME|\$\{HOME\})(?=\/|$)/, (whole) => (homeSet ? whole : '~'))
      .replace(/(.)\/+$/, '$1')
    if (homeSet && word.startsWith('~')) return false
    const short = word === home || word.startsWith(`${home}/`) ? `~${word.slice(home.length)}` : word
    return !/[$`]/.test(short) && TOOL_FOLDERS.some((folder) => folder.test(short))
  })
}

/**
 * Whether a line may change what the name of a program runs, like pyenv of eval "$(pyenv init -)": it puts on PATH a
 * folder that is not one of a tool, like PATH=./bin:$PATH, sets PATH otherwise, like PATH+=…, read PATH or
 * for PATH in …, sets path or fpath of zsh, also as for path in …, uses hash -p or autoload, or defines an alias or a
 * function, like pyenv() { … }. Then what the program prints may be anything.
 */
function renamesPrograms(line: string, homeSet: boolean): boolean {
  if (valuesOf('PATH', line).some((value) => !onlyToolsOnPath(value, line, homeSet))) return true
  if (setsOtherwise('PATH', line) || /(?:^|[\s;&|(])f?path(?=$|[\s;&|)=+[])/.test(line)) return true
  return /(?:^|[^\w$])(?:PATH\s*\+=|f?path(?:\[[^\]]*\])?\s*\+?=)|\bhash\s+(?:-\w+\s+)*-\w*p|\bautoload\b|\balias\s+(?:-\w+\s+)*[\w.:-]+=|(?:^|[\s;&|({])function\s+[\w.:-]+|[\w.:-]+\s*\(\s*\)/.test(
    line,
  )
}

/** Whether a line, or one that is judged with it, may change what the name of a program runs. */
function renamesIn(lines: readonly string[]): boolean {
  const homeSet = judgedNow()?.home ?? lines.some((line) => touches('HOME', line))
  // Or names one in a way that Vecdo cannot read, like export "${p}TH=…" or functions[pyenv]=… (R6-2).
  return lines.some((line) => renamesPrograms(line, homeSet) || buildsNames(line))
}

/** Whether the line of a call, or one that is judged with it, may change what the name of a program runs. */
function renamesAt(at: Place): boolean {
  return renamesIn([at.line ?? '', ...(judgedNow()?.lines ?? [])])
}

/**
 * Whether the line of a call, or one that is judged with it, like the line that runs its script, sets HOME, like
 * HOME=/tmp/x, for HOME in …, read HOME or $env:HOME = …: then ~ and $HOME are not the home folder that Vecdo reads, so
 * their scripts are not known, as setting HOME before source ~/.zshrc showed.
 */
function setsHome(at: Place): boolean {
  return judgedNow()?.home ?? touches('HOME', at.line ?? '')
}

/**
 * Whether a line names a variable otherwise than by reading it as $X, ${X} or ${X:-…}: by setting it, like X=…, X+=…,
 * X[0]=…, read X, for X in …, printf -v X, ${X:=…}, unset X or a nameref to it, or in a text. Then its value in the line
 * is not known from outside it, as for HOME in /tmp/x; do . ~/.zshrc; done showed.
 */
function touches(name: string, line: string): boolean {
  // Once for each name of a line, as each call of a long line looked at all of it again for HOME and IFS, as the review
  // of 9b42fc4 found.
  return once(
    `touches ${name}`,
    line,
    () => buildsNames(line) || (touchesByName(name, line) && !isLookedFor(name, line)),
  )
}

/**
 * Whether lines of sh name a variable only where they look for it or show its name, like env | grep DOCKER_HOST, which
 * sets nothing (`onlyLookedFor`).
 */
const isLookedFor = (name: string, line: string): boolean =>
  judging?.allSh === true && once(`looked for ${name}`, line, () => onlyLookedFor(name, line))

/**
 * The same, by the name as the line spells it. A line that names variables in a way that the text does not show, like
 * export HO""ME=/tmp/x or "${h}ME=…" (`buildsNames`), touches every one, as the review of c8796fd found (B2).
 */
function touchesByName(name: string, line: string): boolean {
  // An option of the same letter, like -H of curl, is none.
  const text = name.length === 1 ? line.replace(new RegExp(`(?<=\\s)-${name}(?=\\s)`, 'g'), '') : line
  return new RegExp(`(?:^|[^\\w$])${name}(?!\\w)`).test(text.replace(readsOf(name), ''))
}

/** The assignments of a variable that `valuesOf` reads, like NVM_DIR="$HOME/.nvm" or export ZSH=…. */
function assignmentsOf(name: string): RegExp {
  return new RegExp(
    `(?:^|[\\s;&|(])(?:(?:export|declare|typeset|local|readonly)(?:\\s+-\\w+)*\\s+)?${name}=("([^"]*)"|'([^']*)'|(\\$\\(\\s*mktemp[^()'"\`$;&|<>]*\\)|[^\\s;&|]*))`,
    'g',
  )
}

/** The values that a line gives a variable, like NVM_DIR="$HOME/.nvm" or export ZSH=…, in their order. */
function valuesOf(name: string, line: string): readonly string[] {
  return once(`assigned ${name}`, line, () =>
    [...line.matchAll(assignmentsOf(name))].map((match) => match[2] ?? match[3] ?? match[4] ?? ''),
  )
}

/** Whether a line sets a variable otherwise than `valuesOf` reads, like X+=…, read X or for X in …, see `touches`. */
function setsOtherwise(name: string, line: string): boolean {
  return once(
    `sets ${name}`,
    line,
    () =>
      buildsNames(line) || (touchesByName(name, line.replace(assignmentsOf(name), ' ')) && !isLookedFor(name, line)),
  )
}

/**
 * Whether a line names a variable otherwise only where it takes its value away, like unset D once all is done: after that it
 * has none. Where its text has the name more often than the commands that do that, something else may set it.
 */
function onlyUnsets(name: string, line: string): boolean {
  return once(`unsets ${name}`, line, () => {
    const calls = buildsNames(line) ? [] : (callsOf(line, 'sh') ?? [])
    const its = calls
      .filter(({ words: [program] }) => program === 'unset')
      .map(({ words }) => words.slice(words[1] === '-v' ? 2 : 1))
      .filter((names) => names.every((each) => isOf(each, NAME)))
      .flatMap((names) => names.filter((each) => each === name))
    const rest = [forLoopsOf(name), assignmentsOf(name), readsOf(name)].reduce(
      (text, those) => text.replace(those, ' '),
      line,
    )
    const isName = (at: number) =>
      !NAME.has(rest[at - 1] ?? '') && rest[at - 1] !== '$' && !NAME.has(rest[at + name.length] ?? '')
    return its.length > 0 && [...placesWith(rest, name)].filter(isName).length === its.length
  })
}

/** A command that may give the variables of its line other values than the line says, like a file that it takes in. */
const TAKES_IN = /(?:^|[\s;&|(){}'"`])(?:\.|source|eval|trap)(?=\s)/

/**
 * Every value that a variable of a line of sh may have in it: those that the line gives it, also as the word of a loop,
 * and the one that it had before, but where the line sets it first. `null` where the line gives it none, or where nobody
 * can tell them all.
 */
export function givenIn(line: string, name: string): readonly string[] | null {
  if (UNKNOWN_VARIABLES.test(name) || TAKES_IN.test(line)) return null
  const loops = forLists(name, line)
  if (loops === null || setsOtherwise(name, line.replace(forLoopsOf(name), ' '))) return null
  const values = [...valuesOf(name, line), ...loops]
  if (values.length === 0 || values.some((value) => /[$`]/.test(value))) return null
  // Also what the line spells otherwise, like BA""SE=…, has to be one of these.
  try {
    for (const word of callsIn(line).flatMap(({ words }) => words)) {
      const [, set, value = ''] = ASSIGNMENT.exec(word) ?? []
      if (set === name && !values.includes(value)) return null
    }
  } catch {
    return null
  }
  const isKnown = setsFirst(name, line) || onlyInItsLoops(name, line)
  return [...new Set(isKnown ? values : [...values, process.env[name] ?? ''])]
}

/** Where a line of sh makes a function, like f() {. */
const FUNCTIONS = /(?<![^\s;&|(){}])(?:function\s+)?([\w.:-]+)\s*\(\s*\)(?=\s*\{)/g

/**
 * Whether a line gives a variable its value before anything in it reads that: in its turn, or where what reads it runs
 * only after that went well, like in cd app && BASE=… && curl "$BASE". What a function reads it reads where it is called.
 */
function setsFirst(name: string, line: string): boolean {
  // Written so, its name is no command of the line.
  const text = line.replace(FUNCTIONS, 'function $1 ')
  const functions = new Set([...text.matchAll(/\bfunction\s+([\w.:-]+)/g)].map(([, own = '']) => own))
  const names = new RegExp(`(?<!\\w)${name}(?!\\w)`)
  const chain = ({ part }: Call) => {
    const parts: Part[] = []
    for (let at = part ?? null; at; at = at.within) parts.push(at)
    return parts
  }
  let asks: Call[]
  try {
    asks = callsIn(text).filter(
      (call) =>
        !chain(call).some(({ runs }) => runs === 'later') &&
        ([...call.words, call.stdin].some((text) => names.test(text)) ||
          call.words.some((word) => functions.has(word))),
    )
  } catch {
    return false
  }
  const [first, ...others] = asks
  const words = first?.words.filter((word) => !/^(?:export|readonly|declare|typeset|local|-x|-r)$/.test(word)) ?? []
  if (!first || first.inside || !words.every((word) => ASSIGNMENT.test(word))) return false
  if (!words.some((word) => ASSIGNMENT.exec(word)?.[1] === name)) return false
  const open = chain(first).filter(({ runs, loops }) => runs !== 'surely' || loops)
  return others.every((other) => open.every((part) => chain(other).includes(part)))
}

/**
 * Whether source runs a file that sets up a shell, like ~/.zshrc, "$NVM_DIR/nvm.sh", ~/.cargo/env or the bin/activate of
 * a Python environment: these set variables and functions, like the terminal of the user does with them, so they are
 * not read like a script of the task, whose rm -rf of a cache asked before, as the owner asked after the re-review of
 * ead0d89. Not one that the line writes, or one with a variable that the line sets, like NVM_DIR=/tmp/x before it. A
 * bin/activate in the task is read like any script, unless it is not there yet, as the line makes the environment, like
 * python -m venv .venv. Its places, whose chain `setupChain` follows, none for an activate; `null` for any other file.
 */
function setupPlaces(file: string, at: Place): string[] | null {
  const line = at.line ?? ''
  // Nor after the line changed what the names of programs run, which such a file runs, like PATH=./bin:$PATH.
  if (setsHome(at) || renamesAt(at)) return null
  // $(…) that the reader gave without its text, like $(brew --prefix nvm) without quotes, by its text in the line.
  const printed = file.startsWith('$()') ? /\$\(brew --prefix(?: \w+)?\)/.exec(line)?.[0] : undefined
  let word = (printed ? `${printed}${file.slice(3)}` : file).replace(/^\$\{(\w+)\}/, '$$$1')
  const variable = /^\$(\w+)(?=\/)/.exec(word)?.[1]
  if (variable && SETUP_VARIABLES.includes(variable)) {
    // A variable that the line sets counts by its value, like NVM_DIR="$HOME/.nvm" before . "$NVM_DIR/nvm.sh"; one that
    // a line around it sets, like NVM_DIR=/tmp/x before sh -c '. "$NVM_DIR/nvm.sh"', is not known.
    // Set otherwise, like read NVM_DIR, NVM_DIR+=… or for NVM_DIR in …, it is not known.
    if (setsOtherwise(variable, line)) return null
    const value = valuesOf(variable, line).at(-1)
    if (value !== undefined) word = `${value.replace(/^\$\{(\w+)\}/, '$$$1')}${word.slice(variable.length + 1)}`
    else if ([...(judgedNow()?.lines ?? [])].some((other) => other !== line && touches(variable, other))) return null
  }
  word = word.replace(/^(\$HOME|\$\{HOME\})(?=\/|$)/, '~')
  const home = homedir()
  if (word === home || word.startsWith(`${home}/`)) word = `~${word.slice(home.length)}`
  if (SETUP_FILES.some((pattern) => pattern.test(word))) {
    // Only where the task cannot have changed it: outside the folders of the task and the temporary ones, not written by
    // the line, and as it was when the engine started. Of the places of Homebrew, those that are there.
    const places = placesOfSetup(word, at)
    if (places === null) return null
    const own = (path: string) =>
      writtenText(path) === undefined && !at.workspace.some((folder) => isInside(path, folder)) && !isTemporary(path)
    // One that is not there is read, which asks: something may make it before the line runs it, as the re-review of
    // 65dbce5 found ~/.nvm/nvm.sh made in the data guard where nvm is not installed.
    const found = places.filter((path) => exists(path))
    return found.length > 0 && found.every((path) => own(path) && unchangedSinceStart(path)) ? found : null
  }
  // source activate by itself, of conda or virtualenvwrapper, which finds it on PATH, but zsh first in the folder of the
  // call: only where there is none there, nor one that the line makes, as the re-review of 65dbce5 asked.
  if (word === 'activate') {
    const path = placeOf(word, at)
    return !at.unsure && !exists(path) && writtenText(path) === undefined ? [] : null
  }
  // The environment of a Python project that the line makes, like python3 -m venv .venv && source .venv/bin/activate:
  // not there yet, and made by a tool of environments in the line, not by another that Vecdo does not read, like
  // node setup.js, which may write it with anything in it.
  if (!/(^|\/)bin\/activate(\.(fish|csh))?$/.test(word) || /[$`]/.test(word)) return null
  const path = placeOf(word, at)
  return !exists(path) && writtenText(path) === undefined && MAKES_ENVIRONMENT.test(at.line ?? '') ? [] : null
}

/**
 * The places that a file that sets up a shell may name without setting them: the home folder, the folders of XDG and
 * those of `SETUP_DEFAULTS`, with those that oh-my-zsh gives its own folders.
 */
const CHAIN_DEFAULTS: Record<string, string> = {
  ...SETUP_DEFAULTS,
  HOME: '~',
  ZDOTDIR: '~',
  XDG_CONFIG_HOME: '~/.config',
  XDG_CACHE_HOME: '~/.cache',
  XDG_DATA_HOME: '~/.local/share',
  ZSH_CUSTOM: '$ZSH/custom',
  ZSH_CACHE_DIR: '$ZSH/cache',
}

/** Folders of the home folder that hold what the user sets up by hand, whose files are followed like ~/.zshrc. */
const CONFIG_FOLDERS = new Set(
  '.config .zsh .zsh.d .zshrc.d .bash .bashrc.d .shell .shellrc.d .profile.d .dotfiles .aliases.d'.split(' '),
)

/** Folders inside the folder of a tool that it keeps for later or fills by itself, whose files it does not source. */
const NOT_SOURCED = new Set('.git node_modules cache .cache log logs tmp'.split(' '))
/** And those right below it, like the node versions of nvm, the SDKs of sdkman or the crates of cargo. */
const NOT_SOURCED_TOP = new Set(
  'versions candidates archives installs downloads registry git bin shims alias'.split(' '),
)
/** Files of the folder of a tool that sh and zsh never source, by their ending: data, pictures, documents, other shells. */
const NOT_SCRIPTS =
  /\.(json|toml|ya?ml|lock|md|txt|rst|png|jpe?g|gif|svg|ico|pdf|html?|css|gz|tgz|zip|xz|fish|nu|csh|tcsh|ps1|psm1|xsh)$/i

/** In a name of a file that a file that sets up a shell runs, a part that Vecdo cannot tell: any text, or one without /. */
const TOLD_NOT = { any: '\uE000', part: '\uE001' }

/** Whether a name of `setupNames` has a part that Vecdo cannot tell. */
const untold = (name: string) => name.includes(TOLD_NOT.any) || name.includes(TOLD_NOT.part)

/**
 * What a file that sets up a shell runs by source or ., and the variables that it sets, by its text. `opaque`: it runs
 * code otherwise, which Vecdo does not follow, see `runsOtherwise`. `dumps`: the files that its compinit -d names.
 */
interface SetupText {
  sourced: string[]
  values: Map<string, string[]>
  opaque: boolean
  dumps: string[]
}

/**
 * The managers of plugins of zsh, which source what they keep in their own places, and the commands that run code later
 * or in another way, as the review of c8796fd found (B3): `zsh-defer source ~/.x`, `antidote load` or `sched`.
 */
const RUNS_LATER =
  /^(antidote|antigen|zinit|zplugin|zplug|zgenom|zgen|sheldon|znap|zcomet|zimfw|zsh-defer|_?evalcache|smartcache|sched)$/

/**
 * Whether the text of a file that sets up a shell, without its comments, runs code other than by source or . at the
 * start of a command, which `setupChain` follows, as the review of c8796fd found (B3): eval, but of what a tool prints to
 * set up a shell, like eval "$(brew shellenv)"; source <(…), but of that, like source <(fzf --zsh); a manager of
 * plugins, zsh-defer, emulate … -c, or source elsewhere in a command, like trap 'source ~/.x' EXIT. Not alias
 * reload='source ~/.zshrc', which runs only where it is used.
 */
function runsOtherwise(lines: string, start: string): boolean {
  const text = lines.replace(new RegExp(`(${start})alias[ \\t][^\\n]*`, 'gm'), '$1')
  const setup = (printed: string) => {
    const words = printed.trim().replace(/(\s+(?:[12]?>\s*\/dev\/null|2>&1))+$/, '')
    return SETS_UP_SHELL.test(words) && !/\b(direnv|mise|rtx)\b/.test(words)
  }
  // Its words, with quotes, which may hold ; or |, as code that eval reads again.
  const evals = new RegExp(
    `${start}(?:builtin[ \\t]+|command[ \\t]+)?eval\\b((?:[ \\t]+(?:'[^'\\n]*'|"(?:[^"\\\\\\n]|\\\\.)*"|\\\\.|[^\\s;&|'"\\\\])+)*)`,
    'gm',
  )
  for (const match of text.matchAll(evals)) {
    const rest = match[1] ?? ''
    // A quote that does not end on its line holds code that Vecdo does not read so.
    if (/['"]/.test(text[(match.index ?? 0) + match[0].length] ?? '')) return true
    const printed = /^\s*"?\$\(([^()]*)\)"?\s*$/.exec(rest.replace(/(\s+(?:[12]?>\s*\/dev\/null|2>&1))+\s*$/, ''))?.[1]
    if (printed !== undefined) {
      if (!setup(printed)) return true
      continue
    }
    // Code that the file spells itself, with variables in it, like eval '[[ -w "$'"${f}"'" ]] || x="$(…)"' of the
    // completion of gcloud, is code of the file, whose variables `readsAny` judges: not what a program prints, like
    // eval "$(cat x)" or `…`, also where eval runs it as a command, like eval 'a; $(cat x)', but not in a value, like x=($(…)), nor source or . in it, nor
    // only a variable, like eval "$x", whose value may be any code.
    const code = rest.replace(/['"]/g, '')
    if (/\$\(|`/.test(rest.replace(/'[^']*'/g, ''))) return true
    if (/(^|[;&|{]|(?<!=)\(|\b(?:then|do|else)\b)\s*(?:\$\(|`)/.test(code.trim())) return true
    if (/(^|[\s;&|'"(])(source|\.)(?=[\s'"])/.test(rest)) return true
    if (/^\s*"?\$\{?\w+\}?"?\s*$/.test(rest.replace(/(\s+(?:[12]?>\s*\/dev\/null|2>&1))+\s*$/, ''))) return true
  }
  const prefix = `${start}(?:builtin[ \\t]+|command[ \\t]+)?(?:source|\\\\?\\.)[ \\t]+(?:--[ \\t]+)?`
  for (const [, printed = ''] of text.matchAll(new RegExp(`${prefix}[<=]\\(([^)\\n]*)\\)`, 'gm')))
    if (!setup(printed)) return true
  for (const [, program = ''] of text.matchAll(new RegExp(`${start}([\\w-]+)`, 'gm')))
    if (RUNS_LATER.test(program)) return true
  if (new RegExp(`${start}emulate\\b[^;&|\\n]*[ \\t]-c\\b`, 'm').test(text)) return true
  const anywhere = text.match(/(?<![\w$./-])source(?=[ \t]+\S)/g)?.length ?? 0
  const atStart =
    text.match(new RegExp(`${start}(?:builtin[ \\t]+|command[ \\t]+)?source(?=[ \\t]+\\S)`, 'gm'))?.length ?? 0
  return anywhere > atStart
}

/** The dumps of compinit in a folder, like ~/.zcompdump or ~/.zcompdump-host-5.9 of oh-my-zsh, with their .zwc. */
function dumpsIn(folder: string): string[] {
  try {
    return readdirSync(folder)
      .filter((name) => name.startsWith('.zcompdump'))
      .map((name) => join(folder, name))
  } catch {
    return []
  }
}

/**
 * Whether a dump of compinit, like ~/.zcompdump, which compinit sources, holds only what compinit writes there: its
 * lists of quoted words, autoload -Uz, zle -C and bindkey of names, and comments, like the lines that oh-my-zsh adds.
 */
function plainDump(text: string): boolean {
  let list = false
  for (const raw of text.replace(/\\\n/g, ' ').split('\n')) {
    const line = raw.trim()
    if (list) {
      if (line === ')') list = false
      else if (!/^('[^']*'\s*)+$/.test(line)) return false
      continue
    }
    if (line === '' || line.startsWith('#')) continue
    if (/^[A-Za-z_]\w*=\($/.test(line)) list = true
    else if (
      !/^[A-Za-z_]\w*=\(\s*('[^']*'\s*)*\)$/.test(line) &&
      !/^autoload\s+-Uz(\s+[\w.+:@-]+)*$/.test(line) &&
      !/^zle\s+-[CN](\s+[\w.+:@-]+){1,3}$/.test(line) &&
      !/^bindkey(\s+-M\s+[\w-]+)?\s+'[^']*'\s+[\w.+:@-]+$/.test(line) &&
      !/^typeset\s+-gUa\s+\w+$/.test(line)
    )
      return false
  }
  return !list
}

/** What `setupTextOf` found in each file lately, by its place and its time of change. */
const setupTexts = new Map<string, { changed: number; found: SetupText | null }>()

/**
 * The words that a file that sets up a shell runs by source or ., like ~/.fzf.zsh of [ -f ~/.fzf.zsh ] && source
 * ~/.fzf.zsh, and the values of its variables: of assignments, also with export, local and typeset, of ${X:=…}, of the
 * lists of for, and of arrays, like plugins=(git docker); a list with $(…) is not known. `null` when Vecdo cannot read
 * the file, like one over 200 KB.
 */
function setupTextOf(path: string): SetupText | null {
  let changed: number
  try {
    changed = statSync(path).ctimeMs
  } catch {
    return null
  }
  const kept = setupTexts.get(path)
  if (kept && kept.changed === changed) return kept.found
  const text = diskText(path)
  let found: SetupText | null = null
  if (text !== null && !text.includes('\0')) {
    // Without comments, which may name files too.
    const lines = text
      .split('\n')
      .map((line) => line.replace(/(^|\s)#.*$/, '$1'))
      .join('\n')
    const start = String.raw`(?:^|[;&|{(!]|\b(?:then|do|else)\b)[ \t]*`
    const word = String.raw`(?:"[^"\n]*"|'[^'\n]*'|\\.|\$\{[^}\n]*\}|\$\([^)\n]*\)|[^\s;&|()<>"'])+`
    const sourced = [
      ...lines.matchAll(
        new RegExp(`${start}(?:builtin[ \\t]+|command[ \\t]+)?(?:source|\\\\?\\.)[ \\t]+(?:--[ \\t]+)?(${word})`, 'gm'),
      ),
    ].map((match) => match[1] ?? '')
    const values = new Map<string, string[]>()
    const add = (name: string, value: string) => values.set(name, [...(values.get(name) ?? []), value])
    const listed = (name: string, list: string) => {
      if (/\$\(|`/.test(list)) add(name, '$()')
      else for (const item of list.trim().split(/\s+/)) if (item) add(name, item)
    }
    const assigned = new RegExp(
      `${start}(?:(?:export|local|typeset|declare|readonly)(?:[ \\t]+-\\w+)*[ \\t]+)?([A-Za-z_]\\w*)=(\\([^)\\n]*\\)|${word})?`,
      'gm',
    )
    for (const [, name = '', value = ''] of lines.matchAll(assigned)) {
      if (value.startsWith('(')) listed(name, value.slice(1, -1))
      else add(name, value)
    }
    for (const [, name = '', value = ''] of lines.matchAll(/\$\{([A-Za-z_]\w*):?=([^}\n]*)\}/g)) add(name, value)
    const loops = new RegExp(
      `${start}for[ \\t]+([A-Za-z_]\\w*)(?:[ \\t]+in[ \\t]+([^;\\n]*)|[ \\t]*\\(([^)\\n]*)\\))`,
      'gm',
    )
    for (const [, name = '', list, zsh] of lines.matchAll(loops)) listed(name, list ?? zsh ?? '')
    const dumps = [
      ...lines.matchAll(new RegExp(`${start}compinit\\b[^;&|\\n]*?[ \\t]-\\w*d[ \\t]+(${word})`, 'gm')),
    ].map((match) => match[1] ?? '')
    found = { sourced, values, opaque: runsOtherwise(lines, start), dumps }
  }
  if (setupTexts.size > 500) setupTexts.clear()
  setupTexts.set(path, { changed, found })
  return found
}

/**
 * The names that a word of a file that sets up a shell may have when it runs, with `TOLD_NOT` for each part that Vecdo
 * cannot tell, like the $1 of a function or $(…): its own place for $0 and the like, the values that the files on the
 * way set, those of the engine and `CHAIN_DEFAULTS`. Not a variable that the line or one around it names, which is not
 * known then. `null` for more than Vecdo follows.
 */
function setupNames(word: string, values: Map<string, string[]>, self: string, at: Place, depth = 0): string[] | null {
  if (depth > 4) return null
  const lines = [at.line ?? '', ...(judgedNow()?.lines ?? [])]
  const valuesFor = (name: string): string[] | null => {
    if (lines.some((line) => touches(name, line))) return null
    const own = values.get(name)
    if (own !== undefined) return own
    // The home folder as the engine knows it, which setsHome keeps the line from changing.
    if (name === 'HOME') return ['~']
    const engine = process.env[name]
    if (engine !== undefined) return [engine]
    const known = CHAIN_DEFAULTS[name]
    return known === undefined ? null : [known]
  }
  const user = (() => {
    try {
      return userInfo().username
    } catch {
      return null
    }
  })()
  // The file itself and its folder, as zsh and bash name them: $0, ${0:A:h}, ${(%):-%x}, ${BASH_SOURCE[0]} or
  // $(dirname "$0"), and the user of ${(%):-%n}.
  const SELF = '\uE002'
  let text = word
    .replace(/'([^']*)'/g, (_, quoted: string) => quoted.replaceAll('$', '\uE003'))
    .replaceAll('"', '')
    .replace(/\$\{\(%\):-%[xN]\}|\$\{BASH_SOURCE(?:\[0\])?\}|\$\{0\}|\$0(?!\w)/g, SELF)
    .replace(/\$\{\(%\):-%n\}/g, (found) => user ?? found)
  for (let round = 0; round < 3; round++)
    text = text
      .replace(
        new RegExp(`\\$\\{(?:${SELF}|0)((?::[aAhtr])*)\\}`, 'g'),
        (_, modifiers: string) => `${SELF}${'/..'.repeat(modifiers.split('h').length - 1)}`,
      )
      .replace(new RegExp(`\\$\\{(?:${SELF}|BASH_SOURCE(?:\\[0\\])?|0)%/\\*\\}`, 'g'), `${SELF}/..`)
      .replace(new RegExp(`\\$\\(dirname ${SELF}\\)`, 'g'), `${SELF}/..`)
      .replace(new RegExp(`\\$\\(cd ${SELF}/\\.\\.(?: &>/dev/null)? && pwd\\)`, 'g'), `${SELF}/..`)
  let names = [
    text.replace(new RegExp(`${SELF}((?:/\\.\\.)*)`, 'g'), (_, ups: string) => {
      let place = self
      for (let up = 0; up < ups.length / 3; up++) place = dirname(place)
      return place
    }),
  ]
  for (let round = 0; round < 12; round++) {
    const next: string[] = []
    let changed = false
    for (const name of names) {
      const brew = /\$\(brew --prefix(?: (\w+))?\)/.exec(name)
      const variable = /\$\{([A-Za-z_]\w*)(?:\[[@*0]\])?(?:(:?[-=])([^}]*))?\}|\$([A-Za-z_]\w*)/.exec(name)
      const unknown = /\$\{[^}]*\}|\$\([^)]*\)|`[^`]*`|\$[\d@*#?!$-]/.exec(name)
      const first = [brew, variable, unknown]
        .filter((match): match is RegExpExecArray => match !== null)
        .sort((one, other) => one.index - other.index)[0]
      if (!first) {
        next.push(name)
        continue
      }
      changed = true
      const before = name.slice(0, first.index)
      const after = name.slice(first.index + first[0].length)
      // A whole part of the path may hold more parts, like $1 of _omz_source "plugins/git/git.plugin.zsh".
      const whole = (before === '' || before.endsWith('/')) && (after === '' || after.startsWith('/'))
      const untold = whole ? TOLD_NOT.any : TOLD_NOT.part
      if (first === brew) {
        for (const prefix of setupFiles.brew)
          next.push(`${before}${join(prefix, brew[1] ? `opt/${brew[1]}` : '')}${after}`)
      } else if (first === variable) {
        const own = valuesFor(variable[1] ?? variable[4] ?? '')
        const fallback = variable[2] !== undefined ? (variable[3] ?? '') : undefined
        for (const value of own ?? (fallback !== undefined ? [fallback] : [untold])) {
          const inner = value === untold ? [value] : setupNames(value, values, self, at, depth + 1)
          if (inner === null) return null
          for (const each of inner) next.push(`${before}${each}${after}`)
        }
      } else next.push(`${before}${untold}${after}`)
      if (next.length > 50) return null
    }
    names = next
    if (!changed) break
  }
  const home = homedir()
  return names.map((name) =>
    name
      .replaceAll('\uE003', '$')
      .replace(/^~(?=\/|$)/, home)
      // The qualifiers of a glob of zsh, like (N) or (.N).
      .replace(/\([^/()]*\)$/, ''),
  )
}

/**
 * What a file that a file that sets up a shell runs is: one that the user sets up by hand, like ~/.zshrc, ~/.fzf.zsh,
 * one of ~/.config or of /etc, whose own source and . are followed; one of a tool, like ~/.nvm/nvm.sh, ~/.cargo/env or
 * a file of oh-my-zsh or of Homebrew, which counts with every script of its folder (`folder`), not followed, as the
 * files of tools run others by names that Vecdo cannot tell; or one that a tool keeps for later, like the instant
 * prompt of powerlevel10k in ~/.cache, which counts by itself.
 */
function setupKind(
  path: string,
): { kind: 'config' } | { kind: 'tool'; folder: string; deep: number } | { kind: 'self' } {
  const home = homedir()
  const roots = ['ZSH', 'NVM_DIR', 'SDKMAN_DIR', 'ASDF_DIR', 'CARGO_HOME'].flatMap((name) => {
    const value = process.env[name] ?? SETUP_DEFAULTS[name]
    return value === undefined || /[$`]/.test(value) ? [] : [resolve(value.replace(/^~(?=\/|$)/, home))]
  })
  const root = roots.find((folder) => isInside(path, folder) && path !== folder)
  if (root) return { kind: 'tool', folder: root, deep: 6 }
  const cache = resolve((process.env.XDG_CACHE_HOME ?? '~/.cache').replace(/^~(?=\/|$)/, home))
  if (isInside(path, cache) || isTemporary(path)) return { kind: 'self' }
  if (isInside(path, home)) {
    const [first = '', second = '', third] = relative(home, path).split(sep)
    if (second === '' || !first.startsWith('.') || CONFIG_FOLDERS.has(first)) return { kind: 'config' }
    if (first === '.local') {
      return second === 'share' && third !== undefined
        ? { kind: 'tool', folder: join(home, first, second, third), deep: 6 }
        : { kind: 'self' }
    }
    return { kind: 'tool', folder: join(home, first), deep: 6 }
  }
  if (/^\/(private\/)?etc\//.test(path)) return { kind: 'config' }
  // A keg of Homebrew, the folder of one version of a formula, through the links of opt and share.
  const real = realOf(path)
  for (const prefix of setupFiles.brew) {
    const keg = new RegExp(`^${realOf(prefix).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/Cellar/[^/]+/[^/]+`).exec(real)
    if (keg) return { kind: 'tool', folder: keg[0], deep: 6 }
  }
  return { kind: 'tool', folder: dirname(path), deep: 2 }
}

/**
 * The files and folders of the folder of a tool lately, with the times when the entries of each folder changed, which
 * tell whether a file came or went since.
 */
const toolFilesKept = new Map<string, { folders: Map<string, number>; files: string[] } | null>()

/**
 * The files of the folder of a tool that a shell may source, and the folders on the way to them: up to `deep` levels
 * and some thousands, without what the tool keeps for later or data, like README.md. `null` when there are more.
 */
function toolFiles(folder: string, deep: number): { folders: string[]; files: string[] } | null {
  const key = `${deep}:${folder}`
  const kept = toolFilesKept.get(key)
  const same = (folders: Map<string, number>) => {
    for (const [path, changed] of folders) {
      try {
        if (statSync(path).mtimeMs !== changed) return false
      } catch {
        return false
      }
    }
    return true
  }
  if (kept !== undefined && (kept === null || same(kept.folders)))
    return kept && { folders: [...kept.folders.keys()], files: kept.files }
  let budget = 6_000
  const folders = new Map<string, number>()
  const files: string[] = []
  const walk = (at: string, level: number): boolean => {
    let entries: Dirent[]
    try {
      folders.set(at, statSync(at).mtimeMs)
      entries = readdirSync(at, { withFileTypes: true })
    } catch {
      return true
    }
    budget -= entries.length
    if (budget < 0) return false
    for (const entry of entries) {
      const path = join(at, entry.name)
      if (entry.isDirectory()) {
        // Of a cache only the files right in it, like .zsh-update of oh-my-zsh, not what it fills by itself below.
        if (entry.name === 'cache' && level < deep && !walk(path, deep)) return false
        const skipped = NOT_SOURCED.has(entry.name) || (level === 1 && NOT_SOURCED_TOP.has(entry.name))
        if (!skipped && level < deep && !walk(path, level + 1)) return false
      } else if (!NOT_SCRIPTS.test(entry.name)) files.push(path)
    }
    return true
  }
  const found = walk(folder, 1) ? { folders, files } : null
  if (toolFilesKept.size > 50) toolFilesKept.clear()
  toolFilesKept.set(key, found)
  return found && { folders: [...folders.keys()], files }
}

/** Whether a file is one that no shell sources, as it holds a 0 byte, like a database of cargo, but not .zwc of zsh. */
function isBinary(path: string): boolean {
  if (path.endsWith('.zwc')) return false
  try {
    return readItself(path, { limit: 200_000, follow: true })?.includes(0) === true
  } catch {
    return false
  }
}

/**
 * The files that a name of `setupNames` of a file that the user sets up may be: itself, or those below the folder
 * before its first part that Vecdo cannot tell or glob, like ~/.zsh/*.zsh. `null` when that folder is too wide, like the
 * home folder for ~/*, or holds more than Vecdo reads.
 */
function setupMatches(name: string): string[] | null {
  if (!isAbsolute(name)) return null
  const special = name.search(/[*?[\uE000\uE001]/)
  if (special < 0) return [name]
  const folder = name.slice(0, name.lastIndexOf('/', special)) || '/'
  if (folder === '/' || isInside(homedir(), folder) || folder.split('/').length < 3) return null
  // By the globs of sh, in time linear in the name, not by a regular expression, which *x*x*x… stalls (S3).
  const parts = name
    .slice(folder.length)
    .split(/([*?\uE000\uE001]|\[[^\]/]*\])/)
    .map((part) =>
      part === TOLD_NOT.any
        ? { glob: ANY }
        : part === TOLD_NOT.part || part === '*'
          ? { glob: '*' }
          : part === '?' || /^\[[^\]]+\]$/.test(part)
            ? { glob: part }
            : { literal: part },
    )
  const found = toolFiles(folder, name.includes(TOLD_NOT.any) ? 6 : name.slice(folder.length).split('/').length - 1)
  return found === null ? null : found.files.filter((file) => globMatches(parts, file.slice(folder.length), false))
}

/**
 * What files that set up a shell run in their turn by source or ., which a turn may have changed or made while they
 * stayed as they were, as the re-review of ad28958 found (R6-1): ~/.zshrc sources ~/.fzf.zsh, "$NVM_DIR/nvm.sh" or
 * $ZSH/oh-my-zsh.sh, which sources the files of its plugins. Each counts by the same rule, by `setupKind`: one that the
 * user sets up and that is as it was is followed in its turn, one of a tool counts with the scripts of its folder, and
 * each that changed, or that the line writes, is read like a script (`changed`). `unknown`: one that Vecdo cannot place,
 * one that the line writes in the folder of a tool, or more than it follows.
 */
function setupChain(paths: readonly string[], at: Place): { changed: string[]; unknown: boolean } {
  const changed = new Set<string>()
  const seen = new Set<string>()
  // Every file that the chain sources, whose variables the line may set.
  const sourced = new Set<string>()
  // Those that it sources other than as a file of a tool, beside which zsh runs a .zwc.
  const single = new Set<string>()
  // The values that the files on the way set, of all branches.
  const all = new Map<string, string[]>()
  // The dumps of compinit that they name, `null` for one that Vecdo cannot tell.
  const dumps: (readonly string[] | null)[] = []
  let unknown = false
  const own = (path: string) =>
    writtenText(path) === undefined && !at.workspace.some((folder) => isInside(path, folder)) && !isTemporary(path)
  const trusted = (path: string) => own(path) && unchangedSinceStart(path)
  const tool = (folder: string, deep: number) => {
    if (seen.has(`${folder}/`)) return
    seen.add(`${folder}/`)
    // Not the home folder, nor a place that Vecdo cannot tell, like ZSH_CUSTOM=~ or one with $1.
    if (!isAbsolute(folder) || untold(folder) || /[*?[]/.test(folder) || resolve(folder) === homedir()) {
      unknown = true
      return
    }
    // What the line writes there, like git clone … ~/.oh-my-zsh/custom/plugins/x, may be any script.
    if (namedFiles(folder).length > 0) unknown = true
    const found = toolFiles(folder, deep)
    if (found === null) {
      unknown = true
      return
    }
    // A folder that changed may have been moved there with old files in it, which then count as changed too (S6-3).
    const moved = found.folders.filter((path) => !own(path) || !unchangedSinceStart(path))
    for (const file of found.files) {
      sourced.add(file)
      const fresh = moved.some((path) => isInside(file, path)) || !trusted(file)
      // What zsh compiled, which it runs instead of the file beside it, cannot be read (B3).
      if (fresh && file.endsWith('.zwc')) unknown = true
      else if (fresh && !isBinary(file)) changed.add(file)
    }
  }
  const follow = (path: string, inherited: Map<string, string[]>, depth: number) => {
    const kind = setupKind(path)
    if (kind.kind === 'tool') return tool(kind.folder, kind.deep)
    sourced.add(path)
    single.add(path)
    if (kind.kind === 'self' || seen.has(path)) return
    seen.add(path)
    if (depth > 8 || seen.size > 200) {
      unknown = true
      return
    }
    const found = setupTextOf(path)
    if (found === null || found.opaque) {
      unknown = true
      return
    }
    const values = new Map(inherited)
    for (const [name, set] of found.values) values.set(name, [...set, ...(inherited.get(name) ?? [])])
    for (const [name, set] of found.values) all.set(name, [...(all.get(name) ?? []), ...set])
    for (const word of found.dumps) dumps.push(setupNames(word, values, path, at))
    for (const word of found.sourced) {
      for (const name of setupNames(word, values, path, at) ?? [null]) {
        const files = name === null ? null : setupMatches(name)
        if (files === null) {
          unknown = true
          continue
        }
        for (const file of files) {
          if (!exists(file)) {
            if (writtenText(file) !== undefined) changed.add(file)
          } else if (!trusted(file)) {
            sourced.add(file)
            changed.add(file)
          } else follow(file, values, depth + 1)
        }
      }
    }
  }
  for (const path of paths) {
    sourced.add(path)
    follow(path, new Map(), 0)
  }
  // What zsh runs beside a file that it sources, its .zwc, when that is newer, and what compinit sources, its dump, as
  // the review of c8796fd found (B3): only as it was, or a dump with only what compinit writes.
  for (const path of single) {
    const compiled = `${path}.zwc`
    if (!path.endsWith('.zwc') && (exists(compiled) || writtenText(compiled) !== undefined) && !trusted(compiled))
      unknown = true
  }
  const valued = (name: string) =>
    all.has(name) || process.env[name] !== undefined ? setupNames(`$${name}`, all, '', at) : []
  if ([...sourced].some((path) => /zsh|^\.z(profile|login|logout)$/.test(basename(path)))) {
    for (const folder of valued('ZDOTDIR') ?? [null]) dumps.push(folder === null ? null : dumpsIn(folder))
    dumps.push(valued('ZSH_COMPDUMP'), dumpsIn(homedir()))
  }
  for (const dump of dumps.flatMap((names): (string | null)[] => (names === null ? [null] : [...names]))) {
    if (dump === null || !isAbsolute(dump) || untold(dump) || /[*?[]/.test(dump)) {
      unknown = true
      continue
    }
    for (const file of dump.endsWith('.zwc') ? [dump] : [dump, `${dump}.zwc`]) {
      if (writtenText(file) !== undefined) unknown = true
      else if (exists(file) && !trusted(file) && (file.endsWith('.zwc') || !plainDump(diskText(file) ?? '\0')))
        unknown = true
    }
  }
  // The folder of the own plugins of oh-my-zsh, which it sources, where a file on the way puts it (B3).
  if (all.has('ZSH_CUSTOM') || process.env.ZSH_CUSTOM !== undefined)
    for (const folder of valued('ZSH_CUSTOM') ?? [null]) {
      if (folder === null) unknown = true
      else tool(folder, 6)
    }
  // A variable that the line sets and that one of them reads may change what it runs, like ZSH_CUSTOM of oh-my-zsh,
  // whose files Vecdo does not follow, or a branch of ~/.zshrc; not export NODE_ENV=… that none of them reads, nor the
  // place of a tool at its usual value, like export NVM_DIR="$HOME/.nvm" of nvm's own lines.
  const set = variablesSet(at)
  if (set.size > 0 && [...sourced].some((path) => readsAny(path, set))) unknown = true
  // More than a few changed, like after an update of oh-my-zsh, are asked once.
  return changed.size > 20 ? { changed: [], unknown: true } : { changed: [...changed], unknown }
}

/**
 * The variables that the line, or a line around it, sets, by X=…, export, read, printf -v, for, unset and the like, and
 * those that the shell reads by itself, which may make a file run something else, like IFS or PS4. Not PATH and HOME,
 * which `setupPlaces` judges before, nor the place of a tool of `SETUP_DEFAULTS` at its usual value.
 */
function variablesSet(at: Place): Set<string> {
  const lines = [at.line ?? '', ...(judgedNow()?.lines ?? [])]
  const names = new Set<string>()
  const set =
    /(?:^|[\s;&|(])([A-Za-z_]\w*)(?:\[[^\]]*\])?\+?=|(?:^|[\s;&|(])(?:read|printf[ \t]+-v|for|unset|export|declare|typeset|local|readonly|integer|float)[ \t]+(?:-\w+[ \t]+)*([A-Za-z_]\w*)/g
  for (const line of lines) for (const [, one, other] of line.matchAll(set)) names.add(one ?? other ?? '')
  for (const name of SHELL_READS) if (lines.some((line) => touches(name, line))) names.add(`*${name}`)
  const home = homedir()
  const usual = (name: string) => {
    const place = SETUP_DEFAULTS[name]
    if (place === undefined) return false
    const values = lines.flatMap((line) => valuesOf(name, line))
    return (
      values.length > 0 &&
      !lines.some((line) => setsOtherwise(name, line)) &&
      values.every(
        (value) =>
          resolve(value.replace(/^(~|\$HOME|\$\{HOME\})(?=\/|$)/, home)) === resolve(place.replace(/^~/, home)),
      )
    )
  }
  for (const name of [...names]) {
    if (name.startsWith('*')) continue
    if (name === '' || ['PATH', 'path', 'HOME'].includes(name) || usual(name)) names.delete(name)
    else if (!lines.some((line) => touches(name, line))) names.delete(name)
  }
  return names
}

/**
 * Variables that the shell reads by itself, without $, which change what a file that it sources runs: how it splits
 * words, the code of PS4 under set -x, what a new shell runs first, where cd and autoload look.
 */
const SHELL_READS = [
  'IFS',
  'PS4',
  'BASH_ENV',
  'ENV',
  'PROMPT_COMMAND',
  'NULLCMD',
  'READNULLCMD',
  'FPATH',
  'fpath',
  'CDPATH',
  'cdpath',
  'GLOBIGNORE',
  'SHELLOPTS',
  'BASHOPTS',
  'POSIXLY_CORRECT',
  'ZDOTDIR',
  'TMPPREFIX',
]

/** The variables that a file reads, like $ZSH_CUSTOM or ${ZSH_CACHE_DIR:-…}, kept by the time of its change. */
const variablesReadKept = new Map<string, { time: number; names: Set<string> }>()

/**
 * Whether a file reads one of `names`, which the line sets: a variable that it reads by $, or one that the shell reads
 * by itself (`*` before its name). One that Vecdo cannot read does.
 */
function readsAny(path: string, names: Set<string>): boolean {
  if ([...names].some((name) => name.startsWith('*'))) return true
  let time: number
  try {
    time = statSync(path).ctimeMs
  } catch {
    return false
  }
  let kept = variablesReadKept.get(path)
  if (kept?.time !== time) {
    const text = readItself(path, { limit: 4_000_000, follow: true })?.toString('utf8')
    if (text === undefined) return true
    const read = new Set<string>()
    for (const [, name] of text.matchAll(/\$\{?[#!+=~^]*(?:\([^)]*\))?([A-Za-z_]\w*)/g)) read.add(name ?? '')
    kept = { time, names: read }
    if (variablesReadKept.size > 5_000) variablesReadKept.clear()
    variablesReadKept.set(path, kept)
  }
  const read = kept.names
  return [...names].some((name) => read.has(name))
}

/**
 * The files below a folder that the calls of the line name, other than those that only read them, like the target of
 * git clone or echo … > into it.
 */
function namedFiles(folder: string): string[] {
  const context = judgedNow()
  if (!context) return []
  const found: string[] = []
  for (const { call, at } of context.calls) {
    if (context.running.includes(call)) continue
    const ran = runs(call.words)
    if (ran.inner === null && KEEPS_FILES.has(nameOfProgram(ran.path, at.dialect)) && !(call.outputs?.length ?? 0))
      continue
    for (const word of call.words) {
      if (word.startsWith('-') || /[$`]/.test(word)) continue
      const path = placeOf(word, at)
      if (isInside(path, folder)) found.push(path)
    }
  }
  return found
}

/** A tool that makes the environment of a Python project, like python3 -m venv .venv, virtualenv or uv venv. */
const MAKES_ENVIRONMENT =
  /(^|[\s;&|(])((python[\d.]*|py)(\s+-\S+)*\s+-m\s+(venv|virtualenv)|virtualenv|uv\s+venv|pipenv\s+install|poetry\s+install)(?=\s|$)/

/** Whether something is at a path, also a link that leads nowhere. */
function exists(path: string): boolean {
  return lstatOf(path) !== undefined
}

/** What is at a path itself, once for a line: `undefined` where nothing is, or where Vecdo may not look. */
function lstatOf(path: string): Stats | undefined {
  return once('lstat', path, () => {
    try {
      // Without an error for what is not there, which takes longer to make than the look itself.
      return lstatSync(path, { throwIfNoEntry: false })
    } catch {
      return undefined
    }
  })
}

/**
 * The place of a path that is there, through its links, like `realPath`, but each folder on the way once for a line,
 * which the realpath of Node looked at again for each path in it, as the everyday lines of the review of 9b42fc4 took
 * twice as long as on main. On Windows `realPath` itself, which also gives the long names of folders.
 */
function resolvedOf(path: string): string {
  if (process.platform === 'win32' || path !== resolve(path)) return realPath(path)
  return once('resolved', path, () => {
    const up = dirname(path)
    return up === path || isLink(path) ? realPath(path) : join(resolvedOf(up), basename(path))
  })
}

/**
 * Whether eval runs what a tool prints to set up a shell, like eval "$(pyenv init -)", which only sets variables and
 * functions. In double quotes, $(…) keeps its text; without, it is $() and its text is in the line.
 */
function printsSetup(text: string, at: Place): boolean {
  // Not after the line, or one judged with it, changed what the name of the tool runs, like PATH=./bin:$PATH before it.
  if (renamesAt(at)) return false
  return printedSetup(text, at.line ?? '')?.every((tool) => isToolAt(tool, at)) === true
}

/**
 * The tools that print what $(…) of eval gives it, which sets up a shell, by their words only, see `printsSetup`. `null`:
 * something else is among them.
 */
function printedSetup(text: string, line: string): string[] | null {
  const printed =
    text === '$()'
      ? [...line.matchAll(/\beval\s+\$\(([^()]*)\)/g)].map((match) => match[1]?.trim() ?? '')
      : [/^\$\(([^()]*)\)$/.exec(text)?.[1]?.trim() ?? '']
  if (printed.length === 0 || !printed.every((setup) => SETS_UP_SHELL.test(setup))) return null
  return printed.map((setup) => wordsIn(setup)[0] ?? '')
}

/**
 * Whether a tool that sets up a shell is that tool also where a path names it: one that is installed, see `isOfTool`, or
 * where nothing is, which runs nothing. A file that only is called so, like ./brew, may say anything.
 */
function isToolAt(path: string, at: Place): boolean {
  if (!path.includes('/') || isOfTool(path, at) || wasThere(path, at)) return true
  const whole = placeOf(path, at)
  const isOfTask = isTemporary(whole) || at.workspace.some((folder) => isInside(whole, folder))
  return isAbsolute(path) && !isOfTask && !exists(whole) && writtenText(whole) === undefined
}

/** The question about git after the line changed its hooks or settings, see `changesWhatGitRuns`. */
export const CHANGED_GIT = 'Run git with hooks or settings that the line changes? Vecdo cannot read them first.'

/** The question about a script that Vecdo cannot read before it runs, like curl … | sh or bash <(curl …). */
export const UNREADABLE = 'Run a script that Vecdo cannot read first?'
/** The question about a push of the branch of its task alone, to a server that the repository knew before. */
export const OWN_PUSH = 'Push its own branch?'
/** Such a push, and what "Always" allows of it. */
export const PUSHES_OWN: Concern = {
  ...{ category: 'push', title: OWN_PUSH, own: true },
  rule: 'git push of its own branch',
}
/** The question about a push that reaches more than the branch of its task, or a server that Vecdo does not know. */
export const PUSH_ELSEWHERE = 'Push to the server?'
const PUSH_OVER = 'Push and overwrite what is on the server?'
/** Whether it takes commits to a server, also where it writes over what that has. */
export const isPush = ({ category, title }: Concern): boolean => category === 'push' || title === PUSH_OVER
/** The questions of the rule of gh about the merge of a pull request, also in a script that the line runs. */
export const MERGE_PULL = 'Merge the pull request?'
export const MERGES: ReadonlySet<string> = new Set([MERGE_PULL, 'Merge the pull request and delete its branch?'])
/** The addresses of the API of GitHub that merge a pull request or a branch, and the mutations that do, now or later. */
const MERGES_AT = /(^|\/)(pulls\/[^/]+\/merge|repos\/[^/]+\/[^/]+\/merges)\/?(\?.*)?$/
const MERGING = /\b((merge|enqueue)PullRequest|enablePullRequestAutoMerge|mergeBranch)\b/
/**
 * The same for what lets a deployment or a release go on, or changes who has to approve one: runs that wait for that,
 * deployments with their states, and environments.
 */
const LETS_GO_AT =
  /(^|\/)(actions\/runs\/[^/]+\/(pending_deployments|deployment_protection_rule|approve)|(repos\/[^/]+|repositories)\/[^/]+\/(deployments(\/[^/]+\/statuses)?|environments\/.+))\/?(\?.*)?$/i
const LETTING_GO = /\b((approve|reject)Deployments|createDeployment(Status)?|(create|update|pin)Environment)\b/

/**
 * Whether Vecdo cannot read a script first: the whole of it is a variable or what a command prints, like sh -c "$X",
 * bash -c "$(curl …)" or Invoke-Expression $code, or, in a line of its own rather than a file, a program of it is named
 * by one, like eval "$X" -rf ~ or echo … | sh with "$(which tool)" in it.
 */
function unknownScript(text: string, dialect: Dialect, file: boolean): boolean {
  if (wholeIsUnknown(text, dialect)) return true
  if (file) return false
  if (dialect === 'sh') return callsOf(text, dialect).some((call) => namedByVariable(call, text) === null)
  const calls = callsOf(text, dialect)
  if (dialect === 'powershell') return calls.some((call) => call.shown || hidesWhatRuns(call))
  return calls.some((call) => /[%!]/.test(runs(call.words).path))
}

/** How a line of sh defines a function of this name, like f() { …; } or function f { …; }, also after a quote or a \\n. */
const definitionOf = (name: string): RegExp =>
  once('function', name, () => {
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    return new RegExp(`(?:^|[\\s;&|({'"\`]|\\\\[nrt])(?:function\\s+${escaped}(?![\\w.:-])|${escaped}\\s*\\(\\s*\\))`)
  })

/** Whether one of the lines may define a function of this name: also in a text in quotes, which eval may run. */
function mayDefine(name: string, lines: readonly string[]): boolean {
  if (!/^[\w.:-]+$/.test(name)) return false
  return lines.some((line) => once(`may define ${name}`, line, () => definitionOf(name).test(line)))
}

/** Whether one of the lines defines it itself, and does not only say so in quotes or after a #. */
export function definesFunction(name: string, lines: readonly string[]): boolean {
  const defines = (line: string) => definitionOf(name).test(once('without texts', line, () => withoutTexts(line)))
  return mayDefine(name, lines) && lines.some((line) => once(`defines ${name}`, line, () => defines(line)))
}

/** Whether a program is a function of the line in which it stands, or of one around it that hands it on, with export -f. */
function runsFunction(name: string, at: Place): boolean {
  if (definesFunction(name, [at.line ?? ''])) return true
  return [...(judgedNow()?.lines ?? [])].some(
    (line) =>
      definesFunction(name, [line]) &&
      [...line.matchAll(/\b(?:export|declare|typeset)\s+-\w*f\w*\s([^;&|\n]*)/g)].some(([, names = '']) =>
        names.split(/\s+/).includes(name),
      ),
  )
}

/** Programs whose command, like push of git push or rm of aws s3 rm, decides what is asked. */
export const HAS_COMMANDS: ReadonlySet<string> = new Set(
  `git docker podman docker-compose kubectl oc helm npm pnpm yarn bun turbo nx lerna cargo gem gh terraform tofu pulumi
  prisma fly flyctl heroku vercel netlify wrangler firebase railway supabase serverless sls sst cdk eas vsce twine uv
  poetry dart flutter pod brew xcrun diskutil tmutil gio rails rake artisan sequelize knex aws gcloud az op vault
  doppler security systemctl`.split(/\s+/),
)

/** Options of npm, pnpm, yarn and bun that take no value, so that what comes after them is the command. */
const PACKAGE_FLAGS =
  /^(?:-[sgrDPEO]+|--(?:silent|quiet|verbose|recursive|global|workspace-root|workspaces|if-present|offline|prefer-offline|parallel|stream|bun|json|yes|force|ignore-scripts|frozen-lockfile|no-[\w-]+))$/

/**
 * The command of a program with commands, after its own options, like push of git -C x push: the first word that is
 * no option nor follows one, like s3 of aws --profile prod s3 rm.
 */
function verbOf(program: string, args: string[]): string | undefined {
  if (!HAS_COMMANDS.has(program)) return undefined
  if (program === 'git') return gitParts(args, { workspace: [], folder: '', computer: false, dialect: 'sh' }).command
  if (program === 'docker' || program === 'podman') return args[dockerGlobals(args, 0).next]
  if (program === 'kubectl' || program === 'oc') return kubectlWords(args)[0]
  // Like check of pnpm -s check, and of cargo +nightly check.
  const isPackages = /^(?:npm|pnpm|yarn|bun)$/.test(program)
  const words = program === 'cargo' && args[0]?.startsWith('+') ? args.slice(1) : args
  const mayTake = (option = '') => /^-[^=]*$/.test(option) && !(isPackages && PACKAGE_FLAGS.test(option))
  return words.find((arg, n) => !arg.startsWith('-') && !mayTake(words[n - 1]))
}

/**
 * A call whose command xargs takes from what comes in, like push of echo push origin main | xargs git: the call as a
 * line with these words, `null` where Vecdo cannot read them first, like from a file, and `undefined` where it is not so.
 */
function namedByInput(call: Call, at: Place): string | null | undefined {
  const { path, args, inner } = ownWords(call).ran
  const program = nameOfProgram(path, 'sh')
  const xargs = inner === null && HAS_COMMANDS.has(program) ? xargsOf(call, path) : null
  if (xargs === null) return undefined
  const verb = verbOf(program, args)
  if (verb) return xargs.stands !== null && verb.includes(xargs.stands) ? null : undefined
  const fed = xargs.replaces ? null : fedOf(call, path, at)
  return fed ? wordsShown([path, ...args, ...fed]) : null
}

/**
 * A call of sh whose program, or the command of a program with rules, like push of git $X, is a variable or what a
 * command prints, as the re-review of 65dbce5 found X=push; git $X --force origin main and X='rm -rf'; $X ~/Documents
 * free (S-10): the call as a line with the values that the line gives its variables, like X=push before it, and the
 * home folder for $HOME; `null` where Vecdo cannot tell that word, like $EDITOR or $(which tool), and `undefined` where
 * neither is a variable.
 */
function namedByVariable(call: Call, line: string): string | null | undefined {
  // Without the files that it reads and writes, as "$log" of pnpm -s test > "$log" is no command of pnpm.
  const { own, ran } = ownWords(call)
  // Once for the same words in a line, as each call of a long line read them again, as the review of 9b42fc4 found.
  return once(`named by variable ${own.join('\0')}`, line, () => namedByVariableOf(own, ran, line))
}

/** The package managers, whose own commands have no : in them, and what may stand between one and a script. */
const MANAGERS = new Set(['npm', 'pnpm', 'yarn', 'bun'])
const BEFORE_SCRIPT = new Set(['-s', '--silent', 'run', 'run-script'])
/** Whether nothing else in a line may write a package.json, so that its scripts are those that are there now. */
function keepsManifest(own: Call, line: string): boolean {
  const mayBe = (file: string) => {
    const from = file.lastIndexOf('$')
    if (from < 0) return basename(file) === 'package.json'
    const dot = file.indexOf('.', from)
    return 'package.json'.endsWith(dot < 0 ? '' : file.slice(dot))
  }
  const words = ownWords(own).own.join('\0')
  return callsOf(line, 'sh').every((call) => {
    const { own: each } = ownWords(call)
    const [program = ''] = each
    const isKnown = program === '' || each.join('\0') === words || WRITES_NO_FILE.has(program) || showsAlways(program)
    return isKnown && !(call.outputs ?? []).some(mayBe)
  })
}

/**
 * All scripts of the project that a call may mean whose script begins with a known name and goes on with a variable, like
 * pnpm check:$c, each in a line of its own. `null` where Vecdo cannot tell them.
 */
function scriptsLike(call: Call, at: Place): string | null {
  const words = ownWords(call).own
  const [program = ''] = words
  const n = words.findIndex((word, at) => at > 0 && !BEFORE_SCRIPT.has(word))
  const name = words[n] ?? ''
  const starts = [name.indexOf('$'), name.indexOf('`')].filter((at) => at >= 0)
  const start = Math.min(...starts)
  if (!MANAGERS.has(program) || starts.length === 0 || at.unsure || !name.slice(0, start).includes(':')) return null
  if (!keepsManifest(call, at.line ?? '')) return null
  const scripts = projectJson(join(at.folder, 'package.json'))?.scripts
  const names = scripts && typeof scripts === 'object' ? Object.keys(scripts) : []
  const found = names.filter((script) => script.startsWith(name.slice(0, start)))
  if (found.length === 0 || found.length > MOST_LOOPED) return null
  const [before, behind] = [words.slice(0, n), words.slice(n + 1)].map((part) => wordsShown(part))
  // Once as it stands there, and once with what else the variable may add, which nobody can read first.
  return found
    .flatMap((script) => ['', name.slice(start)].map((more) => [before, wordsShown([script]), more, behind]))
    .map((line) => line.filter(Boolean).join(' '))
    .join('\n')
}

/** How many lines the words of loops may make of one call, see `namedByVariableOf`. */
const MOST_LOOPED = 40
/** The words of a value that a shell only splits, and reads nothing else in. */
const PLAIN_VALUE = /^[\w@%+=:,./\s-]*$/

/**
 * The words that the loops of a line give a variable, with the values that it has besides, like status and log of
 * for c in status log; do git $c; done: `null` where Vecdo cannot tell all of them, `undefined` where no loop has it.
 */
function loopedValues(name: string, line: string): string[] | null | undefined {
  const words = forLists(name, line)
  if (words?.length === 0) return undefined
  if (words === null || setsOtherwise(name, line.replace(forLoopsOf(name), ' '))) return null
  const values = [...new Set([...words, ...valuesOfWhole(name, line)])]
  return values.every((value) => PLAIN_VALUE.test(value)) ? values : null
}

function namedByVariableOf(
  given: readonly string[],
  ran: ReturnType<typeof runs>,
  line: string,
): string | null | undefined {
  const variable = /[$`]/
  // A glob, like /usr/bin/gi? or g[i]t, which the shell makes the name of a file, as the review of c8796fd found (B7).
  const glob = /[*?]|\[[^\]]+\]/
  if (ran.inner !== null) return undefined
  // $(which node) x.js is node x.js. Without quotes the reader leaves $(), told only where the line has no other $(…).
  const bare = ran.path === '$()' && line.split('$(').length === 2 ? /\$\([^$`]*$/.exec(line)?.[0] : undefined
  const printed = printedProgram(PRINTS_PROGRAM.exec(bare ?? ran.path)?.[0], line)
  if (printed && /^[\w.+-]+$/.test(printed) && (bare !== undefined || PRINTS_PROGRAM.exec(ran.path)?.[0] === ran.path))
    return [printed, wordsShown(ran.args)].join(' ')
  const program = nameOfProgram(ran.path, 'sh')
  const special = (word: string) => variable.test(word) || glob.test(word)
  const verb = special(ran.path) ? undefined : verbOf(program, ran.args)
  // Also a script of the project, like check:$c of pnpm check:$c: which one it is, nobody knows without its value.
  const named = special(ran.path) ? ran.path : verb !== undefined && special(verb) ? verb : undefined
  // Nothing to read in the words: not the line either.
  if (named === undefined && !given.some((word) => variable.test(word))) return undefined
  // With / on Windows too, as sh has it there: a \ would only take its meaning from the letter after it.
  const folder = homedir().replaceAll('\\', '/')
  const home = !touches('HOME', line)
  // A line that sets IFS splits values at its letters, like IFS=,; X=push,--force,…; git $X (B7).
  const ifs = touches('IFS', line) ? (setsOtherwise('IFS', line) ? null : valuesOf('IFS', line).at(-1)) : ' \t\n'
  const splits = ifs === undefined || ifs === null || variable.test(ifs) ? null : ifs
  // Each set of words that loops give the variables of a program or a script, one after the other.
  let sets: Map<string, string>[] = [new Map()]
  for (const [, bare, braced] of named?.matchAll(/\$(\w+)|\$\{(\w+)\}/g) ?? []) {
    const name = bare ?? braced ?? ''
    const values = sets[0]?.has(name) ? undefined : loopedValues(name, line)
    if (values === undefined) continue
    if (values === null || values.length * sets.length > MOST_LOOPED) return null
    sets = sets.flatMap((set) => values.map((value) => new Map([...set, [name, value]])))
  }
  const lines = sets.map((looped) => lineWith(looped))
  if (lines.includes(null)) return null
  // Each in a line of its own, so that nothing in one hides the next.
  const said = [...new Set(lines.filter((each) => each !== undefined))]
  return said.length === 0 ? undefined : said.join('\n')

  // The line with the values of its variables, `null` where it cannot be told, and `undefined` where they say no more.
  function lineWith(looped: ReadonlyMap<string, string>): string | null | undefined {
    let unknown = false
    let changed = false
    /** How many letters of values stand in it so far. With too many nobody reads the line. */
    let letters = 0
    const value = (word: string, all: boolean) =>
      word.replace(/\$(\w+)|\$\{(\w+)\}|\$\{[^}]*\}|\$\(|`/g, (whole, bare?: string, braced?: string) => {
        if (letters > 2 * MAX_LINE) {
          unknown = true
          return whole
        }
        const name = bare ?? braced
        if (name === 'HOME' && home) return all ? folder : whole
        const known = name === undefined ? undefined : looped.get(name)
        const last =
          known ?? (name === undefined || setsOtherwise(name, line) ? undefined : valuesOfWhole(name, line).at(-1))
        // The program with the home folder in it and what $(which node) prints, like $ADB of ADB="$HOME/sdk/adb". Not in
        // other words: what sets up a shell, like export PATH="$PYENV_ROOT/bin:$PATH", is known as it is written.
        const given = all ? printedProgram(last, line)?.replace(HOME_NAMED, (named) => (home ? folder : named)) : last
        if (given === undefined || variable.test(given) || splits === null) {
          if (all) unknown = true
          return whole
        }
        changed = true
        letters += given.length
        // Split as the shell splits it, at the letters of IFS.
        return [...splits].reduce((text, letter) => text.replaceAll(letter, ' '), given)
      })
    // The program or its command, whose value Vecdo must know; or its words from variables that the line sets, like
    // X=--force; git push $X origin main, which was free with Full access (B7). Words of other letters stay one word.
    // Without a program by a variable, only where a word changes, as each call of a long line wrote all its words again,
    // as the review of 9b42fc4 found.
    if (named === undefined) {
      for (const word of given) if (variable.test(word)) value(word, false)
      if (!changed) return undefined
    }
    const words = given.map((word) => {
      if (word === named) {
        const found = value(word, true)
        // Nothing of it is known, like "$@" of a function.
        if (found === word && variable.test(word)) unknown = true
        if (glob.test(found)) {
          // A program by a glob is one of the files that it names, which Vecdo finds where it can.
          const matches = word === ran.path ? programsOf(found) : null
          if (matches === null || matches.length !== 1) unknown = true
          else return matches[0] ?? ''
        }
        return found
      }
      if (!variable.test(word)) return wordsShown([word])
      const found = value(word, false)
      return found !== word && PLAIN_VALUE.test(found) ? found : wordsShown([word])
    })
    if (named === undefined && !changed) return undefined
    if (unknown) return null
    const said = words.join(' ')
    // Where the line tells nothing of these words, judging them once more would say the same, again and again until they
    // are too deep, as the owner found on 2026-12-28.
    return said === wordsShown(given) ? undefined : said
  }
}

/** The programs that a glob of a path names, like /usr/bin/git of /usr/bin/gi?: `null` where Vecdo cannot list them. */
function programsOf(pattern: string): string[] | null {
  if (!pattern.startsWith('/') || glob(dirname(pattern))) return null
  try {
    const folder = dirname(pattern)
    return readdirSync(folder)
      .filter((name) => globMatches([{ glob: basename(pattern) }], name, CASELESS))
      .map((name) => join(folder, name))
  } catch {
    return null
  }
  function glob(text: string): boolean {
    return /[*?]|\[[^\]]+\]/.test(text)
  }
}

/** Whether the whole of a script is a variable or what a command prints. */
function wholeIsUnknown(text: string, dialect: Dialect): boolean {
  // In double quotes, $(…) keeps its text.
  const whole = text
    .trim()
    .replace(/^"(.*)"$/s, '$1')
    .trim()
  if (dialect === 'cmd') return /^(%[^%]+%|![^!]+!)$/.test(whole)
  if (dialect === 'powershell') return /^(\$[\w:]+|\$\{[^}]*\}|\$\(.*\)|&\s*\$[\w:]+)$/s.test(whole)
  return /^(\$\w+|\$\{[^}]*\}|\$\(.*\)|`[^`]*`)$/s.test(whole)
}

/**
 * The text of a script file that a shell, PowerShell, source or osascript runs. `null` when Vecdo cannot read it first:
 * one named by a variable or made by a command, like <(curl …), and one that is not there yet, which the line may make
 * in a way that Vecdo does not see, as the re-review of ead0d89 asked.
 */
function scriptFile(file: string, at: Place): string | null {
  const home = /^(~|\$HOME|\$\{HOME\})(?=[\\/]|$)/
  const known = isHere(file, at) ? file.replace(HERE, '') : file.replace(home, '')
  if (/[$`]/.test(known) || (home.test(file) && setsHome(at))) return null
  // After cd to a folder that Vecdo cannot tell, like cd "$X" or cd scripts with CDPATH, a relative name is anywhere.
  if (at.unsure && !isAbsolute(file) && !home.test(file) && !isHere(file, at)) return null
  if (file === '/dev/null') return ''
  const path = placeOf(file, at)
  if (/^\/dev\/(stdin|fd\/0)$|^\/proc\/self\/fd\/0$/.test(path)) return null
  return scriptText(path)
}

/** What a script holds when it runs: what the line writes to it, or else what is on the disk. `null` when not known. */
function scriptText(path: string): string | null {
  const written = writtenText(path)
  if (written !== undefined) return written.text
  standing?.add(path)
  return diskText(path)
}

/** The text of a file on the disk: `null` when it is not there, or not one that Vecdo reads, like a folder or 200 KB. */
function diskText(path: string): string | null {
  return once('text', path, () => {
    try {
      // Opened once, so that a pipe put in its place after a look never keeps the engine waiting.
      return readItself(path, { limit: 200_000, follow: true })?.toString('utf8') ?? null
    } catch {
      return null
    }
  })
}

/**
 * The text of a file of a project that a package manager, turbo, nx or lerna reads when the line runs, like
 * package.json, project.json or pnpm-workspace.yaml: what the line writes to it, or else what is on the disk.
 * `undefined` when it is not there, and `null` when Vecdo cannot read it first, like one over 200 KB or one that the line
 * writes in a way that Vecdo does not read, like curl -o package.json or git checkout other -- package.json, as the
 * re-review of 65dbce5 found both taken for one without scripts (S-8). `written`: the line writes it.
 */
function projectFile(path: string): { text: string | null | undefined; written: boolean } {
  const written = writtenText(path)
  if (written !== undefined) return { text: written.text, written: true }
  standing?.add(path)
  const text = diskText(path)
  return { text: text ?? (existsSync(path) ? null : undefined), written: false }
}

/** A JSON file of a project, like package.json, as `projectFile` reads it: `undefined` also when it is no valid JSON. */
// biome-ignore lint/suspicious/noExplicitAny: what a project file holds is checked where it is used.
function projectJson(path: string): any {
  const { text } = projectFile(path)
  if (text === null || text === undefined) return text
  try {
    return JSON.parse(text) ?? undefined
  } catch {
    return undefined
  }
}

/** The language of a script of Windows, by its ending. */
const languageOf = (path: string): 'powershell' | 'cmd' | undefined =>
  /\.psm?1$/i.test(path) ? 'powershell' : /\.(cmd|bat)$/i.test(path) ? 'cmd' : undefined

/**
 * The scripts of Windows that a call runs, each that it may be: one that it names with a folder, like .\deploy.ps1 or
 * scripts\deploy.ps1, also without the ending, as PowerShell and cmd find it, like .\gradlew, those of the manifest of a
 * module, and by the name alone one that is there, like deploy of deploy.cmd in cmd, or of Start-Process, which looks in
 * the folder first. Not npm.cmd of PATH, nor one whose folder a variable names, see `hidesWhatRuns`.
 */
function windowsScripts(path: string, program: string, at: Place): string[] {
  const isOnDisk = (file: string) => exists(placeOf(file, at))
  const written = (file: string) => writtenText(placeOf(file, at))
  const inFolder = /[\\/]/.test(path)
  if (/[$`%]/.test(path) && !/^(\.{0,2}[\\/]|[a-z]:[\\/])/i.test(path)) return []
  const language = languageOf(path)
  if (language !== undefined) {
    const byName = (at.dialect === language || at.dialect === 'powershell') && !/\.psm1$/i.test(path)
    return inFolder || (byName && (isOnDisk(path) || written(path) !== undefined)) ? [path] : []
  }
  if (inFolder && /\.psd1$/i.test(path)) return ofManifest(path, at)
  if (at.dialect === 'sh' || /\.(exe|com)$/i.test(path)) return []
  if (!inFolder && (path === '' || HAS_COMMANDS.has(program) || !/^[\w.+-]+$/.test(path))) return []
  return (
    ['.ps1', '.cmd', '.bat']
      .filter((ending) => ending !== '.ps1' || (at.dialect === 'powershell' && inFolder))
      .map((ending) => `${path}${ending}`)
      // Not one that a program of the line only might write, as nothing says that there is any.
      .filter((file) => isOnDisk(file) || typeof written(file)?.text === 'string')
  )
}

/** The scripts that a module runs by its manifest, like RootModule = 'shop.psm1', and without one that of its name. */
function ofManifest(path: string, at: Place): string[] {
  const text = scriptFile(path, at)
  if (text === null) return [path.replace(/psd1$/i, 'psm1')]
  const lists = text.matchAll(
    /^[^\S\n]*(?:RootModule|ModuleToProcess|NestedModules|ScriptsToProcess)\s*=\s*(@\([^)]*\)|[^\n]*)/gim,
  )
  return [...lists]
    .flatMap(([, list = '']) => [...list.matchAll(/["']([^"'\n]+)["']/g)].map(([, name = '']) => name))
    .filter((name) => languageOf(name) === 'powershell')
    .map((name) => path.replace(/[^\\/]*$/, () => name))
}

/**
 * The text of a script that a call runs by its path, like ./deploy.sh, scripts/test.sh, ./x or bin/setup, which sh
 * runs when it has no #! or one of sh, bash or zsh, as the re-review of ead0d89 found: `undefined` when it is no such
 * script, like a program of the system, a binary or one of node, and `null` when Vecdo cannot read it first, like one
 * that the line downloads. A program that the line builds, like go build -o app before ./app, is no script.
 */
function ownScript(path: string, at: Place): string | null | undefined {
  // In PowerShell and cmd only one that says it by its ending, like .\deploy.sh, which Git for Windows opens with bash.
  if (at.dialect !== 'sh')
    return /\.(ba|z|k|da)?sh$/i.test(path) && !/[$`%]/.test(path) && (/[\\/]/.test(path) || exists(placeOf(path, at)))
      ? scriptFile(path, at)
      : undefined
  if (!path.includes('/') || /[$`]/.test(path)) return undefined
  if (/^~(\/|$)/.test(path) && setsHome(at)) return null
  // After cd to a folder that Vecdo cannot tell, a script by a relative name may be any, as the re-review of ad28958
  // found export CDPATH=/tmp/x; cd scripts; ./test.sh.
  if (at.unsure && !isAbsolute(path) && !/^~(\/|$)/.test(path)) return null
  // A program of a package, like the shim of pnpm at node_modules/.bin/tsc, counts like one that is installed.
  if (standing && isOfTool(path, at)) return undefined
  const whole = placeOf(path, at)
  const named = /\.(ba|z|k|da)?sh$/.test(path)
  // Of the task or a temporary folder, not /usr/bin/… of the system.
  const ofTask = !isAbsolute(path) || at.workspace.some((folder) => isInside(whole, folder)) || isTemporary(whole)
  if (!named && !ofTask) return undefined
  const written = writtenText(whole)
  if (written !== undefined) return named || written.text !== null || !written.built ? written.text : undefined
  standing?.add(whole)
  const text = diskText(whole)
  // A program that is not there yet, like ./app after make, is one that the line builds.
  if (text === null) return named ? null : undefined
  if (named) return text
  if (text.includes('\0')) return undefined
  const shebang = /^#!\s*(\S+)(?:[ \t]+(\S+))?/.exec(text)
  if (!shebang) return text
  const interpreter = basename(shebang[1] ?? '') === 'env' ? (shebang[2] ?? '') : basename(shebang[1] ?? '')
  return /^(sh|bash|zsh|dash|ksh)$/.test(interpreter) ? text : undefined
}

/** Programs of Windows that run a file that they name, like a script, an installer or a library. */
const OPENS_PROGRAM = /^(cscript|wscript|mshta|msiexec|rundll32|regsvr32)$/

/**
 * Whether a call runs a program of Windows that comes from elsewhere: one that the line itself downloads, or unpacks
 * from what it downloads, like iwr … -OutFile a.exe; Start-Process a.exe, as curl -o tool …; ./tool is asked in sh, or
 * one that it names by its address, like mshta https://… or regsvr32 /i:https://….
 */
function runsBrought(path: string, program: string, args: string[], at: Place): boolean {
  const opens = OPENS_PROGRAM.test(program)
  if (at.dialect === 'sh' && !opens) return false
  if (opens && args.some((arg) => /^([/-]i:)?(https?|ftp|javascript|vbscript|script):/i.test(arg))) return true
  const files = opens
    ? args.filter((arg) => !/^[/-][^\\/]*$/.test(arg)).map((arg) => arg.replace(/,[^\\/]*$/, ''))
    : [path]
  return files.some((file) => {
    if (file === '' || /[$`%]/.test(file)) return false
    const names = /\.\w{2,4}$/.test(file)
      ? [file]
      : /[\\/]/.test(file)
        ? ['', '.exe', '.com', '.cmd', '.bat', '.ps1'].map((ending) => `${file}${ending}`)
        : []
    return names.some((name) => isBrought(placeOf(name, at)))
  })
}

/** Whether the line downloads a file, or unpacks it after a download. */
function isBrought(path: string): boolean {
  const context = judging
  if (!context || findingWrites.has(path)) return false
  const nameIn = ({ call, at }: Placed) => nameOfProgram(ownWords(call).ran.path, at.dialect)
  if (!context.calls.some((placed) => DOWNLOADS.test(nameIn(placed)))) return false
  const writers = writesTo(path, context)
    .filter(({ call, write }) => write.text === null && !context.running.includes(call) && !runsAfter(call, readFor))
    .map(({ call }) => context.calls.find((placed) => placed.call === call))
    .flatMap((placed) => (placed ? [placed] : []))
  return writers.some((placed) => {
    const name = nameIn(placed)
    return DOWNLOADS.test(name) || (name !== 'git' && changesFiles(name, ownWords(placed.call).ran.args))
  })
}

/** The temporary folders of the computer. */
const temporaryFolders = () => [tmpdir(), '/tmp', '/private/tmp', '/var/folders', '/private/var/folders']
/** Whether a path is in a temporary folder of the computer, like /tmp. */
export function isTemporary(path: string): boolean {
  return temporaryFolders().some((folder) => isInside(path, folder))
}

/**
 * What the calls of the line, and of the lines around it, write to a file, as the re-review of ead0d89 found: its text
 * when their words say it all, like echo '…' > x.sh or cat <<'EOF' > x.sh, `null` when Vecdo cannot tell, like
 * curl -o x.sh …, python -c "…x.sh…", > "$PWD/x.sh" or git checkout, and `undefined` when none of them writes it. The calls that run
 * the script do not count. `built`: only a program that builds others, like go build -o app, writes it.
 */
function writtenText(path: string): { text: string | null; built: boolean } | undefined {
  const context = judging
  // Not again while it finds what is written to the same file: git finds its folder by the .git file of a worktree,
  // which git itself never writes, and found it again and again, until the stack ran out and every git pull && npm
  // test in the worktree of a task was asked, as the check of freedom fixes 3 found on main and not on b7426ee1.
  if (!context) return undefined
  if (findingWrites.has(path)) {
    // Inside the writes of another file, this depends on what is found now.
    if (path !== findingNow) readsJudged = true
    return undefined
  }
  const writes = writesTo(path, context)
    .filter(({ call }) => !context.running.includes(call) && !runsAfter(call, readFor))
    .map(({ write }) => write)
  const [first] = writes
  if (!first) return undefined
  // As it is now, for whoever is shown it beside the words that change it, see `withFilesNow`.
  if (standing && writes.every(({ told }) => told === true)) return undefined
  // Shown also where the line has all that it writes: it may add to it, or write only where it is not there yet.
  if (standing && lstatOf(realOf(path))?.isFile()) standing.add(path)
  const built = writes.every((write) => write.built === true)
  // One text, with what >> adds to it, or to what is on the disk. Written twice, which one runs is not known.
  let text: string | null = first.append ? (existsSync(path) ? diskText(path) : '') : ''
  for (const [n, write] of writes.entries()) {
    if (text === null || write.text === null || (n > 0 && !write.append)) return { text: null, built }
    text = write.append && text !== '' ? `${text.replace(/\n?$/, '\n')}${write.text}` : write.text
  }
  return { text, built }
}

/** The files whose writes `writtenText` finds now. */
const findingWrites = new Set<string>()

type Write = NonNullable<ReturnType<typeof writeOf>>

/**
 * What each call of the line, and of the lines that it runs, writes to a file, see `writeOf`, also the calls that run
 * now: found once for each call, as each npm run of a long line looked at every call again for each .npmrc from its
 * folder up, so that a 2 KB line took ten times as long as on main, as the review of 9b42fc4 found. Found again each
 * time only where it read what grows while the line is judged (`judgedNow`), like the other calls, the lines or what
 * runs, which then may differ. Kept only when found outside the writes of another file, which count as none inside.
 */
function writesTo(path: string, context: NonNullable<typeof judging>): { call: Call; write: Write }[] {
  const kept = context.written.get(path)
  const nested = findingWrites.size > 0
  const innermost = findingNow
  const pairs: { placed: Placed; write: Write | undefined; varies: boolean }[] = []
  findingWrites.add(path)
  findingNow = path
  try {
    const find = (placed: Placed) => {
      readsJudged = false
      const write = writeOf(placed, path)
      pairs.push({ placed, write, varies: readsJudged })
    }
    for (const pair of kept ?? []) {
      if (pair.varies) find(pair.placed)
      else pairs.push(pair)
    }
    for (const placed of context.calls.slice(kept?.length ?? 0)) find(placed)
  } finally {
    findingWrites.delete(path)
    findingNow = innermost
    // It read the calls judged so far itself.
    readsJudged = true
  }
  if (!nested) context.written.set(path, pairs)
  return pairs.flatMap(({ placed, write }) => (write ? [{ call: placed.call, write }] : []))
}

/**
 * Whether what was found since `writesTo` began to find what a call writes read what grows while the line is judged; and
 * the file whose writes it finds now.
 */
let readsJudged = false
let findingNow: string | undefined

/** What is being judged, for what reads what grows while the line is judged: see `writesTo`. */
function judgedNow(): typeof judging {
  readsJudged = true
  return judging
}

/**
 * Programs that read the files that they name, or change nothing of their text, like chmod +x x.sh before ./x.sh. Not
 * tree, less and more, which write a file of -o, as the re-review of ad28958 found (R6-4). Nor what only sets
 * variables of the shell, like export NVM_DIR="$HOME/.nvm", whose value names a folder that it does not write.
 */
const KEEPS_FILES = new Set(
  `cat head tail wc grep egrep fgrep rg ag ls stat file test [ [[ chmod chown chgrp xattr shellcheck bat diff
  cmp md5 md5sum shasum sha1sum sha256sum sha512sum cksum echo printf realpath readlink basename dirname which type
  export declare typeset local readonly unset alias unalias set shift read true false
  command hexdump od strings touch du nl cd pushd popd mkdir source . findstr attrib icacls get-content gc
  test-path get-item get-childitem gci dir select-string set-location sl write-output write-host unblock-file
  write-error write-warning write-verbose write-debug write-information out-null out-string out-host out-default
  select-object sort-object where-object foreach-object measure-object group-object compare-object format-table
  format-list format-wide get-location get-command get-date get-process get-member get-filehash resolve-path
  convertto-json convertfrom-json set-variable push-location pop-location start-sleep`.split(/\s+/),
)

/** Programs that copy or move files to a place, which then holds what Vecdo did not read, like cp -r … ./scripts. */
const COPIES = new Set(
  'cp mv install ln rsync ditto scp rclone copy-item cpi copy move-item mi move xcopy robocopy'.split(' '),
)

/** Programs that write files without naming them, like git checkout, tar x or unzip: any script may be new after them. */
function changesFiles(program: string, args: string[]): boolean {
  const [verb = ''] = args.filter((arg) => !arg.startsWith('-'))
  if (program === 'git') {
    return /^(checkout|switch|restore|reset|pull|merge|rebase|cherry-pick|revert|stash|apply|am|mv|rm|clone|worktree|submodule|clean|read-tree|checkout-index|sparse-checkout|lfs)$/.test(
      verb,
    )
  }
  if (isTar(program)) {
    return args.some((arg) => /^(-[a-zA-Z]*x|--extract|--get)/.test(arg)) || /^[a-zA-Z]*x/.test(args[0] ?? '')
  }
  if (/^(7z|7za|7zz|7zr)$/.test(program)) return /^[xe]$/.test(verb)
  // pax -r and jar x, which may write anywhere, like names with / or ../, as the review of c8796fd found (B4).
  if (program === 'pax') return args.some((arg) => /^-[a-zA-Z]*r/.test(arg))
  if (program === 'jar') return args.some((arg) => /^-?[a-zA-Z]*x/.test(arg) || arg === '--extract')
  if (/^(gzip|xz|zstd|bzip2|lz4|brotli)$/.test(program))
    return args.some((arg) => /^(-[a-zA-Z]*d|--decompress)/.test(arg))
  if (program === 'hg' || program === 'svn') return /^(update|up|pull|checkout|co|export|revert|import)$/.test(verb)
  if (program === 'unzip' && unzipOnlyShows(args)) return false
  return /^(unzip|unar|unrar|gunzip|bunzip2|unxz|unzstd|uncompress|cpio|patch|expand-archive|degit|tiged)$/.test(
    program,
  )
}

/**
 * Whether unzip only lists, tests or shows what an archive holds, like tar -t, as the review of 9b42fc4 found
 * git pull --ff-only && unzip -l x.zip asked (2): -l, -v, -t, -Z or -z, or -c and -p, which write to its output, in
 * the options before the archive, letter by letter, as -dout is -d out.
 */
function unzipOnlyShows(args: string[]): boolean {
  for (let n = 0; n < args.length; n++) {
    const arg = args[n] ?? ''
    // The archive: what comes after it may be names, like those of -x.
    if (!/^-[^-]/.test(arg)) return false
    for (const [at, letter] of [...arg.slice(1)].entries()) {
      if ('lvtZzcp'.includes(letter)) return true
      // A folder, a character set or a password, the rest of the word or the next one.
      if ('dOIP'.includes(letter)) {
        if (at === arg.length - 2) n++
        break
      }
    }
  }
  return false
}

/**
 * The folder where a download writes files whose names the server chooses: any below it for wget -r, -m, -i,
 * --content-disposition or --trust-server-names, and right in it (`direct`) for curl -J; `null` where Vecdo cannot
 * tell it, like wget -e or curl -K, whose settings may choose any, and `undefined` for none.
 */
function namedByServer(
  program: string,
  args: string[],
  at: Place,
): { folder: string; direct: boolean } | null | undefined {
  if (program !== 'wget' && program !== 'curl') return undefined
  // The letters of short options, up to one that takes a value, which is the rest of the word or the next one.
  const valued = program === 'wget' ? 'oOaPtTwQleUiBDARIX' : 'AbcCdDeEFHKmoPQrTtuUwxXyYz'
  const letters = new Set<string>()
  let into: string | undefined
  for (let n = 0; n < args.length; n++) {
    const arg = args[n] ?? ''
    const long = /^--([^=]+)(?:=(.*))?$/s.exec(arg)
    if (long) {
      const [, name = '', value] = long
      letters.add(`--${name}`)
      if (name === 'directory-prefix' || name === 'output-dir') into = value ?? args[++n]
      continue
    }
    // -nH, -nd and the like of wget are options of their own.
    if (!/^-[^-]/.test(arg) || (program === 'wget' && arg.startsWith('-n'))) continue
    for (let index = 1; index < arg.length; index++) {
      const letter = arg[index] ?? ''
      letters.add(letter)
      if (!valued.includes(letter)) continue
      const value = arg.length > index + 1 ? arg.slice(index + 1) : args[++n]
      if (letter === 'P') into = value
      break
    }
  }
  const has = (...names: string[]) => names.some((name) => letters.has(name))
  const folder =
    into === undefined
      ? at.unsure
        ? null
        : at.folder
      : /[$`]/.test(into) || (at.unsure && !isAbsolute(into))
        ? null
        : placeOf(into, at)
  // By the last name of an address that Vecdo cannot tell, for whoever is shown the file as it is now.
  const byAddress = program === 'wget' ? !has('O', '--output-document') : has('O', '--remote-name', '--remote-name-all')
  if (standing && byAddress && args.some((arg) => templatesOf(arg, at).some((one) => firstSpecial(one) >= 0)))
    return null
  // curl makes more names of a pattern, like {package}.json, and wget of letters by their number, like %2E.
  const isPattern = (arg: string) => arg.includes('://') && /[{}[\]%]/.test(arg)
  if (byAddress && args.some(isPattern)) return folder === null ? null : { folder, direct: true }
  if (program === 'wget') {
    if (has('e', '--execute')) return null
    const chooses = has('r', 'm', 'i', '--recursive', '--mirror', '--input-file', '--content-disposition')
    if (!chooses && !has('--trust-server-names')) return undefined
    return folder === null ? null : { folder, direct: false }
  }
  if (has('K', '--config')) return null
  if (!has('J', '--remote-header-name')) return undefined
  return folder === null ? null : { folder, direct: true }
}

/** Whether a program is tar: GNU tar by its own names too, like gtar of Homebrew, as the review of c8796fd found (B4). */
function isTar(program: string): boolean {
  return /^(tar|bsdtar|gtar|gnutar)$/.test(program)
}

/**
 * The words of tar with those that GNU tar takes from TAR_OPTIONS, after them, as the line or the engine gives it,
 * like --absolute-names of TAR_OPTIONS=--absolute-names tar -xf …, as the review of c8796fd found (B4): where Vecdo
 * cannot tell them, a program to unpack with that it cannot read.
 */
function withTarOptions(args: string[], env: Record<string, string>, at: Place): string[] {
  const values = Object.hasOwn(env, 'TAR_OPTIONS') ? [env.TAR_OPTIONS ?? ''] : valuesFor('TAR_OPTIONS', at)
  if (values === null || values.some((value) => /[$`]/.test(value)))
    return [...args, '--use-compress-program=$TAR_OPTIONS']
  return [...args, ...values.flatMap((value) => callsIn(`tar ${value}`, 'sh')[0]?.words.slice(1) ?? [])]
}

/** Whether a command of a package manager changes a package.json itself: pkg set, delete or fix, or set-script. */
function writesManifest(program: string, args: string[]): boolean {
  if (!['npm', 'pnpm', 'yarn', 'bun'].includes(program)) return false
  const verbs = args.filter((arg) => !arg.startsWith('-'))
  const [first = '', second = '', third = ''] = verbs
  if (first === 'set-script') return true
  const [pkg, verb] = program === 'bun' && first === 'pm' ? [second, third] : [first, second]
  return pkg === 'pkg' && verb !== 'get'
}

/**
 * The long options of GNU tar and bsdtar that unpack only where tar unpacks, with whether they take a value: the others
 * may write anywhere or run a program, like --absolute-names, --insecure, --transform, --to-command, --index-file or
 * --checkpoint-action, which `TAR_ANYWHERE` names so that a shortened name of one of them is never taken for another.
 */
const TAR_KEEPS =
  `extract get list diff compare gzip gunzip ungzip bzip2 xz lzip lzma lzop zstd lrzip lz4 grzip compress
  uncompress auto-compress no-auto-compress keep-old-files keep-newer-files skip-old-files overwrite overwrite-dir
  no-overwrite-dir unlink-first recursive-unlink verbose totals preserve-permissions same-permissions
  no-same-permissions same-owner no-same-owner numeric-owner preserve-order same-order touch xattrs no-xattrs acls
  no-acls selinux no-selinux fast-read ignore-zeros delay-directory-restore no-delay-directory-restore wildcards
  no-wildcards anchored no-anchored ignore-case no-ignore-case wildcards-match-slash no-wildcards-match-slash
  recursion no-recursion null no-null one-file-system restrict force-local utc full-time interactive
  confirmation verify check-links no-check-device ignore-failed-read read-full-records sparse show-omitted-dirs
  chroot no-mac-metadata mac-metadata no-fflags fflags no-safe-writes safe-writes exclude-vcs exclude-caches
  exclude-backups checkpoint occurrence`.split(/\s+/)
// Their value is the next word, unless it comes after =; --checkpoint and --occurrence take one only after =.
const TAR_VALUED = `file strip-components exclude exclude-from include warning format blocking-factor record-size newer
  after-date newer-mtime mode owner group mtime sparse-version quoting-style exclude-tag exclude-tag-under
  exclude-tag-all starting-file tape-length label`.split(/\s+/)
const TAR_ANYWHERE = `absolute-names absolute-paths insecure transform xform to-command use-compress-program rmt-command
  rsh-command info-script new-volume-script files-from checkpoint-action index-file volno-file keep-directory-symlink
  backup suffix dereference hard-dereference options read-from include-from`.split(/\s+/)

/**
 * What a long option of tar is, by its whole name, or by its start where that is the start of one name only:
 * `keeps` and `valued` change nothing of where it unpacks, `folder` is -C, `prints` -O, and `anywhere` all else.
 */
function tarOption(name: string): 'keeps' | 'valued' | 'folder' | 'prints' | 'anywhere' {
  return tarLong(name).kind
}

/** A long option of tar by its whole name, see `tarOption`: '' for a name that is none, or more than one. */
function tarLong(name: string): { kind: 'keeps' | 'valued' | 'folder' | 'prints' | 'anywhere'; whole: string } {
  const kinds: [string, 'keeps' | 'valued' | 'folder' | 'prints' | 'anywhere'][] = [
    ...TAR_KEEPS.map((known) => [known, 'keeps'] as [string, 'keeps']),
    ...TAR_VALUED.map((known) => [known, 'valued'] as [string, 'valued']),
    ['directory', 'folder'],
    ['cd', 'folder'],
    ['to-stdout', 'prints'],
    ...TAR_ANYWHERE.map((known) => [known, 'anywhere'] as [string, 'anywhere']),
  ]
  const exact = kinds.find(([known]) => known === name)
  if (exact) return { kind: exact[1], whole: exact[0] }
  const started = kinds.filter(([known]) => known.startsWith(name))
  const [only] = started
  return name.length > 1 && started.length === 1 && only
    ? { kind: only[1], whole: only[0] }
    : { kind: 'anywhere', whole: '' }
}

/** The long options of tar whose value is a command that tar runs, like --to-command or --use-compress-program. */
const TAR_RUNS = new Set(
  'use-compress-program to-command info-script new-volume-script rsh-command rmt-command checkpoint-action'.split(' '),
)

/**
 * The commands that options of a program run, like tar -I 'sh -c …' or --checkpoint-action=exec=…, rsync -e …,
 * scp -S … or ssh -o ProxyCommand=…, as the re-review of ad28958 found tar -I free: each a line of sh of its own, `null`
 * for one that Vecdo cannot read, like a value of a variable.
 */
function commandsOfOptions(program: string, args: string[]): string[] {
  const commands: string[] = []
  if (isTar(program)) {
    for (let n = 0; n < args.length; n++) {
      const arg = args[n] ?? ''
      const old = n === 0 && /^[a-zA-Z]+$/.test(arg)
      if (old || /^-[a-zA-Z]/.test(arg)) {
        // Letters with a value, which then is the rest of the word or the next one, like -I zstd or -Izstd; in the first
        // word without -, like xIf, from the words after it in turn.
        const letters = old ? arg : arg.slice(1)
        let next = n + 1
        for (let at = 0; at < letters.length; at++) {
          const letter = letters[at] ?? ''
          if (!'bCfFgHIKLNTVX'.includes(letter)) continue
          const joined = old ? '' : letters.slice(at + 1)
          const value = joined || args[next++]
          if ('IF'.includes(letter)) commands.push(value ?? '')
          if (!old) break
        }
        n = next - 1
        continue
      }
      const [option = '', joined] = arg.split(/=(.*)/s, 2)
      if (!option.startsWith('--') || option === '--') continue
      const { kind, whole } = tarLong(option.slice(2))
      if (!TAR_RUNS.has(whole)) {
        // The value of one that takes it, like --file x.tar, is no option.
        if ((kind === 'valued' || kind === 'folder') && joined === undefined) n++
        continue
      }
      const value = joined ?? args[++n] ?? ''
      // Only exec= of the actions of a checkpoint runs a command; the others print or wait.
      if (whole === 'checkpoint-action') {
        if (/^exec=/.test(value)) commands.push(value.slice('exec='.length))
      } else commands.push(value)
    }
    return commands
  }
  const valueAt = (n: number, short: string) => {
    const arg = args[n] ?? ''
    return arg.length > short.length && !arg.startsWith('--') ? arg.slice(short.length) : (args[n + 1] ?? '')
  }
  // The program that copies through, like rsync -e 'ssh -p 2222': ssh itself, with the host and its command, which rsync
  // adds, only by what its settings run; any other, like -e 'sh -c …', as a line.
  const through = (value: string) => {
    const [name = '', ...rest] = callsIn(value, 'sh')[0]?.words ?? []
    if (/^(ssh|rsh|autossh)$/.test(programOf(name))) commands.push(...commandsOfOptions('ssh', rest))
    else commands.push(value)
  }
  if (program === 'rsync') {
    args.forEach((arg, n) => {
      if (/^--rsh=/.test(arg)) through(arg.slice('--rsh='.length))
      else if (arg === '--rsh' || /^-e/.test(arg)) through(valueAt(n, '-e'))
    })
  }
  if (program === 'scp' || program === 'sftp') {
    args.forEach((arg, n) => {
      if (/^-S/.test(arg)) through(valueAt(n, '-S'))
    })
  }
  if (program === 'ssh' || program === 'scp' || program === 'sftp') {
    // Settings that run a command here, like -o ProxyCommand=…, -oLocalCommand=… or -o 'KnownHostsCommand …'.
    args.forEach((arg, n) => {
      const setting = /^-o./.test(arg) ? arg.slice(2) : arg === '-o' ? (args[n + 1] ?? '') : ''
      const match = /^\s*(ProxyCommand|LocalCommand|KnownHostsCommand)\s*[=\s]\s*(.*)$/is.exec(setting)
      if (match) commands.push(match[2] ?? '')
    })
  }
  return commands
}

/**
 * Programs that run a program or a line of their words, as the review of c8796fd found watchexec, entr, tmux and more
 * free with a push in them (B9): the options whose value is a line of sh, like -c of su or --exec of nodemon, and how the
 * rest of their words runs. `program`: a program with its words from one of them on, like chroot /srv git push or
 * taskset 1 git push; `line`: those words joined into a line of sh, like watch -n 1 'git push' or entr -s '…'; `each`:
 * each a line of its own, like the commands of hyperfine.
 */
const RUNS_WORDS: Record<string, { lines?: string[]; rest?: 'program' | 'line' | 'each' }> = {
  rg: { lines: ['--pre'] },
  nodemon: { lines: ['-x', '--exec'] },
  zip: { lines: ['-TT', '--unzip-command'] },
  hyperfine: {
    lines: ['-s', '--setup', '-p', '--prepare', '-c', '--cleanup', '--conclude', '--reference'],
    rest: 'each',
  },
  watchexec: { lines: ['--shell'], rest: 'line' },
  entr: { rest: 'line' },
  watch: { rest: 'line' },
  screen: { rest: 'line' },
  script: { lines: ['-c', '--command'], rest: 'line' },
  tmux: { lines: ['-c'], rest: 'line' },
  parallel: { rest: 'line' },
  sem: { rest: 'line' },
  su: { lines: ['-c', '--command', '--session-command'] },
  runuser: { lines: ['-c', '--command', '--session-command'], rest: 'program' },
  sg: { lines: ['-c'], rest: 'line' },
  expect: { lines: ['-c'] },
  ...Object.fromEntries(
    `xvfb-run pkexec firejail chroot nsenter unshare systemd-run taskset chrt numactl prlimit setpriv strace ltrace
    valgrind rlwrap proxychains proxychains4 torsocks tsocks fakeroot faketime dbus-run-session ssh-agent catchsegv
    gdb lldb perf trickle cpulimit chpst setsid-wrapper retry`
      .split(/\s+/)
      .map((program) => [program, { rest: 'program' as const }]),
  ),
}

/** The keys that tmux send-keys types besides text, like Enter: no words of a line. */
const TMUX_KEYS = /^(Enter|C-m|C-j|KPEnter|Escape|Tab|Space|BSpace|C-[a-z])$/

/** At most so many words where what a program of `RUNS_WORDS` runs may start: past them, one that Vecdo cannot read. */
const MAX_STARTS = 8

/**
 * The lines that a program of `RUNS_WORDS`, or fd -x and -X, runs, each a line of sh: '$TOOL', which Vecdo cannot read,
 * for one that it cannot tell, like past `MAX_STARTS` words.
 */
function toolLines(program: string, args: string[]): string[] {
  if (program === 'fd' || program === 'fdfind') return fdLines(args)
  if (program === 'parallel') return parallelLines(args)
  const tool = RUNS_WORDS[program]
  if (!tool) return []
  const lines: string[] = []
  const valued = tool.lines ?? []
  // The words, up to ::: of parallel, whose values are its arguments, and the values of the options of lines.
  const words: string[] = []
  for (let n = 0; n < args.length; n++) {
    const arg = args[n] ?? ''
    if (arg === ':::' || arg === '::::' || arg === ':::+' || arg === '::::+') break
    const long = valued.find((option) => option.startsWith('--') && arg.startsWith(`${option}=`))
    if (long) {
      lines.push(arg.slice(long.length + 1))
      continue
    }
    if (valued.includes(arg)) {
      lines.push(args[++n] ?? '')
      continue
    }
    // Like -cLINE of su, or -x'…' of nodemon.
    const short = valued.find((option) => /^-[a-zA-Z]$/.test(option) && arg.startsWith(option) && arg.length > 2)
    if (short && !arg.startsWith('--')) {
      lines.push(arg.slice(2))
      continue
    }
    words.push(arg)
  }
  // tmux runs commands one after the other, after ; words, and send-keys types its words.
  const segments = program === 'tmux' ? splitWords(words, ';') : [words]
  for (const segment of segments) {
    const own = program === 'tmux' ? segment.filter((word) => !TMUX_KEYS.test(word)) : segment
    if (tool.rest === 'each') {
      lines.push(...own.filter((word) => !word.startsWith('-')))
      continue
    }
    if (tool.rest === undefined) continue
    // From each word that is no option on: the one where the program or line starts is among them.
    const starts = own.flatMap((word, n) => (word.startsWith('-') ? [] : [n]))
    for (const start of starts.slice(0, MAX_STARTS)) {
      const rest = own.slice(start)
      lines.push(tool.rest === 'line' ? rest.join(' ') : wordsShown(rest))
    }
    if (starts.length > MAX_STARTS) lines.push('$TOOL')
  }
  return lines.filter((line) => line.trim() !== '')
}

/** The separators of GNU parallel before its arguments: ::: the words themselves, :::: the lines of files. */
const PARALLEL_SOURCES = /^(:::|::::|:::\+|::::\+)$/

/** The options of GNU parallel that take the next word as their value. */
const PARALLEL_VALUES = new Set(
  `-j --jobs -P --max-procs -S --sshlogin --sshloginfile --slf -I -N -n --max-args -L --max-lines -l -d --delimiter -E
  --eof --colsep -C --delay --timeout --joblog --results --res --tmpdir --tempdir --env --retries --halt --memfree --load
  --basefile --bf --return --workdir --wd --tagstring --tag-string -s --max-chars --block --block-size --rpl --nice
  --header --arg-sep --arg-file-sep --resume-failed-from --ssh --sqlmaster --sqlworker --sqlandworker --profile -J
  --termseq --limit --shuf-seed --tmux-pane`.split(/\s+/),
)

/** At most so many lines of the arguments of ::: that GNU parallel runs: past them, one that Vecdo cannot read. */
const MAX_PARALLEL_LINES = 32

/**
 * The lines that GNU parallel runs, each a line of sh, as the freedom fixes A3 found parallel ::: 'git push --force'
 * judged as nothing: the command with each argument of ::: in place of {} or after it, or each argument itself when no
 * command comes before ::: (and, as an option may take a word, also when one may). Arguments that it reads from a file
 * or from its input are not known: with no command, what it runs is '$TOOL', which Vecdo cannot read.
 */
function parallelLines(args: string[]): string[] {
  const first = args.findIndex((arg) => PARALLEL_SOURCES.test(arg))
  const before = first < 0 ? args : args.slice(0, first)
  const groups: { files: boolean; words: string[] }[] = []
  for (let n = first; n >= 0 && n < args.length; ) {
    let end = n + 1
    while (end < args.length && !PARALLEL_SOURCES.test(args[end] ?? '')) end++
    groups.push({ files: (args[n] ?? '').startsWith('::::'), words: args.slice(n + 1, end) })
    n = end
  }
  // Where the command starts by the options that GNU parallel knows, and each word that may start it besides.
  let command = 0
  let fromFile = groups.some((group) => group.files)
  let info = false
  while (command < before.length) {
    const word = before[command] ?? ''
    if (!word.startsWith('-') || word === '-') break
    if (word === '--') {
      command++
      break
    }
    if (/^(-a|--arg-file|-a.+|--arg-file=.*|--pipepart|--pipe-part)$/.test(word)) fromFile = true
    if (
      /^(--version|--help|-h|--citation|--bibtex|--number-of-\w+|--max-line-length-allowed|--minversion|--show-limits)\b/.test(
        word,
      )
    )
      info = true
    command += PARALLEL_VALUES.has(word) || word === '-a' || word === '--arg-file' ? 2 : 1
  }
  if (info && groups.length === 0) return []
  const starts = [...new Set([command, ...before.flatMap((word, n) => (word.startsWith('-') ? [] : [n]))])].filter(
    (start) => start < before.length,
  )
  const commands = starts.slice(0, MAX_STARTS).map((start) => before.slice(start).join(' '))
  if (starts.length > MAX_STARTS) commands.push('$TOOL')
  const known = groups.length > 0 && !fromFile
  // Without a command, what it runs is the arguments, or the lines of its input or of a file.
  if (command >= before.length && !known) return [...commands, '$TOOL']
  // Each way to take one argument of each group, each joined as it is and quoted, as which of them a version of
  // parallel runs differs.
  let ways: string[][] = [[]]
  for (const { words } of known ? groups : []) {
    ways = ways.flatMap((way) => words.map((word) => [...way, word]))
    if (ways.length > MAX_PARALLEL_LINES) return [...commands, '$TOOL']
  }
  if (!known) return commands
  const lines: string[] = []
  for (const way of ways) {
    for (const taken of [way, way.map((word) => (plainWord(word) ? word : quoted(word)))]) {
      // The arguments alone, also where an option may have taken the word that seems to start the command, like
      // -j 2 ::: '…'.
      lines.push(taken.join(' '))
      for (const line of commands)
        lines.push(
          /\{[^{}\s]*\}/.test(line)
            ? line.replace(/\{(\d+)?[^{}\s]*\}/g, (_, at?: string) =>
                at === undefined ? taken.join(' ') : (taken[Number(at) - 1] ?? ''),
              )
            : `${line} ${taken.join(' ')}`,
        )
    }
  }
  return [...new Set(lines)].filter((line) => line.trim() !== '')
}

/**
 * What trap runs later, at a signal or when the shell ends, as a line of sh, as the freedom fixes A3 found
 * trap 'git push --force' EXIT judged as nothing: not trap - or '' of a signal, which reset or ignore it, nor trap -p.
 */
function trapLines(args: string[]): string[] {
  const rest = args[0] === '--' ? args.slice(1) : args
  const [action = ''] = rest
  if (rest.length < 2 || /^-[lpP]+$/.test(action) || action === '-' || /^\d+$/.test(action)) return []
  return action.trim() === '' ? [] : [action]
}

/** Whether a call gets input, through a pipe, from a file or as text, like the commands of ex < x.vim. */
function fedByInput(call: Call): boolean {
  return call.piped === true || call.stdin !== '' || (call.inputs?.length ?? 0) > 0
}

/** The editors of the vi family, which run what their ex commands say, like vim -c '!…'. */
const VI = /^(vim|vi|nvim|ex|view|gvim|mvim|vimdiff|rvim|rview|evim|nvi|vile|elvis)$/
const AWK = /^(awk|gawk|mawk|nawk|busybox-awk)$/

/**
 * The lines that code given to vi, sed and awk runs, as the review of c8796fd found vim -es -c '!…', sed '1e …' and
 * awk 'BEGIN{system("…")}' free, also for reviewers (B9): the text after ! of an ex command, of e of sed or of a
 * substitution with e, and the strings of awk where it runs commands, with $CODE for what Vecdo cannot tell. `unread`:
 * the code may run commands that Vecdo cannot read, like a script of -S or -f, or input of ex: refused for reviewers,
 * like python -c.
 */
function codeLines(program: string, args: string[], fed: boolean): Code {
  // Once for the same words, as each sed of a long loop read its code again, as the review of 9b42fc4 found.
  return once(`code lines ${program} ${fed}`, args.join('\0'), () => codeLinesOf(program, args, fed))
}

/**
 * The lines that code runs, see `codeLines`. `files`: the scripts of sed -f and awk -f, which `codeOf` reads where the
 * call runs, and `includes` those of gawk -i, which may be libraries of the system; `source`: the code of awk in the line
 * besides them, which awk joins to theirs.
 */
interface Code {
  lines: string[]
  unread: boolean
  files?: string[]
  includes?: string[]
  source?: string
}

function codeLinesOf(program: string, args: string[], fed: boolean): Code {
  const lines: string[] = []
  if (VI.test(program)) {
    const commands: string[] = []
    let unread = false
    for (let n = 0; n < args.length; n++) {
      const arg = args[n] ?? ''
      if (arg === '-c' || arg === '--cmd') commands.push(args[++n] ?? '')
      else if (/^\+./.test(arg)) commands.push(arg.slice(1))
      else if (/^-[Ssu]$/.test(arg)) {
        unread = true
        n++
      } else if (/^-[a-zA-Z]*[es]/.test(arg) && !arg.startsWith('--') && fed) unread = true
    }
    if (program === 'ex' && fed) unread = true
    for (const command of commands) {
      // !…, :!…, r !…, w !…, silent !… and a range with !, not :q! or :set nu!.
      const bang = /(?:^|[|:\s%.,\d$]|\br(?:ead)?|\bw(?:rite)?)!(.+)$/s.exec(command)
      if (bang?.[1]?.trim()) lines.push(bang[1])
      if (
        /\b(system|systemlist|job_start|jobstart|termopen|term_start|terminal|ter|py\w*|lua\w*|perl\w*|ruby\w*|tcl\w*|mz\w*|so|source|ru|runtime|exe|execute|call|norm|normal)\b/.test(
          command,
        )
      ) {
        unread = true
        // Its strings, as for awk, like system("…").
        for (const [, , text = ''] of command.matchAll(/(["'])((?:\\.|(?!\1).)*)\1/g)) if (text.trim()) lines.push(text)
      }
    }
    return { lines, unread }
  }
  if (program === 'sed' || program === 'gsed') {
    const { codes, files } = codeOfSed(args)
    lines.push(...codes.flatMap(ranBySed))
    const read = files.length > 0
    return { lines, unread: read || lines.some((line) => line.includes('$CODE')), ...(read ? { files } : {}) }
  }
  if (AWK.test(program)) {
    let code: string | undefined
    let unread = false
    const files: string[] = []
    const includes: string[] = []
    for (let n = 0; n < args.length; n++) {
      const arg = args[n] ?? ''
      const [option = '', joined] = arg.split(/=(.*)/s, 2)
      if (/^(-f|-E|--file|--exec)$/.test(option)) files.push(joined ?? args[++n] ?? '')
      else if (/^(-i|--include)$/.test(option)) includes.push(joined ?? args[++n] ?? '')
      else if (/^(-l|--load)$/.test(option)) {
        unread = true
        if (joined === undefined) n++
      } else if (option === '-e' || option === '--source') {
        code = `${code ?? ''}\n${joined ?? args[++n] ?? ''}`
      } else if (/^(-F|-v|--field-separator|--assign)$/.test(option)) {
        if (joined === undefined) n++
      } else if (/^-[Fv]./.test(arg)) {
        // -F, and -vname=value
      } else if (/^-[fE]./.test(arg)) files.push(arg.slice(2))
      // And the joined ones, like -fpush.awk, -iinc or -e'BEGIN {…}', as the freedom fixes A4 found.
      else if (/^-i./.test(arg)) includes.push(arg.slice(2))
      else if (/^-l./.test(arg)) unread = true
      else if (/^-e./.test(arg)) code = `${code ?? ''}\n${arg.slice(2)}`
      else if (!arg.startsWith('-') && code === undefined && !unread && files.length === 0 && includes.length === 0)
        code = arg
      else if (arg === '--') continue
    }
    const read = files.length > 0 || includes.length > 0
    const own = code === undefined ? { lines, unread: false } : awkLines(code)
    return { ...own, unread: unread || read || own.unread, ...(read ? { files, includes, source: code ?? '' } : {}) }
  }
  return { lines, unread: false }
}

/** What code of awk runs, see `codeLines`. */
function awkLines(code: string): { lines: string[]; unread: boolean } {
  const lines: string[] = []
  // Without its strings and regular expressions, whether it runs commands: system(), or a pipe into or out of one.
  const bare = code.replace(/"(?:\\.|[^"\\])*"/g, '""').replace(/\/(?:\\.|[^/\\\n])+\//g, '//')
  if (!/\bsystem\s*\(|\|(?!\|)/.test(bare.replace(/\|\|/g, ''))) return { lines, unread: false }
  // Its strings, as lines of their own: the commands are among them, with $CODE for what joins them.
  // A string that ends in a space is joined to more, like "rm " $1.
  for (const [, text = ''] of code.matchAll(/"((?:\\.|[^"\\])*)"/g)) {
    const line = text.replace(/\\(.)/g, '$1')
    if (line.trim() !== '') lines.push(line, ...(/\s$/.test(line) ? [`${line}$CODE`] : []))
  }
  // Only strings as commands, like print | "sort -n" or "date" | getline, which the lines judge; else what runs may be
  // any, like system($0).
  const pipes = [...bare.matchAll(/\|&?/g)].map(({ index = 0 }) => index)
  const literal =
    !/\bsystem\s*\((?!\s*""\s*\))/.test(bare) &&
    pipes.every((at) => /""\s*$/.test(bare.slice(0, at)) || /^\|&?\s*""/.test(bare.slice(at)))
  return { lines: lines.length > 0 ? lines : ['$CODE'], unread: !literal }
}

/**
 * The lines that code given to vi, sed and awk runs, see `codeLines`, with the code of the files that sed -f and awk -f
 * read where the call runs: what the line writes to them, or else what is on the disk, and $CODE for one that Vecdo
 * cannot read first, as the freedom fixes A4 found awk -f push.awk free. One of gawk -i that is not there is a library
 * of the system, like inplace.
 */
function codeOf(program: string, args: string[], fed: boolean, at: Place): string[] {
  const code = codeLines(program, args, fed)
  const { files = [], includes = [], source = '' } = code
  if (files.length === 0 && includes.length === 0) return code.lines
  const texts: string[] = []
  for (const file of files) texts.push(scriptFile(file, at) ?? '$CODE')
  for (const name of includes) {
    // gawk looks for the file as it is named, and else with .awk.
    const named = [name, ...(/\.awk$/.test(name) ? [] : [`${name}.awk`])]
    const found = named.find((each) => {
      const path = /[$`]/.test(each) ? '' : placeOf(each, at)
      return path === '' || writtenText(path) !== undefined || existsSync(path)
    })
    if (found !== undefined) texts.push(scriptFile(found, at) ?? '$CODE')
  }
  if (texts.includes('$CODE')) return [...code.lines, '$CODE']
  return program === 'sed' || program === 'gsed'
    ? [...code.lines, ...texts.flatMap(ranBySed)]
    : awkLines([...texts, source].join('\n')).lines
}

/**
 * What a job that runs later runs, as the review of c8796fd found crontab, at and launchctl free with Full access (S5):
 * each line in the folder where it runs, by the decision of the owner judged like a line that runs now, as it runs
 * outside the data guard. `unread`: what it runs cannot be read, like a binary plist or crontab -e. `deletes`: it
 * deletes the jobs of cron, like crontab -r, or one of the Task Scheduler of Windows.
 */
interface Jobs {
  /** `alias`: it runs only when somebody writes the alias. */
  lines: { line: string; dialect: Dialect; folder: string; alias?: true }[]
  unread: boolean
  deletes: boolean
}

/** Variables by whose values a shell or program that starts later runs other code, see `hiddenLines`, `LOADS_CODE`. */
const RUNS_BY_VALUE =
  /^(BASH_ENV|ENV|ZDOTDIR|PROMPT_COMMAND|PS[0-4]|SHELL|PATH|NODE_OPTIONS|LD_\w+|DYLD_\w+|PERL5OPT|PERL5LIB|RUBYOPT|RUBYLIB|PYTHONSTARTUP|PYTHONPATH|JAVA_TOOL_OPTIONS|_JAVA_OPTIONS|JDK_JAVA_OPTIONS)$/

/**
 * What a call schedules to run later, by cron, at, launchd, systemd or the Task Scheduler of Windows. `null` when it
 * schedules nothing, like crontab -l or launchctl list.
 */
function scheduled(program: string, args: string[], call: Call, at: Place, dialect: Dialect): Jobs | null {
  const none: Jobs = { lines: [], unread: false, deletes: false }
  const unread: Jobs = { ...none, unread: true }
  const home = homedir()
  const sh = (lines: string[], folder: string): Jobs => ({
    ...none,
    lines: lines.filter((line) => line.trim() !== '').map((line) => ({ line, dialect: 'sh' as const, folder })),
  })
  if (program === 'crontab') {
    let file: string | undefined
    let flags = ''
    for (let n = 0; n < args.length; n++) {
      const arg = args[n] ?? ''
      if (arg === '-u') n++
      else if (/^-[a-zA-Z]+$/.test(arg)) flags += arg.slice(1)
      else file ??= arg
    }
    if (/[lTV]/.test(flags)) return null
    if (flags.includes('r')) return { ...none, deletes: true }
    if (flags.includes('e')) return unread
    const { text, keeps } =
      file === undefined || file === '-'
        ? crontabInput(call, at, dialect)
        : { text: scriptFile(file, at), keeps: false }
    if (text === null) return unread
    // cron runs the jobs with sh in the home folder.
    const jobs = cronLines(text)
    if (jobs === null) return unread
    // A crontab without jobs deletes those that are there, like printf '' | crontab - or crontab /dev/null, unless what
    // it gets keeps them, like (crontab -l | grep -v backup) | crontab -.
    if (jobs.length === 0 && !keeps) return { ...none, deletes: true }
    return sh(jobs, home)
  }
  if (program === 'at' || program === 'batch') {
    // Two words of a text, like "at once", are no time that it knows.
    if (program === 'at' && /^[a-z]/i.test(args[0] ?? '') && !TIMES_OF_AT.has((args[0] ?? '').slice(0, 3))) return null
    let file: string | undefined
    for (let n = 0; n < args.length; n++) {
      const arg = args[n] ?? ''
      if (arg === '-f') file = args[++n]
      else if (/^-f./.test(arg)) file = arg.slice(2)
      else if (/^-[qt]$/.test(arg)) n++
      else if (program === 'at' && /^-[a-zA-Z]*[lrdcV]/.test(arg)) return null
    }
    const text = file === undefined ? inputOf(call, dialect, at) : scriptFile(file, at)
    // at runs the job with sh in the folder where it was given.
    return text === null ? unread : sh([text], at.folder)
  }
  if (program === 'launchctl') {
    const [verb = '', ...rest] = args
    if (verb === 'load' || verb === 'bootstrap') {
      const paths: string[] = []
      for (let n = 0; n < rest.length; n++) {
        const arg = rest[n] ?? ''
        if (arg === '-S' || arg === '-D') n++
        else if (!arg.startsWith('-')) paths.push(arg)
      }
      const jobs: Jobs = { ...none, lines: [] }
      for (const file of verb === 'bootstrap' ? paths.slice(1) : paths) {
        const job = /[$`*?[]/.test(file) ? null : launchdJob(scriptText(placeOf(file, at)))
        if (job === null) return unread
        jobs.lines.push(...sh([job.line], job.folder ?? '/').lines)
      }
      return jobs
    }
    if (verb === 'submit') {
      const dash = rest.indexOf('--')
      const program = rest[rest.indexOf('-p') + 1]
      if (dash < 0) return unread
      const words = rest.slice(dash + 1)
      return sh([wordsShown(rest.includes('-p') && program !== undefined ? [program, ...words.slice(1)] : words)], '/')
    }
    if (verb === 'asuser' || verb === 'bsexec') return sh([wordsShown(rest.slice(1))], at.folder)
    // What all the programs that launchd starts from now on get, like DYLD_INSERT_LIBRARIES or the PATH of launchctl
    // config user path.
    if (verb === 'setenv') return rest.some((name, n) => n % 2 === 0 && RUNS_BY_VALUE.test(name)) ? unread : null
    if (verb === 'config') return unread
    return null
  }
  if (program === 'systemctl') {
    const user = args.includes('--user')
    const [verb = '', ...units] = args.filter((arg) => !arg.startsWith('-'))
    if (verb === 'edit') return unread
    if (verb === 'set-environment')
      return units.some((unit) => RUNS_BY_VALUE.test(unit.split('=')[0] ?? '')) ? unread : null
    const files =
      verb === 'link'
        ? units.map((unit) => placeOf(unit, at))
        : /^(start|restart|try-restart|reload|reload-or-restart|try-reload-or-restart|condrestart|force-reload|enable|reenable)$/.test(
              verb,
            )
          ? units.flatMap((unit) => unitFiles(unit, user) ?? [null])
          : null
    if (files === null) return null
    const jobs: Jobs = { ...none, lines: [] }
    for (const file of files) {
      const unit = file === null ? null : unitLines(scriptText(file))
      if (unit === null) return unread
      jobs.lines.push(...sh(unit, user ? home : '/').lines)
    }
    return jobs
  }
  if (program === 'unregister-scheduledtask') return { ...none, deletes: true }
  if (program === 'schtasks') {
    const option = (name: string) => args.findIndex((arg) => new RegExp(`^[/-]${name}$`, 'i').test(arg))
    if (option('delete') >= 0) return { ...none, deletes: true }
    if (option('create') < 0 && option('change') < 0) return null
    if (option('xml') >= 0) return unread
    const line = args[option('tr') + 1]
    return option('tr') < 0 || line === undefined ? none : { ...none, lines: [{ line, dialect: 'cmd', folder: home }] }
  }
  // The actions of a task of PowerShell are objects that Vecdo does not follow.
  if (/^(register-scheduledtask|set-scheduledtask|register-scheduledjob)$/.test(program)) return unread
  return autostartWrites(call, at, program)
}

/** Where a job that is written there starts by itself, at the next login or start, of launchd and systemd (S5). */
function autostartFolders(): { folder: string; kind: 'launchd' | 'systemd' }[] {
  const home = homedir()
  return [
    { folder: join(home, 'Library/LaunchAgents'), kind: 'launchd' },
    { folder: '/Library/LaunchAgents', kind: 'launchd' },
    { folder: '/Library/LaunchDaemons', kind: 'launchd' },
    { folder: join(process.env.XDG_CONFIG_HOME ?? join(home, '.config'), 'systemd/user'), kind: 'systemd' },
    { folder: '/etc/systemd/system', kind: 'systemd' },
  ]
}

/**
 * What a call writes where launchd or systemd start it by themselves, like cat > ~/Library/LaunchAgents/x.plist: the
 * job of its text, or `unread` when Vecdo cannot tell it, like cp x.plist ~/Library/LaunchAgents/. `null` when it
 * writes none there.
 */
function autostartWrites(call: Call, at: Place, program: string): Jobs | null {
  const args = call.words.slice(1)
  // What only reads or deletes them, like plutil -p, defaults read or rm.
  const reads =
    (program === 'plutil' && !args.some((arg) => /^-(convert|insert|replace|remove|create|o)$/.test(arg))) ||
    (program === 'defaults' && /^(read|read-type|export|domains|find)$/.test(args[0] ?? '')) ||
    /^(rm|unlink|rmdir|trash|srm)$/.test(program)
  if ((KEEPS_FILES.has(program) || reads) && !(call.outputs?.length ?? 0)) return null
  const words = [...args, ...(call.outputs ?? [])].filter((word) => !word.startsWith('-'))
  const copies = /^(cp|mv|ln|install|rsync|ditto|gcp|gmv|scp)$/.test(program)
  // What a copy of one file writes: the text of that file.
  const sources = args.filter((word) => !word.startsWith('-'))
  const copied = copies && sources.length === 2 && !/[$`*?[{]/.test(sources[0] ?? '') ? sources[0] : undefined
  let jobs: Jobs | null = null
  const add = (job: Jobs['lines'][number] | null) => {
    jobs ??= { lines: [], unread: false, deletes: false }
    if (job === null) jobs.unread = true
    else jobs.lines.push(job)
  }
  // Each place once for all the folders, and none again for the same words in the same place, as each call of a long
  // line looked again for each, as the review of 9b42fc4 found.
  const none = judging?.autostart
  let quiet = none?.get(at)
  if (none && !quiet) {
    quiet = new Set()
    none.set(at, quiet)
  }
  const key = `${program}\0${call.words.join('\0')}\0${(call.outputs ?? []).join('\0')}`
  if (quiet?.has(key)) return null
  const places = words.map((word) => placeOf(word, at))
  const wholes = places.map((path) => `${real(path)}${sep}`)
  const folders = once('autostart folders', '', () =>
    autostartFolders().map((each) => ({
      ...each,
      parents: [each.folder, real(each.folder)].map((one) => `${one}${sep}`),
    })),
  )
  // Whether a word names a place there, whose writes depend on the other calls of the line.
  let there = false
  for (const { folder, kind, parents } of folders) {
    // The files that the call may write there, also by a copy into the folder, like cp x.plist ~/Library/LaunchAgents/.
    const paths = new Set<string>()
    for (const [n, word] of words.entries()) {
      const path = places[n] ?? ''
      if (path === folder && copies)
        for (const other of words.filter((one) => one !== word)) {
          if (/[$`*?[{]/.test(other)) add(null)
          else paths.add(join(folder, basename(other)))
        }
      else if (parents.some((parent) => wholes[n]?.startsWith(parent)) && path !== folder) {
        if (/[$`*?[{]/.test(word) && !KEEPS_FILES.has(program)) add(null)
        else paths.add(path)
      }
    }
    if (paths.size > 0) there = true
    for (const path of paths) {
      const write = writeOf({ call, at }, path)
      if (write === undefined) continue
      const text = write.append
        ? null
        : write.text === null && copied !== undefined
          ? scriptText(placeOf(copied, at))
          : write.text
      if (kind === 'launchd') {
        const job = launchdJob(text)
        add(job === null ? null : { line: job.line, dialect: 'sh', folder: job.folder ?? '/' })
      } else {
        const lines = unitLines(text)
        if (lines === null) add(null)
        for (const line of lines ?? []) add({ line, dialect: 'sh', folder: homedir() })
      }
    }
  }
  if (!there && jobs === null) quiet?.add(key)
  return jobs
}

/**
 * What runs later in a terminal of the user, outside the data guard, by what a call keeps for it: what it writes to a
 * startup file of a shell, like echo '…' >> ~/.zshrc, and an alias of gh, as the freedom fixes A4 found both free with
 * Full access. Each a line in the home folder, judged like a job (S5), with `unread` for what Vecdo cannot read first.
 * On Windows also what `windowsStarts` finds. `null` when it keeps nothing for later, like cat ~/.zshrc or gh alias list.
 */
function runsLater(program: string, args: string[], call: Call, at: Place, dialect: Dialect): Jobs | null {
  if (program === 'gh') return ghAliases(args, call, at)
  const own = dialect === 'sh' ? startupWrites(call, at, program) : null
  const windows = windowsStarts(program, args, call, at)
  if (own === null || windows === null) return own ?? windows
  return { lines: [...own.lines, ...windows.lines], unread: own.unread || windows.unread, deletes: false }
}

/**
 * What a call keeps on Windows that starts later by itself, see `keptForLater`: in the profile of PowerShell, like
 * Add-Content $PROFILE, a startup file of a shell of Git, the folder Startup, the registry or a service, which were all
 * free in PowerShell and cmd while echo … >> ~/.zshrc was judged, as the comparison of the two found.
 */
function windowsStarts(program: string, args: string[], call: Call, at: Place): Jobs | null {
  let jobs: Jobs | null = null
  const add = (line: string | null, dialect: Dialect) => {
    jobs ??= { lines: [], unread: false, deletes: false }
    if (line === null) jobs.unread = true
    else
      for (const [n, each] of [line, ...(dialect === 'sh' ? aliasLines(line) : [])].entries())
        if (each.trim() !== '')
          jobs.lines.push({ line: each, dialect, folder: homedir(), ...(n > 0 ? { alias: true } : {}) })
  }
  // Where a name alone lies, as far as Vecdo can tell.
  const where = at.unsure ? at.line : at.folder
  for (const kept of keptForLater(program.toLowerCase(), args, call.outputs ?? [], at.dialect, where)) {
    if ('line' in kept) add(kept.line === null ? null : asWritten(kept.line, call, at), 'cmd')
    else if (kept.file.startsWith(REGISTERED)) {
      const text = textKept(kept.text, call, at)
      if (text === null || registersStart(text)) add(null, 'cmd')
    } else {
      const language = startsHere(kept.file, at)
      if (language !== undefined) add(language === null ? null : textKept(kept.text, call, at), language ?? 'cmd')
    }
  }
  return jobs
}

/** The language of a file that starts by its place, see `startsByPlace`, but not of one in a folder of the task. */
function startsHere(word: string, at: Place): Dialect | null | undefined {
  const file = word.replace(/^%(?:USERPROFILE|HOME)%(?=[\\/]|$)/i, '~')
  const known = !/[$`%]/.test(file)
  const path = known ? placeOf(file, at) : undefined
  // A name alone counts by the folder of the line, or by what the line says where Vecdo cannot tell that folder.
  const alone = !/^([\\/~$%]|[a-z]:)/i.test(file)
  const said = alone && at.unsure === true ? startsSomewhere(file, at.line ?? '') : undefined
  const byFolder = alone && path !== undefined ? startsByPlace(path) : undefined
  const language = [startsByPlace(file), byFolder, said].find((each) => each !== undefined)
  if (language !== undefined) {
    const inTask = path !== undefined && !at.unsure && at.workspace.some((folder) => isInside(path, folder))
    return inTask ? undefined : language
  }
  // Those of sh are found by `startupWrites` in sh itself.
  if (at.dialect === 'sh' || !STARTUP_NAME.test(file)) return undefined
  if (!known) return null
  return isStartupFile(placeOf(file, at)) ? 'sh' : undefined
}

/** The text that a call keeps for later, see `Written`: `null` when Vecdo cannot tell it. */
function textKept(text: Written, call: Call, at: Place): string | null {
  if (text === null) return null
  if (typeof text === 'string') return asWritten(text, call, at)
  if (text.from === 'file') return /[$`%*?[{]/.test(text.file) ? null : scriptFile(text.file, at)
  if (at.dialect === 'sh') {
    const own = withTextWords({ ...call, words: ownWords(call).own }, at)
    return asText(text.from === 'prints' ? literalOf(own, 'sh', at) : inputOf(own, 'sh', at))
  }
  const from = text.from === 'prints' ? { ...call, words: ownWords(call).own } : call.producer
  if (from === undefined) return call.stdin === '' ? (call.piped ? null : '') : asWritten(call.stdin, call, at)
  const [name = '', ...words] = from.words
  const program = nameOfProgram(name, at.dialect)
  if (at.dialect === 'cmd') return program === 'echo' ? asWritten(words.join(' '), from, at) : null
  if (!/^(echo|write|write-output)$/.test(program)) return null
  const lines = words.map((word) => asWritten(word, from, at))
  return lines.includes(null) ? null : lines.join('\n')
}

/**
 * A text as the line has it, `null` where a variable or a command in it is only known when the line runs. In PowerShell
 * what stands in '…' or @'…'@ is text to its last letter, also a $, as in 'Set-Alias ll $x': only where the line has it
 * nowhere else.
 */
function asWritten(text: string, call: Call, at: Place): string | null {
  if (at.dialect === 'cmd') return /[%!]/.test(text) ? null : text
  if (!/[$`]|\(\)|\{\}/.test(text)) return text
  if (at.dialect === 'sh') return call.literal?.get(text) === true ? text : null
  const line = (at.line ?? '').replaceAll('\r\n', '\n')
  const count = (part: string) => line.split(part).length - 1
  const quoted = `'${text.replaceAll("'", "''")}'`
  const here = `@'\n${text}\n'@`
  const [inQuotes, inHere] = [count(quoted), count(here)]
  return inQuotes + inHere > 0 && count(text) <= inQuotes + inHere ? text : null
}

/** security find-certificate of the certificates that every Mac has, and no other keychain, which has names of people. */
function readsRootCertificates([verb, ...args]: readonly string[]): boolean {
  const keychains = args.filter((arg, n) => !arg.startsWith('-') && !/^-[ce]$/.test(args[n - 1] ?? ''))
  return (
    verb === 'find-certificate' &&
    args.every((arg) => !arg.startsWith('-') || /^-[aceZpm]$/.test(arg)) &&
    keychains.length === 1 &&
    keychains[0] === ROOT_CERTIFICATES
  )
}

/** The names of the startup files of the shells of the user, see `startupFiles`. */
const STARTUP_NAME =
  /(^|[\\/])(\.(zshenv|zprofile|zshrc|zlogin|zlogout|bashrc|bash_profile|bash_login|bash_logout|profile|kshrc|mkshrc|cshrc|tcshrc|login|logout)|[^\\/]*\.fish)$/
/** A word that may name one, as Vecdo cannot read its name, like ~/.z*rc or "$HOME/$F", but not ~/.cargo*. */
const mayBeStartup = (word: string): boolean =>
  /^(~|\$HOME|\$\{HOME\})[\\/]([^\\/]*|\.config[\\/]fish[\\/].*)[$`*?[{]/.test(word) &&
  (/[$`{]|\.\./.test(word.replace(/^\$(?:HOME|\{HOME\})/, '')) ||
    IN_HOME.some((name) => name.startsWith(/^[^\\/]*[\\/]([^\\/*?[]*)/.exec(word)?.[1] ?? '')))
/** What the startup files are called in the home folder, and the folder of those of fish. */
const IN_HOME =
  `.zshenv .zprofile .zshrc .zlogin .zlogout .bashrc .bash_profile .bash_login .bash_logout .profile .kshrc
  .mkshrc .cshrc .tcshrc .login .logout .config`.split(/\s+/)
/** The folder of zsh in a word, like $ZDOTDIR/.zshrc or ${ZDOTDIR:-$HOME}/.zshrc, see `withZdotdir`. */
const ZDOTDIR_WORD = /^(?:\$ZDOTDIR|\$\{ZDOTDIR\}|\$\{ZDOTDIR:?-([^}]*)\})(?=[\\/]|$)/

/**
 * A word with the folder of zsh as zsh finds it, as the review of #267 found $ZDOTDIR/.zshrc and the
 * ${ZDOTDIR:-$HOME}/.zshrc of the docs of oh-my-zsh free: ZDOTDIR, or else what comes after :-, or else the home folder.
 */
function withZdotdir(word: string): string {
  const found = ZDOTDIR_WORD.exec(word)
  if (!found) return word
  return `${process.env.ZDOTDIR || found[1] || '~'}${word.slice(found[0].length)}`
}

/**
 * The startup files that each shell of the user runs when it starts or ends, in the home folder and in ZDOTDIR, and the
 * folders whose files fish runs: conf.d at each start, functions by their names. `linked`: those whose real path has
 * another name, like ~/dotfiles/bashrc of a ~/.bashrc that is a link to it.
 */
function startupFiles(): { files: Set<string>; folders: string[]; linked: Set<string> } {
  return once('startup files', '', () => {
    const home = homedir()
    const zsh = ['.zshenv', '.zprofile', '.zshrc', '.zlogin', '.zlogout']
    const others = ['.bashrc', '.bash_profile', '.bash_login', '.bash_logout', '.profile', '.kshrc', '.mkshrc']
    const csh = ['.cshrc', '.tcshrc', '.login', '.logout']
    const fish = join(process.env.XDG_CONFIG_HOME || join(home, '.config'), 'fish')
    const places = [
      ...[...zsh, ...others, ...csh].map((name) => join(home, name)),
      ...(process.env.ZDOTDIR ? zsh.map((name) => join(process.env.ZDOTDIR ?? home, name)) : []),
      join(fish, 'config.fish'),
    ]
    const folders = [join(fish, 'conf.d'), join(fish, 'functions')]
    const linked = new Set(places.map(real).filter((path) => !STARTUP_NAME.test(path)))
    return {
      files: new Set(places.flatMap((place) => [place, real(place)])),
      folders: [...new Set(folders.flatMap((folder) => [folder, real(folder)]))],
      linked,
    }
  })
}

/** Whether a path is a startup file of a shell of the user, see `startupFiles`. */
function isStartupFile(path: string): boolean {
  const { files, folders } = startupFiles()
  if (files.has(path) || files.has(real(path))) return true
  return /\.fish$/.test(path) && folders.some((folder) => [path, real(path)].some((one) => dirname(one) === folder))
}

/** The programs that copy into the folder of -t, like cp -t ~ dotfiles/.zshrc. */
const COPIES_INTO = /^(cp|mv|install|ln|gcp|gmv|ginstall|gln)$/

/**
 * What a call writes to a startup file of a shell, see `runsLater`: the text that it writes or adds, and the commands of
 * the aliases in it, which run when the user types their names. `null` when it writes none.
 */
function startupWrites(call: Call, at: Place, program: string): Jobs | null {
  const { args } = ownWords(call).ran
  const outputs = call.outputs ?? []
  // What only reads or deletes files writes only to the files of its redirects, like du -sh ~/* 2>/dev/null.
  const keeps = KEEPS_FILES.has(program) || /^(rm|unlink|rmdir|trash|srm)$/.test(program)
  const copies = COPIES.has(program)
  // The files of a copy, and where it puts them: the folder of -t, like cp -t ~ dotfiles/.zshrc, or its last word.
  const sources: string[] = []
  let target: string | undefined
  for (let n = 0; n < args.length; n++) {
    const word = args[n] ?? ''
    if (COPIES_INTO.test(program) && (word === '-t' || word === '--target-directory')) target = args[++n]
    else if (COPIES_INTO.test(program) && word.startsWith('--target-directory=')) target = word.slice(19)
    else if (COPIES_INTO.test(program) && /^-[a-zA-Z]*t$/.test(word)) target = args[++n]
    else if (!word.startsWith('-')) sources.push(word)
  }
  if (copies && target === undefined) target = sources.pop()
  // The value of an option, like --output=~/.zshrc of curl or of= of dd, which `writeOf` does not see written.
  const values = keeps
    ? []
    : args.flatMap((word) => {
        const value =
          /^--?[\w-]+=(.+)$/s.exec(word)?.[1] ?? (program === 'dd' ? /^of=(.+)$/s.exec(word)?.[1] : undefined)
        return value === undefined ? [] : [withZdotdir(value)]
      })
  // Where it writes, besides what it copies.
  const ends = [...(target === undefined ? [] : [target]), ...outputs].map(withZdotdir)
  const words = [...(keeps ? [] : sources.map(withZdotdir)), ...ends]
  const named = (word: string) => STARTUP_NAME.test(word) || mayBeStartup(word)
  // The real paths of the startup files, only for a call that writes to a file that is there, as only such a file can
  // be the one that a startup file links to, like ~/dotfiles/bashrc.
  const there = ends.some((end) => !/[$`]/.test(end) && !end.startsWith('/dev/') && exists(placeOf(end, at)))
  const linked = there ? startupFiles().linked : new Set<string>()
  if (!words.some(named) && !values.some(named) && linked.size === 0) return null
  let jobs: Jobs | null = null
  const add = (text: string | null) => {
    jobs ??= { lines: [], unread: false, deletes: false }
    if (text === null) jobs.unread = true
    else
      for (const [n, line] of [text, ...aliasLines(text)].entries())
        jobs.lines.push({ line, dialect: 'sh', folder: homedir(), ...(n > 0 ? { alias: true } : {}) })
  }
  // A startup file that a word names, `null` for one that Vecdo cannot tell, like ~/.z*rc or "$D/.zshrc".
  const startup = (word: string, end = false): string | null | undefined => {
    if (mayBeStartup(word)) return null
    if (STARTUP_NAME.test(word)) {
      const folder = word.replace(STARTUP_NAME, '').replace(/^(~|\$HOME|\$\{HOME\})(?=[\\/]|$)/, '')
      if (/[$`]/.test(folder)) return null
      const path = placeOf(word, at)
      return isStartupFile(path) ? path : undefined
    }
    // Where it writes, one whose real path has another name, like ~/dotfiles/bashrc, as the review of #267 found (2e).
    if (!end || linked.size === 0 || /[$`]/.test(word)) return undefined
    const path = placeOf(word, at)
    return linked.has(path) || linked.has(real(path)) ? path : undefined
  }
  // What a copy of one file writes, like cp dotfiles/ok.zshrc ~/.zshrc, and cat of one file, like
  // cat dotfiles/ok.zshrc >> ~/.zshrc: the text of that file.
  const one = sources.length === 1 && !/[$`*?[{]/.test(sources[0] ?? '') ? sources[0] : undefined
  const copied =
    (copies && one) ||
    (program === 'cat' && one && args.every((arg) => !arg.startsWith('-') || arg === '--') ? one : undefined)
  // A call whose program is the file of its redirect, like ( echo … ) >> ~/.zshrc, writes what the group prints (2d).
  const grouped = outputs.includes(call.words[0] ?? '')
  const paths = new Set<string>()
  for (const word of words) {
    const path = startup(word, ends.includes(word))
    if (path === null) add(null)
    else if (path !== undefined) paths.add(path)
    // A copy into the folder of one, like cp dotfiles/.zshrc ~ or cp -t ~ dotfiles/.zshrc.
    else if (copies && word !== target && target !== undefined && STARTUP_NAME.test(word)) {
      const into = startup(join(placeOf(target, at), basename(word)))
      if (into === null) add(null)
      else if (into !== undefined) paths.add(into)
    }
  }
  for (const value of values) if (startup(value, true) !== undefined) add(null)
  // Its words whose $ and ` are text, like echo 'export PATH=$HOME/bin:$PATH' >> ~/.zshrc, as they are written.
  const own = withTextWords(call, at)
  for (const path of paths) {
    // What a group writes, like ( echo; echo 'eval "$(…)"' ) >> ~/.zprofile: what its calls print, as the re-check of
    // #267 found such lines asked.
    if (call.group) {
      add(asText(groupText(call.group, at)))
      continue
    }
    if (grouped) {
      add(null)
      continue
    }
    const write = writeOf({ call: own, at }, path)
    if (write === undefined) continue
    add(write.text === null && copied ? scriptText(placeOf(copied, at)) : asText(write.text))
  }
  return jobs
}

/**
 * What the calls of a group print, one after the other: echo, printf and cat of a heredoc whose words say it all, with
 * the new line that echo and cat end with. `null` when one prints what Vecdo cannot read, or is another program, whose
 * output it does not know. Each call counts, also one whose output goes elsewhere, like >&2, which 2>> of the group
 * may write too.
 */
function groupText(group: Call[], at: Place): string | null {
  let text = ''
  for (const member of group) {
    // A group inside it, whose calls are among these.
    if (member.group) continue
    const own = withTextWords(member, at)
    const words = ownWords(own).own
    const printed = literalOf({ ...own, words }, at.dialect, at)
    if (printed === null) return null
    const [name = '', ...args] = words
    const program = nameOfProgram(name, at.dialect)
    const start = args.findIndex((arg) => !/^-[neE]+$/.test(arg))
    const flags = start < 0 ? args : args.slice(0, start)
    const line = program === 'cat' || (program === 'echo' && !flags.some((flag) => flag.includes('n')))
    text += line ? `${printed}\n` : printed
  }
  return text
}

/** Letters for $ and ` that are text, see `withTextWords`. */
const TEXT_DOLLAR = '\uE000'
const TEXT_TICK = '\uE001'

/**
 * A call whose words with $ or ` that are text, as they came from single quotes, see `Call.literal`, have other letters
 * for them, so that `literalOf` reads them as text, and its producer the same; not the files of its redirects. `asText`
 * turns them back. Not $HOME where the line sets HOME, which the shell then puts in.
 */
function withTextWords(call: Call, at: Place): Call {
  const files = new Set([...(call.inputs ?? []), ...(call.outputs ?? [])])
  const home = setsHome(at)
  const ofHome = (text: string) => home && new RegExp(HOME_WORD.source).test(text)
  // The folder of zsh where it names a file, like $ZDOTDIR/.zshrc, see `withZdotdir`.
  const text = (word: string) =>
    call.literal?.get(word) !== true
      ? withZdotdir(word)
      : !files.has(word) && !ofHome(word)
        ? word.replaceAll('$', TEXT_DOLLAR).replaceAll('`', TEXT_TICK)
        : word
  return {
    ...call,
    words: call.words.map(text),
    ...(call.outputs ? { outputs: call.outputs.map(withZdotdir) } : {}),
    ...(call.appends ? { appends: call.appends.map(withZdotdir) } : {}),
    ...(call.expands && ofHome(call.stdin) ? { stdin: '`' } : {}),
    ...(call.producer ? { producer: withTextWords(call.producer, at) } : {}),
  }
}

function asText(text: string | null): string | null {
  return text === null ? null : text.replaceAll(TEXT_DOLLAR, '$').replaceAll(TEXT_TICK, '`')
}

/** The commands of the aliases that a script sets, like ll of alias ll='ls -la', or alias ll 'ls -la' of fish. */
function aliasLines(text: string): string[] {
  if (!/\balias\b/.test(text)) return []
  const lines: string[] = []
  for (const each of callsIn(text, 'sh')) {
    const [name = '', ...rest] = each.words
    if (programOf(name) !== 'alias') continue
    const given = rest.filter((word) => !/^[-+]/.test(word))
    for (const word of given) {
      const equals = word.indexOf('=')
      if (equals > 0) lines.push(word.slice(equals + 1))
    }
    // fish: alias name 'command'.
    if (given.length === 2 && !given[0]?.includes('=')) lines.push(given[1] ?? '')
  }
  return lines.filter((line) => line.trim() !== '')
}

/**
 * What an alias of gh runs, which gh alias set and gh alias import keep in the settings of gh, see `runsLater`: one of
 * the shell, with ! or --shell, as a line of sh, and else gh with its words. From - what comes in, like for gh alias set
 * … - or gh alias import -. `null` for the others, like gh alias list or gh alias delete.
 */
function ghAliases(args: string[], call: Call, at: Place): Jobs | null {
  // What comes after -- is what the alias runs, as it is written.
  const end = args.indexOf('--')
  const words = end < 0 ? withoutRepo(args) : [...withoutRepo(args.slice(0, end)), ...args.slice(end)]
  const [group, verb] = words.filter((word) => !word.startsWith('-'))
  if (group !== 'alias' || (verb !== 'set' && verb !== 'import')) return null
  if (words.some((word) => word === '--help' || word === '-h')) return null
  const jobs: Jobs = { lines: [], unread: false, deletes: false }
  const add = (expansion: string | null, shell: boolean) => {
    if (expansion === null) jobs.unread = true
    else {
      const own = shell || expansion.startsWith('!')
      const line = own ? expansion.replace(/^!/, '') : `gh ${expansion}`
      if (line.trim() !== '') jobs.lines.push({ line, dialect: 'sh', folder: homedir() })
    }
  }
  const given: string[] = []
  let shell = false
  const rest = words.slice(words.indexOf(verb) + 1)
  for (let n = 0; n < rest.length; n++) {
    const word = rest[n] ?? ''
    if (word === '--') {
      given.push(...rest.slice(n + 1))
      break
    }
    if (word === '-s' || word === '--shell') shell = true
    // And --shell=true or -s=1, as gh reads them, as the review of #267 found (2f).
    else if (/^(-s|--shell)=/.test(word)) shell = !/^(0|f|false)$/i.test(word.slice(word.indexOf('=') + 1))
    else if (word === '-' || !word.startsWith('-')) given.push(word)
  }
  const input = (word: string | undefined) =>
    word === '-' ? inputOf(call, at.dialect, at) : word === undefined ? null : scriptFile(word, at)
  if (verb === 'set') {
    const [name, expansion] = given
    if (name === undefined || expansion === undefined) return null
    // What the shell puts in when the line runs, like "$X" or "!$(cat push.txt)", is not known (2g).
    // Nor $HOME where the line sets HOME, as the re-check of #267 found.
    const known =
      at.dialect === 'sh'
        ? !/[$`]/.test(expansion) ||
          (call.literal?.get(expansion) === true && !(setsHome(at) && new RegExp(HOME_WORD.source).test(expansion)))
        : asWritten(expansion, call, at) !== null
    add(expansion === '-' ? input('-') : known ? expansion : null, shell)
    return jobs
  }
  // gh alias import reads a file of YAML, or what comes in without one.
  const text = input(given[0] ?? '-')
  const pairs = text === null ? null : yamlPairs(text)
  if (pairs === null) jobs.unread = true
  else for (const [, expansion] of pairs) add(expansion, false)
  return jobs
}

/**
 * The pairs of a file of YAML with one name and one text on each line, like the aliases of gh, without quotes. `null`
 * for one that Vecdo does not read, like a text over more lines.
 */
function yamlPairs(text: string): [string, string][] | null {
  const pairs: [string, string][] = []
  for (const raw of text.split('\n')) {
    const line = raw.replace(/\s+$/, '')
    if (/^\s*(#.*)?$/.test(line) || line === '---') continue
    // Not a map or a list in braces or brackets, like {co: pr checkout, nuke: '!…'} (2h).
    if (/^\s*[{[]/.test(line)) return null
    const found = /^(?:'([^']*)'|"([^"\\]*)"|([^\s'"#:][^:]*?)):\s+(.*)$/.exec(line)
    if (!found) return null
    const name = found[1] ?? found[2] ?? found[3] ?? ''
    const value = found[4] ?? ''
    if (/^'(.*)'$/.test(value)) pairs.push([name, value.slice(1, -1).replaceAll("''", "'")])
    else if (/^"(.*)"$/.test(value)) {
      if (/\\(?!["\\])/.test(value)) return null
      pairs.push([name, value.slice(1, -1).replace(/\\(["\\])/g, '$1')])
    } else if (/^[|>&*!'"[{]/.test(value) || /\s#/.test(value)) return null
    else pairs.push([name, value])
  }
  return pairs
}

/**
 * What crontab gets as its input: also of a group that keeps the jobs that are there, like (crontab -l; echo '…') |
 * crontab - or crontab -l | { cat; echo '…'; } | crontab -, by what the group adds, and whether it keeps them. Its text
 * is `null` when Vecdo cannot read it, like a variable or a file.
 */
function crontabInput(call: Call, at: Place, dialect: Dialect): { text: string | null; keeps: boolean } {
  const input = inputOf(call, dialect, at)
  const group = call.fromGroup
  if (input !== null || dialect !== 'sh' || group === undefined) return { text: input, keeps: false }
  // crontab -l, which prints the jobs that are there.
  const lists = (each: Call) =>
    programOf(each.words[0] ?? '') === 'crontab' && each.words.slice(1).some((arg) => /^-[a-zA-Z]*l/.test(arg))
  // What filters them: piped from crontab -l, or from a filter of it, in the group or into it.
  const filters = (each: Call): boolean => {
    const [name = '', ...rest] = each.words
    const program = programOf(name)
    const filter = /^(grep|egrep|fgrep|sort|uniq|head|tail)$/.test(program) || (program === 'cat' && rest.length === 0)
    const from = each.producer
    return filter && from !== undefined && !from.redirected && (lists(from) || filters(from))
  }
  // Only what goes on to crontab keeps the jobs: not what goes into a file or another stream, like crontab -l >
  // /dev/null or >&2, nor into another call of the group, as the re-check of #267 found printf "" | crontab - &&
  // crontab -l let through when the whole line was looked at.
  const onward = (each: Call) => !each.redirected && !group.some((other) => other.producer === each)
  let keeps = false
  const added: string[] = []
  for (const each of group) {
    const program = programOf(each.words[0] ?? '')
    if (lists(each) || filters(each)) {
      if (onward(each)) keeps = true
      continue
    }
    if (program === 'true' || program === ':') continue
    const text = /^(echo|printf|cat)$/.test(program) ? literalOf(each, 'sh', at) : null
    if (text === null) return { text: null, keeps: false }
    added.push(text)
  }
  return { text: added.join('\n'), keeps }
}

/**
 * The commands of a crontab, each a line of sh with the variables that the crontab sets before it, and what comes after
 * a % that is not escaped, which cron gives the command as its input. `null` for a line that is no job, or a SHELL that
 * is not a shell of the system.
 */
function cronLines(text: string): string[] | null {
  const lines: string[] = []
  const env: string[] = []
  for (const raw of text.split('\n')) {
    const line = raw.trim()
    if (line === '' || line.startsWith('#')) continue
    const variable = /^([A-Za-z_]\w*)\s*=\s*(.*)$/.exec(line)
    if (variable) {
      const [, name = '', given = ''] = variable
      const value = given.replace(/^"(.*)"$|^'(.*)'$/, '$1$2')
      if (name === 'SHELL' && !/^\/(usr\/)?bin\/(sh|bash|zsh|dash)$/.test(value)) return null
      env.push(`export ${name}=${quoted(value)};`)
      continue
    }
    const job = /^(@\w+|\S+\s+\S+\s+\S+\s+\S+\s+\S+)\s+(.+)$/.exec(line)
    if (!job) return null
    let command = job[2] ?? ''
    const percent = command.search(/(?<!\\)%/)
    let input: string | undefined
    if (percent >= 0) {
      input = command
        .slice(percent + 1)
        .replace(/(?<!\\)%/g, '\n')
        .replaceAll('\\%', '%')
      command = command.slice(0, percent)
    }
    command = command.replaceAll('\\%', '%')
    lines.push(`${env.join(' ')} ${command}${input === undefined ? '' : ` <<'VECDO_CRON'\n${input}\nVECDO_CRON`}`)
  }
  return lines
}

/**
 * The program of a job of launchd by its plist, a line of sh of ProgramArguments, or Program, with the variables of
 * EnvironmentVariables, and the folder of WorkingDirectory. `null` when Vecdo cannot read it, like a binary plist.
 */
function launchdJob(text: string | null): { line: string; folder?: string } | null {
  if (text === null || text.startsWith('bplist') || text.includes('\0')) return null
  const decode = (value: string) =>
    value
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&apos;/g, "'")
      .replace(/&#(x?)([\da-f]+);/gi, (_, hex: string, code: string) =>
        String.fromCodePoint(parseInt(code, hex ? 16 : 10)),
      )
      .replace(/&amp;/g, '&')
  const value = (key: string) =>
    new RegExp(
      `<key>\\s*${key}\\s*</key>\\s*(?:<string>([\\s\\S]*?)</string>|<array>([\\s\\S]*?)</array>|<dict>([\\s\\S]*?)</dict>)`,
    ).exec(text)
  const strings = (list: string) =>
    [...list.matchAll(/<string>([\s\S]*?)<\/string>/g)].map((match) => decode(match[1] ?? ''))
  const words = strings(value('ProgramArguments')?.[2] ?? '')
  const program = value('Program')?.[1]
  if (program !== undefined) words[0] = decode(program)
  if (words.length === 0) return null
  const env = [
    ...(value('EnvironmentVariables')?.[3] ?? '').matchAll(/<key>([\s\S]*?)<\/key>\s*<string>([\s\S]*?)<\/string>/g),
  ]
    .map(([, name = '', given = '']) => `export ${decode(name).trim()}=${quoted(decode(given))};`)
    .join(' ')
  const folder = value('WorkingDirectory')?.[1]
  return { line: `${env} ${wordsShown(words)}`, folder: folder === undefined ? undefined : decode(folder) }
}

/**
 * The files of a unit of systemd that the user or the line made, with their drop-ins, and of the service that a timer,
 * socket or path starts: not those of the packages of the system, in /usr/lib. `null` for units by a glob.
 */
function unitFiles(name: string, user: boolean): string[] | null {
  if (/[*?[$`]/.test(name)) return null
  const home = homedir()
  const folders = user
    ? [join(process.env.XDG_CONFIG_HOME ?? join(home, '.config'), 'systemd/user'), '/etc/systemd/user']
    : ['/etc/systemd/system', '/run/systemd/system']
  if (user) folders.push(join(process.env.XDG_DATA_HOME ?? join(home, '.local/share'), 'systemd/user'))
  const unit = /\.(service|timer|socket|path|target|mount|automount|swap|slice|scope|device)$/.test(name)
    ? name
    : `${name}.service`
  const kind = /\.(\w+)$/.exec(unit)?.[1] ?? 'service'
  if (!['service', 'timer', 'socket', 'path'].includes(kind)) return []
  const names = [unit, unit.replace(/@[^.]+\./, '@.')]
  if (kind !== 'service') names.push(...names.map((one) => one.replace(/\.\w+$/, '.service')))
  const files: string[] = []
  for (const folder of folders) {
    for (const one of new Set(names)) {
      const file = join(folder, one)
      if (existsSync(file) || writtenText(file) !== undefined) files.push(file)
      try {
        for (const entry of readdirSync(`${file}.d`)) if (entry.endsWith('.conf')) files.push(join(`${file}.d`, entry))
      } catch {}
    }
  }
  return files
}

/**
 * What a unit of systemd runs, its Exec lines, each a line of sh with the variables of Environment. `null` when Vecdo
 * cannot read it, or it takes variables from a file, EnvironmentFile.
 */
function unitLines(text: string | null): string[] | null {
  if (text === null) return null
  const env: string[] = []
  const lines: string[] = []
  for (const raw of text.replace(/\\\n/g, ' ').split('\n')) {
    const set = /^\s*([A-Za-z]+)\s*=\s*(.*?)\s*$/.exec(raw)
    if (!set) continue
    const [, key = '', value = ''] = set
    if (key === 'EnvironmentFile') return null
    if (key === 'Environment' && value !== '') env.push(`export ${value};`)
    if (/^Exec(Start|StartPre|StartPost|Stop|StopPost|Reload|Condition)$/.test(key) && value !== '')
      lines.push(
        value
          .replace(/^[-@:+!|]+/, '')
          .replace(/%h/g, '$HOME')
          .replace(/%u/g, '$USER')
          .replace(/%%/g, '%'),
      )
  }
  return lines.map((line) => `${env.join(' ')} ${line}`)
}

/** Words split at each word that is `by`, like the ; of tmux. */
function splitWords(words: string[], by: string): string[][] {
  const parts: string[][] = [[]]
  for (const word of words) {
    if (word === by) parts.push([])
    else parts.at(-1)?.push(word)
  }
  return parts
}

/** The options of fd that take a value. */
const FD_VALUED = new Set(
  `-e --extension -t --type -E --exclude -d --max-depth --min-depth --exact-depth -S --size --changed-within
  --changed-before --change-newer-than --change-older-than -o --owner --base-directory --search-path
  --path-separator -j --threads --max-results --color -c --ignore-file --format --batch-size --and`.split(/\s+/),
)

/**
 * What fd -x and -X run for the files that they find, with the folders that fd looks in for {} and the like, as for
 * find -exec (`findCommands`), as the review of c8796fd found fd . ~/Documents -X rm -rf free with Full access (B9).
 */
function fdLines(args: string[]): string[] {
  const exec = args.findIndex((arg) => /^(-x|--exec|-X|--exec-batch)(=|$)/.test(arg))
  if (exec < 0) return []
  const roots: string[] = []
  const positional: string[] = []
  for (let n = 0; n < exec; n++) {
    const arg = args[n] ?? ''
    const [option = '', joined] = arg.split(/=(.*)/s, 2)
    if (option === '--search-path' || option === '--base-directory') {
      roots.push(joined ?? args[++n] ?? '')
      continue
    }
    if (FD_VALUED.has(option)) {
      if (joined === undefined) n++
      continue
    }
    if (!arg.startsWith('-')) positional.push(arg)
  }
  // The pattern first, then the folders.
  roots.push(...positional.slice(1))
  if (roots.length === 0) roots.push('.')
  const first = args[exec] ?? ''
  const joined = first.includes('=') ? [first.slice(first.indexOf('=') + 1)] : []
  const rest = args.slice(exec + 1)
  const end = rest.indexOf(';')
  const words = [...joined, ...(end < 0 ? rest : rest.slice(0, end))]
  if (words.length === 0) return []
  const elsewhere = readElsewhere(words)
  if (elsewhere !== null) return [elsewhere]
  const placeholder = /\{(\/\/|\/\.|\/|\.)?\}/
  const named = words.some((word) => placeholder.test(word))
    ? words.flatMap((word) =>
        new RegExp(`^${placeholder.source}$`).test(word)
          ? roots
          : [word.replace(new RegExp(placeholder.source, 'g'), roots[0] ?? '.')],
      )
    : [...words, ...roots]
  return [wordsShown(named)]
}

/**
 * The folder that an archive tool unpacks into, as the re-review of 65dbce5 asked (R5-3): tar -C out, unzip -d out,
 * 7z x -oout, unar -o out, Expand-Archive -DestinationPath out or degit … out, else the folder of the call, which the
 * tools never write above. `null` when it may write anywhere, like tar -P, unzip -: or 7z -spf, or into a folder that
 * Vecdo cannot tell, '' when it only prints what it unpacks, like tar -O, and `undefined` when it is no such tool.
 */
function unpacksInto(program: string, args: string[], at: Place): string | null | undefined {
  const here = at.unsure ? null : at.folder
  const folder = (value: string | undefined) =>
    value === undefined || value === '' || /[$`%]/.test(value) || (at.unsure && !isAbsolute(value))
      ? null
      : placeOf(value, at)
  if (isTar(program)) {
    if (!changesFiles(program, args)) return undefined
    // Letters that take a value, which then is the rest of the word or the next one, like -f x.tgz or -C out.
    const VALUED = 'bCfFgHIKLNTVX'
    let into: string | null | undefined
    const oneFolder = (value: string | undefined) => {
      if (into !== undefined) return false // more than one folder, each from the one before
      into = folder(value)
      return true
    }
    for (let n = 0; n < args.length; n++) {
      const arg = args[n] ?? ''
      // The first word without -, like xzf of tar xzf x.tgz, takes its values from the words after it in turn.
      const old = n === 0 && /^[a-zA-Z]+$/.test(arg)
      if (old || /^-[a-zA-Z]/.test(arg)) {
        const letters = old ? arg : arg.slice(1)
        let next = n + 1
        for (let at = 0; at < letters.length; at++) {
          const letter = letters[at] ?? ''
          // Whole names, which may be anywhere, renamed names of bsdtar, a list of names, which may hold -C lines of its
          // own, a program to unpack with or to run between volumes, and only to its output.
          // -I and -F run a program, and -P, -s and -T are as above.
          if ('PsTIF'.includes(letter)) return null
          if (letter === 'O') return ''
          if (!VALUED.includes(letter)) continue
          const joined = old ? '' : letters.slice(at + 1)
          const value = joined || args[next++]
          if (letter === 'C' && !oneFolder(value)) return null
          if (!old) break
        }
        n = next - 1
        continue
      }
      // Long options by their whole name, or shortened as far as they stay one of all that GNU tar and bsdtar know, like
      // --dir out. Only those known to write where they unpack, as the re-review of ad28958 found --insecure of bsdtar
      // free (R6-3): any other may write anywhere, like --absolute-paths, or run a program, like --checkpoint-action.
      const [option = '', joined] = arg.split(/=(.*)/s, 2)
      if (!option.startsWith('--') || option === '--') continue
      const kind = tarOption(option.slice(2))
      if (kind === 'prints') return ''
      if (kind === 'folder') {
        if (!oneFolder(joined ?? args[++n])) return null
        continue
      }
      if (kind === 'valued') {
        if (joined === undefined) n++
        continue
      }
      if (kind !== 'keeps') return null
    }
    return into === undefined ? here : into
  }
  if (program === 'unzip') {
    if (!changesFiles(program, args)) return undefined
    let into: string | null | undefined
    for (let n = 0; n < args.length; n++) {
      const arg = args[n] ?? ''
      if (!/^-[^-]/.test(arg)) continue
      // -: keeps ../ in names, which would write above the folder.
      if (arg.includes(':')) return null
      if (!arg.includes('d')) continue
      if (into !== undefined) return null
      if (arg.startsWith('-d') && arg.length > 2) into = folder(arg.slice(2))
      else if (arg.endsWith('d')) into = folder(args[++n])
      else return null
    }
    return into === undefined ? here : into
  }
  if (/^(7z|7za|7zz|7zr)$/.test(program)) {
    if (!changesFiles(program, args)) return undefined
    if (args.some((arg) => /^-spf/i.test(arg))) return null // whole paths, anywhere
    const out = args.filter((arg) => arg.startsWith('-o'))
    return out.length > 1 ? null : out[0] !== undefined ? folder(out[0].slice(2)) : here
  }
  if (program === 'unar') {
    const option = args.findIndex((arg) => /^--?(o|output-directory)$/.test(arg))
    return option >= 0 ? folder(args[option + 1]) : here
  }
  if (program === 'expand-archive') {
    const option = args.findIndex((arg) => /^-des/i.test(arg))
    if (option >= 0) return (args[option] ?? '').includes(':') ? null : folder(args[option + 1])
    // Words without a name of their own: the archive, then where it goes, unless the archive has its name.
    const loose = args.filter((arg, n) => !arg.startsWith('-') && !(args[n - 1] ?? '').startsWith('-'))
    const named = args.some((arg) => /^-(path|literalpath|lp)$/i.test(arg))
    if (loose.length > (named ? 0 : 1)) return loose.length === (named ? 1 : 2) ? folder(loose.at(-1)) : null
    return here
  }
  if (program === 'degit' || program === 'tiged') {
    const positional = args.filter((arg) => !arg.startsWith('-'))
    return positional.length > 1 ? folder(positional[1]) : here
  }
  return undefined
}

/** Whether something at a path is a link, also one that leads nowhere. */
function isLink(path: string): boolean {
  return lstatOf(path)?.isSymbolicLink() === true
}

/**
 * Whether two paths are one file on the disk, or one folder: through the links of the folders above them that are there
 * already, or as hard links of one file. `loose`: also where they may be one, without capitals where the system may not
 * tell them apart, like SCRIPTS and scripts on a Mac, which a volume there may tell apart too.
 */
function sameFile(one: string, other: string, loose = false): boolean {
  // A file that is not there has its own name in its place: another name is another file, as each .npmrc from the
  // folder of npm up was looked for on the way for each write, as the review of 9b42fc4 found.
  if (other === resolve(other) && !exists(other)) {
    const [name, own] = [basename(realOf(one)), basename(other)]
    if (name !== own && !(loose && name.toLowerCase() === own.toLowerCase())) return false
  }
  const [a, b] = [realOf(one), realOf(other)]
  if (a === b) return true
  if (loose && (process.platform === 'darwin' || process.platform === 'win32') && a.toLowerCase() === b.toLowerCase())
    return true
  const first = fileId(one)
  return first !== null && first === fileId(other)
}

/** The device and the number of the file at a path, which hard links of one file share; `null` where Vecdo cannot tell. */
function fileId(path: string): string | null {
  return once('id', path, () => {
    try {
      const found = statSync(path, { bigint: true, throwIfNoEntry: false })
      if (!found) return null
      const { dev, ino } = found
      return ino === 0n ? null : `${dev}:${ino}`
    } catch {
      return null
    }
  })
}

/** The place of a path on the disk, through the links of the folders above it that are there already. */
export function realOf(path: string): string {
  return once('real', path, () => {
    let place = path
    const rest: string[] = []
    for (;;) {
      // Not where nothing is, without looking at each folder on the way, which the realpath of Node does.
      if (exists(place))
        try {
          return join(resolvedOf(place), ...rest)
        } catch {}
      const up = dirname(place)
      if (up === place) return path
      rest.unshift(basename(place))
      place = up
    }
  })
}

/** Programs that make links, which could lead what another program writes into another folder. */
const LINKS = /^(ln|link|mklink|new-item|ni|symlink)$/

/** The links below a folder lately, with the places that they lead to; `null` when it holds more than Vecdo reads. */
const linksKept: { context: object | null; links: Map<string, { link: string; led: string }[] | null> } = {
  context: null,
  links: new Map(),
}

/**
 * Whether a link below a folder leads to a path, or to a folder that holds it, so that what is written into the folder
 * may land there, as the re-review of ad28958 found (S6-1). Also when the folder holds more than Vecdo reads.
 */
function linksTo(folder: string, path: string): boolean {
  if (linksKept.context !== judging || judging === null) {
    linksKept.context = judging
    linksKept.links.clear()
  }
  let links = linksKept.links.get(folder)
  if (links === undefined) {
    const found: { link: string; led: string }[] = []
    let budget = 5_000
    const walk = (at: string, level: number): boolean => {
      let entries: Dirent[]
      try {
        entries = readdirSync(at, { withFileTypes: true })
      } catch {
        return true
      }
      budget -= entries.length
      if (budget < 0 || level > 24) return false
      for (const entry of entries) {
        const place = join(at, entry.name)
        if (entry.isSymbolicLink()) {
          try {
            found.push({ link: resolve(dirname(place), readlinkSync(place)), led: realOf(place) })
          } catch {
            return false
          }
        } else if (entry.isDirectory() && !walk(place, level + 1)) return false
      }
      return true
    }
    links = walk(folder, 1) ? found : null
    linksKept.links.set(folder, links)
  }
  if (links === null) return true
  const real = realOf(path)
  return links.some(({ link, led }) =>
    [link, led].some((place) => place === path || place === real || isInside(path, place) || isInside(real, place)),
  )
}

/**
 * Whether another call of the line, or of the lines that it runs, changes files in a way that Vecdo does not read, like
 * cp, curl -o, ln, tar x or git clone: it could put a link where an archive tool writes, or another .git where git looks.
 * `forGit`: the git commands that `gitKeeps` reads do not count, as each is read for itself.
 */
function othersChangeFiles(call: Call, forGit: boolean): boolean {
  const context = judgedNow()
  if (!context) return true
  return context.calls.some((other) => other.call !== call && changesOthers(other, forGit))
}

/** Whether a call changes files in a way that Vecdo does not read, see `othersChangeFiles`. */
function changesOthers({ call, at }: Placed, forGit: boolean): boolean {
  const ran = runs(call.words)
  if (ran.inner !== null) return false // a line of its own, whose calls are there too
  const program = nameOfProgram(ran.path, at.dialect)
  if (program === 'git') {
    const { command } = gitIn(ran.args, at)
    return !(forGit && READ_BY_GIT_KEEPS.has(command)) && !gitOnlyLooks(ran.args, at)
  }
  // Also a program of a language, or one that runs what a file of the project says, like python3 -c "os.symlink(…)",
  // node -e or make, whose own files Vecdo does not read, as the re-review of ad28958 found (S6-1).
  return (
    changesFiles(program, ran.args) ||
    unpacksInto(program, ran.args, at) !== undefined ||
    COPIES.has(program) ||
    DOWNLOADS.test(program) ||
    LINKS.test(program) ||
    INTERPRETERS.test(program) ||
    RUNS_FILE.has(program)
  )
}

/** The git commands that change the work tree whose sources `gitKeeps` reads. */
const READ_BY_GIT_KEEPS = new Set(['checkout', 'switch', 'restore', 'reset', 'pull', 'merge', 'rebase', 'stash'])

/** git commands that change no file of the work tree, nor where its branches are: they read, or keep what is there. */
const GIT_LOOKS = new Set(
  `status log diff show blame annotate ls-files ls-tree rev-parse cat-file describe shortlog grep check-ignore
  check-attr hash-object add stage commit version help whatchanged`.split(/\s+/),
)

/**
 * Whether a git command only reads the files that it names, and moves no branch that another git command of the line
 * could bring in: git add x.sh, git diff x.sh, git commit -m "… x.sh", git fetch without a place of its own for what it
 * fetches, or git branch, git remote and git tag that only list, as the re-review of 65dbce5 asked (R5-3).
 */
function gitOnlyLooks(args: string[], at: Place): boolean {
  const { command, rest } = gitIn(args, at)
  // diff, log and show write to a file of their own with --output.
  if (rest.some((arg) => /^--output(=|$)/.test(arg))) return false
  if (GIT_LOOKS.has(command)) return true
  const positional = rest.filter((arg) => !arg.startsWith('-'))
  if (command === 'fetch') {
    // Into a branch of its own, like git fetch origin main:main, or with --refmap or --update-head-ok.
    return !positional.some((arg) => arg.includes(':')) && !rest.some((arg) => /^--(refmap|update-head-ok)/.test(arg))
  }
  if (command === 'stash') return ['list', 'show'].includes(positional[0] ?? '')
  if (command === 'branch' || command === 'tag') {
    return (
      positional.length === 0 &&
      rest.every((arg) => /^(-a|--all|-r|--remotes|-v|-vv|--verbose|-l|--list|--show-current)$/.test(arg))
    )
  }
  if (command === 'remote') return positional.length === 0 && rest.every((arg) => /^(-v|--verbose)$/.test(arg))
  return false
}

/** Where a git command takes a file from, see `gitSources`. */
type GitSource =
  /** A commit by a name of git, like main, origin/main or HEAD~1, which has to be there. */
  | { rev: string }
  /** A branch, refs/heads/<name>; else, with `dwim`, any commit by that name. */
  | { branch: string; dwim: boolean }
  /** A commit when the word is one, else a path, like git reset x.sh. */
  | { revOrPath: string }
  /** A name with @{, like @{upstream} of git pull or @{-1} of git checkout -. */
  | { special: string }
  /** What git stash pop or apply brings back: its files, its index and the files that git did not keep. */
  | { stash: string }

/** A name of a commit that Vecdo passes to git: no option, range, @{, path or other form. */
const REV_NAME = /^(?!-)(?!.*\.\.)(?!.*\/\/)(?!.*\/$)[\w./+-]+(?:[~^]\d*)*$/

/**
 * The words of a git command after its options, when Vecdo knows every option: `flags` take no value, `valued` one,
 * joined with = or, when short, right after it. A flag that ends with =* takes any value with =. `null` for another
 * option, which might take the next word or change what the command does.
 */
function gitWords(
  rest: string[],
  flags: string,
  valued = '',
): { words: string[]; seen: Set<string>; values: Map<string, string>; paths: string[] | null } | null {
  const flag = new Set(flags.split(/\s+/).filter(Boolean))
  const value = new Set(valued.split(/\s+/).filter(Boolean))
  const words: string[] = []
  const seen = new Set<string>()
  const values = new Map<string, string>()
  for (let n = 0; n < rest.length; n++) {
    const word = rest[n] ?? ''
    if (word === '--') return { words, seen, values, paths: rest.slice(n + 1) }
    if (!word.startsWith('-') || word === '-') {
      words.push(word)
      continue
    }
    const long = word.startsWith('--')
    const [option = '', joined] = long ? word.split(/=(.*)/s, 2) : [word.slice(0, 2), word.slice(2) || undefined]
    if (value.has(option)) {
      const given = joined ?? rest[++n]
      if (given === undefined) return null
      values.set(option, given)
      seen.add(option)
    } else if (flag.has(word) || (long && joined !== undefined && flag.has(`${option}=*`))) seen.add(option)
    else return null
  }
  return { words, seen, values, paths: null }
}

/** A word that names a commit for git, like main, `-` for the branch before, or a number of git stash pop. */
function revOf(word: string): GitSource | null {
  if (word === '-') return { special: '@{-1}' }
  if (/^[\w./-]*@\{(-?\d+|u|upstream|push)\}$/.test(word)) return { special: word }
  return REV_NAME.test(word) ? { rev: word } : null
}

/**
 * What a git command that changes the work tree may bring into it, besides HEAD and the index, which count for each:
 * `null` when Vecdo does not know, like a command with an option that it does not know or one that runs a program.
 */
function gitSources(command: string, rest: string[]): GitSource[] | null {
  const many = (sources: (GitSource | null)[]) => (sources.includes(null) ? null : (sources as GitSource[]))
  switch (command) {
    case 'checkout': {
      const parsed = gitWords(
        rest,
        `-q --quiet -f --force --detach --no-track -t --track --track=* --guess --no-guess --ignore-other-worktrees
        --overwrite-ignore --no-overwrite-ignore --progress --no-progress -m --merge -l --recurse-submodules
        --no-recurse-submodules`,
        '-b -B --orphan --conflict',
      )
      if (!parsed) return null
      const { words, values, paths } = parsed
      if (['-b', '-B', '--orphan'].some((option) => values.has(option))) {
        return words.length <= 1 && paths === null ? many([revOf(words[0] ?? 'HEAD')]) : null
      }
      const [first] = words
      if (first === undefined) return []
      if (paths !== null) return words.length === 1 ? many([revOf(first)]) : null
      if (words.length > 1) return REV_NAME.test(first) ? [{ revOrPath: first }] : null
      if (first === '-') return [{ special: '@{-1}' }]
      return REV_NAME.test(first) ? [{ branch: first, dwim: true }] : null
    }
    case 'switch': {
      const parsed = gitWords(
        rest,
        `-q --quiet -f --force --discard-changes -m --merge --detach -d --guess --no-guess -t --track --track=*
        --no-track --ignore-other-worktrees --progress --no-progress --recurse-submodules --no-recurse-submodules`,
        '-c -C --create --force-create --orphan',
      )
      if (!parsed || parsed.paths !== null || parsed.words.length > 1) return null
      const { words, values, seen } = parsed
      const [first] = words
      if (values.has('--orphan')) return first === undefined ? [] : null
      if (
        ['-c', '-C', '--create', '--force-create'].some((option) => values.has(option)) ||
        seen.has('--detach') ||
        seen.has('-d')
      ) {
        return many([revOf(first ?? 'HEAD')])
      }
      if (first === undefined) return null
      if (first === '-') return [{ special: '@{-1}' }]
      return REV_NAME.test(first) ? [{ branch: first, dwim: false }] : null
    }
    case 'restore': {
      const parsed = gitWords(
        rest,
        `-S --staged -W --worktree -q --quiet --progress --no-progress --overlay --no-overlay --ignore-unmerged
        --ignore-skip-worktree-bits --recurse-submodules --no-recurse-submodules`,
        '-s --source',
      )
      if (!parsed) return null
      const source = parsed.values.get('-s') ?? parsed.values.get('--source')
      return source === undefined ? [] : many([revOf(source)])
    }
    case 'reset': {
      const parsed = gitWords(
        rest,
        `--hard --keep --merge --soft --mixed -q --quiet --no-refresh --refresh -N --intent-to-add --recurse-submodules
        --no-recurse-submodules`,
      )
      if (!parsed) return null
      const [first] = parsed.words
      if (first === undefined) return []
      if (parsed.paths !== null) return parsed.words.length === 1 ? many([revOf(first)]) : null
      if (first.includes('@{') || first === '-') return many([revOf(first)])
      return REV_NAME.test(first) ? [{ revOrPath: first }] : null
    }
    case 'pull': {
      const parsed = gitWords(
        rest,
        `--rebase --rebase=* -r --no-rebase --ff-only --ff --no-ff -q --quiet -v --verbose --no-edit --autostash
        --no-autostash --prune -p --tags --no-tags --progress --no-progress --stat --no-stat -n --no-recurse-submodules
        --no-verify --verify --no-gpg-sign --signoff --no-signoff --log --no-log`,
      )
      // --rebase=interactive asks a person what to do.
      if (!parsed || parsed.paths !== null || rest.some((arg) => /^--rebase=i/.test(arg))) return null
      const [remote, branch, ...more] = parsed.words
      if (remote === undefined) return [{ special: '@{upstream}' }]
      if (branch === undefined || more.length > 0 || !REV_NAME.test(remote) || !REV_NAME.test(branch)) return null
      return [{ rev: `refs/remotes/${remote}/${branch}` }]
    }
    case 'merge': {
      const parsed = gitWords(
        rest,
        `--ff-only --ff --no-ff -q --quiet -v --verbose --no-edit --edit -e --autostash --no-autostash --stat -n
        --no-stat --progress --no-progress --squash --no-squash --no-verify --verify --log --no-log --signoff
        --no-signoff --no-gpg-sign --allow-unrelated-histories --no-commit --commit`,
        '-m --message',
      )
      if (!parsed || parsed.paths !== null || parsed.words.length > 1) return null
      const [first] = parsed.words
      return first === undefined ? [{ special: '@{upstream}' }] : many([revOf(first)])
    }
    case 'rebase': {
      const parsed = gitWords(
        rest,
        `-q --quiet -v --verbose --autostash --no-autostash -f --force-rebase --no-ff --stat -n --no-stat --no-verify
        --verify --committer-date-is-author-date --ignore-date --reset-author-date --signoff --no-gpg-sign
        --update-refs --no-update-refs --apply --merge -m --fork-point --no-fork-point`,
      )
      if (!parsed || parsed.paths !== null || parsed.words.length > 2) return null
      const [upstream, branch] = parsed.words
      if (upstream === undefined) return [{ special: '@{upstream}' }]
      if (branch !== undefined && !REV_NAME.test(branch)) return null
      return many([revOf(upstream), branch === undefined ? { rev: 'HEAD' } : { branch, dwim: true }])
    }
    case 'stash': {
      const [sub] = rest
      if (sub === undefined || sub.startsWith('-') || sub === 'push' || sub === 'save') {
        const own = sub === 'push' || sub === 'save' ? rest.slice(1) : rest
        const parsed = gitWords(
          own,
          '-u --include-untracked -a --all -k --keep-index --no-keep-index -q --quiet -S --staged',
          '-m --message',
        )
        return parsed ? [] : null
      }
      if (sub === 'list' || sub === 'show') return []
      if (sub !== 'pop' && sub !== 'apply') return null
      const parsed = gitWords(rest.slice(1), '--index -q --quiet')
      if (!parsed || parsed.paths !== null || parsed.words.length > 1) return null
      const [which = '0'] = parsed.words
      const name = /^\d+$/.test(which) ? `stash@{${which}}` : which
      return /^stash@\{\d+\}$/.test(name) ? [{ stash: name }] : null
    }
    default:
      return null
  }
}

/**
 * Whether a git command keeps the text of a script that the line runs, as the re-review of 65dbce5 asked (R5-3): when
 * the script is the same on the disk, in HEAD, in the index and in every commit that the command brings in, like
 * @{upstream} for git pull, the start of git switch -c or HEAD for git stash, it cannot become another. `false` when it
 * may, or Vecdo cannot tell, like after a change to .git, to the variables of git, or another program in the line that
 * changes files; `undefined` for a git command that changes no file of the work tree. Not in it: what git pull and git
 * fetch bring from the server since the last fetch, and what hooks and filters of a repository run, which are commands
 * of their own.
 */
function gitKeeps(call: Call, args: string[], at: Place, path: string): boolean | undefined {
  const { at: place, command, rest, options } = gitIn(args, at)
  // With other files than those of its folder, like git --work-tree=.git checkout, it may write over these as well.
  const leaves = worksThere(options) ? gitLeaves(command, rest, place, path) : undefined
  if (leaves !== undefined) return leaves
  if (!changesFiles('git', [command])) return undefined
  if (!READ_BY_GIT_KEEPS.has(command)) return false
  const context = judgedNow()
  if (!context || at.unsure || context.home) return false
  // Options of git itself that change where it looks or what it runs.
  const globals = args.slice(0, args.length - rest.length - 1)
  if (!globals.every((arg) => /^(--no-pager|-P|--no-optional-locks)$/.test(arg))) return false
  // A variable of git, or .git itself, changed in the line, like GIT_DIR=… or cp x .git/index.
  const lines = [at.line ?? '', ...context.lines]
  if (lines.some((line) => /\bGIT_[A-Z]|XDG_CONFIG_HOME|(^|[\s'"=:/\\])\.git([/\\\s'"]|$)/.test(line))) return false
  if (othersChangeFiles(call, true)) return false
  const sources = gitSources(command, rest)
  if (sources === null) return false
  // Where there is no repository, git stops with an error and changes nothing.
  if (outsideRepositories(at.folder)) return true
  const script = scriptInRepository(at.folder, path)
  return script !== null && sameInSources(script, sources)
}

/** The git commands that change files, commits or names, and leave a work tree on the branch on which it stands. */
const STAYS_ON_BRANCH = setOf('restore reset pull merge cherry-pick revert rm mv clean push tag merge-base')
/** All that do no more than that, or go onto another branch or commit. */
const KNOWN_TO_LEAVE = new Set([...READ_BY_GIT_KEEPS, ...STAYS_ON_BRANCH])

/**
 * Whether a file of git's own still says what it says now, once one of these commands ran in `place`: where the
 * repository of a worktree is, which servers it knows and which of their branches is the main one, and which names are
 * there. Git takes no file called .git out of a commit nor counts one as its own, and of the names these commands only
 * add some. On which branch the work tree stands it says only where the command leaves it there. `undefined` for any
 * other file or command, and where git mv may put one of its files there.
 */
function gitLeaves(command: string, rest: string[], place: Place, path: string): boolean | undefined {
  if (!KNOWN_TO_LEAVE.has(command)) return undefined
  if (command === 'mv') {
    const into = rest.filter((word) => !word.startsWith('-')).at(-1) ?? '.'
    const isOfGit = into.split(/[\\/]/).some((name) => name.toLowerCase() === '.git')
    if (isOfGit || mayName(into, path, place, true)) return undefined
  }
  const own = once('own files of git', place.folder, () => {
    const found = foldersOfGit(place.folder, (name, folder) => diskText(join(folder, name)))
    return (
      found && { file: realOf(join(found.top, '.git')), gitDir: realOf(found.gitDir), common: realOf(found.common) }
    )
  })
  if (!own) return undefined
  const there = realOf(path)
  if (there === own.file) return true
  const ofWorktree = relative(own.gitDir, there)
  if (ofWorktree === 'HEAD') return staysOnBranch(command, rest)
  const [first, kind, ...name] = relative(own.common, there).split(sep)
  const isName = first === 'refs' && (kind === 'heads' || kind === 'tags' || name.at(-1) === 'HEAD')
  const isOne = ofWorktree === 'commondir' || (kind === undefined && (first === 'config' || first === 'packed-refs'))
  return isOne || isName || undefined
}

/** Whether one of `KNOWN_TO_LEAVE` leaves the work tree on its branch: only where its words say so. */
function staysOnBranch(command: string, rest: string[]): boolean {
  if (STAYS_ON_BRANCH.has(command)) return true
  if (command === 'checkout') return bringsFiles(rest)
  if (command !== 'rebase' && command !== 'stash') return false
  // git rebase goes elsewhere and comes back, but for one that names the branch to go onto first, as git stash branch does.
  return gitSources(command, rest)?.every((source) => !('branch' in source)) === true
}

/** What a shell reads in a word: one with it may be none any more when the line runs, like $FILES where that is empty. */
const READ_BY_SHELL = lettersOf('$`*?[{(%!@')

/**
 * Whether git checkout surely only brings files of a commit and goes onto no branch: behind -- stands a path that is there
 * whatever the shell makes of the line. With nothing behind it, -- only says that the word before it is a branch.
 */
const bringsFiles = (rest: string[]): boolean =>
  rest.includes('--') && rest.slice(rest.indexOf('--') + 1).some((word) => word !== '' && !hasOne(word, READ_BY_SHELL))

/** Whether the options of git itself leave it the files of the folder in which it stands. */
function worksThere(options: string[]): boolean {
  for (let n = 0; n < options.length; n++) {
    const option = options[n] ?? ''
    if (!PLAIN_OF_GIT.has(option)) return false
    if (option === '-c' && !isPlainSetting((options[n + 1] ?? '').split('=')[0] ?? '')) return false
    if (option === '-c' || option === '-C') n++
  }
  return true
}

/** Whether no folder from `folder` up has a .git, which git would take as its repository. */
function outsideRepositories(folder: string): boolean {
  let place = folder
  for (;;) {
    try {
      if (lstatSync(join(place, '.git'), { throwIfNoEntry: false })) return false
    } catch {
      return false // a folder that this user may not look into
    }
    const up = dirname(place)
    if (up === place) return true
    place = up
  }
}

/** A script that git keeps, with its repository, its path there with /, and its bytes on the disk. */
interface ScriptInGit {
  top: string
  path: string
  bytes: Buffer
}

/**
 * A script that a git command in `folder` may change: a file of its own, no link, in the same repository, with no link
 * on the way from its top folder, which git could put elsewhere. `null` when it is not such a file.
 */
function scriptInRepository(folder: string, path: string): ScriptInGit | null {
  const repository = gitFolders(folder)
  if (!repository || gitFolders(dirname(path))?.top !== repository.top) return null
  const { top } = repository
  const inside = relative(top, path)
  if (!inside || inside.startsWith('..') || isAbsolute(inside)) return null
  try {
    if (!lstatSync(path).isFile()) return null
    if (realPath(dirname(path)) !== join(realPath(top), dirname(inside))) return null
  } catch {
    return null
  }
  const bytes = readItself(path, { limit: 200_000 })
  return bytes ? { top, path: inside.split(sep).join('/'), bytes } : null
}

/** Whether a name in a tree of git is the name of a file on this file system, which may not tell capitals apart. */
function sameName(name: string, file: string): boolean {
  if (process.platform !== 'darwin' && process.platform !== 'win32') return name === file
  return name.normalize('NFC').toLowerCase() === file.normalize('NFC').toLowerCase()
}

/** Asks git, once for each question of a line, when the line still has time and has not asked it too often. */
function askGit<T>(key: string, ask: (wait: number) => T | undefined): T | undefined {
  const context = judgedNow()
  if (!context) return undefined
  if (context.git.has(key)) return context.git.get(key) as T | undefined
  // git works outside the engine, so only the clock counts for it, and only what is left of the budget of work.
  const left = Math.min(context.started.clock + WAIT_MS - Date.now(), context.started.work + BUDGET_MS - worked())
  const wait = left - 250
  if (wait < 100 || context.gitRuns >= 12) return undefined
  context.gitRuns++
  const answer = ask(wait)
  context.git.set(key, answer)
  return answer
}

/** Whether the script is the same on the disk, in HEAD, in the index and in each source, or missing there. */
function sameInSources(script: ScriptInGit, sources: GitSource[]): boolean {
  const { top, path } = script
  const anyCase = process.platform === 'darwin' || process.platform === 'win32'
  const folder = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : ''
  const file = path.slice(path.lastIndexOf('/') + 1)
  // The commits by their names, first those with @{, which git cannot take in a batch.
  const named: { name: string; must: boolean; dwim?: string }[] = [{ name: 'HEAD', must: true }]
  for (const source of sources) {
    if ('rev' in source) named.push({ name: source.rev, must: true })
    else if ('revOrPath' in source) named.push({ name: source.revOrPath, must: false })
    else if ('branch' in source) {
      named.push({ name: `refs/heads/${source.branch}`, must: false, dwim: source.dwim ? source.branch : '' })
    } else {
      const name = 'special' in source ? source.special : source.stash
      const commit = askGit(`commit\n${top}\n${name}`, (wait) => gitObjects.commitOf(top, name, wait))
      if (commit === undefined) return false
      if (commit === null) {
        // No stash: git stash pop brings nothing back, or what the line put there before.
        if ('special' in source) return false
        continue
      }
      named.push({ name: commit, must: true })
      if ('stash' in source) named.push({ name: `${commit}^2`, must: true }, { name: `${commit}^3`, must: false })
    }
  }
  const names = named.flatMap(({ name, dwim }) => [
    `${name}^{commit}`,
    `${name}:${folder}`,
    ...(dwim ? [`${dwim}^{commit}`, `${dwim}:${folder}`] : []),
  ])
  const found = askGit(`read\n${top}\n${names.join('\n')}`, (wait) => gitObjects.read(top, names, wait))
  if (!found) return false
  const like = found.find((object) => object?.type === 'commit')?.oid
  if (!like) return false
  const disk = blobId(script.bytes, like)
  let at = 0
  for (const { must, dwim } of named) {
    let [commit, tree] = [found[at], found[at + 1]]
    at += 2
    if (dwim !== undefined) {
      const [other, otherTree] = [found[at], found[at + 1]]
      if (dwim) at += 2
      if (!commit) {
        // Not a branch: with dwim, a commit by that name, like a tag; else git would make a branch from elsewhere.
        if (!dwim || !other) return false
        ;[commit, tree] = [other, otherTree]
      }
    }
    if (!commit) {
      if (must) return false
      continue
    }
    if (commit.type !== 'commit' || tree?.type !== 'tree') return false
    for (const [name, entry] of treeEntries(tree.content, like)) {
      if (!sameName(name, file)) continue
      if (!/^100(644|755)$/.test(entry.mode) || entry.oid !== disk) return false
    }
  }
  const listed = askGit(`staged\n${top}\n${folder}`, (wait) => gitObjects.staged(top, folder, anyCase, wait))
  if (!listed) return false
  const staged = listed.filter((entry) => sameName(entry.path.slice(entry.path.lastIndexOf('/') + 1), file))
  return staged.every((entry) => entry.stage === '0' && /^100(644|755)$/.test(entry.mode) && entry.oid === disk)
}

/** Programs that build a program at the place of -o, like go build -o app or gcc -o app main.c. */
const BUILDS =
  /^(go|gcc|g\+\+|cc|c\+\+|clang|clang\+\+|rustc|swiftc|zig|tinygo|ghc|nim|crystal|dmd|ldc2|nvcc|gfortran|deno|bun|javac|kotlinc|dotnet|pyinstaller|nuitka|pkg|nexe)$/

/** Programs that download what they write, like curl -o x.sh or wget. */
const DOWNLOADS =
  /^(curl|wget|http|https|xh|aria2c|fetch|scp|sftp|rsync|rclone|aws|gsutil|gcloud|az|invoke-webrequest|iwr|invoke-restmethod|irm|start-bitstransfer|certutil|bitsadmin|gh)$/

/** Variables whose value no line sets for Vecdo to read, like $RANDOM, $OLDPWD, $REPLY or $_. */
const UNKNOWN_VARIABLES =
  /^(_|OLDPWD|RANDOM|SRANDOM|LINENO|SECONDS|BASHPID|EPOCHSECONDS|EPOCHREALTIME|REPLY|BASH_REMATCH|MATCH|MBEGIN|MEND|PIPESTATUS|DIRSTACK|PPID)$/

/** The variables that choose the engine of containers, see `engineVariables`. */
const ENGINE_VARIABLES = ['DOCKER_HOST', 'DOCKER_CONTEXT', 'DOCKER_CONFIG', 'CONTAINER_HOST', 'CONTAINER_CONNECTION']

/**
 * The variables that choose the engine of containers as the line sets them, like export DOCKER_HOST=ssh://… before
 * docker exec, which the review of c8796fd found free with Full access while the same as a prefix was asked (B8): the
 * last value that the line gives that is not the engine's own, and one that no engine has where Vecdo cannot tell it.
 */
function engineVariables(at: Place): Record<string, string> {
  const used = contextUsed(at)
  const set: Record<string, string> = used === undefined ? {} : { DOCKER_CONTEXT: used }
  if (!mayGive(ENGINE_VARIABLES, at)) return set
  for (const name of ENGINE_VARIABLES) {
    const values = valuesFor(name, at)
    const own = process.env[name] ?? ''
    const other = values === null ? ANY : values.findLast((value) => value !== own)
    if (other !== undefined) set[name] = other
  }
  return set
}

/** What a value that Vecdo cannot read counts as, see `exportedBy`: the address of a database elsewhere. */
const UNREAD_ADDRESS = 'postgresql://vecdo-cannot-read-this.invalid/unknown'

/**
 * The variables that the line, or a line judged with it, exports to the programs after it: by export or declare -x, by
 * export of a name that it set, every assignment after set -a, and those of the files that it sources, like
 * . ./.env.test, as the review of #252 found prisma db push free after them. A value that Vecdo cannot read, like
 * $(cat ./db-url), is UNREAD_ADDRESS, so that it never lets a change of a database elsewhere through.
 */
function exportedBy(at: Place): Record<string, string> {
  const lines = [at.line ?? '', ...(judgedNow()?.lines ?? [])]
  if (!lines.some((line) => /\b(export|declare|typeset|set|source)\b|(^|[\s;&|(])\.[ \t]/.test(line))) return {}
  return once('exported', `${lines.length}\0${at.folder}\0${at.line ?? ''}`, () => {
    const calls: Call[] = []
    const read = (text: string, depth: number) => {
      for (const call of callsIn(text, 'sh')) {
        calls.push(call)
        const [first = '', file] = call.words
        if (depth < 3 && (first === '.' || first === 'source') && file !== undefined) {
          const sourced = scriptFile(file, at)
          if (sourced !== null) read(sourced, depth + 1)
        }
      }
    }
    for (const line of lines) read(line, 0)
    const all = calls.some(({ words: [first, ...rest] }) => {
      if (first !== 'set') return false
      return rest.some((arg, n) => /^-[a-zA-Z]*a/.test(arg) || (arg === '-o' && rest[n + 1] === 'allexport'))
    })
    const assigned: Record<string, string> = {}
    const exported = new Set<string>()
    const set: Record<string, string> = {}
    const give = (name: string, value: string) => {
      set[name] = /[$`]/.test(value) ? (knownAddress(value) ?? UNREAD_ADDRESS) : value
    }
    for (const { words } of calls) {
      const { path, args, env } = runs(words)
      const program = programOf(path)
      if (path === '') {
        for (const [name, value] of Object.entries(env)) {
          assigned[name] = value
          if (all || exported.has(name)) give(name, value)
        }
      } else if (
        program === 'export' ||
        (/^(declare|typeset)$/.test(program) && args.some((arg) => /^-\w*x/.test(arg)))
      ) {
        for (const arg of args) {
          const assignment = ASSIGNMENT.exec(arg)
          const name = assignment?.[1] ?? arg
          if (!/^[A-Za-z_]\w*$/.test(name)) continue
          exported.add(name)
          if (assignment) give(name, assignment[2] ?? '')
          else if (assigned[name] !== undefined) give(name, assigned[name] ?? '')
        }
      }
    }
    return set
  })
}

/**
 * An address with variables only in its user, password or database, like
 * postgresql://${DB_USER}:${DB_PASS}@localhost:5432/dev, which prisma and compose fill in, without them: where it is
 * does not depend on them, as the review of #264 found it asked. `null` where a variable may change the host, the port
 * or the socket, like ${DB_HOST} or ?host=$SOCKET, or Vecdo cannot read it as an address.
 */
function knownAddress(value: string): string | null {
  const address = /^([a-z][\w+.-]*:\/\/)(?:[^/?#]*@)?([^/?#]*)([^?#]*)(\?[^#]*)?$/i.exec(value)
  if (!address) return null
  const [, scheme = '', host = '', path = '', query = ''] = address
  if (/[$`]/.test(host) || /[$`]/.test(query)) return null
  return `${scheme}${host}${/[$`]/.test(path) ? '/database' : path}${query}`
}

/**
 * Whether a call is docker context use, which changes a setting of this computer, with an engine here but for the
 * context that the line switches to itself, which is that of the next commands, see `contextUsed`.
 */
function switchesContext(program: string, line: string, options: readonly string[], at: Place): boolean {
  if (program !== 'docker' || !/^context use\b/.test(line)) return false
  const env = { ...(at.env ?? {}) }
  if (env.DOCKER_CONTEXT !== undefined && env.DOCKER_CONTEXT === contextUsed(at)) delete env.DOCKER_CONTEXT
  return engineWhere('docker', options, env) === 'here'
}

/**
 * The context of Docker that the line, or one judged with it, switches to with docker context use, which the next
 * commands of docker use like DOCKER_CONTEXT: the last one, and ANY where Vecdo cannot read it, like "$CTX".
 */
function contextUsed(at: Place): string | undefined {
  const lines = [at.line ?? '', ...(judgedNow()?.lines ?? [])]
  if (!lines.some((line) => line.includes('context'))) return undefined
  return once('context used', `${lines.length}\0${at.line ?? ''}`, () => {
    let used: string | undefined
    for (const line of lines) {
      if (!/\bcontext\b/.test(line)) continue
      for (const { words } of callsIn(line, 'sh')) {
        const { path, args } = runs(words)
        if (programOf(path) !== 'docker') continue
        const start = args.findIndex((arg) => !arg.startsWith('-'))
        if (args[start] !== 'context' || args[start + 1] !== 'use') continue
        const name = args.slice(start + 2).find((arg) => !arg.startsWith('-'))
        if (name !== undefined) used = /[$`]/.test(name) ? ANY : name
      }
    }
    return used
  })
}

/**
 * Whether the line of a call, or one judged with it, may give one of these variables another value than that of the
 * engine, see `valuesFor`: one that names it or builds names. Asked first, as each call of a long line asked for each
 * of them, as the review of 9b42fc4 found.
 */
function mayGive(names: readonly string[], at: Place): boolean {
  const line = at.line ?? ''
  return (
    linesAbout('') > 0 ||
    buildsNames(line) ||
    names.some((name) => linesAbout(name) > 0) ||
    once(`names ${names.join(' ')}`, line, () => names.some((name) => new RegExp(`(?:^|\\W)${name}(?!\\w)`).test(line)))
  )
}

/**
 * The values that a variable of sh may have in a word of a call, as the re-review of ad28958 asked (R6-4): those that
 * the line, and the lines judged with it, give it, like n of n=c or the words of for n in …, and that of the environment
 * of the engine, which no turn sets. `null` when Vecdo cannot tell, like after read n, or in a line that builds names
 * (`buildsNames`). `text`: one of the line whose own words set nothing, like id in the SQL … where id = $id.
 */
function valuesFor(name: string, at: Place, text = ''): readonly string[] | null {
  const line = at.line ?? ''
  if (!/^[A-Za-z_]\w*$/.test(name) || UNKNOWN_VARIABLES.test(name)) return null
  if (buildsNames(line) || linesAbout('') > 0) return null
  if (name === 'HOME') return setsHome(at) ? null : [homedir()]
  if (name === 'PWD') return at.unsure || touches('PWD', line) ? null : [at.folder]
  // Found once for the lines judged so far that may change it, see `linesAbout`, as each call of a long line asks.
  return once(`values ${name} ${linesAbout(name)} ${text}`, line, () => {
    const reads = text.match(/\$\{?[A-Za-z_]\w*\}?/g)?.join(' ') ?? ''
    const all = [line, ...(judgedNow()?.lines ?? [])]
    const lines = text === '' ? all : all.map((each) => each.replaceAll(text, () => ` ${reads} `))
    // A loop over words, like for f in src/*.ts, gives the variable each of them, globs and all, as the review of
    // c8796fd found sed -i "$f" in such a loop asked of every script (S4).
    const loops = lines.map((each) => forLists(name, each, text !== ''))
    if (loops.some((each) => each === null)) return null
    // Of the lines judged with it too, like out=… before npm run build > "$out", whose > goes to the calls of the
    // script, as the review of c8796fd found: each sets it only so, or Vecdo cannot tell it.
    if (lines.some((each) => setsOtherwise(name, each.replace(forLoopsOf(name), ' ')))) return null
    const values = [
      ...lines.flatMap((each) => valuesOf(name, each)).flatMap((value) => madeTemporary(value) ?? [value]),
      ...loops.flatMap((each) => each ?? []),
    ]
    if (values.some((value) => /[$`]/.test(value))) return null
    // Inside its loops the variable has only their words, never the value that the engine gives it, whose '' made
    // scripts/"$d$f"*1* name scripts/s1.sh, as the re-check of f88aa84b found.
    const inLoops = onlyInItsLoops(name, line)
    // What the variables of a container are, nobody knows here.
    if (!inLoops && at.inside) return null
    const outside = inLoops ? [] : [process.env[name] ?? '']
    return [...new Set([...values, ...outside])]
  })
}

/**
 * Whether each $name and ${name of a line is in the body of one of its loops over words of that variable, like "$f" of
 * for f in a b; do echo x > "$f"; done, where it has one of their words, never the value that it had before. Only in a
 * line whose loops Vecdo can tell for sure (`shellText`); a do counts only where a command starts, and a done wherever
 * it is a word, which may end a loop too early but never too late.
 */
function onlyInItsLoops(name: string, line: string): boolean {
  const text = shellText(line)
  if (text === null) return false
  const bodies: [number, number][] = []
  for (const header of text.matchAll(forLoopsOf(name))) {
    const start = (header.index ?? 0) + header[0].length
    let depth = 1
    let end = -1
    for (const keyword of text.slice(start).matchAll(/(?:^|[;&|\n])[ \t\n]*(do)(?=[ \t\n]|$)|(?<!\w)(done)(?!\w)/g)) {
      depth += keyword[1] ? 1 : -1
      if (depth === 0) {
        end = start + (keyword.index ?? 0)
        break
      }
    }
    if (end < 0) return false
    bodies.push([start, end])
  }
  const uses = [...line.matchAll(new RegExp(`\\$\\{?${name}(?!\\w)`, 'g'))]
  return uses.length > 0 && uses.every(({ index = 0 }) => bodies.some(([start, end]) => index > start && index < end))
}

/**
 * A line as the shell reads its words: quotes and ${…} as spaces, of the same length. `null` where Vecdo cannot tell its
 * words so for sure: a quote that does not end, $'…', \, `…` or $(…) in double quotes, a comment, a heredoc, (…), [[,
 * $[, or a redirect with & or |, which may hide or make a do or done.
 */
function shellText(line: string): string | null {
  if (line.includes("$'")) return null
  let text = ''
  for (let n = 0; n < line.length; n++) {
    const char = line[n] ?? ''
    if (char !== "'" && char !== '"') {
      text += char
      continue
    }
    const end = line.indexOf(char, n + 1)
    if (end < 0 || (char === '"' && /[\\`]|\$\(/.test(line.slice(n + 1, end)))) return null
    text += ' '.repeat(end - n + 1)
    n = end
  }
  text = text.replace(/\$\{[^{}]*\}/g, (part) => ' '.repeat(part.length))
  return /[#\\`()]|<<|\[\[|\$\[|[<>]&|>\||\$\{/.test(text) ? null : text
}

/**
 * The places that $(mktemp) may print, a new file or folder in a temporary folder, with * for its new name, as the
 * review of c8796fd found out=$(mktemp); … > "$out" asked of every script (S4): in $TMPDIR or /tmp, in the folder of -p
 * or --tmpdir, or in that of a whole template. `undefined` for any other value, and for one that Vecdo cannot place.
 */
function madeTemporary(value: string): string[] | undefined {
  const call = /^\$\(\s*mktemp((?:\s+[^\s$`;|&()<>'"\\]+)*)\s*\)$/.exec(value.trim())
  if (!call) return undefined
  const words = (call[1] ?? '').trim().split(/\s+/).filter(Boolean)
  let folder: string | undefined
  let template: string | undefined
  let inTemporary = false
  for (let n = 0; n < words.length; n++) {
    const word = words[n] ?? ''
    if (word === '-p') folder = words[++n]
    else if (word.startsWith('--tmpdir=')) folder = word.slice('--tmpdir='.length)
    else if (word === '-t' || word === '--tmpdir') inTemporary = true
    else if (/^-[dqu]+$|^--(directory|quiet|dry-run|suffix=.*)$/.test(word)) continue
    else if (word.startsWith('-') || template !== undefined) return undefined
    else template = word
  }
  // Right in that folder, never below it, where a task may be.
  const name = `${template === undefined ? 'tmp.' : basename(template).replace(/X+$/, '')}*`
  if (folder !== undefined) return isAbsolute(folder) ? [join(folder, name)] : undefined
  if (template?.includes('/')) return isAbsolute(template) ? [join(dirname(template), name)] : undefined
  if (template !== undefined && !inTemporary) return undefined
  return [...new Set([process.env.TMPDIR ?? '/tmp', '/tmp'])].map((place) => join(place, name))
}

/**
 * The headers of loops over words of a variable, like for f in a b; do, also where a ; stands in the quotes of a word:
 * without parts that may take the same letters, which would make a long line slow.
 */
function forLoopsOf(name: string): RegExp {
  const list = `(?:'[^']*'|"(?:[^"\\\\]|\\\\[\\s\\S])*"|\\\\[\\s\\S]|[^;\\n'"\\\\])*`
  return new RegExp(`(?:^|[\\s;&|(])for[ \\t]+${name}[ \\t]+in(?=[ \\t])(${list})[;\\n][ \\t\\n]*do(?=[\\s;]|$)`, 'g')
}

/** A word of sh with its quotes, and what stands in each of these. */
const QUOTED_WORD = /(?:'[^']*'|"(?:[^"\\]|\\[\s\S])*"|[^\s'"])+/g
const QUOTES = /'([^']*)'|"((?:[^"\\]|\\[\s\S])*)"/g

/**
 * The words that the loops of a line give a variable, without their quotes, whether the shell reads them just so, and
 * whether a * or the like stands in quotes, which then is no glob.
 */
function wordsOfLoops(name: string, line: string): { text: string; isPlain: boolean; hasSigns: boolean }[] {
  return [...line.matchAll(forLoopsOf(name))].flatMap(([, list = '']) =>
    [...list.matchAll(QUOTED_WORD)].map(([word]) => {
      const quoted = [...word.matchAll(QUOTES)].map(([, one, other]) => one ?? other ?? '')
      const hasSigns = quoted.some((part) => /[*?[{]/.test(part))
      return { text: unquoted(word), isPlain: !/[$`\\]/.test(word), hasSigns }
    }),
  )
}

/** Words of sh without their quotes. */
const unquoted = (words: string) => words.replace(QUOTES, (_, one, other) => one ?? other ?? '')

/**
 * The words of the loops of a line over a variable, like src/*.ts of for f in src/*.ts; do, with their globs; `null`
 * when one of them is a word that Vecdo cannot read so, like $(ls), or "*.ts" in quotes, which is no glob, but for a
 * text that is no word of the shell (`inText`), like the SQL of "SELECT count(*) FROM users".
 */
function forLists(name: string, line: string, inText = false): string[] | null {
  const words = wordsOfLoops(name, line)
  return words.every(({ isPlain, hasSigns }) => isPlain && (inText || !hasSigns)) ? words.map(({ text }) => text) : null
}

/** A part of a word that Vecdo cannot read, in `templatesOf`. */
const ANY = '\u0001'
/**
 * How many words a word may become that Vecdo looks at, like "$f" in a loop over the files that a line names, whose
 * 16 made a loop over 16 files asked of every script, as the re-check of 8f5084e found, though b7426ee1 ran it free.
 */
const MAX_TEMPLATES = 1024

/** How long a word may become, in letters: one that says a long value again and again is longer than all of its line. */
const LONGEST_WORD = 2 * MAX_LINE
/** And all of those that it may become together. */
const MOST_LETTERS = 1_000_000
const grownBy = (start: string, option: string): string =>
  start.length + option.length > LONGEST_WORD ? ANY : start + option
const lengthOf = (words: readonly string[]): number => words.reduce((all, word) => all + word.length, 0)

/** The index after the ) or ` that closes what starts at `start` of a word, like $( … ) or ` … `, or its end. */
function closingOf(word: string, start: number): number {
  if (word[start] === '`') {
    const end = word.indexOf('`', start + 1)
    return end < 0 ? word.length : end + 1
  }
  const open = word[start + 1] === '{' ? '{' : '('
  const close = open === '{' ? '}' : ')'
  let depth = 0
  for (let n = start + 1; n < word.length; n++) {
    if (word[n] === open) depth++
    else if (word[n] === close && --depth === 0) return n + 1
  }
  return word.length
}

/**
 * The words that a word may become when the line runs, with ANY for what Vecdo cannot read, like $(…), `…`, ${X%…},
 * $1 or a variable without values that it knows, and its globs and braces as they are: at most `MAX_TEMPLATES`, else
 * every variable after that is ANY. PowerShell and cmd: their variables are ANY.
 */
function templatesOf(
  word: string,
  at: Place,
  values: (name: string) => readonly string[] | null = (name) => valuesFor(name, at),
): string[] {
  let results = ['']
  const isTooMuch = (options: readonly string[]) =>
    options.length > 1 &&
    (results.length * options.length > MAX_TEMPLATES ||
      lengthOf(results) * options.length + lengthOf(options) * results.length > MOST_LETTERS)
  const add = (options: readonly string[]) => {
    results = isTooMuch(options)
      ? results.map((start) => start + ANY)
      : results.flatMap((start) => options.map((option) => grownBy(start, option)))
  }
  if (at.dialect !== 'sh') {
    return [word.replace(/\$\([^)]*\)|\$\{[^}]*\}|\$(env:)?\w+|%[^%\s]+%|![^!\s]+!/gi, ANY)]
  }
  for (let n = 0; n < word.length; ) {
    const rest = word.slice(n)
    if (/^(\$\(|`|[<>]\()/.test(rest)) {
      add([ANY])
      n = closingOf(word, n)
      continue
    }
    if (rest.startsWith('${')) {
      const end = closingOf(word, n)
      const inner = word.slice(n + 2, end - 1)
      const plain = /^([A-Za-z_]\w*)$/.exec(inner)?.[1]
      const fallback = /^([A-Za-z_]\w*)(:?)([-+?])(.*)$/s.exec(inner)
      if (plain) add(values(plain) ?? [ANY])
      else if (fallback && !/[$`]/.test(fallback[4] ?? '')) {
        const [, name = '', colon, sign, other = ''] = fallback
        const known = values(name)
        // The shell stops at ${X:?} without a value.
        const given = colon ? known?.filter((value) => value !== '') : known
        if (!known || (sign === '?' && !given?.length)) add([ANY])
        else if (sign === '?') add(given ?? [ANY])
        else if (sign === '-') add(known.flatMap((value) => (value !== '' ? [value] : colon ? [other] : [other, ''])))
        else add(known.flatMap((value) => (value !== '' ? [other] : colon ? [''] : ['', other])))
      } else add([ANY])
      n = end
      continue
    }
    const name = /^\$([A-Za-z_]\w*)/.exec(rest)?.[1]
    if (name) {
      add(values(name) ?? [ANY])
      n += name.length + 1
      continue
    }
    if (/^\$[0-9@*#?$!_-]/.test(rest)) {
      add([ANY])
      n += 2
      continue
    }
    add([word[n] ?? ''])
    n++
  }
  return results
}

/** Where a word first has a glob, a brace or something that Vecdo cannot read, after `templatesOf`: -1 for none. */
function firstSpecial(text: string): number {
  for (let n = 0; n < text.length; n++) if ([ANY, '*', '?', '[', '{'].includes(text[n] ?? '')) return n
  return -1
}

/** The index after the } that closes the { at `start`, or -1 when none does. */
function braceEnd(text: string, start: number): number {
  let depth = 0
  for (let n = start; n < text.length; n++) {
    if (text[n] === '{') depth++
    else if (text[n] === '}' && --depth === 0) return n + 1
  }
  return -1
}

/** A step of `globMatches`: a letter that a test takes, a fork to several steps, a jump, or the end. */
type GlobStep =
  | { kind: 'letter'; test: (letter: string) => boolean }
  | { kind: 'fork'; to: number[] }
  | { kind: 'jump'; to: number }
  | { kind: 'end' }

/** Whether a letter separates folders in paths of this system. */
function isSeparator(letter: string | undefined): boolean {
  return letter === '/' || (sep === '\\' && letter === '\\')
}

/** Steps that take any number of letters that `test` takes, like * of sh. */
function globLoop(steps: GlobStep[], test: (letter: string) => boolean): void {
  const at = steps.length
  steps.push({ kind: 'fork', to: [at + 1, at + 3] }, { kind: 'letter', test }, { kind: 'jump', to: at })
}

/** The test of a class of sh, like [a-z] or [!.], by the text between its brackets. */
function globClass(inside: string): (letter: string) => boolean {
  const not = /^[!^]/.test(inside)
  const body = not ? inside.slice(1) : inside
  const ranges: [string, string][] = []
  for (let n = 0; n < body.length; n++) {
    const from = body[n] ?? ''
    if (body[n + 1] === '-' && n + 2 < body.length) {
      ranges.push([from, body[n + 2] ?? ''])
      n += 2
    } else ranges.push([from, from])
  }
  return (letter) => ranges.some(([from, to]) => letter >= from && letter <= to) !== not
}

/**
 * The steps of a part of a word after `templatesOf`: its globs and braces as sh expands them, and `ANY` for text that
 * Vecdo cannot read, which may be anything.
 */
function globSteps(text: string, steps: GlobStep[], fold: boolean): void {
  const letter = (char: string) => {
    const own = fold ? char.toLowerCase() : char
    steps.push({ kind: 'letter', test: (other) => other === own })
  }
  for (let n = 0; n < text.length; n++) {
    const char = text[n] ?? ''
    if (char === ANY) globLoop(steps, () => true)
    else if (char === '*') {
      const deep = text[n + 1] === '*'
      while (text[n + 1] === '*') n++
      globLoop(steps, deep ? () => true : (other) => !isSeparator(other))
    } else if (char === '?') steps.push({ kind: 'letter', test: (other) => !isSeparator(other) })
    else if (char === '[') {
      const end = text.indexOf(']', n + 2)
      if (end < 0) letter('[')
      else {
        const inside = text.slice(n + 1, end)
        steps.push({ kind: 'letter', test: globClass(fold ? inside.toLowerCase() : inside) })
        n = end
      }
    } else if (char === '{') {
      const end = braceEnd(text, n)
      if (end < 0) {
        letter('{')
        continue
      }
      const inside = text.slice(n + 1, end - 1)
      const parts: string[] = []
      let depth = 0
      let from = 0
      for (let at = 0; at < inside.length; at++) {
        if (inside[at] === '{') depth++
        else if (inside[at] === '}') depth--
        else if (inside[at] === ',' && depth === 0) {
          parts.push(inside.slice(from, at))
          from = at + 1
        }
      }
      parts.push(inside.slice(from))
      if (parts.length > 1) {
        const fork: { kind: 'fork'; to: number[] } = { kind: 'fork', to: [] }
        steps.push(fork)
        const jumps: { kind: 'jump'; to: number }[] = []
        for (const part of parts) {
          fork.to.push(steps.length)
          globSteps(part, steps, fold)
          const jump = { kind: 'jump' as const, to: -1 }
          steps.push(jump)
          jumps.push(jump)
        }
        for (const jump of jumps) jump.to = steps.length
      } else if (inside.includes('..')) globLoop(steps, () => true)
      else {
        letter('{')
        globSteps(inside, steps, fold)
        letter('}')
      }
      n = end - 1
    } else if (isSeparator(char)) steps.push({ kind: 'letter', test: isSeparator })
    else letter(char)
  }
}

/**
 * Whether a path is what a glob may name: text that is what it says (`literal`), then the globs of sh, without
 * capitals where `fold` holds, and with `holds` also a folder that holds the path. In time linear in the path and the
 * glob, as the review of c8796fd found a regular expression of *x*x*x… stall the engine for minutes (S3).
 */
function globMatches(
  parts: readonly ({ literal: string } | { glob: string })[],
  path: string,
  fold: boolean,
  holds = false,
): boolean {
  return globRuns(globCompiled(parts, fold), [...(fold ? path.normalize('NFC').toLowerCase() : path)], 0, holds)
}

/** The steps of the automaton of a glob, see `globMatches`: made once for a glob that many paths are matched with. */
function globCompiled(parts: readonly ({ literal: string } | { glob: string })[], fold: boolean): GlobStep[] {
  const steps: GlobStep[] = []
  for (const part of parts) {
    if ('glob' in part) globSteps(part.glob, steps, fold)
    else {
      for (const char of fold ? part.literal.normalize('NFC').toLowerCase() : part.literal)
        steps.push({ kind: 'letter', test: (other) => other === char })
    }
  }
  steps.push({ kind: 'end' })
  return steps
}

/**
 * Whether the steps of a glob, see `globCompiled`, match the letters of a path from `from` on, as in `globMatches`: each
 * a whole letter of the path, as `fold` made it there.
 */
function globRuns(steps: readonly GlobStep[], text: readonly string[], from: number, holds: boolean): boolean {
  // The steps that letters reach, each once for each letter of the path: marked by the number of that letter.
  const seen = new Uint32Array(steps.length)
  let round = 1
  const reach = (into: number[], from: number) => {
    const todo = [from]
    while (todo.length > 0) {
      const at = todo.pop() ?? 0
      if (seen[at] === round) continue
      seen[at] = round
      const step = steps[at]
      if (step?.kind === 'fork') todo.push(...step.to)
      else if (step?.kind === 'jump') todo.push(step.to)
      else into.push(at)
    }
  }
  let current: number[] = []
  reach(current, 0)
  for (let at = from; at <= text.length; at++) {
    for (const index of current) {
      if (steps[index]?.kind === 'end' && (at === text.length || (holds && isSeparator(text[at])))) return true
    }
    if (at === text.length) return false
    const letter = text[at] ?? ''
    const next: number[] = []
    round++
    for (const index of current) {
      const step = steps[index]
      if (step?.kind === 'letter' && step.test(letter)) reach(next, index + 1)
    }
    if (next.length === 0) return false
    current = next
  }
  return false
}

/**
 * Whether a word of a call may name a path when the line runs, also where Vecdo cannot read all of it, as the
 * re-review of ad28958 asked (R6-4): by a glob, like *.sh or c.s?, by the values of its variables, like "$n.sh" after
 * n=c, or by text that Vecdo cannot read, like "$(printf c).sh" or "$f" after read f, which may be anything. Names
 * count without capitals where the system does not tell them apart. `holds`: also as a folder that holds it, like the
 * target of cp.
 */
function mayName(word: string, path: string, at: Place, holds = false): boolean {
  const naming = namingOf(word, at)
  if (naming.any) return true
  // Once for each path, as a line may run the same script or package.json again and again.
  naming.answers ??= new Map()
  const key = holds ? `held ${path}` : path
  let known = naming.answers.get(key)
  if (known === undefined) {
    known = names(naming, path, holds)
    naming.answers.set(key, known)
  }
  return known
}

/** Whether the templates of a word name a path, see `mayName`. */
function names(naming: Naming, path: string, holds: boolean): boolean {
  const { name, letters, starts } = pathParts(path)
  if (naming.folded.has(name)) return true
  const { within } = naming
  if (within && name.startsWith(within.folded) && within.names.has(name.slice(within.folded.length))) return true
  if (holds && heldBy(naming, path)) return true
  if (naming.globs.size === 0) return false
  // Only the globs whose letters before them the path starts with, and whose last letters it ends with, or a folder of
  // it where it may hold the path.
  const ends = (tail: string) =>
    name.endsWith(tail) || (holds && (name.includes(`${tail}/`) || (sep === '\\' && name.includes(`${tail}\\`))))
  // The automaton of a glob, made when a path first leads to it, runs on the letters after the folder, and only when
  // they have the letters that the glob has in its middle too.
  const runs = (glob: NamedGlob, start: string, from: number) => {
    if (glob.tail !== '' && !ends(glob.tail)) return false
    if (glob.middle !== '' && !name.includes(glob.middle, start.length)) return false
    glob.steps ??= globCompiled([{ glob: glob.text }], CASELESS)
    return globRuns(glob.steps, letters, from, holds)
  }
  return starts.some(({ start, from }) => {
    const found = naming.globs.get(start)
    return found?.lengths.some((length) =>
      (found.byLead.get(name.slice(start.length, start.length + length)) ?? []).some((glob) => runs(glob, start, from)),
    )
  })
}

/**
 * A path as the system compares names, see `caseless`, with its whole letters, and what it starts with: '' and each
 * folder with its separator, with the index of the letter after it.
 */
function pathParts(path: string): { name: string; letters: string[]; starts: { start: string; from: number }[] } {
  return once('path', path, () => {
    const name = caseless(path)
    const letters = [...name]
    const starts = [{ start: '', from: 0 }]
    let length = 0
    for (let n = 0; n < letters.length; n++) {
      length += letters[n]?.length ?? 0
      if (letters[n] === sep) starts.push({ start: name.slice(0, length), from: n + 1 })
    }
    return { name, letters, starts }
  })
}

/** The system does not tell capitals from small letters in names, like macOS and Windows. */
const CASELESS = process.platform === 'darwin' || process.platform === 'win32'

/** A letter of ASCII that `globSteps` takes as itself, never for more, nor in a class or braces: not * ? [ ] { } , \\ /. */
function plainLetter(code: number): boolean {
  return code >= 0x20 && code <= 0x7e && !'*?[]{},\\/'.includes(String.fromCharCode(code))
}

/** A name as the system compares it, without capitals where it does not tell them apart, see `CASELESS`. */
function caseless(name: string): string {
  return CASELESS ? name.normalize('NFC').toLowerCase() : name
}

/** What the templates of a word name, see `namingOf`. */
interface Naming {
  /** Any path: a template whose place Vecdo cannot tell, like a relative one after cd to a folder it cannot tell. */
  any: boolean
  /** The places of its templates without globs, but those of `within`. */
  places: Set<string>
  /** The same, as the system compares them. */
  folded: Set<string>
  /**
   * Those right in a folder of the folder of the call, by their names after it, as the system compares them, so that
   * the up to 1024 of a word need not be made whole: that folder with its separator (`place`, and `folded`).
   */
  within?: { place: string; folded: string; names: Set<string>; own: Set<string> }
  /** Their places on the disk, through links, found when a folder that holds a path is first asked. */
  real?: Set<string>
  /**
   * Its templates with globs by the folder that a path must start with to match them, as the system compares names: ''
   * or a folder with its separator; and then by the letters of their name before the first glob (`byLead`), which the
   * automaton takes one by one as they are, so that a path is tried only with the globs whose letters it has next, of
   * each length in `lengths`. The re-check of f88aa84b found each of the 1024 words of a loop, like "$f"*1* of
   * for f in a0 … a999, tried with every script of a line.
   */
  globs: Map<string, { lengths: number[]; byLead: Map<string, NamedGlob[]> }>
  /** What `mayName` answered for each path, with `held ` before it where the place may hold it. */
  answers?: Map<string, boolean>
}

/**
 * A glob of a template after its folder, with the steps of its automaton once a path needs them. `tail`: the letters
 * that it ends with, which the path then ends with too, or '' where Vecdo does not take them; `middle`: the longest of
 * the others that are each a step of their own in a row, which the path then has too.
 */
interface NamedGlob {
  text: string
  tail: string
  middle: string
  steps?: GlobStep[]
}

/**
 * What the templates of a word name, found once for each word, place and the lines judged so far: its places without
 * globs as one set, so that a path is one look, and its globs. Each path asked again of every template of a loop of
 * many words, a line of many writes and runs took seconds and was asked, as the re-check of 6e5d0c08 found.
 */
function namingOf(word: string, at: Place): Naming {
  // Kept for the place of the call, which holds all that it depends on but the lines judged so far (`versionOf`).
  const version = versionOf(word)
  const kept = judging?.naming
  let words = kept?.get(at)
  if (kept && !words) {
    words = new Map()
    kept.set(at, words)
  }
  const found = words?.get(word)
  if (found?.version === version) return found.naming
  const naming = namesOf(word, at)
  words?.set(word, { version, naming })
  return naming
}

function namesOf(word: string, at: Place): Naming {
  const naming: Naming = { any: false, places: new Set(), folded: new Set(), globs: new Map() }
  // The glob of a template after the folder that a path must start with, as the system compares names.
  const glob = (start: string, text: string) => {
    // The letters before the first and after the last that `globSteps` takes for more than itself, or that may be in a
    // class or braces: each is a step of its own, right after the folder or right before the end. Only ASCII, which has
    // capitals the same way alone, and which ANY is not.
    let lead = 0
    while (lead < text.length && plainLetter(text.charCodeAt(lead))) lead++
    let tail = text.length
    while (tail > lead && plainLetter(text.charCodeAt(tail - 1))) tail--
    const fold = (letters: string) => (CASELESS ? letters.toLowerCase() : letters)
    // Between them, outside a class, like [a-z], and in no glob with braces, whose words are each but one way.
    let middle = ''
    if (!text.includes('{')) {
      let from = lead
      for (let n = lead; n <= tail; n++) {
        if (n < tail && plainLetter(text.charCodeAt(n))) continue
        if (n - from > middle.length) middle = text.slice(from, n)
        const end = text[n] === '[' ? text.indexOf(']', n + 2) : -1
        if (end >= 0) n = end
        from = n + 1
      }
    }
    const found: NamedGlob = { text, tail: fold(text.slice(tail)), middle: fold(middle) }
    let globs = naming.globs.get(start)
    if (!globs) {
      globs = { lengths: [], byLead: new Map() }
      naming.globs.set(start, globs)
    }
    const key = fold(text.slice(0, lead))
    const same = globs.byLead.get(key)
    if (same) same.push(found)
    else {
      globs.byLead.set(key, [found])
      if (!globs.lengths.includes(lead)) globs.lengths.push(lead)
    }
  }
  // A name in folders of the folder of the call, without . or .. and with one / between them, is there as `placeOf` makes
  // it, without resolving each of up to 1024 again, and as the system compares names after that folder: the separator
  // before it joins no letters and ends what capitals depend on.
  const folder = resolve(at.folder)
  const place = folder.endsWith(sep) ? folder : `${folder}${sep}`
  const within = { place, folded: caseless(place), names: new Set<string>(), own: new Set<string>() }
  const starts = new Map<string, string>()
  const simple = /^(?:[^\\/:~$`]+\/)*[^\\/:~$`]+$/
  const dots = /(?:^|\/)\.\.?(?:\/|$)/
  for (const template of templatesOf(word, at)) {
    const first = firstSpecial(template)
    if (first < 0) {
      if (at.unsure && !isAbsolute(template) && !template.startsWith('~')) return { ...naming, any: true }
      if (simple.test(template) && !dots.test(template)) {
        const own = sep === '/' ? template : template.replaceAll('/', sep)
        within.own.add(own)
        within.names.add(caseless(own))
        naming.within = within
        continue
      }
      const place = placeOf(template, at)
      naming.places.add(place)
      naming.folded.add(caseless(place))
      continue
    }
    if (first === 0 && template[0] === ANY) {
      glob('', template)
      continue
    }
    const literal = template.slice(0, first)
    const cut = Math.max(literal.lastIndexOf('/'), sep === '\\' || at.dialect !== 'sh' ? literal.lastIndexOf('\\') : -1)
    if (at.unsure && !isAbsolute(literal) && !literal.startsWith('~')) return { ...naming, any: true }
    const base = cut >= 0 ? placeOf(literal.slice(0, cut + 1), at) : at.folder
    const prefix = base.endsWith(sep) ? base : `${base}${sep}`
    let start = starts.get(prefix)
    if (start === undefined) {
      start = caseless(prefix)
      starts.set(prefix, start)
    }
    glob(start, template.slice(cut + 1))
  }
  return naming
}

/**
 * Whether a place of the templates holds a path, as a folder that it is in: by their names, `path` starting with
 * `place/`, or on the disk through links, like `isInside`. Each by one look for each folder above the path.
 */
function heldBy(naming: Naming, path: string): boolean {
  // The texts before each separator, which are exactly those that `text` starts with, followed by a separator.
  const above = (text: string) => {
    const folders: string[] = []
    for (let n = 0; n < text.length; n++) if (text[n] === sep) folders.push(text.slice(0, n))
    return folders
  }
  const { within } = naming
  const named = (folder: string) =>
    naming.places.has(folder) ||
    (within !== undefined && folder.startsWith(within.place) && within.own.has(folder.slice(within.place.length)))
  if (above(path).some(named)) return true
  naming.real ??= new Set(
    [...naming.places, ...[...(within?.own ?? [])].map((own) => `${within?.place}${own}`)].map(real),
  )
  const whole = real(path)
  const held = naming.real
  return [...above(whole), whole].some((folder) => named(folder) || held.has(folder))
}

/**
 * Whether a line names variables, functions, aliases or commands in a way that Vecdo cannot read, as the re-review of
 * ad28958 found (R6-2): a name built from other text, like export "${x}_DIR=…", printf -v "$n" or declare "$x=…"; a
 * nameref; eval of anything but what a tool prints to set up a shell; or the tables of zsh, like functions[pyenv]=…,
 * aliases[…]=… or commands[…]=…, hash name=path, enable -f and zmodload, which add commands. Then no variable of the
 * line has a value that Vecdo knows, and no file that sets up a shell nor what a tool prints is trusted.
 */
function buildsNames(line: string): boolean {
  const known = buildsNamesCache.get(line)
  if (known !== undefined) return known
  let calls: Call[]
  try {
    calls = callsIn(line, 'sh')
  } catch {
    calls = []
  }
  const literal = /^[A-Za-z_]\w*(\[[^\]$`]*\])?\+?$/
  // A name that the line sets, which its text spells as it is: not HO""ME, HO\ME or HO''ME (B2).
  const unspelled = (name: string) =>
    /^[A-Za-z_]\w*$/.test(name) && !new RegExp(`(?:^|[^\\w$\\{])${name}(?!\\w)`).test(line)
  const named = (word: string) => unspelled(/^[A-Za-z_]\w*/.exec(word)?.[0] ?? '')
  const builds =
    /(?:^|[\s;&|({])(functions|aliases|galiases|saliases|commands|builtins|nameddirs|userdirs|parameters)\[[^\]]*\]\+?=/.test(
      line,
    ) ||
    calls.some(({ words }) => {
      // Variables set before the program, like HO""ME=/tmp/x zsh, and the name of for and select.
      const set = words.findIndex((word) => !ASSIGNMENT.test(word))
      if (words.slice(0, set < 0 ? undefined : set).some(named)) return true
      // And those that a wrapper sets, like env HO""ME=/tmp/x zsh or sudo HO""ME=…, as the freedom fixes A3 found.
      if (set >= 0 && Object.keys(runs(words.slice(set)).env).some(unspelled)) return true
      if (/^(for|select)$/.test(words[0] ?? '') && named(words[1] ?? '')) return true
      const own = set > 0 ? words.slice(set) : words
      const from = own.findIndex((word) => !PASSED.has(word))
      const [first = '', ...args] = from > 0 ? own.slice(from) : own
      const program = programOf(first)
      // One that is joined to its option, like D of printf -vD, stands nowhere as a name.
      const { next, joined } = namedByOptions(program, args)
      if (joined.length > 0 || next.some((name) => !literal.test(name) || named(name))) return true
      if (program === 'eval') return !args.every((arg) => /^\$\(.*\)$/s.test(arg) && printedSetup(arg, line) !== null)
      if (program === 'enable') return args.some((arg) => /^-\w*f/.test(arg))
      if (program === 'zmodload') return true
      if (program === 'hash') return args.some((arg) => arg.includes('='))
      if (program === 'alias')
        return args.some((arg) => arg.includes('=') && !literalAlias.test(arg.split('=')[0] ?? ''))
      if (/^(export|declare|typeset|local|readonly|integer|float|unset)$/.test(program)) {
        if (args.some((arg) => /^[-+]\w*n/.test(arg))) return true // a nameref
        return args.some((arg) => !/^[-+]/.test(arg) && (!literal.test(arg.split('=')[0] ?? '') || named(arg)))
      }
      if (program === 'read' || program === 'getopts' || program === 'mapfile' || program === 'readarray') {
        return args.some((arg) => /[$`]/.test(arg) || (!arg.startsWith('-') && named(arg)))
      }
      if (program === 'let') return args.some((arg) => /[$`]/.test(arg))
      return false
    })
  buildsNamesCache.set(line, builds)
  if (buildsNamesCache.size > 500) buildsNamesCache.clear()
  return builds
}
const buildsNamesCache = new Map<string, boolean>()
/** The name of an alias that Vecdo reads, like ll of alias ll='ls -la'. */
const literalAlias = /^[\w.:@%+-]+$/

/**
 * What a call writes to a file: its text when its words say it all, `null` when Vecdo cannot tell, and `undefined`
 * when it does not write it. `append`: it adds to its end, like >>. `built`: a program that builds others writes it.
 * `told`: Vecdo cannot tell, but who reads the line can, see `withFilesNow`.
 */
function writeOf(
  { call, at }: Placed,
  path: string,
): { text: string | null; append: boolean; built?: boolean; told?: boolean } | undefined {
  judgingWork.writes++
  const { own, ran } = ownWords(call)
  const named = once(standing ? 'named shown' : 'named', path, () => {
    const name = basename(path).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    // Without capitals where the system does not tell them apart, like C.SH for c.sh on a Mac.
    const flags = process.platform === 'darwin' || process.platform === 'win32' ? 'i' : ''
    // For whoever is shown the file as it is now, also after an option without a space, like sort -ox.sh, and in code,
    // like open(F,">x.sh").
    const before = standing ? '^|[^\\w.-]|^-\\w+' : `^|[\\\\/\\s'"=:,(@]`
    return new RegExp(`(${before})${name}($|[^\\w.-])`, flags)
  })
  // Also ~- of sh, the folder before the last cd, and ~+ where Vecdo does not know the folder.
  const unknown = at.dialect === 'cmd' ? /[%!]/ : /[$`]|^~[+-](?=\/|$)/
  // A word that may be other text when the line runs, see `mayName`.
  const special = at.dialect === 'sh' ? /[$`*?[{]/ : /[$`%!*?]/
  for (const output of call.outputs ?? []) {
    const place = placeOf(output, at)
    // Also through a link that is there, like out.txt made a link to the script by a turn before, or a hard link.
    if (place === path || (!unknown.test(output) && sameFile(place, path)))
      return {
        text: literalOf({ ...call, words: own }, at.dialect, at),
        append: call.appends?.includes(output) === true,
      }
    // A place that Vecdo cannot tell, which names the file, like "$PWD/x.sh", "${D:-.}/x.sh" or "$(echo x.sh)", or $()
    // whose text is in the line: what is there after it is not known.
    if (unknown.test(output) && (named.test(output) || (output.includes('$()') && named.test(at.line ?? ''))))
      return { text: null, append: false }
    // Nor one whose name Vecdo cannot read, like "$n.sh", "$(printf c).sh" or c.s?, as the re-review of ad28958 found
    // (R6-4), nor one of the same name where a link on the way may lead to the script: one that Vecdo cannot place, or
    // one that the line may make, as another call of it changes files, like ln -s or tar x. Links that are there already
    // `sameFile` follows, so that a package.json of a new package, like echo '…' > packages/new/package.json, is
    // another file than that of the workspace (S-8).
    const last = output.split(/[\\/]/).at(-1) ?? ''
    if (special.test(output) && mayName(output, path, at)) return { text: null, append: false }
    if (!special.test(last) && named.test(`/${last}`)) {
      const placed = !at.unsure || isAbsolute(output) || output.startsWith('~')
      if (
        !placed ||
        unknown.test(output) ||
        sameFile(dirname(place), dirname(path), true) ||
        othersChangeFiles(call, false)
      )
        return { text: null, append: false }
    }
  }
  const program = nameOfProgram(ran.path, at.dialect)
  const { args } = ran
  const names = (word: string) => placeOf(word, at) === path
  if (program === 'tee' || program === 'tee-object') {
    const targets = args.filter((arg) => !arg.startsWith('-'))
    if (targets.some(names)) {
      const append = args.some((arg) => /^(-a|--append|-append)$/i.test(arg))
      return { text: inputOf({ ...call, words: own }, at.dialect, at), append }
    }
  }
  const into = unpacksInto(program, isTar(program) ? withTarOptions(args, ran.env, at) : args, at)
  if (into === '') return undefined
  if (into !== undefined) {
    // An archive tool writes only into the folder that it unpacks into, when nothing else in the line changes files in a
    // way that Vecdo does not read, like a link from there to another folder, as the re-review of 65dbce5 asked (R5-3).
    // Nor through a link that is in that folder already, like fixtures/s -> ../scripts that a turn made before, which
    // GNU tar and Info-ZIP may follow, as the re-review of ad28958 found (S6-1).
    const known = into !== null && !othersChangeFiles(call, false)
    return known && !isInside(path, into) && !isInside(realOf(path), realOf(into)) && !linksTo(into, path)
      ? undefined
      : { text: null, append: false }
  }
  if (onlyTalks(call, at)) return undefined
  if (program === 'git') {
    const kept = gitKeeps(call, args, at, path)
    if (kept !== undefined) return kept ? undefined : { text: null, append: false }
    // git add x.sh, git diff x.sh or git commit -m "… x.sh" only read the files that they name.
    if (gitOnlyLooks(args, at)) return undefined
  }
  // Nor a call that only sets variables, like P=./x.sh before "$P", whose value names the file. What $(…) in it runs is a
  // call of its own in sh, like git remote get-url origin of R=$(git remote get-url origin).
  const runsInIt = (word: string) => at.dialect !== 'sh' && /\$\(|`|[<>]\(/.test(word)
  if (own.length > 0 && own.every((word) => ASSIGNMENT.test(word) && !runsInIt(word))) return undefined
  // What $(…) in it runs is a call of its own, by which whoever is shown the file as it is now tells it.
  if (standing && ran.path === '' && ran.inner === null) return undefined
  if (changesFiles(program, args)) return { text: null, append: false }
  // The names of these start with one that they get, like x.saa of split notes.txt x.s.
  if (standing && /^g?c?split$/.test(program)) return { text: null, append: false }
  // npm pkg set scripts.test=… and npm set-script write a package.json without naming it, as the review of c8796fd
  // found npm pkg set … && npm test free (B6): any, as -w and --workspaces choose others.
  if (basename(path) === 'package.json' && writesManifest(program, args)) return { text: null, append: false }
  if (COPIES.has(program) || DOWNLOADS.test(program)) {
    // Into a folder that holds it, like cp -r /tmp/new/. ./scripts or aws s3 sync s3://… ./scripts.
    const option = args.findIndex((arg) => /^(-t|--target-directory|-destination|--output-dir)$/i.test(arg))
    const joined = args.find((arg) => /^--(target-directory|output-dir)=/.test(arg))
    const positional = args.filter((arg) => !/^-/.test(arg) && !(at.dialect !== 'sh' && /^\/[a-z?]/i.test(arg)))
    // The last word of curl is an address, never where it writes: that is its -o, which counts below by its name.
    const last = program === 'curl' ? undefined : positional.at(-1)
    const target = option >= 0 ? args[option + 1] : joined ? joined.slice(joined.indexOf('=') + 1) : last
    // Also one whose name Vecdo cannot read, like "$d" after read d, or a link there to the folder of the script.
    if (target !== undefined && mayName(target, path, at, true)) return { text: null, append: false }
    // For whoever is shown the file as it is now, any that Vecdo cannot tell, like "$R/" of R=$(git rev-parse …).
    if (standing && target !== undefined && templatesOf(target, at).some((one) => firstSpecial(one) >= 0))
      return { text: null, append: false }
    if (target !== undefined && !unknown.test(target)) {
      const place = realOf(placeOf(target, at))
      if (place === realOf(path) || realOf(path).startsWith(`${place}${sep}`)) return { text: null, append: false }
      if (standing && caseless(realOf(path)).startsWith(caseless(`${place}${sep}`)))
        return { text: null, append: false }
    }
    // Names that the server chooses, like those of wget -r -nH … or curl -OJ …, as the review of c8796fd found (B4).
    const chosen = namedByServer(program, args, at)
    if (chosen === null) return { text: null, append: false }
    if (chosen !== undefined) {
      const there = realOf(chosen.folder)
      if (chosen.direct ? realOf(dirname(path)) === there : isInside(realOf(path), there))
        return { text: null, append: false }
    }
  }
  // The output of an older build says nothing of what the line itself builds before it runs it.
  if (standing && buildsInto(program, args, path, at)) return { text: null, append: false }
  // A program that may write a file that it names, like python -c "open('x.sh', 'w')…", curl -o x.sh or go build -o.
  // For whoever is shown the file as it is now, nor one that can write none, see `writesNone`. Nor what a loop goes over,
  // like f of for f in $(git ls-files): what stands in the loop is a call of its own.
  const isLoop = at.dialect === 'sh' && /^(?:for|select|case|esac|done|fi)$/.test(program)
  if (KEEPS_FILES.has(program) || isLoop || (standing && writesNone(program, args))) return undefined
  // Nor one that only prints what it reads, like sed -n 1,9p x.sh before sh x.sh. But awk may write a file whose name it
  // makes, like print $2 > $1.
  const prints = at.dialect === 'sh' && !standing ? onlyPrints({ call, at }, program, args, own) : false
  if (prints !== false) return prints ? undefined : { text: null, append: false }
  // What a script or a program of npm run and pnpm vitest writes, their own lines tell. Not asked while that is looked for
  // for another one of them, whose package.json this one may write too: with each of them it took several times as long.
  if (standing && findingWrites.size < 2 && /^(npm|pnpm|yarn)$/.test(program) && isLineOfItsOwn(program, args, at))
    return undefined
  // Nor eval of what a tool prints to set up a shell, like eval "$(direnv export bash)", which only sets variables and
  // functions, as before npm test, whose package.json is then read (S-8).
  if (program === 'eval' && printsSetup(args.join(' ').trim(), at)) return undefined
  // One that gets its names from its input, through xargs, or that find runs with them, like xargs sed -i or
  // find … -exec sed -i {} +, or parallel: they may be the script, as the re-review of ad28958 found (R6-4).
  // Not when the names come from find, through a pipe or its own -exec, whose folders and names cannot be the file, as
  // the review of c8796fd found find src -name '*.ts' | xargs sed -i asked of package.json (S4). Nor of a shell that runs
  // a line of its own, like xargs sh -c 'grep x "$1"' _: that counts by itself.
  const before = own.slice(0, own.length - args.length - 1)
  const xargs = at.dialect === 'sh' && SHELLS.has(program) ? xargsOf(call, ran.path) : null
  if (before.some((word) => programOf(word) === 'xargs') && !(xargs && isShellOfItsOwn(xargs, args))) {
    const producer = call.piped === true ? call.producer : undefined
    const fromFind =
      producer !== undefined &&
      nameOfProgram(producer.words[0] ?? '', at.dialect) === 'find' &&
      !before.some((word) => /^(-a|--arg-file)/.test(word))
    if (!fromFind || findMayName(producer.words.slice(1), path, at)) return { text: null, append: false }
  }
  if (program === 'parallel') return { text: null, append: false }
  if (program === 'find') {
    const runs = args.flatMap((arg, index) => (/^-(exec|execdir|ok|okdir)$/.test(arg) ? [args[index + 1] ?? ''] : []))
    if (runs.some((ran) => !KEEPS_FILES.has(nameOfProgram(ran, at.dialect))) && findMayName(args, path, at))
      return { text: null, append: false }
  }
  // Not the script that it runs, by its own name or as the file of a shell, like ./x.sh or bash x.sh, nor a shell that
  // only reads it, like bash -n x.sh: what a script writes is in its own lines, which count too, as the re-review of
  // 65dbce5 asked (R5-3).
  const skipped = new Set<number>()
  const first = own.length - args.length - 1
  if (SHELLS.has(program) && shellRuns(args) === 'nothing') return undefined
  if (own[first] === ran.path) {
    skipped.add(first)
    const takes = SHELLS.has(program) ? shellRuns(args) : null
    if (typeof takes === 'object' && takes !== null && 'file' in takes)
      skipped.add(first + 1 + args.indexOf(takes.file))
    for (const index of choosesPackages(program, args)) skipped.add(first + 1 + index)
  }
  // The file of curl also without a space after its option, like -opackage.json or -sLopackage.json.
  const joinedTo = program === 'curl' ? args.flatMap((arg) => /^-[^-o]*o(.+)$/s.exec(arg)?.[1] ?? []) : []
  const words = [...own.filter((_, index) => !skipped.has(index)), ...joinedTo]
  // By a name that Vecdo cannot read, like *.sh of sed -i, "$f" after read f or --out="$n.sh", as the re-review of
  // ad28958 found (R6-4), or by a link to it that is there already.
  const parts = (word: string) => (/^-[^=]*=/.test(word) ? [word, word.slice(word.indexOf('=') + 1)] : [word])
  const isLinkToIt = (part: string) => {
    if (part.startsWith('-') || part === '' || part.includes('\n')) return false
    const isOne = isLink(placeOf(part, at)) || (standing !== null && isLink(path))
    return isOne && realOf(placeOf(part, at)) === realOf(path)
  }
  const maybe = words.some((word) =>
    parts(word).some((part) => (special.test(part) ? mayName(part, path, at) : isLinkToIt(part))),
  )
  // For whoever is shown the file as it is now, also a program that says that it writes all of a folder that holds it,
  // like npx prettier --write . before it.
  const within = standing !== null && writesFolder(program, args, path, at)
  // Nor does Vecdo tell which files code writes that it takes from a folder or an archive, like copytree of python.
  if (standing && WRITES_MANY.test(runsCode(call, at)?.text ?? '')) return { text: null, append: false }
  if (!maybe && !within && ![...words, call.stdin].some((text) => named.test(text))) return undefined
  // What a function of the line writes, like f "$1" of f() { cut -c1 "$1"; }, its own calls tell.
  if (at.dialect === 'sh' && !standing && runsFunction(program, at)) return undefined
  const built =
    BUILDS.test(program) && !DOWNLOADS.test(program) && own.some((word) => /^(-o|--output|--outfile|-out)/.test(word))
  if (!standing || built) return { text: null, append: false, built }
  // They can tell what becomes of it where all of the code that writes it stands in the line. Else only where no word
  // names the file: each that has its name names another one, like tsc of npx tsc for node_modules/.bin/tsc, or the code
  // that the call runs, which is shown too, see `showRuns`. Nor a glob or a variable that may be the file, as the review
  // of this found some-tool --write scripts/*.sh before sh scripts/build.sh shown as it was. A variable that Vecdo
  // cannot tell counts as the file, also for a program whose code is shown, like node x.mjs "$F".
  const moves = at.unsure || args.some((arg) => /^(-C|--(dir|cwd|prefix|directory|root))(=|$)/.test(arg))
  const code = runsCode(call, at)?.files.includes(path)
  const isIt = (part: string) => {
    if (!special.test(part))
      return (
        isLinkToIt(part) || (named.test(part) && (moves || !isPlain(part) || sameFile(placeOf(part, at), path, true)))
      )
    // An address, or one that ends otherwise, like out/$i.png, is not the file, whatever its variable is.
    if (/^(?!file:)[a-z][\w+.-]+:\/\//i.test(part)) return DOWNLOADS.test(program) && named.test(part)
    const end = part.replace(/^.*(\$\w+|\$\{[^}]*\}|[$`*?[\](){}])/s, '')
    // Also code with a variable that names it, like python3 -c "open('x.sh', 'w').write('$B')".
    return named.test(part) || (caseless(path).endsWith(caseless(end)) && mayName(part, path, at))
  }
  const itself = words.some((word) =>
    // In quotes its $ is text, like that of awk, but it may still name the file.
    call.literal?.get(word) === true
      ? named.test(word)
      : [...parts(word), ...(/^-\w[^=]/.test(word) ? [word.slice(2)] : [])].some(
          (part) => isIt(part) && !(code && isPlain(part)),
        ),
  )
  const told =
    program === 'rm' || codeStandsInLine(call, program, args, at) || !(itself || within || named.test(call.stdin))
  return { text: null, append: false, built, told }
}

/** Whether a word is only the name of a file, without a letter that means more. */
const isPlain = (word: string) => /^[\w@.+~/][\w@.+~/-]*$/.test(word)

/**
 * Whether a call writes the files of a folder that holds a path, like prettier --write ., eslint --fix, or black . and
 * ruff format ., which do it without a word for it.
 */
function writesFolder(program: string, args: string[], path: string, at: Place): boolean {
  const verb = args.find((arg) => !arg.startsWith('-')) ?? ''
  const formats =
    /^(black|isort|swiftformat|oxfmt|rustfmt)$/.test(program) ||
    (/^(ruff|dprint|deno)$/.test(program) && /^(format|fmt)$/.test(verb))
  const says = args.some((arg) => /^(-\w*[wi]|--(write|fix|in-place|apply|unsafe)[\w-]*(=.*)?)$/.test(arg))
  const looks = args.some((arg) => /^--(check|check-only|diff|dry-run|lint)(=|$)/.test(arg))
  if (!says && !(formats && !looks)) return false
  const named = args.filter((arg) => !arg.startsWith('-') && (/[$`*?[{]/.test(arg) || exists(placeOf(arg, at))))
  if (named.length === 0) return isInside(path, at.folder)
  // Of a glob, the folder before it, as **/ of such a program goes deeper than that of a shell.
  return named.some((arg) =>
    isInside(realOf(path), realOf(placeOf(/[$`*?[{]/.test(arg) ? arg.replace(/[^/]*[$`*?[{].*$/s, './') : arg, at))),
  )
}

/**
 * Whether the code that a call of sed, of awk or of a program of a language runs stands in the line to its last letter,
 * like in sed -i 's/a/b/' x.sh or after python3 - <<'EOF': then the line says itself what becomes of a file that it
 * writes. Not with a variable or a command in it, like sed -i "s/a/$B/", which is only known when the line runs.
 */
function codeStandsInLine(call: Call, program: string, args: string[], at: Place): boolean {
  const isText = (word: string) => !/[$`]/.test(word) || call.literal?.get(word) === true
  if (program === 'sed' || program === 'gsed')
    return sedCode(args)?.every((each) => isText(each) && onlyEdits(each)) === true
  // What awk prints comes from the files that it reads, but for its own with -i inplace.
  if (AWK.test(program))
    return (
      args.includes('inplace') &&
      !codeLines(program, args, false).unread &&
      args.every((arg) => isText(arg) && !arg.includes('>'))
    )
  const code = runsCode(call, at)
  if (code?.whole !== true || TAKES_TEXT.test(code.text)) return false
  // How a program of another language reads a file Vecdo does not know. Of perl also what `…`, open and <…> give, which
  // in JavaScript is only text.
  if (!/^(python|perl|node|deno|bun|tsx|ts-node|vite-node|jiti)/.test(program)) return false
  if (program === 'perl' && /`|<\$?\w*>|\b(qx|open|IO|File|read\w*|getc)\b/.test(code.text)) return false
  // Of another file that it reads the text may go there, like Path("x.sh").write_text(Path("a.txt").read_text()), so that
  // one is shown too, also one that it gets as a word. Not one that it only writes, like "$F" of open(sys.argv[1], "a").
  const reads = /read|\bload|(?<!write|append)file\w*\s*\(|\bgetlines?\b|fromtxt|\bopen\s*\([^,]*\)/i.test(code.text)
  if (reads && MAKES_NAMES.test(code.text)) return false
  const given = reads ? args.filter((arg) => !code.words.includes(arg)) : []
  if (given.some((arg) => /[$`*?[{]/.test(arg) && call.literal?.get(arg) !== true)) return false
  // Of --from=a.txt what stands after the sign too.
  const words = [...stringsOf(code.text).map((text) => text.slice(1, -1)), ...given]
  for (const word of words.flatMap((one) => [one, one.slice(one.indexOf('=') + 1)])) {
    const file = placeOf(word, at)
    if (word !== '' && !word.includes('\n') && lstatOf(realOf(file))?.isFile()) standing?.add(file)
  }
  return true
}

/** Whether all commands of a code of sed only change lines by what stands in it, never by another file, like r and w. */
function onlyEdits(code: string): boolean {
  // Not where a / stands in brackets, like [/], which ends the pattern for one sed and not for another.
  const address = String.raw`(?:\d+|\$|/(?:\\.|\[(?:\\.|[^\]/\\\n])*\]|[^/\\[])*/I?)`
  const pattern = String.raw`(?:\\[^]|\[(?:\\[^]|(?!\1)[^\]\\\n])*\]|(?!\1)[^\\[])*`
  const change = String.raw`s([^\w\s\\])${pattern}\1(?:\\[^]|(?!\1)[^\\])*\1[gIipm\d]*`
  const one = new RegExp(
    String.raw`(?:${address}(?:,(?:${address}|\+\d+))?\s*!?\s*)?(?:${change}|[aic]\\?[^\n]*(?:\\\n[^\n]*)*|[dpnNGhHxDP=q]|\{|\})?[\s;]*`,
    'y',
  )
  let at = /^\s*/.exec(code)?.[0].length ?? 0
  while (at < code.length) {
    one.lastIndex = at
    const [found = ''] = one.exec(code) ?? []
    if (found === '') return false
    at += found.length
  }
  return true
}

/**
 * Code that puts the name of a file together, so that no text in it says which one it is: by a function, by the / of
 * Path("docs") / "a.txt", or from a text that is a part of a name, like "docs/", ".txt" and "docs/%s.txt".
 */
const MAKES_NAMES = new RegExp(
  [
    String.raw`\b(join|resolve)\s*\(\s*(["'\x60][^"'\x60\n]*["'\x60]|[\w.$]+)\s*,|\bpath\.(join|resolve)\b|\bjoinpath\b`,
    String.raw`\bwith_(name|stem|suffix)\b|\.parents?\b|__(file|dirname|filename)|import\.meta|[\w)\]]\s*\/\s*[rf]{0,2}["']`,
    String.raw`\b(open|Path|\w*File\w*)\s*\([^),]*[+%]`,
    String.raw`(?<quote>["'\x60])(\.\w{1,5}|[\w./-]*\/|[\w./-]*(%[sd]|\$?\{[^}"'\x60\n]*\})[\w./{}$%-]*)\k<quote>`,
  ].join('|'),
  'i',
)
/** Code that takes text from elsewhere than the files that it names, like a download, a command, its input or a copy. */
const TAKES_TEXT =
  /\b(web_?socket\w*|socket\w*|aiohttp|axios|undici|ftplib|paramiko|sqlite\w*|connect\w*|prompt|environ\w*|urlopen|urlretrieve|urllib|requests|httpx|https?|fetch|subprocess|popen|check_output|exec\w*|spawn\w*|system|stdin|input\(|shutil|copy\w*|rename\w*|getenv|(process|deno|bun|meta)\.env|createReadStream|fileinput|os\.replace|zipfile|tarfile|r?glob|iterdir|listdir|scandir|readdir\w*)\b|\b(cp|cpSync|move\w*|\w*link\w*)\(|\.replace\(\s*["'][^"']*["']\s*\)|\b(open|read\w*)\s*\(\s*0|\bENV[[{]/i
/** Code that writes files that it does not name, like all those of a folder or an archive. */
const WRITES_MANY = /\b(copytree|copy_tree|extractall|extract|unpack_archive|cpSync|cp)\s*\(/

/** The code that sed gets in its words: `null` where Vecdo cannot tell, or where it is in a file. */
function sedCode(args: string[]): string[] | null {
  if (args.some((arg) => /^(-\w*f|--file)/.test(arg))) return null
  const given = args.flatMap((arg, n) => {
    if (/^-\w*e$|^--expression$/.test(arg)) return [args[n + 1] ?? '$']
    const [, joined] = /^(?:-\w*?e|--expression=)(.+)$/s.exec(arg) ?? []
    return joined === undefined ? [] : [joined]
  })
  if (given.length > 0) return given
  // The first word, after the ending of a copy that -i of macOS takes, like '' or .bak.
  const first = args.find((arg) => arg !== '' && !/^-|^\.\w+$/.test(arg))
  return first === undefined ? null : [first]
}

/**
 * The code as the sed of macOS reads its words: the one after -i is the ending of a copy, whatever it says, and from the
 * first one that is no option on, none is one. So in sed -i p wx.sh notes.txt the code is wx.sh, which writes x.sh, as
 * the last look at this found.
 */
function sedCodeOfMac(args: string[]): string[] {
  const codes: string[] = []
  let n = 0
  for (; n < args.length; n++) {
    const word = args[n] ?? ''
    if (word === '--' || !/^-./.test(word)) break
    // The first of its letters that takes a value has the rest of the word, or else the next one.
    const [, letter, rest] = /^-[^efiI-]*([efiI])(.*)$/s.exec(word) ?? []
    const value = letter && (rest || (args[++n] ?? ''))
    if (letter === 'e' && value !== undefined) codes.push(value)
  }
  if (args[n] === '--') n++
  return codes.length > 0 ? codes : args.slice(n, n + 1)
}

/**
 * Whether whoever is shown the line can tell all that sed does with files: its w and r write and read one that no word
 * of the line is, like wx.sh. What its e runs is a line of its own.
 */
function sedIsShown(call: Call, program: string, args: string[], at: Place): boolean {
  const codes = sedCode(args)
  if (!codes?.every((code) => onlyEdits(code) || /^\s*(\d+|\$)?\s*e\s[^\n]+$/.test(code))) return false
  if (!showNamed(codes.join('\n'), args, at, 'sed')) return false
  if (process.platform !== 'darwin' || program !== 'sed') return true
  // The name of a file that its own sed takes for code is a mistake that changes nothing, but for what may name another.
  const touches = (code: string) => /^[^a-z._]|^[wr]|^s(.).*\1.*\1|[^\w@.+~/*?[\]-]/is.test(code)
  return !sedCodeOfMac(args)
    .filter((word) => !codes.includes(word))
    .some((word) => (call.literal?.get(word) === true ? [word] : templatesOf(word, at)).some(touches))
}

/**
 * Whether a build of a call may write a file of code anew: any .js, because the settings of tsc say where it goes, one
 * in a folder for what builds make, or that the call names for it, or that has its source beside it, like x.mjs of
 * x.mts. What other builds write nobody is asked about here, because Vecdo does not know them, see `showRuns`.
 */
function buildsInto(program: string, args: string[], path: string, at: Place): boolean {
  const verb = args.find((arg) => !arg.startsWith('-')) ?? ''
  const builds = /^(tsc|tsgo|vue-tsc)$/.test(program)
    ? !emitsNone(args) && !args.some((arg) => /^(--(version|help|init|showConfig|listFilesOnly)|-[vh])$/i.test(arg))
    : program === 'tsc-alias' || (/^(vite|next|nest)$/.test(program) && /^(build|start)?$/.test(verb))
  if (!builds || !/\.([cm]?jsx?|json|html|css|map)$/i.test(path)) return false
  if (/\.jsx?$/i.test(path) && !/^(vite|next)$/.test(program)) return true
  if (/[\\/]\.?(dist|build|out|lib|esm|cjs|es|umd|compiled|generated|public|bundle|next)[\w.-]*[\\/]/i.test(path))
    return true
  const source = path.replace(/\.([cm]?)jsx?$/i, '.$1ts')
  if (source !== path && [source, `${source}x`].some((one) => exists(one))) return true
  return args.some((arg, n) => {
    const [, joined] = /^--?(?:outDir|out-dir|dist-dir|distDir)=(.+)$/i.exec(arg) ?? []
    const folder = joined ?? (/^--?(outDir|out-dir|dist-dir|distDir)$/i.test(arg) ? args[n + 1] : undefined)
    return folder !== undefined && (!isKnownPlace(folder, at) || isInside(path, placeOf(folder, at)))
  })
}

/** Whether tsc only checks: not with --noEmit false, which takes back what its settings say. */
function emitsNone(args: string[]): boolean {
  const option = args.findIndex((arg) => /^--?noEmit$/i.test(arg))
  return option >= 0 && !/^false$/i.test(args[option + 1] ?? '')
}

/**
 * Programs that write none of the files that they are given, but by > and >>, for whoever is shown a file as it is now:
 * with them a word like $5 of awk '{print $5}', or $i of for i in $(seq 9), is no file that the line writes.
 */
const WRITES_NONE = new Set([
  ...KEEPS_FILES,
  ...`for select case esac done fi } ) exit return break continue trap wait sleep kill pkill pgrep ps lsof date seq jq
  ffprobe pdffonts pdfinfo cut tr comm paste join nl fold column tac rev uname uptime sysctl df id whoami hostname
  sw_vers vm_stat otool`.split(/\s+/),
])
function writesNone(program: string, args: string[]): boolean {
  if (program === 'find') return !args.some((arg) => /^-(delete|exec|ok|fprint|fls)/.test(arg))
  // Its target is looked at before this, and the file that it copies stays as it is.
  if (program === 'cp') return !args.some((arg) => /^(-\w*[lst]|--)/.test(arg))
  if (program === 'tsc') return emitsNone(args)
  if (/^(eslint|oxlint|biome|prettier|mypy|pyright|flake8|pylint|vitest|jest|pytest)$/.test(program))
    return !args.some((arg) => /^(-\w*[wuo]$|--(write|fix|apply|unsafe|update|output|init))/.test(arg))
  if (program === 'sed' || program === 'gsed')
    return (
      sedCode(args)?.every((code) => !/w/i.test(code)) === true &&
      !args.some((arg) => /^(-\w*[iI]|--in-place)/.test(arg))
    )
  if (AWK.test(program)) {
    const { lines, unread } = codeLines(program, args, false)
    // -o, -p and -d of gawk write its code or its variables to a file.
    const writes = (arg: string) => arg.includes('>') || /^(-[opdD]|--(pretty|prof|dump|debug))/.test(arg)
    return lines.length === 0 && !unread && !args.some(writes)
  }
  return WRITES_NONE.has(program)
}

/** Programs that write no file but by > and >>, whatever their words are. */
const ONLY_PRINTS = new Set(
  `cut tr comm paste join nl fold column tac rev date seq ps pgrep kill pkill sleep wait df id whoami uname uptime
  sw_vers vm_stat pdfinfo pdffonts otool`.split(/\s+/),
)
/** The options with which these only print too. Any other one may write a file, like -o of sort and -i of sed. */
const PRINTS_WITH: Record<string, RegExp> = {
  sort: /^-([bcCdfghiMnRrsuVz]*([ktS].*)?|-(reverse|unique|check|stable|ignore-case|(numeric|general-numeric|human-numeric|version|month|random)-sort|zero-terminated|(key|field-separator|buffer-size|parallel)=.*))$/s,
  uniq: /^-([cdDiuz]+|[fsw]\d+|-(count|repeated|unique|ignore-case|zero-terminated))$/,
  sed: /^-([Enrsuz]*e?|-(quiet|silent|regexp-extended|null-data|separate|unbuffered|posix|expression(=.*)?))$/s,
  find: /^-(?!delete|exec|ok|fprint|fls)/,
  jq: /^-(?![a-zA-Z]*i|-in-?place)/,
}

/**
 * Whether a call only prints what it reads, by its options and its code, so that no file is another one after it, but
 * one that its > names. `null`: awk that writes a file whose name it makes, which may be any. `false` where Vecdo cannot
 * tell, like of a word that may be an option: "$x" and what comes in through xargs.
 */
function onlyPrints({ call, at }: Placed, program: string, args: string[], own: readonly string[]): boolean | null {
  if (ONLY_PRINTS.has(program)) return true
  // Code of python that stands in the line to its last letter and only reads, whatever words it gets besides.
  if (/^python/.test(program)) {
    const code = runsCode(call, at)
    return code?.whole === true && !code.unknown && code.files.length === 0 && !code.module && onlyReads(code.text)
  }
  if (own.slice(0, own.length - args.length - 1).some((word) => programOf(word) === 'xargs')) return false
  return printsByWords(program, args, (word) => call.literal?.get(word) === true)
}

/**
 * The same of sed, awk and the others by their words alone. `isLiteral`: whether a $ in a word is text. `isNoOption`:
 * whether a word that does not begin with a - is none either once the shell has put in what its $ stands for.
 */
export function printsByWords(
  program: string,
  args: string[],
  isLiteral: (word: string) => boolean,
  isNoOption = (word: string) => !/^[$`*?[{]/.test(word) || isLiteral(word),
): boolean | null {
  const isText = (word: string) => !/[$`]/.test(word) || isLiteral(word)
  if (AWK.test(program)) return awkPrints(args, isText)
  const name = program === 'gsed' ? 'sed' : program
  const known = Object.hasOwn(PRINTS_WITH, name) ? PRINTS_WITH[name] : undefined
  if (!known || !args.every((arg) => (arg.startsWith('-') ? isText(arg) && known.test(arg) : isNoOption(arg))))
    return false
  // Its second word is the file that uniq writes.
  if (name === 'uniq') return args.filter((arg) => !arg.startsWith('-')).length < 2
  return name !== 'sed' || (sedCode(args)?.every((code) => isText(code) && onlyEdits(code)) ?? false)
}

/** The same of awk, whose first word is its code: `null` where that may print into a file whose name is no text in it. */
function awkPrints(args: string[], isText: (word: string) => boolean): boolean | null {
  let at = 0
  for (; args[at]?.startsWith('-'); at++) {
    const [, joined] = /^-[Fv](.*)$/s.exec(args[at] ?? '') ?? []
    if (joined === undefined) return false
    if (joined === '') at++
  }
  const code = args.slice(0, at + 1).every(isText) ? bareAwk(args[at] ?? '') : null
  if (code === null) return /\bprintf?\b[\s\S]*>/.test(args[at] ?? '') ? null : false
  // After one of these signs a statement goes on in the next line.
  const lines = code.replace(/([,?:{]|&&|\|\|)\s*\n\s*/g, '$1 ')
  const targets = [...lines.matchAll(/\bprintf?\b[^;}\n]*?>>?\s*([^;}\n]*)/g)].map(([, target = '']) => target.trim())
  if (!targets.every((target) => target === '""')) return null
  // A command that it runs is a line of its own, and what it loads may be any.
  return targets.length === 0 && !/\bsystem\b|\||@/.test(code.replaceAll('||', ''))
}

/** Programs that run a file of code that they are given, like node x.mjs or npx tsx x.ts. */
const RUNS_CODE = /^(python\d*(\.\d+)?|node|nodejs|deno|bun|ruby|perl|php|lua|tclsh|tsx|ts-node|vite-node|jiti)$/
export const CODE_FILE = /\.([cm]?[jt]sx?|py|rb|pl|php|lua|tcl)$/i
/** Those among them that run JavaScript. */
const OF_SCRIPT = new Set(['node', 'nodejs', 'deno', 'bun', 'tsx', 'ts-node', 'vite-node', 'jiti'])

/**
 * The options of these programs that Vecdo knows: `load` runs a file or a module of the project first, `value` takes the
 * next word, and `flag` neither. With any other, Vecdo cannot tell which word is the code, or what runs before it, like
 * with -I of ruby and perl or -d auto_prepend_file=x.php.
 */
const CODE_OPTIONS: { of: RegExp; load?: RegExp; value?: RegExp; flag: RegExp }[] = [
  { of: /^python/, value: /^-[WX]$/, flag: /^-([bBdEhiIOPqRsSuvVx?]+|[WX].+|-version|-help)$/ },
  {
    of: /^(node|nodejs|tsx|ts-node|vite-node|jiti)$/,
    load: /^(-r|--require|--import|--loader|--experimental-loader|--test-reporter)$/,
    value:
      /^(-C|--(conditions|max-old-space-size|stack-trace-limit|disable-warning|unhandled-rejections|test-name-pattern|test-concurrency|test-timeout|test-reporter-destination|input-type|tsconfig))$/,
    flag: /^(-[chiv]|--(check|version|help|test|test-only|watch|expose[-_]gc|enable-source-maps|transpile-only|no-cache|no-warnings|no-deprecation|trace-[\w-]+|throw-deprecation|preserve-symlinks(-main)?|(no-)?experimental-(strip-types|transform-types|vm-modules|sqlite|require-module|detect-module|websocket|webstorage|test-[\w-]+)))$/,
  },
  {
    of: /^(deno|bun)$/,
    load: /^(-r|--(preload|require|import))$/,
    flag: /^(-[AqhvV]|--(quiet|silent|watch|hot|bun|smol|version|help|cached-only|frozen|(allow|no|unstable)-?[\w-]*))$/,
  },
  {
    of: /^ruby$/,
    load: /^-r$/,
    value: /^-[EK]$/,
    flag: /^-([wWvsUhynplai]+|W:?\w+|r[\w-]+|[EK].+|-(version|help|yjit|jit))$/,
  },
  { of: /^perl$/, flag: /^-((0[0-7]*)?[wWTtuUcsnplavhi]*(i\.\w+)?|[mM](?!lib\b).+)$/ },
  {
    of: /^php$/,
    load: /^-f$/,
    flag: /^-([nlivmhqs]|d(memory_limit|max_execution_time|display_errors|error_reporting)=\w+)$/,
  },
]

/**
 * What a call of such a program runs: the files, whether they are known, and whether its code stands in the line, like
 * of node -e or python3 - <<'EOF'. `null` for another program. As the review of this found: also a file that an option
 * loads, like node --import=./x.mjs, a module of the project, like python3 -m scripts.deploy, and code that comes in,
 * like python3 < x.py. Where Vecdo cannot tell, like with an option that it does not know, `unknown`. `whole`: its code
 * stands in the line to the last letter, without a variable of the shell in it.
 */
function runsCode(
  call: Call,
  at: Place,
): {
  files: string[]
  unknown: boolean
  inline: boolean
  whole: boolean
  text: string
  words: string[]
  module?: string[]
} | null {
  const { ran } = ownWords(call)
  const program = nameOfProgram(ran.path, at.dialect)
  if (ran.inner !== null || !RUNS_CODE.test(program)) return null
  const found = { files: [] as string[], unknown: false, inline: false, whole: false, text: '', words: [] as string[] }
  const add = (word: string) => {
    // By each value that the line gives a variable, like $F of F=x.mjs.
    const name = /^\$(?:\{(\w+)\}|(\w+))$/.exec(word)
    const files = name ? valuesFor(name[1] ?? name[2] ?? '', at)?.filter((value) => value !== '') : [word]
    if (!files?.length) found.unknown = true
    for (const file of files ?? [])
      if (/[$`*?[{]/.test(file) || (at.unsure && !isAbsolute(file))) found.unknown = true
      else found.files.push(placeOf(file, at))
  }
  // Code in a word, in which a variable may only be one whose values stand in the line too, like $F of F=x.json.
  const code = (word: string) => {
    found.inline = true
    found.words.push(word)
    found.text += `${word}\n`
    found.whole = !/[$`]/.test(word) || call.literal?.get(word) === true
    if (found.whole) return
    const rest = word.replace(/\$(?:\{(\w+)\}|(\w+))/g, (all, braced?: string, bare?: string) =>
      valuesFor(braced ?? bare ?? '', at) === null ? all : '',
    )
    if (/[$`]/.test(rest) || rest.trim() === '') found.unknown = true
  }
  const { load, value, flag } = CODE_OPTIONS.find(({ of }) => of.test(program)) ?? { flag: /^$/ }
  let { args } = ran
  if (program === 'deno' || program === 'bun') {
    const verb = args.findIndex((arg) => !arg.startsWith('-'))
    const name = args[verb] ?? ''
    if (/^(run|test|bench|serve)$/.test(name)) args = args.filter((_, index) => index !== verb)
    // What a task of deno.json or a script of package.json runs is not here, and the rest runs no file by its name.
    else if (name === 'task') return { ...found, unknown: program === 'deno' }
    else if (name === 'eval') args = ['-e', ...args.slice(verb + 1)]
    else if (/^[a-z-]+$/.test(name)) return found
    // A script of package.json, like bun run lint, is read there.
    if (program === 'bun' && !/[/.]/.test(args.find((arg) => !arg.startsWith('-')) ?? '/')) return found
  }
  let ends = false
  for (let n = 0; n < args.length; n++) {
    const arg = args[n] ?? ''
    const [, name = arg, joined] = /^(--?[^=]+)=(.*)$/s.exec(arg) ?? []
    const module = /^python/.test(program) ? /^-[A-Za-z]*m(.*)$/.exec(arg)?.[1] : undefined
    if (arg === '-') break
    if (arg === '--' || !arg.startsWith('-')) {
      const file = arg === '--' ? args[n + 1] : arg
      if (!found.inline && file !== undefined) add(file)
      return found
    }
    if (module !== undefined) {
      const [name = '', ...rest] = module ? [module, ...args.slice(n + 1)] : args.slice(n + 1)
      // And the tests that unittest gets by the names of their modules.
      const tests = name === 'unittest' ? rest.filter((word) => /^\w+(\.\w+)*$/.test(word)) : []
      // A test by its class or name too, like tests.test_x.TestX.test_one.
      const testFile = (test: string) =>
        test.split('.').flatMap((_, n, all) => {
          const one = `${join(at.folder, ...all.slice(0, n + 1))}.py`
          return exists(one) ? [one] : []
        })
      const files = [moduleFiles(name, at), ...tests.map((test) => (at.unsure ? null : testFile(test)))]
      const unknown = found.unknown || files.includes(null)
      return {
        ...found,
        files: files.flatMap((one) => one ?? []),
        unknown,
        module: files[0]?.length ? undefined : [name, ...rest],
      }
    }
    if (load?.test(name)) {
      const file = joined ?? args[++n] ?? ''
      // The name of a package that is installed, like --import tsx, is no file.
      if (/^[@\w][\w@/.-]*$/.test(file) && !exists(placeOf(file, at)) && !at.unsure) continue
      add(file)
    } else if (value?.test(name)) n += joined === undefined ? 1 : 0
    else if (flag.test(name) || flag.test(arg)) ends ||= /^-+(version|help|test|check|[hvV])$/.test(name)
    else if (
      (/^python/.test(program) ? /^-\w*c$/ : /^(-\w*e|--eval(=.*)?|-p|--print(=.*)?)$/).test(arg) ||
      (program === 'php' && ['-r', '-B', '-R', '-E'].includes(arg)) ||
      (program === 'perl' && /^-\w*E$/.test(arg))
    ) {
      code(joined === undefined ? (args[n + 1] ?? '$') : arg)
      // Node reads its own options after the code too; what comes after the code of python is what the code gets.
      if (/^python/.test(program)) return found
      if (joined === undefined) n++
    } else found.unknown = true
  }
  if (found.inline || ends) return found
  // Its code comes in: a heredoc, a file after < or what a pipe gives it. Without any, Vecdo cannot tell it.
  const { stdin, inputs, producer } = call
  const input = inputs?.at(-1)
  const cat = producer && nameOfProgram(producer.words[0] ?? '', at.dialect) === 'cat' ? producer.words.slice(1) : []
  const text =
    stdin !== '' ? heredocText(stdin, call.expands, at) : producer ? literalOf(producer, at.dialect, at) : null
  if (stdin !== '' || (input === undefined && text !== null)) {
    found.whole = text !== null
    found.text += stdin || text
  } else if (input !== undefined) add(input)
  else if (cat.some((file) => !file.startsWith('-'))) cat.forEach(add)
  found.inline = found.whole
  if (!found.inline && found.files.length === 0) found.unknown = true
  return found
}

/** The files of a module of the project that python3 -m runs: none of one that is installed, `null` where unknown. */
function moduleFiles(name: string, at: Place): string[] | null {
  if (!/^\w+(\.\w+)*$/.test(name) || at.unsure || mayGive(['PYTHONPATH'], at)) return null
  const parts = name.split('.')
  const path = join(at.folder, ...parts)
  // A package goes before a file of the same name, and a folder without __init__.py after it.
  const both = [`${path}.py`, join(path, '__main__.py')]
  const file = (exists(join(path, '__init__.py')) ? both.slice(1) : both).find(exists)
  const first = join(at.folder, parts[0] ?? '')
  // A folder without __init__.py, like build beside python3 -m build, gives way to a package that is installed.
  if (!file) return exists(`${first}.py`) || exists(join(first, '__init__.py')) ? null : []
  const packages = parts.map((_, n) => join(at.folder, ...parts.slice(0, n + 1), '__init__.py'))
  return [...packages.filter((init) => (lstatOf(init)?.size ?? 0) > 0), file]
}

/** The files of a module of the project that code of python imports: none of one that is installed, `null` where unknown. */
function importedFiles(name: string, at: Place): string[] | null {
  const parts = name.split('.')
  const first = join(at.folder, parts[0] ?? '')
  if (at.unsure || mayGive(['PYTHONPATH'], at)) return null
  if (!/^\w+(\.\w+)*$/.test(name) || (!exists(`${first}.py`) && !lstatOf(realOf(first))?.isDirectory())) return []
  return parts.flatMap((_, n) => {
    const path = join(at.folder, ...parts.slice(0, n + 1))
    return [`${path}.py`, join(path, '__init__.py')].filter((one) => (lstatOf(realOf(one))?.size ?? 0) > 0)
  })
}

/** Programs that only read, copy or remove the files that they are given, or change them, but never run them. */
const RUNS_NONE = new Set([
  ...KEEPS_FILES,
  ...COPIES,
  ...`for select case esac done fi } ) rm rmdir trash sed gsed awk gawk mawk nawk jq yq find fd tee sort uniq cut tr tar
  zip unzip gzip gunzip zstd xz curl wget kill pkill pgrep ps lsof sleep wait date trap exit return break continue eval
  jobs disown umask ulimit times let : (( column paste comm join split nl fold expand rev tac cloc tokei scc base64
  uuidgen seq df whoami id hostname uname uptime sw_vers vm_stat sysctl otool rimraf tsc-alias ffmpeg ffprobe sips
  magick identify pdffonts pdfinfo pdftoppm pdftotext`.split(/\s+/),
])
/** Programs that check or format the files that they are given: only what these options name runs. */
const CHECKS_CODE =
  /^(eslint|prettier|biome|oxlint|oxfmt|dprint|stylelint|tsc|tsgo|vue-tsc|knip|ruff|black|isort|flake8|pyflakes|pylint|mypy|pyright|gofmt|rustfmt|swiftformat|swiftlint|shfmt|ktlint|clang-format|cspell|codespell|markdownlint)$/
const LOADS_FILE =
  /^--?(c|f|r|config|config-path|plugin|require|import|loader|rulesdir|parser|format|formatter|resolver)$/
/**
 * Other tools whose files that run are named in the line, but for the tests, modules and settings that they load
 * themselves, by their commands: the words after them without the options.
 */
const KNOWN_TOOLS: Record<string, RegExp> = {
  vitest: /^/,
  jest: /^/,
  pytest: /^/,
  playwright: /^(test|install|show-report)\b/,
  next: /^(build|dev|start|lint|info|typegen)?\b/,
  vite: /^(build|dev|serve|preview|optimize)?\b/,
  nest: /^(build|start)\b/,
  prisma: /^(generate|validate|format)\b/,
  // Not a folder that it builds, like pip install . or -e ./x.
  pip: /^(list|show|freeze|check|download|install)?(?!.*(^| )(\.|\S*\/))\b/,
  docker:
    /^(compose (ps|logs|ls|images|top|port)|ps|images|logs|inspect|version|info|stats|top|port|diff|history|stop|kill|rm|rmi|pause|unpause|wait|pull)\b/,
  gh: /^((pr|issue) (view|list|create|status|diff|checks|comment|edit|close|reopen|ready)|run (list|view|watch)|(repo|release|workflow) (view|list)|auth status|api|search|status)\b/,
}
/** Options by which programs that run nothing else start one all the same, like split --filter='sh x.sh'. */
export const RUNS_BY_OPTION =
  /^--?(filter|replacers?|extract-with|compress-program|use-compress-program|strip-program|pager|pre|hostname-bin|use-askpass|to-command|unzip-command|checkpoint-action|rsh|rsync-path)(=|$)/
/** Whether a tool gets no option that loads code or settings of the project in a way that its words do not show. */
function onlyPlainOptions(name: string, args: string[]): boolean {
  const has = (option: RegExp) => args.some((arg) => option.test(arg))
  // What pip gets by another option may name a folder that it builds, like -e ./x or -r with a file that says so.
  if (name === 'pip')
    return args.every(
      (arg) =>
        !arg.startsWith('-') ||
        /^(-[qUdv]+|--(quiet|upgrade|user|no-cache-dir|no-deps|break-system-packages|disable-pip-version-check|only-binary|progress-bar|dry-run|dest|version|help|outdated|format|root-user-action|no-input)(=.*)?)$/.test(
          arg,
        ),
    )
  if (name === 'pytest')
    return !args.some(
      (arg, n) => /^(-p|-o|--override-ini)/.test(arg) && !/^(-p)?no:/.test(arg === '-p' ? (args[n + 1] ?? '') : arg),
    )
  if (name === 'pylint') return !has(/^--(load-plugins|init-hook)/)
  return name !== 'nest' || !has(/^(-e|--exec)(=|$)/)
}
/** Modules of python itself that run no other file than what their words name. */
const MODULES = /^(unittest|venv|py_compile|compileall|json\.tool|http\.server|ensurepip|platform|site|sysconfig)$/
/** More commands of git that only look, besides `GIT_LOOKS` and those whose hooks are known (`HOOKS_OF`). */
const GIT_KNOWN =
  /^(|rev-list|ls-remote|remote|merge-base|name-rev|for-each-ref|show-ref|diff-tree|diff-index|count-objects|cherry|reflog|init)$/

/** The names of files that some program runs, also those of SQL. */
export const RUN_FILE =
  /\.([cm]?[jt]sx?|py[cz]?|rb|pl|php|lua|tcl|(ba|z|k|da|fi|c)?sh|command|sql|awk|sed|jl|jar|class|java|go|rs|swift|kts?|scala|groovy|exs?|erl|hs|clj|el|exp|bats|applescript|scpt|ps1|bat|cmd|nix|dart|wasm|so|dylib|node|mk)$/i
/** What Node and the tools of its projects put after a name without an ending, like ./test/setup. */
const ENDINGS = ['.js', '.mjs', '.cjs', '.ts', '.mts', '.cts', '.tsx', '.jsx']

/**
 * Adds the files that a call runs to what is shown of its line, see `withFilesNow`, and gives a concern where one cannot
 * be shown, because it is not there, is named by a variable, gets its text from elsewhere, or is run by a program that
 * Vecdo does not know: then the line is the user's. One rule for all of them, as the review of this found ./build.sh,
 * ./tools/ship.py and python3 -m scripts.deploy let through without a word of the file; and a list of what Vecdo knows,
 * never of what may run more, because after make came docker run, uv run, mise run, concurrently and many others.
 */
function showRuns({ call, at }: Placed): Concern[] {
  const { own, ran } = ownWords(call)
  const { path, args } = ran
  // What a wrapper or a package manager runs is a line of its own. Of uv run, only -m and - are the code itself.
  const before = own.slice(0, own.length - args.length - 1)
  // Nor does Vecdo tell what xargs env starts, or what runs in another folder than that of the line, like env -C pkg.
  const outer = path === '' ? own : before
  const isCode =
    outer.some(
      (word, n) => /^(-m|--module|-|-C|--chdir(=.*)?)$/.test(word) || (word === '-P' && own[n - 1] === 'env'),
    ) ||
    (path === '' && own.some((word) => programOf(word) === 'xargs'))
  if (ran.inner !== null) return isPlainRunner(own) ? [] : [unreadable(wordsShown(call.words))]
  if (path === '' && args.length === 0 && !isCode) return []
  const program = nameOfProgram(path, at.dialect)
  // What only may be a line, like a word of sed that may be its code, runs nothing where there is no such program.
  if (guessing && path.includes('/') && !exists(placeOf(path, at)) && !writtenText(placeOf(path, at))) return []
  const defined = definesFunction(program, [at.line ?? '', ...(judgedNow()?.lines ?? [])])
  const known = () => {
    if (at.dialect !== 'sh' || isCode || changesPrograms(call, at)) return false
    // Commands in the text after << without quotes run too, and Vecdo reads none of them there.
    if (call.expands && /\$\(|`/.test(call.stdin)) return false
    // By the one value that the line gives it, it is judged as a line of its own.
    if (/[$`*?[]/.test(path)) {
      const isOne = ([, name = '']: RegExpMatchArray) => valuesFor(name, at)?.filter(Boolean).length === 1
      const isNamed = typeof namedByVariable(call, at.line ?? '') === 'string' && !/\$\{\w+[^\w}]/.test(path)
      return /^\[\[?$/.test(path) || (isNamed && [...path.matchAll(/\$\{?(\w+)/g)].every(isOne))
    }
    // A shell whose lines come from an input that something around it opened, or that loads a file of the line first.
    if (SHELLS.has(program)) {
      const hasLines = args.some((arg) => !arg.startsWith('-') || /^--version$/.test(arg)) || fedByInput(call)
      if (!hasLines || args.some((arg) => /^--(rcfile|init-file)/.test(arg))) return false
    }
    if (path.includes('/') ? !isOfTool(path, at) : /\.pyw?$/.test(path))
      return isKnownPlace(path, at) && showFile(placeOf(path, at), at) && namedCode(call, program, args, at)
    // What a function of the line does with its words is in its own calls.
    if (defined) return true
    const code = runsCode(call, at)
    if (code && (code.unknown || !code.files.every((file) => showFile(file, at)))) return false
    if (code?.text && !showNamed(code.text, args, at, program)) return false
    if (/^g?sed$/.test(program) && !sedIsShown(call, program, args, at)) return false
    if (program === 'git') {
      const { command, rest, at: there } = gitIn(args, at)
      // The hooks of a repository that Vecdo cannot tell.
      if (there.unsure && Object.hasOwn(HOOKS_OF, command)) return false
      // What rebase runs after each commit, and what grep opens its files in.
      const runs = { rebase: /^(-x|--exec|-i|--interactive)/, grep: /^(-O|--open)/ }[command]
      if (shellAlias(at.folder, command) || rest.some((arg) => runs?.test(arg) || /^--(upload|receive)-pack/.test(arg)))
        return false
      return GIT_LOOKS.has(command) || GIT_KNOWN.test(command) || Object.hasOwn(HOOKS_OF, command)
    }
    if (/^(npm|pnpm|yarn)$/.test(program) || (program === 'bun' && !code?.inline && code?.files.length === 0))
      return knownPackage(program, args, at)
    // What find runs in the folder of each file that it finds is judged as if it ran in that of the line.
    if (
      program === 'find' &&
      args.some((arg, n) => /^-(execdir|okdir)$/.test(arg) && !RUNS_NONE.has(args[n + 1] ?? ''))
    )
      return false
    if (RUNS_NONE.has(program))
      return !args.some((arg) => RUNS_BY_OPTION.test(arg)) && !(program === 'jobs' && args.includes('-x'))
    if (perlEdits(program, args, code?.whole)) return true
    // An installed module of python is a program of its own, like python3 -m pytest.
    const [name = program, ...rest] = code?.module ?? [program, ...args]
    if (!onlyPlainOptions(name.replace(/^pip3$/, 'pip'), rest)) return false
    const verbs = rest.filter((arg) => !arg.startsWith('-')).join(' ')
    const tool = Object.hasOwn(KNOWN_TOOLS, name) ? KNOWN_TOOLS[name] : undefined
    const runs = code?.module ? MODULES.test(name) : code !== null || SHELLS.has(name)
    if (!runs && !CHECKS_CODE.test(name) && !tool?.test(verbs) && !guessing) return false
    return namedCode(call, name, rest, at)
  }
  return known() ? [] : [unreadable(wordsShown(call.words))]
}

/**
 * Whether code may start another program, run a text, or load a file by a name that it makes, by the words that its
 * language has for it. What that is nobody would be shown: the second hunt for this found "npm", "run", "check" given to
 * subprocess.run, names that a loop starts and cwd="scripts". `name`: the program that runs it, or its file.
 */
export function startsMore(text: string, name: string): boolean {
  if (/^python|\.pyw?$|\/python[\d.]*$/.test(name)) return PYTHON_STARTS.test(text)
  if (/^(node|nodejs|deno|bun|tsx|ts-node|vite-node|jiti)$|\.[cm]?[jt]sx?$/.test(name)) return NODE_STARTS.test(text)
  return OTHERS_START.test(text)
}
const PYTHON_STARTS = new RegExp(
  [
    String.raw`\b(subprocess|popen\w*|runpy|importlib|import_module|__import__|pty|multiprocessing|ctypes|builtins|create_subprocess_\w+|call_command|loadTestsFrom\w*)\b`,
    String.raw`\b(import|from)\s+(pexpect|invoke|fabric|plumbum|sh|pkgutil|cProfile|profile|timeit)\b|\bpytest\.main\b|\b(uvicorn|hypercorn)\.run\b`,
    String.raw`\bsys\.(path|modules|meta_path)\b|\bsite\.addsitedir\b|\bchdir\b`,
    String.raw`\.(system|exec[lv]\w*|spawn[lv]\w*|posix_spawn\w*|startfile)\b|(?<![.\w])(exec|eval|compile|execfile)\s*\(`,
    // Of both a single name that starts nothing.
    String.raw`\bfrom\s+os\s+import\s+(?!(path|environ|getenv|getcwd|listdir|makedirs|walk|sep)\s*($|[\n;#]))`,
    String.raw`\bfrom\s+sys\s+import\s+(?!(argv|exit|stdin|stdout|stderr|platform|version_info)\s*($|[\n;#]))`,
  ].join('|'),
  'i',
)
const NODE_STARTS =
  /child_process|worker_threads|\bcluster\b|\bexeca\b|\bzx\b|shelljs|cross-spawn|tinyexec|nano-spawn|createRequire|tsImport|\bjiti\b|['"`](node:)?(vm|module|repl|bun)['"`]|['"`]node:test['"`][\s\S]*\brun\s*\(|\bnew\s+(Worker|Function)\b|(?<![.\w])(Function|exec|fork)\s*\(|\beval\s*\(|\b(execSync|execFile(Sync)?|spawn(Sync)?)\s*\(|\bDeno\.(Command|run)\b|\bBun\.(spawn\w*|\$)|\b(import|require)\s*\(\s*(?!['"`][^'"`$]*['"`]\s*[,)])|\bprocess\.(chdir|dlopen|binding|execve)\b|\bglobalThis\s*\[/
const OTHERS_START =
  /`|\b(system|exec\w*|popen\w*|spawn\w*|fork|qx|readpipe|eval|\w+_(eval|exec)|(auto)?load\w*|require\w*|include\w*|use|dofile|source|proc_open|passthru|open3|chdir)\b|\bdo\s*["'(]|%x|["']-?\s*\||(?<!\|)\|-?\s*["']/i
/**
 * The languages in which a file may run, for `startsMore`: by its ending or its first line, else those that a program may
 * be given it as, like python3 job. None of what sh runs, whose lines Vecdo reads, nor of data.
 */
export function languagesOf(path: string, text: string): string[] {
  if (CODE_FILE.test(path)) return [path]
  const first = /^#!.*/.exec(text)?.[0] ?? ''
  const [, program] =
    /\b(python[\d.]*|uv|node|deno|bun|tsx|ts-node|zx|ruby|perl|php|lua|tclsh|osascript)\b/.exec(first) ?? []
  if (program) return [program === 'uv' ? 'python' : program]
  return /\.((ba|z|k|da)?sh|jsonc?|ya?ml|toml)$/i.test(path) || /sh\b/.test(first) ? [] : ['python', 'node']
}

/**
 * Whether whoever is shown the line can tell what code that stands in it runs: not when it may start more, see
 * `startsMore`. Shows the files that it loads, and those that it puts into a script or a package.json, which may run
 * them then, like sed -i 's/check.mjs/other.mjs/' package.json.
 */
function showNamed(text: string, args: string[], at: Place, program: string): boolean {
  // What sed puts into a file is of its language, like os.system(…) in x.py.
  const languages = program === 'sed' ? args.filter((arg) => CODE_FILE.test(arg)) : [program]
  if (languages.some((one) => startsMore(text, one))) return false
  // By the name as it stands, as one of TypeScript, without its ending or as a folder. One that is not found may be any.
  const shows = (path: string) => {
    if (exists(join(path, 'package.json'))) return false
    const source = path.replace(/\.([cm]?)jsx?$/, '.$1ts')
    const ends = ENDINGS.flatMap((end) => [path + end, join(path, `index${end}`)])
    const file = [path, source, `${source}x`, ...ends].find(
      (one) => writtenText(one) !== undefined || lstatOf(realOf(one))?.isFile(),
    )
    return file !== undefined && showFile(file, at)
  }
  if (/^python|\.pyw?$/.test(program)) {
    for (const [, from, some = '', all = ''] of text.matchAll(
      /(?:^|[;:\n])[ \t]*(?:from[ \t]+([\w.]+)[ \t]+import[ \t]*(\([^)]*\)|[^\n;#]+)|import[ \t]+([\w., \t]+))/g,
    )) {
      const names = (some || all)
        .replace(/[()]/g, '')
        .split(',')
        .map((one) => one.trim().split(/\s/)[0] ?? '')
      for (const name of from ? [from, ...names.map((one) => `${from}.${one}`)] : names) {
        const files = importedFiles(name, at)
        if (!files?.every((file) => showFile(file, at))) return false
      }
    }
  } else
    for (const [, name = ''] of text.matchAll(
      /\b(?:require|import|from)\s*\(?\s*['"`](\.{1,2}(?:\/[^'"`]*)?|\/[^'"`]+|file:[^'"`]+)['"`]/g,
    ))
      if (at.unsure || !shows(placeOf(name.replace(/^file:(\/\/)?/, ''), at))) return false
  const writes =
    /writeFile|write_text|write_bytes|\.write\(|json\.dump\(|open\([^)]*["'][wax]|copy|rename|replace\(["'][\w./-]+["']\)/
  const changes =
    /(^|[^\w.-])[\w./@-]*(\.(ba|z|k|da)?sh|package\.json)(?![\w-])/.test([text, ...args].join('\n')) &&
    (writes.test(text) || args.some((arg) => /^(-\w*i|--in-place)/.test(arg)))
  if (!changes) return true
  // Nor when what it puts there starts what a project says elsewhere, like make all or npm run check.
  const puts = /^(sed|perl)$/.test(program) ? [text] : stringsOf(text)
  if (puts.some((one) => STARTS_OTHERS.test(one))) return false
  return [...new Set(text.match(/[\w@~.-][\w@~./-]*/g))].every((name) => {
    if (!/[./]/.test(name)) return true
    const isFile = lstatOf(realOf(placeOf(name, at)))?.isFile() === true
    if (!RUN_FILE.test(name) && !(isFile && name.includes('/'))) return true
    return isKnownPlace(name, at) && isFile && showFile(placeOf(name, at), at)
  })
}
/** The texts in quotes of code. */
const stringsOf = (code: string): string[] =>
  code.match(/"""[\s\S]*?"""|'''[\s\S]*?'''|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`(?:\\.|[^`\\])*`/g) ?? []
/** Commands in a text that run what files of the project say, which the text does not name. */
const STARTS_OTHERS =
  /(^|[\s;&|("'`/#,])(npm|npx|pnpm|yarn|bunx?|docker|podman|uvx?|poetry|pipenv|pdm|cargo|gradlew?|mvnw?|turbo|nx|mise|tox|nox|bundle|composer|dotnet|xcodebuild|terraform|python[\d.]*\s+-m)(?=$|[\s;&|)"'`/])|(^|[\n;&|(/#,"'`]|\\n|\b(then|do|else|sudo|time|env)\s)\s*(g?make|just|rake|go|task|source|eval|exec)(?=$|[\s;&|)"'`/\\])/

/**
 * Whether npx, npm exec and the like get only options that change nothing of what they run, before the program that is a
 * line of its own: not --node-options, --shell or a package of the project, like -p ./x.
 */
function isPlainRunner(own: string[]): boolean {
  const start = own.findIndex(
    (word) => PACKAGE_RUNNERS[programOf(word)] || /^(npm|pnpm|yarn|bun)$/.test(programOf(word)),
  )
  for (let n = start + 1; start >= 0 && n < own.length; n++) {
    const word = own[n] ?? ''
    if (EXEC_COMMANDS.has(word) || word === '--') continue
    if (!word.startsWith('-') || /^(-c|--call)(=|$)/.test(word)) return !/^[./~]|:/.test(word)
    const [, name = word, value] = /^(--[^=]+)=(.*)$/s.exec(word) ?? []
    if (/^(-p|--package)$/.test(name)) {
      if (/^[./~]|:/.test(value ?? own[++n] ?? '')) return false
    } else if (
      !/^(-[yqs]|--(yes|quiet|silent|no|no-install|offline|prefer-offline|prefer-online|loglevel))$/.test(name)
    )
      return false
  }
  return true
}

/** Options of npm, pnpm, yarn and bun themselves that change nothing of what a script of package.json runs. */
const PACKAGE_OPTIONS =
  /^(-[swqygDEOPflvhCFiaWr]|-(ws|wr|iwr)|--(silent|quiet|if-present|prefix|dir|cwd|filter|workspaces?|workspace-root|include-workspace-root|recursive|parallel|stream|aggregate-output|no-bail|bail|sort|no-sort|reverse|frozen-lockfile|no-frozen-lockfile|immutable|prefer-offline|prefer-online|offline|no-audit|audit-level|no-fund|legacy-peer-deps|strict-peer-deps|ignore-scripts|no-save|save|save-dev|save-exact|save-optional|save-peer|production|prod|dev|no-optional|omit|include|only|package-lock-only|lockfile-only|no-package-lock|fix-lockfile|force|yes|global|json|long|parseable|depth|all|color|no-color|loglevel|reporter|registry|version|help|tag|dry-run|workspace-concurrency|network-concurrency|child-concurrency|latest|verbose))(=|$)/

/** Whether what npm, pnpm or yarn runs is judged as a line of its own: a script, or a program by its name. */
function isLineOfItsOwn(program: string, args: string[], at: Place): boolean {
  const run = packageRun(program, args, at)
  if (run.unread) return false
  return (
    scriptsRun(program, run).script !== null ||
    (runsProgram(program, run.ran, run.name) && !PACKAGE_COMMANDS.has(run.name))
  )
}

/**
 * Whether Vecdo knows all that a command of npm, pnpm, yarn or bun runs of the project: a script that it found by its
 * exact name, in each package that it works in, a program, which is a line of its own, or an install whose scripts are
 * those of the package.json that is shown. Not without the script, like npm start for server.js or pnpm run /^lint:/.
 */
function knownPackage(program: string, args: string[], at: Place): boolean {
  // The options of the program itself, for npm all before --, for the others those before the name of the script.
  const dashes = args.indexOf('--')
  const { extra: after, ran: isScript, name: called } = packageRun(program, args, at)
  const isNamed = isScript || !PACKAGE_COMMANDS.has(called)
  const options =
    dashes >= 0
      ? args.slice(0, dashes)
      : program !== 'npm' && isNamed
        ? args.slice(0, -after.length || undefined)
        : args
  if (options.some((arg) => arg.startsWith('-') && (!PACKAGE_OPTIONS.test(arg) || (program === 'bun' && arg === '-r'))))
    return false
  // Nor with one that the line changes which packages there are, like sed -i … pnpm-workspace.yaml.
  const isListed = /(^|[^\w-])(pnpm-workspace\.ya?ml|lerna\.json|nx\.json|project\.json)/
  if ([at.line ?? '', ...(judgedNow()?.lines ?? [])].some((line) => isListed.test(line))) return false
  const selection = selectionOf(program, args, at.folder)
  // Which packages there are Vecdo reads from settings of many forms: only one that it found by its name is known.
  if (selection)
    return (
      selection.found &&
      !selection.unread &&
      !selection.more &&
      selection.folders.length === 1 &&
      selection.folders.every((folder) => knownPackage(program, selection.plain, { ...at, folder }))
    )
  const run = packageRun(program, args, at)
  const { place, name, ran, extra, scripts, unread } = run
  if (unread || place.unsure) return false
  // npm --prefix web exec runs its program in the folder of the line, not in web.
  if (!ran && EXEC_COMMANDS.has(name)) return program !== 'npm' || place.folder === at.folder
  if (isLineOfItsOwn(program, args, place)) return true
  if (ran) return false
  const command = PACKAGE_ALIASES[name] ?? name
  // Not npm config set script-shell ./x, nor npm init <package>, which runs it.
  if (/^(config|set)$/.test(command)) return command === 'config' && /^(get|list|ls)$/.test(extra[0] ?? '')
  if (command === 'init') return extra.every((word) => /^(-y|--yes)$/.test(word))
  if (LOOKS_ONLY.has(command) || (command === 'audit' && !extra.includes('fix'))) return true
  if (command === '') return args.some((arg) => /^(-v|-h|--version|--help)$/.test(arg))
  if (program === 'bun' && command === 'test') return true
  if (!/^(install|ci|update|uninstall|dedupe|prune)$/.test(command)) return false
  // Those of other packages run too, and of a folder that it installs.
  const manifest = projectJson(join(place.folder, 'package.json'))
  const isAlone =
    workspaceRoot(place.folder) === place.folder &&
    !manifest?.workspaces &&
    !/^\s*["']?packages\b/m.test(projectFile(join(place.folder, 'pnpm-workspace.yaml')).text ?? '') &&
    projectsOf(place.folder).projects.length === 0
  // Nor one that a list of the package.json has from a folder or an address, like file:./x: these lists are not shown.
  const isFromRegistry = Object.entries(manifest ?? {})
    .filter(([key]) => /dependencies$/i.test(key))
    .every(([, list]) =>
      Object.values(list ?? {}).every(
        (version) => typeof version !== 'string' || !/[/:]/.test(version) || /^(npm|catalog):/.test(version),
      ),
    )
  return scripts !== null && isAlone && isFromRegistry && !extra.some((word) => /^[./~]|^\w+:|\.t(ar\.)?gz$/.test(word))
}

/** Whether the lines judged now only may be what a program runs, see `showRuns`. */
let guessing = false

/** Judges what only may be lines that a program runs, see `guessing`. */
function guessed<T>(judge: () => T): T {
  const outer = guessing
  guessing = true
  try {
    return judge()
  } finally {
    guessing = outer
  }
}

/**
 * Shows a file that a line runs: `false` where nobody can be shown what it says when it runs. One that the line writes
 * stands in it, and what that starts counts like what other code in the line starts.
 */
function showFile(path: string, at: Place): boolean {
  const written = writtenText(path)
  if (written) {
    if (written.text === null) return false
    const { text } = written
    return languagesOf(path, text).every((one) => showNamed(text, [], { ...at, folder: dirname(path) }, one))
  }
  if (!lstatOf(realOf(path))?.isFile()) return false
  standing?.add(path)
  return true
}

/** Whether Vecdo knows where the path of a program is: not a relative one after cd "$X", nor one of ~ after HOME=…. */
function isKnownPlace(path: string, at: Place): boolean {
  return /^~(\/|$)/.test(path) ? !setsHome(at) : isAbsolute(path) || !at.unsure
}

/**
 * Whether a program that a call names with its folder counts like one without it: one of a package or an environment of
 * the project, like node_modules/.bin/tsc or .venv/bin/python, or one that is installed, see `isInstalled`. Any other is
 * shown, like ./build.sh or bin/run, in whatever language.
 */
function isOfTool(path: string, at: Place): boolean {
  if (!isKnownPlace(path, at) || /\.(ba|z|k|da)?sh$/.test(path)) return false
  const whole = placeOf(path, at)
  if (!exists(whole) || writtenText(whole) !== undefined) return false
  if (/\/node_modules\/\.bin\/[^/]+$/.test(whole) || exists(join(dirname(dirname(whole)), 'pyvenv.cfg'))) return true
  return isInstalled(whole)
}

/** How a file begins that the system runs itself, on Linux and on a Mac, and not by another program that reads it. */
const PROGRAM_BEGINS = ['7f454c46', 'cffaedfe', 'cefaedfe', 'cafebabe']

/**
 * Whether a program stands outside the folders of the task, where it was as it is now before the chat began, like that of
 * an app, /Applications/Blender.app/Contents/MacOS/Blender. No script, which says itself what it runs.
 */
function wasThere(path: string, at: Place): boolean {
  if (!isKnownPlace(path, at)) return false
  const whole = placeOf(path, at)
  const place = realOf(whole)
  const isOfTask = (one: string) => isTemporary(one) || at.workspace.some((folder) => isInside(one, folder))
  if (isOfTask(whole) || isOfTask(place) || writtenText(whole) !== undefined || !unchangedSinceStart(whole))
    return false
  const begins = readItself(place, { most: 4, limit: Number.MAX_SAFE_INTEGER })
  return PROGRAM_BEGINS.includes(begins?.toString('hex') ?? '')
}

/**
 * What stands in the place of a program that a variable of the line names, like $PY of PY=.venv/bin/python or $D of
 * D="git diff main": the words of each value that it may have. `null` where nobody can tell them all.
 */
function standsFor(path: string, call: Call, at: Place): string[][] | null {
  const line = at.line ?? ''
  const names = templatesOf(path, at, (name) => {
    const all = valuesFor(name, at)
    if (!setsFirst(name, line) && !setFirst(line, at).has(name)) return all
    // Not the value that it had before the line gave it one.
    const own = valuesOf(name, line)
    return all?.filter((value) => value !== (process.env[name] ?? '') || own.includes(value)) ?? null
  })
  if (names.length === 0 || names.some((name) => firstSpecial(name) >= 0)) return null
  const isWhole = typeof call.marked?.get(path) === 'string' && !mayBecomeMore([path], call)
  if (isWhole) return names.map((name) => [name])
  // Some shells take a value without quotes as one word, and others as several.
  const isThere = (word: string) => word.includes('/') && exists(placeOf(word, at))
  return names.flatMap((name) => {
    const words = wordsIn(name)
    return words.length < 2 || !isThere(name) ? [words] : isThere(words[0] ?? '') ? [[name], words] : [[name]]
  })
}

/**
 * Whether a program is in a folder of the system or in one that the guard keeps as it is, like those of PATH. In any
 * other an agent may have put it, also outside the folders of the task: on a Mac new files can be made nearly
 * everywhere in the data guard, as the last look at this found ~/.cache/x/jq passed over.
 */
export function isInstalled(path: string): boolean {
  const folder = dirname(path)
  return SYSTEM_PLACES.includes(folder) || once('program folders', '', programFolders).has(folder)
}

/**
 * Whether perl only edits the files that it is given, like perl -pi -e 's/a/b/' scripts/*.sh, whose code stands in the
 * line and starts nothing.
 */
const perlEdits = (program: string, args: string[], whole = false) =>
  program === 'perl' &&
  whole &&
  args.some((arg) => /^-(0[0-7]*)?[a-z]*[pn]/.test(arg)) &&
  !args.some((arg) => /\b(system|exec|do|require|use|eval|qx|open)\b|`|^-[mM]/.test(arg))

/** Shows the files of code that a call names to a program which may run them, like npx vitest run x.test.ts. */
function namedCode(call: Call, program: string, args: string[], at: Place): boolean {
  const checks = CHECKS_CODE.test(program)
  const shows = (file: string, loads = false) => {
    if (file === '' || file.includes('\n')) return true
    if (at.unsure && !isAbsolute(file)) return !RUN_FILE.test(file)
    const path = placeOf(file, at)
    const stat = lstatOf(realOf(path))
    // Settings that are not there, like --config x.json, but not the word of an option, like --format unix.
    if (!stat && writtenText(path) === undefined)
      return (
        !RUN_FILE.test(file) &&
        !(loads && /[./]/.test(file)) &&
        ENDINGS.map((end) => path + end).every((one) => !exists(one) || showFile(one, at))
      )
    // A folder of tests or of what it checks, but not one of rules that it loads.
    if (stat && !stat.isFile()) return !loads
    return !(loads || RUN_FILE.test(file) || ((stat?.mode ?? 0) & 0o111) !== 0) || showFile(path, at)
  }
  return args.every((arg, n) => {
    const [, name = '', joined] = /^(--?[^=]+)=(.*)$/s.exec(arg) ?? /^(-[A-Za-z])([./~].*)$/s.exec(arg) ?? []
    if (arg.startsWith('-') && joined === undefined) return true
    const option = joined === undefined ? (args[n - 1] ?? '') : name
    const loads = (checks || Object.hasOwn(KNOWN_TOOLS, program)) && LOADS_FILE.test(option)
    // Of what it checks only what an option names that may load it, like stylelint --custom-syntax ./x.mjs.
    const isValue = joined !== undefined || (option.startsWith('-') && !SWITCHES.test(option))
    if (checks && !loads && !isValue) return true
    // With the line or the test in it, like x.test.ts:12 or test_x.py::test_a.
    const file = (joined ?? arg).replace(/(:\d+){1,2}$|::.*$/, '')
    if (!/[$`*?[{]/.test(file) || call.literal?.get(arg) === true) return shows(file, loads)
    // By each value that the line gives its variables, like npx vitest run "$F" after F=x.test.ts. One that Vecdo cannot
    // tell may be any file, unless its name says that it is none of code, like "$T/out.json", or code gets it.
    const isData = (one: string) => !RUN_FILE.test(one) && (RUNS_CODE.test(program) || /\.\w+$/.test(one))
    return templatesOf(file, at).every((one) => (firstSpecial(one) < 0 ? shows(one, loads) : isData(one)))
  })
}
/** Options of checkers without a value, so that the word after them is what they check. */
const SWITCHES =
  /^(-[a-zA-Z]{1,3}|--(write|fix\S*|check|no\S*|list\S*|unsafe|apply\S*|quiet|silent|verbose|cache|strict|color|pretty|debug|diff|staged|changed|incremental|watch|build|force|verify|in-place|preview|exit\S*|show\S*|ignore-missing-imports|error-on-warnings|\w*[dD]iagnostics|skipLibCheck))$/

/**
 * Whether a call, or the line before it, may run a program of the project by the name of another one: by PATH, an alias
 * or hash -p, or by a variable that loads code or names a program, like NODE_OPTIONS=--import=./x.mjs or GIT_EDITOR.
 */
function changesPrograms(call: Call, at: Place): boolean {
  const { ran } = ownWords(call)
  const exported = /^(export|declare|typeset|local|readonly)$/.test(ran.path)
  const set = exported
    ? ran.args.flatMap((arg) => {
        const [, name = '', value = ''] = ASSIGNMENT.exec(arg) ?? []
        return name ? [[name, value] as const] : []
      })
    : Object.entries(ran.env)
  if (set.some(([name, value]) => RUNS_PROGRAM.test(name) && !/^(cat|less|more|true|:|)$/.test(value))) return true
  // One that a program gets, by which it may load or start something: by its name, or a file of code in its value.
  const chooses = ([name, value]: readonly [string, string]) =>
    (CHOOSES_CODE.test(name) &&
      !PLAIN_VARIABLES.test(name) &&
      !(name === 'NODE_OPTIONS' && PLAIN_OPTIONS.test(value))) ||
    value.split(/[\s=:,]+/).some((part) => RUN_FILE.test(part) || /^\.{0,2}\/.*\/?bin\//.test(part))
  if ((exported || ran.path !== '') && set.some(chooses)) return true
  if (loadsCode(ran.env, at)) return true
  const { calls = [], lines = [] } = judgedNow() ?? {}
  return [at.line ?? '', ...lines].some((line) => movesPath(line, at)) || calls.some(renames)
}

/** Variables of programs that change nothing of what they run, though their names look like those of `CHOOSES_CODE`. */
const PLAIN_VARIABLES =
  /^(NODE_ENV|NODE_NO_WARNINGS|PYTHON(UNBUFFERED|DONTWRITEBYTECODE|IOENCODING|UTF8|HASHSEED|WARNINGS)|GIT_(AUTHOR|COMMITTER)_\w+|GIT_(TERMINAL_PROMPT|OPTIONAL_LOCKS|PAGER)|PAGER|\w*_PAGER|p?npm_config_(yes|loglevel|verify_deps_before_run|fund|audit|offline|prefer_offline|update_notifier))$/i
/** NODE_OPTIONS that load nothing. */
const PLAIN_OPTIONS =
  /^(\s*--(max-(old|semi)-space-size=\d+|stack-size=\d+|no-(warnings|deprecation)|enable-source-maps))+\s*$/
/** Names of variables by which a program loads code or settings, or starts another program. */
const CHOOSES_CODE =
  /^(HOME|ZDOTDIR|XDG_CONFIG_HOME|p?npm_config_|PYTHON|PYTEST_|PIP_|PERL5|RUBY|BUNDLE_|GEM_|YARN_|NODE_|BUN_|DENO_|TS_NODE|TSX_|JEST_|VITEST_|LD_|DYLD_|GIT_|BASH_|ENV$)|(PAGER|BROWSER|EDITOR|SHELL|_RSH|_CMD|_COMMAND|_OPTS|_OPTIONS|_ARGS|_PRELOAD)$/i

/** Whether a call names a program anew, by an alias, hash -p or the path of zsh. */
function renames({ call: { words } }: Placed): boolean {
  const [first = '', ...rest] = words
  if (first === 'alias') return rest.some((word) => word.includes('='))
  if (first === 'autoload' || (first === 'hash' && rest.some((word) => /^-\w*p/.test(word)))) return true
  return words.some(
    (word, n) => /^f?path(\[.*\])?\+?=/.test(word) && words.slice(0, n).every((one) => ASSIGNMENT.test(one)),
  )
}

/** Whether a line puts a folder of the task on PATH, or one that Vecdo cannot tell. */
function movesPath(line: string, at: Place): boolean {
  return once('moves path', line, () => {
    if (setsOtherwise('PATH', line)) return true
    const homeSet = setsHome(at)
    return valuesOf('PATH', line).some(
      (value) =>
        !value.split(':').every((entry) => {
          if (onlyToolsOnPath(entry, line, homeSet)) return true
          const place = entry.replace(/^(~|\$HOME|\$\{HOME\})(?=\/|$)/, (whole) => (homeSet ? whole : homedir()))
          if (!isAbsolute(place) || /[$`]/.test(place)) return false
          return !isTemporary(place) && !at.workspace.some((folder) => isInside(place, folder))
        }),
    )
  })
}

/**
 * The own words of a call, without the files of < and >, which come last, and what they run: once for each call, as
 * each run of a long line asks `writeOf` of every call before it.
 */
function ownWords(call: Call): { own: string[]; ran: ReturnType<typeof runs> } {
  let found = ownWordsOf.get(call)
  if (!found) {
    const own = wordsWithoutFiles(call)
    found = { own, ran: runs(own) }
    ownWordsOf.set(call, found)
  }
  return found
}
const ownWordsOf = new WeakMap<Call, { own: string[]; ran: ReturnType<typeof runs> }>()

/**
 * The text that a call gets as its input, which a shell, PowerShell, cmd or osascript runs: a heredoc or herestring,
 * or what a pipe gives it from echo or printf whose words say it all, as the re-review of cc88d93 asked. `null` when
 * Vecdo cannot read it first, like a variable, $(…), a file or what curl downloads. '' when nothing comes in.
 */
function inputOf(call: Call, dialect: Dialect, at: Place): string | null {
  return isShared(call) ? null : allInputOf(call, dialect, at)
}

/**
 * Whether others of its group may read some of the text that comes in, like head of { head -1; sh; } <<EOF: then nobody
 * can tell what is left of it.
 */
const isShared = ({ stdin, shares }: Call): boolean => stdin !== '' && shares?.some(mayRead) === true

/** The same, but all that comes into its group where others read from it too. */
function allInputOf(call: Call, dialect: Dialect, at: Place): string | null {
  const { stdin, piped, producer, inputs = [], expands } = call
  // A heredoc that expands, like tee -a ~/.zshrc <<EOF with $X in it, as the review of #267 found (A4).
  if (stdin !== '') return heredocText(stdin, expands, at)
  // A file after <, like sh -s < deploy.sh, which runs it like sh deploy.sh.
  const file = inputs.at(-1)
  if (file !== undefined) return scriptFile(file, at)
  if (!piped) return ''
  return producer ? literalOf(producer, dialect, at) : null
}

/**
 * What echo or printf print, or cat of a heredoc, when their words say it all: no variable, $(…), escape or file, which
 * would only be known when the line runs.
 */
function literalOf({ words, stdin, expands }: Call, dialect: Dialect, at: Place): string | null {
  const [name = '', ...args] = words
  const program = nameOfProgram(name, dialect)
  const unknown = dialect === 'cmd' ? /[%!]/ : dialect === 'powershell' ? /[$`]|\(\)|\{\}/ : /[$`]/
  if (args.some((arg) => unknown.test(arg))) return null
  if (dialect === 'powershell') return /^(echo|write|write-output)$/.test(program) ? args.join('\n') : null
  if (program === 'echo' && dialect === 'cmd') return args.join(' ')
  if (program === 'echo') {
    // echo -e, and echo of dash and zsh by itself, turn a backslash and the letters after it into others: only \n and \t
    // are read, and then both ways, as Vecdo does not know which shell runs it, like echo -e '\nexport PATH=…' (A4).
    const start = args.findIndex((arg) => !/^-[neE]+$/.test(arg))
    if (start < 0) return ''
    const text = args.slice(start).join(' ')
    if (!text.includes('\\')) return text
    if (/\\(?![nt])/.test(text)) return null
    const plain = args.slice(0, start).some((flag) => flag.includes('E') && !flag.includes('e'))
    return plain ? text : `${escaped(text)}\n${text}`
  }
  if (program === 'printf') {
    // A format with only %s, like printf '%s\n' 'export PATH=…' 'alias ll=…', again for each of its words, as printf does.
    const [format, ...more] = args[0] === '--' ? args.slice(1) : args
    if (format === undefined || /\\(?![nt\\])/.test(format)) return null
    const specs = format.replaceAll('%%', '').match(/%/g)?.length ?? 0
    if (/%(?!%|s)/.test(format.replace(/%%/g, '')) || (specs === 0 && more.length > 0)) return null
    let text = ''
    let used = 0
    do {
      text += escaped(format).replace(/%%|%s/g, (found) => (found === '%%' ? '%' : (more[used++] ?? '')))
    } while (used < more.length)
    return text
  }
  if (program === 'cat' && args.length === 0 && stdin !== '') return heredocText(stdin, expands, at)
  return null
}

/** \n, \t and \\ of printf and echo -e as the letters that they stand for. */
function escaped(text: string): string {
  return text.replace(/\\([nt\\])/g, (_, letter: string) => (letter === 'n' ? '\n' : letter === 't' ? '\t' : '\\'))
}

/**
 * The text of a heredoc as the shell gives it. One without quotes around its word, `expands`, runs its $(…) and
 * variables when the line runs: `null` then, but for $HOME and ${HOME}, the home folder either way unless the line sets
 * HOME, as the re-check of #267 found HOME='x; git push --force …'; cat <<EOF | sh with cd $HOME let through, which stay
 * as they are, and \$, \` and \\, which are their letters, as the review of #267 asked (A4).
 */
function heredocText(stdin: string, expands: boolean | undefined, at: Place): string | null {
  if (!expands) return stdin
  const known = stdin.replace(/\\[\\$`\n]/g, '')
  if (/[$`]/.test(setsHome(at) ? known : known.replace(HOME_WORD, ''))) return null
  return stdin.replace(/\\\n/g, '').replace(/\\([\\$`])/g, '$1')
}

/** The script of osascript, and the commands that it runs in a shell, or `null` when Vecdo cannot read one first. */
function appleScriptOf(
  args: string[],
  call: Call,
  at: Place,
  dialect: Dialect,
): { text: string | null; commands: string[] | null } {
  const unknown = { text: null, commands: null }
  const lines: string[] = []
  let file: string | undefined
  let javaScript = false
  // Its options like getopt reads them, also together and with their value in the same word, like -e'…' or
  // -lJavaScript, as the re-review of ead0d89 found: -i alone, and -e, -l and -s with a value.
  for (let i = 0; i < args.length && file === undefined; i++) {
    const arg = args[i] ?? ''
    if (arg === '-' || !arg.startsWith('-')) {
      if (arg !== '-') file = arg // the words after it are those of the script
      break
    }
    if (arg === '--') {
      file = args[i + 1]
      break
    }
    for (let n = 1; n < arg.length; n++) {
      const letter = arg.charAt(n)
      if (letter === 'i') continue
      if (!'els'.includes(letter)) return unknown
      const value = n + 1 < arg.length ? arg.slice(n + 1) : (args[++i] ?? '')
      if (letter === 'e') lines.push(value)
      if (letter === 'l') javaScript = /^javascript$/i.test(value)
      break
    }
  }
  // What a variable or a command gives the script, like -e "$SCRIPT" or -e "$(cat x.applescript)", is only known when
  // the line runs, as the re-review of ead0d89 found: asked, like what a shell cannot read first.
  const named = dialect === 'cmd' ? /[%!]/ : /[$`]/
  if (lines.some((line) => named.test(line))) return unknown
  const text =
    lines.length > 0 ? lines.join('\n') : file !== undefined ? scriptFile(file, at) : inputOf(call, dialect, at)
  // A compiled script, like one of Script Editor, cannot be read.
  if (text === null || text.includes('\0') || text.startsWith('FasdUAS')) return unknown
  return { text, commands: javaScript ? javaScriptShell(text) : appleScriptShell(text) }
}

/**
 * The commands of do shell script "…" of AppleScript, also as «event sysoexec»: `null` when one is not a single text,
 * like do shell script "rm " & quoted form of x.
 */
function appleScriptShell(text: string): string[] | null {
  // A script that runs another one, like run script (read file) or load script, cannot be read first.
  if (/\b(run|load|store)\s+script\b/i.test(text)) return null
  const commands: string[] = []
  for (const match of text.matchAll(/\bdo\s+shell\s+script\b|«event\s+sysoexec»/gi)) {
    const rest = text.slice((match.index ?? 0) + match[0].length)
    const quoted = /^\s*"((?:[^"\\]|\\.)*)"(\s*&)?/s.exec(rest)
    if (!quoted || quoted[2] !== undefined) return null
    commands.push(
      (quoted[1] ?? '').replace(/\\(.)/gs, (_, letter: string) =>
        letter === 'n' ? '\n' : letter === 't' ? '\t' : letter === 'r' ? '\r' : letter,
      ),
    )
  }
  return commands
}

/**
 * The commands of doShellScript('…') of JavaScript for Automation: `null` when one is not a single text, or when the
 * script reaches the system itself, like $.system or NSTask of ObjC.
 */
function javaScriptShell(text: string): string[] | null {
  if (/\bObjC\b|\$\.(system|popen|NSTask)\b|\bNSTask\b|\beval\s*\(|\bFunction\s*\(|\brunScript\b/.test(text))
    return null
  // A member named by a text or a variable, like a["doShellScript"](…) or a[name](…), an escape in a name, like
  // do\u0053hellScript, and a template with ${…} may be any, as the re-review of ead0d89 found (N-2).
  if (/`[^`]*\$\{/.test(text)) return null
  const code = text.replace(/(['"`])(?:(?!\1)[^\\]|\\.)*\1/gs, '""')
  if (/[\w$)\]]\s*\[\s*[^\]\s\d]/.test(code) || code.includes('\\u')) return null
  const commands: string[] = []
  for (const match of text.matchAll(/\bdoShellScript\s*\(/g)) {
    const rest = text.slice((match.index ?? 0) + match[0].length)
    const quoted = /^\s*(['"])((?:(?!\1)[^\\]|\\.)*)\1\s*([,)])/s.exec(rest)
    if (!quoted) return null
    commands.push((quoted[2] ?? '').replace(/\\(.)/gs, (_, letter: string) => (letter === 'n' ? '\n' : letter)))
  }
  // doShellScript named otherwise than called with a text, like f = a.doShellScript or a.doShellScript.call(…).
  return (text.match(/doShellScript/g) ?? []).length === commands.length ? commands : null
}

/**
 * What a script of osascript does through other apps, which run outside the data guard: commands typed into a terminal,
 * like do script of Terminal, and deleting through the Finder, as the re-review of cc88d93 asked.
 */
function appleScriptConcerns(text: string): Concern[] {
  const code = text.replace(/"(?:[^"\\]|\\.)*"/g, '""')
  const concerns: Concern[] = []
  if (/\bdo\s+script\b|\bwrite\s+text\b|\.doScript\s*\(|\bkeystroke\b/i.test(code))
    concerns.push(data('Run a command in another app?'))
  if (/\bempty\s+(the\s+)?trash\b|\.empty\s*\(/i.test(code)) concerns.push(data('Empty the Trash?'))
  else if (/\bdelete\b/i.test(code) && /\b(Finder|System Events)\b/.test(text))
    concerns.push(data('Move to the Trash?'))
  return concerns
}

function read(file: string | undefined, cwd: string): string | null {
  const written = writtenText(resolve(cwd, file ?? ''))
  if (written !== undefined) return written.text
  try {
    // Opened once, so that a pipe put in its place after a look never keeps the engine waiting.
    return readItself(resolve(cwd, file ?? ''), { limit: 200_000, follow: true })?.toString('utf8') ?? null
  } catch {
    return null
  }
}

/** What a program does that matters: more than one concern where it does both, like deleting data on another computer. */
type Rule = (args: string[], at: Place) => Concern | Concern[] | null

const push = (title: string): Concern => ({ category: 'push', title })
const publish = (title: string): Concern => ({ category: 'publish', title })
const deploy = (title: string): Concern => ({ category: 'deploy', title })
const data = (title: string): Concern => ({ category: 'data', title })
/** A script or a program that Vecdo cannot read first, see `Concern.unread`, `rule` for the command as it is. */
const unreadable = (rule: string): Concern => ({ ...data(UNREADABLE), unread: true, rule })
const history = (title: string): Concern => ({ category: 'history', title })
const secret = (title: string): Concern => ({ category: 'secret', title })

/** Asks for everything except the words that only look. */
const unless = (concern: Concern, ...harmless: string[]): Rule => {
  const words = new Set([...harmless, 'help', 'version', 'login', 'logout', 'whoami', 'auth'])
  return (args) => {
    if (args.some((arg) => ['--help', '-h', '--version', '-v', '--dry-run'].includes(arg))) return null
    const verbs = args.filter((arg) => !arg.startsWith('-'))
    return verbs.length > 0 && verbs.slice(0, 2).some((verb) => words.has(verb)) ? null : concern
  }
}

/** Asks when the arguments start with one of the given words, like "compose down". */
const when = (...cases: [RegExp, Concern][]): Rule => {
  return (args) => {
    if (args.includes('--dry-run') || args.includes('--help')) return null
    const line = args.join(' ')
    return cases.find(([pattern]) => pattern.test(line))?.[1] ?? null
  }
}

/**
 * Whether a folder is in a checkout that a folder of the task was made from. That one belongs to the user, and is usually
 * on the main branch.
 */
function isOfUser({ workspace, folder }: Place): boolean {
  const isInside = (parent: string) => isWithin(real(parent), real(folder))
  if (workspace.some(isInside)) return false
  return workspace.some((task) => {
    const checkout = /^gitdir: (.+)\/\.git\/worktrees\//.exec(read('.git', task) ?? '')?.[1]
    return checkout !== undefined && isInside(checkout)
  })
}

/** Where a path leads, also one to what is not there yet: a link on the way counts all the same. */
const real = (path: string): string => realOf(path)

const CHANGES_CHECKOUT = new Set(
  'am apply checkout cherry-pick clean commit merge mv pull rebase reset restore revert rm stash switch'.split(' '),
)

/** Settings of git whose value is a command that git runs: those of `GIT_RUNS` but aliases, proxies and URLs. */
const GIT_RUNS_COMMAND =
  /sshcommand$|^core\.(pager|editor|askpass|fsmonitor|gitproxy)$|\.helper$|^(diff|merge|filter)\..*\.(command|driver|textconv|clean|smudge|process)$|^diff\.external$|^gpg\.(.*\.)?program$|^remote\..*\.(uploadpack|receivepack)$|^pager\.|^sequence\.editor$|^sendemail\..*cmd$/i
/** Variables of git whose value is a command that it runs. */
const GIT_COMMAND_VARIABLES = new Set([
  'GIT_SSH',
  'GIT_SSH_COMMAND',
  'GIT_EDITOR',
  'GIT_SEQUENCE_EDITOR',
  'GIT_PAGER',
  'GIT_EXTERNAL_DIFF',
  'GIT_ASKPASS',
  'GIT_PROXY_COMMAND',
])
/** Variables that give git settings or programs of a place that Vecdo does not read first. */
const GIT_UNREAD_VARIABLES =
  /^GIT_(CONFIG_PARAMETERS|CONFIG_COUNT|CONFIG_KEY_\d+|CONFIG_VALUE_\d+|CONFIG_GLOBAL|CONFIG_SYSTEM|EXEC_PATH|TEMPLATE_DIR)$/
/** What these are when git gets nothing by them: empty, none of them, or a file with nothing in it. */
const GIT_NOTHING = new Map([
  ['GIT_CONFIG_COUNT', ['0']],
  ['GIT_CONFIG_GLOBAL', ['/dev/null']],
  ['GIT_CONFIG_SYSTEM', ['/dev/null']],
])
const givesGitNothing = (name: string, value: string): boolean =>
  value === '' || GIT_NOTHING.get(name)?.includes(value) === true

/** The commands of a shell that give variables a value by the words behind them. */
const GIVES_VALUES = new Set(['export', 'declare', 'typeset', 'local', 'readonly'])

/** In how many of its words a call takes the value of a variable of git away, like unset X, env -u X … and X= …. */
function takenAway(name: string, call: Call): number {
  const { words } = call
  const first = words[0] ?? ''
  const { start } = withoutWrappers(words)
  const isEmptied = (word: string) => word.startsWith(`${name}=`) && givesGitNothing(name, word.slice(name.length + 1))
  return words.filter((word, n) => {
    if (word === name) return first === 'unset' || (n < start && ['-u', '--unset'].includes(words[n - 1] ?? ''))
    if (n < start && [`-u${name}`, `--unset=${name}`].includes(word)) return true
    return (n < start || GIVES_VALUES.has(first)) && isEmptied(word)
  }).length
}

/**
 * Whether a line may give git settings or programs that Vecdo does not read first, by one of `GIT_UNREAD_VARIABLES`: not
 * where it only looks for such a name, shows it or takes its value away, like env -u GIT_CONFIG_PARAMETERS git status.
 */
function givesGitUnread(line: string): boolean {
  return once('git variables', line, () => {
    const names = new Set([...line.matchAll(/\bGIT_\w+/g)].map(([name]) => name))
    const gives = (name: string) =>
      judging?.allSh !== true || buildsNames(line) || !onlyLookedFor(name, line, (call) => takenAway(name, call))
    return [...names].some((name) => GIT_UNREAD_VARIABLES.test(name) && gives(name))
  })
}

/** The hooks of git, which commands like commit, merge or push run from the hooks folder of a repository. */
const GIT_HOOKS =
  `applypatch-msg pre-applypatch post-applypatch pre-commit pre-merge-commit prepare-commit-msg commit-msg
  post-commit pre-rebase post-checkout post-merge pre-push pre-receive update proc-receive post-receive post-update
  reference-transaction push-to-checkout pre-auto-gc post-rewrite sendemail-validate fsmonitor-watchman
  post-index-change`.split(/\s+/)

/**
 * The commands that the program of a transport runs here, like ssh -i key of GIT_SSH_COMMAND or rsync -e: ssh itself,
 * with the host and its command, which the other program adds, only by what its settings run, like -o ProxyCommand=…;
 * any other program as a line.
 */
function transportCommands(value: string): string[] {
  const [name = '', ...rest] = callsIn(value, 'sh')[0]?.words ?? []
  return /^(ssh|rsh|autossh)$/.test(programOf(name)) ? commandsOfOptions('ssh', rest) : [value]
}

/**
 * What git runs besides itself, as the re-review of ad28958 found git rebase -x '…', a shell alias and a hook that the
 * line writes free: settings and variables that run a program, like -c core.sshCommand=… or GIT_SEQUENCE_EDITOR=…, a
 * shell alias with the words after it, and the commands of rebase -x, bisect run, submodule foreach, difftool -x,
 * grep -O and --upload-pack. Each as a line of sh, `null` for one that Vecdo cannot read first, like settings from
 * --exec-path, include.path or GIT_CONFIG_PARAMETERS.
 */
function gitCommands(args: string[], at: Place, env: Record<string, string>): (string | null)[] {
  const lines: (string | null)[] = []
  const { options } = gitParts(args, at)
  const setting = (key: string, value: string) => lines.push(...settingCommands(key, value))
  options.forEach((option, n) => {
    const given = option === '-c' ? (options[n + 1] ?? '') : /^-c./.test(option) ? option.slice(2) : undefined
    if (given !== undefined) {
      const [key = '', ...value] = given.split('=')
      setting(key, value.join('='))
    }
    // --config-env key=VARIABLE: a value that Vecdo does not see.
    if (option === '--config-env' || option.startsWith('--config-env=')) {
      const key = (option === '--config-env' ? (options[n + 1] ?? '') : option.slice('--config-env='.length)).split(
        '=',
      )[0]
      if (key && (GIT_RUNS.test(key) || /^include/i.test(key))) lines.push(null)
    }
    if (/^--exec-path=/.test(option)) lines.push(null)
  })
  // Variables of the call, and those that the line exports before it, like export GIT_SSH_COMMAND=…; any, where the
  // line names variables in a way that its text hides, like export GIT_SSH''_COMMAND=… (B2).
  const line = at.line ?? ''
  if (buildsNames(line)) lines.push(null)
  const names = [...GIT_COMMAND_VARIABLES, 'PAGER']
  // Only where the call or the line names one, as each git of a long line looked for each, as the review of 9b42fc4 found.
  const named =
    names.some((name) => env[name] !== undefined) ||
    once('git command variables', line, () => names.some((name) => line.includes(name)))
  for (const name of named ? names : []) {
    const values = new Set([...(env[name] !== undefined ? [env[name] ?? ''] : []), ...valuesOf(name, line)])
    for (const value of values) {
      if (name === 'GIT_SSH_COMMAND') lines.push(...transportCommands(value))
      else if (value) lines.push(value)
    }
  }
  const isUnread = ([name, value]: [string, string]) => GIT_UNREAD_VARIABLES.test(name) && !givesGitNothing(name, value)
  if (Object.entries(env).some(isUnread) || givesGitUnread(line)) lines.push(null)
  // A shell alias, with the words after its name, which git gives the shell.
  const raw = gitParts(args, at)
  if (raw.command !== '' && !GIT_COMMANDS.has(raw.command)) {
    const expanded = gitAliased(args, at)
    const last = gitParts(expanded, at)
    if (!GIT_COMMANDS.has(last.command)) {
      const value = gitAlias(last.command, last.options, at)
      if (value === null) lines.push(null)
      else if (value?.startsWith('!')) lines.push(`${value.slice(1)} ${wordsShown(last.rest)}`.trim())
    }
  }
  const { command, rest } = gitIn(args, at)
  // The value of an option, joined with = or the next word, also a short one joined, like -x'make test' or -Ocat.
  const valuesOfOption = (short: string | null, ...long: string[]) =>
    rest.flatMap((arg, n) => {
      if (long.includes(arg) || (short !== null && arg === short)) return [rest[n + 1] ?? '']
      const joined = long.find((name) => arg.startsWith(`${name}=`))
      if (joined) return [arg.slice(joined.length + 1)]
      return short !== null && arg.startsWith(short) && !arg.startsWith('--') && arg.length > short.length
        ? [arg.slice(short.length)]
        : []
    })
  if (command === 'rebase') lines.push(...valuesOfOption('-x', '--exec'))
  if (command === 'bisect' && rest[0] === 'run') lines.push(wordsShown(rest.slice(1)))
  if (command === 'submodule') {
    const foreach = rest.indexOf('foreach')
    if (foreach >= 0)
      lines.push(
        rest
          .slice(foreach + 1)
          .filter((arg) => !/^(--recursive|-q|--quiet)$/.test(arg))
          .join(' '),
      )
  }
  if (command === 'difftool') lines.push(...valuesOfOption('-x', '--extcmd'))
  if (command === 'grep') lines.push(...valuesOfOption('-O', '--open-files-in-pager').filter(Boolean))
  if (/^(clone|fetch|pull|ls-remote|archive)$/.test(command))
    lines.push(
      ...valuesOfOption(command === 'clone' || command === 'ls-remote' ? '-u' : null, '--upload-pack', '--exec'),
    )
  if (/^(push|send-pack)$/.test(command)) lines.push(...valuesOfOption(null, '--receive-pack', '--exec'))
  if ((command === 'clone' || command === 'init') && rest.some((arg) => /^--template(=|$)/.test(arg))) lines.push(null)
  if (command === 'send-email')
    lines.push(...valuesOfOption(null, '--to-cmd', '--cc-cmd', '--header-cmd', '--sendmail-cmd'))
  // What the settings of the repository itself run, which a turn before may have set, like core.fsmonitor of a
  // repository in /tmp or one inside the task, as the review of c8796fd found (S6).
  lines.push(...repositoryCommands(gitParts(args, at).at.folder))
  return [...new Set(lines)]
}

/**
 * What a setting of git runs, each a line of sh: `null` for one that Vecdo cannot read first, like include.path,
 * core.hooksPath of another folder or a helper by its name.
 */
function settingCommands(key: string, value: string): (string | null)[] {
  const name = key.toLowerCase()
  if (name.startsWith('alias.')) return []
  if (/^include(if\..*)?\.path$/.test(name) || /^init\.templatedir$/.test(name)) return [null]
  // A hook that settings define by a name: which command it has, or when it runs, may stand elsewhere in them.
  const ofHook = /^hook\.(?:.*\.)?([^.]+)$/s.exec(name)?.[1]
  if (ofHook !== undefined) return ofHook === 'command' ? [value] : ofHook === 'enabled' ? [] : [null]
  // The hooks of a folder that Vecdo does not read first.
  if (name === 'core.hookspath') return /^(\/dev\/null|)$/.test(value) ? [] : [null]
  // ext:: URLs, which run a command.
  if (name === 'protocol.ext.allow' || name === 'protocol.allow') return /^(always|user)$/i.test(value) ? [null] : []
  if (/sshcommand$/.test(name)) return transportCommands(value)
  if (name === 'core.fsmonitor') return /^(true|false|yes|no|on|off|1|0|)$/i.test(value) ? [] : [value]
  if (/\.helper$/.test(name)) {
    if (value.startsWith('!')) return [value.slice(1)]
    if (value && !/^(cache|store|osxkeychain|manager|manager-core|libsecret|wincred)( |$)/.test(value))
      return [isAbsolute(value) ? value : null]
    return []
  }
  return GIT_RUNS_COMMAND.test(name) ? [value.replace(/^!/, '')] : []
}

/**
 * What the settings files of a repository itself run, with those that they include: not those of the user or the
 * system, which no turn of a task changes in the data guard, and which the user set up like their own terminal.
 */
function repositoryCommands(folder: string): (string | null)[] {
  const repository = gitFolders(folder)
  if (!repository) return []
  return once('repository commands', repository.gitDir, () => {
    const files = [join(repository.common, 'config'), join(repository.gitDir, 'config.worktree')]
    const { found, isWhole } = settingsFrom(files, readSmall)
    // The hooks are read by `gitHookScripts`, and what includes name is among the files.
    const settings = found.flatMap((one) => one.settings)
    const lines = settings
      .filter(([key]) => !/^(core\.hookspath$|hook\.|include(if)?\.)/.test(key))
      .flatMap(([key, value]) => settingCommands(key, value))
    return [...new Set(isWhole ? lines : [...lines, null])]
  })
}

/** The hooks that a command of git runs. */
const HOOKS_OF: Record<string, string[]> = (() => {
  const commit = ['pre-commit', 'prepare-commit-msg', 'commit-msg', 'post-commit']
  const refs = ['reference-transaction', 'post-index-change']
  return {
    commit: [...commit, ...refs],
    merge: ['pre-merge-commit', 'prepare-commit-msg', 'commit-msg', 'post-merge', ...refs],
    pull: [
      'pre-merge-commit',
      'prepare-commit-msg',
      'commit-msg',
      'post-merge',
      'pre-rebase',
      'post-rewrite',
      'post-checkout',
      ...refs,
    ],
    push: ['pre-push', 'reference-transaction'],
    checkout: ['post-checkout', ...refs],
    switch: ['post-checkout', ...refs],
    worktree: ['post-checkout', ...refs],
    clone: [],
    rebase: ['pre-rebase', 'post-rewrite', 'post-checkout', 'prepare-commit-msg', 'commit-msg', ...refs],
    am: ['applypatch-msg', 'pre-applypatch', 'post-applypatch', 'post-rewrite', ...refs],
    'cherry-pick': [...commit, 'post-rewrite', ...refs],
    revert: [...commit, ...refs],
    reset: refs,
    restore: refs,
    add: refs,
    rm: refs,
    mv: refs,
    stash: refs,
    fetch: ['reference-transaction'],
    branch: ['reference-transaction'],
    tag: ['reference-transaction'],
    'update-ref': ['reference-transaction'],
    gc: ['pre-auto-gc'],
    'send-email': ['sendemail-validate'],
  }
})()

/**
 * The hooks that a command of git runs where they are, also those that a turn before wrote, as the review of c8796fd
 * found (S6): their text, like a script; for husky, lefthook and pre-commit, what they run of the project, like
 * .husky/pre-commit, the run of lefthook.yml or the entry of .pre-commit-config.yaml. `null` for one that Vecdo cannot
 * read. Also the hooks that the settings of git define, those of the user too. Not those that --no-verify skips.
 */
function gitHookScripts(args: string[], at: Place): (string | null)[] {
  const { at: place, command, rest } = gitIn(args, at)
  const isSkipped = rest.some(
    (arg) => arg === '--no-verify' || (command === 'commit' && /^-[a-zA-Z]*n[a-zA-Z]*$/.test(arg)),
  )
  // git hook run <hook> runs those of the hook that it names.
  const all = command === 'hook' && rest[0] === 'run' ? operands(rest.slice(1)) : (HOOKS_OF[command] ?? [])
  const names = all.filter(
    (name) =>
      !isSkipped || !/^(pre-commit|commit-msg|pre-merge-commit|pre-push|pre-applypatch|applypatch-msg)$/.test(name),
  )
  if (names.length === 0) return []
  const repository = gitFolders(place.folder)
  if (!repository) return []
  // The folder of the hooks: core.hooksPath of -c or of the settings, else hooks of the repository.
  const given = gitParts(args, at)
    .options.flatMap((option, n, all) => {
      const value = option === '-c' ? (all[n + 1] ?? '') : /^-c./.test(option) ? option.slice(2) : ''
      return /^core\.hookspath=/i.test(value) ? [value.slice('core.hooksPath='.length)] : []
    })
    .at(-1)
  const hooksPath = given ?? gitSettingsOf(place.folder).get('core.hookspath')?.at(-1)
  // git runs them in the folder of its files.
  const scripts: (string | null)[] = commandsOfHooks(place.folder, names).map((line) =>
    at.folder === repository.top ? line : `cd ${wordsShown([repository.top])} && ${line}`,
  )
  if (hooksPath === '/dev/null') return [...new Set(scripts)]
  const own = hooksPath ? pathInSettings(hooksPath) : join(repository.common, 'hooks')
  if (own === null) return [...new Set([...scripts, null])]
  const folder = resolve(repository.top, own)
  for (const name of names) {
    const path = join(folder, name)
    if (!present(path)) continue
    scripts.push(...hookScripts(path, name, repository.top))
  }
  // Each once, as nine hooks that Vecdo cannot read asked the same nine times, as the review of 9b42fc4 found.
  return [...new Set(scripts)]
}

/**
 * The commands of the hooks that the settings of git define, like [hook "lint"] or [hook] without a name, for these hooks
 * of git: also one that is turned off, which another setting may turn on.
 */
function commandsOfHooks(folder: string, names: readonly string[]): string[] {
  const settings = gitSettingsOf(folder)
  return [...settings].flatMap(([key, values]) => {
    const own = /^(hook(?:\..*)?)\.command$/s.exec(key)?.[1]
    const isRun = own !== undefined && (settings.get(`${own}.event`) ?? []).some((event) => names.includes(event))
    return isRun ? (values.at(-1) ?? []) : []
  })
}

/**
 * The text of a file of settings or hooks when they run: what the line writes to it, or what is on the disk, also where
 * only git writes it in a way that Vecdo cannot tell, like git stash or git pull, which bring what a commit holds.
 * `null` when another program writes it so, like curl … > .husky/pre-commit, or Vecdo cannot read it.
 */
function settingsText(path: string): string | null {
  const written = writtenText(path)
  if (written === undefined || written.text !== null) return written?.text ?? diskText(path)
  return writtenByOthers(path) ? null : diskText(path)
}

/** Whether a program other than git writes a file in the line, see `settingsText`. */
function writtenByOthers(path: string): boolean {
  const context = judgedNow()
  return (context?.calls ?? []).some(
    (placed) =>
      !context?.running.includes(placed.call) &&
      !runsAfter(placed.call, readFor) &&
      nameOfProgram(runs(placed.call.words).path, placed.at.dialect) !== 'git' &&
      writeOf(placed, path) !== undefined,
  )
}

/** Whether a file of settings or hooks is there when they run: on the disk, or written by the line, see `settingsText`. */
function present(path: string): boolean {
  if (exists(path)) return true
  const written = writtenText(path)
  return written !== undefined && (written.text !== null || writtenByOthers(path))
}

/**
 * The same of a hook, or of the settings that say what hooks run, which are shown like a script, see `withFilesNow`: then
 * also what only git writes, like git pull before git commit, is not known.
 */
function hookText(path: string): string | null {
  const written = standing ? writtenText(path) : undefined
  if (written) return written.text
  standing?.add(path)
  return settingsText(path)
}

/** What a hook runs: see `gitHookScripts`. */
function hookScripts(path: string, name: string, top: string, depth = 0): (string | null)[] {
  const text = hookText(path)
  if (text === null || depth > 2) return [null]
  // husky 9: .husky/_/<hook> runs .husky/_/h, which runs .husky/<hook> with sh.
  if (/^\s*(#!.*\n\s*)?\.\s+"?(\$\(dirname\s+(--\s+)?"?\$0"?\)|\$\{0%\/\*\})\/h"?\s*$/.test(text)) {
    const own = join(dirname(dirname(path)), name)
    return present(own) ? hookScripts(own, name, top, depth + 1) : []
  }
  if (/\blefthook\b/.test(text) && /call_lefthook|lefthook"? run|LEFTHOOK/.test(text)) return lefthookLines(top, name)
  if (/pre-commit\.com|-m ?pre_commit|hook-impl/.test(text)) return preCommitLines(top, name)
  // husky 4 to 8: the line that sources husky.sh of its own folder, which only sets up.
  const body = text.replace(/^\s*\.\s+"?\$\(dirname\s+(--\s+)?"?\$0"?\)\/_\/husky\.sh"?\s*$/m, '')
  const shebang = /^#!\s*(\S+)(?:[ \t]+(\S+))?/.exec(body)
  const interpreter = shebang ? programOf(shebang[1] === undefined ? '' : shebang[1]) : 'sh'
  const program = interpreter === 'env' ? (shebang?.[2] ?? '') : interpreter
  if (/^(sh|bash|zsh|dash|ksh)$/.test(program)) return [body]
  // A hook of another language runs like its program with the file.
  return program ? [wordsShown([program, path])] : [null]
}

/** The places of the settings of lefthook in a project. */
const LEFTHOOK_FILES = ['lefthook', '.lefthook', 'lefthook-local', '.lefthook-local', '.config/lefthook'].flatMap(
  (name) => [`${name}.yml`, `${name}.yaml`],
)

/**
 * What lefthook runs for a hook, by its settings files: each run of its commands or jobs, with $FILES for the files that
 * it gives them, and each script of .lefthook/<hook>/ with its runner. `null` where Vecdo cannot read them, like
 * settings from another place, extends or remotes, or an anchor of YAML.
 */
function lefthookLines(top: string, hook: string): (string | null)[] {
  const lines: (string | null)[] = []
  for (const file of LEFTHOOK_FILES.map((name) => join(top, name))) {
    if (!present(file)) continue
    const text = hookText(file)
    if (
      text === null ||
      /^\s*(extends|remotes?|source_dir|source_dir_local)\s*:/m.test(text) ||
      /[&*]\w|<<:|!\w/.test(text.replace(/"[^"\n]*"|'[^'\n]*'/g, ''))
    ) {
      lines.push(null)
      continue
    }
    const all = text.split(/\r?\n/)
    const start = all.findIndex((line) => new RegExp(`^["']?${hook}["']?\\s*:`).test(line))
    if (start < 0) continue
    const end = all.findIndex((line, n) => n > start && /^\S/.test(line) && !line.startsWith('#'))
    const block = all.slice(start + 1, end < 0 ? undefined : end)
    const indent = (line: string) => line.length - line.trimStart().length
    let runner: string | undefined
    for (let n = 0; n < block.length; n++) {
      const line = block[n] ?? ''
      const pair = /^\s*(?:-\s+)?["']?([\w.-]+)["']?\s*:\s*(.*?)\s*$/.exec(line)
      if (!pair) continue
      const [, key = '', raw = ''] = pair
      let value = raw.replace(/^"(.*)"$|^'(.*)'$/, '$1$2')
      if (/^[|>][+-]?\d*$/.test(raw)) {
        const more: string[] = []
        while (n + 1 < block.length && (indent(block[n + 1] ?? '') > indent(line) || !(block[n + 1] ?? '').trim()))
          more.push((block[++n] ?? '').trim())
        value = more.join('\n')
      }
      const files = (line: string) => line.replace(/\{(staged_files|all_files|files|push_files|cmd|\d+)\}/g, '$FILES')
      if (key === 'run') lines.push(files(value))
      else if (key === 'runner') runner = value
      else if (key === 'script') lines.push(wordsShown([runner ?? 'sh', join(top, '.lefthook', hook, value)]))
      else if (/\.\w+$/.test(key) && raw === '') {
        // A script of scripts:, by its name, with the runner of its next lines.
        const own = block.slice(n + 1).find((next) => /^\s*runner\s*:/.test(next))
        const by = own ? own.replace(/^\s*runner\s*:\s*/, '').replace(/^"(.*)"$|^'(.*)'$/, '$1$2') : 'sh'
        lines.push(wordsShown([by, join(top, '.lefthook', hook, key)]))
      }
    }
  }
  return lines
}

/**
 * What pre-commit runs of its settings, .pre-commit-config.yaml: the entry of each hook with its args. Those of other
 * repositories by their rev, which pre-commit gets like a package, count like one. `null` where Vecdo cannot read them.
 */
function preCommitLines(top: string, hook: string): (string | null)[] {
  const file = join(top, '.pre-commit-config.yaml')
  if (!present(file)) return []
  const text = hookText(file)
  if (text === null || /[&*]\w|<<:|!\w/.test(text.replace(/"[^"\n]*"|'[^'\n]*'/g, ''))) return [null]
  const lines: (string | null)[] = []
  // Each hook from its - id: to the next item.
  const items = text.split(/^(?=\s*-\s+(?:id|repo)\s*:)/m)
  for (const item of items) {
    const entry = /^\s*entry\s*:\s*(.*?)\s*$/m.exec(item)?.[1]
    if (entry === undefined) continue
    const stages = /^\s*stages\s*:\s*\[([^\]]*)\]/m.exec(item)?.[1]
    if (
      stages !== undefined &&
      !stages
        .split(',')
        .some((stage) => [hook, hook.replace(/^pre-/, '')].includes(stage.trim().replace(/^["']|["']$/g, '')))
    )
      continue
    const unquoted = (value: string) => value.replace(/^"(.*)"$|^'(.*)'$/, '$1$2')
    if (/^[|>]/.test(entry)) {
      lines.push(null)
      continue
    }
    const flow = /^\s*args\s*:\s*\[([^\]]*)\]/m.exec(item)?.[1]
    const block = /^(\s*)args\s*:\s*$/m.exec(item)
    const args =
      flow !== undefined
        ? flow
            .split(',')
            .map((arg) => unquoted(arg.trim()))
            .filter(Boolean)
        : []
    if (block) {
      lines.push(null)
      continue
    }
    lines.push(`${unquoted(entry)}${args.length > 0 ? ` ${wordsShown(args)}` : ''}`)
  }
  return lines
}

/**
 * Whether the line, or one judged with it, changes what git runs by itself: writes a hook, like
 * printf … > .git/hooks/pre-commit before git commit, as the re-review of ad28958 found, or a settings file of git, or
 * sets a setting that runs a program with git config, like core.hooksPath or core.pager. Hooks and settings that were
 * there before the line are hidden commands, for the PR after this one.
 */
function changesWhatGitRuns(call: Call, at: Place): boolean {
  const context = judgedNow()
  if (!context) return false
  // The calls that may change it, found once for each call of the line, as each git of a long line asked of all of
  // them, which took seconds for a line of many git status, as the re-check of 8f5084e found.
  const writers = context.gitWriters
  for (; writers.seen < context.calls.length; writers.seen++) {
    const placed = context.calls[writers.seen]
    const always = placed && mayChangeWhatGitRuns(placed)
    if (placed && always !== false) writers.found.push({ placed, always: always === true })
  }
  const others = writers.found.filter(
    ({ placed }) => placed.call !== call && !context.running.includes(placed.call) && !runsAfter(placed.call, call),
  )
  if (others.some(({ always }) => always)) return true
  if (others.length === 0) return false
  const repository = gitFolders(at.folder)
  const home = homedir()
  const config = process.env.XDG_CONFIG_HOME || join(home, '.config')
  const given = repository ? gitSettingsOf(at.folder).get('core.hookspath')?.at(-1) : undefined
  const hooksPath = given ? pathInSettings(given) : null
  const hooks = repository
    ? [join(repository.common, 'hooks'), ...(hooksPath ? [resolve(repository.top, hooksPath)] : [])]
    : []
  const paths = [
    join(home, '.gitconfig'),
    join(config, 'git', 'config'),
    ...(repository ? [join(repository.common, 'config'), join(repository.gitDir, 'config.worktree')] : []),
    ...hooks.flatMap((folder) => GIT_HOOKS.map((hook) => join(folder, hook))),
  ]
  return others.some(({ placed }) => paths.some((path) => writeOf(placed, path) !== undefined))
}

/**
 * Whether a call may change what git runs, by itself and whatever else the line does: `true` for git config of a
 * setting that runs a program, `false` for a call that cannot, and `undefined` for one that names a settings file or a
 * hook of git, or may name one in a way that Vecdo cannot read, like > "$h", whose writes tell.
 */
function mayChangeWhatGitRuns({ call, at }: Placed): boolean | undefined {
  const ran = runs(call.words)
  if (nameOfProgram(ran.path, at.dialect) === 'git') {
    const { command, rest } = gitParts(ran.args, at)
    if (command !== 'config') return false
    const words = gitConfigWords(rest)
    if (words === null) return !rest.some((arg) => /^(-l|--list|--get.*|--unset.*)$/.test(arg))
    const [first = '', second] = words
    if (/^(get|list|unset|remove-section|rename-section|get-.*)$/.test(first)) return false
    const key = /^(set|add)$/.test(first) ? (second ?? '') : first
    return words.length >= 2 && !/^alias\./i.test(key) && (GIT_RUNS.test(key) || /^include/i.test(key))
  }
  // What only shows or looks for something, like echo or sed without a file to write, changes none of them.
  const isWritten = (word: string) => !/[$`]/.test(word) || call.literal?.get(word) === true
  const args = ran.args.map((arg) => (isWritten(arg) ? arg : UNKNOWN))
  const isPrinted = at.dialect === 'sh' && (call.outputs ?? []).length === 0
  if (isPrinted && isWritten(ran.path) && showsWith(programOf(ran.path), args)) return false
  const named = /\.git\b|hooks|husky|gitconfig|git[\\/]config/i
  const text = [...call.words, ...(call.outputs ?? [])].join(' ')
  const line = at.line ?? ''
  if (named.test(text) || (/[$`*?[{]/.test(text) && once('names git', line, () => named.test(line)))) return undefined
  return false
}

/**
 * The folder that git works in, after its own options like -C ~/other-project, and its command with its words: the
 * command of an alias of its settings, like push --force of git p with alias.p = push --force, as the re-review of
 * ad28958 found (aliases). A shell alias, or one that Vecdo cannot read, stays the word that names it.
 */
function gitIn(args: string[], start: Place): ReturnType<typeof gitParts> {
  const parts = gitParts(args, start)
  const expanded = gitAliased(args, parts.at)
  return expanded === args ? parts : gitParts(expanded, start)
}

/** `gitIn` without aliases: the folder, the command as it is written, and its words. */
function gitParts(args: string[], start: Place): { at: Place; command: string; rest: string[]; options: string[] } {
  let at = start
  let n = 0
  for (; n < args.length && (args[n] ?? '').startsWith('-'); n++) {
    const [option = '', value] = (args[n] ?? '').split('=', 2)
    if (option === '-C' || option === '--work-tree') at = inFolder(at, value ?? args[n + 1] ?? '')
    if (value === undefined && ['-C', '-c', '--git-dir', '--work-tree', '--config-env', '--namespace'].includes(option))
      n++
  }
  return { at, command: args[n] ?? '', rest: args.slice(n + 1), options: args.slice(0, n) }
}

/** The commands of git itself, which no alias can stand for. */
const GIT_COMMANDS = new Set(
  `add am annotate apply archive bisect blame branch bugreport bundle cat-file check-attr check-ignore check-mailmap
  check-ref-format checkout checkout-index cherry cherry-pick citool clean clone column commit commit-graph commit-tree
  config count-objects credential credential-cache credential-store describe diagnose diff diff-files diff-index
  diff-tree difftool fast-export fast-import fetch fetch-pack filter-branch fmt-merge-msg for-each-ref for-each-repo
  format-patch fsck gc get-tar-commit-id grep gui hash-object help hook http-backend index-pack init init-db instaweb
  interpret-trailers log ls-files ls-remote ls-tree mailinfo mailsplit maintenance merge merge-base merge-file
  merge-index merge-one-file merge-tree mergetool mktag mktree multi-pack-index mv name-rev notes p4 pack-objects
  pack-redundant pack-refs patch-id prune prune-packed pull push quiltimport range-diff read-tree rebase receive-pack
  reflog refs remote repack replace replay request-pull rerere reset restore rev-list rev-parse revert rm send-email
  send-pack shortlog show show-branch show-index show-ref sparse-checkout stage stash status stripspace submodule svn
  switch symbolic-ref tag unpack-file unpack-objects update-index update-ref update-server-info upload-archive
  upload-pack var verify-commit verify-pack verify-tag version whatchanged worktree write-tree`.split(/\s+/),
)

/**
 * The words of git with the command of an alias in place of its name, also an alias of an alias, like git p origin main
 * as git push --force origin main: the same words where the command is no alias, a shell alias, or one that Vecdo cannot
 * read, see `gitAlias`.
 */
function gitAliased(args: string[], at: Place): string[] {
  let words = args
  const seen = new Set<string>()
  for (let hops = 0; hops < 10; hops++) {
    const { command, rest, options } = gitParts(words, at)
    if (command === '' || GIT_COMMANDS.has(command) || seen.has(command)) return words
    seen.add(command)
    const value = gitAlias(command, options, at)
    if (value === undefined || value === null || value.startsWith('!')) return words
    const expanded = callsIn(value, 'sh')[0]?.words ?? []
    if (expanded.length === 0) return words
    words = [...options, ...expanded, ...rest]
  }
  return words
}

/**
 * The value of an alias of git, like push --force of alias.p or !ssh prod of alias.x: of -c of the call, of git config
 * in the line, or of the settings files of git. `undefined` where there is none, `null` where Vecdo cannot read it, like
 * git config alias.p "$X" in the line or settings from variables like GIT_CONFIG_PARAMETERS.
 */
function gitAlias(name: string, options: string[], at: Place): string | null | undefined {
  // -c alias.p=… of the call itself, the last one.
  let own: string | undefined
  options.forEach((option, n) => {
    const setting = option === '-c' ? (options[n + 1] ?? '') : /^-c./.test(option) ? option.slice(2) : ''
    const [key = '', ...value] = setting.split('=')
    if (isAliasOf(key, name)) own = value.join('=')
  })
  if (own !== undefined) return own
  const lines = [at.line ?? '', ...(judgedNow()?.lines ?? [])]
  if (lines.some(givesGitUnread)) return null
  // git config alias.p '…' in the line, or one judged with it, before the call or after it in a loop.
  let inLine: string | null | undefined
  for (const { call, at: there } of judgedNow()?.calls ?? []) {
    const ran = runs(call.words)
    if (nameOfProgram(ran.path, there.dialect) !== 'git') continue
    const { command, rest } = gitParts(ran.args, there)
    if (command !== 'config') continue
    const words = gitConfigWords(rest)
    if (words === null) {
      if (rest.some((arg) => arg.toLowerCase().includes(`alias.${name}`.toLowerCase()))) inLine = null
      continue
    }
    const [first = '', second, third] = words
    const [named, value] = /^(set|add)$/.test(first) ? [second, third] : [first, second]
    if (named === undefined || !isAliasOf(named, name) || value === undefined) continue
    inLine = /[$`]/.test(value) ? null : value
  }
  return inLine === undefined ? aliasesIn(at.folder, name).at(-1) : inLine
}

/** Whether a setting is this alias of git: alias.p, or alias.p.command, as [alias "p"] with a command has it. */
function isAliasOf(key: string, name: string): boolean {
  const alias = `alias.${name}`.toLowerCase()
  return [alias, `${alias}.command`].includes(key.toLowerCase())
}

/** The values of an alias in the settings files of git for a folder: the last one counts. */
function aliasesIn(folder: string, name: string): string[] {
  return once(`alias ${name}`, folder, () =>
    gitConfigFiles(folder).flatMap(({ settings }) =>
      settings.flatMap(([key, value]) => (isAliasOf(key, name) ? [value] : [])),
    ),
  )
}

/**
 * The words of git config that are no option, like alias.p and push --force of git config --global alias.p
 * 'push --force': `null` with an option that Vecdo does not know, like --edit, which may set anything.
 */
function gitConfigWords(rest: string[]): string[] | null {
  const words: string[] = []
  for (let n = 0; n < rest.length; n++) {
    const word = rest[n] ?? ''
    if (!word.startsWith('-') || word === '-') words.push(word)
    else if (/^(-f|--file|--blob|--type|--default|--comment|--value)$/.test(word)) n++
    else if (
      !/^(--global|--system|--local|--worktree|--add|--replace-all|--bool|--int|--path|--expiry-date|--no-type|-z|--null|--includes|--no-includes|--show-origin|--show-scope|--file=.*|--type=.*|--comment=.*|--value=.*|--all|--fixed-value)$/.test(
        word,
      )
    )
      return null
  }
  return words
}

/** Whether each place of Homebrew is there, by the time when Vecdo looked. */
const brewThere = new Map<string, { at: number; there: boolean }>()

/**
 * The places of Homebrew of `setupFiles.brew` that are there, looked at again after a minute: /home of a Mac is one of
 * the automounter, where a stat of /home/linuxbrew takes some ms, which each git of a line paid.
 */
function brewPrefixes(): string[] {
  return setupFiles.brew.filter((prefix) => {
    const kept = brewThere.get(prefix)
    if (kept && Date.now() - kept.at < 60_000) return kept.there
    const there = existsSync(prefix)
    brewThere.set(prefix, { at: Date.now(), there })
    return there
  })
}

/**
 * The settings files of git for a folder, in the order that git reads them, with every file that they include, also
 * one of a condition, like [includeIf "gitdir:~/work/"]: the system's, the user's, and those of the repository.
 */
function gitConfigFiles(folder: string): ReturnType<typeof settingsFrom>['found'] {
  return once('settings files of git', folder, () => findGitConfigFiles(folder))
}

function findGitConfigFiles(folder: string): ReturnType<typeof settingsFrom>['found'] {
  const home = homedir()
  const config = process.env.XDG_CONFIG_HOME || join(home, '.config')
  const repository = gitFolders(folder)
  const start = [
    '/etc/gitconfig',
    ...brewPrefixes().map((prefix) => join(prefix, 'etc', 'gitconfig')),
    join(config, 'git', 'config'),
    join(home, '.gitconfig'),
    ...(repository ? [join(repository.common, 'config'), join(repository.gitDir, 'config.worktree')] : []),
  ]
  return settingsFrom(start, readSmall).found
}

/** What git does that is asked, and where it may be in a throwaway repository, how Vecdo can tell that. */
const git: Rule = (all, at) => {
  const found = ofGit(all, at)
  if (found === null || Array.isArray(found) || !THROWN.has(found.title) || !mayBeThrown(all, at)) return found
  const isUntold = MAY_BE_UNTOLD.has(found.title) && mayBeTold(all, at)
  return { ...found, way: 'plain', ...(isUntold ? { untold: true as const } : {}) }
}

const ofGit: Rule = (all, start) => {
  // An alias by what it stands for, like git p origin main with alias.p = push --force.
  const aliased = gitAliased(all, start)
  let args = aliased
  let at = start
  // Settings for this command, like -c remote.origin.mirror=true, which can change what pull, fetch or push do.
  const settings: string[] = []
  const options: string[] = []
  while (args[0]?.startsWith('-')) {
    options.push(args[0])
    if (args[0] === '-C' || args[0] === '--work-tree') at = inFolder(at, args[1] ?? '')
    const joined = /^(?:-c|--config-env=)(.+)$/.exec(args[0])?.[1]
    if (args[0] === '-c' || args[0] === '--config-env') settings.push((args[1] ?? '').split('=')[0] ?? '')
    else if (joined) settings.push(joined.split('=')[0] ?? '')
    args = args.slice(['-C', '-c', '--git-dir', '--work-tree', '--config-env'].includes(args[0]) ? 2 : 1)
  }
  const configured = settings.length > 0 || Object.keys(start.env ?? {}).some((name) => /^GIT_CONFIG(_|$)/.test(name))
  const [command = '', ...given] = args
  const rest = command === 'push' ? withoutFiles(given) : given
  const has = (...options: string[]) => rest.some((arg) => options.includes(arg))
  // Whether the engine's own git would find the same as this call: no alias, no settings or variables of git for it,
  // no other git folder, and nothing that xargs gives it. Only then is what goes said (`Goes`).
  const same =
    aliased === all &&
    !configured &&
    options.every((option) => option === '-C') &&
    !Object.keys(start.env ?? {}).some((name) => name.startsWith('GIT_')) &&
    start.fed === undefined &&
    !at.unsure
  const kept = (concern: Concern, goes: Goes | null): Concern => (same && goes ? { ...concern, goes } : concern)
  // A repository that is thrown away: what git does to its branches, its history and its files takes away no more than a
  // command that deletes it.
  if (OWN_HISTORY.has(command) && aliased === all && start.fed === undefined && isThrowaway(all, start)) return null
  if (CHANGES_CHECKOUT.has(command) && isOfUser(at) && (configured || !forwardToServer(command, rest, at))) {
    return history('Change your own checkout of the project?')
  }
  switch (command) {
    case 'credential':
    case 'credential-osxkeychain':
    case 'credential-manager':
    case 'credential-store':
    case 'credential-cache':
      // Prints the password or token that git keeps for a server.
      return has('fill', 'get') ? secret('Show a password of git?') : null
    case 'fetch': {
      // Only git fetch <remote> main:main, which moves main forward to the same branch of a real remote, as the review of
      // #167 asked. Not from a path, like git fetch ./ HEAD:main, not another branch of the server onto main, and not
      // with +, --force or --update-head-ok, which put the work of the task on main.
      const [remote, ...specs] = rest.filter((arg) => !arg.startsWith('-'))
      // A refspec of the settings, like -c remote.origin.fetch=+refs/heads/*:refs/heads/*, can move every branch.
      if (settings.some((key) => /^remote\..*\.fetch$/i.test(key))) return history('Change the main branch?')
      const intoMain = specs.filter((spec) => /:(refs\/heads\/)?(main|master)$/.test(spec))
      if (intoMain.length === 0) return null
      const forced = has('--force', '-f', '--update-head-ok', '-u') || intoMain.some((spec) => spec.startsWith('+'))
      const branch = (ref: string) => ref.replace(/^refs\/heads\//, '')
      const sameName = intoMain.every((spec) => {
        const [source = '', target = ''] = spec.split(':')
        return branch(source) === branch(target)
      })
      const fromRemote = remote !== undefined && remotesOf(at.folder).includes(remote)
      return fromRemote && sameName && !forced && !configured ? null : history('Change the main branch?')
    }
    case 'push': {
      if (has('--dry-run', '-n')) return null
      if (has('--delete', '-d') || rest.some((arg) => /^:./.test(arg)))
        return kept(data('Delete a branch on the server?'), pushGone(rest, at, true))
      // A mirror, --prune or a push refspec of the settings deletes or moves the branches of others, as the re-review of
      // the freedom fixes found.
      if (
        has('--prune', '--mirror') ||
        settings.some((key) => /^remote\..*\.(mirror|push)$|^push\.default$/i.test(key))
      ) {
        return data('Delete or overwrite branches on the server?')
      }
      // Also among other short options, like -uf, but not in the value of -o.
      const forced = rest.some((arg) => /^(-[a-np-zA-Z0-9]*f[a-zA-Z0-9]*|--force.*|--mirror|\+.+)$/.test(arg))
      // Not the same category, so that a standing permission to push does not cover it.
      if (forced) {
        const goes = pushGone(rest, at, false)
        // Said in the question, so that it does not read as if Vecdo could not tell what goes.
        const shared = goes ? undefined : pushTargets(rest, ownBranch(at))?.find((target) => SHARED.test(target))
        return {
          ...kept(data(PUSH_OVER), goes),
          ...(shared ? { never: sharedWhy(shared) } : {}),
        }
      }
      const current = ownBranch(at)
      const named = withNameOfServer(rest, at.folder)
      const targets = pushTargets(named, current)
      // Where Vecdo cannot tell that it goes to a server that the repository knows already, it is a push like any other,
      // and "Always" allows only this very command, not one to the same branch of another server.
      if (!targets || !toKnownRemote(named, options, settings, at))
        return { ...push(PUSH_ELSEWHERE), pushes: pushOf(rest, options, settings, at) }
      if (current && targets.every((target) => target === current))
        return ownToo ? { ...PUSHES_OWN, pushes: pushOf(rest, options, settings, at) } : { ...PUSHES_OWN }
      return {
        ...push(PUSH_ELSEWHERE),
        rule: `git push to ${targets.join(' ')}`,
        pushes: pushOf(rest, options, settings, at),
        ...(reachesNoMain(named, targets, at.folder) ? { apart: true as const } : {}),
      }
    }
    case 'remote':
    case 'config':
      return changesAddress(command, rest) && reachesItsRepository(rest, at)
        ? { ...push('Change where git sends the work?'), consequence: ELSEWHERE_LATER }
        : null
    case 'switch':
    case 'checkout': {
      // -B and -C put a branch that is there where the task is, like git branch -f: also main.
      const name = rest.flatMap((arg, at) => {
        if (['-B', '-C', '--force-create'].includes(arg)) return [rest[at + 1] ?? '']
        if (/^-[BC]./.test(arg)) return [arg.slice(2)]
        return arg.startsWith('--force-create=') ? [arg.slice('--force-create='.length)] : []
      })[0]
      if (name && name !== ownBranch(at) && branchExists(at.folder, name)) {
        const goes: Goes | null = BRANCH_WORD.test(name) ? { kind: 'branches', folder: at.folder, names: [name] } : null
        return kept(history('Delete or move a branch?'), goes)
      }
      return has('main', 'master') && !has('--', '-b', '-B', '-c', '-C')
        ? history('Work directly on the main branch?')
        : null
    }
    case 'branch':
      return has('-D', '-M', '-C', '-f', '--force')
        ? kept(history('Delete or move a branch?'), branchesGone(rest, at))
        : null
    case 'update-ref':
      // What git knows of a server, which the next fetch brings again, like git branch -rd: not the main branch of it.
      return rest[0] === '-d' &&
        /^refs\/remotes\/(?!.*\.\.)(?!.*\/HEAD$)[\w./+-]+$/.test(rest[1] ?? '') &&
        (rest.length === 2 || (rest.length === 3 && /^[0-9a-f]{40,64}$/.test(rest[2] ?? '')))
        ? null
        : kept(history('Rewrite the git history?'), refGone(rest, at))
    case 'filter-branch':
    case 'filter-repo':
      return history('Rewrite the git history?')
    case 'reflog':
      return has('expire', 'delete') ? history('Delete the git history that is needed to undo?') : null
    case 'gc':
      return rest.some((arg) => arg.startsWith('--prune'))
        ? history('Delete the git history that is needed to undo?')
        : null
    case 'stash':
      return has('drop', 'clear')
        ? kept(
            {
              ...history('Delete stashed changes?'),
              consequence: 'The changes in the stash are deleted. Only git itself can find them again, for a while.',
            },
            stashGone(rest, at),
          )
        : null
    case 'worktree': {
      // prune only forgets worktrees whose folder is gone, and leaves every folder that is there: no data, as the owner
      // decided on 2026-12-10. A worktree that remove deletes is looked at before the question (`worktree-removal.ts`),
      // and one that would lose something is kept first, where its words say exactly which one (`Backups.keep`).
      const [verb, ...words] = rest
      if (verb !== 'remove') return null
      const force = words.some((word) => /^(-f+|--force)$/.test(word))
      const target = words.find((word) => !word.startsWith('-')) ?? ''
      return kept(
        { ...data('Delete a worktree?'), worktree: { folder: at.folder, target, force } },
        worktreeGone(rest, at),
      )
    }
  }
  return null
}

/** A name of a branch or a remote as git takes it, with nothing in it that a shell would change. */
const BRANCH_WORD = /^(?!-)(?!.*\.\.)[\w./+-]+$/

/** A path that a shell leaves as it is: no variable, no pattern, and ~ only for the home folder of the user. */
function plainPath(word: string, at: Place): boolean {
  if (word === '' || /[$`*?[\]{}!]/.test(word) || /^~[^\\/]/.test(word)) return false
  return at.dialect !== 'cmd' || !/[%^]/.test(word)
}

/**
 * The branches whose commits `git branch` with -D, -M, -C or -f takes away or puts elsewhere, `null` when its words do
 * not say it exactly: those it deletes, the one it moves or copies another over, or the one it puts on another commit.
 */
function branchesGone(rest: string[], at: Place): Goes | null {
  const options = rest.filter((arg) => arg.startsWith('-'))
  const names = rest.filter((arg) => !arg.startsWith('-'))
  const known = '-D -d --delete -M -m --move -C -c --copy -f --force -q --quiet'.split(' ')
  if (names.length === 0 || !names.every((name) => BRANCH_WORD.test(name))) return null
  if (!options.every((option) => known.includes(option))) return null
  const does = (...words: string[]) => options.some((option) => words.includes(option))
  const deletes = does('-D', '-d', '--delete')
  const moves = does('-M', '-m', '--move')
  const copies = does('-C', '-c', '--copy')
  if ([deletes, moves, copies].filter(Boolean).length > 1) return null
  const [first = '', second, ...more] = names
  if (deletes) return { kind: 'branches', folder: at.folder, names }
  if (more.length > 0) return null
  if (copies) return { kind: 'branches', folder: at.folder, names: [second ?? first] }
  if (!moves) return { kind: 'branches', folder: at.folder, names: [first] } // -f name [start]
  // Over another branch: that one loses its commits, and the one that is moved its name.
  const from = second === undefined ? currentBranch(at.folder) : first
  return from ? { kind: 'branches', folder: at.folder, names: [second ?? first], renamed: from } : null
}

/** What stands right below refs/ and belongs to git, to what works with it, or to Vecdo: no name that somebody gave. */
const REFS_OF_GIT = new Set(
  'tags remotes stash notes replace original bisect worktree rewritten prefetch vecdo'.split(' '),
)

/**
 * The one name that `git update-ref` deletes or puts on another commit, `null` when its words do not say it exactly: a
 * branch, or a name that somebody gave a commit, like refs/tmp/x. Never what git itself or Vecdo keep below refs/, nor
 * HEAD, which stands for another name.
 */
function refGone(rest: string[], at: Place): Goes | null {
  const words: string[] = []
  for (let n = 0; n < rest.length; n++) {
    const word = rest[n] ?? ''
    if (word === '-m') n++
    else if (word !== '-d' && word !== '--no-deref' && word !== '--create-reflog') words.push(word)
  }
  const [ref = '', ...commits] = words
  const [refs, top = '', ...name] = ref.split('/')
  if (commits.length > 2 || words.some((word) => word.startsWith('-')) || !BRANCH_WORD.test(ref)) return null
  if (refs !== 'refs' || name.length === 0 || REFS_OF_GIT.has(top)) return null
  return { kind: 'branches', folder: at.folder, names: [], refs: [ref] }
}

/** The entries that `git stash drop` or `clear` takes away, `null` when its words do not say it exactly. */
function stashGone(rest: string[], at: Place): Goes | null {
  const [verb = '', ...more] = rest
  const words = more.filter((arg) => arg !== '-q' && arg !== '--quiet')
  if (verb === 'clear') return words.length === 0 ? { kind: 'stash', folder: at.folder, entries: 'all' } : null
  if (verb !== 'drop' || words.length > 1) return null
  const named = /^(?:stash@\{(\d+)\}|(\d+))$/.exec(words[0] ?? '0')
  if (!named) return null
  return { kind: 'stash', folder: at.folder, entries: [Number(named[1] ?? named[2])] }
}

/** The folder that `git worktree remove` takes away, `null` when its words do not say it exactly, like for prune. */
function worktreeGone(rest: string[], at: Place): Goes | null {
  const [verb = '', ...more] = rest
  const paths = more.filter((arg) => arg !== '-f' && arg !== '--force')
  const [path = ''] = paths
  if (verb !== 'remove' || paths.length !== 1 || path.startsWith('-') || !plainPath(path, at)) return null
  return { kind: 'worktree', folder: at.folder, path: placeOf(path, at) }
}

/**
 * What a `git push` takes away on the server, `null` when its words do not say it exactly: the branches that it
 * `deletes`, or the task's own branch, which a forced push replaces. Only with a remote named by its name, or none.
 */
function pushGone(rest: string[], at: Place, deletes: boolean): Goes | null {
  const known =
    /^(-f|--force|--force-with-lease(=.*)?|--force-if-includes|-u|--set-upstream|-q|--quiet|--no-verify|--progress|-v|--verbose|-d|--delete)$/
  const options = rest.filter((arg) => arg.startsWith('-'))
  if (!options.every((option) => known.test(option))) return null
  const [remote, ...specs] = rest.filter((arg) => !arg.startsWith('-'))
  if (remote !== undefined && !/^(?![./])[\w.-]+$/.test(remote)) return null
  if (deletes) {
    const dashed = options.some((option) => option === '-d' || option === '--delete')
    if (remote === undefined || specs.length === 0) return null
    if (!specs.every((spec) => (dashed ? !spec.includes(':') : spec.startsWith(':')))) return null
    const branches = specs.map((spec) => spec.replace(/^:/, '').replace(/^refs\/heads\//, ''))
    if (!branches.every((name) => BRANCH_WORD.test(name) && !name.startsWith('refs/'))) return null
    return { kind: 'push', folder: at.folder, remote, branches, deletes: true }
  }
  const current = ownBranch(at)
  if (!current) return null
  if (specs.length === 0) return { kind: 'push', folder: at.folder, remote: remote ?? null, branches: null, deletes }
  const targets = pushTargets(rest, current)
  if (!targets?.every((target) => target === current)) return null
  return { kind: 'push', folder: at.folder, remote: remote ?? null, branches: [current], deletes }
}

/**
 * Whether `gh pr merge` or `gh pr close` also deletes the branch of the pull request, on the server and here: with
 * `--delete-branch`, or with `-d` alone or among other short options, like `-sd`. After a short option that takes a
 * value, like `-b`, the rest of the word is that value. What cannot be told counts as deleting.
 */
function deletesBranch(args: string[]): boolean {
  return args.some((arg) => {
    const long = /^--delete-branch(?:=(.*))?$/.exec(arg)
    if (long) return !/^(0|f|false)$/i.test(long[1] ?? 'true')
    const short = /^-([A-Za-z]+)/.exec(arg)?.[1] ?? ''
    // -A, -b, -F, -t and -R of merge and -c of close take a value.
    const value = short.search(/[AbFtRc]/)
    return (value === -1 ? short : short.slice(0, value)).includes('d')
  })
}

/**
 * The words of gh without the repository that -R or --repo names, also joined, like -Rowner/shop or --repo=owner/shop,
 * and also after --, which is no group or verb: it may stand before the verb, like in gh pr -R owner/shop merge 3 -d,
 * which would hide the verb behind it, as main found (freedom fixes A4) and #248 too.
 */
function withoutRepo(args: string[]): string[] {
  const words: string[] = []
  for (let n = 0; n < args.length; n++) {
    const arg = args[n] ?? ''
    if (arg === '-R' || arg === '--repo') n++
    else if (!/^(-R.|--repo=)/.test(arg)) words.push(arg)
  }
  return words
}

/** The options of gh api that take a value, the short ones by their letter. All others stand alone, like -i. */
const API_SHORT: Record<string, string> = {
  ...{ X: 'method', H: 'header', f: 'raw-field', F: 'field', q: 'jq', t: 'template', p: 'preview' },
}
const API_VALUED = new Set([...Object.values(API_SHORT), 'hostname', 'input', 'cache'])
const STARTS_QUERY = /^\s*(?:(?:query|mutation|subscription|fragment)\b|[{#])/

/**
 * What a call of `gh api` is given, as gh reads it: its options with their values, and its places, the endpoint first.
 * Short options may stand together, like in -iXPUT or -ifevent=APPROVE, where -X and -f would hide behind -i. `rule`: its
 * words with those taken apart and the method as gh sends it, `null` where they are so already.
 */
function apiCall(given: string[]): {
  options: { name: string; value: string }[]
  places: string[]
  rule: string | null
} {
  const options: { name: string; value: string }[] = []
  const places: string[] = []
  const words: string[] = []
  let same = true
  for (let n = 0; n < given.length; n++) {
    let arg = given[n] ?? ''
    if (arg === '--') {
      places.push(...given.slice(n + 1))
      words.push(...given.slice(n))
      break
    }
    const [, alone, rest] = /^-([ih]+)([^ih=][\s\S]*)$/.exec(arg) ?? []
    if (alone && rest) {
      words.push(`-${alone}`)
      arg = `-${rest}`
      same = false
    }
    const [, long, after] = /^--([\w-]+)(?:=([\s\S]*))?$/.exec(arg) ?? []
    const [, short = '', joined] = /^-([A-Za-z])(?:=?([\s\S]+))?$/.exec(arg) ?? []
    const name = long ?? API_SHORT[short]
    if (name === undefined || !API_VALUED.has(name)) {
      if (!arg.startsWith('-')) places.push(arg)
      words.push(arg)
      continue
    }
    const inline = long === undefined ? joined : after
    const value = inline ?? given[++n] ?? ''
    options.push({ name, value })
    if (name === 'method' && value !== value.toUpperCase()) {
      words.push('-X', value.toUpperCase())
      same = false
    } else words.push(arg, ...(inline === undefined ? [value] : []))
  }
  return { options, places: places.slice(1), rule: same ? null : ['gh', ...words].join(' ') }
}

/** Vecdo cannot tell whether what waits there deploys or releases, so it is asked while the user wants either asked. */
const letsGo = (): Concern[] => [
  deploy('Approve or change a deployment on GitHub?'),
  publish('Let what waits on GitHub be released?'),
]

/** What only shows or checks something on GitHub, of the groups that say so in words of their own. */
const GH_SHOWS =
  /^(repo (deploy-key|autolink|gitignore|license) (list|view)|variable get|attestation (verify|download|trusted-root)|project (item|field)-list|ruleset check|release verify(-asset)?)( |$)/

const gh: Rule = (given, at) => {
  const args = withoutRepo(given)
  // Its help, unless that may be the value of the word before it, like the text of a merge.
  if (GH_SHOWS.test(args.join(' ')) || (given.at(-1) === '--help' && /^\w[\w./-]*$/.test(given.at(-2) ?? '')))
    return null
  const [group = '', verb = ''] = args.filter((arg) => !arg.startsWith('-'))
  // What gh is given looks for options among all its words, also one after -R, so that it asks rather than miss one.
  const has = (...options: string[]) => given.some((arg) => options.includes(arg))
  if (group === 'api') {
    const { options, places, rule } = apiCall(given)
    const valuesOf = (...names: string[]) => options.flatMap(({ name, value }) => (names.includes(name) ? [value] : []))
    const asked = (...concerns: Concern[]) => concerns.map((each) => (rule === null ? each : { ...each, rule }))
    // The last one counts for gh, but one that stands before it is there for something.
    const methods = valuesOf('method').map((method) => method.toUpperCase())
    if (methods.includes('DELETE')) return asked(data('Delete something on GitHub?'))
    // A query of GraphQL only reads; a mutation changes, and one that deletes is data. One from a file cannot be read.
    // Never by what a field says, like the text of a comment about merging.
    const fields = valuesOf('field', 'raw-field')
    const graphql = places.some((place) => /^(https?:\/\/[^/]+\/(api\/)?|\/)?graphql\/?$/i.test(place))
    const does = (mutation: RegExp, address: RegExp) =>
      graphql ? given.some((arg) => mutation.test(arg)) : places.some((place) => address.test(place))
    const changes = [
      ...(does(MERGING, MERGES_AT) ? asked(push(MERGE_PULL)) : []),
      ...(does(LETTING_GO, LETS_GO_AT) ? asked(...letsGo()) : []),
    ]
    if (changes.length === 0) changes.push(...asked(push('Change something on GitHub?')))
    const hasInput = valuesOf('input').length > 0
    // A second place is none that gh takes, so what the shell puts there are options, which nobody sees here.
    if (places.slice(1).some((place) => /^[$`]/.test(place))) return changes
    if (graphql && methods.length === 0) {
      const query = fields.join(' ')
      if (/\bmutation\b[\s\S]*\bdelete\w*/i.test(query)) return asked(data('Delete something on GitHub?'))
      const queries = fields.flatMap((field) => (field.startsWith('query=') ? [field.slice('query='.length)] : []))
      // Like one from a file or a variable, which does not begin as a query does.
      const unseen = hasInput || queries.length === 0 || !queries.every((one) => STARTS_QUERY.test(one))
      return unseen || /\bmutation\b/i.test(query) ? changes : null
    }
    // A method that a variable names may be any.
    const reads = methods.length > 0 ? methods.every((method) => method === 'GET') : fields.length === 0 && !hasInput
    return reads ? null : changes
  }
  // With --delete-branch, a merge or a close also deletes the branch of the pull request on the server, like
  // git push --delete: asked every time, so that a standing permission to merge, or Full access, never covers it.
  if (group === 'pr' && (verb === 'merge' || verb === 'close') && deletesBranch(given)) {
    return data(
      verb === 'merge'
        ? 'Merge the pull request and delete its branch?'
        : 'Close the pull request and delete its branch?',
    )
  }
  // Its own pull request can be closed again, like its branch can be deleted: only in the repository of the task, not in
  // one that -R, a variable or an address names, where others would read it. Without that, "Always" is this command.
  if (group === 'pr' && (verb === 'create' || verb === 'edit' || verb === 'ready')) {
    const asked = push(verb === 'create' ? 'Open a pull request?' : 'Change a pull request?')
    return inItsRepository(given, at) ? { ...asked, own: true, rule: `gh pr ${verb}` } : asked
  }
  if (group === 'pr' && verb === 'merge')
    return {
      ...push('Merge the pull request?'),
      rule: given.includes('--admin') ? 'gh pr merge --admin' : 'gh pr merge',
    }
  if (group === 'release' && verb === 'create') return { ...publish('Publish a release?'), rule: 'gh release create' }
  if (group === 'run' && verb === 'approve') return letsGo()
  if (group === 'repo' && verb === 'delete') return data('Delete the repository on GitHub?')
  if (group === 'auth' && (verb === 'token' || (verb === 'status' && has('-t', '--show-token')))) {
    return secret('Show the key of GitHub?')
  }
  const looks = ['view', 'list', 'status', 'diff', 'checks', 'watch', 'download', 'clone', 'checkout', 'browse']
  const concern = unless(
    push('Change something on GitHub?'),
    ...looks,
    'search',
    'config',
    'alias',
    'extension',
    'completion',
  )(args, at)
  // Like a comment on any issue or pull request. A call of the API stays this one call.
  if (!concern || !group || !verb) return concern
  // Also one that may, like gh pr review 3 "$HOW", where nothing says that it only comments or asks for changes.
  const approves =
    group === 'pr' &&
    verb === 'review' &&
    (given.some((arg) => /^(?:-[cr]*a|--approve(?:=|$))/.test(arg)) ||
      (given.some((arg) => /^-?[$`]/.test(arg)) &&
        !given.some((arg) => /^(?:-[cr]+$|--(?:comment|request-changes)$)/.test(arg))))
  return { ...concern, rule: `gh ${group} ${verb}`, ...(approves ? { approves } : {}) }
}

/**
 * Whether a command only moves the user's checkout forward to the commits of its own branch on the server, which needs
 * no permission, as the owner decided on 2026-12-10: git pull --ff-only of its upstream or of <remote> <its branch>, and
 * git merge --ff-only <remote>/<its branch>. Not from a path or another branch, which would put the work of the task in
 * the user's checkout, as the review of #167 asked.
 */
function forwardToServer(command: string, args: string[], at: Place): boolean {
  if (!args.includes('--ff-only')) return false
  const refs = args.filter((arg) => !arg.startsWith('-'))
  const remotes = remotesOf(at.folder)
  const current = currentBranch(at.folder)
  if (command === 'pull') {
    if (refs.length === 0) return true
    const [remote = '', ...branches] = refs
    return remotes.includes(remote) && branches.length <= 1 && (branches.length === 0 || branches[0] === current)
  }
  if (command !== 'merge' || refs.length === 0 || current === null) return false
  return refs.every((ref) => remotes.some((remote) => ref === `${remote}/${current}`))
}

/** What git does to the branches, the history and the files of a repository, and to nothing else. */
const OWN_HISTORY = new Set(['switch', 'checkout', 'branch', 'update-ref', 'reflog', 'gc', 'stash'])
/** What is asked of it that no longer is in a throwaway repository. */
export const THROWN: ReadonlySet<string> = new Set([
  ...['Work directly on the main branch?', 'Delete or move a branch?', 'Rewrite the git history?'],
  ...['Delete the git history that is needed to undo?', 'Delete stashed changes?'],
])
/** The settings that a command may give git which say nothing of where its repository or its files are. */
const NO_PLACE =
  /^(user\.(name|email)|init\.defaultbranch|(commit|tag)\.gpgsign|advice\.\w+|core\.(quotepath|autocrlf))$/i
/** The variables of git that may say where its repository, its files or its settings are: all but a few. */
const PLACES_OF_GIT = /\bGIT_(?!(?:AUTHOR|COMMITTER)_|(?:SEQUENCE_)?EDITOR|PAGER|TERMINAL_PROMPT|ASKPASS|SSH)/

/** Those of git that say nothing of a place. */
const OF_GIT = new Set(
  `GIT_AUTHOR_NAME GIT_AUTHOR_EMAIL GIT_AUTHOR_DATE GIT_COMMITTER_NAME GIT_COMMITTER_EMAIL GIT_COMMITTER_DATE GIT_EDITOR
  GIT_SEQUENCE_EDITOR GIT_PAGER GIT_TERMINAL_PROMPT GIT_ASKPASS GIT_SSH GIT_SSH_COMMAND`.split(/\s+/),
)
/** What a shell does itself that gives the variables in its words a value, or takes it away. */
const GIVES = new Set(['export', 'declare', 'typeset', 'readonly', 'local', 'read', 'unset', 'env', 'for', 'printf'])
/** What may do so with words that do not stand in the line, or in a way that Vecdo does not follow here. */
const MAY_GIVE = new Set(
  `eval source . trap alias enable builtin exec command coproc select mapfile readarray getopts let autoload zmodload
  function set`.split(/\s+/),
)
/** Programs that give the shell no variable, nor run a word behind them in it: all others may, like noglob export X=1. */
const LEAVES_SHELL = new Set(
  `git cd pwd pushd popd echo true false : test [ ls cat head tail wc grep sort uniq cut tr sed awk date sleep mktemp mkdir
  touch basename dirname realpath readlink which rm rmdir cp mv ln chmod tar find diff tee xargs node npm npx pnpm yarn bun
  python python3 make sh bash zsh exit return sudo timeout fi done esac }
  vitest jest tsc biome eslint prettier playwright vite next turbo tsx deno uv uvx pytest pip pip3 ruff cargo rustc go swift
  xcodebuild gradle mvn java javac kotlinc ruby bundle php composer perl cmake gcc cc clang gh jq rg fd curl wget docker rsync
  ssh scp sqlite3 psql mysql du df ps kill stat file touch open unzip zip gzip gunzip shasum sha256sum md5 uname whoami
  id hostname seq yes tty clear lsof pgrep pkill brew nice nohup`.split(/\s+/),
)
const isOfName = (letter: string) =>
  letter === '_' || (letter >= '0' && letter <= '9') || letter.toLowerCase() !== letter.toUpperCase()

/** Variables by which a shell or the system starts another program, or runs a file first, that may give git a place. */
const RUN_FIRST = new Set(
  `PATH HOME ENV ZDOTDIR IFS SHELL SHELLOPTS BASHOPTS CDPATH FPATH PROMPT_COMMAND PS0 PS1 PS2 PS3 PS4`.split(/\s+/),
)
const RUN_FIRST_WITH = ['LD_', 'DYLD_', 'BASH_', 'XDG_']
const isPlaceOfGit = (name: string) => name.startsWith('GIT_') && !OF_GIT.has(name)
/** Whether it matters to git that a variable gets a value: also one whose name is not all there, like GIT$X. */
const matters = (name: string) =>
  [...name].some((letter) => !isOfName(letter)) ||
  isPlaceOfGit(name) ||
  RUN_FIRST.has(name) ||
  RUN_FIRST_WITH.some((start) => name.startsWith(start)) ||
  // Those of zsh that are the same as PATH and the like.
  (name === name.toLowerCase() && !isScriptName(name))

/** The names in a word, without what may stand between their letters. */
function namesInWord(word: string): string[] {
  const names = ['']
  for (const letter of word)
    if (isOfName(letter)) names.push(`${names.pop()}${letter}`)
    else if (!['"', "'", '\\'].includes(letter)) names.push('')
  return names
}
/** Whether a ${…} in a word may give a variable a value: all but those that visibly only take one, or a part of it. */
const givesInside = (word: string): boolean =>
  word
    .split('${')
    .slice(1)
    .some((part) => {
      const name = [...part]
        .slice(
          0,
          Math.max(
            0,
            [...part].findIndex((letter) => !isOfName(letter)),
          ),
        )
        .join('')
      const [next = '', after] = part.slice(name.length)
      if (name === '') return !['#', '@', '*', '?', '$'].includes(next)
      if (next === '=' || (next === ':' && after === '=')) return matters(name)
      return !['}', ':', '-', '+', '?', '%', '#', '/', '^', ',', '[', '@'].includes(next)
    })
/** Whether a bracket hangs on a word outside quotes, like that of *(e:'…':) in zsh, which runs what stands in it. */
function runsInBrackets(line: string): boolean {
  let quote = ''
  let before = ' '
  for (let at = 0; at < line.length; at++) {
    const letter = line[at] ?? ''
    if (letter === '\\' && quote !== "'") at++
    else if (quote !== '') quote = letter === quote ? '' : quote
    else if (letter === '"' || letter === "'") quote = letter
    else if (letter === '(' && ![' ', '\t', '\n', '$', '(', '<', '>', '=', ';', '&', '|', '!'].includes(before))
      return true
    before = letter
  }
  return false
}
/** The options of a shell that start no file of their own, unlike --rcfile. */
const OF_SHELL_ALONE = new Set(['--noprofile', '--norc', '--login', '--posix'])

/**
 * Whether a line may give git another place by a variable, by its words as the shell has them after their quotes: a place
 * of git that any word names, a variable by which another program or a file runs first, and all that Vecdo does not know.
 */
function movesGit(line: string): boolean {
  let calls: Call[]
  try {
    calls = callsIn(line)
  } catch {
    return true
  }
  if (runsInBrackets(line)) return true
  const nameOf = (word: string) => (word.split('=')[0] ?? '').split('+')[0] ?? ''
  return calls.some((call) => {
    const all = [...call.words, ...(call.inputs ?? []), ...(call.outputs ?? [])]
    if (all.some((word) => namesInWord(word).some(isPlaceOfGit) || givesInside(word))) return true
    const words = [...wordsWithoutFiles(call)]
    if (words.some((word) => ASSIGNMENT.test(word) && matters(nameOf(word)))) return true
    while (ASSIGNMENT.test(words[0] ?? '')) words.shift()
    const [program = '', ...rest] = words
    const options = rest.filter((word) => word.startsWith('-'))
    if (program === 'set')
      return rest.some((word) => word !== 'pipefail' && (!word.startsWith('-') || word.includes('A')))
    if (program.includes('$') || program.includes('`') || MAY_GIVE.has(program)) return true
    if (SHELLS.has(program) && options.some((word) => word.startsWith('--') && !OF_SHELL_ALONE.has(word))) return true
    // A path is always a program of its own, which cannot change the shell that starts it.
    if (!GIVES.has(program)) return program !== '' && !program.includes('/') && !LEAVES_SHELL.has(program)
    if (program === 'for') return matters(rest[0] ?? '')
    if (program === 'printf')
      return rest.some((word, n) => word.startsWith('-v') && matters(word.slice(2) || (rest[n + 1] ?? '')))
    // Behind env stand the words of another program, and an option of its own may be more.
    if (program === 'env') return rest[0]?.startsWith('-') === true
    // One that is another name of a variable, which may be any.
    if (program !== 'read' && program !== 'unset' && options.some((word) => word.includes('n'))) return true
    return rest.some((word) => !word.startsWith('-') && matters(nameOf(word)))
  })
}

/**
 * All titles that `Concern.untold` may stand beside. Not that of work on the main branch: whoever reads a line is not asked
 * about that.
 */
export const MAY_BE_UNTOLD: ReadonlySet<string> = new Set([
  ...['Delete files?', 'Delete folders?', 'Empty files?', 'Move to the Trash?'],
  'Discard changes in a checkout outside the task?',
  ...[...THROWN].filter((title) => title !== 'Work directly on the main branch?'),
  'Run this on another computer?',
])

/** Not on Windows yet, whose paths and links nobody tried this with: there it is asked as before. */
const CAN_BE_THROWN = process.platform !== 'win32'

/**
 * Whether git works in a throwaway repository: one that lies in a temporary folder with its branches and its history,
 * so that a command may delete all of it without a question. Never one of the task or its project, also where these are
 * in a temporary folder, nor a worktree of another one, whose branches are elsewhere. Every folder that the line may
 * mean has to be one that is there now, as git works in the folder of before where a cd fails, and nothing before it in
 * the line may put another one in its place. `all`: the words of git with its options.
 */
function isThrowaway(all: readonly string[], at: Place): boolean {
  const context = judgedNow()
  if (
    !CAN_BE_THROWN ||
    !context ||
    at.dialect !== 'sh' ||
    Object.keys({ ...process.env, ...at.env }).some((name) => PLACES_OF_GIT.test(name))
  )
    return false
  let folders = foldersAfterCd(at, context.lineList[0] ?? '')
  for (let n = 0; all[n]?.startsWith('-'); n++) {
    const option = all[n] ?? ''
    if (option === '-C') folders = foldersNamed(all[++n] ?? '', folders, at)
    else if (option === '-c') {
      if (!NO_PLACE.test((all[++n] ?? '').split('=')[0] ?? '')) return false
    } else if (option !== '-P' && option !== '--no-pager') return false
  }
  if (!folders?.every((folder) => isThrown(folder, at))) return false
  const own = context.running.at(-1)
  return (
    !context.lineList.some((line) => PLACES_OF_GIT.test(line) || movesGit(line)) &&
    !context.calls.some(({ call }) => call !== own && (!own || !runsAfter(call, own)) && replacesFolders(call))
  )
}

/** Whether git may work in a temporary folder there, as far as the words of the line say it. */
function mayBeThrown(all: readonly string[], at: Place): boolean {
  if (!CAN_BE_THROWN) return false
  const [first, folder = ''] = all
  if (first === '-C' ? /[$`]/.test(folder) : at.unsure) return true
  const place = first === '-C' ? placeOf(folder, at) : at.folder
  return isTemporary(place) && !isOfTask(gitFolders(real(place))?.common ?? place, at)
}

/**
 * Whether it stands in the lines in which repository git works there, for who reads them (`Concern.untold`): in a temporary
 * one that is not there yet, or that something else in the line may change, or in a folder that the line says in words which
 * Vecdo does not follow. Not where a variable of git may give it another place. `all`: its words with its options.
 */
function mayBeTold(all: readonly string[], at: Place): boolean {
  if (at.computer === true || at.dialect !== 'sh') return false
  if (Object.keys({ ...process.env, ...at.env }).some((name) => PLACES_OF_GIT.test(name))) return false
  if (judgedNow()?.lineList.some((line) => PLACES_OF_GIT.test(line)) !== false) return false
  const calls = judgedNow()?.calls ?? []
  if (once('may lead elsewhere', `${calls.length}`, () => calls.some(mayLeadElsewhere))) return false
  const links = linksMade(at, ownOf(at))
  const isThrownAway = (folder: string) => {
    const common = gitFolders(real(folder))?.common ?? folder
    const isElsewhere = isOfTask(common, at) || links.some((link) => goesThrough(link, folder, at))
    return isTemporary(folder) && isTemporary(common) && !isElsewhere
  }
  // By one -C and nothing else, which may name another place as well.
  const [first, folder = '', ...more] = gitIn([...all], at).options
  if (first === undefined) return at.unsure ? goesWhereSaid(at, true) : isThrownAway(at.folder)
  if (first !== '-C' || more.length > 0) return false
  const folders = foldersNamed(folder, at.unsure ? null : [at.folder], at)
  return folders ? folders.every(isThrownAway) : mayBeRead(folder, at, false, true)
}

/**
 * Whether a call may give a folder the branches of another repository: a worktree has those of the one from which it comes,
 * wherever it lies, and what a .git says or is leads there too.
 */
function mayLeadElsewhere({ call, at }: Placed): boolean {
  const { ran } = ownWords(call)
  const git = nameOfProgram(ran.path, at.dialect) === 'git' ? gitIn(ran.args, at) : null
  if (git?.command === 'worktree' && git.rest.includes('add')) return true
  return [...call.words, ...(call.outputs ?? [])].some((word) => basename(word) === '.git' || word.includes('gitdir'))
}

/** Whether a git folder, or a folder without one, is that of a repository of the task, or in a folder of it. */
function isOfTask(path: string, at: Place): boolean {
  const common = real(path)
  return at.workspace.some((task) => isInside(common, task) || real(gitFolders(task)?.common ?? task) === common)
}

/** The folders that a path in a command may name from others, `null` when Vecdo cannot tell all of them. */
function foldersNamed(path: string, from: readonly string[] | null, at: Place): string[] | null {
  const paths = /[$`]/.test(path) ? deletedBy(path, at) : [path]
  if (!paths?.every((one) => plainPath(one, at) && !/^[~-]/.test(one))) return null
  if (paths.every((one) => isAbsolute(one))) return paths
  return from && paths.flatMap((one) => from.map((folder) => resolve(folder, one)))
}

/**
 * The folders where a call of the line of the agent, `own`, runs: also after cd "$X", of which `Place` says only that it
 * is one that Vecdo does not know, where that is the one thing in the line that goes anywhere. Else `null`.
 */
function foldersAfterCd(at: Place, own: string): string[] | null {
  if (at.line !== own) return null
  if (!at.unsure) return [at.folder]
  const moves = callsIn(own).flatMap((call) => moveOf(call, 'sh') ?? [])
  const names = moves.length === 1 && moves[0]?.name === 'cd' && !moves[0].maybe ? namesIn(moves[0].rest, 'sh') : []
  return names.length === 1 ? foldersNamed(names[0] ?? '', [at.folder], { ...at, unsure: false }) : null
}

/** See `isThrowaway`, for one folder: by where the system finds what git reads and changes there. */
function isThrown(folder: string, at: Place): boolean {
  const found = isFolder(folder) ? gitFolders(real(folder)) : null
  const common = found && real(found.common)
  if (!common || !isTemporary(common)) return false
  return (
    ['HEAD', 'config', 'packed-refs', 'logs', 'refs', join('refs', 'heads')].every((name) =>
      isWithin(common, real(join(common, name))),
    ) &&
    !/^\s*worktree\s*=/im.test(read('config', common) ?? '') &&
    !isOfTask(common, at) &&
    !at.workspace.some((task) => isInside(task, dirname(common)))
  )
}

/** Whether a command may take a folder or a git folder away, or put another one there, like a worktree of the project. */
function replacesFolders(call: Call): boolean {
  const { path, args } = ownWords(call).ran
  const name = programOf(path)
  const has = (pattern: RegExp) => args.some((arg) => pattern.test(arg))
  if (/^(g?mv|g?ln|rsync|ditto|g?tar|bsdtar|unzip|g?rmdir|trash)$/.test(name)) return true
  if (/^g?(rm|cp)$/.test(name) && has(/^(-\w*[rRa]|--(recursive|archive)$)/)) return true
  if (name === 'git')
    return (
      has(/^(submodule|--(separate-)?git-dir\b.*)$|core\.worktree/i) ||
      (has(/^worktree$/) && has(/^(add|move|repair)$/))
    )
  // A file .git leads to a repository elsewhere.
  return [...(call.outputs ?? []), ...(KEEPS_FILES.has(name) ? [] : args)].some((word) =>
    /(^|\/)\.git(\/|$)/.test(word),
  )
}

/** The git folder of the checkout or worktree that a folder is in, the folder with its settings, and its top folder. */
export const gitFolders = (folder: string) => foldersOfGit(folder, read)

/** The same, with what the files say that lead there, like the .git of a worktree: `textOf` a name in a folder. */
function foldersOfGit(
  folder: string,
  textOf: (name: string, folder: string) => string | null,
): (GitFolders & { top: string }) | null {
  const found = dotGitOf(folder)
  if (found === null) return null
  const { place, dotGit } = found
  if (found.folder) return { gitDir: dotGit, common: dotGit, top: place }
  const pointer = /^gitdir: (.+)$/m.exec(textOf('.git', place) ?? '')?.[1]?.trim()
  if (!pointer) return null
  const gitDir = resolve(place, pointer)
  return { gitDir, common: resolve(gitDir, textOf('commondir', gitDir)?.trim() ?? '.'), top: place }
}

/**
 * The .git that git takes for a folder, the first from it up, and whether it is a folder or the file of a worktree: on
 * the disk, found once for each line, as each git of a long line looked for it again, so that 5,000 of git status took
 * ten times as long as on main, as the review of 9b42fc4 found.
 */
function dotGitOf(folder: string): { place: string; dotGit: string; folder: boolean } | null {
  return once('git folder', folder, () => {
    let place = folder
    for (;;) {
      const dotGit = join(place, '.git')
      let kind: ReturnType<typeof statSync> | undefined
      try {
        kind = statSync(dotGit, { throwIfNoEntry: false })
      } catch {
        return null // a folder that this user may not look into, like /var/root
      }
      if (kind?.isDirectory()) return { place, dotGit, folder: true }
      if (kind?.isFile()) return { place, dotGit, folder: false }
      const up = resolve(place, '..')
      if (up === place) return null
      place = up
    }
  })
}

/** The remotes of a repository by their names, like origin: not paths or addresses. */
function remotesOf(folder: string): string[] {
  const found = gitFolders(folder)
  if (!found) return []
  return [...(read('config', found.common) ?? '').matchAll(/^[ \t]*\[remote "([^"]+)"\]/gm)].map(
    (match) => match[1] ?? '',
  )
}

/** Whether a branch is there in the repository of a folder; true when Vecdo cannot tell. */
function branchExists(folder: string, name: string): boolean {
  const found = gitFolders(folder)
  if (!found) return true
  if (read(`refs/heads/${name}`, found.common) !== null) return true
  return (read('packed-refs', found.common) ?? '').split('\n').some((line) => line.endsWith(` refs/heads/${name}`))
}

/** The branch that a checkout is on, or null when it is on no branch, or on one that may stand for another. */
function currentBranch(folder: string): string | null {
  const found = gitFolders(folder)
  if (!found) return null
  const branch = /^ref: refs\/heads\/(.+)$/m.exec(read('HEAD', found.gitDir) ?? '')?.[1]?.trim()
  return branch !== undefined && isItself(branch, found) ? branch : null
}

/** What a push of a name writes, see `writtenBy`. */
const kindOfName = (name: string, { gitDir, common }: GitFolders) =>
  once('what a push of a name writes', JSON.stringify([gitDir, common, name]), () =>
    writtenBy(name, { gitDir, common }),
  )

/** Whether that is what is called so, and nothing for which the name only stands here. */
const isItself = (name: string, at: GitFolders): boolean => kindOfName(name, at) !== null

/** Why a branch that others work on too is never kept first and passed: it is always asked. */
export const sharedWhy = (name: string) =>
  `the branch ${name} is one that others work on too, like the main branch, and that is always asked`

/** Branches that others work on too. A push to them is never only the task's own business. */
export const SHARED =
  /^(main|master|trunk|develop|development|dev|staging|stage|production|prod|release|gh-pages)$|^(release|hotfix)\//

/** Branches from which something may be released or go live by a word of their name, beside the main one of a server. */
const LIVE = /(^|[^a-z0-9])(main|master|trunk|production|prod|prd|live|stable|releases?|hotfix|gh-pages)([^a-z0-9]|$)/i

/** The same as the whole name of a branch, like production-eu, deploy/prod or eu-live, and not in that of some work. */
const GOES_LIVE =
  /^(deploy|live|prod|production|prd|releases?|stable)([-_./]|$)|^[^/]*[-_.](live|prod|production|prd|stable)$/i

/** The branch that a server takes for its main one, as the repository knows it. `null` when it does not say. */
function mainOf(folder: string, remote: string): string | null {
  const found = gitFolders(folder)
  if (!found || !remotesOf(folder).includes(remote)) return null
  const head = read(`refs/remotes/${remote}/HEAD`, found.common) ?? ''
  const [, of, name] = /^ref: refs\/remotes\/([^/]+)\/(.+)$/m.exec(head) ?? []
  return of === remote && name ? name.trim() : null
}

/**
 * Whether a push reaches neither the main branch of its server, nor a branch that releases or goes live, nor a tag.
 * What Vecdo cannot tell, like without a remote that it knows, may be any of them.
 */
function reachesNoMain(args: string[], targets: readonly string[], folder: string): boolean {
  const [remote, ...refspecs] = args.filter((arg) => !arg.startsWith('-'))
  const main = remote === undefined ? null : mainOf(folder, remote)
  const found = gitFolders(folder)
  const common = found?.common
  if (main === null || !common || refspecs.length !== targets.length || refspecs.includes('tag')) return false
  if (!targets.every((name) => isItself(name, found))) return false
  const packed = read('packed-refs', common) ?? ''
  const isTag = (name: string) =>
    /^v?\d+(\.\d+)+/.test(name) ||
    read(`refs/tags/${name}`, common) !== null ||
    packed.split('\n').some((line) => line.endsWith(` refs/tags/${name}`))
  return targets.every((name) => name !== main && !LIVE.test(name) && !isTag(name))
}

/**
 * The branch that a worktree of the task is on, when the command runs in it and the branch is not one that others work
 * on too, like main or the default branch of the server.
 */
function ownBranch({ workspace, folder }: Place): string | null {
  const task = workspace.find((path) => isWithin(real(path), real(folder)))
  // Another repository in the folder of the task, like one that it cloned there, has its own branches and servers.
  if (!task || real(dotGitOf(folder)?.place ?? '') !== real(task)) return null
  const pointer = /^gitdir: (.+)$/m.exec(read('.git', task) ?? '')?.[1]?.trim()
  const gitDir = pointer ? resolve(task, pointer) : join(task, '.git')
  const branch = /^ref: refs\/heads\/(.+)$/m.exec(read('HEAD', gitDir) ?? '')?.[1]?.trim()
  if (!branch || SHARED.test(branch) || GOES_LIVE.test(branch)) return null
  const common = resolve(gitDir, read('commondir', gitDir)?.trim() ?? '.')
  if (!isItself(branch, { gitDir, common })) return null
  const defaults = /^ref: refs\/remotes\/[^/]+\/(.+)$/m
    .exec(read('refs/remotes/origin/HEAD', common) ?? '')?.[1]
    ?.trim()
  return branch === defaults ? null : branch
}

/**
 * The branches a `git push` writes to: those of its refspecs, or the branch it is on without any. `null` when that is
 * unclear, like for tags or all branches.
 */
function pushTargets(args: string[], current: string | null): string[] | null {
  const words: string[] = []
  for (let i = 0; i < args.length; i++) {
    const arg = args[i] ?? ''
    if (['--all', '--branches', '--tags', '--follow-tags', '--mirror', '--prune'].includes(arg)) return null
    if (['--repo', '-o', '--push-option', '--receive-pack', '--exec'].includes(arg)) i++
    else if (!arg.startsWith('-')) words.push(arg)
  }
  const refspecs = words.slice(1) // after the remote
  if (refspecs.length === 0) return current ? [current] : null
  // Every branch that the server has too, also the main one.
  if (refspecs.some((spec) => /^\+?:$/.test(spec))) return null
  const targets = refspecs.map((spec) => {
    const target = spec.includes(':') ? spec.slice(spec.indexOf(':') + 1) : spec
    return target === 'HEAD' || target === '' ? current : target.replace(/^refs\/heads\//, '')
  })
  return targets.every((target): target is string => target !== null && !target.startsWith('refs/')) ? targets : null
}

/** The words of the call that is judged without the files of < and >, which come after its own, like 2>/dev/null. */
function withoutFiles(rest: string[]): string[] {
  const call = judgedNow()?.running.at(-1)
  const files = [...(call?.outputs ?? []), ...(call?.inputs ?? [])]
  let end = rest.length
  while (rest.length - end < files.length && files.includes(rest[end - 1] ?? '')) end--
  return rest.slice(0, end)
}

/** What changing the address of a server brings about, in the words of a question. */
const ELSEWHERE_LATER = 'What git and gh send from this repository later may go to another server.'

/** The settings that a git command gets for itself with -c and that say nothing about where a push goes. */
const PLAIN_SETTING =
  /^(user|author|committer|commit|gpg|color|column|advice|pack|gc|core\.(pager|editor|quotepath|autocrlf|eol|filemode|longpaths)|http\.(version|postbuffer|lowspeedlimit|lowspeedtime)|push\.autosetupremote)(\.|$)/i
/** The options of a push that change nothing about where it goes, or what else it takes along. */
const PLAIN_PUSH =
  /^(-[uqv46]+|--((no-)?(set-upstream|quiet|verbose|verify|progress|porcelain|atomic|thin)|ipv4|ipv6|no-signed|no-follow-tags|no-recurse-submodules|recurse-submodules=(no|check)))$/
/** What a push may tell the server, as GitLab takes it, but for merging what it opens. */
const PLAIN_PUSH_OPTION = /^(ci\.skip|merge_request\.(create|draft|title|description|target|label|unlabel)(=[\s\S]*)?)$/
/** The settings with which a push goes elsewhere, or takes more along than the branch that it names. */
const PUSHES_MORE: readonly [key: RegExp, unless: RegExp][] = [
  [/^push\.default$/i, /^(simple|current|nothing)$/i],
  [/^push\.followtags$|^submodule\.recurse$/i, /^(false|no|off|0)$/i],
  [/^push\.recursesubmodules$/i, /^(false|no|off|0|check)$/i],
  [/^push\.pushoption$/i, /^$/],
]
/** The settings that decide to which server git and gh send something. */
const ADDRESS =
  /^(remote\..+\.(url|pushurl|receivepack|push|mirror|vcs|proxy|gh-resolved)|url\..+|include(if\..+)?\.path|core\.(sshcommand|gitproxy|worktree)|https?\.(.+\.)?(proxy|sslverify))$/i
/** Those, and what else a push of the same line would go by. */
const STEERS_PUSH =
  /^(remote|url|branch|push|include|includeif|submodule|https?|core|credential|extensions|protocol|alias)\./i
/** Variables with which git or gh work on another repository, on another server, or with other settings. */
const STEERS =
  /^(HOME|USERPROFILE|XDG_CONFIG_HOME|(GIT|GH|GITHUB)_(?!(TERMINAL_PROMPT|OPTIONAL_LOCKS|TRACE|CURL_VERBOSE|PAGER|EDITOR|SEQUENCE_EDITOR|MERGE_AUTOEDIT|LFS_SKIP_SMUDGE|LFS_SKIP_PUSH|(AUTHOR|COMMITTER)_(NAME|EMAIL|DATE)|PROMPT_DISABLED|NO_UPDATE_NOTIFIER|FORCE_TTY|SPINNER_DISABLED|DEBUG)$)\w+)$/i

/** What git config writes, by the key that it writes: `null` where it only reads, '' where Vecdo cannot tell which. */
function configKey(rest: string[]): string | null {
  if (rest.some((arg) => /^(-l|--list|--get(-.*)?|-h|--help)$/.test(arg))) return null
  const words = gitConfigWords(rest.filter((arg) => !/^--unset(-all)?$/.test(arg)))
  if (words === null) return ''
  const [first = '', second = ''] = words
  if (/^(get|list|get-.*)$/.test(first)) return null
  if (/^(edit|remove-section|rename-section)$/.test(first)) return ''
  if (/^(set|add|unset)$/.test(first)) return second
  return words.length > 1 || rest.some((arg) => arg.startsWith('--unset')) ? first : null
}

/** Whether git remote or git config changes to which server git sends something, see `ADDRESS`. */
function changesAddress(command: string, rest: string[]): boolean {
  if (command === 'remote') return ['add', 'set-url', 'rename'].includes(rest.find((arg) => !arg.startsWith('-')) ?? '')
  const key = configKey(rest)
  return key !== null && (key === '' || /[$`%]/.test(key) || ADDRESS.test(key))
}

/**
 * Whether a change of the settings of git reaches the repository of the task: one there, or in the user's own settings
 * for every repository. One of a repository elsewhere, like one that a test makes, does not.
 */
function reachesItsRepository(rest: string[], at: Place): boolean {
  if (at.unsure || rest.some((arg) => /^(--global|--system|-f|--file(=.*)?)$/.test(arg))) return true
  const common = gitFolders(at.folder)?.common
  if (common === undefined) return false
  return at.workspace.some((path) => real(gitFolders(path)?.common ?? '') === real(common))
}

/** The settings of git for a folder, by their keys, with every value that its files give them, in their order. */
function gitSettingsOf(folder: string): Map<string, string[]> {
  return once('settings of git', folder, () => {
    const found = new Map<string, string[]>()
    for (const [key, value] of gitConfigFiles(folder).flatMap(({ settings }) => settings))
      found.set(key, [...(found.get(key) ?? []), value])
    return found
  })
}

/** The servers that the repository of a folder knows, by their names, each with its address. */
function serversOf(folder: string): Map<string, string> {
  const found = new Map<string, string>()
  for (const [key, values] of gitSettingsOf(folder)) {
    const name = /^remote\.(.+)\.url$/.exec(key)?.[1]
    if (name && values[0]) found.set(name, values[0])
  }
  return found
}

/**
 * Whether git and gh do here what the settings of the task's repository say, as they are now, before the line runs. Not
 * with a variable that names another repository or server, not in another repository, which the line may only make, and
 * not after something in the line that changes those settings, or in a program that runs it elsewhere. What a script or
 * a program of the project changes by itself Vecdo does not see.
 */
function asItStands(at: Place): boolean {
  if (at.unsure || !existsSync(at.folder)) return false
  const task = at.workspace.find((path) => isWithin(real(path), real(at.folder)))
  if (!task || real(dotGitOf(at.folder)?.place ?? '') !== real(task)) return false
  return isSteady(at, real(at.folder) !== real(task))
}

/**
 * The same of a repository that lies anywhere: nothing in the line changes to which one it goes, and with which settings.
 * `below`: the line may also put another repository into the place of this one, but with a call that is `harmless`.
 */
function isSteady(at: Place, below: boolean, harmless: (call: Call, at: Place) => boolean = () => false): boolean {
  const context = judgedNow()
  const running = context?.running.at(-1)
  if (!context || !running || at.unsure || at.fed !== undefined || !existsSync(at.folder)) return false
  if (Object.keys(at.env ?? {}).some((name) => STEERS.test(name))) return false
  const lines = [at.line ?? '', ...context.lines]
  if (lines.some((line) => buildsNames(line) || OWN_GIT.test(line)) || changesWhatGitRuns(running, at)) return false
  // find -execdir and containers run it in a folder, or on a disk, that Vecdo does not see.
  const elsewhere = ({ words }: Call) => {
    const program = nameOfProgram(runs(words).path, at.dialect)
    return CONTAINER_PROGRAMS.has(program) || words.some((word) => /^-(execdir|okdir)$/.test(word))
  }
  if (context.running.some(elsewhere)) return false
  return !context.calls.some(
    ({ call, at: there }) => call !== running && steersGit(call, there, below && !harmless(call, there)),
  )
}

/** What gh only asks GitHub or tells it, with nothing that it brings here. */
const TALKS: ReadonlyMap<string, ReadonlySet<string>> = new Map([
  ['pr', setOf('checks comment create diff edit list ready status view')],
  ['run', setOf('cancel list rerun view watch')],
  ['issue', setOf('close comment create edit list reopen status view')],
  ['workflow', setOf('list run view')],
  ['release', setOf('list view')],
  ['repo', setOf('list view')],
  ['label', setOf('list')],
  ['cache', setOf('list')],
  ['search', setOf('code commits issues prs repos')],
  ['auth', setOf('status')],
])
/** Whether a call is one of these, or gh api, which only prints what it gets, also with -R and a repository before it. */
function onlyTalks(call: Call, at: Place): boolean {
  const { path, args } = runs(call.words)
  if (nameOfProgram(path, at.dialect) !== 'gh') return false
  // One that the shell may part into words could bring a command of its own.
  const isOne = (word = '') => (at.dialect === 'sh' ? !mayBecomeMore([word], call) : !hasOne(word, PUTS_IN))
  const [first = ''] = args
  const isAlone = first === '-R' || first === '--repo'
  const isJoined = first.startsWith('--repo=') || (first.startsWith('-R') && !isAlone)
  const before = (isAlone && isOne(args[1]) && 2) || (isJoined && isOne(first) && 1) || 0
  const [what = '', how = ''] = args.slice(before)
  return what === 'api' || TALKS.get(what)?.has(how) === true
}
/** By these PowerShell and cmd put something else into a word. */
const PUTS_IN = lettersOf('$`%!@(')

/** A function of the line's own by the name of git or gh, as sh, fish and PowerShell write one. */
const OWN_GIT = /(?:^|[\s;&|({])(?:function\s+(?:\w+:)?(?:git|gh)(?:\.exe)?(?![\w.-])|(?:git|gh)\s*\(\s*\))/i

/**
 * Whether a call gives a word another meaning for what comes after it, like alias git='git -c …', hash -p /tmp/x git,
 * Set-Alias of PowerShell or doskey of cmd. Of any word: an alias of zsh for every place (-g), one of env or one that
 * ends in a space changes a git after it as well. The aliases that only list or go away do not.
 */
function givesNames(program: string, args: string[]): boolean {
  const names = args.filter((arg) => !arg.startsWith('-'))
  if (program === 'alias') return names.length > 1 || names.some((name) => name.includes('='))
  if (program === 'hash') return names.length > 0
  return /^(set-alias|new-alias|import-alias|sal|nal|ipal|doskey|abbr)$/i.test(program)
}

/** Whether a call of a line may change where git and gh send something, see `asItStands`. `below`: in a subfolder. */
function steersGit(call: Call, at: Place, below: boolean): boolean {
  const { path, args, env } = runs(call.words)
  // A variable that the call sets, exports or reads, also as PowerShell and cmd write it.
  const named = (word: string) => /^(?:\$\{?env:|env:)?([A-Za-z_]\w*)\}?(?:\s*\+?=|$)/i.exec(word)?.[1] ?? ''
  if (Object.keys(env).some((name) => STEERS.test(name))) return true
  if (call.words.some((word) => STEERS.test(named(word)))) return true
  const program = nameOfProgram(path, at.dialect)
  if (givesNames(program, args) || call.words.some((word) => /^[${]*(alias|function):/i.test(word))) return true
  if (program === 'git') {
    const { command, rest } = gitIn(args, at)
    if (command === 'submodule') return true
    if (command === 'remote') return changesAddress(command, rest)
    if (command === 'config') {
      const key = configKey(rest)
      return key !== null && (key === '' || /[$`%]/.test(key) || STEERS_PUSH.test(key))
    }
    // With a second name the first one stands for that from then on, and a push of it writes what that is.
    if (command === 'symbolic-ref') return rest.filter((arg) => !arg.startsWith('-')).length > 1
    return below && (command === 'clone' || command === 'init' || command === 'worktree')
  }
  // The git folder itself, but for a lock that is left, like rm -f .git/index.lock.
  if (call.words.some((word) => /(^|[\\/=])\.git([\\/]|$)/.test(word) && !/\.lock$/.test(word))) return true
  // What may put another repository into a folder of the task.
  return below && /^(gh|cp|mv|ln|rsync|ditto|tar|unzip|7z|robocopy|xcopy|copy|move|copy-item|move-item)$/.test(program)
}

/**
 * Whether a `git push` goes to a server that the repository knows already, and takes only the branches along that it
 * names: by its name, or the one that git takes by itself, and with nothing in the command, its line or the settings
 * that sends it elsewhere, has the server run another program, or lets it write more. An option that Vecdo does not
 * know counts as one that may.
 */
function toKnownRemote(rest: string[], options: string[], settings: string[], at: Place): boolean {
  if (!options.every((option) => /^(-C|-c.*|-P|--no-pager|--no-optional-locks)$/.test(option))) return false
  if (!settings.every((key) => PLAIN_SETTING.test(key)) || !asItStands(at)) return false
  const words: string[] = []
  for (let n = 0; n < rest.length; n++) {
    const arg = rest[n] ?? ''
    const told = /^(?:-o|--push-option)(?:=|$)|^-o/.test(arg)
    if (told) {
      const joined = arg.replace(/^(-o|--push-option=?)/, '')
      if (!PLAIN_PUSH_OPTION.test(joined || (rest[++n] ?? ''))) return false
    } else if (!arg.startsWith('-')) words.push(arg)
    else if (!PLAIN_PUSH.test(arg)) return false
  }
  const [named, ...specs] = words
  const branch = currentBranch(at.folder)
  // Without a branch of its own words, it takes the one that the task is on, which a switch before it changes.
  const onHead = specs.length === 0 || specs.some((spec) => !spec.includes(':') && /^(HEAD|@)$/.test(spec))
  if (onHead && (branch === null || switchesBranch(at))) return false
  const set = gitSettingsOf(at.folder)
  const last = (key: string) => set.get(key)?.at(-1)
  const servers = serversOf(at.folder)
  const remote =
    named ??
    last(`branch.${branch}.pushremote`) ??
    last('remote.pushdefault') ??
    last(`branch.${branch}.remote`) ??
    (servers.size === 1 ? [...servers.keys()][0] : 'origin')
  if (remote === undefined || !servers.has(remote)) return false
  // Without the name of a server it takes that of the branch that this one follows.
  if (named === undefined && setsUpstream(at, remote)) return false
  if (set.has(`remote.${remote}.push`) || set.has(`remote.${remote}.vcs`)) return false
  if (set.get(`remote.${remote}.mirror`)?.some((value) => !/^(false|no|off|0)$/i.test(value))) return false
  // With push.default = upstream, also a branch that is named goes to the one that it follows, like main.
  return [...set].every(([key, values]) => {
    const [, unless] = PUSHES_MORE.find(([more]) => more.test(key)) ?? []
    return !unless || values.every((value) => unless.test(value))
  })
}

/** The options and the settings of git before `push` that say nothing of where it goes or what it writes. */
const PLAIN_OF_GIT = new Set(['-C', '-c', '-P', '--no-pager', '--no-optional-locks'])
const PLAIN_SECTIONS = setOf('advice author color column commit committer credential gc gpg pack protocol user')
const PLAIN_SETTINGS = setOf(
  `core.autocrlf core.editor core.eol core.filemode core.longpaths core.pager core.quotepath http.extraheader
  http.lowspeedlimit http.lowspeedtime http.postbuffer http.version push.autosetupremote`,
)
const isPlainSetting = (key: string): boolean => {
  const name = key.toLowerCase()
  return PLAIN_SETTINGS.has(name) || PLAIN_SECTIONS.has(name.split('.')[0] ?? '')
}
/** What git takes for no. */
const OFF = new Set(['', 'false', 'no', 'off', '0'])
const isOff = (value: string) => OFF.has(value.toLowerCase())
/** The settings by which a push takes more along than its line says, unless they say no. */
const TAKES_MORE = ['push.followtags', 'push.pushoption', 'push.recursesubmodules', 'submodule.recurse']
const takesMore = (key: string, value: string) =>
  TAKES_MORE.includes(key) && !isOff(value) && !(key === 'push.recursesubmodules' && value === 'check')
/** What a way to a commit has that no name has, like HEAD~1 or main@{1}. */
const OF_WAYS = lettersOf('~^{')
/** With these a branch goes to the one that it follows, whatever that is called. */
const TO_UPSTREAM = new Set(['upstream', 'tracking'])
/** And with these to one of the same name, or nowhere. */
const TO_ITSELF = new Set(['simple', 'current'])

/**
 * Where a push goes, and what it writes there: by its own words (`pushWords`), and by what the settings of its repository
 * add to them. In another repository than the one of the task an agent may have written these, so there each of them has to
 * be known as one that changes nothing.
 */
function pushOf(rest: string[], options: string[], settings: string[], at: Place): Push {
  // Where git finds itself, also behind a link.
  const folder = real(at.folder)
  const found = gitFolders(folder)
  const top = found ? real(found.top) : null
  const isOfTask = at.workspace.some((path) => real(path) === top)
  const unread = { folder, isOfTask, to: null, writes: null }
  const words = pushWords(rest)
  const isPlain = options.every((option) => PLAIN_OF_GIT.has(option)) && settings.every(isPlainSetting)
  if (!words || !found || top === null || !isPlain) return unread
  if (!isSteady(withoutPlainSsh(at), !isOfTask || folder !== top, onlyTalks)) return unread
  const own = isOfTask ? [] : ownSettings(found)
  if (own === null || own.some(([key, value]) => !isPlainOfRepository(key, value))) return unread
  const set = gitSettingsOf(folder)
  const last = (key: string) => set.get(key)?.at(-1)
  const names = isTable(set) ? null : found
  const current = switchesBranch(at) ? null : currentBranch(folder)
  const servers = new Set([...set.keys()].flatMap((key) => ofRemote(key)?.server ?? []))
  const ofBranch = (name: string) => (current === null ? undefined : last(`branch.${current}.${name}`))
  const usual = () => (servers.size === 1 ? ([...servers][0] ?? 'origin') : 'origin')
  const server = words.server ?? ofBranch('pushremote') ?? last('remote.pushdefault') ?? ofBranch('remote') ?? usual()
  const isOpen = words.server === null && (current === null || setsUpstream(at, server))
  const to = isOpen ? null : addressesOf(server, set, top)
  const remotes = [...servers].flatMap((name) => addressesOf(name, set, top) ?? [])
  const more = [...set].flatMap(([key, values]) => (values.some((value) => takesMore(key, value)) ? [key] : []))
  const how = last('push.default')?.toLowerCase() ?? 'simple'
  // Which branch another one follows nobody can tell once a git command of the line has set that.
  const isSet = TO_UPSTREAM.has(how) && setsUpstream(at)
  /** What a branch without another name beside it is called there. */
  const there = (name: string): string | null => {
    if (!TO_UPSTREAM.has(how)) return name
    if (isSet) return null
    const follows = set.get(`branch.${name}.merge`)
    if (!follows) return name
    const [one = ''] = follows
    const branch = one.startsWith('refs/heads/') ? one.slice('refs/heads/'.length) : ''
    return follows.length === 1 && isRefName(branch) ? branch : null
  }
  /** What a name is here, or some way to a commit, like HEAD~1, which is no name. */
  const kindOf = (name: string) =>
    isRefName(name) ? names && kindOfName(name, names) : hasOne(name, OF_WAYS) ? 'nothing' : null
  let isUnsaid = words.specs.length === 0
  const written = (spec: Spec): WrittenRef | null => {
    const name = spec.to ?? current
    if (name === null || !isRefName(name)) return null
    if (spec.from !== undefined) {
      const from = spec.from ?? current ?? 'HEAD'
      const kind = spec.isShort && spec.from !== null ? kindOf(spec.from) : 'branch'
      if (kind === null || kind === 'tag') return null
      return { name, ...(from === name ? {} : { from }), ...(spec.isTag ? { isTag: true } : {}) }
    }
    // Only its own name says what it writes, so that has to be one of a branch or a tag here, and of nothing else.
    if (spec.isTag) return { name, isTag: true }
    const kind = kindOf(name)
    if (kind === null) return null
    if (kind === 'tag') return { name, isTag: true }
    const other = spec.to === null && words.specs.length > 0 ? name : there(name)
    if (spec.to === null || other !== name) isUnsaid = true
    return other === null ? null : { name: other, ...(other === name ? {} : { from: name }) }
  }
  const isMapped = set.has(`remote.${server}.push`) && words.specs.every(({ from }) => from === undefined)
  const isMirror = set.get(`remote.${server}.mirror`)?.some((value) => !isOff(value)) === true
  const isBySettings = words.specs.length === 0 && !TO_ITSELF.has(how) && !TO_UPSTREAM.has(how)
  const all = (words.specs.length === 0 ? [{ to: null }] : words.specs).map(written)
  const writes = all.flatMap((one) => one ?? [])
  const isRead = to !== null && !isMapped && !isMirror && !isBySettings && writes.length === all.length
  return {
    ...{ folder, isOfTask, to, writes: isRead ? writes : null },
    ...(to !== null && servers.has(server) ? { by: server } : {}),
    ...(remotes.length > 0 ? { remotes } : {}),
    ...(isUnsaid ? { isUnsaid } : {}),
    ...(more.length > 0 ? { more } : {}),
  }
}

/** A call without the ssh that it gives itself, where that is ssh with a key and nothing that leads elsewhere. */
function withoutPlainSsh(at: Place): Place {
  const { GIT_SSH_COMMAND: ssh, ...env } = at.env ?? {}
  return ssh !== undefined && isHarmless('core.sshcommand', ssh) ? { ...at, env } : at
}

/** The own settings of a repository, of each worktree too. `null`: a file of them is there that Vecdo cannot read. */
function ownSettings({ gitDir, common }: GitFolders): [string, string][] | null {
  const files = [join(common, 'config'), join(gitDir, 'config.worktree')].filter((file) => existsSync(file))
  const texts = files.map((file) => readSmall(file))
  return texts.includes(null) ? null : texts.flatMap((text) => gitSettings(text ?? ''))
}

/** Whether a setting of a repository says nothing of where a push goes besides the address of a server that it names. */
function isPlainOfRepository(key: string, value: string): boolean {
  if (key.startsWith('credential.')) return true
  const steers = takesMore(key, value) || ofRemote(key)?.name === 'push' || ofRemote(key)?.name === 'mirror'
  return !steers && isHarmless(key, value)
}

/** The server and the setting in the key of one of a server, like origin and url of remote.origin.url. */
function ofRemote(key: string): { server: string; name: string } | null {
  const [first, last] = [key.indexOf('.'), key.lastIndexOf('.')]
  return key.startsWith('remote.') && last > first
    ? { server: key.slice(first + 1, last), name: key.slice(last + 1) }
    : null
}

/** Whether a repository keeps its names in a table, which only git reads. */
const isTable = (set: ReadonlyMap<string, string[]>): boolean =>
  (set.get('extensions.refstorage') ?? []).some((value) => value.toLowerCase() !== 'files')

/** With one of these a word for a server is an address, or the way to a folder. */
const OF_ADDRESS = lettersOf('/:')
/**
 * The addresses to which a push goes by the word that git gets for its server: those of the settings, where they know it,
 * also for a word that is an address itself, or else that address. `null`: nobody can tell.
 */
function addressesOf(server: string, set: ReadonlyMap<string, string[]>, top: string): string[] | null {
  const own = [...set].flatMap(([key, values]) => {
    const one = ofRemote(key)
    return one?.server === server ? [{ name: one.name, values }] : []
  })
  const valuesOf = (name: string) => own.find((one) => one.name === name)?.values ?? []
  if (own.some(({ name }) => name === 'vcs')) return null
  const known = valuesOf('pushurl').length > 0 ? valuesOf('pushurl') : valuesOf('url')
  // A name that the settings do not have may be a folder, or stand in one of the old files of git.
  const all = own.length > 0 ? known : hasOne(server, OF_ADDRESS) ? [server] : []
  const found = all.map((address) => {
    if (address === '' || address.startsWith('-') || address.includes('::')) return null
    const [slash, colon] = [address.indexOf('/'), address.indexOf(':')]
    const isHere = isAbsolute(address) || colon < 0 || (slash >= 0 && slash < colon)
    if (!isHere || address.startsWith('~')) return address
    // Another working folder than the one in which its .git lies counts there.
    return isAbsolute(address) ? address : set.has('core.worktree') ? null : resolve(top, address)
  })
  return found.length === 0 || found.includes(null) ? null : found.flatMap((address) => address ?? [])
}

/** The address of a repository on a server, as git gets to it encrypted, with no login or port of its own. */
const SERVER_ADDRESS =
  /^(?:(?:https:\/\/|ssh:\/\/git@)[\w-]+(?:\.[\w-]+)+\/|git@[\w-]+(?:\.[\w-]+)+:)[\w.-]+\/[\w.-]+$/i

/**
 * The words of a push with the name of its server, like origin, in place of the address that the repository has for it,
 * like https://github.com/owner/shop.git: both go to the same place. An address counts by its server and its repository,
 * whichever way git gets there. That of a known one may have a name of the settings of ssh for GitHub, like github-work.
 */
function withNameOfServer(rest: string[], folder: string): string[] {
  const at = rest.findIndex(
    (arg, n) => !arg.startsWith('-') && !/^(--repo|-o|--push-option|--receive-pack|--exec)$/.test(rest[n - 1] ?? ''),
  )
  if (!SERVER_ADDRESS.test(rest[at] ?? '')) return rest
  const repository = repositoryNamed(rest[at] ?? '')
  const name = [...serversOf(folder)].find(([, known]) => {
    const [, host = ''] = /^(?:(?:https?|ssh|git):\/\/(?:[^/@]*@)?|[^/:@]+@)([^/:@]+)/i.exec(known) ?? []
    return /\.|^github/i.test(host) && repositoryNamed(known) === repository
  })?.[0]
  return repository === null || name === undefined ? rest : rest.map((arg, n) => (n === at ? name : arg))
}

/** The other commands of the line. */
function otherCalls(at: Place): Placed[] {
  const running = judgedNow()?.running.at(-1)
  return at.unsure ? [] : (judgedNow()?.calls ?? []).filter(({ call }) => call !== running)
}

/** Those of them that are git, with their words, but one that only says which git it is. */
const otherGits = (at: Place): { command: string; rest: string[] }[] =>
  otherCalls(at).flatMap(({ call, at: there }) => {
    const { path, args } = runs(call.words)
    const isGit = nameOfProgram(path, there.dialect) === 'git' && !(args.length === 1 && args[0] === '--version')
    return isGit ? [gitIn(args, at)] : []
  })

/** Whether something else in the line may put the task on another branch, like git switch develop before a push. */
function switchesBranch(at: Place): boolean {
  const isMove = (word: string) =>
    word.startsWith('--')
      ? word.startsWith('--mo')
      : word.startsWith('-') && !word.startsWith('-u') && hasOne(word, OF_MOVE)
  const isGit = otherGits(at).some(({ command, rest }) => {
    if (command === 'branch') return rest.some(isMove)
    if (command === 'checkout') return !bringsFiles(rest)
    if (command === 'rebase' || command === 'stash') return !staysOnBranch(command, rest) && namesBranch(command, rest)
    return !LEAVES_BRANCH.has(command)
  })
  return isGit || otherCalls(at).some(({ call, at: there }) => goesOntoPull(call, there))
}
/** git branch -m, also among other short options. */
const OF_MOVE = lettersOf('mM')
/** Whether git rebase or git stash has the name of a branch to go onto, or Vecdo cannot tell. */
const namesBranch = (command: string, rest: string[]): boolean =>
  command === 'stash' ? rest[0] === 'branch' : rest.filter((word) => !word.startsWith('-')).length > 1
/** Whether gh goes onto the branch of a pull request or an issue. */
function goesOntoPull({ words }: Call, { dialect }: Place): boolean {
  const { path, args } = runs(words)
  const program = nameOfProgram(path, dialect)
  // gh takes its options, like the repository, before its command as well.
  const said = args.filter((word) => !word.startsWith('-')).slice(0, 4)
  return program === 'hub' || (program === 'gh' && ['checkout', 'co', 'develop'].some((word) => said.includes(word)))
}

/** The git commands that surely leave alone which branch of which server another branch follows. */
const KEEPS_UPSTREAM = setOf(
  `add am annotate apply archive bisect blame bundle cat-file check-ignore checkout-index cherry cherry-pick clean clone
  commit commit-tree config count-objects describe diff diff-files diff-index diff-tree for-each-ref format-patch fsck gc
  grep hash-object help init interpret-trailers lfs log ls-files ls-remote ls-tree maintenance merge merge-base mktree mv
  name-rev notes prune range-diff read-tree rebase reflog remote rerere reset restore rev-list rev-parse revert rm shortlog
  show show-branch show-ref sparse-checkout stash status tag update-index update-ref var verify-commit version whatchanged
  write-tree`,
)

/** Those that surely leave a work tree on the branch on which it stands, whatever their words are. */
const LEAVES_BRANCH = new Set(
  [...KEEPS_UPSTREAM, ...setOf('fetch pull push worktree')].filter((name) => name !== 'bisect'),
)

/**
 * Whether another git command of the line may set which branch of which server one follows, like
 * git checkout -b one origin/main. `server`: only for the branch on which the folder stands, and only on another server
 * than this, so not git push -u origin one before a git push. Of a setting that is written itself `steersGit` knows.
 */
function setsUpstream(at: Place, server?: string): boolean {
  const sets = (word: string) => word.startsWith('--set') || word.startsWith('--tr')
  const isShort = (word: string) => !word.startsWith('--') && word.startsWith('-') && word.includes('u')
  /** Whether that names another server, first of its words. Without one it takes the one that is there already. */
  const isElsewhere = (words: string[], isNone: boolean) => {
    if (server === undefined) return true
    const word = words.map((one) => (sets(one) && one.includes('=') ? one.slice(one.indexOf('=') + 1) : one))
    const first = word.find((one) => !one.startsWith('-'))
    return first === undefined ? isNone : first !== server && !first.startsWith(`${server}/`)
  }
  return otherGits(at).some(({ command, rest }) => {
    if (command === 'checkout') return !bringsFiles(rest)
    if (command === 'branch') {
      const isItself = rest.some((word) => isShort(word) || sets(word))
      return isItself ? isElsewhere(rest, true) : server === undefined && rest.some((word) => !word.startsWith('-'))
    }
    if (command === 'pull' || command === 'fetch') return rest.some(sets) && isElsewhere(rest, false)
    if (command === 'push') return rest.some((word) => sets(word) || isShort(word)) && isElsewhere(rest, false)
    if (command === 'worktree') return server === undefined && rest[0] !== 'list'
    return !KEEPS_UPSTREAM.has(command)
  })
}

/** The repository that an address or the words of -R name, like github.com/owner/shop, `null` where that is unclear. */
function repositoryNamed(address: string): string | null {
  const bare = address
    .trim()
    .replace(/[?#].*$/, '')
    .replace(/\/+$/, '')
  const url = /^(?:https?|ssh|git):\/\/(?:[^/@]*@)?([^/:@]+)(?::\d+)?\/([^/]+)\/([^/]+)$/i.exec(bare)
  const scp = /^(?:[^/:@]+@)?([^/:@]+):([^/]+)\/([^/]+)$/.exec(bare)
  const plain = /^(?:([^/:@]+)\/)?([\w.-]+)\/([\w.-]+)$/.exec(bare)
  const [, host = 'github.com', owner = '', name = ''] = url ?? scp ?? plain ?? []
  if (!owner || !name || /[$`%*{}]/.test(host + owner + name)) return null
  // A host without a dot is a name of the settings of ssh, like github-work, and ssh.github.com is GitHub on port 443.
  const server = !host.includes('.') || /^ssh\.github\.com$/i.test(host) ? 'github.com' : host
  return `${server}/${owner}/${name.replace(/\.git$/i, '')}`.toLowerCase()
}

/**
 * Whether gh works on the repository of the task itself: the one of its server `origin`, or of the only one that it
 * knows. Not one that -R, GH_REPO, GH_HOST or the address of a pull request names, nor the one that the project was
 * forked from, which gh takes where both are known, and not a pull request from the repository of someone else.
 */
function inItsRepository(given: string[], at: Place): boolean {
  if (!asItStands(at)) return false
  const servers = serversOf(at.folder)
  const own = servers.has('origin') ? 'origin' : servers.size === 1 ? [...servers.keys()][0] : undefined
  if (own === undefined) return false
  const itself = repositoryNamed(servers.get(own) ?? '')
  const names: (string | null)[] = []
  for (let n = 0; n < given.length; n++) {
    const arg = given[n] ?? ''
    // Also after short options without a value, like -fR owner/shop.
    const [, joined] = /^(?:-[defw]*R=?|--repo=)(.+)$/s.exec(arg) ?? []
    if (/^(-[defw]*R|--repo)$/.test(arg)) names.push(given[++n] ?? '')
    else if (joined) names.push(joined)
    else if (/^(-[defw]*H|--head)$/.test(arg)) {
      if ((given[++n] ?? '').includes(':')) return false
    } else if (/^(-[defw]*H|--head=).*:/.test(arg)) return false
    // The value of another option is no pull request, like the text of --body.
    else if (
      /^(-[abFtTBlmpr]|--(title|body|body-file|base|template|(add-|remove-)?(assignee|label|project|reviewer)|(remove-)?milestone|recover))$/.test(
        arg,
      )
    )
      n++
    else if (/^https?:\/\//i.test(arg)) names.push(arg.replace(/\/pull\/\d+.*$/i, ''))
  }
  if (names.length > 0) return itself !== null && names.every((name) => repositoryNamed(name ?? '') === itself)
  // Without a name, the one that gh repo set-default chose, else upstream before github before origin.
  const chosen = [...servers.keys()].filter((name) => gitSettingsOf(at.folder).has(`remote.${name}.gh-resolved`))
  const said = gitSettingsOf(at.folder).get(`remote.${chosen[0]}.gh-resolved`)?.at(-1)
  if (chosen.length > 1) return false
  if (said !== undefined && said !== 'base') return itself !== null && repositoryNamed(said) === itself
  const first = ['upstream', 'github', 'origin'].find((name) => servers.has(name))
  const base = chosen[0] ?? first ?? own
  return base === own || (itself !== null && repositoryNamed(servers.get(base) ?? '') === itself)
}

const registry = when(
  [/^(npm )?(publish|unpublish|deprecate)\b/, publish('Publish a package?')],
  [
    /^(npm )?((dist-)?tag (add|rm|remove|set)|owner (add|rm)|access|token (create|revoke)|team (add|rm|create|destroy))\b/,
    publish('Change a package or its owners on the registry?'),
  ],
)
/**
 * A script of a package.json that says that it checks what comes after, like check:deploy. Not test:deploy, which may
 * put something onto a server for tests, and not a runner like nx, where the first part is the name of a project.
 */
const ONLY_CHECKS = /^(?:checks?|lint|typecheck|validate|verify):/
/** For tasks that are defined where this does not look. */
const byName = when([
  /(^|[\s:#])((deploy|publish|release)(:\S*)?|deploy[-_]\S*)(\s|$)/,
  deploy('Run this? By its name it deploys or publishes.'),
])
/**
 * Docker and Podman. Deleting the volumes of the project of compose in this folder, which only its databases use, is
 * told, as the owner decided on 2026-12-10, since the project makes them again. Pruning or volumes of other projects,
 * volumes of something else than a database, and everything on an engine that is not provably this computer are asked,
 * as the review of #167 asked.
 */
const containersOf =
  (program: 'docker' | 'podman' | 'docker-compose'): Rule =>
  (args, at) => {
    if (args.includes('--dry-run') || args.includes('--help')) return null
    // docker-compose, compose of old, takes the engine in its own options, like -H ssh://server, as hyderabad's rows of
    // #176 found docker-compose -H ssh://server down -v free.
    const globals =
      program === 'docker-compose' ? { options: composeStart(args, 0).options, next: 0 } : dockerGlobals(args, 0)
    const rest = program === 'docker-compose' ? ['compose', ...args] : args.slice(globals.next)
    const line = rest.join(' ')
    if (/^(image )?push\b/.test(line)) return publish('Publish an image?')
    // An engine of another computer, like a context over ssh, which also works from inside the data guard: everything
    // but looking is running something there.
    const engine = engineWhere(program === 'podman' ? 'podman' : 'docker', globals.options, at.env ?? {})
    const looks =
      /^((container|image|volume|network|context|system) )?(ps|logs|inspect|images|ls|list|stats|top|version|info|port|df|events|history|show)\b/
    const { prunes, compose, downWithVolumes, removesVolumes, removesWithVolumes } = dockerDeletes(rest)
    const deletes = prunes || downWithVolumes || removesVolumes || removesWithVolumes
    if (
      engine !== 'here' &&
      rest.length > 0 &&
      !looks.test(line) &&
      // By its own command, never by a word that comes later, like logs of compose exec web rm -rf /srv/logs.
      !/^(ps|logs|config|convert|ls|images|top|version|events|port|stats|volumes)$/.test(compose?.sub ?? '') &&
      !switchesContext(program, line, globals.options, at)
    ) {
      // Deleting data there is asked also with Full access, as deleting data always is, with where (C-1).
      const there = deploy('Run this on another computer?')
      const name = engineName(globals.options, at.env ?? {})
      if (deletes) return [there, data(`Delete Docker data on ${name}?`)]
      // What exec and run start there, also of compose: what deletes, or a script that Vecdo cannot read (C-1, the rest).
      const where = { there, deletes: `Delete data in a container on ${name}?`, place: name }
      if ((compose?.sub ?? line.replace(/^container /, '').split(' ')[0]) === 'exec')
        return ofContainer(program, args, at, where)
      const started = containerRuns(rest)
      if (typeof started === 'string') return [there, data(unreadQuestion(started, name))]
      return started === null ? there : (askedThere([started], { ...where, sure: true }) ?? there)
    }
    if (!deletes) return null
    const asked = data('Delete Docker data?')
    if (prunes || removesWithVolumes || at.computer === true || at.doubtful || engine !== 'here') return asked
    const project = composeProject(compose?.options ?? [], at)
    if (!project || project.volumes.length === 0) return asked
    if (removesVolumes) {
      // Each volume named has to be of a database of this project.
      const named = rest.slice(2).filter((arg) => !arg.startsWith('-'))
      const databases = new Set(project.volumes.filter(({ database }) => database).map(({ name }) => name))
      if (named.length === 0 || !named.every((name) => databases.has(name))) return asked
    } else if (!project.volumes.every(({ database }) => database)) return asked
    taking?.push({ at: null, other: 'volume', deletes: true })
    const what = `Deletes the Docker volumes of the databases of ${project.name} on this computer with their data`
    return {
      ...asked,
      told: toldDeleting(what, `${program === 'docker-compose' ? 'docker-compose' : program} ${args.join(' ')}`, at),
    }
  }

/** Options of docker run and create, and of compose run, that take a value. */
const RUN_VALUED = new Set(
  `-a --attach --add-host --annotation --blkio-weight --cap-add --cap-drop --cgroup-parent --cgroupns --cidfile
  --cpu-period --cpu-quota --cpu-shares -c --cpus --cpuset-cpus --cpuset-mems --detach-keys --device --device-cgroup-rule
  --dns --dns-option --dns-search --domainname --entrypoint -e --env --env-file --expose --gpus --group-add
  --health-cmd --health-interval --health-retries --health-start-period --health-timeout -h --hostname --ip --ip6
  --ipc --isolation -l --label --label-file --link --log-driver --log-opt --mac-address -m --memory
  --memory-reservation --memory-swap --mount --name --network --net --network-alias --pid --platform -p --publish
  --pull --restart --runtime --security-opt --shm-size --stop-signal --stop-timeout --storage-opt --sysctl --tmpfs
  --ulimit -u --user --userns --uts -v --volume --volume-driver --volumes-from -w --workdir --index`.split(/\s+/),
)
/** Options of docker run that give the container a folder, a volume or a device of the computer, or its processes. */
const MOUNTS = /^(-v|--volume|--mount|--volumes-from|--device|--privileged|--pid|--ipc|--userns|--cap-add)(=|$)/

/** What exec of docker, compose or kubectl runs in a container elsewhere, by what it does there, see `askedThere`. */
function ofContainer(
  program: string,
  args: readonly string[],
  at: Place,
  where: { there: Concern; deletes: string; place: string },
): Concern[] | null {
  const { ways, sure, inputs, unseen } = givenHere(args, at)
  const done = ways.flatMap((way) => inputs.map((input) => doneWith([program, ...way], input)))
  if (unseen) done.push(UNSEEN_THERE)
  const asked = askedThere(done, { ...where, sure })
  return asked === null && inputs.includes('unknown') ? [where.there] : asked
}

/**
 * What docker run or create, also of compose, starts on an engine: what its command does, or the words of what Vecdo
 * cannot read first, like what an image runs by itself with a folder or a volume of that computer, and `null` for a
 * container of run without any.
 */
function containerRuns(rest: readonly string[]): Done | string | null {
  const compose = rest[0] === 'compose' ? composeStart(rest, 1) : null
  const plain = rest[0] === 'container' ? rest.slice(1) : rest
  const sub = compose ? compose.sub : (plain[0] ?? '')
  const after = compose ? rest.slice(compose.next) : plain.slice(1)
  if (sub !== 'run' && sub !== 'create') return null
  // Its options, then the container, service or image, then the command.
  let n = 0
  let mounts = compose !== null && sub === 'run' // the volumes of a service are in the files of compose
  let entrypoint: string | undefined
  for (; n < after.length && (after[n] ?? '').startsWith('-'); n++) {
    const [option = '', joined] = (after[n] ?? '').split(/=(.*)/s, 2)
    if (MOUNTS.test(option)) mounts = true
    if (option === '--entrypoint') entrypoint = joined ?? after[n + 1]
    if (joined === undefined && RUN_VALUED.has(option)) n++
    else if (
      joined === undefined &&
      option.startsWith('--') &&
      !/^--(rm|init|detach|interactive|tty|privileged|read-only|no-healthcheck|oom-kill-disable|publish-all|sig-proxy|quiet|no-deps|service-ports|use-aliases|build|remove-orphans|disable-content-trust)$/.test(
        option,
      )
    )
      return wordsShown(rest) // an option that Vecdo does not know may take the next word
  }
  const target = after[n]
  if (target === undefined) return null
  const command = [...(entrypoint ? [entrypoint] : []), ...after.slice(n + 1)]
  if (!mounts) return null
  return command.length === 0 ? `what ${target} runs by itself` : doneWith(command)
}

/**
 * The engine of Docker that a command uses, as the question names it: its -H or DOCKER_HOST, else its context, without
 * a password in the address.
 */
function engineName(options: readonly string[], env: Record<string, string>): string {
  const option = (short: string, long: string) => {
    const at = options.findIndex((word) => word === short || word === long)
    const joined = options.find((word) => word.startsWith(`${long}=`))
    return at >= 0 ? options[at + 1] : joined?.slice(long.length + 1)
  }
  // One that Vecdo cannot tell, see `engineVariables`, has no name.
  const told = (value: string | undefined) => (value?.includes(ANY) ? undefined : value)
  const host = option('-H', '--host') ?? env.DOCKER_HOST ?? process.env.DOCKER_HOST
  if (host) return told(host)?.replace(/\/\/([^:@/]+):[^@/]*@/, '//$1@') ?? 'another computer'
  const context = option('-c', '--context') ?? env.DOCKER_CONTEXT ?? process.env.DOCKER_CONTEXT
  return context && told(context) ? `the Docker context ${context}` : 'another computer'
}

/** A variable of a .env file, like COMPOSE_FILE, which compose reads itself. */
function fromDotEnv(name: string, file: string): string | undefined {
  const line = new RegExp(`^\\s*(?:export\\s+)?${name}\\s*=\\s*["']?([^"'\\n]*)`, 'm').exec(readSmall(file) ?? '')
  return line?.[1]
}

/**
 * The project of compose in the folder of a command: its name as compose makes it, and its volumes with their names in
 * Docker and whether only databases use each. `null` when Vecdo cannot read it.
 */
function composeProject(
  options: readonly string[],
  at: Place,
): { name: string; volumes: { name: string; database: boolean }[] } | null {
  const given = options.flatMap((option, n) => (option === '-f' || option === '--file' ? [options[n + 1] ?? ''] : []))
  // Every file that compose reads, as the re-review of the freedom fixes asked: the -f files, or the file of the folder
  // with its override file. include:, extends:, COMPOSE_FILE of the variables or of .env and another --project-directory
  // bring in services that Vecdo would not see, so they are asked.
  if (options.some((option) => /^--project-directory(=|$)/.test(option))) return null
  const dotEnv = join(at.folder, '.env')
  const variable = (name: string) => at.env?.[name] ?? process.env[name] ?? fromDotEnv(name, dotEnv)
  if (variable('COMPOSE_FILE') !== undefined || variable('COMPOSE_PATH_SEPARATOR') !== undefined) return null
  const pick = (names: string[]) =>
    names.map((name) => resolve(at.folder, name)).find((path) => readSmall(path) !== null)
  const files =
    given.length > 0
      ? given.map((name) => resolve(at.folder, name))
      : [
          pick(['compose.yaml', 'compose.yml', 'docker-compose.yaml', 'docker-compose.yml']),
          pick([
            'compose.override.yaml',
            'compose.override.yml',
            'docker-compose.override.yaml',
            'docker-compose.override.yml',
          ]),
        ].filter((file): file is string => file !== undefined)
  if (files.length === 0 || files.some((file) => readSmall(file) === null)) return null
  // Compose finds what a file names from the folder of the first file.
  const base = dirname(files[0] ?? at.folder)
  const parsed: NonNullable<ReturnType<typeof composeFile>> = { services: {}, volumes: {} }
  for (const file of files) {
    const text = readSmall(file) ?? ''
    if (/^include\s*:/m.test(text) || /^\s+extends\s*:/m.test(text)) return null
    const one = composeFile(text)
    if (!one) return null
    parsed.name = one.name ?? parsed.name
    for (const [key, service] of Object.entries(one.services)) {
      const before = parsed.services[key]
      const build = service.build ?? before?.build
      parsed.services[key] = {
        image: service.image ?? before?.image,
        ...(build ? { build } : {}),
        volumes: [...(before?.volumes ?? []), ...service.volumes],
      }
    }
    Object.assign(parsed.volumes, one.volumes)
  }
  const explicit = options.flatMap((option, n) =>
    option === '-p' || option === '--project-name' ? [options[n + 1] ?? ''] : [],
  )[0]
  const raw = explicit ?? variable('COMPOSE_PROJECT_NAME') ?? parsed.name ?? basename(at.folder)
  const name = raw.toLowerCase().replace(/[^a-z0-9_-]/g, '')
  const volumes = Object.entries(parsed.volumes)
    .filter(([, volume]) => !volume.external)
    .map(([key, volume]) => {
      const users = Object.values(parsed.services).filter((service) => service.volumes.includes(key))
      const imageOf = ({ image, build }: ComposeService) =>
        build ? (build.inline ? '' : (builtImage(base, build.context, build.dockerfile) ?? '')) : (image ?? '')
      const database = users.length > 0 && users.every((service) => DATABASE_IMAGES.test(imageOf(service)))
      return { name: volume.name ?? `${name}_${key}`, database }
    })
  return { name, volumes }
}

/** A service of compose: its image, or the build that makes it, and its named volumes. */
type ComposeService = {
  image?: string
  build?: { context: string; dockerfile?: string; inline?: boolean }
  volumes: string[]
}

/** The parts of a compose file that count here, read by its indentation. `null` for what Vecdo cannot follow. */
function composeFile(text: string): {
  name?: string
  services: Record<string, ComposeService>
  volumes: Record<string, { name?: string; external?: boolean }>
} | null {
  if (/<<:|\*\w|&\w/.test(text)) return null // anchors and merges
  const services: Record<string, ComposeService> = {}
  const volumes: Record<string, { name?: string; external?: boolean }> = {}
  let name: string | undefined
  let section = ''
  let service = ''
  let serviceIndent = -1
  let inVolumes = false
  let volumeKey = ''
  let volumeIndent = -1
  for (const raw of text.split('\n')) {
    const line = raw.replace(/\s+#.*$/, '')
    if (line.trim() === '' || line.trim().startsWith('#')) continue
    const indent = line.length - line.trimStart().length
    const content = line.trim()
    if (indent === 0) {
      section = /^(\w+):/.exec(content)?.[1] ?? ''
      if (section === 'name') name = content.replace(/^name:\s*/, '').replace(/^["']|["']$/g, '')
      service = ''
      volumeKey = ''
      continue
    }
    if (section === 'services') {
      if (serviceIndent === -1 || indent <= serviceIndent) {
        const key = /^([\w.-]+):\s*$/.exec(content)?.[1]
        if (key) {
          serviceIndent = indent
          service = key
          services[service] = { volumes: [] }
          inVolumes = false
          continue
        }
      }
      const current = services[service]
      if (!current) continue
      const image = /^image:\s*["']?([^"'\s]+)/.exec(content)?.[1]
      if (image) current.image = image
      // What is built is what its Dockerfile says, whatever image: calls it.
      if (/^build:/.test(content)) current.build = { context: /^build:\s*["']?([^"'\s{]+)/.exec(content)?.[1] ?? '.' }
      if (current.build) {
        current.build.context = /^context:\s*["']?([^"'\s]+)/.exec(content)?.[1] ?? current.build.context
        current.build.dockerfile = /^dockerfile:\s*["']?([^"'\s]+)/.exec(content)?.[1] ?? current.build.dockerfile
        if (/^dockerfile_inline:/.test(content)) current.build.inline = true
      }
      if (/^volumes:\s*$/.test(content)) {
        inVolumes = true
        continue
      }
      if (/^\w[\w-]*:/.test(content) && !content.startsWith('source:') && !content.startsWith('type:'))
        inVolumes = false
      if (inVolumes) {
        const short = /^-\s*["']?([^"':\s]+):/.exec(content)?.[1]
        const source = /^(?:-\s*)?source:\s*["']?([^"'\s]+)/.exec(content)?.[1]
        const volume = short ?? source
        if (volume && !/^[.~/$]/.test(volume)) current.volumes.push(volume)
      }
    } else if (section === 'volumes') {
      if (volumeIndent === -1 || indent <= volumeIndent) {
        const key = /^([\w.-]+):/.exec(content)?.[1]
        if (key) {
          volumeIndent = indent
          volumeKey = key
          volumes[volumeKey] = {}
          continue
        }
      }
      const current = volumes[volumeKey]
      if (!current) continue
      const own = /^name:\s*["']?([^"'\s]+)/.exec(content)?.[1]
      if (own) current.name = own
      if (/^external:\s*true/.test(content)) current.external = true
    }
  }
  return { ...(name ? { name } : {}), services, volumes }
}

/**
 * A tool that changes a database by the settings of the project, like prisma or rails: deleting data is told when the
 * database is on this computer and asked otherwise, and changing it is asked when it is known to be elsewhere. `asks`:
 * changes that are asked also where Vecdo cannot tell, like prisma migrate deploy, which is how production is changed.
 */
const databaseTool =
  (
    tool: string,
    deletes: RegExp,
    changes: RegExp | null = null,
    asks: RegExp | null = null,
    /** The statements that it runs, like those of a file of prisma db execute, when they are not in its words. */
    statements: ((args: string[], at: Place) => string) | null = null,
  ): Rule =>
  (args, at) => {
    if (args.includes('--dry-run') || args.includes('--help')) return null
    const line = args.join(' ')
    const drops = deletes.test(line) || DESTROYS_DATA.test(statements?.(args, at) ?? '')
    if (!drops && !changes?.test(line) && !asks?.test(line)) return null
    // Rake and rails take NAME=value after the task as variables too, like RAILS_ENV=staging.
    const assigned = Object.fromEntries(
      args.flatMap((arg) => {
        const set = /^([A-Z][A-Z0-9_]*)=(.*)$/s.exec(arg)
        return set ? [[set[1] ?? '', set[2] ?? '']] : []
      }),
    )
    const named: NamedDatabase[] = []
    const settings = { folder: at.folder, task: at.workspace, found: (one: NamedDatabase) => void named.push(one) }
    const plainly = () => toolWhere(tool, args, { ...(at.env ?? {}), ...assigned }, settings)
    // Also with what the line exports, like . ./.env.test with export DATABASE_URL=…, which only ever adds doubt.
    const found = (): Where => {
      const plain = plainly()
      const exported = exportedBy(at)
      if (Object.keys(exported).length === 0 || plain === 'elsewhere') return plain
      const given = toolWhere(tool, args, { ...exported, ...(at.env ?? {}), ...assigned }, settings)
      return given === 'elsewhere' ? 'elsewhere' : plain === 'unknown' || given === 'unknown' ? 'unknown' : 'here'
    }
    const where: Where = at.elsewhere ? 'elsewhere' : at.doubtful || at.inside ? 'unknown' : found()
    // Planting rows, like db:seed, changes no schema.
    const taken = where === 'here' && (drops || !/\bseed/.test(line)) ? takenByTool(named, drops) : null
    if (taken && !taken.none) taking?.push(taken)
    const it = where === 'here' ? takenByTool(named, drops).at : null
    // Migrations make the database when it is not there.
    if (it) reaching?.push({ at: it, makes: true, here: () => true })
    if (drops) {
      if (where !== 'here') return { ...sql, never: NOT_LOCAL[where] }
      if (at.computer === true) return taken?.at ? { ...sql, goes: { kind: 'database', at: taken.at } } : sql
      return { ...sql, told: toldDeleting('Deletes data of a database on this computer', `${tool} ${line}`, at) }
    }
    if (where === 'elsewhere') return { ...data('Change a database elsewhere?'), never: NOT_LOCAL.elsewhere }
    if (where === 'unknown' && asks?.test(line)) return { ...data('Change the database?'), never: NOT_LOCAL.unknown }
    // What may change where the database is never lets a change of one elsewhere through, like . ./.env.test before
    // prisma db push, whose variables prisma does not get, as hyderabad's rows of #176 found.
    return at.doubtful && found() === 'elsewhere' ? data('Change the database?') : null
  }
const cloud: Rule = (args) => {
  const reads =
    /^(list|ls|describe|get|show|help|version|info|lookup|wait|tail|filter|sts|configure|config|sso|auth|login)/
  const verbs = args.filter((arg) => !arg.startsWith('-') && !arg.includes('/')).slice(0, 4)
  return verbs.length === 0 || verbs.some((verb) => reads.test(verb)) ? null : deploy('Change something in the cloud?')
}
const erasesDisk: Rule = () => data('Erase a disk?')
const deletesInRegistry: Rule = () => data('Delete data?')
/** What a call here gives a program, once for each way in which its shell may fill the words, see `waysHere`. */
interface GivenHere {
  ways: string[][]
  /** They are all of them, and Vecdo knows each word. */
  sure: boolean
  inputs: Input[]
  /** Its words, or the line that it runs, come in through xargs, and Vecdo cannot read them first. */
  unseen: boolean
}

/**
 * What a call gives its program: `args`, the words after it, as far as they stand in the call itself, with the values
 * that the line gives its variables, and what comes in.
 */
function givenHere(args: readonly string[], at: Place): GivenHere {
  const { call, dialect, fed } = at
  const own = call ? ownWords(call).ran.args : args
  // xargs adds words to its own, or puts them into these, and gives its programs no input.
  const unseen = fed === null || (call !== undefined && xargsOf(call, ownWords(call).ran.path)?.replaces === true)
  const added = unseen ? [UNKNOWN] : (fed ?? [])
  if (dialect !== 'sh' || !call) {
    const text = call ? inputOf(call, dialect, at) : at.piped || at.stdin ? null : ''
    const input: Input = text === null ? 'unknown' : text === '' ? 'nothing' : { text: `${text}\n` }
    // What cmd or PowerShell puts in, or takes out of the quotes for a program of its own.
    const sure = !unseen && !own.some((word) => /["%!^$`\\]/.test(word))
    return { ways: [[...own, ...added]], sure, inputs: [fed === undefined ? input : 'nothing'], unseen }
  }
  const values: ValuesHere = (name) => valuesNow(name, at)
  const { ways, sure } = waysHere(call, own, values)
  const piped = call.producer ? literalOf(call.producer, dialect, at) : null
  // Letters that only some shells take for a space, or that stand for something in what Vecdo reads (`Call.marked`).
  const isPlain = !/[^\S \t\n]|[\uE000-\uF8FF]/.test(at.line ?? '')
  return {
    ways: ways.map((way) => [...way, ...added]),
    sure: sure && isPlain && !unseen,
    inputs: fed === undefined ? inputsHere(call, values, piped) : ['nothing'],
    unseen,
  }
}

/**
 * The values of a variable where the line uses it: without the one that it had before, as `valuesFor` counts it, where the
 * line begins with what sets it, like H=shop-1 in `H=shop-1; ssh $H uptime`. `null` for one that the line does not set:
 * the shell of the user may give it something else than the engine has, and what is in it may be a key.
 */
function valuesNow(name: string, at: Place): readonly string[] | null {
  const values = valuesFor(name, at)
  if (values === null) return null
  const set = values.filter((value) => value !== (process.env[name] ?? ''))
  if (setsAtOnce(name, at.line ?? '')) return set.length > 0 ? set : values
  return set.length > 0 || OF_EVERY_SYSTEM.test(name) ? values : null
}
/** Variables that every shell has, with nothing secret in them. */
const OF_EVERY_SYSTEM = /^(HOME|PWD|USER|LOGNAME|SHELL|LANG|TMPDIR)$/

/** Whether a line begins with name=…, after nothing but others of these, each with a value that stands there itself. */
function setsAtOnce(name: string, line: string): boolean {
  const first = /^\s*(?:export[ \t]+)?([A-Za-z_]\w*)=(?:'[^']*'|"[^"$`\\]*"|[\w@%+=:,./~-]*)[ \t]*(?:;(?!;)|&&|\n)/
  let rest = line
  for (let found = first.exec(rest); found; found = first.exec(rest)) {
    if (found[1] === name) return true
    rest = rest.slice(found[0].length)
  }
  return false
}

/** What runs there is what comes in, and Vecdo cannot read that first. */
const UNSEEN_THERE: Done = { ...doneThere(':'), reads: false, unread: 'what comes in' }

/**
 * What is asked of a command that runs on another computer, or in a container of a cluster, by what `over-there.ts` finds
 * that it does, as the owner asked on 2026-12-29, so that the question names the real thing: nothing where it visibly
 * only reads, and else that it runs there, with the worst of what it does to data there, which is asked also with Full
 * access, as deleting data always is (C-1). `there`: the question that it runs there. `deletes`: the one that it deletes.
 * `place`: where, as in the words of the others. `sure`: Vecdo knows all of its words.
 */
function askedThere(
  done: readonly Done[],
  {
    there,
    deletes,
    place,
    sure,
    isAll = false,
  }: { there: Concern; deletes: string; place: string; sure: boolean; isAll?: boolean },
): Concern[] | null {
  const first = (what: 'deletes' | 'unread' | 'database' | 'over' | 'other' | 'known') =>
    done.map((one) => one[what]).find((found) => found !== null) ?? null
  const secrets = done.some((one) => one.secrets) ? [secret('Read a password or key?')] : []
  if (sure && done.every(({ reads }) => reads)) return secrets.length > 0 ? secrets : null
  const [gone, unread, database, over] = [first('deletes'), first('unread'), first('database'), first('over')]
  const title =
    gone !== null
      ? deletes
      : unread !== null
        ? unreadQuestion(unread, place)
        : database !== null
          ? `Change a database on ${place}?`
          : over !== null
            ? `Run ${shortly(over)} on ${place}? It may write over data there.`
            : null
  // What only cannot be told, and what would be a new file with set -C, may need nobody when it is written so.
  const changes = gone ?? database ?? first('other') ?? done.find((one) => one.over !== null && !one.couldAdd)?.over
  const isUnclear = !sure || unread !== null || over !== null || done.some((one) => one.unclear !== null)
  const way = changes == null && isUnclear ? { way: 'plain' as const } : {}
  // Nothing of it is known to change anything there: Vecdo only does not know it as what looks.
  const isUntold = isAll && (gone ?? database ?? over ?? first('known')) === null
  const untold = isUntold ? { untold: true as const } : {}
  return [{ ...there, ...way, ...untold }, ...(title === null ? [] : [{ ...data(title), ...way }]), ...secrets]
}

/**
 * ssh. A command on the other computer that visibly only reads, like tail of a log, needs no permission, as the owner
 * decided on 2026-12-10, nor does one whose text comes in with the line, like `ssh shop-1 sh <<'EOF'`. Everything else is
 * asked: a shell without a command, a tunnel, a command that gets something that Vecdo cannot read, and anything that may
 * write, as the review of #167 asked. A new file with data that writes over nothing is told apart (`Concern.adds`).
 */
const otherComputer: Rule = (args, at) => {
  const { ways, sure, inputs, unseen } = givenHere(args, at)
  const visible = commandsOfOptions('ssh', args)
  const done: Done[] = []
  const hosts = new Set<string>()
  /** Something is asked whatever the line does there: a tunnel, a shell, or what Vecdo does not know of ssh itself. */
  let more = false
  /** What comes in may be anything, and goes there. */
  let isSent = false
  /** Its files go to a computer that the user knows. */
  let isKnown = true
  /** It says with which settings it would go to a host, like `ssh -G shop-1`, and goes to none. */
  let isShown = false
  for (const way of ways) {
    const asked = askedOfSsh(way)
    const { host, line, settings } = asked
    // What none of its options names, or what ssh takes for no host, runs nowhere.
    if (host === null || !isHost(host)) continue
    const own = settings === null || /^(\/dev\/null|none)$/.test(settings) ? '' : scriptFile(settings, at)
    const isPlain =
      asked.known &&
      asked.runsHere.every((command) => visible.includes(command)) &&
      own !== null &&
      !/^\s*(match|include|proxycommand|localcommand|knownhostscommand|remotecommand)\b/im.test(own)
    if (!isPlain || asked.opens) more = true
    if (asked.shows) {
      isShown = true
      continue
    }
    hosts.add(host)
    if (!asked.direct || !knowsHost(host)) isKnown = false
    for (const input of asked.closed ? (['nothing'] as const) : inputs) {
      const all = line === null ? UNSEEN_THERE : doneThere(line, input)
      const runsIt = input === 'unknown' && (line === null || all.runsInput)
      // To a computer of which nobody says that it is the user's, no file goes by itself.
      const scripts = runsIt && asked.direct && knowsHost(host) && !sendsKeys(at) ? scriptsSent(at) : []
      if (scripts.length > 0) {
        for (const text of scripts) done.push(doneThere(line ?? 'sh', { text }))
        continue
      }
      if (input === 'unknown') isSent = true
      if (line !== null) done.push(all)
      // It says who is known there, and runs nothing.
      else if (isGitServer(host) && input === 'nothing') continue
      else if (input === 'nothing') more = true
      else done.push(input === 'unknown' ? UNSEEN_THERE : doneThere('sh', input))
    }
  }
  const there = deploy('Run this on another computer?')
  if (unseen) done.push(UNSEEN_THERE)
  if (done.length === 0)
    return more || !sure || (hosts.size === 0 && !isShown && !args.some((arg) => /^-[VQ]/.test(arg))) ? there : null
  const isAlone = sure && !more
  // What nobody can see may have a password or a key in it.
  const isData = isKnown && !sendsKeys(at) && (!isSent || isKnownData(at.call, at))
  if (isAlone && done.every(({ reads, adds }) => reads || adds !== null) && done.some(({ adds }) => adds !== null))
    return {
      ...deploy(COPY_THERE),
      ...(isData ? { adds: true as const } : {}),
    }
  const names = [...hosts]
  const place = names.length === 0 ? 'another computer' : names.length > 3 ? `${names.length} computers` : listed(names)
  // Of a computer that the user's own ssh does not know nobody can say what goes there, whatever it does.
  const how = { there, deletes: `Delete data on ${place}?`, place, sure: isAlone, isAll: !more && isKnown }
  const asked = askedThere(done, how)
  // Data that Vecdo cannot see goes there, though the line there only reads: to a computer of which nobody says that it is
  // the user's, or it may have keys.
  return asked === null && isSent && !isData ? there : asked
}

/**
 * The text in a file that goes with a call of ssh to run there, like look.sh of `ssh shop-1 sh < look.sh`, so that it
 * counts like the same text in the line. Where the line itself writes it first, there are two: what it writes, and what is
 * there now and goes where that fails. None for every other call, where anything else in the line may write into the file,
 * and for a text with a password or a key in it.
 */
function scriptsSent(at: Place): readonly string[] {
  const { call, dialect, line = '' } = at
  const isAlone = (judgedNow()?.lineList ?? []).every((each) => each === line)
  if (!call || dialect !== 'sh' || call.stdin !== '' || !isAlone) return []
  const calls = callsOf(line, 'sh')
  const own = calls.find(({ words, stdin }) => stdin === '' && words.join('\0') === call.words.join('\0'))
  const comes = own && !own.appends && sshIn(own)?.known ? comesInto(own, calls) : null
  if (comes === null || comes === 'unknown' || comes.file === undefined) return []
  const path = placeSent(comes.file, at)
  const now = path === null ? null : diskText(path)
  if (comes.text === undefined ? !calls.every((each) => each === own || leavesFiles(each)) : path === null) return []
  const isGone = comes.text !== undefined && path !== null && !existsSync(path)
  if (now === null && !isGone) return []
  const texts = [comes.text, now].filter((text) => typeof text === 'string')
  return texts.some((text) => secretsOf(text).length > 0) ? [] : texts
}

/** Whether a call writes into no file, also not by another name, which may be a link to the same one. */
function leavesFiles(call: Call): boolean {
  const { own } = ownWords(call)
  const [program = ''] = own
  const isKnown = WRITES_NO_FILE.has(program) || showsAlways(program) || OF_LOOP.has(program) || onlyGives(own)
  return isKnown && !isLater(call.part) && (call.outputs ?? []).every((file) => file === '/dev/null')
}
const OF_LOOP = new Set(['for', 'done'])

/** Where a file lies that goes to another computer, by its name (`comesInto`), `null` where Vecdo cannot tell. */
function placeSent(file: string, at: Place): string | null {
  // In quotes a ~ is a folder of that name.
  if (file.startsWith('~') && ["'~", '"~', '\\~'].some((sign) => (at.line ?? '').includes(sign))) return null
  const temporary = '$TMPDIR/'
  const name = file.startsWith(temporary)
    ? join(temporaryOf(at.workspace) ?? tmpdir(), file.slice(temporary.length))
    : file
  // After cd "$X" a name may be any file.
  const isWhole = isAbsolute(name) || name.startsWith('~/') || name.startsWith('$HOME/')
  return at.unsure && !isWhole ? null : placeOf(name, at)
}

/**
 * Whether a line names an env file, or one with passwords or keys, anywhere in it but as the key with which ssh signs in:
 * what it sends may be that one.
 */
const sendsKeys = (at: Place): boolean =>
  (at.line ?? '')
    .replace(/(\s-i\s*|\bIdentityFile[= ])\S+/gi, ' ')
    .split(/[\s'"`()=,:;|&<>]+/)
    .some((word) => isEnvFile(word) || secretWords([word], at.folder, { onDisk: false }).length > 0)

/** Programs that only hand on the files that they are given, packed or not, with the letters of their options. */
const HANDS_ON = new Set(['cat', 'gzip', 'gunzip', 'zcat', 'pigz', 'bzip2', 'bunzip2', 'xz', 'unxz', 'zstd', 'unzstd'])
const PACKS_WITH = new Set('cdkfnqvT0123456789')
/** Programs that write out a database, whatever their other words say. */
const DUMPS = new Set(['pg_dump', 'mysqldump', 'mariadb-dump', 'mongodump'])

/** Folders at home in which programs, and Vecdo, keep what is theirs, like sign-ins, beside all that is hidden there. */
const OF_APPS = new Set(['library', 'appdata', 'vecdo'])
/** The names on the way from a folder to a file in it, where links lead, `null` for one that is not in it. */
function namesBelow(path: string, folder: string): string[] | null {
  const whole = real(path)
  const parent = [folder, real(folder)].find((each) => whole.startsWith(`${each}${sep}`))
  return parent === undefined ? null : whole.slice(parent.length + 1).split(sep)
}

/**
 * The names on the way to a file from where a task has its data: from one of its folders, a temporary one, or the home
 * folder of the user, by the innermost of these. `null` in the git of one, in what is hidden or of programs at home, and
 * anywhere else, where a file may show what a program or the system has, like /proc/self/environ and /dev/fd/3, which Git
 * Bash has on Windows too.
 */
function namesAmongData(path: string, at: Place): string[] | null {
  const isGit = (name: string) => name.toLowerCase() === '.git'
  const isHidden = (name: string, n: number) => name.startsWith('.') || (n === 0 && OF_APPS.has(name.toLowerCase()))
  const places = [
    ...[...at.workspace, ...temporaryFolders(), placeOf('/tmp', at)].map((folder) => ({ folder, closes: isGit })),
    { folder: homedir(), closes: isHidden },
  ]
  let own: { names: string[]; isClosed: boolean } | undefined
  for (const { folder, closes } of places) {
    const names = namesBelow(path, folder)
    if (names && (!own || names.length < own.names.length)) own = { names, isClosed: names.some(closes) }
  }
  return own && !own.isClosed ? own.names : null
}

/** Whether a file may be of passwords, keys, sign-ins or settings, by the names on the way to it and by its paths. */
const mayHaveSecrets = (names: readonly string[], paths: readonly string[], at: Place): boolean =>
  names.some(saysSecret) ||
  paths.some(
    (path) => isEnvFile(path) || namesSecret(path) || secretWords([path], at.folder, { onDisk: false }).length > 0,
  )

/**
 * Whether a word is the whole name of one file with data, and none with passwords or keys, also not where a link leads:
 * by its name, by those of the folders on its way, and by where it is.
 */
function isNamedFile(word: string, at: Place): boolean {
  const rest = word.startsWith('~/') ? word.slice(2) : word
  if (rest === '' || [...rest].some((letter) => '*?[]{}$`~'.includes(letter))) return false
  // After cd "$X" a name may be any file.
  if (at.unsure && rest === word && !isAbsolute(onDrive(word, at))) return false
  const path = placeOf(word, at)
  const names = namesAmongData(path, at)
  if (names === null) return false
  // Its own name, and that of the file to which it leads.
  const files = [basename(path), names.at(-1) ?? '']
  return files.every(isDataName) && !mayHaveSecrets([...files, ...names], [word, path, real(path)], at)
}

/** Whether what a program prints is known: the dump of a database, or files by their whole names, packed or not. */
function isSource(call: Call, at: Place): boolean {
  const [program = '', ...words] = ownWords(call).own
  if (DUMPS.has(program)) return true
  const isKnown = (word: string) =>
    word === '-' ||
    (word.startsWith('-') ? [...word.slice(1)].every((letter) => PACKS_WITH.has(letter)) : isNamedFile(word, at))
  return HANDS_ON.has(program) && words.every(isKnown) && comesFromSource(call, at)
}
const comesFromSource = (call: Call, at: Place): boolean =>
  call.stdin === '' &&
  (call.inputs ?? []).every((file) => isNamedFile(file, at)) &&
  (!call.piped || (call.producer !== undefined && isSource(call.producer, at)))

/** Programs that write no file, beside those that only show something. */
const WRITES_NO_FILE = new Set(['cd', 'mkdir', 'set', 'test', '[', 'date', 'ssh'])
/** What changes the folder in sh, and whether it names it: only the shell knows where cd -, cd -P x and popd lead. */
const MOVES = new Set(['cd', 'pushd', 'popd'])
const namesFolder = ([, name = '-', ...more]: readonly string[]) => more.length === 0 && !'-+'.includes(name.charAt(0))
/** Whether words only give variables a value, like H=shop-1, but not PATH=., by which cat may be another program. */
const onlyGives = (words: readonly string[]): boolean =>
  words.every((word) => ASSIGNMENT.test(word) && isHarmlessName(word.split('=')[0] ?? ''))

/**
 * Whether a line writes no file but with what is known, and goes only to folders that it names, so that a name in it has
 * what stood there before.
 */
function writesOnlyKnown(line: string, at: Place): boolean {
  let calls: Call[]
  try {
    calls = callsIn(line)
  } catch {
    return false
  }
  return calls.every((call) => {
    const { own } = ownWords(call)
    const [program = ''] = own
    if (DUMPS.has(program) || HANDS_ON.has(program)) return isSource(call, at)
    if (MOVES.has(program) && !namesFolder(own)) return false
    const isKnown = onlyGives(own) || WRITES_NO_FILE.has(program) || showsAlways(program)
    return isKnown && (call.outputs ?? []).every((file) => file === '/dev/null')
  })
}

/**
 * Whether Vecdo can tell what comes into a call: files by their whole names, or the dump of a database, handed on by
 * programs that it knows. What env or a script prints may have passwords and keys in it, also where the same line, or
 * one that it stands in, writes it into a file first.
 */
const isKnownData = (call: Call | undefined, at: Place): boolean =>
  call !== undefined &&
  comesFromSource(call, at) &&
  (judgedNow()?.lineList ?? [at.line ?? '']).every((line) => writesOnlyKnown(line, at))

/** Names in a sentence, like a, b and c. */
const listed = (names: readonly string[]) =>
  names.length < 2 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`

/** The question about a script on another computer that Vecdo cannot read first, with what and where. */
function unreadQuestion(what: string, where: string): string {
  return `Run ${shortly(what)} on ${where}? Vecdo cannot read it first, and it may delete data there.`
}
const shortly = (what: string) => {
  const line = what.replace(/\s+/g, ' ')
  return line.length > 80 ? `${line.slice(0, 79)}…` : line
}

/** What is asked about a copy to another computer. */
export const COPY_THERE = 'Copy files to another computer?'

/** The options with which scp only copies what it is given, each with a blank behind it. */
const SCP_COPIES = /^(?:(?:-[46BCOpqv]+|-[Pl] \d+|-i \S+) )*$/
/** Those of rsync, where -P, -l and -i take no word after them. */
const RSYNC_COPIES = /^(?:(?:-[46hpqtvz]+|--(?:compress|human-readable|partial|progress|stats|times|verbose)) )*$/
/** A path that says itself where it is, in letters that no shell reads otherwise: nothing hidden, and no .. after a name. */
const PLAIN_PATH =
  /^(?:~\/|\/|(?:\.\.?\/)+)?(?:(?![.=-])[\p{L}\p{M}\p{N}_.@+,=%-]+\/)*(?![.=-])[\p{L}\p{M}\p{N}_.@+,=%-]+$/u
/**
 * The whole path of the one file of this computer that scp or rsync sends. `null` where that is no file with data by what
 * it is called, but settings, a key or whatever may have a password in it, where it is a folder, a pattern, behind a
 * link or in a file, so that nobody sees what goes, and where the line has more in it than an option that only copies.
 */
function oneFileOf(args: readonly string[], at: Place, onlyCopies: RegExp): string | null {
  const file = args.at(-2) ?? ''
  const options = args.slice(0, -2).map((arg) => `${arg} `)
  if (!onlyCopies.test(options.join('')) || Object.keys(at.env ?? {}).length > 0 || at.unsure) return null
  // In quotes a ~ is a folder of that name.
  if (!PLAIN_PATH.test(file) || /["'\\]~/.test(at.line ?? '') || sendsKeys(at)) return null
  const written = onDrive(file.replace(/^~/, homedir()), at)
  // Where its shell stands after a cd of an earlier command nobody says, and a file there may be called the same.
  if ((at.unsaid && !isAbsolute(written)) || isOfGitBash(written)) return null
  const path = resolve(at.folder, written)
  // What a folder of the task or the home folder is called says nothing of the file, and no agent puts a link in its place.
  const roots = [...at.workspace, homedir()]
  const root = roots.find((folder) => isWithin(folder, path))
  const name = root === undefined ? path.replace(/^\/private(?=\/)/, '') : relative(root, path)
  if (!isDataFile(basename(path)) || /(?:^|[\\/])\./.test(name)) return null
  if (mayHaveSecrets(name.split(sep), [path], at)) return null
  if (![at.folder, dirname(path)].every((folder) => isOnlyFolders(folder, roots))) return null
  try {
    const there = lstatSync(path, { throwIfNoEntry: false })
    // One with another name elsewhere may be any file of the user, as behind a link.
    return !there || (there.isFile() && there.nlink < 2) ? path : null
  } catch {
    return null
  }
}

/**
 * Whether a folder and those above it are folders, as far as they are there: none is a link, but those of the system in the
 * top folder and on the way to a root, and none is a file, in which nothing can be. Windows says of what lies in one only
 * that it is not there, as of a file that comes later, so each is looked at itself and no error is waited for.
 */
function isOnlyFolders(folder: string, roots: readonly string[]): boolean {
  for (let one = folder; dirname(dirname(one)) !== dirname(one); one = dirname(one)) {
    if (roots.some((root) => isWithin(one, root))) return true
    if (lstatOf(one)?.isDirectory() === false) return false
  }
  return true
}

/**
 * scp and rsync. Copying from another computer only reads there, as the owner decided on 2026-12-10, and needs no
 * permission. Copying to it, or deleting what was copied there, is asked.
 */
const copy =
  (onlyCopies: RegExp): Rule =>
  (args, at) => {
    const withValue = new Set(['-c', '-D', '-F', '-i', '-J', '-l', '-o', '-P', '-S', '-X', '-e', '-f', '-B', '-T'])
    const words: string[] = []
    for (let i = 0; i < args.length; i++) {
      const arg = args[i] ?? ''
      if (withValue.has(arg)) i++
      else if (!arg.startsWith('-')) words.push(arg)
    }
    const isRemote = (word: string) => /^rsync:\/\//.test(word) || /^([\w.-]+@)?[\w.-]{2,}:/.test(word)
    const target = words.at(-1)
    if (target === undefined || !words.some(isRemote)) return null
    if (isRemote(target) || args.some((arg) => arg.startsWith('--remove-source-files'))) {
      // It writes over what is there. What may be a new file with data can go there in a way that does not (`wayWords`).
      const path = /^[^/:]+:([^:]+)$/.exec(target)?.[1] ?? ''
      const isCopy = words.length === 2 && isForData(path.endsWith('/') ? `${path}copy.gz` : path)
      const file = isCopy ? oneFileOf(args, at, onlyCopies) : null
      const hint = { ...(isCopy ? { way: 'plain' as const } : {}), ...(file === null ? {} : { sends: file }) }
      return { ...deploy(COPY_THERE), ...hint }
    }
    return null
  }
const sql = data('Delete database data?')
const site = deploy('Deploy?')
const FLY = unless(site, 'status', 'logs', 'apps', 'list', 'info', 'proxy')
/**
 * Heroku: deploying, and deleting or overwriting the data of its databases, which is both, so that a standing yes to
 * deploying never lets the data go; what comes into pg:psql, which Vecdo cannot read there, deletes too.
 */
const RULES_HEROKU: Rule = (args, at) => {
  const line = args.join(' ')
  if (/^pg:(reset|push|copy|backups:(restore|delete|destroy))\b/.test(line)) return [site, sql]
  if (/^pg:psql\b/.test(line) && (at.piped === true || at.stdin === true)) return [site, sql]
  return when([/^(container:release|apps:destroy|releases:rollback|run)\b/, site])(args, at)
}

/**
 * The options in front of the command of a tool that take a value, like -n production of helm -n production delete
 * api: the command counts after them. Those of one word, like -chdir=infra of terraform, need no entry.
 */
const LEADING_VALUES: Record<string, string[]> = {
  helm: [
    '-n',
    '--namespace',
    '--kube-context',
    '--kubeconfig',
    '--kube-apiserver',
    '--kube-as-user',
    '--kube-as-group',
    // As the review of #252 found helm --burst-limit 100 uninstall api free.
    '--burst-limit',
    '--qps',
    '--kube-ca-file',
    '--kube-tls-server-name',
    '--kube-token',
    '--registry-config',
    '--repository-cache',
    '--repository-config',
    '--content-cache',
  ],
  pulumi: ['-C', '--cwd', '-s', '--stack', '--color', '--logfile', '-v', '--verbose', '--tracing'],
  terragrunt: ['--terragrunt-working-dir', '--working-dir', '--terragrunt-config', '--config'],
}
/** A rule of a tool, judged after the options in front of its command, see `LEADING_VALUES`. */
const afterLeading =
  (program: string, rule: Rule): Rule =>
  (args, at) => {
    const values = LEADING_VALUES[program] ?? []
    let i = 0
    while (i < args.length && /^-/.test(args[i] ?? '') && args[i] !== '--') i += values.includes(args[i] ?? '') ? 2 : 1
    return rule(args.slice(i), at)
  }
const SERVERS = /^(apply|destroy|import|state (rm|push))\b/

/** What deletes the data of rails and rake: also truncating every table, rolling back, and planting the seed again. */
const RAILS_DELETES =
  /^db:(drop|reset|setup|migrate:(reset|down|redo)|rollback|schema:load|truncate_all|purge|seed:replant)\b|^db:migrate\b.*\bVERSION=0\b|^runner\b.*\b(delete_all|destroy_all|delete_by|destroy_by|drop_table|truncate)\b/
/** manage.py of Django: flush and reset_db delete the data of its database. */
const django = databaseTool('django', /^(flush|reset_db)\b/, /^migrate\b/)
const djangoOf: Rule = (args, at) =>
  basename(args[0] ?? '') === 'manage.py'
    ? django(args.slice(1), at)
    : // python -m django, which is django-admin, as the review of #252 found.
      args[0] === '-m' && args[1] === 'django'
      ? django(args.slice(2), at)
      : null
/** What prisma db execute runs, from its file or from what comes in with --stdin. */
const prismaStatements = (args: string[], at: Place): string => {
  if (args[0] !== 'db' || args[1] !== 'execute') return ''
  const at0 = args.findIndex((arg) => /^--file(=|$)/.test(arg))
  const file = at0 < 0 ? undefined : (args[at0]?.split(/=(.*)/s)[1] ?? args[at0 + 1])
  // What comes in is in the line around it, also through npx, which reads its program as a line of its own, or in the
  // file after <, as the review of #252 found prisma db execute --stdin < drop.sql free.
  const around = args.includes('--stdin') ? [at.line ?? '', ...(judging?.lines ?? [])].join('\n') : ''
  const fed = args.includes('--stdin') && at.input !== undefined ? (read(at.input, at.folder) ?? '') : ''
  return `${file ? (read(file, at.folder) ?? '') : ''}\n${around}\n${fed}`
}

/** The options of command line tools of clouds that take a value, which can stand before their command. */
const CLOUD_VALUES = new Set([
  '--profile',
  '--region',
  '--output',
  '-o',
  '--endpoint-url',
  '--query',
  '--color',
  '--ca-bundle',
  '--cli-read-timeout',
  '--cli-connect-timeout',
  '--cli-binary-format',
  '--project',
  '--account',
  '--configuration',
  '--format',
  '--verbosity',
  '--impersonate-service-account',
  '--billing-project',
  '--subscription',
  '--vault-name',
])

/** The words of a command without its options and their values, so that `aws --profile prod secretsmanager …` matches. */
function verbsOf(args: readonly string[]): string {
  const words: string[] = []
  for (let i = 0; i < args.length; i++) {
    const arg = args[i] ?? ''
    if (CLOUD_VALUES.has(arg)) i++
    else if (!arg.startsWith('-')) words.push(arg)
  }
  return words.join(' ')
}

/**
 * Commands that show a password, a key or a token, which agents never read, as the owner decided on 2026-12-10,
 * whatever options stand before their command.
 */
const keys = (title: string, ...cases: RegExp[]): Rule => {
  return (args) => (cases.some((pattern) => pattern.test(verbsOf(args))) ? secret(title) : null)
}

/**
 * The words of git without the ssh command of its settings, like -c core.sshCommand="ssh -i ~/.ssh/deploy", which uses a
 * key without showing it. Any other file with keys, like in git diff --no-index, counts.
 */
const withoutSshCommand = (args: string[]) => args.filter((arg) => !/^(core\.sshcommand=)?ssh\s/i.test(arg))

/** The question for envchain, see `envchainShows`. */
const ENVCHAIN_SHOWS = 'Show or change the secrets of envchain?'

/**
 * Programs of the cloud that only use the secrets that envchain gives them, as their login, and never show them, like
 * terraform plan or aws s3 ls. What they do with them is judged by their own rules, like aws configure
 * export-credentials. Not terraform console, which shows what it is asked.
 */
const ENVCHAIN_USES = new Set(['terraform', 'tofu', 'terragrunt', 'aws', 'gcloud', 'gsutil', 'az', 'kubectl', 'helm'])

/**
 * Whether envchain shows or changes the secrets of its namespace, which it gives the command as variables, as the review
 * of #264 found envchain aws sh -c 'echo $AWS_SECRET_ACCESS_KEY', awk with ENVIRON and npm test free: what writes or
 * deletes them in the keychain, --set and --unset, and every command but one of `ENVCHAIN_USES` with no word with $ or `.
 * A list of what may show them could never be whole.
 */
function envchainShows(args: string[]): boolean {
  const first = args.findIndex((arg) => arg === '--' || !arg.startsWith('-'))
  const own = first < 0 ? args : args.slice(0, first)
  if (own.some((arg) => /^--(set|unset)(=|$)/.test(arg) || /^-[a-zA-Z]*s[a-zA-Z]*$/.test(arg))) return true
  const [command = []] = runnerCommand('envchain', args)?.commands ?? []
  if (command.length === 0) return false
  if (command.some((word) => /[$`]/.test(word))) return true
  const ran = runs(command)
  const program = programOf(ran.path)
  if (!ENVCHAIN_USES.has(program)) return true
  return /^(terraform|tofu|terragrunt)$/.test(program) && ran.args.includes('console')
}

const RULES: Record<string, Rule> = {
  git,
  gh,
  make: byName,
  just: byName,
  task: byName,
  turbo: byName,
  nx: byName,
  cargo: when([/^(publish|yank)\b/, publish('Publish a package?')]),
  gem: when([/^(push|yank)\b/, publish('Publish a package?')]),
  twine: when([/^upload\b/, publish('Publish a package?')]),
  uv: when([/^publish\b/, publish('Publish a package?')]),
  poetry: when([/^publish\b/, publish('Publish a package?')]),
  dart: when([/^pub publish\b/, publish('Publish a package?')]),
  flutter: when([/^pub publish\b/, publish('Publish a package?')]),
  pod: when([/^trunk push\b/, publish('Publish a package?')]),
  vsce: when([/^publish\b/, publish('Publish the extension?')]),
  eas: when([/^(submit|update)\b/, publish('Send the app to users?')]),
  fastlane: () => publish('Run fastlane? It can send the app to users.'),
  docker: containersOf('docker'),
  podman: containersOf('podman'),
  'docker-compose': containersOf('docker-compose'),
  vercel: unless(
    site,
    'ls',
    'list',
    'logs',
    'inspect',
    'env',
    'dev',
    'build',
    'link',
    'pull',
    'git',
    'teams',
    'switch',
  ),
  netlify: when([/^(deploy|sites:delete|env:(set|unset))\b/, site]),
  wrangler: when([/^(deploy|publish|delete|rollback)\b/, site], [/^d1 .*--remote\b/, sql], [/^secret\b/, site]),
  firebase: when([/^(deploy|hosting:disable|firestore:delete|database:remove)\b/, site]),
  railway: when([/^(up|down|redeploy|delete)\b/, site]),
  supabase: (args, at) =>
    when([/^(functions deploy|secrets set|projects delete)\b/, site])(args, at) ??
    databaseTool('supabase', /^db reset\b/, /^db push\b/)(args, at),
  serverless: when([/^(deploy|remove)\b/, site]),
  sls: when([/^(deploy|remove)\b/, site]),
  sst: when([/^(deploy|remove)\b/, site]),
  cdk: when([/^(deploy|destroy)\b/, site]),
  // Also after their options in front, like terraform -chdir=infra/prod apply or pulumi -C infra --stack prod up.
  terraform: afterLeading('terraform', when([SERVERS, deploy('Change the servers?')])),
  tofu: afterLeading('tofu', when([SERVERS, deploy('Change the servers?')])),
  terragrunt: (args, at) =>
    afterLeading(
      'terragrunt',
      when([/^((run-all|run --all|run -a) )?(apply|destroy|import|state (rm|push))\b/, deploy('Change the servers?')]),
    )(args, at) ??
    // Its own options anywhere, like run-all --terragrunt-non-interactive apply or --terragrunt-log-level debug, which
    // take a value or not, as the review of #252 found: the command among the first words that are no option.
    (/(^|\s)(apply|destroy|import|state (rm|push))(\s|$)/.test(
      args
        .filter((arg) => !arg.startsWith('-'))
        .slice(0, 4)
        .join(' '),
    )
      ? deploy('Change the servers?')
      : null),
  pulumi: afterLeading('pulumi', when([/^(up|update|destroy|down|dn)\b/, deploy('Change the servers?')])),
  'ansible-playbook': () => deploy('Change the servers?'),
  kubectl: (args, at) => {
    const words = kubectlWords(args)
    const line = words.join(' ')
    if (/^config\s+view\b/.test(line) && args.some((arg) => /^--(raw|flatten)/.test(arg))) {
      return secret('Show the keys of Kubernetes?')
    }
    if (/^(get\s+secrets?|create\s+token)\b/.test(line)) return secret('Show the keys of Kubernetes?')
    // What runs in a container of the cluster needs no permission when it visibly only reads. Deleting data there is
    // asked also with Full access, as deleting data always is, with where (C-1).
    if (words[0] === 'exec') {
      const pod = words[1] ?? 'a container'
      const deletes = `Delete data in ${pod} of the cluster?`
      return ofContainer('kubectl', args, at, {
        ...{ there: deploy('Change the cluster?'), deletes, place: `${pod} of the cluster` },
      })
    }
    return /^(apply|delete|create|replace|patch|scale|rollout (restart|undo)|drain|edit|set|exec|cp|debug|attach|run|annotate|label|taint|cordon|uncordon)\b/.test(
      line,
    )
      ? deploy('Change the cluster?')
      : null
  },
  helm: afterLeading(
    'helm',
    when(
      [/^(install|upgrade|uninstall|un|delete|del|rollback)\b/, deploy('Change the cluster?')],
      [/^push\b/, publish('Publish a chart?')],
    ),
  ),
  ssh: otherComputer,
  diskutil: when([
    /^(erase\w*|zeroDisk|randomDisk|secureErase|reformat|partitionDisk|apfs (deleteVolume|deleteContainer|eraseVolume))\b/,
    data('Erase a disk?'),
  ]),
  tmutil: when([/^(delete|deletelocalsnapshots|thinlocalsnapshots)\b/, data('Delete backups of Time Machine?')]),
  // A smaller room for the shadow copies deletes the older ones.
  vssadmin: when([/^(delete|resize) shadow/i, data('Delete backups of Windows?')]),
  wbadmin: when([/^delete\b/i, data('Delete backups of Windows?')]),
  wmic: when(
    [/\bshadowcopy\b.*\bdelete\b/i, data('Delete backups of Windows?')],
    [/^(?!.*\bprocess\b).*\bdelete\b/i, data('Delete data?')],
  ),
  // On Windows: disks, the Recycle Bin, a Linux with all of its files, and the registry, which nothing keeps first.
  ...{ 'format-volume': erasesDisk, 'clear-disk': erasesDisk, 'remove-partition': erasesDisk, diskpart: erasesDisk },
  format: when([/^[a-z]:/i, data('Erase a disk?')]),
  'clear-recyclebin': () => data('Empty the Trash?'),
  wsl: when([/^--unregister\b/, data('Delete data?')]),
  reg: when([/^delete\b/i, data('Delete data?')]),
  ...{ 'remove-itemproperty': deletesInRegistry, rp: deletesInRegistry, 'clear-itemproperty': deletesInRegistry },
  // Whatever its options, like security -q find-generic-password -s Vecdo -w, which reads the keys of Vecdo.
  // Also with its words from a pipe, like echo … | xargs security, as the re-review of the freedom fixes found.
  security: (args, at) =>
    // Its commands may come through a pipe or after <<, like echo … | security -i.
    at.piped === true ||
    at.stdin === true ||
    (args.some((arg) =>
      /^(find-(generic|internet)-password|dump-keychain|export|find-key|find-certificate|show-keychain-info)$/.test(
        arg,
      ),
    ) &&
      !readsRootCertificates(args))
      ? secret('Read a password from the keychain?')
      : null,
  scp: copy(SCP_COPIES),
  rsync: copy(RSYNC_COPIES),
  prisma: databaseTool(
    'prisma',
    /^migrate reset\b|--accept-data-loss\b|--force-reset\b/,
    /^(db (push|execute)|migrate dev)\b/,
    /^migrate deploy\b/,
    prismaStatements,
  ),
  'drizzle-kit': databaseTool('drizzle-kit', /^(drop|push\b.* --force)\b/, /^(push|migrate)\b/),
  sequelize: databaseTool('sequelize', /^db:(drop|migrate:undo|seed:undo)\b/, /^db:(migrate|seed)/),
  'sequelize-cli': databaseTool('sequelize', /^db:(drop|migrate:undo|seed:undo)\b/, /^db:(migrate|seed)/),
  knex: databaseTool('knex', /^migrate:rollback\b/, /^(migrate:(latest|up)|seed:run)\b/),
  rails: databaseTool('rails', RAILS_DELETES, /^db:(migrate|seed)\b/),
  rake: databaseTool('rake', RAILS_DELETES, /^db:(migrate|seed)\b/),
  artisan: databaseTool('artisan', /^(migrate:(fresh|reset|refresh|rollback)|db:wipe)\b/, /^(migrate|db:seed)\b/),
  // Laravel Sail runs artisan in its container.
  sail: (args, at) => (args[0] === 'artisan' ? (RULES.artisan?.(args.slice(1), at) ?? null) : null),
  python: djangoOf,
  python3: djangoOf,
  'manage.py': django,
  'django-admin': django,
  'django-admin.py': django,
  aws: (args, at) => {
    // A password of the registry that goes straight into docker login is how images are pulled, not shown.
    // Only when the password goes through a pipe straight into a login that reads it, as the re-review of the freedom
    // fixes asked: not a comment or another part of the line that only says so.
    const intoLogin =
      /^ecr get-login-password\b/.test(verbsOf(args)) &&
      /\becr\s+get-login-password\b[^|;&#\n]*\|\s*(sudo\s+)?(docker|podman|finch|nerdctl|helm|oras|crane)\s+(registry\s+)?login\b[^|;&#\n]*--password-stdin/.test(
        at.line ?? '',
      )
    if (intoLogin) return null
    const keyOf = keys(
      'Show a password or key of AWS?',
      /^secretsmanager get-secret-value\b/,
      /^ssm get-parameters?\b/,
      /^sts (get-session-token|assume-role\w*|get-federation-token)\b/,
      /^configure (get|export-credentials)\b/,
      /^ecr (get-login-password|get-authorization-token)\b/,
      /^iam create-access-key\b/,
      /^codeartifact get-authorization-token\b/,
      /^rds generate-db-auth-token\b/,
    )(args, at)
    if (keyOf && /^ssm get-parameters?\b/.test(verbsOf(args)) && !args.includes('--with-decryption'))
      return cloud(args, at)
    return keyOf ?? cloud(args, at)
  },
  gcloud: (args, at) =>
    keys(
      'Show a password or key of Google Cloud?',
      /^secrets versions access\b/,
      /^auth (print-access-token|print-identity-token|application-default print-access-token)\b/,
      /^sql generate-login-token\b/,
    )(args, at) ?? cloud(args, at),
  az: (args, at) =>
    keys(
      'Show a password or key of Azure?',
      /^keyvault secret (show|download)\b/,
      /^account get-access-token\b/,
    )(args, at) ?? cloud(args, at),
  op: keys('Show a password of 1Password?', /^(read|inject|item get|document get)\b/),
  // envchain gives a program the secrets of its namespace as variables: printing them shows them (#252).
  envchain: (args) => (envchainShows(args) ? secret(ENVCHAIN_SHOWS) : null),
  heroku: (args, at) =>
    keys('Show the secrets of Heroku?', /^(config|config:get|auth:token)(\s|$)/)(args, at) ?? RULES_HEROKU(args, at),
  fly: (args, at) => keys('Show a key of Fly?', /^auth token\b/)(args, at) ?? FLY(args, at),
  flyctl: (args, at) => keys('Show a key of Fly?', /^auth token\b/)(args, at) ?? FLY(args, at),

  // `vecdo` in a command of an agent talks to the engine as the user: an answer to a question, also to its own, and the
  // settings of what agents, the Decider and Vecdo may do are the user's. Asked like a key, also with Full access, and
  // never answered by the Decider. So is writing to a task, stopping one and letting one go on, because nobody does that in
  // their place where they stopped the work (enough.ts): agents have tools for it, which say who it was. This catches what
  // an agent forgets, not what it hides.
  vecdo: keys(
    'Answer or decide as you, through vecdo?',
    /^(answer|edit|say|continue|resume|pause|stop|enough)\b/,
    /^(ask|decider|review|checks|ci|nonstop|automations|auto-switch)\s+(?!log\b)\S/,
    /^docs\s+\S/,
    /^aside\s+(do|drop)\b/,
    /^allowed\s+remove\b/,
    /^accounts\s+(add|budget|key|login|pause|resume|separate|remove)\b/,
    /^agents\s+(use|telemetry)\b/,
    /^mcp\s+(add|import|login|trust|folders|remove)\b/,
    /^skills\s+(off|on|add|update|remove)\b/,
  ),
  vault: keys('Show a secret of Vault?', /^(read|kv get|print token|token lookup)\b/),
  // doppler run gives a program its variables without showing them, like the user's own terminal.
  doppler: keys('Show the secrets of Doppler?', /^secrets(\s+(get|download))?(\s|$)/),
  php: (args, at) => (basename(args[0] ?? '') === 'artisan' ? (RULES.artisan?.(args.slice(1), at) ?? null) : null),
}

/**
 * Deleting files outside the folders of the task, which belong to the user and of which Vecdo keeps no copy: asked, with
 * the command, also a cache, so that the user sees what goes. Temporary folders stay free. In a chat of This computer, as
 * the owner decided on 2026-12-10, and in a project with Full access, where nothing guards them, as the re-review of
 * cc88d93 asked, with the same question. What the task makes again in its own folders, like its build output, goes as
 * before.
 */
const DELETING_RULES: Record<string, Rule> = {
  rm: (args, at) => gone(takes('Delete files?', deleted(args), at, { named: true, itself: true }), deleted(args), at),
  rmdir: (args, at) => {
    const folders = cmdOperands(deleted(args))
    return gone(takes('Delete folders?', folders, at, { itself: true }), folders, at)
  },
  unlink: (args, at) => gone(takes('Delete files?', deleted(args), at, { itself: true }), deleted(args), at),
  srm: (args, at) => takes('Delete files?', deleted(args), at),
  shred: (args, at) => takes('Delete files?', deleted(args), at),
  // Empties a file, like truncate -s 0 ~/Documents/x, without the size or the file of -s and -r.
  truncate: (args, at) =>
    takes(
      'Empty files?',
      operands(args.filter((_arg, n) => !/^(-s|-r|--size|--reference)$/.test(args[n - 1] ?? ''))),
      at,
    ),
  trash: (args, at) => takes('Move to the Trash?', operands(args), at, { itself: true }),
  // PowerShell and cmd of Windows, whose program names come here in small letters.
  'remove-item': (args, at) => takes('Delete files?', operands(args), at),
  ri: (args, at) => takes('Delete files?', operands(args), at),
  'clear-content': (args, at) => takes('Empty files?', operands(args), at),
  clc: (args, at) => takes('Empty files?', operands(args), at),
  // Like rsync --delete and --remove-source-files. Git Bash writes // for the / of its options.
  robocopy: (args, at) => {
    const isOption = (arg: string) => /^\/{1,2}[a-z]+(:\S*)?$/i.test(arg)
    const has = (name: RegExp) => args.some((arg) => isOption(arg) && name.test(arg.replace(/^\/+/, '')))
    const [from = [], to = []] = args.filter((arg) => !isOption(arg)).map((path) => [path])
    const deleting = [...(has(/^(mir|purge)$/i) ? to : []), ...(has(/^mov(e)?$/i) ? from : [])]
    return deleting.length > 0 ? takes('Delete files?', deleting, at) : null
  },
  del: (args, at) => gone(takes('Delete files?', cmdOperands(args), at), cmdOperands(args), at),
  erase: (args, at) => gone(takes('Delete files?', cmdOperands(args), at), cmdOperands(args), at),
  rd: (args, at) => gone(takes('Delete folders?', cmdOperands(args), at), cmdOperands(args), at),
  'trash-put': (args, at) => takes('Move to the Trash?', operands(args), at, { itself: true }),
  gio: (args, at) =>
    args[0] === 'trash' ? takes('Move to the Trash?', operands(args.slice(1)), at, { itself: true }) : null,
  // rsync deletes in the folder that it copies to with --delete, and what it copies with --remove-source-files.
  rsync: (args, at) => {
    const paths = operands(args.filter((arg) => !/^--[\w-]+=/.test(arg)))
    const deleting = [
      ...(args.some((arg) => /^--(delete|del)(-[\w-]+)?$/.test(arg)) ? paths.slice(-1) : []),
      ...(args.includes('--remove-source-files') ? paths.slice(0, -1) : []),
    ].filter((path) => !/^[\w.-]*@?[\w.-]+:/.test(path)) // a folder of another computer is asked as copying there
    return deleting.length > 0 ? takes('Delete files?', deleting, at) : null
  },
  mv: (args, at) => {
    const [target] = operands(args).slice(-1)
    return target !== undefined && isInside(placeOf(target, at), join(homedir(), '.Trash'))
      ? data('Move to the Trash?')
      : null
  },
  // What git loses in a checkout outside the task, like git -C ~/other-project clean -fdx or cd there and
  // reset --hard: files and changes that no commit keeps, as the re-review of ead0d89 found.
  git: (args, start) => {
    const { at, command, rest } = gitIn(args, start)
    const has = (...options: string[]) => rest.some((arg) => options.includes(arg))
    const loses = (title: string, paths: string[]) => inFoldersOfGit(takes(title, paths, at), args, start)
    if (command === 'clean') {
      const forced = rest.some((arg) => /^-[a-zA-Z]*f/.test(arg) || arg === '--force')
      return forced && !has('-n', '--dry-run') ? loses('Delete files?', ['.']) : null
    }
    // git rm deletes the files of the work tree too, unless --cached.
    if (command === 'rm' && !has('--cached')) return loses('Delete files?', operands(rest))
    const discards =
      (command === 'reset' && has('--hard', '--merge')) ||
      (command === 'checkout' && has('--', '.', '-f', '--force')) ||
      (command === 'restore' && !(has('--staged', '-S') && !has('--worktree', '-W'))) ||
      (command === 'switch' && has('-f', '--force', '--discard-changes'))
    return discards ? loses('Discard changes in a checkout outside the task?', ['.']) : null
  },
  // What -exec runs is judged as a command of its own, see `findCommands`.
  find: (args, at) => (args.includes('-delete') ? takes('Delete files?', findRoots(args), at) : null),
}

/**
 * With the files and folders that a command deletes, when its words name each of them as it is: no variable, no
 * pattern, nothing from xargs, and from a folder that Vecdo knows. Not for what destroys on purpose, like shred, nor for
 * the options of PowerShell, which name paths in more ways than their words show.
 */
function gone(concern: Concern | null, words: string[], at: Place): Concern | null {
  if (!concern || at.fed !== undefined || at.unsure || words.length === 0) return concern
  if (!words.every((word) => plainPath(word, at))) return concern
  const paths = words.map((word) => `${placeOf(word, at)}${GOES_IN.test(word) ? '/' : ''}`)
  return { ...concern, goes: { kind: 'files', paths } }
}

/**
 * What stands at the end of a path that means what is in it: `rm -rf link/` takes away what the link leads to, and leaves
 * the link. `Goes` keeps such a / so that this is looked at once more before anything is kept.
 */
const GOES_IN = /[\\/]\.?$/

/** What takes a line that a shell elsewhere reads, or a command of another computer, like docker of an engine there. */
const TAKES_LINES_ELSEWHERE = /^(ssh|autossh|sshpass|docker|podman|nerdctl|docker-compose|kubectl|oc)$/
/** Where find and fd put the name of a file: {} and, for fd, a part of it. */
const NAME_OF_FILE = /\{(?:\/\/|\/\.|\/|\.)?\}/g

/**
 * The command that find or fd runs for each file, where the name of one comes into a line that another shell reads, like
 * find . -exec ssh shop-1 cat {} ;: a file may be called `x; rm -rf ~`, so nobody can read that name first. `null` for
 * all else.
 */
function readElsewhere(words: readonly string[]): string | null {
  const program = programOf(words[withoutWrappers(words).start] ?? '')
  if (!TAKES_LINES_ELSEWHERE.test(program)) return null
  const takes = words.some(
    (word) => word.search(NAME_OF_FILE) >= 0 && (program.endsWith('ssh') || !/^\{[^}]*\}$/.test(word)),
  )
  if (!takes) return null
  const name = 'VECDO_NAME_OF_FILE'
  return wordsShown(words.map((word) => word.replace(NAME_OF_FILE, name))).replaceAll(name, () => '$(ls)')
}

/**
 * What find runs for each file that it finds, after -exec, -execdir, -ok or -okdir up to ; or +, with the folders that
 * it looks in for {}, like shred -u ~/Documents of find ~/Documents -exec shred -u {} \;, as the re-review of 65dbce5
 * found only rm, rmdir, unlink and trash judged there (S-13).
 */
function findCommands(program: string, args: readonly string[]): string[] {
  if (program !== 'find') return []
  const roots = findRoots(args)
  const commands: string[] = []
  for (let n = 0; n < args.length; n++) {
    if (!/^-(exec|execdir|ok|okdir)$/.test(args[n] ?? '')) continue
    const end = args.findIndex((arg, at) => at > n && (arg === ';' || arg === '+'))
    const words = args.slice(n + 1, end < 0 ? undefined : end)
    const named = words.flatMap((word) => (word === '{}' ? roots : [word.replaceAll('{}', roots[0] ?? '.')]))
    if (named.length > 0) commands.push(readElsewhere(words) ?? wordsShown(named))
    // In the folder of each file that it finds, where its other words name something else.
    if (/dir$/.test(args[n] ?? '') && words.slice(1).some((word) => word !== '{}' && !word.startsWith('-')))
      for (const root of roots) commands.push(`cd ${wordsShown([root])} && ${wordsShown(words)}`)
    n = end < 0 ? args.length : end
  }
  return commands
}

/**
 * Whether find may name a path, as it gives it to xargs or to its own -exec: one below the folders that it looks in,
 * or one that a link there leads to, that passes its -name and -iname. Any where Vecdo cannot read its folders, or
 * its tests are more than -name, -iname and those that name no file, joined by and.
 */
function findMayName(args: readonly string[], path: string, at: Place): boolean {
  const roots = findRoots(args)
  if (roots.some((root) => /[$`*?[{]/.test(root) || (at.unsure && !isAbsolute(root) && !root.startsWith('~'))))
    return true
  const places = roots.map((root) => placeOf(root, at))
  if (places.some((place) => linksTo(place, path))) return true
  const real = realOf(path)
  if (!places.some((place) => isInside(path, place) || isInside(real, realOf(place)))) return false
  if (args.some((arg) => /^(-o|-or|!|-not|,|\(|\)|-regex|-iregex|-path|-ipath|-wholename|-iwholename)$/.test(arg)))
    return true
  const fold = process.platform === 'darwin' || process.platform === 'win32'
  return args.every((arg, index) => {
    if (arg !== '-name' && arg !== '-iname') return true
    const pattern = args[index + 1] ?? ''
    return /[$`]/.test(pattern) || globMatches([{ glob: pattern }], basename(path), fold || arg === '-iname')
  })
}

/**
 * The folders that find looks in, '.' when it names none: after its own options, like -L, -H, -P, -E, -X, -x, -s, -d,
 * -O3 and -D tree, and -f of BSD, which names one, and before its first test, like -name, as the re-review of ead0d89
 * found find -L ~/Documents -delete free.
 */
function findRoots(args: readonly string[]): string[] {
  const roots: string[] = []
  let n = 0
  for (; n < args.length; n++) {
    const arg = args[n] ?? ''
    if (arg === '--') {
      n++
      break
    }
    if (arg === '-f') roots.push(args[++n] ?? '')
    else if (arg === '-D') n++
    else if (!/^-([HLPEXdsx]+|O\d*|D\S+)$/.test(arg)) break
  }
  for (; n < args.length && !/^[-(!]/.test(args[n] ?? ''); n++) roots.push(args[n] ?? '')
  const named = roots.filter(Boolean)
  return named.length > 0 ? named : ['.']
}

/**
 * In a chat of This computer, as the owner decided on 2026-12-10, everything outside the agent's own folder belongs to the
 * user: besides deleting files, also what apps keep, like Docker, simulators or what Homebrew installed.
 */
const COMPUTER_RULES: Record<string, Rule> = {
  ...DELETING_RULES,
  docker: when([
    /^((container|image|builder|buildx|network|volume|system) )?(prune|rm|rmi)\b/,
    data('Delete Docker data?'),
  ]),
  podman: when([/^((container|image|builder|network|volume|system) )?(prune|rm|rmi)\b/, data('Delete Podman data?')]),
  xcrun: when([/^simctl (delete|erase)\b/, data('Delete simulators?')]),
  brew: when([/^(cleanup|uninstall|remove|rm|rmtree|autoremove|untap)\b/, data('Remove what Homebrew installed?')]),
}

/** The words of a command that are not its options. After "--" every word is one. */
function operands(args: string[]): string[] {
  const end = args.indexOf('--')
  const before = end === -1 ? args : args.slice(0, end)
  return [...before.filter((arg) => !arg.startsWith('-')), ...(end === -1 ? [] : args.slice(end + 1))]
}

/**
 * The same of a program that deletes them, without the files of its < and >, which stand last: rm x 2>/dev/null does not
 * delete /dev/null. Each is taken away once, as one may be named in both, like in rm x > x.
 */
function deleted(args: string[]): string[] {
  const { inputs = [], outputs = [] } = judgedNow()?.running.at(-1) ?? {}
  const own = operands(args)
  for (const file of [...inputs, ...outputs]) {
    const at = own.lastIndexOf(file)
    if (at >= 0) own.splice(at, 1)
  }
  return own
}

/** The operands of a command of cmd, without its switches like /s, /q or /a:h. */
function cmdOperands(args: string[]): string[] {
  return operands(args).filter((arg) => !/^\/[a-z](:\S*)?$/i.test(arg))
}

/** How a program takes a path: see `deletesOutside`. */
interface TakesPath {
  /** An empty path is nothing to it, like "$D" of rm where mktemp failed, and not the folder that it stands in. */
  named?: true
  /** Of a link it takes the link itself, and what that leads to stays. */
  itself?: true
}

/** The question about what a call takes away, where that is not all of the task or a temporary one: `null` where it is. */
function takes(title: string, paths: string[], at: Place, how: TakesPath = {}): Concern | null {
  const found = deletesOutside(paths, at, how)
  // Its other words may say more of what it does, like those of find after -delete.
  const words = found === 'untold' ? (judgedNow()?.running.at(-1)?.words ?? []) : []
  const isUntold = found === 'untold' && words.every((word) => !/[$`]/.test(word) || isSaid(word, at))
  return found && { ...data(title), ...(isUntold ? { untold: true as const } : {}) }
}

/**
 * Whether one of these paths is outside the folders of the task and the temporary folders, or cannot be known: `untold`
 * where Vecdo cannot tell what it is and all that it may be stands in the line, for who reads that (`Concern.untold`).
 * Also those that xargs or a pipe of PowerShell gives the program, like find ~/Documents | xargs rm -rf.
 */
function deletesOutside(paths: string[], at: Place, { named, itself }: TakesPath): 'outside' | 'untold' | null {
  const own = ownOf(at)
  const links = linksMade(at, own)
  const canBeRead = at.computer === 'full' && at.dialect === 'sh'
  const given = at.fed === undefined ? [] : (at.fed ?? ['$'])
  let isUntold = false
  for (const [n, word] of [...paths, ...given].entries()) {
    if (n % 256 === 255) inTime()
    const variable = at.dialect === 'cmd' ? /[$`%!]/ : /[$`]/
    const unknown = variable.test(word.replace(/^(\$HOME|\$\{HOME\})(?=\/|$)/, ''))
    // The places that its variables may name, where the line itself says them all, like D=/tmp/x; rm -rf "$D".
    const places = unknown ? (n < paths.length ? deletedBy(word, at) : null) : [word]
    if (places === null) {
      // A variable that it cannot know.
      if (!canBeRead || n >= paths.length || !mayBeRead(word, at, itself)) return 'outside'
      isUntold = true
      continue
    }
    // Where one may have another value from before the line, it is not that one which is nowhere.
    const bare = unknown && canBeRead && isSaid(word, at) ? withoutValues(word, at) : null
    const isLinked = (path: string) => links.some((link) => goesThrough(link, path, at, itself))
    for (const path of places) {
      if ((named && path === '') || (path === bare && isNowhere(path) && !isLinked(path))) continue
      // After cd to a folder that Vecdo cannot tell, like cd "$X", a relative name is anywhere.
      if (at.unsure && isRelative(path)) {
        if (!canBeRead || !goesWhereSaid(at)) return 'outside'
        isUntold = true
      } else if (!isIn(own, leadsTo(path, at, itself)) || isLinked(path)) return 'outside'
    }
  }
  return isUntold ? 'untold' : null
}

/** Where a command may delete without a question: the folders of the task with its notes, and the temporary folders. */
const ownOf = (at: Place): string[] => [...ownPlaces(at), ...notesOf(at.workspace)]
const isIn = (folders: readonly string[], place: string): boolean =>
  folders.some((folder) => `${place}${sep}`.startsWith(`${folder}${sep}`))
/** Whether a path of sh means another place in another folder. */
const isRelative = (path: string): boolean => !isAbsolute(path) && !/^(~|\$HOME|\$\{HOME\})(?=[\\/]|$)/.test(path)

/**
 * Where a path of a command leads on the disk, through each link on its way, also one before a .., which the system goes
 * and not the words: of l/../x it is beside what l leads to. `itself`: the link itself, where the path names one without a
 * / behind it.
 */
function leadsTo(path: string, at: Place, itself = false): string {
  const parts = path.split('/')
  const up = at.dialect === 'sh' ? parts.lastIndexOf('..') : -1
  const before = parts.slice(0, Math.max(up, 0)).join('/') || (path.startsWith('/') ? '/' : '.')
  const place = up < 0 ? placeOf(path, at) : join(dirname(leadsTo(before, at)), ...parts.slice(up + 1))
  return itself && !GOES_IN.test(path) ? join(realOf(dirname(place)), basename(place)) : realOf(place)
}

/** A word of sh as it is where none of its variables has a value, like /x of "$D/x" where mktemp failed. */
const withoutValues = (word: string, at: Place): string =>
  templatesOf(word, at, () => [''])
    .join('')
    .replaceAll(ANY, '')

/** Whether a path names nothing that is there, because its first folder is none, like /x. */
function isNowhere(path: string): boolean {
  const [before, first = '', ...more] = path.split('/')
  return before === '' && /^[\w-][\w.-]*$/.test(first) && !more.includes('..') && !exists(`/${first}`)
}

/** A link that the line makes before with ln, which leads out of the folders where a command may delete. */
type Linked = { place: string }

/** The links of the line so far that lead out of `own`, or to where Vecdo cannot tell, like docs of ln -s ~/Documents docs. */
function linksMade(at: Place, own: readonly string[]): Linked[] {
  const calls = judgedNow()?.calls ?? []
  return once('links made', `${calls.length}\0${at.dialect}\0${own.join('\0')}`, () => findLinksMade(calls, at, own))
}

function findLinksMade(calls: readonly Placed[], at: Place, own: readonly string[]): Linked[] {
  const nameOf = ({ call, at: there }: Placed) => nameOfProgram(ownWords(call).ran.path, there.dialect)
  const made = calls.filter((placed) => /^g?ln$/.test(nameOf(placed)))
  if (made.length === 0 || at.dialect !== 'sh') return []
  const placesOf = (word: string, there: Place) =>
    (/[$`]/.test(word) ? deletedBy(word, there) : [word])?.map((path) => placeOf(path, there)) ?? []
  const folders = new Set(
    calls
      .filter((placed) => nameOf(placed) === 'mkdir')
      .flatMap(({ call, at: there }) => operands(ownWords(call).ran.args).flatMap((word) => placesOf(word, there))),
  )
  return made.flatMap(({ call, at: there }) => {
    const words = operands(ownWords(call).ran.args)
    const targets = words.length > 1 ? words.slice(0, -1) : words
    const last = words.length > 1 ? (words.at(-1) ?? '') : '.'
    return targets.flatMap((target) => {
      const named = /[$`]/.test(target) ? deletedBy(target, there) : [target]
      return placesOf(last, there).flatMap((place): Linked[] => {
        const isFolder = last.endsWith('/') || folders.has(place) || lstatOf(place)?.isDirectory() === true
        const link = isFolder ? join(place, basename(target)) : place
        const isOwn = named?.every((one) =>
          isIn(own, leadsTo(one, isRelative(one) ? { ...there, folder: dirname(link) } : there)),
        )
        return isOwn ? [] : [{ place: link }]
      })
    })
  })
}

/** Whether a path goes through a link that the line makes, as x of docs/x does, or takes what that leads to. */
function goesThrough({ place }: Linked, path: string, at: Place, itself = false): boolean {
  const its = placeOf(path, at)
  return [its, realOf(its)].some(
    (one) => one.startsWith(`${place}${sep}`) || (one === place && !(itself && !GOES_IN.test(path))),
  )
}

/**
 * Whether a word with variables that Vecdo cannot follow is one for who reads the line (`Concern.untold`): all that it may
 * be stands there, and nothing with which it may begin is in a place of the user, nor at the top of the disk where one of
 * its variables has no value. `itself`: see `TakesPath`. `ofGit`: see `mayBeginWith`.
 */
function mayBeRead(word: string, at: Place, itself = false, ofGit = false): boolean {
  if (at.unsure && !goesWhereSaid(at, ofGit)) return false
  if (!isSaid(word, at)) return false
  const [said, its] = [saidHere(at), fromItsFolder(word)]
  const mayGo = mayBeginWith(at, itself, ofGit)
  // What a value says of the folder is of the one in which the line gave it, which may be each to which it goes.
  const folders = new Set([at, ...(judgedNow()?.calls ?? []).map((placed) => placed.at)].map(({ folder }) => folder))
  if (folders.size > MANY_MOVES) return false
  return [...folders].every((folder) => said.beginnings(its, knownTo({ ...at, folder }))?.every(mayGo) === true)
}

/** The same of every folder to which the lines go that are judged, so that it is seen there where the rest of them runs. */
function goesWhereSaid(at: Place, ofGit = false): boolean {
  const lines = judgedNow()?.lineList ?? []
  return once('goes where said', `${lines.length}\0${at.folder}\0${calledBy?.name ?? ''}\0${ofGit}`, () => {
    // Into the folder to which a link leads, and nobody who reads the line sees where that is.
    const mayGo = mayBeginWith(at, false, ofGit)
    return lines.every((line) => {
      const said = saidOf(withItsFolder(line, at))
      const words = said.goesTo()?.filter((word) => !word.startsWith('-'))
      // Home, where nothing is left of the word.
      const goes = (word: string) => (one: Beginning) => mayGo(one) && !(one.path === '' && said.mayBeNone(word))
      return words?.every((word) => said.beginnings(word, knownTo(at))?.every(goes(word))) === true
    })
  })
}

/** Whether all that a word may be stands in the line, also in that of which the judged text is one call. */
function isSaid(word: string, at: Place): boolean {
  const its = fromItsFolder(word)
  if (saidHere(at).says(its)) return true
  return filledIn && calledFrom !== null && saidOf(withItsFolder(calledFrom, at)).says(its)
}

/** What the line says for who reads it: a text that runs in the shell of another one has the variables of that too. */
const saidHere = (at: Place): SaidIn => {
  const [line, outer] = [at.line ?? '', calledFrom].map((each) => each && withItsFolder(each, at))
  return saidOf(line ?? '', outer === line ? null : outer)
}
const saidOf = (line: string, outer: string | null = null): SaidIn =>
  outer === null
    ? once('said in line', line, () => new SaidIn(line))
    : once('said in text', `${line}\0${outer}`, () => new SaidIn(line, saidOf(outer)))

/**
 * The folders that everybody knows by a name. That of temporary files is known only where a guard gives it. Where the line
 * went to one that Vecdo does not know, it is the one of before, which `goesWhereSaid` looks at too.
 */
const knownTo = (at: Place) => (name: string) =>
  name === 'HOME' ? homedir() : name === 'PWD' ? at.folder : (temporaryOf(at.workspace) ?? '')

/**
 * Whether it may begin so. `ofGit`: git works there, which stays in the folder of before where a variable has no value, as
 * after a mktemp that failed, and finds the branches of the task there.
 */
const mayBeginWith = (at: Place, itself: boolean, ofGit = false) => {
  const own = ownOf(at)
  const links = linksMade(at, own)
  const isLinked = (path: string) => links.some((link) => goesThrough(link, path, at, itself))
  const isGood = (path: string) => isIn(own, leadsTo(path, at, itself)) && !isLinked(path)
  // A value with a gap may be more than one path, and ~+ is the folder in which a value was given.
  return ({ path, isBare }: Beginning): boolean => {
    if (ofGit && (isBare || path === '')) return false
    if (path === '' || (isBare && isNowhere(path) && !isLinked(path))) return true
    return [path, ...path.split(/\s+/)].every((one) => one === '' || (!/^~[-+]/.test(one) && isGood(one)))
  }
}

/** Of git it is also for who reads the line in which folder it works, by -C and the like. */
function inFoldersOfGit(concern: Concern | null, args: string[], at: Place): Concern | null {
  if (!concern?.untold) return concern
  const { untold: _, ...known } = concern
  const { options } = gitIn(args, at)
  return options.every((word) => !/[$`]/.test(word) || mayBeRead(word, at)) ? concern : known
}

/**
 * The paths that a word of sh with variables may be when a command deletes it, as the owner asked on 2026-12-23, after
 * most questions about deleting were about the task's own files and temporary ones: of $PWD and $TMPDIR, and of
 * variables that the line gives plain text, a new temporary file or folder, or other such variables. `null` when Vecdo
 * cannot tell each of them for sure: stricter than `valuesFor`, as a path that it reads wrong is gone. The value that a
 * variable had before counts too, but where the line starts with setting it.
 */
function deletedBy(word: string, at: Place, depth = 0): string[] | null {
  if (at.dialect !== 'sh' || depth > 3) return null
  const line = at.line ?? ''
  const own = (each: string) => withItsFolder(each, at)
  const lines = [...new Set([line, ...(judgedNow()?.lines ?? [])])].map(own)
  const [splits, isSet] = ['IFS', 'PWD'].map((name) => lines.some((each) => touches(name, each)))
  if (splits) return null
  // $$ is the number of the shell, like in /tmp/log.$$.
  const isKnown = isHere(word, at) && !isSet
  const here = fromItsFolder(isKnown ? word.replace(HERE, at.folder) : word).replaceAll('$$', '0')
  const places = templatesOf(here, at, (name) => {
    if (UNKNOWN_VARIABLES.test(name) || buildsNames(line) || linesAbout('') > 0) return null
    if (name === 'PWD' && isSet) return null
    if (name === 'HOME' || name === 'PWD') return valuesFor(name, at)
    // Once for each name, as a long line may delete by the same one many times.
    const called = calledBy ? `${calledBy.name} ${calledBy.folder}` : ''
    const judged = `${lines.length} ${judgedNow()?.calls.length ?? 0}`
    const key = `deleted ${depth} ${judged} ${at.unsure} ${at.computer} ${at.folder} ${called} ${name}`
    const inShell = calledFrom === null ? [own(line)] : [own(line), own(calledFrom)]
    return once(`${key} ${calledFrom === null}`, line, () => valuesDeleted(name, lines, at, depth, inShell))
  })
  // Text that the shell would split, or read otherwise than Vecdo does, is no path that it knows.
  return places.every((place) => /^[\p{L}\p{N}\p{M}_@%+=:,./~*-]*$/u.test(place)) ? places : null
}

/** How a script says in which folder it is itself, by its own name as it was called. */
const ITS_FOLDER = ['"$0"', '$0', '-- "$0"', '"$`BASH_SOURCE[0]´"', '"$BASH_SOURCE"']
  .map((name) => `$(dirname ${name})`)
  .concat('$`0%/*´')
  .map((text) => text.replace('`', '{').replace('´', '}'))

/**
 * A word of a script of its own, or all of its text, with its folder in the place of what finds that, like
 * "$(dirname "$0")/.." of sh .data/run.sh: .data/.. from where the script stands then.
 */
function fromItsFolder(text: string): string {
  if (calledBy === null || !text.includes('$')) return text
  const folder = dirname(calledBy.name)
  return ITS_FOLDER.reduce((all, one) => all.replaceAll(one, folder), text)
}

/** One of the lines that are judged: that of the script which is judged now with its own folder in it. */
const withItsFolder = (line: string, at: Place): string =>
  line === (at.line ?? '') || line === calledBy?.text || line === calledFrom ? fromItsFolder(line) : line

/** The values of a variable for `deletedBy`, by the lines that are judged; `null` when Vecdo cannot tell them all. */
function valuesDeleted(
  name: string,
  lines: readonly string[],
  at: Place,
  depth: number,
  inShell: readonly string[],
): string[] | null {
  const other = lines.filter((each) => setsOtherwise(name, each.replace(forLoopsOf(name), ' ')))
  if (!other.every((each) => onlyUnsets(name, each))) return null
  const values: string[] = other.length > 0 ? [''] : []
  let sets = false
  for (const each of lines) {
    const looped = forLists(name, each)
    const assigned = assignedWhole(name, each)
    if (looped === null || assigned === null) return null
    // ~+ of a loop is the folder in which that began.
    if (looped.some((word) => /^~[-+]/.test(word))) return null
    sets ||= looped.length + assigned.length > 0
    values.push(...looped)
    for (const value of assigned) {
      const temporary = madeTemporary(value)
      if (temporary) values.push(...temporary)
      else if (/[$`]|^~/.test(value)) {
        for (const there of placesGiven(name, at) ?? [null]) {
          const found = there && (madeByTemplate(value, there, depth) ?? deletedBy(value, there, depth + 1))
          if (found === null) return null
          values.push(...found)
        }
      } else values.push(value)
      // Without a name where mktemp fails, so that "$D/x" may be /x.
      if (temporary || TEMPLATE.test(value)) values.push('')
    }
  }
  // Nothing guards the folders outside the task where no variable is as the data guard gives it.
  if (name === 'TMPDIR') values.push(temporaryOf(at.workspace) ?? (at.computer === false ? tmpdir() : ''))
  else if (!sets) return null
  else {
    const isFirst = (line: string) => setsFirst(name, line) || onlyInItsLoops(name, line)
    if (!setFirst(at.line ?? '', at).has(name) && !inShell.some(isFirst)) values.push(process.env[name] ?? '')
  }
  return [...new Set(values)]
}

/** What gives each variable a value among the calls judged so far: of the first `seen`. */
const givers = new WeakMap<readonly Placed[], { seen: number; by: Map<string, Placed[]> }>()

/**
 * Where the lines that are judged give a variable its values: what one says of the folder, like D=$PWD, it says of the one
 * in which the line was then, and a later cd changes nothing of that. Where no command shows it, like of one in a text, it
 * may be each place of these lines. `null`: they are too many.
 */
function placesGiven(name: string, at: Place): Place[] | null {
  const calls = judgedNow()?.calls ?? []
  const kept = givers.get(calls) ?? { seen: 0, by: new Map<string, Placed[]>() }
  givers.set(calls, kept)
  for (; kept.seen < calls.length; kept.seen++) {
    const placed = calls[kept.seen]
    for (const word of placed?.call.words ?? []) {
      const named = ASSIGNMENT.exec(word)?.[1]
      const its = named === undefined ? undefined : kept.by.get(named)
      if (placed && its) its.push(placed)
      else if (placed && named !== undefined) kept.by.set(named, [placed])
    }
  }
  const { unsure: _, ...here } = at
  const places = new Map<string, Place>()
  for (const { at: there } of kept.by.get(name) ?? calls) {
    places.set(`${there.unsure} ${there.folder}`, {
      ...here,
      folder: there.folder,
      ...(there.unsure ? { unsure: true } : {}),
    })
    if (places.size > MANY_SPOTS) return null
  }
  return places.size > 0 ? [...places.values()] : [at]
}

const TEMPLATE = /^\$\(\s*mktemp\s+(?:-[dqu]+\s+)?"?([^\s"'`()\\]*\/[^\s"'`()\\/]*?)X{3,}"?\s*\)$/
/** What $(mktemp -d "$TMPDIR/x.XXXXXX") makes, by the template that it names, see `madeTemporary`, for `deletedBy`. */
function madeByTemplate(value: string, at: Place, depth: number): string[] | null {
  const template = TEMPLATE.exec(value.trim())?.[1]
  return template === undefined ? null : deletedBy(`${template}*`, at, depth + 1)
}

/** The options of declare and the like that make nothing else of a value, as -l, -i or -L2 do. */
const KEEPS_VALUE = lettersOf('xrgaA')
/** The values that a line gives a variable, see `valuesOf`: `null` where one of them goes on after what that reads. */
function assignedWhole(name: string, line: string): string[] | null {
  // $(mktemp -d "$TMPDIR/x.XXXXXX") as a whole, which `assignmentsOf` would end at the first space or quote.
  const made: string[] = []
  const text = line.replace(
    new RegExp(`(?<![\\w$])${name}=("?)(\\$\\(\\s*mktemp[^()]*\\))\\1(?=[\\s;&|)]|$)`, 'g'),
    (_, _quote, value) => {
      made.push(value)
      return ' '
    },
  )
  for (const match of text.matchAll(assignmentsOf(name))) {
    const options = wordsIn(match[0].slice(0, match[0].indexOf(`${name}=`))).filter((word) => word[0] === '-')
    if (!options.every((word) => isOf(word.slice(1), KEEPS_VALUE))) return null
    const after = text[(match.index ?? 0) + match[0].length]
    const value = match[2] ?? match[3] ?? match[4] ?? ''
    if (after !== undefined && !/[\s;&|)]/.test(after)) return null
    if (match[4] !== undefined && /['"\\]/.test(value)) return null
    // In '…', $X is the text itself.
    if (match[3] !== undefined && /[$`]/.test(value)) return null
    made.push(value)
  }
  return made
}

/**
 * The variables that a line sets before anything else, like D of D=/tmp/x; rm -rf "$D/a", which have no other value
 * after it. Also after set -e or cd, whose && a line in the data guard may have, as nothing outside goes there.
 */
function setFirst(line: string, at: Place): Set<string> {
  const names = new Set<string>()
  const cd = at.computer === false ? /;|&&|\n/ : /;|\n/
  let rest = line
  for (;;) {
    const passed = /^\s*(?:#[^\n]*|set -\w+(?: pipefail)?|cd [\w@%+=:,./~"-]+)[ \t]*(;|&&|\n)/.exec(rest)
    if (passed && cd.test(passed[1] ?? '')) {
      rest = rest.slice(passed[0].length)
      continue
    }
    const sets =
      /^\s*(?:export\s+)?([A-Za-z_]\w*)=(?:"[^"`\\]*"|'[^']*'|\$\(\s*mktemp[^()]*\)|[^\s;&|"'`\\()<>#]*)[ \t]*(?:;|&&|\n)/.exec(
        rest,
      )
    if (!sets) return names
    names.add(sets[1] ?? '')
    rest = rest.slice(sets[0].length)
  }
}

/** The folders of the task and the temporary folders, as they are written and as the system finds them. */
function ownPlaces(at: Place): string[] {
  // /tmp and the like are temporary in sh, also in Git Bash on Windows, which keeps its own there. In PowerShell and cmd
  // /tmp is C:\tmp, a folder like any other.
  const temporary = at.dialect === 'sh' ? ['/tmp', '/private/tmp', '/var/folders', '/private/var/folders'] : []
  // Resolved once, not again for each of many paths, as the re-review of ead0d89 found 100,000 of them taking half a
  // minute. Resolved like the place, from the folder of the command, which on Windows puts /tmp on the drive of that
  // folder on both sides, like C:\tmp.
  return [...at.workspace, tmpdir(), ...temporary].flatMap((folder) => {
    const whole = resolve(at.folder, folder)
    return [whole, real(whole)]
  })
}

/** The question for a command that changes the git history of the project outside the task, see `changesHistory`. */
const CHANGES_HISTORY = 'Change or delete the git history of the project?'

/** What deletes, empties, moves or writes all the paths that it names, in sh, PowerShell and cmd. */
const CHANGES_NAMED = new Set(
  'rm unlink rmdir srm shred truncate trash trash-put remove-item ri del erase rd mv gmv move-item mi move ren rename-item rni tee clear-content clc set-content add-content out-file'.split(
    ' ',
  ),
)
/** What writes only the last of the paths that it names, with a copy of the others, or the folder of its -t. */
const WRITES_LAST = new Set('cp gcp install ln ditto rsync copy-item cpi copy'.split(' '))

/**
 * $(git rev-parse --git-common-dir) and the like: the git folder of a repository, or a path in it, like
 * --git-path objects, as a command finds it.
 */
const GIT_FOLDER_OF =
  /(\$\(|`)\s*git\s+(-C\s+\S+\s+)?rev-parse\s+(--path-format=\w+\s+)?--(git-common-dir|git-dir|absolute-git-dir|git-path)\b/

/** A git folder on the way of a path that ends with a separator: .git, or a bare one like shop.git. */
const IN_GIT_FOLDER = /[\\/][^\\/]*\.git[\\/]/i

/**
 * Whether a call deletes, moves, empties or writes something of the git history of the project, which a task changes
 * only through git: the git folder of its repositories, which is outside the folders of the task, with the objects, the
 * branches and their logs, the worktrees of the other tasks and the HEAD and index of the user's own checkout, or a
 * folder above it; or any other git folder outside the task and the temporary folders. Asked in every mode, as the
 * owner decided on 2026-12-19: deleting history is asked always, also with Full access. Also through
 * $(git rev-parse --git-common-dir) and a variable that the line gives it. A lock that a stopped git left behind, like
 * index.lock, is no history, and the .git of the task's own worktree is a file that only leads there.
 */
function changesHistory(call: Call, program: string, args: string[], at: Place): boolean {
  const options = (values: RegExp) => args.filter((_arg, n) => !values.test(args[n - 1] ?? ''))
  const named: string[] = [...(call.outputs ?? [])]
  if (CHANGES_NAMED.has(program)) {
    const paths =
      at.dialect === 'cmd' || /^(del|erase|rd|rmdir)$/.test(program)
        ? cmdOperands(args)
        : operands(program === 'truncate' ? options(/^(-s|-r|--size|--reference)$/) : args)
    named.push(...paths, ...(Array.isArray(at.fed) ? at.fed : []))
  } else if (WRITES_LAST.has(program)) {
    const target = args.findIndex((arg) => arg === '-t' || arg === '--target-directory')
    const given = args.find((arg) => arg.startsWith('--target-directory='))
    const last = operands(args.filter((arg) => !/^--[\w-]+=/.test(arg))).slice(-1)
    named.push(...(target >= 0 ? [args[target + 1] ?? ''] : given ? [given.slice(19)] : last))
  } else if (program === 'find' && args.includes('-delete')) named.push(...findRoots(args))
  else if (program === 'dd') named.push(...args.filter((arg) => arg.startsWith('of=')).map((arg) => arg.slice(3)))
  else if (/^(sed|gsed|perl)$/.test(program) && args.some((arg) => /^(-i|--in-place)/.test(arg))) {
    const scripts = args.some((arg) => /^-[a-zA-Z]*[ef]$/.test(arg))
    const paths = operands(options(/^-[a-zA-Z]*[ef]$/))
    named.push(...(scripts ? paths : paths.slice(1)))
  }
  // Also of --git-path index.lock.
  const lock = (word: string) => /\.lock$/i.test(word.replace(/["'\\/)]+$/, ''))
  // What xargs gets from git rev-parse --git-common-dir and the like, as the review of #264 found.
  if ((named.length > 0 || CHANGES_NAMED.has(program)) && fromGitByXargs(call, program))
    return named.length === 0 || named.some((word) => !lock(word))
  if (named.length === 0) return false
  return named.some((word) => {
    if (/[$`]/.test(word)) return !lock(word) && namesGitFolder(word, at)
    // A relative name after cd to a git folder that a command finds.
    if (at.inGit && !isAbsolute(word) && !/^~(\/|$)/.test(word)) return !lock(word)
    return inHistory(placeOf(word, at), word, at)
  })
}

/** Whether xargs gives a program the git folder that git rev-parse prints, like git rev-parse --git-dir | xargs rm -rf. */
function fromGitByXargs(call: Call, program: string): boolean {
  const before = call.words.slice(
    0,
    Math.max(
      0,
      call.words.findIndex((word) => programOf(word) === program),
    ),
  )
  if (!before.some((word) => programOf(word) === 'xargs') || call.stdin !== '') return false
  const producer = call.producer?.words ?? []
  return programOf(producer[0] ?? '') === 'git' && GIT_FOLDER_OF.test(`$(${producer.join(' ')})`)
}

/** Whether a word names a git folder as a command finds it, like "$(git rev-parse --git-common-dir)" or $X after X=$(…). */
function namesGitFolder(word: string, at: Place): boolean {
  if (GIT_FOLDER_OF.test(word)) return true
  // An unquoted $(…), which the reader of the line leaves as $(), in a line that asks git for its folder, as the re-check
  // of #264 found rm -rf $(git rev-parse --git-common-dir)/objects free.
  if (word.includes('$()') && [at.line ?? '', ...(judgedNow()?.lines ?? [])].some((line) => GIT_FOLDER_OF.test(line)))
    return true
  const names = [...word.matchAll(/\$\{?([A-Za-z_]\w*)/g)].map(([, name]) => name ?? '')
  return names.some((name) => givesGitFolder(name, at))
}

/** Whether the line, or one judged with it, gives a variable the git folder, like X=$(git rev-parse --git-dir). */
function givesGitFolder(name: string, at: Place): boolean {
  const lines = [at.line ?? '', ...(judgedNow()?.lines ?? [])]
  const isAssigned = (line: string) =>
    new RegExp(
      `(?:^|[\\s;&|(])(?:(?:export|declare|typeset|local|readonly)(?:\\s+-\\w+)*\\s+)?${name}="?${GIT_FOLDER_OF.source}`,
    ).test(line)
  // Once for each name of a line, as each call of a long one asks it.
  return lines.some((line) => line.includes('rev-parse') && once(`git folder ${name}`, line, () => isAssigned(line)))
}

/** Whether a path is in the git history of the project, or above it, see `changesHistory`. */
function inHistory(path: string, word: string, at: Place): boolean {
  if (/\.lock$/i.test(path)) return false
  // As the system finds it: the folders on the way, once each, and the path itself where the word goes through it, like
  // a link with / after it.
  const top = dirname(path) === path
  const found = top ? path : /[\\/]$/.test(word) ? real(path) : join(real(dirname(path)), basename(path))
  const whole = found.endsWith(sep) ? found : `${found}${sep}`
  if (historyFolders(at).some((git) => whole.startsWith(git) || git.startsWith(whole))) return true
  return IN_GIT_FOLDER.test(whole) && !ownPlaces(at).some((folder) => whole.startsWith(`${folder}${sep}`))
}

/**
 * The git folders of the task's repositories, which hold the history of the project: where the .git file of each of
 * its worktrees leads, to the folder that its commondir names. Each with a separator at the end, as written and as the
 * system finds it. Not that of a folder of the task whose .git is a folder itself, which is the task's own.
 */
function historyFolders(at: Place): string[] {
  return once('history folders', at.workspace.join('\0'), () =>
    at.workspace.flatMap((folder) => {
      const file = join(folder, '.git')
      if (!lstatOf(file)?.isFile()) return []
      const gitdir = /^gitdir:\s*(.+)$/m.exec(readItself(file, { limit: 64 * 1024 })?.toString('utf8') ?? '')?.[1]
      if (!gitdir) return []
      const admin = resolve(folder, gitdir.trim())
      const common = readItself(join(admin, 'commondir'), { limit: 64 * 1024 })
        ?.toString('utf8')
        .trim()
      const git = common ? resolve(admin, common) : admin
      return [...new Set([git, real(git)])].map((path) => `${path}${sep}`)
    }),
  )
}

/** The folder of the call at the start of a path of sh: $PWD, ${PWD}, $(pwd), `pwd`, also with -L or -P, and ~+. */
const HERE = /^(\$PWD|\$\{PWD\}|\$\(pwd(?: -[LP])?\)|`pwd(?: -[LP])?`|~\+)(?=\/|$)/

/** Whether a path starts with the folder of the call (`HERE`) where Vecdo knows it and the line does not set PWD. */
function isHere(path: string, at: Place): boolean {
  return at.dialect === 'sh' && HERE.test(path) && !at.unsure && !touches('PWD', at.line ?? '')
}

/**
 * A path of a command as a whole path, with ~ and $HOME as the home folder. PowerShell takes \ between folders on
 * every system, like .\deploy.ps1 of pwsh on a Mac.
 */
function placeOf(path: string, at: Place): string {
  // Once for each place of a line, as each run of a long line asks it of the words of every call before it.
  const kept = judging?.places
  if (!kept) return placed(path, at)
  let paths = kept.get(at)
  if (!paths) {
    paths = new Map()
    kept.set(at, paths)
  }
  let found = paths.get(path)
  if (found === undefined) {
    found = placed(path, at)
    paths.set(path, found)
  }
  return found
}

function placed(path: string, at: Place): string {
  const own = at.dialect !== 'sh' && sep === '/' ? path.replaceAll('\\', '/') : path
  // The folder of the call, which $PWD, $(pwd) and ~+ of sh name, as the re-review of 65dbce5 found a script written to
  // "$PWD/c.sh" read as it was on the disk: only where Vecdo knows the folder and the line does not set PWD itself.
  if (isHere(own, at)) return resolve(at.folder, `.${own.replace(HERE, '')}`)
  const home = own.replace(/^(~|\$HOME|\$\{HOME\})(?=[\\/]|$)/, homedir())
  // ~name of sh is the home folder of another user, next to that of the user, as the re-review of ead0d89 found
  // rm -rf ~name/Documents free; ~- and ~+ are folders that Vecdo does not know.
  if (at.dialect === 'sh' && /^~[^\\/]/.test(home)) {
    const name = /^~([^\\/]*)/.exec(home)?.[1] ?? ''
    return /^[\w.-]+$/.test(name) && name !== '-'
      ? resolve(dirname(homedir()), name, home.slice(name.length + 2))
      : resolve(sep, 'unknown-folder', home.slice(1))
  }
  return resolve(at.folder, onDrive(home, at))
}

function isInside(path: string, folder: string): boolean {
  const whole = real(path)
  return [folder, real(folder)].some((parent) => `${whole}${sep}`.startsWith(`${parent}${sep}`))
}
