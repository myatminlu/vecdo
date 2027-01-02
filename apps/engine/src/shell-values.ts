import { homedir } from 'node:os'
import { basename, dirname } from 'node:path'
import { wordsShown } from './databases.ts'
import {
  BLANKS,
  DIGITS,
  endOf,
  folded,
  hasOne,
  isOf,
  type Letters,
  lettersOf,
  NAME,
  nextOf,
  placesWith,
  setOf,
  wordsIn,
} from './letters.ts'
import type { Part } from './parts.ts'
import { type Call, callsIn, type Dialect, ownWords, programOf, type ShellText, withSubstitutions } from './shell.ts'
import {
  assignmentOf,
  hasGap,
  isOfShell,
  isSpread,
  namesUsedIn,
  type Variable,
  variableAt,
  withInstead,
} from './shell-words.ts'

// The commands of a line and of the scripts in it, with the values that these give their variables themselves, as far as
// anybody can tell them before it runs: R=me/shop; gh pr view -R "$R" says me/shop, and "$(cat repo)" says nothing.

/** Stands for a value that nobody can tell. */
export const UNTOLD = '`'
/** Stands for the folder of a script, which that finds itself, and for the one where a repository begins. */
export const OWN = '‹own›'
export const TOP = '‹top›'
/** Stands for something of the place where it runs, like the number of its pull request, which says nothing of another. */
export const ITS = '‹its›'

/** Whether the shell makes something else of a word, or several, like of {3,-Rme/shop}. Those of cmd are as `ofCmd` has them. */
export const isOpen = (word: string): boolean => isOfShell(word) || word.includes('%~') || isSpread(word)

/** A text with something else for each place where it has another one, in large letters or in small ones. */
function instead(text: string, what: string, by: string): string {
  let [made, from] = ['', 0]
  for (const at of placesWith(folded(text), what)) {
    made += text.slice(from, at) + by
    from = at + what.length
  }
  return made + text.slice(from)
}
const withCd = (word: string): string => instead(word, '%cd%', '.')
const ENDS_DELAYED = lettersOf([...BLANKS, '!'].join(''))
/** A word of cmd, which puts something else for %NAME%, %1, %d of a loop and !NAME!: of these only two are known. */
function ofCmd(given: string): string {
  const word = withCd(given)
  const small = folded(word)
  let made = ''
  for (let at = 0; at < word.length; at++) {
    const end = word[at] === '!' ? nextOf(word, ENDS_DELAYED, at + 1) : at
    if (end > at + 1 && word[end] === '!') {
      made += UNTOLD
      at = end
    } else made += word[at] === '%' && !small.startsWith('~dp0', at + 1) ? UNTOLD : (word[at] ?? '')
  }
  return made
}
/** So many values a word may have, like in a loop, and so many commands all that is read. With more nobody oversees it. */
export const MOST_VALUES = 50
const MOST_COMMANDS = 2_000
/** No path and no repository is longer. */
const LONGEST = 1_000
/** How often what a word has in it may stand for something else. */
const DEEP = 8

const ITS_FILE = `${OWN}/‹script›`
const FOLDER_OF_FILE = setOf('%/* :a:h :A:h')
const FILE_ITSELF = new Set(['', ':-$0', '-$0'])
/** How a script finds its own file, and the folder where it runs, also in PowerShell. `null`: that is another variable. */
function foundBy({ name, rest }: Variable): string | null {
  if (name === '0' || name === 'BASH_SOURCE') {
    const more = name !== '0' && rest.startsWith('[0]') ? rest.slice(3) : rest
    if (FOLDER_OF_FILE.has(more)) return OWN
    return FILE_ITSELF.has(more) && (name !== '0' || more === '') ? ITS_FILE : null
  }
  if (rest !== '') return null
  return name === 'PWD' ? '.' : folded(name) === 'psscriptroot' ? OWN : null
}
/** The same in a file of cmd. */
const withItself = (text: string): string => instead(withInstead(text, foundBy), '%~dp0', `${OWN}/`)
/** Whether a text looks for its own file. */
export const findsItself = (text: string): boolean =>
  folded(text).includes('%~dp0') ||
  namesUsedIn(text).some((name) => name === '0' || name === 'BASH_SOURCE' || folded(name) === 'psscriptroot')
