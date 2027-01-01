import { type Stats, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, extname, join, resolve } from 'node:path'
import { setBy } from './line-forms.ts'
import { callsOf } from './line-runs.ts'
import { isStarter, startedBy } from './line-starts.ts'
import { isInside } from './platform.ts'
import { type Call, programOf } from './shell.ts'

// Which files the names in a command line mean, and those in the code that it runs, for its reader (line-files.ts). By the
// words alone, letter by letter and whatever stands around them, and each file that such a word can mean: one too many is
// shown rather than one too few, so that a harmless file hides no other of its name.

/** How many places on the disk are looked at for the names in one text, so that a long one takes no time. */
const LOOKS = 6_000
/** How many folders of a line count as places where its names may be. */
const MOST_PLACES = 10

/** The file that a program like node finds by the name of a module without its ending, `null` where none is there. */
export const whereModuleIs = (path: string): string | null =>
  ENDINGS.map((ending) => path + ending).find((file) => statOf(file)?.isFile()) ?? null

/** Files by their names. `all`: whether every name was looked for. */
export interface Named {
  files: string[]
  all: boolean
}

/** What the disk says of a path, or nothing where it is not there or no name can be that long. */
export function statOf(path: string): Stats | undefined {
  try {
    return statSync(path, { throwIfNoEntry: false })
  } catch {
    return undefined
  }
}

/** Endings of files that run, by themselves or with a program of their language. */
const RUN = new Set([
  ...['.js', '.mjs', '.cjs', '.jsx', '.ts', '.mts', '.cts', '.tsx', '.py', '.rb', '.pl', '.php', '.lua', '.sh'],
  ...['.bash', '.zsh', '.command', '.ps1', '.psm1', '.bat', '.cmd', '.sql'],
])
/** Whether a name is that of such a file. */
export const isScript = (name: string): boolean => RUN.has(extname(name))
/** What a language puts after the name of a module that is written without an ending. */
const ENDINGS = [
  ...['.ts', '.js', '.mjs', '.cjs', '.tsx', '.jsx', '.mts', '.cts', '.py'],
  ...['/index.ts', '/index.js', '/__init__.py'],
]

/**
 * The files that the code of a file names and that are there: its modules, and the scripts that it starts. `places`: the
 * folders where such a name may be, besides the one of the file.
 */
export function namedIn(text: string, path: string, places: readonly string[]): Named {
  // Of a list of scripts the policy follows each itself.
  if (basename(path) === 'package.json') return { files: [], all: true }
  const from = dirname(path)
  const search = new Search([from, ...places], path)
  search.names(text, from)
  if (extname(path) === '.py')
    for (const name of modulesIn(text))
      for (const place of search.places)
        for (const each of ENDINGS) if (each.endsWith('.py')) search.look(join(place, name + each))
  return search.found()
}

/**
 * The scripts that the commands of a line run by a name, as far as these are there. `missing`: names of others, of which
 * nothing says what they do: they are nowhere, and nothing else in the line speaks of them, like what writes them.
 */
export function namedByCalls(
  calls: readonly Call[],
  line: string,
  places: readonly string[],
): Named & { missing: string[] } {
  const search = new Search(places)
  const missing = new Set<string>()
  for (const { words } of calls) {
    const own = afterPrefixes(words)
    if (!runsByName(own)) continue
    search.names(own.join('\n'), places[0] ?? '.')
    // With code in the line, like after -c, the reader sees itself what it runs.
    const script = own.some((word) => CODE.has(word)) ? undefined : own.find(isScript)
    if (script === undefined) continue
    for (const place of places) search.look(resolve(place, script), true)
    const name = basename(script)
    if (!search.has(name) && line.split(name).length <= 2) missing.add(script)
  }
  return { ...search.found(), missing: [...missing] }
}

