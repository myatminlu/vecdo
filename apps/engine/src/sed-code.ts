import { cutAt, DIGITS, endOf, isOf, type Letters, lettersOf, NAME, nextOf, PLAIN } from './letters.ts'

// What sed runs. Only the one of GNU runs anything: its command e runs a line of sh, and s with the flag e runs the line
// that it has just changed. So the words and the code of sed are read here as that one reads them, letter by letter. An e
// in a pattern, in a text or in the name of a file is no command, and one that stands behind a pattern, after a number
// without a gap or in the next piece of the code is.

export interface SedCode {
  /** Each text that it may take for its code. */
  codes: string[]
  /** The files from which it reads code. */
  files: string[]
}

type Takes = 'code' | 'file' | 'else'

const SHORT: Readonly<Record<string, Takes>> = { e: 'code', f: 'file', l: 'else' }
const LONG: Readonly<Record<string, Takes>> = { expression: 'code', file: 'file', 'line-length': 'else' }
/** The long options without a value of their own, because the beginning of one names it where no other one begins so. */
const LONG_ALONE = [
  ...['in-place', 'quiet', 'silent', 'regexp-extended', 'separate', 'unbuffered', 'null-data', 'zero-terminated'],
  ...['posix', 'debug', 'sandbox', 'follow-symlinks', 'binary', 'help', 'version'],
]
const LONG_NAMES = [...Object.keys(LONG), ...LONG_ALONE]
const EQUALS = lettersOf('=')

/** The option of a word that takes a value, with that value where it stands in the word as well. */
function optionIn(word: string): { takes: Takes; value?: string } | null {
  if (word.startsWith('--')) {
    const { before, after } = cutAt(word.slice(2), EQUALS)
    const names = LONG_NAMES.filter((name) => name.startsWith(before))
    const [name = ''] = names.includes(before) ? [before] : names.length === 1 ? names : []
    const takes = LONG[name]
    return takes ? { takes, ...(after === undefined ? {} : { value: after }) } : null
  }
  for (let at = 1; at < word.length; at++) {
    const letter = word[at] ?? ''
    // What stands behind -i is the ending of the copies that it keeps.
    if (letter === 'i') return null
    const takes = SHORT[letter]
    if (takes) return { takes, ...(at + 1 < word.length ? { value: word.slice(at + 1) } : {}) }
  }
  return null
}

/** Whether a word may not be the code although it is the first one: the ending that -i of macOS takes, or a value that may be options or nothing. */
const mayBeNoCode = (word: string): boolean =>
  word === '' || word.startsWith('$') || word.startsWith('`') || (word.startsWith('.') && isOf(word.slice(1), PLAIN))

/** What a call of sed takes for its code, and never a file that it only reads or changes. */
export function codeOfSed(args: readonly string[]): SedCode {
  const given: string[] = []
  const files: string[] = []
  const words: string[] = []
  /** The word before the first option with code: that one is the code where POSIXLY_CORRECT is set. */
  let before: string | undefined
  for (let n = 0; n < args.length; n++) {
    const word = args[n] ?? ''
    if (word === '--') {
      words.push(...args.slice(n + 1))
      break
    }
    if (word === '-' || !word.startsWith('-')) {
      words.push(word)
      continue
    }
    const option = optionIn(word)
    if (!option) continue
    const value = option.value ?? args[++n] ?? ''
    if (option.takes === 'else') continue
    if (given.length + files.length === 0) before = words[0]
    if (option.takes === 'code') given.push(value)
    else files.push(value)
  }
  if (given.length + files.length > 0)
    return { codes: [...(given.length > 0 ? [given.join('\n')] : []), ...(before ? [before] : [])], files }
  const [first = '', second] = words
  return { codes: [first, ...(second !== undefined && mayBeNoCode(first) ? [second] : [])], files }
}

/** What stands in a line of sh for what nobody knows before sed runs. */
const ANY = '$CODE'

const GAPS = lettersOf(' \t\r')
const BETWEEN = lettersOf(' \t\n\v\f\r;')
const LINE_END = lettersOf('\n')
/** What ends a label, and where a command may begin in code of which not every letter is known. */
const LABEL_ENDS = lettersOf(' \t\n\v\f\r;}#')
const BEGINS = lettersOf('\n;{}')

/** Its commands by what stands behind them: nothing, a number, the name of a file, a label and a text. */
const ALONE = lettersOf('=dDgGhHnNpPxzF}')
const WITH_NUMBER = lettersOf('lLqQ')
const WITH_FILE = lettersOf('rRwW')
const WITH_LABEL = lettersOf(':btTv')
const WITH_TEXT = lettersOf('aic')
const FLAGS = lettersOf('gpiI')
/** Patterns that take a whole line, so that nothing of it is left beside what s puts there. */
const WHOLE_LINE = new Set(['.*', '^.*', '.*$', '^.*$'])

