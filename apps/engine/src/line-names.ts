import { type Stats, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, extname, join, resolve } from 'node:path'
import { isInside } from './platform.ts'
import { type Call, programOf } from './shell.ts'

// Which files the names in a command line mean, and those in the code that it runs, for its reader (line-files.ts). By the
// words alone, letter by letter and whatever stands around them, and each file that such a word can mean: one too many is
// shown rather than one too few, so that a harmless file hides no other of its name.

/** How many places on the disk are looked at for the names in one text, so that a long one takes no time. */
const LOOKS = 6_000
/** How many folders of a line count as places where its names may be. */
const MOST_PLACES = 10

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
    const script = own.some((word) => CODE.has(word)) ? undefined : own.find((word) => RUN.has(extname(word)))
    if (script === undefined) continue
    for (const place of places) search.look(resolve(place, script), true)
    const name = basename(script)
    if (!search.has(name) && line.split(name).length <= 2) missing.add(script)
  }
  return { ...search.found(), missing: [...missing] }
}

/** The folders where the names of a line may be: those that are known, and each that the line itself names. */
export function placesOf(calls: readonly Call[], known: readonly string[]): string[] {
  const places = new Set(known)
  let looks = 0
  for (const { words } of calls) {
    const isGoing = words[0] === 'cd' || words[0] === 'pushd'
    for (const word of words) {
      const name = isValue(word) ? word.slice(word.indexOf('=') + 1) : word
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
class Search {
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

  /** One file. `anywhere`: also outside the places, as its whole path was named. `runs`: only one that may be run. */
  look(file: string, anywhere = false, runs = false): void {
    if (file === this.#not || this.#found.has(file) || file.includes('/node_modules/')) return
    if (!anywhere && !this.places.some((place) => isInside(place, file))) return
    if (++this.#looks > LOOKS) return
    const stat = statOf(file)
    if (!stat?.isFile() || (runs && (stat.mode & 0o111) === 0)) return
    // A disk that does not tell capitals from small letters finds the same file by both.
    const same = `${file.toLowerCase()} ${stat.ino}`
    if (this.#same.has(same)) return
    this.#same.add(same)
    this.#found.add(file)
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
        // A program of the project, like bin/look, which only the right to run it tells.
        for (const place of this.places) this.look(resolve(place, word), false, true)
      }
    }
  }
}

/** A name, and what is left of it without its first folders: a value may stand there, as in $HERE/lib/a.sh. */
function endsOf(word: string): string[] {
  const parts = word.split('/')
  return parts.map((_, first) => parts.slice(first).join('/')).filter(Boolean)
}

/** What a name means wherever it is said: a whole path, or one in the home folder, like ~/a.sh and $HOME/a.sh. */
function wholeNames(word: string): string[] {
  if (word.startsWith('/')) return [word, join(homedir(), word)]
  const [first, ...rest] = word.split('/')
  return (first === '~' || first === 'HOME') && rest.length > 0 ? [join(homedir(), ...rest)] : []
}

/** Programs that run a file by its name. Python has a number in its name too, like python3.13. */
const RUNNERS = new Set([
  ...['sh', 'bash', 'zsh', 'dash', 'ksh', 'fish', '.', 'source', 'eval', 'pwsh', 'powershell', 'cmd', 'osascript'],
  ...['node', 'bun', 'deno', 'tsx', 'ts-node', 'ruby', 'perl', 'php', 'lua', 'uv', 'npx', 'bunx', 'pnpx'],
  ...['poetry', 'pipx'],
])
/** Options after which such a program gets its code in the line. */
const CODE = new Set(['-c', '-lc', '-ic', '-e', '-p', '-pe', '-ne', '-r', '--eval', '--print', '-Command', '/c'])
/** Programs that start the command after them. */
const PREFIXES = new Set([
  ...['env', 'nice', 'time', 'timeout', 'gtimeout', 'nohup', 'caffeinate', 'command', 'builtin', 'exec', 'xargs'],
  ...['stdbuf', 'sudo', 'doas', 'ionice', 'taskpolicy', 'arch'],
])
/** How many words after such a program may belong to its options. */
const OPTIONS = 8

/** The words of a call from the program that it runs in the end, without values of variables and programs before it. */
function afterPrefixes(words: readonly string[]): readonly string[] {
  const own = words.slice(words.findIndex((word) => !isValue(word)))
  if (!PREFIXES.has(programOf(own[0] ?? ''))) return own
  // What stands before it are options, their values and other programs of this kind: the first that runs something.
  const at = own.slice(1, OPTIONS).findIndex((word) => runsByName([word]))
  return at < 0 ? own : own.slice(at + 1)
}

/** Programs that read a file into the shell itself, like one that sets it up. */
const READS_IN = new Set(['.', 'source'])

/**
 * Whether the words of a command show by themselves what it runs: code in them, a script by its name, or a value in the
 * place of the program. What any other command starts stands in its settings. `shown`: the names of the files that are.
 */
export function showsWhatRuns(words: readonly string[], shown: ReadonlySet<string>): boolean {
  const [program = '', ...rest] = afterPrefixes(words)
  return READS_IN.has(program) ? rest.some((word) => shown.has(basename(word))) : runsByName([program])
}

const isValue = (word: string): boolean => {
  const at = word.indexOf('=')
  return at > 0 && [...word.slice(0, at)].every((letter) => letter === '_' || isLetter(letter) || isDigit(letter))
}
const isLetter = (letter: string) => letter.toLowerCase() !== letter.toUpperCase()
const isDigit = (letter: string) => letter >= '0' && letter <= '9'

/** Whether a call runs something by its name: a program that does, one that is a file, or one that a value names. */
function runsByName([program = '']: readonly string[]): boolean {
  if (program.includes('/') || program.includes('$')) return true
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
function wordsIn(text: string, every = false): string[] {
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