/** Where goes what nobody reads, like after 2>. It says nothing of a command. */
const NOWHERE = { sh: setOf('/dev/null'), powershell: setOf('/dev/null $null'), cmd: setOf('/dev/null nul') }

/** What sets variables for all that comes after it, and what gives them a value that stands nowhere in the text. */
const SETS = setOf('export local readonly declare typeset')
const READS = setOf('read mapfile readarray getopts printf unset')
const LOOPS = setOf('for select')

/** A variable, also with what it is where nothing sets it, or a $( … ) by its number (`Values.read`). */
interface Stands {
  text: string
  number?: number
  name: string
  usual?: string
}
function standsIn(text: string): Stands[] {
  const found: Stands[] = []
  for (let at = text.indexOf('$'); at >= 0; at = text.indexOf('$', at + 1)) {
    const end = endOf(text, DIGITS, at + 2)
    if (text[at + 1] === '(' && end > at + 2 && text[end] === ')') {
      found.push({ text: text.slice(at, end + 1), number: Number(text.slice(at + 2, end)), name: '' })
      continue
    }
    const one = variableAt(text, at)
    if (!one) continue
    const said = one.rest[0] === ':' ? one.rest.slice(1) : one.rest
    const usual = said[0] === '-' || said[0] === '=' ? said.slice(1) : undefined
    if (one.rest !== '' && (usual === undefined || isOfShell(usual))) continue
    found.push({ text: text.slice(at, one.end), name: one.name, ...(usual && { usual }) })
  }
  return found
}

/** What finds a place, or says it, and what keeps to the one that was found before it. */
const FINDS = setOf('cd dirname basename realpath readlink echo')
const STAYS = setOf('pwd true exit')
const BEGINS = 'git rev-parse --show-toplevel'
/** What gh says of pull requests and repositories that is no text of somebody, like a title. */
const FIELDS = setOf(
  'number url nameWithOwner state isDraft mergeable mergeStateStatus headRefName headRefOid baseRefName baseRefOid',
)
/** Options of gh with a text or a name, in which a / says nothing of another repository. */
const TEXTS = setOf(
  `-H -B -S -l -b -t -F -T -a -r --head --base --search --label --title --body --body-file --template --reviewer
  --assignee --author`,
)
const FILTER = setOf('-q --jq')
const OPENS = lettersOf('\\/$`')

/** Letters of options: with a repository, with a file, over all folders, and those of echo. */
const [OF_REPOSITORY, OF_FILE, OF_FOLDERS, OF_ECHO] = [
  lettersOf('R'),
  lettersOf('f'),
  lettersOf('rR'),
  lettersOf('neE'),
]
/** Whether one of these letters stands among those of an option like -nR. */
const hasLetter = (word: string, letters: Letters): boolean =>
  word[0] === '-' && hasOne(word.slice(1, endOf(word, NAME, 1)), letters)

/** Whether a command gives something of the place where it runs, and of no other one. */
function isOfOwn([first = '', ...args]: readonly string[]): boolean {
  const program = programOf(first)
  const [what = '', how = ''] = args
  if (program === 'mktemp') return true
  if (program === 'git') {
    if (what === 'rev-parse')
      return !args.some((word) => ['--show', '--git', '--absolute'].some((start) => word.startsWith(start)))
    return what === 'symbolic-ref' || (what === 'branch' && how === '--show-current' && args.length === 2)
  }
  const isElse = (word: string, before = '') =>
    hasOne(word, OPENS) && !TEXTS.has(before) && !(FILTER.has(before) && word.endsWith('.number'))
  if (args.some((word, n) => hasLetter(word, OF_REPOSITORY) || word.startsWith('--repo') || isElse(word, args[n - 1])))
    return false
  if (program === 'npm' || program === 'pnpm') return what === 'pack'
  if (program !== 'gh') return false
  if (what === 'pr' && how === 'create') return true
  const fields = args[args.indexOf('--json') + 1]?.split(',') ?? []
  const isLook = (what === 'pr' || what === 'repo') && (how === 'view' || how === 'list')
  return isLook && fields.every((one) => FIELDS.has(one))
}