/** Files that a program runs without being told their names. */
export const USUAL: ReadonlyMap<string, readonly string[]> = new Map([
  ['make', ['Makefile', 'makefile', 'GNUmakefile']],
  ['just', ['justfile', 'Justfile', '.justfile']],
  ['rake', ['Rakefile', 'rakefile', 'Rakefile.rb', 'rakefile.rb']],
  [
    'task',
    ['Taskfile', 'taskfile'].flatMap((name) => ['.yml', '.yaml', '.dist.yml', '.dist.yaml'].map((end) => name + end)),
  ],
  ['docker', ['Dockerfile', 'compose.yaml', 'compose.yml', 'docker-compose.yml', 'docker-compose.yaml']],
])

/** Those of the programs that also look for theirs in the folders above. */
const LOOKS_ABOVE = new Set(['just', 'rake', 'task'])

/**
 * Those of them that are there for some commands, each once where the disk does not tell capitals from small letters. Of
 * a program that a value names, those of each that the text speaks of.
 */
export function usualFiles(
  commands: readonly (readonly string[])[],
  text: string,
  places: readonly string[],
): string[] {
  const found = new Map<string, string>()
  const done = new Set<string>()
  const inText = new Set(wordsIn(text, true))
  const ofText = [...USUAL.keys()].filter((name) => inText.has(name))
  for (const words of commands) {
    const { words: own } = startedBy(words)
    const [program = ''] = own
    // One with an option that Vecdo does not know may start each of its words.
    const named = isStarter(program) ? own.map(programOf) : [programOf(program)]
    const spoken = hasValue(program) ? ofText : named
    for (const name of new Set(spoken)) {
      if (name === 'docker' && !own.some((word) => word === 'build' || word === 'compose')) continue
      const files = done.has(name) ? [] : (USUAL.get(name) ?? [])
      done.add(name)
      const folders = LOOKS_ABOVE.has(name) ? places.flatMap((place) => nearest(place, files)) : places
      for (const path of files.flatMap((file) => folders.map((folder) => join(folder, file)))) {
        const stat = statOf(path)
        const same = `${stat?.dev} ${stat?.ino}`
        if (stat && !found.has(same)) found.set(same, path)
      }
    }
  }
  return [...found.values()]
}

/** Endings of scripts of the shell. */
const OF_SH = new Set(['.sh', '.bash', '.zsh', '.command'])

/** How a file runs: by a shell, or by itself, as its first line says it. */
export type RunBy = 'shell' | 'itself'

/**
 * The commands of a file that is a script of the shell, by how it runs, or by its first line or its ending where nobody
 * knows that: none of any other. `null`: it is one, and Vecdo cannot take it apart.
 */
export function callsOfScript(text: string, path: string, by?: RunBy): Call[] | null {
  const [first = ''] = text.split('\n')
  const program = first.startsWith('#!') ? first.split(' ').slice(0, 2) : null
  const isOfShell = program?.some((word) => word.endsWith('sh')) ?? by !== undefined
  return by !== 'shell' && !isOfShell && !OF_SH.has(extname(path)) ? [] : callsOf(text)
}

/**
 * The commands of a script that may start such a program: of the shell all, of other code what stands between quotes.
 * `own`: those of the shell.
 */
export function commandsIn(text: string, own: readonly Call[]): (readonly string[])[] {
  if (![...USUAL.keys()].some((name) => text.includes(name))) return []
  if (own.length > 0) return own.map(({ words }) => words)
  const pieces = ['"', '`'].reduce((all, quote) => all.split(quote).join("'"), text).split("'")
  return pieces.map((piece) => piece.trim().split(' ')).filter(([first = '']) => USUAL.has(first))
}

/** After these words stands a folder, also one that is named without a / in it. */
const GOES = new Set(['cd', 'pushd', '-C'])

