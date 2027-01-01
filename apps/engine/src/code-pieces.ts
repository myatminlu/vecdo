import { ABC, BLANKS, DIGITS, endOf, hasOne, isOf, lettersOf, NAME, nextOf } from './letters.ts'
import { type Token, tokensOfPython } from './only-edits.ts'

// Code taken apart as its language reads it, so that whoever looks for what it does never takes a text, a comment or a
// pattern of it for something that runs. What could be read in two ways, like a / behind a }, is not read at all.

/** What a text has where the code puts something in, like ${rev} and {rev}. */
export const PUT_IN = '\uE0F0'

/** A name, a text as the code has it then, or one sign. `line`: where one ends in Python. `other`: a number or a pattern. */
export interface Piece {
  kind: 'name' | 'text' | 'sign' | 'line' | 'other'
  text: string
}

/** So many texts in one another, like `${`${x}`}`, still count as something that somebody writes. */
const DEEPEST = 20
const LINE_ENDS = lettersOf('\n\r\u2028\u2029')
const SIGNS = lettersOf('{}()[];,<>=!+-*%&|^~?:.@#')
const CLOSES: ReadonlyMap<string, string> = new Map([
  ['(', ')'],
  ['[', ']'],
  ['{', '}'],
])
/** Behind these names an expression begins, so a / there begins a pattern and a < begins no comparison. */
const BEFORE_EXPRESSION = new Set(
  'return typeof case in of delete void throw new instanceof do else yield await extends default'.split(' '),
)
/** What stands in brackets behind these is over with them, and something else begins. */
const HEADS = new Set(['if', 'while', 'for', 'with'])

const isOfName = (letter: string): boolean =>
  NAME.has(letter) || letter === '$' || (letter > '\u007f' && !BLANKS.has(letter))

/**
 * What code of JavaScript or TypeScript says: first the code itself, and then each expression that stands in a text, like
 * that of `${…}`. `null` where it cannot tell for sure what is a text in it, like between the tags of JSX.
 */
export function piecesOfScript(code: string): Piece[][] | null {
  const script = new Script(code)
  return script.isRead() ? script.parts : null
}

class Script {
  readonly parts: Piece[][] = []
  readonly #code: string
  #at = 0

  constructor(code: string) {
    this.#code = code
    // The line by which a system finds the program for a file.
    if (code.startsWith('#!')) this.#at = nextOf(code, LINE_ENDS)
  }

