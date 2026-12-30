import { realpathSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, isAbsolute, relative, resolve } from 'node:path'
import { positionals } from './databases.ts'
import { readItself } from './own-files.ts'
import { withDrive } from './platform.ts'
import { type Remote, remotesOf, repositoryNamed, rootOf } from './remotes.ts'
import { ASSIGNMENT, type Dialect, programOf, type ShellText } from './shell.ts'
import { commandsIn, findsItself, ITS, isOpen, MOST_VALUES, OWN, TOP, UNTOLD } from './shell-values.ts'

// In which folders and in which repositories a step does something, as it says that itself, for what the user keeps for
// themselves in web frontends (stays-yours.ts). What a shell runs is read as that shell does, with the values that it
// gives its variables (shell-values.ts), and a script in it like the line itself, each by its own shell: sh may run a
// script of cmd. All else, like the arguments of a tool or the page of a button, is read by its letters. What only the
// shell knows once it runs, like -R "$(cat repo)", nobody can tell before.

/** What says it. */
export interface Says {
  /** What is read by its letters, a line too. */
  text?: string
  /** What shells run: a line, and each script in it. */
  runs?: readonly ShellText[]
  /** The commands of these that do what the user keeps for themselves. */
  steps?: readonly ShellText[]
}

export interface Where {
  /** Whole paths. */
  folders: string[]
  /** As `remotesOf` has them. */
  repositories: string[]
  /** The words that say all of that, which may have the name of a project too. */
  words: string[]
  /** Nobody can tell one of them before it runs. */
  isUntold: boolean
}

/** With more of them nobody oversees where something goes. */
const MOST_LOOKED = 2_000
/** How much of a script is read, as the policy reads it. */
const FILE = { limit: 200_000, follow: true }

/** An option with the folder in which a program works, joined to it or before it, the last one of PowerShell. */
const FOLDER = /^(?:-C|--(?:cwd|chdir|dir|prefix|git-dir|work-tree)(?:=(.*))?|-[Ww]orking[Dd]irectory(?::(.*))?)$/s
/** The same of start in cmd. */
const START = /^\/d(.+)?$/is
/** An option of gh with the repository. To others, like cp, -R is about folders. */
const REPOSITORY = /^(?:--repo(?:=(.*))?|-[a-zA-Z]*?R=?(.+)?)$/s
const valued = (options: string) => new Set(options.split(/\s+/))
/** Options of gh and of git with a word of their own after them, which is not what they work on. */
const OF_GH = valued(
  '-A --author-email -b --body -F --body-file --match-head-commit -t --subject -R --repo -X --method -H --header -f --raw-field --field -q --jq --hostname --input',
)
const OF_GIT = valued(
  '-C -c --git-dir --work-tree --namespace -o --push-option --receive-pack --exec -b --branch --depth',
)
const PROGRAMS = /^(?:gh|glab|git)$/i
/** What changes the folder of the commands after it, in sh, PowerShell and cmd. */
const MOVES = /^(?:cd|chdir|pushd|sl|(?:set|push)-location)$/i
/** The same as one word, which only the last two know: a drive, and cd.. without a space. */
const MOVES_ALONE = /^(?:([a-z]:)\/?|cd(\.\.|\/|~))$/i
/** What gives a command its words when it runs, in the place of {} or at its end. */
const FEEDS = /^(?:xargs|parallel|find|fd)$/i
/** Options of gh with a text joined to them, in which brackets are only that. */
const TEXTS = /^--(?:subject|title|body|notes|jq)=/
/** What takes the folder that it deploys or publishes as a word of its own, also after an option without a value. */
const TAKES_FOLDER = /^(?:vercel|now|netlify|fly|flyctl|surge|wrangler|railway|gh-pages|npm|pnpm|bun)$/i
const FLAGS =
  /^(?:-y|-f|--(?:prod|production|yes|force|prebuilt|public|verbose|json|provenance|dry-run|(?:remote|local)-only|(?:no|skip)-[\w-]+))$/
/** An address that says a repository, whatever comes after that, and one with that of the place itself. */
const TOLD =
  /^(?:https?:\/\/(?!api\.)(?<host>[\w.-]+)\/|(?:https?:\/\/api\.[\w.-]+)?\/?repos\/)(?<name>[\w.-]+\/[\w.-]+)\//
