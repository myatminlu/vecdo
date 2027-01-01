import { LineParts, type Part } from './parts.ts'
import { readPowerShell } from './powershell.ts'
import { countAt, cutAt, inBrackets, LONGEST } from './shell-sums.ts'

/** One program call inside a shell command, with the text that a heredoc feeds to it. */
export interface Call {
  words: string[]
  stdin: string
  /** Its input comes from the call before it, through a pipe, like psql in `cat reset.sql | psql`. */
  piped?: boolean
  /**
   * The call whose output a pipe gives it, like echo in `echo '…' | sh`. Missing when that is not one call, like the
   * output of ( … ) or { …; }, or of >( … ).
   */
  producer?: Call
  /** The files that it reads with <, and those it writes with > or >>, which are among its words too. */
  inputs?: string[]
  outputs?: string[]
  /** Those of `outputs` that it adds to, with >>. */
  appends?: string[]
  /** Its heredoc has a word without quotes after <<, so that $ and ` in it run when the line runs. */
  expands?: boolean
  /** `stdin` is of more than one heredoc or herestring: sh gives it the last of them alone, and zsh all. */
  several?: true
  /**
   * Its words with $ or ` in sh: true for one whose $ and ` are text wherever it is, as they came from single quotes or
   * after a \, like 'export PATH=$HOME/bin:$PATH', and false for one that the shell expands somewhere. $HOME and
   * ${HOME} in double quotes count as text too, like "$HOME/.local/bin": the home folder either way, unless the line sets
   * HOME, which the policy looks at.
   */
  literal?: Map<string, boolean>
  /**
   * Its words of sh with $, `, *, ?, [ or { as the shell reads them: `SPLITS` stands before a $ outside quotes, whose value
   * it parts into words, `SPREADS` before what it makes other words of, and `AS_TEXT` before a $ or ` that is text, like
   * that of '$x' or \$x. `null` for one that stands there twice, each time in other quotes.
   */
  marked?: Map<string, string | null>
  /**
   * The calls of the group ( … ) or { …; } that it ends or follows, whose output its > and >> get, like the echo calls
   * of ( echo; echo 'export PATH=…' ) >> ~/.zshrc; only on such a call.
   */
  group?: Call[]
  /** The calls of the group whose output a pipe gives it, like (crontab -l; echo '…') | crontab -. */
  fromGroup?: Call[]
  /** The first call of the loop, if or case that it ends, like done: what these print goes where its > or a pipe takes it. */
  since?: Call
  /**
   * The other calls of a group whose heredoc or herestring it reads: one that reads some of it leaves this one the rest,
   * like head -1 in { head -1; sh; } <<'EOF'.
   */
  shares?: Call[]
  /**
   * Its output goes elsewhere than where the line takes it: into a file with > or >>, or into another stream, like >&2
   * or >&-; not with 2> alone, like crontab -l 2>/dev/null.
   */
  redirected?: boolean
  /** It stands in $(…), `…` or <(…) of sh: what it prints is a word or a file of another call, which is not said here. */
  inside?: true
  /** In PowerShell, a variable that the line only shows, like $x: nothing of it runs, but what another shell puts there. */
  shown?: true
  /** The part of the line in which it stands; missing where all of the line runs in its order. */
  part?: Part
  /** The folder in which what runs it starts it, like start /d of cmd, from where the line is. */
  from?: string
}

/** The words of a call without the files of its < and >, which come last. */
export function ownWords({ words, inputs = [], outputs = [] }: Call): string[] {
  const files = inputs.length + outputs.length
  return files > 0 ? words.slice(0, -files) : words
}

/** What stands in `Call.marked` before a letter: no line that Vecdo reads has them itself. */
export const SPREADS = '\uE000'
export const SPLITS = '\uE001'
export const AS_TEXT = '\uE003'
/** What stands for a {, a comma, a } and a . outside quotes in a word while it is read, see `wordsOfBraces`. */
const OPENS = '\uE004'
const PARTS = '\uE005'
const CLOSES = '\uE006'
const DOT = '\uE007'
const BRACES: Record<string, string> = { '{': OPENS, ',': PARTS, '}': CLOSES, '.': DOT }
/** The text has a $ or `, which a shell of sh expands outside single quotes. */
const mayExpand = (text: string) =>
  text.length === 1 ? text === '$' || text === '`' : text.includes('$') || text.includes('`')