  /** Reads all of it, or up to the } that ends what stands in a text. */
  isRead(depth = 0): boolean {
    const code = this.#code
    const pieces: Piece[] = []
    this.parts.push(pieces)
    /** What closes each open bracket, and whether it is the head of something like if ( … ). */
    const open: { sign: string; isHead: boolean }[] = []
    let isBehindHead = false
    while (this.#at < code.length) {
      const letter = code[this.#at] ?? ''
      const next = code[this.#at + 1] ?? ''
      if (BLANKS.has(letter)) {
        this.#at++
        continue
      }
      if (letter === '/' && next === '/') {
        this.#at = nextOf(code, LINE_ENDS, this.#at)
        continue
      }
      if (letter === '/' && next === '*') {
        const end = code.indexOf('*/', this.#at + 2)
        if (end < 0) return false
        this.#at = end + 2
        continue
      }
      const isNew = isBehindHead || isBeforeExpression(pieces)
      isBehindHead = false
      if (letter === '/') {
        if (isNew === null) return false
        if (!isNew) this.#at++
        else if (!this.#isPattern()) return false
        pieces.push(isNew ? { kind: 'other', text: '' } : { kind: 'sign', text: letter })
      } else if (letter === '"' || letter === "'" || letter === '`') {
        const text = letter === '`' ? this.#template(depth, isRaw(pieces)) : this.#text(letter)
        if (text === null) return false
        pieces.push({ kind: 'text', text })
      } else if (DIGITS.has(letter) || (letter === '.' && DIGITS.has(next))) {
        const from = this.#at
        this.#number()
        pieces.push({ kind: 'other', text: code.slice(from, this.#at) })
      } else if (isOfName(letter)) {
        const from = this.#at
        while (this.#at < code.length && isOfName(code[this.#at] ?? '')) this.#at++
        pieces.push({ kind: 'name', text: code.slice(from, this.#at) })
      } else if (SIGNS.has(letter)) {
        // <div> and </div>, whose words are texts without quotes, and the comments of a page. Not the second < of <<.
        const mayOpen = isNew === true || (isNew === null && pieces.at(-1)?.text === '}')
        const isTag = letter === '<' && code[this.#at - 1] !== '<' && (mayOpen || next === '/')
        if (isTag || code.startsWith('<!--', this.#at)) return false
        const closes = CLOSES.get(letter)
        if (closes) open.push({ sign: closes, isHead: letter === '(' && isHead(pieces) })
        else if (letter === ')' || letter === ']' || letter === '}') {
          const last = open.pop()
          this.#at++
          if (!last) return letter === '}' && depth > 0
          if (last.sign !== letter) return false
          isBehindHead = last.isHead
          pieces.push({ kind: 'sign', text: letter })
          continue
        }
        pieces.push({ kind: 'sign', text: letter })
        this.#at++
      } else return false
    }
    return depth === 0 && open.length === 0
  }

  /** The text of '…' or "…", `null` where it does not end in its line. */
  #text(quote: string): string | null {
    let text = ''
    for (this.#at++; this.#at < this.#code.length; ) {
      const letter = this.#code[this.#at] ?? ''
      if (letter === quote) {
        this.#at++
        return text
      }
      if (letter === '\n' || letter === '\r') return null
      text += letter === '\\' ? this.#escaped() : letter
      if (letter !== '\\') this.#at++
    }
    return null
  }

  /** The text of `…`, with `PUT_IN` for each ${ }, whose expression is read as a part of its own. */
  #template(depth: number, staysRaw: boolean): string | null {
    let text = ''
    for (this.#at++; this.#at < this.#code.length; ) {
      const letter = this.#code[this.#at] ?? ''
      if (letter === '`') {
        this.#at++
        return text
      }
      if (letter === '\\') {
        const from = this.#at
        const escaped = this.#escaped()
        text += staysRaw ? this.#code.slice(from, this.#at) : escaped
      } else if (letter === '$' && this.#code[this.#at + 1] === '{') {
        this.#at += 2
        if (depth >= DEEPEST || !this.isRead(depth + 1)) return null
        text += PUT_IN
      } else {
        text += letter
        this.#at++
      }
    }
    return null
  }

  /** What stands for a \ and the letters that belong to it. */
  #escaped(): string {
    const { text, end } = escapedAt(this.#code, this.#at)
    this.#at = end
    return text
  }

  /** Goes behind a pattern like /a[/]b/g: `false` where it does not end in its line. */
  #isPattern(): boolean {
    let isInSet = false
    for (let at = this.#at + 1; at < this.#code.length; at++) {
      const letter = this.#code[at] ?? ''
      if (LINE_ENDS.has(letter)) return false
      if (letter === '\\') at++
      else if (letter === '[') isInSet = true
      else if (letter === ']') isInSet = false
      else if (letter === '/' && !isInSet) {
        this.#at = endOf(this.#code, ABC, at + 1)
        return true
      }
    }
    return false
  }

  #number(): void {
    const code = this.#code
    this.#at = endOf(code, NAME, this.#at)
    // 1.5 and 1., but of 1..toFixed() only the first dot.
    if (code[this.#at] === '.') this.#at = endOf(code, NAME, this.#at + 1)
  }
}

/** Whether ( stands behind if, while, for or with, and not behind a name like that of something else. */
const isHead = (pieces: readonly Piece[]): boolean => {
  const last = pieces.at(-1)
  return last?.kind === 'name' && HEADS.has(last.text) && !isDot(pieces.at(-2))
}
const isDot = (piece: Piece | undefined): boolean => piece?.kind === 'sign' && piece.text === '.'
/** Whether String.raw stands before a text, in which a \ is one. */
const isRaw = (pieces: readonly Piece[]): boolean =>
  pieces.at(-1)?.text === 'raw' && isDot(pieces.at(-2)) && pieces.at(-3)?.text === 'String'

/** Whether an expression begins behind these pieces, `null` where nobody can tell it from them alone. */
function isBeforeExpression(pieces: readonly Piece[]): boolean | null {
  const last = pieces.at(-1)
  if (last === undefined) return true
  if (last.kind === 'name') return BEFORE_EXPRESSION.has(last.text) && !isDot(pieces.at(-2))
  if (last.kind !== 'sign') return false
  if (last.text === ')' || last.text === ']') return false
  // Behind a block something begins, and behind an object it goes on.
  if (last.text === '}') return null
  const before = pieces.at(-2)
  const isTwice = (last.text === '+' || last.text === '-') && before?.kind === 'sign' && before.text === last.text
  // n++ / 2, and n! / 2 of TypeScript.
  return isTwice || (last.text === '!' && isBeforeExpression(pieces.slice(-3, -1)) === false) ? null : true
}

const ESCAPES: ReadonlyMap<string, string> = new Map([
  ['n', '\n'],
  ['t', '\t'],
  ['r', '\r'],
  ['b', '\b'],
  ['f', '\f'],
  ['v', '\v'],
])
const HEX = lettersOf('0123456789abcdefABCDEF')
const OCTAL = lettersOf('01234567')

/** The letter that \x67, \u0067 or \n stands for, and where that ends. In Python a \ before another letter stays. */
function escapedAt(code: string, at: number, isPython = false): { text: string; end: number } {
  const letter = code[at + 1] ?? ''
  const from = at + 2
  if (OCTAL.has(letter)) {
    // \0 and \147, of which the first digit of three is 3 at most.
    const end = Math.min(endOf(code, OCTAL, at + 1), at + (letter < '4' ? 4 : 3))
    return { text: String.fromCodePoint(Number.parseInt(code.slice(at + 1, end), 8)), end }
  }
  const long = letter === 'u' && code[from] === '{' ? code.indexOf('}', from) : -1
  const size = letter === 'x' ? 2 : letter === 'u' ? 4 : letter === 'U' && isPython ? 8 : 0
  const hex = long > 0 ? code.slice(from + 1, long) : code.slice(from, from + size)
  if ((size > 0 || long > 0) && isOf(hex, HEX) && (long > 0 || hex.length === size)) {
    const number = Number.parseInt(hex, 16)
    return { text: number <= 0x10ffff ? String.fromCodePoint(number) : '', end: long > 0 ? long + 1 : from + size }
  }
  if (letter === '\r' && code[from] === '\n') return { text: '', end: from + 1 }
  if (LINE_ENDS.has(letter)) return { text: '', end: from }
  // A letter by its name, like \N{DIGIT ONE}, which nobody looks up here.
  const named = isPython && letter === 'N' && code[from] === '{' ? code.indexOf('}', from) : -1
  if (named > 0) return { text: PUT_IN, end: named + 1 }
  const known = isPython && letter === 'a' ? '\u0007' : ESCAPES.get(letter)
  const stays = isPython && known === undefined && !['\\', "'", '"'].includes(letter)
  return { text: known ?? (stays ? `\\${letter}` : letter), end: from }
}

/** The same of Python: first the code itself, and then each expression of a text like f'{rev}:name'. */
export function piecesOfPython(code: string): Piece[][] | null {
  const tokens = tokensOfPython(code)
  if (tokens === null) return null
  const parts: Piece[][] = []
  take(tokens, parts)
  return parts
}

function take(tokens: readonly Token[], parts: Piece[][]): void {
  const pieces: Piece[] = []
  parts.push(pieces)
  for (let at = 0; at < tokens.length; at++) {
    const { kind, text, prefix = '', puts = [] } = tokens[at] as Token
    if (kind !== 'text') {
      pieces.push({ kind: kind === 'number' ? 'other' : kind, text })
      continue
    }
    pieces.push({ kind: 'text', text: textOfPython(text, prefix) })
    // What an f'…' puts in stands behind it as well, in brackets, which is no word of what it is given to.
    for (const each of puts) {
      take(each, parts)
      at += each.length + 2
    }
  }
}

const FORMATS = lettersOf('ftFT')
const RAW = lettersOf('rR')
function textOfPython(body: string, prefix: string): string {
  const puts = hasOne(prefix, FORMATS)
  const isRaw = hasOne(prefix, RAW)
  let text = ''
  for (let at = 0; at < body.length; ) {
    const letter = body[at] ?? ''
    if (letter === '\\' && !isRaw) {
      const escaped = escapedAt(body, at, true)
      text += escaped.text
      at = escaped.end
    } else if (puts && letter === '{' && body[at + 1] !== '{') {
      let depth = 0
      do {
        if (body[at] === '{') depth++
        if (body[at] === '}') depth--
        at++
      } while (depth > 0 && at < body.length)
      text += PUT_IN
    } else {
      text += letter
      // {{ and }} stand for one of them.
      at += puts && (letter === '{' || letter === '}') ? 2 : 1
    }
  }
  return text
}