const ITSELF = /^(?:https?:\/\/[\w.-]+\/)?(?:\/?repos\/)?‹its›(?:\/|$)/
/** What runs the script after it, and how the file of one is called. */
const SHELL = /^(?:ba|z|k|da)?sh$|^(?:source|\.)$/i
const SCRIPT = /\.(?:(?:ba|z|k)?sh|ps1|cmd|bat)$/i

/** The values of an option, joined to it or after it. */
const after = (words: readonly string[], option: RegExp): string[] =>
  words.flatMap((word, n) => {
    const found = option.exec(word)
    return found ? [found.slice(1).find((value) => value !== undefined) ?? words[n + 1] ?? UNTOLD] : []
  })

/** What a command says of where it goes. */
interface Said {
  /** Where the commands after it run. */
  goes?: string
  folders: string[]
  repositories: string[]
  /** What may be an address with a repository, or the name of a remote. */
  addresses: string[]
  /** It names none, so that gh takes one of the remotes itself. */
  isAny?: boolean
}

function saidBy(given: readonly string[], dialect: Dialect): Said {
  // An @ in front of a command of cmd only hides it.
  const words = dialect === 'cmd' ? given.map((word) => word.replace(/^@+(?=[\w:.]+$)/, '')) : given
  const sets = words.filter((word) => word.includes('='))
  const set = (...names: string[]) =>
    sets.flatMap((word) => {
      const [, name = '', value = ''] = ASSIGNMENT.exec(word) ?? []
      return names.includes(name) ? [value] : []
    })
  const [, drive, joined] = MOVES_ALONE.exec(words[0] ?? '') ?? []
  if (drive || joined) return { goes: drive ? `${drive}/` : joined, folders: [], repositories: [], addresses: [] }
  const start = words.findIndex((word) => {
    const name = programOf(word)
    return PROGRAMS.test(name) || MOVES.test(name)
  })
  const [before, args] = [words.slice(0, Math.max(start, 0)), words.slice(start + 1)]
  const program = programOf(words[start] ?? '').toLowerCase()
  const isStarted = dialect === 'cmd' && before.some((word) => /^start$/i.test(programOf(word)))
  const folders = [
    ...set('GIT_DIR', 'GIT_WORK_TREE'),
    ...after(words, FOLDER),
    ...(isStarted ? after(before, START) : []),
  ]
  const [repositories, addresses] = [set('GH_REPO'), [] as string[]]
  if (MOVES.test(program)) {
    // With /d cmd goes to another drive too, and PowerShell may name the folder, like -Path:web.
    const to = args.filter((word, n) => !/^\/d$/i.test(word) || n === args.length - 1)
    const names = positionals(
      to.map((word) => word.replace(/^-\w+:(?=.)/, '')),
      OF_GH,
    )
    // In cmd a name may have spaces without quotes.
    const goes = dialect === 'cmd' ? names.join(' ') : names[0]
    return { ...(args.includes('-') ? {} : { goes: goes || '~' }), folders, repositories, addresses }
  }
  const isGit = program === 'git'
  const named = positionals(args, isGit ? OF_GIT : OF_GH)
  const [first = '', second = '', third = ''] = named
  if (/^(?:gh|glab)$/.test(program)) {
    repositories.push(...after(args, REPOSITORY))
    if (second === 'clone') repositories.push(third)
    // It takes the address of a pull request as well as its number, and the API has the repository in its path.
    if (second === 'merge') addresses.push(third, ...(named.slice(3).some(isOpen) ? [UNTOLD] : []))
    if (first === 'api') addresses.push(second)
    // What nobody can tell what it does may take its place from any word.
    else if (isOpen(first + second)) addresses.push(third || UNTOLD)
  }
  const isAny = /^gh$/.test(program) && repositories.length === 0 && !addresses.some((one) => TOLD.test(one))
  if (isGit && /^(?:push|clone)$/.test(first)) addresses.push(second)
  else if (isGit && isOpen(first)) addresses.push(second || UNTOLD)
  const options = args.filter((word) => word.startsWith('-') && !TEXTS.test(word))
  const isSeveral = [...named, ...options].some((word) => word.includes('{') && isOpen(word))
  if (addresses.length > 0 && isSeveral) addresses.push(UNTOLD)
  if (!before.some((word) => FEEDS.test(programOf(word)))) return { folders, repositories, addresses, isAny }
  const marks = ['{}', ...after(before, /^(?:-I(.+)?|--replace(?:=(.+))?)$/)]
  const fed = (word: string) => (word === '' || marks.some((mark) => word.includes(mark)) ? UNTOLD : word)
  return { folders: folders.map(fed), repositories: repositories.map(fed), addresses: addresses.map(fed), isAny }
}