const CUTS = setOf('head tail cut')
const PICKS = setOf('grep sed awk jq')
const BEFORE_SLASH = lettersOf([...NAME, '.'].join(''))
/** Whether a command only takes something out of what a pipe gives it: a file would be one word more. */
export function takesOut([first = '', ...args]: readonly string[]): boolean {
  const program = programOf(first)
  const words = args.filter((word) => word[0] !== '-' && !isOf(word, DIGITS))
  if (program === 'tr') return true
  if (CUTS.has(program)) return words.every((word) => word.length === 1)
  const isOfFile = (word: string) =>
    hasLetter(word, OF_FILE) || (word.startsWith('--') && (word.includes('file') || word.includes('recursive')))
  if (!PICKS.has(program) || args.some(isOfFile)) return false
  if (program === 'grep' && args.some((word) => hasLetter(word, OF_FOLDERS))) return false
  // Nor may it write something else to it, like the address of another repository.
  const [said = '', ...more] = words
  const isPath = [...placesWith(said, '/')].some(
    (at) => BEFORE_SLASH.has(said[at - 1] ?? '') && NAME.has(said[at + 1] ?? ''),
  )
  return words.length === 1 && more.length === 0 && !isPath
}

const UP = new Set(['.', '..', OWN, TOP])
/** What a command says of a place, of which it finds the folder or the name. */
function placeOf([program = '', ...args]: readonly string[]): string {
  if (program === 'echo') {
    const [option = ''] = args
    const isOption = option[0] === '-' && isOf(option.slice(1), OF_ECHO)
    const [said = '', ...more] = isOption ? args.slice(1) : args
    return more.length > 0 ? UNTOLD : said
  }
  const first = args.find((word) => !word.startsWith('-')) ?? '.'
  if (program === 'basename') return first[0] === '.' || first[0] === '‹' ? ITS : basename(first)
  if (program !== 'dirname') return first
  return UP.has(first.split('/').at(-1) ?? '') ? `${first}/..` : dirname(first)
}

/** The first of some words as they are shown, with the quotes around it. */
function firstShown(words: string): string {
  if (words[0] !== '"') return words.slice(0, nextOf(words, BLANKS))
  let at = 1
  while (at < words.length && words[at] !== '"') at += words[at] === '\\' ? 2 : 1
  return words.slice(0, at + 1)
}

/** The part of the line that a $( … ) of a command is, where another command stands in it. */
function insideOf(inner: Call, { part }: Call): Part | null {
  let at = part ? (inner.part ?? null) : null
  while (at !== null && at.within !== part) at = at.within
  return at
}

/** The values of the variables in some texts, whose commands are read first and then asked for. */
class Values {
  readonly #given = new Map([['HOME', [homedir()]]])
  /** The commands in each $( … ), by its number, and what it gives. */
  readonly #inside: Call[][] = []
  readonly #found = new Map<number, string[] | null>()
  /** How many of these are asked for now, each by the one before it. */
  #asked = 0
  /** The commands that somebody asks for, by their words as the policy shows them: these do not say what a $( … ) in it is. */
  readonly #shown = new Map<string, Call>()
  /** How these begin, because nobody has to know how all the others look there. */
  readonly #asks: ReadonlySet<string>

  constructor(asked: readonly string[]) {
    this.#asks = new Set(asked.map(firstShown))
  }

