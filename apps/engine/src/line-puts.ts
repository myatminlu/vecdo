// What sh puts into a line that its words do not show, for the short list of lines that run at once (plain-lines.ts). It is
// read letter by letter and without a pattern, and it knows only what does no harm: a line with anything else counts as
// one that it does not know, which only costs the seconds in which a model reads it (line-reader.ts).

/**
 * Into which commands of a line of sh the shell may put words that do not stand there, by all of the words of these: it
 * makes more than one of $x and $( … ) without quotes, at each blank in the value, and looks for files by a word that
 * begins with *, ? or [, or makes several of one with {, as in git log {--output=x,HEAD}. So one of them may be an option.
 *
 * `plain` are the variables whose values are one plain word each, so that $x without quotes is one too.
 *
 * `null` where it may run something that stands in a value and not in the line: numbers, in which bash runs the $( … ) of
 * a value like a[$(…)], as in $((n + 1)); a value that it reads as a line, as in ${x@P}; one that it sets by the way, as
 * in ${PATH:=…}; what a heredoc without quotes has in it; and `…`, $'…' and what does not end.
 */
export function putsInto(line: string, plain: ReadonlySet<string>): ReadonlySet<string> | null {
  try {
    return new Reading(line, plain).all()
  } catch (error) {
    if (error instanceof Unknown) return null
    throw error
  }
}

class Unknown extends Error {}

/** A heredoc whose text comes after the line: the word that ends it, <<- before it, and no quotes around it. */
interface Heredoc {
  end: string
  tabs: boolean
  expands: boolean
}

const SMALL = 'abcdefghijklmnopqrstuvwxyz'
const DIGITS = '0123456789'
const IN_NAMES = new Set(`${SMALL}${SMALL.toUpperCase()}${DIGITS}_`)
/** What the end of a heredoc may be called. */
const IN_ENDS = new Set([...IN_NAMES, '-', '.'])
/** Between two words, and of these between two commands. */
const BETWEEN = new Set([' ', '\t', '\n', ';', '|', '&', '<', '>'])
const ENDS = new Set(['\n', ';', '|', '&'])

class Reading {
  readonly #line: string
  readonly #plain: ReadonlySet<string>
  #at = 0
  /** All words of the commands into which the shell may put others. */
  readonly #into = new Set<string>()
  /** The shell may put others into the command that is read now. */
  #puts = false
  /** The line has a case, whose patterns end with a ) of their own. */
  #cases = false

  constructor(line: string, plain: ReadonlySet<string>) {
    this.#line = line
    this.#plain = plain
  }

  all(): ReadonlySet<string> {
    this.#commands(false)
    return this.#into
  }