/** The folder to which a command goes, like cd, or in which it starts another one, by its words with / in every shell. */
export function goesTo(words: readonly string[], dialect: Dialect): string | undefined {
  const { goes, folders } = saidBy(words, dialect)
  return goes ?? (/^@?(?:start(?:-process)?|saps)$/i.test(words[0] ?? '') ? folders[0] : undefined)
}

/** Goes along what the shell runs, and keeps where that is. */
class Trail {
  readonly folders = new Set<string>()
  readonly words: string[] = []
  /** Repositories by their names, what may be an address of one, and those of addresses and remotes that it takes. */
  readonly repositories: string[] = []
  readonly addresses: string[] = []
  readonly known: string[] = []
  isUntold = false
  /** Where the next command runs. */
  at: string
  readonly #from: string
  /** Every place where a command ran. */
  readonly #ats: Set<string>
  /** The scripts that it runs, with their texts once these are read, and where the one stands that is read now. */
  readonly #scripts = new Map<string, string | null | undefined>()
  #own: string[] = []
  readonly #looked = new Map<string, 'folder' | 'file' | null>()
  readonly #remotes = new Map<string, Remote[]>()

  constructor(from: string) {
    this.#from = from
    this.at = from
    this.#ats = new Set([from])
  }

  /** What is there now. With too many of them nobody can tell where all of it goes. */
  #kindOf(path: string): 'folder' | 'file' | null {
    const known = this.#looked.get(path)
    if (known !== undefined) return known
    if (this.#looked.size >= MOST_LOOKED) this.isUntold = true
    let kind: 'folder' | 'file' | null = null
    try {
      const found = this.isUntold ? undefined : statSync(path, { throwIfNoEntry: false })
      if (found) kind = found.isDirectory() ? 'folder' : 'file'
    } catch {
      // A name that no folder can have, or one that nobody may look into.
    }
    this.#looked.set(path, kind)
    return kind
  }

  /** The next text begins, in this folder. */
  begin(text: string, at: string): void {
    this.at = at
    this.#own = []
    if (!findsItself(text)) return
    for (const [path, known] of this.#scripts) {
      const its = known === undefined ? (readItself(path, FILE)?.toString('utf8') ?? null) : known
      this.#scripts.set(path, its)
      if (its === text) this.#own.push(dirname(path))
    }
  }