  /** The commands of a text, in which each $( … ) stands by its number. `null`: nobody can read them. */
  read(text: string, dialect: Dialect): Call[] | null {
    let calls: Call[]
    try {
      calls = callsIn(text, dialect)
    } catch {
      return null
    }
    // What runs in a $( … ) stands right before the command that has it, which takes it from here.
    const waiting: Call[] = []
    return calls.map((call) => {
      const inside = new Map<Part, Call[]>()
      for (let last = waiting.at(-1); last; last = waiting.at(-1)) {
        const part = insideOf(last, call)
        if (part === null) break
        inside.set(part, [last, ...(inside.get(part) ?? [])])
        waiting.pop()
      }
      // The files of its < and > stand last, and say nothing of where it goes.
      const own = this.#numbered(call.words, [...inside.values()].toReversed()).slice(0, ownWords(call).length)
      const words = own.filter((word) => !NOWHERE[dialect].has(dialect === 'sh' ? word : folded(word)))
      const read = { ...call, words: dialect === 'cmd' ? words.map(ofCmd) : words }
      waiting.push(read)
      if (!this.#asks.has(wordsShown(call.words.slice(0, 1)))) return read
      // Of two that look the same there, like with a file after > and without that, the one counts that says more.
      const shown = wordsShown(call.words)
      if (words.length >= (this.#shown.get(shown)?.words.length ?? 0)) this.#shown.set(shown, read)
      return read
    })
  }

  /** What runs in a $( … ), by its number. */
  inside = (number: number): readonly Call[] => this.#inside[number] ?? []

  /** The command that the policy shows with such words. */
  shown = (words: string): Call | undefined => this.#shown.get(words)

  /** What runs in each $( … ) of a command, whose words may say a place of it too, and in those of these. */
  within({ words }: Call): Call[] {
    const numbers = words.flatMap((word) => standsIn(word).flatMap(({ number }) => number ?? []))
    return numbers.flatMap((number) => (this.#inside[number] ?? []).flatMap((call) => [...this.within(call), call]))
  }

  /** Words with the number of each $( … ) in them. Where one of these is only text, nobody can tell which are not. */
  #numbered(words: readonly string[], inside: readonly Call[][]): string[] {
    let count = 0
    const from = this.#inside.length
    const numbered = words.map((word) => withSubstitutions(word, () => `$(${from + count++})`))
    if (count !== inside.length) return words.map((word) => withSubstitutions(word, () => UNTOLD))
    this.#inside.push(...inside)
    return numbered
  }

  /** What commands give their variables, each with all that it may be. */
  give(calls: readonly Call[]): void {
    const add = (name: string, value: string) => {
      const values = this.#given.get(name) ?? []
      // With one more than that nobody can tell it, however many come.
      if (values.length <= MOST_VALUES) values.push(value.length > LONGEST ? UNTOLD : value)
      this.#given.set(name, values)
    }
    for (const { words } of calls) {
      const [first = '', name = '', of] = words
      if (LOOPS.has(first)) for (const value of of === 'in' ? words.slice(3) : [UNTOLD]) add(name, value)
      else if (READS.has(first)) for (const word of words) add(word, UNTOLD)
      else
        for (const word of words) {
          const set = assignmentOf(word)
          if (!set && !SETS.has(word) && !word.startsWith('-')) break
          // What is added to a value, or is one of several, is not all of it.
          if (set) add(set.name, set.isPart ? UNTOLD : set.value)
        }
    }
  }

  /** A command in each way in which it may run, so that each value of its words is in one of them. */
  waysOf({ words }: Call): string[][] {
    const values = words.map((word) => (isOpen(word) ? this.#of(word) : null))
    const most = values.reduce((count, those) => Math.max(count, those?.length ?? 0), 0)
    if (most === 0) return [words]
    // Options in a variable are words of their own, like FLAGS="-R me/shop".
    const apart = (value: string) => (value[0] === '-' && hasGap(value) ? wordsIn(value) : value)
    return Array.from({ length: most }, (_, n) =>
      words.flatMap((word, at) => {
        const those = values[at]
        return those ? apart(those[Math.min(n, those.length - 1)] ?? '') : word
      }),
    )
  }

  /** What a word may be. What nobody can tell stays in it as it is. */
  #of(word: string): string[] {
    let all = [word]
    for (let deep = 0; deep < DEEP && all.some(isOpen); deep++) {
      const next: string[] = []
      for (const one of all) {
        if (one.length > LONGEST) return [UNTOLD]
        const plain = withItself(one)
        const [known] = standsIn(plain).flatMap(({ text: stands, number, name, usual }) => {
          // What comes in as $1 nobody can tell, and another one that nothing sets is what the script takes then.
          const isUsual = usual !== undefined && !DIGITS.has(name[0] ?? '')
          const given = number === undefined ? this.#given.get(name) : this.#foundBy(number)
          const values = given ?? (number !== undefined ? [UNTOLD] : isUsual ? [usual] : undefined)
          return values ? [{ stands, values }] : []
        })
        if (next.length + (known?.values.length ?? 1) > MOST_VALUES) return [UNTOLD]
        next.push(...(known?.values.map((value) => plain.replace(known.stands, () => value)) ?? [plain]))
      }
      if (next.join('\n') === all.join('\n')) break
      all = next
    }
    return all
  }

  /** What a $( … ) gives: a place that it finds, or something of its own, and `null` for anything else. */
  #foundBy(number: number): string[] | null {
    const known = this.#found.get(number)
    if (known !== undefined || this.#asked >= DEEP) return known ?? null
    // What asks for itself, like A=$(dirname "$A"), nobody can tell.
    this.#found.set(number, null)
    this.#asked++
    let found: string[] | null = ['.']
    /** What was printed already: what comes after that adds to it, like in echo web || echo api. */
    let said: string[] = []
    // One after the other, like cd "$(dirname "$0")/.." && pwd.
    for (const [n, call] of (this.#inside[number] ?? []).entries()) {
      const ways = this.waysOf(call)
      const [line, program] = [call.words.join(' '), call.words[0] ?? '']
      if (FINDS.has(program)) found = ways.some((words) => words.some(isOpen)) ? null : [...said, ...ways.map(placeOf)]
      else if (line === BEGINS) found = found.map((place) => (place === '.' ? TOP : place))
      else if (ways.every(isOfOwn)) found = [...said, ITS]
      else if (!STAYS.has(program) && !(n > 0 && call.piped && ways.every(takesOut))) found = null
      if (found === null) break
      if (program !== 'cd') said = found
    }
    this.#asked--
    this.#found.set(number, found)
    return found
  }
}

/**
 * The commands of a text of sh, each in its place, in whose words a $( … ) stands by its number, and `inside` what runs in
 * that. `null`: nobody can read it.
 */
export function numberedIn(text: string): { calls: Call[]; inside: (number: number) => readonly Call[] } | null {
  const values = new Values([])
  const calls = values.read(text, 'sh')
  return calls && { calls, inside: values.inside }
}

/**
 * Where a word leads that does no more than find a place: `from` the folder of its script (`OWN`), from where its repository
 * begins (`TOP`) or from where it runs, a dot, and `to` each name and each .. behind that. `null`: it says anything else, like
 * $(cat "$PWD/where"), or nobody can tell it, like $PWD/$NAME.
 */
export function leadsFrom(word: string): { from: string; to: string[] } | null {
  if (!isOfShell(word) && !word.includes('%')) return null
  const values = new Values([])
  try {
    const call = values.read(`: "${withCd(word.replaceAll('\\', '/'))}"`, 'sh')?.at(-1)
    const [way = [], ...others] = call ? values.waysOf(call) : []
    const [from = '', ...to] = way[1]?.split('/') ?? []
    const isFound = way.length === 2 && others.length === 0 && [OWN, TOP, '.'].includes(from)
    return isFound && !to.some(isOpen) ? { from, to: to.filter((part) => part !== '' && part !== '.') } : null
  } catch {
    return null
  }
}

/**
 * Of each text the words of its commands, in each way in which they may run, with the values that all of `texts` give their
 * variables: a line gives them to the scripts that it runs. `more`: commands of these texts by themselves. `null` for a
 * text that nobody can read, or no more.
 */
export function commandsIn(
  texts: readonly ShellText[],
  more: readonly ShellText[],
): { texts: (string[][] | null)[]; more: string[][] } {
  const values = new Values(more.map(({ text }) => text))
  let left = MOST_COMMANDS
  const read = ({ text, dialect }: ShellText) => {
    const calls = left > 0 ? values.read(text, dialect) : null
    left -= calls?.length ?? 0
    return { calls: left < 0 ? null : calls, dialect }
  }
  const all = texts.map(read)
  left = MOST_COMMANDS
  const steps = more.map((one) => {
    const shown = values.shown(one.text)
    return { ...one, calls: shown ? [...values.within(shown), shown] : (read(one).calls ?? []) }
  })
  for (const { calls } of all) values.give(calls ?? [])
  const ways = (calls: readonly Call[], dialect: Dialect) => {
    const words = calls.flatMap((call) => values.waysOf(call))
    // PowerShell and cmd take \ like /, on every system.
    return dialect === 'sh' ? words : words.map((each) => each.map((word) => word.replaceAll('\\', '/')))
  }
  return {
    texts: all.map(({ calls, dialect }) => calls && ways(calls, dialect)),
    more: steps.flatMap(({ calls, dialect }) => ways(calls, dialect)),
  }
}