/** The folders that a text names and that are there: a command of it may work in each. */
export function foldersIn(text: string, places: readonly string[]): { folders: string[]; all: boolean } {
  const folders = new Set<string>()
  const seen = new Set<string>()
  let looks = 0
  let before = ''
  for (const word of wordsIn(text, true)) {
    const goes = GOES.has(before)
    before = word
    if (seen.has(word) || !(goes || word.includes('/'))) continue
    seen.add(word)
    const ends = endsOf(word).flatMap((end) => places.map((place) => resolve(place, end)))
    for (const path of [...wholeNames(word), ...ends]) {
      if (++looks > LOOKS) return { folders: [...folders], all: false }
      if (statOf(path)?.isDirectory()) folders.add(path)
    }
  }
  return { folders: [...folders], all: true }
}

/** The folders where the names of a line may be: those that are known, and each that the line itself names. */
export function placesOf(calls: readonly Call[], known: readonly string[]): string[] {
  const places = new Set(known)
  let looks = 0
  for (const { words } of calls) {
    const isGoing = words[0] === 'cd' || words[0] === 'pushd'
    for (const word of words) {
      const name = setBy(word)?.value ?? word
      if (name === word && !isGoing && !word.includes('/')) continue
      for (const each of wordsIn(name, true)) {
        const ends = [...places].flatMap((place) => endsOf(each).map((end) => resolve(place, end)))
        for (const path of [...wholeNames(each), ...ends]) {
          if (places.size >= MOST_PLACES || ++looks > LOOKS) return [...places]
          if (statOf(path)?.isDirectory()) places.add(path)
        }
      }
    }
  }
  return [...places]
}

/** Looks for the files that names mean, each once. */
export class Search {
  readonly places: readonly string[]
  readonly #not: string | null
  readonly #found = new Set<string>()
  readonly #same = new Set<string>()
  #looks = 0

  /** `not`: the file in which the names are, which is no news. */
  constructor(places: readonly string[], not: string | null = null) {
    this.places = [...new Set(places)]
    this.#not = not
  }