  /** The words that say something, without those that nobody can tell. */
  #told(words: readonly string[]): string[] {
    this.words.push(...words)
    const all = words.flatMap((word) => {
      const told = TOLD.exec(word)
      const { host, name } = told?.groups ?? {}
      if (name) this.known.push(repositoryNamed(host ? `${host}/${name}` : name))
      return word === '' || ITSELF.test(word) ? [] : [told?.[0] ?? word]
    })
    const told = all.filter((word) => !isOpen(word) && !word.includes(ITS))
    this.isUntold ||= told.length < all.length
    return told
  }

  /** The remotes of git where the next command runs, which an earlier one may have set. */
  #remotesHere(): Remote[] {
    const known = this.#remotes.get(this.at)
    if (known) return known
    if (this.#remotes.size >= MOST_VALUES) this.isUntold = true
    const remotes = this.isUntold ? [] : remotesOf(rootOf(this.at) ?? this.at)
    this.#remotes.set(this.at, remotes)
    return remotes
  }

  /** What a command says of a server. */
  server({ repositories, addresses, isAny = false }: Said): void {
    this.repositories.push(...this.#told(repositories))
    const told = this.#told(addresses)
    this.addresses.push(...told)
    if (!isAny && told.every((one) => one.includes('/'))) return
    const remotes = this.#remotesHere().filter(({ name }) => isAny || told.includes(name))
    this.known.push(...remotes.map(({ repository }) => repository))
  }

  /** The scripts of a command, which may find others from where they stand. */
  script(words: readonly string[]): void {
    const program = words.findIndex((word) => !ASSIGNMENT.test(word))
    for (const [n, word] of words.entries()) {
      if (n < program || word.startsWith('-') || isOpen(word)) continue
      const isRun = n === program ? /[\\/]/.test(word) : SHELL.test(programOf(words[n - 1] ?? ''))
      if (!isRun && !SCRIPT.test(word)) continue
      const path = resolve(this.at, atHome(word))
      if (this.#scripts.size < MOST_VALUES && !this.#scripts.has(path)) this.#scripts.set(path, undefined)
    }
  }

  /**
   * A folder that a command names, from where it runs, or from where another one ran where it came back meanwhile. What a
   * script finds itself is from where that stands. Of packages/$name nobody has to know more than packages, and of what
   * comes after it how deep that is.
   */
  folder(named: string): string | null {
    this.words.push(named)
    // Of a whole path, also from the letter of a drive, the part before a variable says nothing of where it ends.
    const begins = isAbsolute(named) ? undefined : /^(?!~|\.\.(?:\/|$))[^$`{%]*\//.exec(named)?.[0]
    const sure = isOpen(named) ? begins : named
    if (sure === undefined) {
      this.isUntold = true
      return null
    }
    const path = atHome(sure.replaceAll(OWN, '.').replace(TOP, () => rootOf(this.at) ?? '.'))
    // What only goes up is another folder from each place.
    const isUp = /^[./\\]*$/.test(path)
    const usual = isUp ? [this.at] : [this.at, ...this.#ats]
    const from = !sure.includes(OWN) ? usual : this.#own.length > 0 || isUp ? this.#own : usual
    const all = from.map((one) => resolve(one, path))
    const there = all.filter((one) => this.#kindOf(one) === 'folder')
    const found = there.length > 0 ? there : all.slice(0, 1)
    for (const one of found) this.folders.add(one)
    if (sure !== named && found.some((one) => !isIn(one, this.#from))) this.isUntold = true
    const more = named.slice(sure.length).split('/')
    return found[0] === undefined ? null : resolve(found[0], ...more.map((one) => (/[$`{%]/.test(one) ? UNTOLD : one)))
  }

  goTo(named: string): void {
    this.at = this.folder(named) ?? this.at
    if (this.#ats.size < MOST_VALUES) this.#ats.add(this.at)
  }

  /** What a step itself works on: each folder among its words, and the repository of each file. */
  step(words: readonly string[]): void {
    const program = words.findIndex((word) => TAKES_FOLDER.test(programOf(word)))
    for (const [n, word] of words.entries()) {
      const before = words[n - 1] ?? ''
      if (isOpen(word)) {
        const isTaken = program >= 0 && n > program && !word.startsWith('-')
        if (isTaken && (!before.startsWith('-') || FLAGS.test(before))) this.folder(word)
        continue
      }
      const value = word.replace(/^--?[\w-]+=/, '')
      this.words.push(value)
      if (value === '' || value.startsWith('-') || n === program) continue
      for (const at of this.#ats) {
        const path = resolve(at, atHome(value))
        const kind = this.#kindOf(path)
        const root = kind === 'file' ? rootOf(dirname(path)) : null
        if (kind === 'folder' || root) this.folders.add(root ?? path)
      }
    }
  }
}

const atHome = (path: string): string => withDrive(path.replace(/^~(?=\/|$)/, () => homedir()))

/** Where a path really is, also behind links. */
export function realOf(path: string): string {
  try {
    return realpathSync(path)
  } catch {
    return path
  }
}

export const isIn = (path: string, folder: string): boolean => {
  const inside = relative(folder, path)
  return !inside.startsWith('..') && !isAbsolute(inside)
}

/** Where something goes, as it says that. `from`: where it runs. */
export function goesWhere({ text = '', runs = [], steps = [] }: Says, from: string): Where {
  const commands = commandsIn(runs, steps)
  const trail = new Trail(from)
  let line = from
  for (const [n, run] of runs.entries()) {
    const each = commands.texts[n] ?? null
    // Each script begins where the line went.
    trail.begin(run.text, line)
    trail.isUntold ||= each === null
    for (const words of each ?? []) {
      const said = saidBy(words, run.dialect)
      trail.script(words)
      if (said.goes !== undefined) trail.goTo(said.goes)
      for (const folder of new Set(said.folders)) trail.folder(folder)
      trail.server(said)
    }
    if (n === 0) line = trail.at
  }
  for (const words of commands.more) trail.step(words)
  const { repositories, addresses, known, words, isUntold } = trail
  const dialect = runs[0]?.dialect
  return {
    // What is no sh, and no line at all, is read by its letters.
    folders: [...trail.folders, ...(dialect === 'sh' ? [] : foldersIn(text, from, dialect))],
    repositories: [
      ...repositoriesIn([text, ...repositories, ...addresses].join('\n')),
      ...repositories.flatMap((one) => (/^(?:[\w.-]+\/)?[\w.-]+\/[\w.-]+$/.test(one) ? [repositoryNamed(one)] : [])),
      ...known,
    ],
    words,
    isUntold,
  }
}