/**
 * How versions of sed differ in where a pattern ends: whether the letter that ends it is one of the pattern in […], and
 * right behind \c.
 */
interface Version {
  sets: boolean
  controls: boolean
}
const VERSIONS: readonly Version[] = [
  { sets: true, controls: true },
  { sets: true, controls: false },
  { sets: false, controls: false },
]

class Code {
  readonly ran: string[] = []
  readonly #code: string
  readonly #version: Version
  #at = 0
  /** How many letters it may still look at, so that no text keeps it busy for long. */
  #left: number

  constructor(code: string, version: Version) {
    this.#code = code
    this.#version = version
    this.#left = 64 * code.length + 4096
  }

  /** Reads all of it, and says whether it is code of sed from its first letter to its last. */
  isRead(): boolean {
    for (;;) {
      this.#skip(BETWEEN)
      if (this.#at >= this.#code.length) return true
      if (!this.#command()) return false
    }
  }

  /** Reads what stands at each place where a command may begin. */
  search(): this {
    for (let from = 0; from < this.#code.length; from = nextOf(this.#code, BEGINS, from) + 1) {
      this.#at = from
      this.#skip(BETWEEN)
      from = this.#at
      this.#command()
      if (this.#left < 0) {
        this.ran.push(ANY)
        break
      }
    }
    return this
  }

  #go(to: number): void {
    this.#left -= Math.max(1, to - this.#at)
    this.#at = to
  }

  #skip(letters: Letters): void {
    this.#go(endOf(this.#code, letters, this.#at))
  }

  #takes(letter: string): boolean {
    if (this.#code[this.#at] !== letter) return false
    this.#go(this.#at + 1)
    return true
  }