  #letter(more = 0): string {
    return this.#line[this.#at + more] ?? ''
  }

  /** Past the next `what`, and all that stands before it. */
  #past(what: string): string {
    const end = this.#line.indexOf(what, this.#at)
    if (end < 0) throw new Unknown()
    const before = this.#line.slice(this.#at, end)
    this.#at = end + what.length
    return before
  }

  #name(letters = IN_NAMES): string {
    const from = this.#at
    while (letters.has(this.#letter())) this.#at++
    return this.#line.slice(from, this.#at)
  }

  /** Commands up to the end of the line, or in $( … ) and ( … ) up to the ) that ends them. */
  #commands(inside: boolean): void {
    const outside = this.#puts
    this.#puts = false
    /** The words of the command so far, and the one that is read, without its quotes: `null` before it begins. */
    let words: string[] = []
    let word: string | null = null
    let heredocs: Heredoc[] = []
    const endWord = () => {
      if (word !== null) words.push(word)
      word = null
    }
    const endCommand = () => {
      endWord()
      if (this.#puts) for (const each of words) this.#into.add(each)
      this.#puts = false
      words = []
    }
    /** The end of a line in one word or in ( … ), after which it is not clear where the text of a heredoc begins. */
    const isOneLine = (from: number) => {
      if (heredocs.length > 0 && this.#line.slice(from, this.#at).includes('\n')) throw new Unknown()
    }
    while (this.#at < this.#line.length) {
      const letter = this.#letter()
      const from = this.#at
      // No other blank ends a word for the shell, but may for who reads the line.
      const isBlank = letter === ' ' || letter === '\n' || letter === '\t'
      if (letter === '`' || letter === '\x7f' || (letter < ' ' && !isBlank)) throw new Unknown()
      if (letter > '\x7f' && letter.trim() === '') throw new Unknown()
      if (letter === '<' && this.#letter(1) === '<' && this.#letter(2) !== '<') {
        endWord()
        heredocs.push(this.#endOfHeredoc())
      } else if (BETWEEN.has(letter)) {
        this.#at++
        if (ENDS.has(letter)) endCommand()
        else endWord()
        if (letter !== '\n') continue
        for (const heredoc of heredocs) this.#heredoc(heredoc)
        heredocs = []
      } else if (letter === '\\') {
        if (this.#at + 1 >= this.#line.length) throw new Unknown()
        if (this.#letter(1) !== '\n') word = `${word ?? ''}${this.#letter(1)}`
        this.#at += 2
      } else if (letter === "'" || letter === '"') {
        this.#at++
        word = `${word ?? ''}${letter === '"' ? this.#quoted() : this.#past("'")}`
        isOneLine(from)
      } else if (letter === '$') {
        this.#variable(false)
        word = `${word ?? ''}$`
        isOneLine(from)
      } else if (letter === '#' && word === null) {
        const end = this.#line.indexOf('\n', from)
        this.#at = end < 0 ? this.#line.length : end
      } else if (letter === '(') {
        // (( … )) works out numbers, and *( … ) and x=( … ) are no commands.
        const isFunction = this.#letter(1) === ')'
        if (this.#letter(1) === '(' || (word !== null && !isFunction)) throw new Unknown()
        this.#at++
        endWord()
        this.#commands(true)
        isOneLine(from)
      } else if (letter === ')') {
        if ((!inside && !this.#cases) || heredocs.length > 0) throw new Unknown()
        this.#at++
        endCommand()
        if (!inside) continue
        this.#puts = outside
        return
      } else {
        // In $( … ) the ) after a pattern of a case would count as the end.
        if (word === null && this.#isWord('case')) {
          if (inside) throw new Unknown()
          this.#cases = true
        }
        if (!word && this.#looksForMore(letter)) this.#puts = true
        word = `${word ?? ''}${letter}`
        this.#at++
      }
    }
    if (inside || heredocs.length > 0) throw new Unknown()
    endCommand()
  }

  #isWord(word: string): boolean {
    return this.#line.startsWith(word, this.#at) && BETWEEN.has(this.#letter(word.length))
  }

  /**
   * Whether the shell looks for files by a word that begins so, or makes several of it: not by {}, the { of a group, and
   * the programs [ and [[.
   */
  #looksForMore(letter: string): boolean {
    const next = this.#letter(1)
    const isAlone = next === '' || BETWEEN.has(next)
    if (letter === '{') return !isAlone && next !== '}'
    if (letter === '[') return !isAlone && !(next === '[' && BETWEEN.has(this.#letter(2)))
    return letter === '*' || letter === '?'
  }

  /** The text in "…" up to its end, with a $ for each variable, which stays one word there. */
  #quoted(): string {
    let text = ''
    for (;;) {
      const letter = this.#letter()
      if (letter === '' || letter === '`') throw new Unknown()
      if (letter === '$') {
        this.#variable(true)
        text += letter
        continue
      }
      this.#at++
      if (letter === '"') return text
      text += letter === '\\' ? this.#letter() : letter
      if (letter === '\\') this.#at++
    }
  }

  /** A $, and what it puts in: `quoted` in "…", where that stays one word. */
  #variable(quoted: boolean): void {
    const next = this.#letter(1)
    let isOneWord = quoted
    this.#at++
    if (next === '(') {
      // $(( … )), a number.
      if (this.#letter(1) === '(') throw new Unknown()
      this.#at++
      this.#commands(true)
    } else if (next === '{') {
      this.#at++
      isOneWord ||= this.#plain.has(this.#inBraces())
    } else if (next === '[') throw new Unknown()
    else if (next === "'" || next === '"') {
      if (!quoted) throw new Unknown()
      return // a $ that stands at the end of the text
    } else if (next === '@' || next === '*') {
      // Also "$@" is as many words as there are.
      this.#at++
      this.#puts = true
    } else if (next === '?' || next === '#' || next === '$' || next === '!') {
      this.#at++
      return // numbers of the shell
    } else {
      const name = this.#name()
      if (name === '') return // a $ alone
      isOneWord ||= this.#plain.has(name)
    }
    // $x[…], where zsh works out a number.
    if (this.#letter() === '[') throw new Unknown()
    if (!isOneWord) this.#puts = true
  }

  /**
   * ${x}, ${#x}, and ${x} with a part taken away, put in another's place, or a text for one that is empty: the name of
   * the one that it puts in as it is, else nothing.
   */
  #inBraces(): string {
    if (this.#letter() === '#' && this.#letter(1) !== '}') this.#at++
    const name = this.#name()
    if (name === '') throw new Unknown()
    const how = this.#letter()
    const more = this.#past('}')
    if (more === '') return name
    for (const letter of more) if ('$`{"\'\\(\n'.includes(letter)) throw new Unknown()
    // Of a plain word a part from its front or its end is one too, but what is left may begin with a -.
    if (how === '%' || how === '#' || how === '/' || how === '-' || how === '+') return how === '%' ? name : ''
    if (how !== ':') throw new Unknown()
    // ${x:-text}, or ${x:1:3} and ${x: -3}, whose numbers may not be names.
    if (more[1] === '-' || more[1] === '+') return ''
    for (const letter of more) if (!`${DIGITS}: -`.includes(letter)) throw new Unknown()
    return ''
  }

  /** The << of a heredoc and the word after it, which ends its text: a plain one, with quotes around all of it or none. */
  #endOfHeredoc(): Heredoc {
    this.#at += 2
    const tabs = this.#letter() === '-'
    if (tabs) this.#at++
    while (this.#letter() === ' ' || this.#letter() === '\t') this.#at++
    const quote = this.#letter()
    const isQuoted = quote === "'" || quote === '"'
    if (isQuoted) this.#at++
    const end = this.#name(IN_ENDS)
    if (isQuoted && this.#letter() !== quote) throw new Unknown()
    if (isQuoted) this.#at++
    if (end === '' || !BETWEEN.has(this.#letter())) throw new Unknown()
    return { end, tabs, expands: !isQuoted }
  }

  /** Its text, up to the line that ends it. Without quotes around that word, the shell puts in what $ and ` name. */
  #heredoc({ end, tabs, expands }: Heredoc): void {
    for (;;) {
      if (this.#at >= this.#line.length) throw new Unknown()
      const stop = this.#line.indexOf('\n', this.#at)
      const line = this.#line.slice(this.#at, stop < 0 ? undefined : stop)
      this.#at = stop < 0 ? this.#line.length : stop + 1
      let from = 0
      while (tabs && line[from] === '\t') from++
      if (line.slice(from) === end) return
      if (expands && (line.includes('$') || line.includes('`'))) throw new Unknown()
    }
  }
}