/** What says a folder by the letters of a text, and that folder. */
const GOES_BY = [
  /(?<![\w-])(?:cd(?:\s+\/d(?=\s))?|(?:set|push)-location(?:\s+-(?:literal)?path)?)[=\s]+(?:"([^"]+)"|'([^']+)'|([^\s"';&|]+))/gi,
  /\s(?:-C|--(?:cwd|dir|prefix|git-dir|work-tree))[=\s]+(?:"([^"]+)"|'([^']+)'|([^\s"';&|]+))/g,
]
/** The same in cmd, where a name goes on up to the end of the command, also with spaces. */
const GOES_IN_CMD = /(?<![\w-])cd(?:\s+\/d(?=\s))?\s+(?:"([^"]+)"|()([^\s"&|<>)][^"&|<>)\r\n]*))/gi
const foldersIn = (text: string, from: string, dialect?: Dialect): string[] =>
  (dialect === 'cmd' ? [GOES_IN_CMD, ...GOES_BY.slice(1)] : GOES_BY)
    .flatMap((pattern) => [...text.matchAll(pattern)])
    .map(([, double, single, plain]) => resolve(from, atHome(double || single || plain?.trim() || '')))

/** How a text names a repository on a server. */
const REPOSITORIES = [
  // As gh takes it, also right behind its option (`OPTION`), and as the API of GitHub has it.
  /\bGH_REPO["']?\s*[=:,]\s*["']?(?:(?<host>[\w-]+(?:\.[\w-]+)+)\/)?(?<name>[\w.-]+\/[\w.-]+)/g,
  /(?<![\w.-])repos\/(?<name>[\w.-]+\/[\w.-]+)/g,
  // By its address, also with a name for the host that only the settings of ssh know, and by that of a page of it.
  /(?<!\bapi\.)(?<host>github\.com|gitlab\.com|bitbucket\.org)[/:](?<name>[\w.-]+\/[\w.-]+)/gi,
  /\bgit@(?<host>[\w.-]+)[/:](?<name>[\w.-]+\/[\w.-]+)/g,
  /:\/\/(?:[^\s"'/@]+@)?(?<host>[\w.-]+)(?::\d+)?\/(?<name>[\w.-]+\/[\w.-]+\.git)(?![\w-])/g,
]

const OPTION =
  /(?:^|\s)(?:--repo[=\s]+|-[a-z]*R[=\s]*)["']?(?:(?<host>[\w-]+(?:\.[\w-]+)+)\/)?(?<name>[\w.-]+\/[\w.-]+)/g
/** Whether -R of a command is about folders, and not of gh, where such a program is only named, like in a title. */
const isOfFolders = (command: string): boolean => {
  const [, program] = /(?:^|[\s/])(cp|scp|rsync|ls|chmod|chown|chgrp|grep|diff|gh|glab)(?=\s|$)/.exec(command) ?? []
  return program !== undefined && !/^(?:gh|glab)$/.test(program)
}

/** The repositories that a line or the arguments of a tool name, as `remotesOf` gives them. */
function repositoriesIn(text: string): string[] {
  const [, owner] = /"(?:owner|org|organization)"\s*:\s*"([\w.-]+)"/.exec(text) ?? []
  const [, repo] = /"repo(?:sitory)?(?:_?name)?"\s*:\s*"([\w.-]+(?:\/[\w.-]+)?)"/i.exec(text) ?? []
  const given = repo && (repo.includes('/') ? repo : owner && `${owner}/${repo}`)
  const byOption = text
    .split(/[\n;|&()`]/)
    .flatMap((command) => (!/R|--repo/.test(command) || isOfFolders(command) ? [] : [...command.matchAll(OPTION)]))
  const named = [...byOption, ...REPOSITORIES.flatMap((pattern) => [...text.matchAll(pattern)])].map(
    ({ groups = {} }) => [groups.host, groups.name].filter(Boolean).join('/'),
  )
  return [...named, ...(given ? [given] : [])].map(repositoryNamed)
}