  has = (name: string): boolean => [...this.#found].some((file) => basename(file) === name)

  found = (): Named => ({ files: [...this.#found], all: this.#looks <= LOOKS })

  /**
   * Looks for one file, and says whether it is there. `anywhere`: also outside the places, as its whole path was named.
   * `runs`: only one that may be run.
   */
  look(file: string, anywhere = false, runs = false): boolean {
    if (this.#found.has(file)) return true
    if (file === this.#not || file.includes('/node_modules/')) return false
    if (!anywhere && !this.places.some((place) => isInside(place, file))) return false
    if (++this.#looks > LOOKS) return false
    const stat = statOf(file)
    if (!stat?.isFile() || (runs && (stat.mode & 0o111) === 0)) return false
    // A disk that does not tell capitals from small letters finds the same file by both.
    const same = `${file.toLowerCase()} ${stat.ino}`
    if (!this.#same.has(same)) this.#found.add(file)
    this.#same.add(same)
    return true
  }

  add({ files, all }: Named): void {
    for (const file of files) this.#found.add(file)
    if (!all) this.#looks = LOOKS + 1
  }

  /** Those that a text names and that may run by themselves: by the right to it, or as a script of the shell. */
  runs(text: string): void {
    for (const word of new Set(wordsIn(text))) {
      const ends = endsOf(word).flatMap((end) => this.places.map((place) => resolve(place, end)))
      // Letters of the program may stand right before its place, as in sed 1e/srv/go.sh.
      const whole = [word, word.slice(Math.max(0, word.indexOf('/')))].flatMap(wholeNames)
      for (const path of [...whole, ...ends]) this.look(path, true, !OF_SH.has(extname(word)))
    }
  }

  /** The files that a word of a command means, whatever they are called. */
  any(word: string): string[] {
    const all = [...new Set([word, ...wordsIn(word, true)])].flatMap((name) => [
      ...wholeNames(name),
      ...endsOf(name).flatMap((end) => this.places.map((place) => resolve(place, end))),
    ])
    return [...new Set(all)].filter((path) => this.look(path, true))
  }

  /** The files of all names in a text. `from`: the folder from which the near ones are named, like ./a. */
  names(text: string, from: string): void {
    for (const word of new Set(wordsIn(text))) {
      if (this.#looks > LOOKS) return
      const ending = extname(word)
      const isNear = word.startsWith('./') || word.startsWith('../')
      if (RUN.has(ending)) {
        for (const end of endsOf(word)) for (const place of this.places) this.look(resolve(place, end))
        for (const path of wholeNames(word)) this.look(path, true)
        // TypeScript names a module as it is called once it is built, like ./a.js for a.ts.
        if (isNear) this.look(resolve(from, word.slice(0, -ending.length) + ending.replace('j', 't')))
      } else if (isNear) {
        for (const each of ENDINGS) this.look(resolve(from, word + each))
        for (const place of this.places) this.look(resolve(place, word))
      } else if (word.includes('/')) {
        // A program, like bin/look, which only the right to run it tells.
        for (const place of this.places) this.look(resolve(place, word), false, true)
        for (const path of wholeNames(word)) this.look(path, true, true)
      }
    }
  }
}

/** No system opens a longer name, and nobody writes one with more folders. */
const LONGEST = { letters: 4_096, folders: 100 }

/** Whether a name is so long that it is looked for nowhere. Each of its ends would be one more, as long as itself. */
export const isEndless = (word: string): boolean =>
  word.length > LONGEST.letters || word.split('/').length > LONGEST.folders

/** A name, and what is left of it without its first folders: a value may stand there, as in $HERE/lib/a.sh. */
export function endsOf(word: string): string[] {
  if (isEndless(word)) return []
  const parts = word.split('/')
  return parts.map((_, first) => parts.slice(first).join('/')).filter(Boolean)
}

/** The nearest folder at or above one that has something in it which is called so, like a package.json. */
export function nearest(folder: string, names: readonly string[]): string[] {
  for (let at = folder; ; at = dirname(at)) {
    if (names.some((name) => statOf(join(at, name)))) return [at]
    if (dirname(at) === at) return []
  }
}

/** Files by which package managers and the like work in a folder. */
const OF_WORKSPACES = ['package.json', 'project.json', 'turbo.json', 'nx.json', 'lerna.json', 'pnpm-workspace.yaml']

/** The folder from which a package manager works that starts in one: that one, or the nearest above it. */
export const nearestPackage = (folder: string): string[] => nearest(folder, OF_WORKSPACES)

/** What a name means wherever it is said: a whole path, or one in the home folder, like ~/a.sh and $HOME/a.sh. */
export function wholeNames(word: string): string[] {
  if (word.startsWith('/')) return [word, join(homedir(), word)]
  const [first, ...rest] = word.split('/')
  return ['~', 'HOME', '$HOME'].includes(first ?? '') && rest.length > 0 ? [join(homedir(), ...rest)] : []
}

/** Programs that run a file by its name. Python has a number in its name too, like python3.13. */
const RUNNERS = new Set([
  ...['sh', 'bash', 'zsh', 'dash', 'fish', 'ksh', 'mksh', 'ash', 'csh', 'tcsh', 'pwsh', 'powershell', 'cmd'],
  ...['.', 'source', 'eval'],
  ...['osascript', 'node', 'bun', 'deno', 'tsx', 'ts-node', 'ruby', 'perl', 'php', 'lua', 'uv', 'npx', 'bunx', 'pnpx'],
  ...['poetry', 'pipx'],
])
/** Options after which such a program gets its code in the line. */
export const CODE = new Set(['-c', '-lc', '-ic', '-e', '-p', '-pe', '-ne', '-r', '--eval', '--print', '-Command', '/c'])
/** How many words after a program that starts another one may belong to its options. */
const OPTIONS = 8

/** The words of a call from the first that runs something by a name, without values of variables and programs before it. */
function afterPrefixes(words: readonly string[]): readonly string[] {
  const { words: own } = startedBy(words)
  if (!isStarter(own[0] ?? '')) return own
  // One with an option that Vecdo does not know: what stands before the next name are options and their values.
  const at = own.slice(1, OPTIONS).findIndex((word) => runsByName([word]))
  return at < 0 ? own : own.slice(at + 1)
}

/** Programs that read a file into the shell itself, like one that sets it up. */
export const READS_IN: ReadonlySet<string> = new Set(['.', 'source'])
/** Words of the shell itself, after which no program stands. */
const OF_SHELL = new Set(['for', 'select', 'case', 'function', '[[', '((', '{', '('])

/** What the words of a command say of what it runs. */
export type Says =
  /** Code in them, or a script by its name. */
  | 'code'
  /** A value or a pattern in the place of the program, a word of the shell, or a script that is shown. */
  | 'seen'
  /** A script or a program by a place where nothing is. */
  | 'nowhere'
  /** Any other program: what it starts may stand in its settings alone. */
  | 'program'

/**
 * `shown`: the names of the files that are. `places`: the folders where the command may work. `name`: the program, or the
 * file that the shell reads in.
 */
export function saysOf(
  words: readonly string[],
  { shown, places }: { shown: ReadonlySet<string>; places: readonly string[] },
): { says: Says; name: string } {
  const [program = '', ...rest] = startedBy(words).words
  const isThere = (name: string) =>
    [...places.map((place) => resolve(place, name)), ...wholeNames(name)].some((path) => statOf(path)?.isFile())
  if (READS_IN.has(program)) {
    const [name = ''] = rest
    // Each file that a value makes of it is looked for by itself (line-brought.ts).
    if (hasValue(name)) return { says: 'seen', name }
    return { says: shown.has(basename(name)) ? 'code' : isThere(name) ? 'program' : 'nowhere', name }
  }
  const says = (): Says => {
    if (isRunner(program)) return 'code'
    const isName = [...program].every((letter) => isLetter(letter) || isDigit(letter) || '._-+@/~:'.includes(letter))
    if (!isName || OF_SHELL.has(program) || shown.has(basename(program))) return 'seen'
    return !program.includes('/') || isThere(program) ? 'program' : 'nowhere'
  }
  return { says: says(), name: program }
}

/** Whether a word is another one each time: a value, what a command prints, or a pattern for names of files. */
const hasValue = (word: string): boolean => [...'$`*?['].some((sign) => word.includes(sign))

const isLetter = (letter: string) => letter.toLowerCase() !== letter.toUpperCase()
const isDigit = (letter: string) => letter >= '0' && letter <= '9'

/** Whether a call runs something by its name: a program that does, one that is a file, or one that a value names. */
const runsByName = ([program = '']: readonly string[]): boolean =>
  program.includes('/') || program.includes('$') || isRunner(program)

/** Whether a program runs a file by its name. */
export function isRunner(program: string): boolean {
  const name = programOf(program)
  return RUNNERS.has(name) || name.startsWith('python')
}

/**
 * The names of modules in the lines of Python that begin with import or from, as a path: a.b is a/b, and what comes from
 * a may be a/b too.
 */
function modulesIn(text: string): string[] {
  const names = new Set<string>()
  for (const line of text.split('\n')) {
    const [first = '', module = '', ...rest] = line.split(',').join(' ').trim().split(' ').filter(Boolean)
    if (first !== 'import' && first !== 'from') continue
    for (const each of [module, ...rest]) names.add(each)
    if (first === 'from') for (const each of rest) names.add(`${module}.${each}`)
  }
  return [...names].map((name) => name.split('.').filter(Boolean).join('/')).filter(Boolean)
}

/** What stands between the words of code that can name a file. */
const BETWEEN = new Set(' \t\r\n"\'`()[]{},;=<>|&+*:!?#$@%^\\')

/** The words of a text that can name a file, by a dot or a folder in them. `every`: also those without. */
export function wordsIn(text: string, every = false): string[] {
  const words: string[] = []
  let word = ''
  const end = () => {
    if (word !== '' && word.length < 200 && (every || word.includes('.') || word.includes('/'))) words.push(word)
    word = ''
  }
  for (const letter of text) {
    if (BETWEEN.has(letter)) end()
    else word += letter
  }
  end()
  return words
}