/** Text whose $ and ` the shell leaves as they are, with its marks. */
export const asText = (text: string) => text.replace(/[$`]/g, `${AS_TEXT}$&`)

/** $HOME and ${HOME}, see `Call.literal`. */
export const HOME_WORD = /\$(?:HOME(?!\w)|\{HOME\})/g

/**
 * The language of a command line: sh, which agents write on macOS and Linux and in Git Bash, or on Windows PowerShell,
 * which Codex, Antigravity and the PowerShell tool of Claude Code write there, and cmd.
 */
export type Dialect = 'sh' | 'powershell' | 'cmd'

/** A command line, or a script, with the shell that reads it: one of them may run a script of another. */
export interface ShellText {
  text: string
  dialect: Dialect
}

/**
 * Finds the program calls in a command line. Quoted text and the content of files that are written stay what they
 * are, so `git commit -m "explain git push"` is one call of `git commit`. Not a complete shell: it only has to be good
 * enough to see what an agent is about to do.
 */
export function callsIn(text: string, dialect: Dialect = 'sh'): Call[] {
  if (dialect === 'powershell') return nested(() => readPowerShell(text))
  if (dialect === 'cmd') return callsInCmd(text)
  return callsInSh(text)
}

/**
 * How deep $(…), `…`, <(…) and the groups of PowerShell may nest before Vecdo stops reading a line, which then counts
 * as one that it cannot read, as the re-review of ead0d89 found 20,000 of them overflow the stack.
 */
const MAX_NESTING = 64
let nesting = 0

/** A line that Vecdo cannot read, like one that nests deeper than `MAX_NESTING`. */
export class UnreadableLine extends Error {}

function nested<T>(read: () => T): T {
  if (nesting >= MAX_NESTING) throw new UnreadableLine('The line nests too deep to read.')
  nesting++
  try {
    return read()
  } finally {
    nesting--
  }
}

function callsInSh(text: string, outer?: LineParts): Call[] {
  return nested(() => readSh(text, outer))
}

/** The calls of what stands in $(…), `…` or <(…), see `Call.inside`. */
function callsInside(text: string, outer: LineParts): Call[] {
  const calls = callsInSh(text, outer)
  for (const call of calls) call.inside = true
  return calls
}

/** The words of sh after which a command begins, so that if, for, case and { are words of its own there too. */
const BEFORE = new Set(['if', 'then', 'else', 'elif', 'do', 'while', 'until', '!'])

function readSh(text: string, outer?: LineParts): Call[] {
  const calls: Call[] = []
  const parts = new LineParts(outer)
  /** A name stood before the ( that began last, and the () of a function ended last, whose body comes. */
  let names = false
  let isBody = false
  /** The line has a loop of zsh without do and done, like repeat 3 make or for x (a b) make, whose end is not looked for. */
  let isShort = false
  let call: Call = { words: [], stdin: '' }
  let word: string | null = null
  /** The word with its marks, see `Call.marked`, and with its braces, see `wordsOfBraces`. */
  let marked = ''
  let braced = ''
  /** How deep the word so far stands in the braces of a ${…}, which make no words. */
  let ofDollar = 0
  let heredocs: (Heredoc & { call: Call })[] = []
  /** Where the next word goes besides the words: the file of a < or of a >, or the text of a <<<, its input. */
  let redirect: 'in' | 'out' | 'string' | null = null
  /** The redirect is >>, which adds to its file. */
  let appending = false

  /** Which of the words of the call are files of < or >. */
  let files: boolean[] = []
  /**
   * The groups that are open, ( … ) and { …; }, with the pipe into them: every call in a group may read what the pipe
   * gives it, like sh in echo '…' | (cd /tmp && sh), as the re-review of ead0d89 found. `null` for one without a pipe.
   */
  const groups: {
    kind: '(' | '{' | 'k'
    pipe: { producer?: Call } | null
    start: number
    cases?: boolean
    /** After its then or do, where what it runs begins; and one that looks once at what it goes over, like for. */
    branched?: boolean
    goesOver?: boolean
    /** It runs until what it looks at goes well. */
    until?: boolean
  }[] = []
  /**
   * Where the pattern of a case begins in the words of the call, after its in or after ;;, until its ). It names what is
   * looked for, like *) or *.ts|*.js), and is no program. `null` anywhere else.
   */
  let pattern: number | null = null
  /** The group that the call ends, by its }, fi, done or esac: what goes into it with <, <<< or << goes to each call. */
  let closing: { start: number } | undefined
  /** The group ( … ) or { …; } that the call ends or follows: what it writes with > or >>, or into a pipe, see `group`. */
  let writing: { start: number } | undefined
  /** The calls of those groups with the call that ends them, which has their input. */
  const feeds: { from: Call; to: Call[] }[] = []
  /** The pipe of the group that a new call is in, unless a pipe of its own goes into it. */
  const inherit = () => {
    const pipe = groups.at(-1)?.pipe
    if (pipe && !call.piped) call = { ...call, piped: true, ...(pipe.producer ? { producer: pipe.producer } : {}) }
  }
  /** The pipe into the call, for a group that it starts, or that of the group around it. */
  const pipeOf = (): { producer?: Call } | null =>
    call.piped ? (call.producer ? { producer: call.producer } : {}) : (groups.at(-1)?.pipe ?? null)

  const endWord = () => {
    if (word !== null) {
      if (redirect === 'string') {
        if (call.stdin !== '' || heredocs.some((heredoc) => heredoc.call === call)) call.several = true
        call.stdin += `${word}\n`
      } else {
        // { as the first word starts a group, and } as the first word ends one; so do if, while, until, for, case and
        // select with fi, done and esac, whose calls all get the pipe into them, as the re-review of 65dbce5 found
        // echo '…' | if true; then sh; fi free (S-11).
        // Also after the words before a command, like do and then: do if …; fi; done.
        const begins = redirect === null && call.words.every((each, at) => files[at] !== true && BEFORE.has(each))
        // Not in the pattern of a case, like if), but for the esac that ends it.
        const first = begins && (pattern === null || word === 'esac')
        // Or in place of the do and done of a loop, as zsh reads for f (*) { …; }.
        const ofLoop = groups.at(-1)?.kind === 'k' && !groups.at(-1)?.branched
        if (first && word === '{') {
          groups.push({ kind: '{', pipe: pipeOf(), start: calls.length })
          parts.open(isBody ? 'later' : ofLoop ? 'maybe' : 'surely', ofLoop ? { loops: true } : {})
          isBody = false
        }
        // function f { …; }, whose { is not the first word.
        if (word === '{' && redirect === null && call.words[0] === 'function' && call.words.length === 2) {
          groups.push({ kind: '{', pipe: null, start: calls.length })
          parts.open('later')
        }
        // The calls of coproc { …; } or coproc NAME { …; } read what the line writes to the coproc later, like
        // >&"${COPROC[1]}" or print -p, which Vecdo does not follow: as from a pipe that Vecdo cannot read.
        if (word === '{' && redirect === null && atCoproc()) {
          groups.push({ kind: '{', pipe: {}, start: calls.length })
          parts.open('maybe')
        }
        if (first && word === '}' && groups.at(-1)?.kind === '{') {
          writing = closing = groups.pop()
          parts.close()
        }
        if (first && /^(if|while|until|for|case|select)$/.test(word)) {
          const goesOver = word === 'for' || word === 'select'
          groups.push({
            kind: 'k',
            pipe: pipeOf(),
            start: calls.length,
            cases: word === 'case',
            goesOver,
            until: word === 'until',
          })
          parts.open(isBody ? 'later' : 'surely', /^[wu]/.test(word) ? { loops: true } : {})
          isBody = false
        }
        const around = groups.at(-1)
        if (first && /^(then|elif|else|do)$/.test(word) && around?.kind === 'k') {
          const otherwise = word === 'else' || word === 'elif' || (word === 'do' && around.until === true)
          parts.branch('maybe', around.goesOver ? { loops: true } : otherwise ? { after: '||' } : {})
          around.branched = true
        }
        if (first && /^(fi|done|esac)$/.test(word) && groups.at(-1)?.kind === 'k') {
          closing = groups.pop()
          pattern = null
          parts.close()
        }
        // Not in X={a,b} and [[ … ]], where these make no words.
        const mayBeMore = braced.includes(OPENS) && redirect === null && !ASSIGNMENT.test(word)
        const isTest = mayBeMore && call.words.find((each) => !RESERVED.has(each)) === '[['
        const made = mayBeMore && !isTest ? wordsOfBraces(braced) : null
        if (made) {
          for (const each of made) {
            call.words.push(each)
            files.push(false)
            // A shell without braces of this kind, like dash, leaves the word as it stands there.
            call.marked = (call.marked ?? new Map()).set(each, null)
            if (/[$`]/.test(each)) call.literal = (call.literal ?? new Map()).set(each, !expanding)
          }
          word = null
          marked = braced = ''
          ofDollar = 0
          expanding = false
          return
        }
        call.words.push(word)
        if (word === 'in' && redirect === null && groups.at(-1)?.cases && call.words.at(-3) === 'case')
          pattern = call.words.length
        files.push(redirect === 'in' || redirect === 'out')
      }
      if (redirect === 'in') call.inputs = [...(call.inputs ?? []), word]
      if (redirect === 'out') call.outputs = [...(call.outputs ?? []), word]
      if (redirect === 'out' && appending) call.appends = [...(call.appends ?? []), word]
      const expands = mayExpand(word)
      if (expands) {
        call.literal ??= new Map()
        call.literal.set(word, !expanding && call.literal.get(word) !== false)
      }
      if (expands || /[*?[{]/.test(word)) {
        call.marked ??= new Map()
        const before = call.marked.get(word)
        call.marked.set(word, before === undefined || before === marked ? marked : null)
      }
      redirect = null
      appending = false
    }
    word = null
    marked = braced = ''
    ofDollar = 0
    expanding = false
  }
  /** In the pattern of a case, and not at the esac that ends it, like esac|cat. */
  const isPattern = () => pattern !== null && word !== 'esac' && call.words.at(pattern) !== 'esac'
  /** The words of the call so far are coproc, or coproc NAME, before what it runs. */
  const atCoproc = () => call.words[0] === 'coproc' && files[0] !== true && call.words.length <= 2
  const endCall = (piped = false) => {
    endWord()
    pattern = null
    redirect = null
    if (call.words.length > 0) {
      // A body without { …; }, what coproc runs beside the line, and what counts as well where it failed, after !.
      const isAside = call.words[0] === 'coproc' && files[0] !== true
      const program = call.words.findIndex((each) => !RESERVED.has(each))
      const isNot = call.words.slice(0, Math.max(program, 0)).includes('!')
      if (call.words[Math.max(program, 0)] === 'repeat') isShort = true
      const alone = isBody ? 'later' : isAside || isNot || isShort ? 'maybe' : null
      if (alone) parts.open(alone, isShort ? { loops: true } : {})
      call.part = parts.here
      if (alone) parts.close()
      if (/^(?:break|continue|return)$/.test(call.words[program] ?? '')) parts.mayEnd()
      parts.begin()
      isBody = false
    }
    // What coproc runs reads what the line writes to it later, like echo … >&"${COPROC[1]}", as the re-check of
    // 66e82127 found coproc sh free once >& was read as a file of the call (B4).
    if (call.words[0] === 'coproc' && files[0] !== true) {
      call.piped = true
      delete call.producer
    }
    call.words = asRun(call.words, files, (call.inputs?.length ?? 0) > 0, true)
    files = []
    const ended = call
    // What goes into a group after its end, like done < list.txt or fi <<< "$x": each of its calls may read it.
    const fed =
      (ended.inputs?.length ?? 0) > 0 || ended.stdin !== '' || heredocs.some((heredoc) => heredoc.call === ended)
    if (closing && fed) feeds.push({ from: ended, to: calls.slice(closing.start) })
    const first = closing && !writing ? calls[closing.start] : undefined
    if (first) ended.since = first
    closing = undefined
    // The calls of the group that it ends or follows, whose output goes where its > or >> or its pipe takes it, like
    // ( echo; echo '…' ) >> ~/.zshrc, as the re-check of #267 found such lines asked as if their text were unknown.
    const group = writing ? calls.slice(writing.start) : undefined
    writing = undefined
    if (group && (ended.outputs?.length ?? 0) > 0) ended.group = group
    // The } that ends a group is no program.
    if (call.words.length && !(call.words.length === 1 && call.words[0] === '}')) calls.push(call)
    for (const inner of inBrackets(call)) calls.push(...callsInside(inner, parts))
    call = { words: [], stdin: '' }
    if (piped) call = ended.words.length ? { ...call, piped, producer: ended } : { ...call, piped }
    else if (ended.words.length === 0 && ended.piped) call = carried(ended)
    else inherit()
    // Not when the group's own output goes elsewhere, like (crontab -l) > /dev/null | crontab -, which gives it nothing.
    if (piped && group && !ended.redirected) call.fromGroup = group
  }
  /** The text added last came from quotes or after a \, where the name of a variable before it ends. */
  let quoted = false
  /** The word so far ends with a $. Asked at each sign, so nobody looks through all of a long word for that. */
  let endsInDollar = false
  /** The word so far has a $ or ` that the shell expands, see `Call.literal`. */
  let expanding = false
  /** `marks`: the same with what stands before its letters in `Call.marked`, and `braces`, with those of `BRACES`. */
  const add = (more: string, fromQuotes = false, marks = asText(more), braces = more) => {
    if (!fromQuotes && mayExpand(more)) expanding = true
    // The name of a variable ends where quotes or a \ start or end, like f of "$f"test, $f'test' or $f\x, which the shell
    // reads as ${f}test, as the review of c8796fd found scripts/"$f"test.sh read as $ftest, one never tried as empty.
    if (word !== null && (fromQuotes || quoted) && /^\w/.test(more)) {
      word = word.replace(/\$([A-Za-z_]\w*)$/, '$${$1}')
      marked = marked.replace(/(?<!\uE003)\$([A-Za-z_]\w*)$/, '$${$1}')
      braced = braced.replace(/\$([A-Za-z_]\w*)$/, '$${$1}')
    }
    if (more !== '' || word === null) endsInDollar = more.endsWith('$')
    word = (word ?? '') + more
    marked += marks
    braced += braces
    quoted = fromQuotes
  }
  /** The word so far ends with a $, like $$ before '…', the number of the shell. */
  const afterDollar = () => word !== null && endsInDollar

  for (let i = 0; i < text.length; i++) {
    const c = text.charAt(i)
    const next = text.charAt(i + 1)
    if (c === '\\') {
      if (next !== '\n') add(next, true)
      i++
    } else if (c === '$' && next === "'" && !afterDollar()) {
      // $'…' of bash and zsh, with escapes like \x74 for t: what Vecdo cannot read so is like the output of $(…). Not
      // after a $, like $$'…', the number of the shell before '…'.
      const end = endOfAnsiQuotes(text, i + 1)
      const ansi = ansiText(text.slice(i + 2, end))
      if (ansi === null) expanding = true
      add(ansi ?? '$()', true, ansi === null ? '$()' : asText(ansi))
      i = end
    } else if (c === '$' && next === '"' && !afterDollar()) {
      // $"…" of bash, text in the language of the user, is that of the quotes after it.
    } else if (c === "'") {
      const end = indexOrEnd(text, "'", i + 1)
      add(text.slice(i + 1, end), true)
      i = end
    } else if (c === '"') {
      const end = endOfDoubleQuotes(text, i)
      let inside = text.slice(i + 1, end)
      if (/[$`]/.test(inside.replace(/\\./g, '').replace(HOME_WORD, ''))) expanding = true
      for (const inner of substitutionsIn(inside)) calls.push(...callsInside(inner, parts))
      inside = inside.replace(SPLIT_IN_QUOTES, '$${$2}')
      const marks = inside.replace(/\\(["\\$`])/g, (_, letter: string) => asText(letter))
      add(inside.replace(/\\(["\\$`])/g, '$1'), true, marks)
      i = end
    } else if (c === '$' && next === '{' && RUNS_IN_BRACES.test(text.slice(i, i + 3))) {
      throw new UnreadableLine('The line runs commands in the braces after a $.')
    } else if (c === '$' && !afterDollar() && ofZsh(text, i)) {
      // ${=NAME} and the like, whose ( and = are no words of the line.
      const value = ofZsh(text, i)
      add(value?.word ?? '', false, SPLITS + value?.word)
      i += (value?.length ?? 1) - 1
    } else if (c === '$' && !afterDollar() && cutAt(text, i)) {
      // ${name%% *}: one word, in which nothing runs.
      const cut = cutAt(text, i) ?? ''
      add(cut, false, SPLITS + cut)
      i += cut.length - 1
    } else if (c === '$' && next === '(') {
      // $((n + 1)) is a number, in which only a $( … ) runs.
      const count = afterDollar() ? null : countAt(text, i, callsInSh)
      const end = count ? i + count.length - 1 : endOfParentheses(text, i + 1)
      for (const inner of count?.runs ?? [text.slice(i + 2, end)]) calls.push(...callsInside(inner, parts))
      add('$()', false, `${SPLITS}${text.slice(i, end + 1)}`)
      i = end
    } else if ((c === '<' || c === '>') && next === '(' && word === null) {
      // A file made by a command, like bash <(curl …) or tee >(sh): what goes into >( … ) comes through a pipe of its own.
      const end = endOfParentheses(text, i + 1)
      const inner = (c === '>' ? callsInSh : callsInside)(text.slice(i + 2, end), parts)
      if (c === '>' && inner[0]) inner[0].piped = true
      calls.push(...inner)
      add('$()', false, `${SPLITS}$()`)
      i = end
    } else if (c === '`') {
      const end = endOfBackticks(text, i)
      calls.push(...callsInside(inBackticks(text.slice(i + 1, end)), parts))
      add('$()', false, `${SPLITS}$()`)
      i = end
    } else if (c === '#' && word === null && !ONLY_LIKE_SPACE.test(text.charAt(i - 1))) {
      i = indexOrEnd(text, '\n', i) - 1
    } else if (c === '<' && next === '<' && text.charAt(i + 2) === '<') {
      // A herestring, like bash <<< '…': the next word is its input.
      endWord()
      redirect = 'string'
      i += 2
    } else if (c === '<' && next === '<' && text.charAt(i + 2) !== '<') {
      const found = heredocAt(text, i)
      endWord()
      if (found && (call.stdin !== '' || heredocs.some((heredoc) => heredoc.call === call))) call.several = true
      if (found) heredocs.push({ ...found, call })
      if (found?.expands) call.expands = true
      i += (found?.length ?? 2) - 1
    } else if (c === '\n') {
      endWord()
      const looks = pattern === call.words.length
      endCall()
      parts.endLine()
      if (looks) pattern = 0
      for (const { end, tabs, expands, call: reader } of heredocs) {
        const last = endOfHeredoc(text, i, end, tabs)
        const body = text.slice(i + 1, last?.from ?? text.length).replace(/\n$/, '')
        reader.stdin += body
        // What the shell runs in it while it makes the text, like $(…) after << without quotes.
        for (const inner of expands ? substitutionsIn(body) : []) calls.push(...callsInside(inner, parts))
        // Without its end it may be none, like the << of (( 1 << 2 )), and what comes after it is of the line.
        if (last) i = last.at
      }
      heredocs = []
    } else if (isPattern() && (c === '|' || (c === '(' && word === null && call.words.length === pattern))) {
      // *.ts|*.js) and (*.ts) of a case.
    } else if (isPattern() && c === ')') {
      endWord()
      call.words.length = files.length = pattern ?? 0
      endCall()
      parts.branch('maybe')
    } else if (c === ';' && /^;(;&?|&)/.test(text.slice(i, i + 3)) && groups.at(-1)?.cases) {
      endCall()
      parts.next(';')
      i += /^;;&/.test(text.slice(i, i + 3)) ? 2 : 1
      pattern = 0
    } else if (c === '>' || c === '<') {
      // The number of the stream, like 2 of 2>/dev/null, see `redirected`.
      const stream = word !== null && /^\d+$/.test(word) ? word : ''
      if (stream !== '') word = null
      endWord()
      const duplicate = /^>?&[\d-]*/.exec(text.slice(i + 1))?.[0] // like 2>&1, which names no file
      const output = c === '>' && (stream === '' || stream === '1')
      if (duplicate && duplicate.replace(/^>/, '').length > 1) {
        if (output && !/^>?&1$/.test(duplicate)) call.redirected = true
        i += duplicate.length
      } else {
        if (output) call.redirected = true
        redirect = c === '<' ? 'in' : 'out'
        appending = c === '>' && next === '>'
        if (c === '>') {
          // >>, >& and >>& of a file, which bash and zsh write both outputs to, and >|, >! and >>! past noclobber, as the
          // review of c8796fd found echo … >& c.sh read as a call of c.sh (B4).
          if (text.charAt(i + 1) === '>') i++
          if (text.charAt(i + 1) === '&') i++
          if (text.charAt(i + 1) === '|' || text.charAt(i + 1) === '!') i++
        }
      }
    } else if (c === '&' && next === '>') {
      endWord()
    } else if ((c === '|' || c === '&') && next === c) {
      endCall()
      parts.next(c === '|' ? '||' : '&&')
      i++
    } else if (c === '|') {
      endCall(true)
      parts.next('|')
      if (next === '&') i++ // |& gives the errors through the pipe too
    } else if (c === '(') {
      const pipe =
        word === null && atCoproc()
          ? {}
          : call.words.length === 0 && word === null
            ? pipeOf()
            : (groups.at(-1)?.pipe ?? null)
      endWord()
      // The name before the () of a function, not that of a list, like a=(). It may stand behind a word of sh, like { or
      // then, where a function makes one of its own.
      const from = Math.max(
        call.words.findIndex((each) => !RESERVED.has(each)),
        0,
      )
      const words = call.words.slice(from)
      names = words[0] === 'function' || (words.length === 1 && files[from] !== true && !words[0]?.includes('='))
      const runs = isBody ? 'later' : 'maybe'
      const isList = /^(?:for|foreach|select)$/.test(words.at(-2) ?? '')
      endCall()
      if (isList) isShort = true
      groups.push({ kind: '(', pipe, start: calls.length })
      parts.open(runs)
      isBody = false
      inherit()
    } else if (c === ')') {
      endCall()
      const group = groups.at(-1)?.kind === '(' ? groups.pop() : undefined
      if (group) parts.close()
      isBody = names && group?.start === calls.length
      names = false
      // The call after the group gets no pipe of it.
      call = { words: [], stdin: '' }
      inherit()
      // What goes into it after its end, like (sh) < push.sh or (sh) <<EOF, goes to each of its calls, like into { …; }.
      // Not the empty () of a function, like f() { …; }, which is no group, as the re-check of #267 found.
      if (group && group.start < calls.length) writing = closing = group
    } else if (c === ';' || c === '&') {
      endCall()
      parts.next(c)
      isBody = false
    } else if (c === ' ' || /\s/.test(c)) {
      endWord()
    } else {
      const spreads = c === '*' || c === '?' || c === '[' || (c === '{' && next !== '}')
      const isOfDollar = ofDollar > 0 || (c === '{' && afterDollar())
      if (isOfDollar && (c === '{' || c === '}')) ofDollar += c === '{' ? 1 : -1
      const marks = spreads ? SPREADS + c : c === '$' || c === '`' ? SPLITS + c : c
      add(c, false, marks, isOfDollar ? c : (BRACES[c] ?? c))
    }
  }
  endCall()
  // After the heredocs have their text: each call of the group without an input of its own reads the text, like sh in
  // if true; then sh; fi <<'EOS'. A file after <, or a call with a pipe of its own, is what Vecdo does not read first.
  for (const { from, to } of feeds)
    for (const inner of to) {
      if (inner.stdin !== '' || (inner.inputs?.length ?? 0) > 0) continue
      if (inner.piped || from.stdin === '') {
        inner.piped = true
        delete inner.producer
      } else {
        inner.stdin = from.stdin
        if (from.expands) inner.expands = true
        if (from.several) inner.several = true
        if (to.length > 1) inner.shares = to.filter((other) => other !== inner)
      }
    }
  if (parts.isPlain) for (const each of calls) delete each.part
  return calls
}

/** The most words that the braces of one may make, and the most braces in it: a line with more counts as unreadable. */
const MOST_OF_BRACES = 1000
const MOST_BRACES = 200

/**
 * The words that bash and zsh make of one before anything runs, like git push of {git,push} and of git p{u..u}sh: `null`
 * for one that they leave as it is, like {} or HEAD@{1}. `word` has the letters of `BRACES` for those outside quotes.
 * One that counts, like v{1..30}, stays as it is: numbers make no command.
 */
function wordsOfBraces(word: string): string[] | null {
  if (!word.includes(CLOSES) || !/\uE005|\uE007\uE007/.test(word)) return null
  if (word.split(OPENS).length > MOST_BRACES) throw new UnreadableLine('The line has too many braces to read.')
  const made = spread(word)
  if (made.length === 1 && made[0] === word) return null
  const asWritten = (one: string) => Object.entries(BRACES).reduce((text, [c, own]) => text.replaceAll(own, c), one)
  return made.map(asWritten).filter((one) => one !== '')
}

/** As bash does it: a } ends only braces with a comma or a .. of their own, so that {a},b} is a} and b. */
function spread(word: string): string[] {
  for (let at = word.indexOf(OPENS); at !== -1; at = word.indexOf(OPENS, at + 1)) {
    const parts: string[] = []
    let from = at + 1
    let depth = 0
    let isRange = false
    // A word that begins with {} is none.
    if (at === 0 && word[1] === CLOSES) continue
    for (let n = from; n < word.length; n++) {
      if (word[n] === OPENS) depth++
      else if (depth > 0) depth -= word[n] === CLOSES ? 1 : 0
      else if (word[n] === PARTS) {
        parts.push(word.slice(from, n))
        from = n + 1
      } else if (word[n] === DOT && word[n + 1] === DOT && word[n + 2] !== CLOSES) isRange = true
      else if (word[n] === CLOSES && (isRange || parts.length > 0)) {
        parts.push(word.slice(from, n))
        const inside = word.slice(at + 1, n)
        // Also with a comma of others in them, or one in quotes, it takes these away.
        const made = /[,\uE005]/.test(inside) ? parts.flatMap(spread) : lettersOf(inside)
        const inner = made.length > 0 ? made : [word.slice(at, n + 1)]
        const rest = spread(word.slice(n + 1))
        if (inner.length * rest.length > MOST_OF_BRACES)
          throw new UnreadableLine('The braces of the line make too many words to read.')
        return inner.flatMap((one) => rest.map((more) => `${word.slice(0, at)}${one}${more}`))
      }
    }
  }
  return [word]
}

const OF_LETTERS = new RegExp(`^([A-Za-z])${DOT}{2}([A-Za-z])(?:${DOT}{2}-?(\\d+))?$`)
/** The letters of a..e or a..e..2 in braces. */
function lettersOf(range: string): string[] {
  const [, first, last, step = '1'] = OF_LETTERS.exec(range) ?? []
  if (first === undefined || last === undefined) return []
  const [from, to] = [first.charCodeAt(0), last.charCodeAt(0)]
  const letters: string[] = []
  for (let n = 0; n <= Math.abs(to - from); n += Number(step) || 1)
    letters.push(String.fromCharCode(from + (to < from ? -n : n)))
  return letters
}

/**
 * A new call with the pipe of a call that had no words, like after | at the end of a line, a comment or a (: the pipe
 * goes on to the next call, like bash in curl … |⏎ bash, which the re-review of ead0d89 found let through.
 */
function carried({ producer }: Call): Call {
  return { words: [], stdin: '', piped: true, ...(producer ? { producer } : {}) }
}

/**
 * A word of sh that sets a variable for the call, like X=1 in X=1 make, by its name and value: also X+=1 of bash and
 * zsh, which adds to it, and a part of an array, like a[0]=1. The same for every reader of the words: else `runs` of the
 * policy took X+=1 for the program, and the one after it counted for nothing.
 */
export const ASSIGNMENT = /^([A-Za-z_]\w*)(?:\[[^\]]*\])?\+?=(.*)$/s

/** Names of variables that only a script itself looks at: small letters, but those of zsh, and one or two capitals. */
export const isScriptName = (name: string): boolean =>
  (/^[a-z_][a-z\d_]*$/.test(name) &&
    !/^(f?path|cdpath|mailpath|manpath|module_path|fignore|prompt|psvar|watch|histchars|\w*aliases|functions|commands|options|parameters|dis_\w+|\w*_proxy|ps\d)$/.test(
      name,
    )) ||
  /^[A-Z]{1,2}\d?$/.test(name)

/** Words of sh and zsh that only shape the line in front of the program of a call, like then in if …; then psql …; fi. */
const RESERVED = new Set(['!', '{', 'if', 'then', 'else', 'elif', 'do', 'while', 'until', 'coproc'])

/**
 * The words of a call as its program gets them, the same for every reader of them:
 * - without the words of sh in front of it, like then, { or !, and function f or coproc NAME {, which name a function,
 *   and repeat 3 of zsh: before, only `runs` of the policy skipped some, so that the clients of databases were not
 *   found in if …; then psql -h … -c "DROP TABLE …"; fi, and coproc git push … was not judged;
 * - with the files of < and > after the other words, wherever they stood, so that 2>/dev/null git push … is git push,
 *   also after sudo, and >nul git push … of cmd too; before, the first file was taken for the program;
 * - and only files, with one to read, like $(< ~/.npmrc), which bash reads like $(cat ~/.npmrc), or < ~/.npmrc alone,
 *   which zsh shows, are read by cat, as the re-review of cc88d93 found;
 * - and only files to write, like ( npm test ) > test.log or > test.log alone, are : > test.log, which runs nothing:
 *   before, the log of the last time was read as a script that the line runs.
 */
function asRun(all: string[], allFiles: boolean[], reads: boolean, sh: boolean): string[] {
  let start = 0
  while (sh && start < all.length && allFiles[start] !== true) {
    const word = all[start] ?? ''
    if (word === 'function' || word === 'repeat' || (word === 'coproc' && all[start + 2] === '{')) start += 2
    else if (RESERVED.has(word)) start += 1
    else break
  }
  const words = all.slice(start)
  const files = allFiles.slice(start)
  const others = words.filter((_, n) => files[n] !== true)
  const ordered = [...others, ...words.filter((_, n) => files[n] === true)]
  const program = others.some((word) => !(sh && ASSIGNMENT.test(word)))
  if (sh && !reads && others.length === 0 && ordered.length > 0) return [':', ...ordered]
  return program || !reads ? ordered : ['cat', ...ordered]
}

function indexOrEnd(text: string, what: string, from: number): number {
  const index = text.indexOf(what, from)
  return index === -1 ? text.length : index
}

/** The index of the ' that ends $'…', whose ' at `start`, where \' does not end it. */
function endOfAnsiQuotes(text: string, start: number): number {
  for (let i = start + 1; i < text.length; i++) {
    if (text[i] === '\\') i++
    else if (text[i] === "'") return i
  }
  return text.length
}

/** Simple escapes of $'…', like \n. */
const ANSI_ESCAPES: Record<string, string> = {
  a: '\x07',
  b: '\b',
  e: '\x1b',
  E: '\x1b',
  f: '\f',
  n: '\n',
  r: '\r',
  t: '\t',
  v: '\v',
  '\\': '\\',
  "'": "'",
  '"': '"',
  '?': '?',
}

/**
 * The text of $'…' as bash and zsh make it, with its escapes, like \n, \101 and \x74: `null` for one that Vecdo
 * does not read so, like \c of a control letter, or a letter 0, at which bash ends the text.
 */
function ansiText(inside: string): string | null {
  let text = ''
  for (let n = 0; n < inside.length; n++) {
    if (inside[n] !== '\\') {
      text += inside[n]
      continue
    }
    const letter = inside[n + 1] ?? ''
    const simple = ANSI_ESCAPES[letter]
    if (simple !== undefined) {
      text += simple
      n++
      continue
    }
    const code = /^(?:([0-7]{1,3})|x([0-9a-fA-F]{1,2})|u([0-9a-fA-F]{1,4})|U([0-9a-fA-F]{1,8}))/.exec(
      inside.slice(n + 1),
    )
    if (code) {
      const [whole, octal, hex, short, long] = code
      const value = octal !== undefined ? Number.parseInt(octal, 8) : Number.parseInt(hex ?? short ?? long ?? '', 16)
      if (value === 0 || value > 0x10ffff) return null
      text += String.fromCodePoint(value)
      n += whole.length
      continue
    }
    if (letter === 'c' || letter === '') return null
    text += `\\${letter}`
    n++
  }
  return text
}

function endOfDoubleQuotes(text: string, start: number): number {
  for (let i = start + 1; i < text.length; i++) {
    if (text[i] === '\\') i++
    else if (text[i] === '"') return i
    else if (text[i] === '$' && text[i + 1] === '(') i = endOfParentheses(text, i + 1)
    else if (text[i] === '`') {
      // The quotes in `…` are of its own command, like in "`echo "'"`".
      const end = endOfBackticks(text, i)
      if (end < text.length) i = end
    }
  }
  return text.length
}

/** The index of the ` that ends `…`, whose first ` is at `start`: one after a \ is of the command in it. */
function endOfBackticks(text: string, start: number): number {
  for (let i = start + 1; i < text.length; i++) {
    if (text[i] === '\\') i++
    else if (text[i] === '`') return i
  }
  return text.length
}

/** The command in `…`, where a \ in front of `, $ or \ only says that they are of it, like in `echo \`date\``. */
const inBackticks = (text: string) => text.replace(/\\([`$\\])/g, '$1')

/** In braces a variable of zsh whose value is split into words, like =NAME, (z)NAME or (s: :)NAME, or NAME alone. */
const SPLIT = String.raw`\{(?:\((?:[zf@]|s([:,.|/])[^(){}"'\`$\\]{0,3}\1)+\))?[=~^]*([A-Za-z_]\w*)\}`
const SPLIT_IN_QUOTES = new RegExp(`\\$${SPLIT}`, 'g')
const SPLITS_VALUE = new RegExp(`^\\$(?:${SPLIT}|[~^]{0,2}=[~^]{0,2}([A-Za-z_]\\w*))`)
/** One that zsh changes otherwise, like ${(U)NAME}, or that of the variable whose name another one has. */
const CHANGED = /^\$\{\([^(){}"'`$\\]*\)[^(){}"'`$\\\s]*\}/
/**
 * What stands in a text at a $ that begins a variable as only zsh writes it: `word` as sh calls it, which splits the
 * value of $NAME too, or as it stands there, where nobody can tell its value.
 */
function ofZsh(text: string, at: number): { word: string; length: number } | undefined {
  const rest = text.slice(at, at + LONGEST)
  const [split, , braced, bare] = SPLITS_VALUE.exec(rest) ?? []
  const word = `\${${braced ?? bare}}`
  if (split !== undefined && split !== word) return { word, length: split.length }
  const [changed] = CHANGED.exec(rest) ?? []
  return changed === undefined ? undefined : { word: changed, length: changed.length }
}
/** ${ …; } and ${| …; } of bash 5.3 and zsh, which run what stands in them like $( … ). */
const RUNS_IN_BRACES = /^\$\{[\s|]/

/** A letter that only looks like a space: after it no # begins a comment, which would hide what comes, like a no-break space. */
const ONLY_LIKE_SPACE = /[^\S \t\n]/

/** A heredoc: the line that ends its text, whether the tabs in front of each line go, and whether the shell expands it. */
interface Heredoc {
  end: string
  tabs: boolean
  expands: boolean
}

/**
 * The heredoc whose << is at `start`, with the length of << and its word: a quote or a \ anywhere in the word is no
 * letter of it, like <<EO\F and <<"E"OF, and leaves the text as it is. `null` where no word comes after it.
 */
function heredocAt(text: string, start: number): (Heredoc & { length: number }) | null {
  const tabs = text[start + 2] === '-'
  let at = start + (tabs ? 3 : 2)
  while (text[at] === ' ' || text[at] === '\t') at++
  const from = at
  let end = ''
  let expands = true
  for (; at < text.length && !/[ \t\n;&|<>()]/.test(text.charAt(at)); at++) {
    const c = text.charAt(at)
    if (/['"\\]/.test(c)) expands = false
    if (c === '\\') end += text.charAt(++at)
    else if (c === "'" || c === '"') {
      const stop = c === '"' ? endOfDoubleQuotes(text, at) : indexOrEnd(text, "'", at + 1)
      const inside = text.slice(at + 1, stop)
      end += c === '"' ? inside.replace(/\\(["\\$`])/g, '$1') : inside
      at = stop
    } else end += c
  }
  return at === from ? null : { end, tabs, expands, length: at - start }
}

/**
 * The index of the ) that ends ( … ), whose ( is at `start`. The text of a heredoc in it and a comment are no words, so
 * their quotes end nothing: git commit -m "$(cat <<'EOF' … It's … EOF )" && git push hid everything after it.
 */
export function endOfParentheses(text: string, start: number): number {
  let depth = 0
  let heredocs: Heredoc[] = []
  for (let i = start; i < text.length; i++) {
    const c = text[i]
    if (c === '\\') i++
    else if (c === "'") i = indexOrEnd(text, "'", i + 1)
    else if (c === '"') i = endOfDoubleQuotes(text, i)
    else if (c === '(') depth++
    else if (c === ')' && --depth === 0) return i
    else if (c === '#' && /[ \t\n;&|(]/.test(text[i - 1] ?? '') && text.includes('\n', i)) i = text.indexOf('\n', i) - 1
    else if (c === '<' && text.startsWith('<<<', i)) i += 2
    else if (c === '<' && text[i + 1] === '<') {
      const found = heredocAt(text, i)
      if (found) heredocs.push(found)
      i += (found?.length ?? 2) - 1
    } else if (c === '\n' && heredocs.length > 0) {
      for (const { end, tabs } of heredocs) {
        // Without its end it is none, like the << of $((1 << 2)).
        i = endOfHeredoc(text, i, end, tabs)?.at ?? i
      }
      heredocs = []
    }
  }
  return text.length
}

/** Where the line begins that ends a heredoc whose text begins after the line end at `start`, and its last letter. */
function endOfHeredoc(text: string, start: number, end: string, tabs: boolean): { from: number; at: number } | null {
  for (let from = start + 1; from <= text.length; ) {
    const stop = indexOrEnd(text, '\n', from)
    const line = text.slice(from, stop)
    if ((tabs ? line.replace(/^\t+/, '') : line) === end) return { from, at: stop - 1 }
    from = stop + 1
  }
  return null
}

function substitutionsIn(text: string): string[] {
  const found: string[] = []
  withSubstitutions(text, (inside) => {
    found.push(inside)
    return ''
  })
  return found
}

/** A text with what `make` gives in the place of each $( … ) and ` … ` in it, as the shell finds them there. */
export function withSubstitutions(text: string, make: (inside: string) => string): string {
  if (!/[$`]/.test(text)) return text
  let made = ''
  let from = 0
  for (let i = 0; i < text.length; i++) {
    const isNew = text[i] === '$' && text[i + 1] === '('
    if (text[i] === '\\') i++
    else if (text[i] === '$' && RUNS_IN_BRACES.test(text.slice(i, i + 3))) {
      throw new UnreadableLine('The line runs commands in the braces after a $.')
    } else if (isNew || text[i] === '`') {
      const count = isNew && text[i - 1] !== '$' ? countAt(text, i, callsInSh) : null
      const end = count ? i + count.length - 1 : isNew ? endOfParentheses(text, i + 1) : endOfBackticks(text, i)
      made += text.slice(from, i)
      // A sum stays as it stands, because only the shell knows what comes out of it, but what runs in it is given too.
      if (count) {
        for (const run of count.runs) make(run)
        made += text.slice(i, end + 1)
      } else made += make(isNew ? text.slice(i + 2, end) : inBackticks(text.slice(i + 1, end)))
      i = end
      from = end + 1
    }
  }
  return made + text.slice(from)
}

/** Codex wraps every command in a shell. The user wants to see the command. */
export function withoutShell(command: string): string {
  return unwrapped(command)?.inner ?? command
}

/** The language of a command line that a shell wraps, like Codex does, or else `fallback`. */
export function dialectOf(command: string, fallback: Dialect = 'sh'): Dialect {
  return unwrapped(command)?.dialect ?? fallback
}

/**
 * The command inside `/bin/zsh -lc "…"`, `powershell.exe -NoProfile -Command "…"` or `cmd.exe /d /s /c "…"`. A line
 * that Vecdo cannot read, like one that nests too deep (`UnreadableLine`), is the command as it is, which the policy
 * then asks about, as the re-review of 65dbce5 found it refused without a question.
 */
function unwrapped(command: string): { inner: string; dialect: Dialect } | null {
  // A shell named with a path of Windows, like "C:\Program Files\PowerShell\7\pwsh.exe", is read without escapes.
  const first = /^\s*("[^"]*"|\S+)/.exec(command)?.[0] ?? ''
  let calls: string[][]
  try {
    const words = first.includes('\\') ? wordsOfWindows(command) : null
    calls = words ? [words] : first.includes('\\') ? [] : callsIn(command).map((call) => call.words)
  } catch (error) {
    if (error instanceof UnreadableLine) return null
    throw error
  }
  const [words, ...others] = calls
  if (!words || others.length > 0) return null
  const [shell = '', ...args] = words
  const name = programOf(shell)
  if (/\/(ba|z)?sh$/.test(shell) && /^-l?c$/.test(args[0] ?? '') && args[1]) return { inner: args[1], dialect: 'sh' }
  if (name === 'powershell' || name === 'pwsh') {
    const { line: inner } = powerShellRuns(args)
    return inner ? { inner, dialect: 'powershell' } : null
  }
  if (name === 'cmd') {
    const inner = cmdLine(args)
    return inner ? { inner: inner.replace(/^"(.*)"$/s, '$1'), dialect: 'cmd' } : null
  }
  return null
}

/**
 * The words of a line that a program wrote for Windows, like "C:\\…\\pwsh.exe" -Command "git status", as they stand
 * there. `null` where another command follows, or where a shell may put something in.
 */
function wordsOfWindows(line: string): string[] | null {
  const words = line.trim().match(/(?:"(?:""|[^"`])*"|'(?:''|[^'])*'|[^\s"'`;|&<>()])+|\S/g) ?? []
  if (words.some((word) => /^["'`;|&<>()]$/.test(word))) return null
  return words.map((word) =>
    word.replace(/"((?:""|[^"])*)"|'((?:''|[^'])*)'/g, (_, double?: string, single?: string) =>
      double !== undefined ? double.replaceAll('""', '"') : (single ?? '').replaceAll("''", "'"),
    ),
  )
}

/**
 * The options of powershell.exe and pwsh that take a value or run something, in the order in which PowerShell looks for
 * them, each with the shortest start of its name that it takes, or its other name.
 */
const POWERSHELL_OPTIONS: readonly (readonly [string, ...string[]])[] = [
  ['commandwithargs', 'commandwithargs', 'cwa'],
  ['configurationname', 'config'],
  ['configurationfile', 'configurationf'],
  ['command', 'c'],
  ['windowstyle', 'w'],
  ['file', 'f'],
  ['executionpolicy', 'ex', 'ep'],
  ['inputformat', 'inp', 'if'],
  ['outputformat', 'o', 'of'],
  ['encodedarguments', 'encodeda', 'ea'],
  ['encodedcommand', 'e', 'ec'],
  ['settingsfile', 'settings'],
  ['custompipename', 'cus'],
  ['psconsolefile', 'psc'],
  ['version', 'v'],
  ['workingdirectory', 'wo', 'wd'],
]

/**
 * What powershell.exe or pwsh runs by its arguments: the script after -Command, encoded after -EncodedCommand, or by
 * itself, or the file after -File; neither where it runs what comes in. PowerShell takes every start of an option, like
 * -enc and -Com, after any dash or a /.
 */
export function powerShellRuns(args: readonly string[]): { line?: string; file?: string } {
  for (let i = 0; i < args.length; i++) {
    const written = /^(?:[-–—―]{1,2}|\/)(\w+)$/.exec(args[i] ?? '')?.[1]?.toLowerCase()
    // - alone takes what comes in.
    if (written === undefined) return { line: args.slice(i).join(' ') }
    const [option] =
      POWERSHELL_OPTIONS.find(
        ([name, start = name, short]) => written === short || (written.startsWith(start) && name.startsWith(written)),
      ) ?? []
    const next = args[i + 1]
    if (option === 'command' || option === 'commandwithargs') {
      const line = args.slice(i + 1).join(' ')
      return line ? { line } : {}
    }
    // What a variable or a command gives stays as it is written, which nobody can read.
    if (option === 'encodedcommand' && next)
      return { line: /^[\w+/=-]+$/.test(next) ? Buffer.from(next, 'base64').toString('utf16le') : next }
    if (option === 'encodedcommand') return {}
    if (option === 'file') return next === undefined ? {} : { file: next }
    // Alone, -Version tells the version of PowerShell 7.
    if (option !== undefined && !(option === 'version' && /^[-/]/.test(next ?? '-'))) i++
  }
  return {}
}

/**
 * What cmd.exe runs by its arguments: all that comes after /c, /k or /r, also in the same word, like /crd or /d/s/c.
 * In Git Bash each / is written twice, like cmd //c rd //s, so that it is no path of Git Bash. A word with a space gets
 * its quotes again, as every shell gives them to cmd, but where the first has one, because cmd then takes quotes away;
 * and one quote alone groups nothing here, because what it groups in cmd nobody can say. `null` where it runs what comes
 * in.
 */
export function cmdLine(args: readonly string[]): string | null {
  for (const [n, arg] of args.entries()) {
    const found = /^(?:\/{1,2}[a-z](?::\w*)?)*?\/{1,2}[ckr](?!:)(.*)$/is.exec(arg)
    if (!found) continue
    const words = [found[1] ?? '', ...args.slice(n + 1)].filter(Boolean)
    const plain = arg.startsWith('//') ? words.map((word) => word.replace(/^\/\/(?=[a-z?]+(?::|$))/i, '/')) : words
    if (plain.length < 2) return plain.join(' ')
    if (plain.some((word) => word.split('"').length % 2 === 0)) return plain.join(' ').replaceAll('"', '')
    const quotes = !/[\s"]/.test(plain[0] ?? '')
    return plain.map((word) => (quotes && /\s/.test(word) && !word.includes('"') ? `"${word}"` : word)).join(' ')
  }
  return null
}

/** The programs of GNU that Homebrew installs with a g before their names, beside those of macOS, like gtimeout. */
const WITH_G: ReadonlySet<string> = new Set(
  `b2sum base32 base64 basename cat chgrp chmod chown chroot cksum comm cp csplit cut date dd df dirname du echo egrep
  env expand expr false fgrep find fmt fold grep head id install join kill link ln locate ls make md5sum mkdir mkfifo
  mktemp mv nice nl nohup nproc numfmt od paste patch printenv printf pwd readlink realpath rm rmdir seq sha1sum sha256sum
  sha512sum shred shuf sleep sort split stat stdbuf stty sum sync tac tail tar tee test time timeout touch tr true truncate
  tsort tty uname unexpand uniq unlink uptime users wc which who whoami xargs yes`.split(/\s+/),
)

/**
 * The name of a program as the rules know it: without its folder, written with either slash, and on Windows without
 * its ending, like `git` for `C:\Program Files\Git\cmd\git.exe`, in small letters there. And timeout for gtimeout.
 */
export function programOf(path: string): string {
  const name = path.split(/[\\/]/).at(-1) ?? ''
  const bare = name.replace(/\.(exe|cmd|bat|com|ps1)$/i, '')
  const known = bare === name ? name : bare.toLowerCase()
  return known.startsWith('g') && WITH_G.has(known.slice(1)) ? known.slice(1) : known
}

/** The shells of macOS and Linux, by their names. */
export const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash', 'fish', 'ksh', 'mksh', 'ash', 'csh', 'tcsh'])

/**
 * What a shell runs by its words: the line of -c, a file, or its input, like sh -s, sh - or sh with nothing else. The
 * line of -c is the first word that is not an option, also after others like -x. 'nothing' with -n or -o noexec, which
 * only read the line or the file, like bash -n deploy.sh, as the re-review of 65dbce5 asked (R5-3); not for what comes
 * in, nor with -i, where a shell that talks to a person runs it anyway.
 */
export function shellRuns(args: readonly string[]): { line: string } | { file: string } | 'input' | 'nothing' {
  let line = false
  let noexec = false
  let interactive = false
  const runs = (takes: { line: string } | { file: string } | 'input') =>
    noexec && !interactive && takes !== 'input' ? 'nothing' : takes
  for (let i = 0; i < args.length; i++) {
    const arg = args[i] ?? ''
    if (arg === '--') {
      const next = args[i + 1]
      return runs(line ? { line: next ?? '' } : next === undefined || next === '-' ? 'input' : { file: next })
    }
    if (arg === '-') return runs(line ? { line: '' } : 'input')
    // Options with a value, like -o pipefail, also after others in their word, like -euo pipefail.
    const isValued = /^[-+][a-zA-Z]*[oO]$|^--(rcfile|init-file)$/.test(arg)
    if (/^-[a-zA-Z]+$/.test(arg)) {
      noexec ||= arg.includes('n') || (/o$/.test(arg) && args[i + 1] === 'noexec')
      interactive ||= arg.includes('i')
      if (arg.includes('c')) line = true
      else if (arg.includes('s') && !line) return runs('input')
    } else if (/^\+[a-zA-Z]+$/.test(arg)) {
      if (arg.includes('n') || (/o$/.test(arg) && args[i + 1] === 'noexec')) noexec = false
    } else if (!/^[-+]/.test(arg)) return runs(line ? { line: arg } : { file: arg })
    if (isValued) i++
  }
  return runs(line ? { line: '' } : 'input')
}

/** A command of cmd itself and what stands right behind it, but not a file like start.bat. */
const WITHOUT_SPACE =
  /^(@*(?:(?:cd|chdir|pushd|popd|rd|rmdir|del|erase)(?=[\\/,;=]|\.(?:[.\\/]|$))|start(?=\/)))(.+)$/is

/** The words of cmd as it reads its own commands: also without a space, like cd.. and rd/s, and options like /s/q. */
export function spacedOut(words: string[]): string[] {
  const [first = '', ...rest] = words
  const [, own, more] = WITHOUT_SPACE.exec(first) ?? []
  const all = own !== undefined && more !== undefined ? [own, more, ...rest] : words
  // , ; and = stand between words like a space.
  if (/^@*(?:cd|chdir|pushd)$/i.test(all[0] ?? ''))
    return all.map((word) => word.replace(/^[,;=]+/, '')).filter(Boolean)
  return /^@*(?:rd|rmdir|del|erase)$/i.test(all[0] ?? '')
    ? all.flatMap((word) => word.split(/[,;=]+|(?<=^(?:\/[a-z])+)(?=(?:\/[a-z])+$)/i)).filter(Boolean)
    : all
}

/** cmd.exe: ^ takes the next letter as it is, double quotes group, and &, &&, || and | separate the calls. */
function callsInCmd(text: string): Call[] {
  const calls: Call[] = []
  const parts = new LineParts()
  /**
   * The groups that are open: `true` for ( … ), and `false` for what an if, for or else runs, up to the end of its line.
   * With goto, each line may be left out.
   */
  const groups: boolean[] = []
  /** The call before runs what comes after it only sometimes, like if and do in front of ( … ). */
  let isBranch = false
  const jumps = /\bgoto\b/i.test(text)
  const endBranches = () => {
    while (groups.at(-1) === false) {
      groups.pop()
      parts.close()
    }
  }
  let call: Call = { words: [], stdin: '' }
  let word: string | null = null
  /** Which of the words of the call are files of a redirection, and whether the next word is one. */
  let files: boolean[] = []
  let file = false
  /** The next word is a file that the call writes, or adds to with >>. */
  let writes: 'out' | 'append' | null = null
  const endWord = () => {
    if (word !== null) {
      call.words.push(word)
      files.push(file)
      if (writes) call.outputs = [...(call.outputs ?? []), word]
      if (writes === 'append') call.appends = [...(call.appends ?? []), word]
      file = false
      writes = null
    }
    word = null
  }
  const endCall = (piped = false) => {
    endWord()
    call.words = spacedOut(asRun(call.words, files, false, false))
    files = []
    file = false
    writes = null
    if (call.words.length > 0) {
      const [, begins] = /^@*(if|for|else)$/i.exec(call.words[0] ?? '') ?? []
      if (begins?.toLowerCase() === 'else') endBranches()
      if (begins || (jumps && groups.length === 0)) {
        groups.push(false)
        parts.open('maybe')
      }
      // Its own command, like popd of if exist x popd, may not run where the rest of its line does.
      const does = /^@*do$/i.test(call.words[0] ?? '')
      if (does && groups.at(-1) === false) parts.branch('maybe', { loops: true })
      isBranch = begins !== undefined || does
      if (isBranch) parts.open('maybe')
      call.part = parts.here
      if (isBranch) parts.close()
      parts.begin()
    }
    const ended = call
    if (call.words.length && !/^rem$/i.test(call.words[0] ?? '')) calls.push(call)
    call = { words: [], stdin: '' }
    if (piped) call = ended.words.length ? { ...call, piped, producer: ended } : { ...call, piped }
    else if (ended.words.length === 0 && ended.piped) call = carried(ended)
  }
  for (let i = 0; i < text.length; i++) {
    const c = text.charAt(i)
    if (c === '^') {
      word = (word ?? '') + text.charAt(i + 1)
      i++
    } else if (c === '"') {
      const end = indexOrEnd(text, '"', i + 1)
      word = (word ?? '') + text.slice(i + 1, end)
      i = end
    } else if ((c === '|' || c === '&') && text.charAt(i + 1) === c) {
      endCall()
      parts.next(c === '|' ? '||' : '&&')
      i++
    } else if (c === '|') {
      // Its output goes to the next call, like echo … | cmd.
      endCall(true)
      parts.next('|')
    } else if (c === '&') {
      endCall()
      // One after the other, unlike & of sh.
      parts.next(';')
    } else if (c === '(') {
      endCall()
      groups.push(true)
      parts.open(isBranch ? 'maybe' : 'surely')
      isBranch = false
    } else if (c === ')') {
      endCall()
      endBranches()
      if (groups.pop()) parts.close()
    } else if (c === '\n') {
      endCall()
      endBranches()
      parts.endLine()
    } else if (c === '>' || c === '<') {
      if (word !== null && /^\d$/.test(word)) word = null
      endWord()
      const more = /^>?(&\d)?/.exec(text.slice(i + 1))?.[0] ?? '' // like 2>&1 or >>
      i += more.length
      file = !more.includes('&')
      writes = file && c === '>' ? (more.startsWith('>') ? 'append' : 'out') : null
    } else if (/\s/.test(c)) {
      endWord()
    } else {
      word = (word ?? '') + c
    }
  }
  endCall()
  if (parts.isPlain) for (const each of calls) delete each.part
  return calls
}

/** The command without the way to the workspace, where it starts anyway. */
export function withoutWay(command: string, workspace: string): string {
  const start = [`cd ${workspace}`, `cd "${workspace}"`, `cd '${workspace}'`].find((way) => command.startsWith(way))
  const rest = start && /^\s*(?:&&|;|\n)\s*(.+)$/s.exec(command.slice(start.length))
  return rest ? (rest[1] ?? command) : command
}