  /** One command with its addresses, and whether that is one. */
  #command(): boolean {
    const first = this.#address()
    if (first === 'broken') return false
    if (first === 'there') {
      this.#skip(GAPS)
      if (this.#takes(',')) {
        this.#skip(GAPS)
        if (this.#address() !== 'there') return false
        this.#skip(GAPS)
      }
    }
    while (this.#takes('!')) this.#skip(GAPS)
    const name = this.#code[this.#at] ?? ''
    this.#go(this.#at + 1)
    if (name === '{') return true
    if (ALONE.has(name)) return this.#ends()
    if (name === 's') return this.#changes()
    if (name === 'y') return this.#twoParts(false) !== null && this.#ends()
    if (WITH_NUMBER.has(name)) {
      this.#skip(GAPS)
      this.#skip(DIGITS)
      return this.#ends()
    }
    if (WITH_LABEL.has(name)) {
      this.#skip(GAPS)
      this.#go(nextOf(this.#code, LABEL_ENDS, this.#at))
      return true
    }
    if (WITH_FILE.has(name) || name === '#') {
      this.#go(nextOf(this.#code, LINE_END, this.#at))
      return true
    }
    if (WITH_TEXT.has(name)) {
      this.#text()
      return true
    }
    if (name !== 'e') return false
    this.ran.push(this.#text())
    return true
  }

  #address(): 'none' | 'there' | 'broken' {
    const letter = this.#code[this.#at] ?? ''
    if (this.#takes('$')) return 'there'
    if (DIGITS.has(letter) || letter === '+' || letter === '~') {
      this.#go(this.#at + 1)
      this.#skip(GAPS)
      this.#skip(DIGITS)
      this.#skip(GAPS)
      if (this.#takes('~')) this.#skip(GAPS)
      this.#skip(DIGITS)
      return 'there'
    }
    if (letter !== '/' && letter !== '\\') return 'none'
    this.#go(this.#at + 1)
    const end = letter === '/' ? '/' : (this.#code[this.#at] ?? '')
    if (letter === '\\') this.#go(this.#at + 1)
    if (this.#part(end, true) === null) return 'broken'
    this.#skip(GAPS)
    while (this.#takes('I') || this.#takes('M')) this.#skip(GAPS)
    return 'there'
  }

  /** What stands up to the letter that ends a part, which has to come in the same line. */
  #part(end: string, isPattern: boolean): string | null {
    const from = this.#at
    for (let at = from; at < this.#code.length; at++) {
      const letter = this.#code[at]
      if (letter === '\n') break
      if (letter === end) {
        this.#go(at + 1)
        return this.#code.slice(from, at)
      }
      if (letter === '\\') at += isPattern && this.#version.controls && this.#code[at + 1] === 'c' ? 2 : 1
      else if (letter === '[' && isPattern && this.#version.sets) {
        at = this.#endOfSet(at + 1)
        if (at < 0) break
      }
    }
    this.#left -= this.#code.length - from
    return null
  }

  /** Where the ] of a […] stands, or -1: one right at its beginning is a letter of it, and so are those in [:x:], [.x.] and [=x=]. */
  #endOfSet(from: number): number {
    let at = from
    if (this.#code[at] === '^') at++
    if (this.#code[at] === ']') at++
    let inner: 'no' | 'maybe' | 'yes' | 'ends' = 'no'
    let sign = ''
    for (; at < this.#code.length; at++) {
      const letter = this.#code[at] ?? ''
      if (letter === '\n') return -1
      if (letter === '[') {
        if (inner === 'no') inner = 'maybe'
        continue
      }
      if (letter === ']' && (inner === 'no' || inner === 'maybe')) return at
      const isSign = letter === '.' || letter === ':' || letter === '='
      if (isSign && inner === 'maybe') {
        sign = letter
        inner = 'yes'
      } else if (inner === 'yes' && letter === sign) inner = 'ends'
      else if (inner === 'maybe' || (inner === 'ends' && letter === ']')) inner = 'no'
      else if (inner === 'ends') inner = 'yes'
    }
    return -1
  }

  /** What stands behind s and y. */
  #twoParts(isPattern: boolean): { end: string; pattern: string; made: string } | null {
    const end = this.#code[this.#at] ?? ''
    this.#go(this.#at + 1)
    const pattern = this.#part(end, isPattern)
    const made = pattern === null ? null : this.#part(end, false)
    return pattern === null || made === null ? null : { end, pattern, made }
  }

  /** The command s, which runs the line that it changed where it has the flag e. */
  #changes(): boolean {
    const parts = this.#twoParts(true)
    if (!parts) return false
    let runs = false
    let isWhole = WHOLE_LINE.has(parts.pattern)
    for (;;) {
      this.#skip(GAPS)
      const flag = this.#code[this.#at] ?? ''
      if (flag === 'w') {
        this.#go(nextOf(this.#code, LINE_END, this.#at))
        break
      }
      if (flag === '$' || flag === '`') {
        // Flags that the shell puts there may be any.
        this.ran.push(ANY)
        this.#go(nextOf(this.#code, BEGINS, this.#at))
        break
      }
      if (flag === 'e') runs = true
      else if (DIGITS.has(flag) || flag === 'm' || flag === 'M') isWhole = false
      else if (!FLAGS.has(flag)) break
      this.#go(this.#at + 1)
    }
    if (!this.#ends()) return false
    if (!runs) return true
    // All of the line runs, not only what s put into it.
    this.ran.push(this.#asLine(parts.made, parts.end))
    if (!isWhole) this.ran.push(ANY)
    return true
  }

  /** What s puts in the place of a line, as a line of sh. */
  #asLine(made: string, end: string): string {
    let line = ''
    for (let at = 0; at < made.length; at++) {
      const letter = made[at] ?? ''
      if (letter !== '\\') line += letter === '&' ? ANY : letter
      else {
        const next = made[++at] ?? ''
        const isItself = next === end || next === '&' || next === '\\' || next === '\n'
        line += isItself ? next : next === 'n' ? '\n' : ANY
      }
    }
    return line
  }

  /** A text up to the end of its line, also over several ones, as a line of sh: one that is empty runs the line that sed has just read. */
  #text(): string {
    this.#skip(GAPS)
    let text = ''
    if (this.#takes('\\')) {
      // The letter behind it is the first one of the text, whatever it is, but for the end of the line.
      const first = this.#code[this.#at] ?? ''
      if (first !== '\n') text = first
      this.#go(this.#at + first.length)
    }
    let at = this.#at
    for (; at < this.#code.length && this.#code[at] !== '\n'; at++) {
      if (this.#code[at] !== '\\') text += this.#code[at]
      else text += this.#code[++at] === '\n' ? '\n' : ANY
    }
    this.#go(Math.min(at, this.#code.length))
    return text.trim() === '' ? ANY : text
  }

  /** Whether a command ends here. */
  #ends(): boolean {
    this.#skip(GAPS)
    const next = this.#code[this.#at]
    if (next === undefined || next === '}' || next === '#') return true
    if (next !== ';' && next !== '\n') return false
    this.#go(this.#at + 1)
    return true
  }
}

/** Whether the shell may put something into a text before sed gets it. */
function mayBeFilled(text: string): boolean {
  if (text.includes('`')) return true
  for (let at = text.indexOf('$'); at >= 0; at = text.indexOf('$', at + 1)) {
    const next = text[at + 1] ?? ''
    if (NAME.has(next) || next === '{' || next === '(') return true
  }
  return false
}

/** The lines of sh that code of sed runs, with $CODE for what nobody knows before, like one that it takes from a file. */
export function ranBySed(code: string): string[] {
  const all = () => VERSIONS.map((version) => new Code(code, version))
  // What one version of sed cannot read it does not run either. Where none can, or the shell fills something in, sed may
  // get other code than this, so a command counts wherever one may begin.
  const read = all().filter((each) => each.isRead())
  const found = read.length > 0 && !mayBeFilled(code) ? read : [...read, ...all().map((each) => each.search())]
  return [...new Set(found.flatMap(({ ran }) => ran))]
}
