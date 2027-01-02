import { changesThere } from './changes-there.ts'
import { linesOfReader } from './code-starts.ts'
import { type Client, clientIn, composeStart, dockerGlobals, withoutWrappers, wordsShown } from './databases.ts'
import { form, takenApart } from './line-forms.ts'
import { startedBy } from './line-starts.ts'
import { onlyEdits, onlyReads, textsOfPython } from './only-edits.ts'
import { askedOfSsh, isHost } from './over-ssh.ts'
import { secretWords, USES_KEYS } from './secret-paths.ts'
import {
  AS_TEXT,
  ASSIGNMENT,
  asText,
  type Call,
  callsIn,
  endOfParentheses,
  ownWords,
  programOf,
  SHELLS,
  SPLITS,
  SPREADS,
  shellRuns,
} from './shell.ts'
import { CUT, sumAt } from './shell-sums.ts'
import {
  isHarmlessName,
  isOfServer,
  knowsWords,
  kubectlWords,
  namesAnother,
  sendsInput,
  showsAlways,
  showsSome,
  showsWith,
  split,
  takesInput,
  tellsMore,
  tellsOfServer,
  UNKNOWN,
} from './shows-only.ts'
import { clientEffect, clientEscapes, isUnseen } from './sql.ts'

// What a command line does on another computer, through ssh or in a container of a cluster, as far as its own words say
// it, as the owner asked on 2026-12-29: reading the ports, the disk or a count of a server was asked as "Delete data on
// shop-1?", and so was a backup that was copied there as a new file. Now what visibly only reads needs nobody, what only
// makes a new file with data is told apart from what may write over one, and the question names the real thing.
//
// By lists of what is known to only read, never of what is not: a program, an option, a word of the shell or a function
// of SQL that is not in them is asked as before. Nothing here asks the server: what the line does not prove itself, like
// that no file of that name is there, is not proven.

/** What comes into a command line from outside it: nothing, a text that stands in the line, or what nobody can read. */
export type Input = { text: string } | 'nothing' | 'unknown'

/** What a command line does there, each with the words that do it, `null` where nothing does. */
export interface Done {
  /** It visibly only reads: every shell reads it as Vecdo does, and Vecdo knows all of it. */
  reads: boolean
  /** The new files with data that it makes there, where `set -C` keeps each that is there; besides it only reads. */
  adds: string[] | null
  /** It deletes data there. */
  deletes: string | null
  /** Vecdo cannot read it first: a script there, code, or what comes in from elsewhere to run. */
  unread: string | null
  /** What it runs comes in, like for sh without a file, or for a client of a database without a statement. */
  runsInput: boolean
  /** It changes a database there. */
  database: string | null
  /** It may write over what is there, like `cat > dump.sql` or mv. */
  over: string | null
  /** Something else that Vecdo does not know as only reading, like systemctl restart. */
  other: string | null
  /**
   * What of that, or of what Vecdo cannot tell, it knows all the same: it surely changes something there, or tells one more
   * computer what only that one has. No reader of the line takes this away (line-fates.ts).
   */
  known: string | null
  /** Vecdo cannot tell all of it by its words, like ls "$X": the same written out may turn out to only read. */
  unclear: string | null
  /** It names files there that have passwords or keys. */
  secrets: boolean
  /** What it writes over would be a new file with data with `set -C` in front. */
  couldAdd: boolean
}

/** What a line does on another computer. `input`: what comes into it, like the text of `ssh shop-1 sh <<'EOF'`. */
export const doneThere = (line: string, input: Input = 'nothing'): Done => doneBy(line, input, 0)

/** The same of a command whose words no shell there reads once more, like what kubectl exec runs. */
export const doneWith = (words: readonly string[], input: Input = 'nothing'): Done =>
  judged({
    ...{ text: wordsShown(words), clear: true, forces: false, input, depth: 0, values: new Map(), ofTool: true },
    calls: [{ words: [...words], stdin: '', marked: new Map(words.map((word) => [word, asText(word)])) }],
  })

/**
 * Which commands of a text that runs there visibly only read, each by itself and whatever stands beside it. The variables
 * that the text gives them count where every shell reads it as Vecdo does. `input`: what comes into the text.
 */
export function readsThere(text: string, calls: readonly Call[]): (call: Call, input: Input) => boolean {
  const values: Values = asShellsRead(text) === null ? new Map() : valuesIn(calls)
  // One text goes to the first that reads it, and nobody can tell what is left for the next.
  const isShared = calls.filter(takesFromLine).length > 1
  return (call, comes) => {
    const input = isShared && typeof comes === 'object' ? 'unknown' : comes
    return judged({ text, clear: true, forces: false, calls: [call], input, depth: 1, values }).reads
  }
}

/** Whether a command of this computer visibly only reads, here or through ssh on another one, and no password or key. */
export function readsOnly(command: string): boolean {
  const { reads, secrets } = doneBy(command, 'nothing', 0, true)
  return reads && !secrets
}

// ---- How shells read a line ----

/** ${NAME}, its length, a value in its place and a part cut off: what computes or runs nothing. */
const PARAMETER = new RegExp(String.raw`^\$\{(?:#?[A-Za-z_]\w*|[A-Za-z_]\w*:?-[\w./:@%+=, -]*|${CUT})\}`)
const VARIABLE = /^\$(?:[A-Za-z_]\w*|[?#$!@*\d-])/
/** << with its word, plain or in quotes, and nothing stuck to it. */
const HEREDOC = /^<<(-?)[ \t]*(?:([\w.-]+)|'([\w.-]+)'|"([\w.-]+)")(?=[\s;|&<>)]|$)/
/** Words of the shell that begin something that Vecdo does not follow here. */
const NOT_FOLLOWED = split('case select function coproc repeat foreach time [[ let')
/** Words of the shell after which a command begins. */
const BEFORE_COMMAND = split('if then elif else do while until ! {')
/** What cmd of Windows would run after a & or | that stands in single quotes, which are no quotes to it. */
const OF_WINDOWS =
  /[&|]\s*(?:(?:del|erase|rd|rmdir)\s+\S|(?:format|powershell|pwsh|cmd|reg|schtasks|wmic|taskkill|shutdown)\s+[\w/-])/i

/**
 * A line looked at letter by letter, `null` where not every shell reads it as Vecdo does, so that something in it could
 * run unseen: letters that only some take for a space, escapes that not all know, arithmetic, which runs what stands in
 * the brackets of a name, functions, lists, and what zsh runs for a file. `forces`: it has a > that also writes over a
 * file after `set -C`, like >|. `lines`: the lines in its quotes, but the first of each, which csh begins anew. `sums`:
 * the names in its $((n + 1)), which run nothing where their values are numbers.
 */
export function asShellsRead(text: string): { forces: boolean; lines: string[]; sums: string[] } | null {
  // Only a space, a tab and a new line part words. A letter that only looks like one hides what comes after its #.
  if (/[^\S \t\n]|[\uE000-\uF8FF]/.test(text) || OF_WINDOWS.test(text)) return null
  if ([...text].some((letter) => letter < ' ' && letter !== '\t' && letter !== '\n')) return null
  let at = 0
  let forces = false
  let escapes = false
  const lines: string[] = []
  const sums: string[] = []
  let heredocs: { end: string; tabs: boolean; expands: boolean }[] = []

  const dollar = (inQuotes: boolean): boolean => {
    const next = text[at + 1]
    if (next === '(') {
      const sum = sumAt(text, at)
      if (sum) {
        sums.push(...sum.names)
        at += sum.text.length
        return true
      }
      if (text[at + 2] === '(') return false
      at += 2
      return commands(true)
    }
    if (next === '[' || (next === "'" && !inQuotes)) return false
    const found = (next === '{' ? PARAMETER : VARIABLE).exec(text.slice(at, at + 200))
    if (!found && next === '{') return false
    at += found?.[0].length ?? 1
    return true
  }
  const doubleQuotes = (): boolean => {
    const start = ++at
    while (at < text.length) {
      const letter = text[at]
      if (letter === '"') {
        lines.push(...text.slice(start, at).split('\n').slice(1))
        at++
        return true
      }
      if (letter === '`') return false
      if (letter === '\\') {
        if (/`/.test(text[at + 1] ?? '`')) return false
        escapes ||= text[at + 1] === '"'
        at += 2
      } else if (letter === '$') {
        if (!dollar(true)) return false
      } else at++
    }
    return false
  }
  /** The texts after << that begin on the next line. */
  const bodies = (): boolean => {
    for (const { end, tabs, expands } of heredocs) {
      let body = ''
      for (;;) {
        if (at >= text.length) return false
        const stop = text.indexOf('\n', at)
        const line = text.slice(at, stop < 0 ? text.length : stop)
        at = stop < 0 ? text.length : stop + 1
        if ((tabs ? line.replace(/^\t+/, '') : line) === end) break
        body += `${line}\n`
      }
      if (expands && /[`\\]|\$[({['"]/.test(body)) return false
    }
    heredocs = []
    return true
  }
  /** Commands up to the end, or to the ) of their group. */
  const commands = (nested: boolean): boolean => {
    /** The word so far, `null` between two words, and whether all of it stands outside quotes. */
    let word: string | null = null
    let plain = true
    /** A command may begin here. */
    let first = true
    const add = (more: string, isPlain: boolean) => {
      word = (word ?? '') + more
      plain &&= isPlain
    }
    const ends = (): boolean => {
      if (word === null) return true
      const command = plain ? word : ''
      // A { or } of its own in another place ends or begins a group in zsh alone.
      if (first ? NOT_FOLLOWED.has(command) : /^[{}]$/.test(command)) return false
      first &&= BEFORE_COMMAND.has(command)
      word = null
      plain = true
      return true
    }
    while (at < text.length) {
      const letter = text[at] ?? ''
      const next = text[at + 1]
      if (letter === ' ' || letter === '\t') {
        if (!ends()) return false
        at++
      } else if (letter === '\n') {
        if (!ends()) return false
        at++
        first = true
        if (heredocs.length > 0 && (nested || !bodies())) return false
      } else if (letter === '#' && word === null) {
        const stop = text.indexOf('\n', at)
        const end = stop < 0 ? text.length : stop
        if (/[;&|`$<>\\]/.test(text.slice(at, end))) return false
        at = end
      } else if (letter === '\\') {
        if (next === undefined || next === '`') return false
        if (next !== '\n') add(next, false)
        at += 2
      } else if (letter === "'") {
        const end = text.indexOf("'", at + 1)
        // fish takes \' in them for a letter.
        if (end < 0 || text[end - 1] === '\\') return false
        lines.push(
          ...text
            .slice(at + 1, end)
            .split('\n')
            .slice(1),
        )
        add('', false)
        at = end + 1
      } else if (letter === '"' || (letter === '$' && next === '"')) {
        add('', false)
        if (letter === '$') at++
        if (!doubleQuotes()) return false
      } else if (letter === '$') {
        add('$', true)
        if (!dollar(false)) return false
      } else if (letter === '`') return false
      else if (letter === '(') {
        // A group where a command begins. Else a function, a list, a pattern or what zsh runs for a file.
        if (word !== null || !first) return false
        at++
        if (!commands(true)) return false
        first = false
      } else if (letter === ')') {
        if (!nested || !ends()) return false
        at++
        return true
      } else if (letter === ';') {
        if (next === ';' || next === '&' || !ends()) return false
        at++
        first = true
      } else if (letter === '&' && next === '>') {
        if (!ends()) return false
        forces = true
        at++
      } else if (letter === '&' || letter === '|') {
        if (!ends()) return false
        at += next === letter || (letter === '|' && next === '&') ? 2 : 1
        first = true
      } else if (letter === '<' || letter === '>') {
        if (next === '(') return false
        // The number of a stream in front of it is no word of its own.
        if (plain && word !== null && /^\d$/.test(word)) word = null
        else if (!ends()) return false
        const rest = text.slice(at, at + 200)
        if (/^<<(?!<)/.test(rest)) {
          const found = HEREDOC.exec(rest)
          if (!found || nested) return false
          const [all, dash, bare] = found
          heredocs.push({ end: bare ?? found[3] ?? found[4] ?? '', tabs: dash === '-', expands: bare !== undefined })
          at += all.length
        } else {
          const operator = /^(?:<<<|<>|<&|>>|>&|>\||>!|[<>])/.exec(rest)?.[0] ?? letter
          if (/^(?:<>|>\||>!)$/.test(operator) || /^>&(?![\d-])/.test(rest)) forces = true
          at += operator.length
        }
      } else {
        // Another alphabet belongs in quotes: not every shell knows all of its letters as such.
        if (letter > '~') return false
        add(letter, true)
        at++
      }
    }
    return ends() && !nested
  }
  return commands(false) && heredocs.length === 0 && !(escapes && isOtherToCsh(text)) ? { forces, lines, sums } : null
}

/**
 * Whether csh, which ends double quotes at \\" too, finds a line in which all quotes end once more, so that it runs what
 * stands in quotes to the other shells. Where they do not end it runs nothing of that line, and only says so.
 */
function isOtherToCsh(text: string): boolean {
  // Its line goes on after a \\ at the end, in quotes also after two.
  if (/\\\\\n/.test(text)) return true
  const lines = text.replaceAll('\\\n', '  ').split('\n')
  return lines.some((line) => {
    let quote = ''
    let isOther = false
    for (let at = 0; at < line.length; at++) {
      const letter = line[at] ?? ''
      // A comment, with the quotes in it.
      if (quote === '' && letter === '#') break
      if (quote === '' && letter === '\\') at++
      else if (quote === '' && /["']/.test(letter)) quote = letter
      else if (quote !== '' && letter === quote) {
        isOther ||= letter === '"' && /(?<!\\)(?:\\\\)*\\$/.test(line.slice(0, at))
        quote = ''
      }
    }
    return isOther && quote === ''
  })
}

// ---- What its variables and its $(…) may be ----

/** What the line gives its variables, `null` where Vecdo cannot tell all of it. */
type Values = Map<string, readonly string[] | null>

/** Lists of containers, a date, and names of the system: letters that neither end a word nor begin an option. */
const LISTS_CONTAINERS =
  /^docker(?: container)? (?:ps|ls)(?: (?:-[alq]+|--all|--latest|--quiet|--no-trunc|(?:-[alq]*f|--filter)[ =]['"]?(?:[\w.=/:^-]|\\{1,2}\.)+\$?['"]?|-n ?1|--format[ =]['"]?\{\{ ?\.(?:ID|Names) ?\}\}['"]?))*$/
const NAMES_ONLY = / (?:-\w*q\w*|--quiet|--format[ =]['"]?\{\{ ?\.(?:ID|Names) ?\}\}['"]?)(?= |$)/
const PRINTS_NAMES =
  /^(?:docker compose(?: -[fp] [\w./-]+)* ps -q(?: [\w.-]+)?|hostname|uname -[a-z]+|whoami|date(?: -u)?(?: -d ?(?:'[\w :+-]+'|"[\w :+-]+"|[\w:+-]+))?(?: -u)? \+['"]?[%\w.:-]+['"]?)$/
/** What takes some lines of a list and leaves them as they are, or gives the ids of its containers and their images. */
const KEEPS_LINES =
  /\s*\|\s*(?:grep(?: -[a-zA-Z]+)* (?:'[^']*'|"[^"$`]*"|[\w.-]+)|(?:head|tail)(?: -(?:n ?)?\d+)?|sort|uniq|xargs docker(?: container)? inspect (?:-f|--format)[ =](['"])\{\{ ?\.(?:Id|Image) ?\}\}\1)\s*$/
/** What prints a number: of the system, how many lines there are, or one after the other. */
const PRINTS_NUMBER =
  /^(?:nproc|date \+%s|id -u|(?:(?:cut|cat|head)(?: -[\w.,]+(?:'.'|"[^"$`]")?)*|awk '[^'&|`<>()]*') \/proc\/(?:uptime|loadavg|stat)|[^;&`<>()]*\| ?wc -[lwc]|seq(?: -w)?(?: -?\d+){1,3})$/
/** A value that is one plain word wherever it stands. */
const PLAIN_WORD = /^\w[\w.@:/-]*$/
/** What a command prints for sure, as one that stands for all that it may be. `valuesOf`: what the line gives its names. */
function printed(command: string, valuesOf: (name: string) => readonly string[] | null | undefined) {
  let line = command
    .trim()
    .replace(/\$(?:\{([A-Za-z_]\w*)\}|([A-Za-z_]\w*))/g, (all, braced?: string, bare?: string) => {
      const values = valuesOf(braced ?? bare ?? '')
      return values?.every((value) => PLAIN_WORD.test(value)) ? (values[0] ?? all) : all
    })
  if (PRINTS_NUMBER.test(line)) return '1'
  // When the system started: two words, but in quotes.
  if (line === 'uptime -s') return '2026-12-30 08:00:00'
  for (let more = KEEPS_LINES.exec(line); more; more = KEEPS_LINES.exec(line)) line = line.slice(0, more.index)
  return PRINTS_NAMES.test(line) || (LISTS_CONTAINERS.test(line) && NAMES_ONLY.test(line)) ? 'name' : undefined
}

/** Variables of every system, and those by which the owner of a server says where its database is. */
const OF_THE_SYSTEM = /^(HOME|USER|LOGNAME|HOSTNAME|PWD|OLDPWD)$/
const OF_THE_SERVER = /^(DATABASE_URL|DB_\w+|POSTGRES\w*|PG\w+|MYSQL\w*|MARIADB\w*|REDIS\w*)$/
/** A value that stays one word without quotes, and is no option. */
const ONE_WORD = /^(?!-)[\w@%+=:,./~-]*$/
/** A $ that is a letter, because no name comes after it, like the one that ends name=^shop$. */
const LONE_DOLLAR = new RegExp(`^${SPLITS}?\\$(?:$|[\\s.,/|)])`)
/** The most ways to fill the words of a call that are looked at. */
const MOST_WAYS = 64

/**
 * Every text that a word may have when it runs, by the word with its marks (`Call.marked`), with `UNKNOWN` for what
 * nobody can read in quotes; `null` where the shell may make more words of it than Vecdo knows. `splits`: false for a
 * value that the line gives a variable.
 */
function textsOf(
  word: string,
  valuesOf: (name: string) => readonly string[] | null | undefined,
  splits = true,
): string[] | null {
  let texts = ['']
  for (let at = 0; at < word.length; ) {
    if (texts.length > MOST_WAYS || (word[at] === SPREADS && splits)) return null
    const isText = word[at] === AS_TEXT || LONE_DOLLAR.test(word.slice(at, at + 3))
    const isBare = !isText && word[at] === SPLITS && splits
    if (word[at] === AS_TEXT || word[at] === SPLITS || word[at] === SPREADS) at++
    const rest = word.slice(at)
    let length = 1
    let found: readonly string[] | null | undefined = [rest[0] ?? '']
    if (!isText && rest[0] === '`') return null
    const sum = isText ? null : sumAt(rest, 0)
    if (sum) {
      length = sum.text.length
      found = ['1']
    } else if (!isText && rest.startsWith('$(')) {
      length = endOfParentheses(rest, 1) + 1
      const inner = printed(rest.slice(2, length - 1), valuesOf)
      found = inner === undefined ? undefined : [inner]
    } else if (!isText && rest[0] === '$') {
      const known = /^\$(?:\{([A-Za-z_]\w*)\}|([A-Za-z_]\w*)|\{#\w+\}|[?#$!])/.exec(rest)
      const all = (known ?? PARAMETER.exec(rest) ?? VARIABLE.exec(rest))?.[0]
      const name = known?.[1] ?? known?.[2]
      length = all?.length ?? 1
      if (name !== undefined) {
        found = valuesOf(name)
        // They stay as they are: Vecdo does not know them, but the owner of the server gave them.
        if (found === undefined && (OF_THE_SYSTEM.test(name) || (!isBare && OF_THE_SERVER.test(name))))
          found = [`$${name}`]
      } else if (known) found = ['1']
      else if (all !== undefined) found = undefined
    }
    if (isBare && !found?.every((value) => ONE_WORD.test(value) || OF_THE_SYSTEM.test(value.slice(1)))) return null
    const more = found ?? [UNKNOWN]
    texts = texts.flatMap((text) => more.map((each) => text + each))
    at += length
  }
  return texts.length > MOST_WAYS ? null : [...new Set(texts)]
}

/** A word of a call with its marks, `null` where they are not the same each time that it stands there. */
const markedOf = ({ marked }: Call, word: string): string | null =>
  marked?.has(word) ? (marked.get(word) ?? null) : word

/** What the calls of a line give its variables: by name=…, for and read. All else that may makes the line no reading. */
function valuesIn(calls: readonly Call[]): Values {
  /** `splits`: the shell parts it into words, like $all of for each in $all. */
  const given = new Map<string, ({ word: string; splits: boolean } | null)[]>()
  const give = (name: string, word: string | null | undefined, splits = false) =>
    given.set(name, [...(given.get(name) ?? []), word == null ? null : { word, splits }])
  for (const call of calls) {
    const words = ownWords(call)
    let n = 0
    for (; ASSIGNMENT.test(words[n] ?? ''); n++) {
      const word = words[n] ?? ''
      const [, name, value] = /^([A-Za-z_]\w*)=(.*)$/s.exec(markedOf(call, word) ?? '') ?? []
      give(name ?? /^\w*/.exec(word)?.[0] ?? '', value)
    }
    const [program, name = '', within, ...list] = words.slice(n)
    if (program === 'read') for (const each of [name, within, ...list]) if (each) give(each, null)
    if (program !== 'for') continue
    if (within !== 'in') give(name, null)
    for (const word of list) give(name, markedOf(call, word), true)
  }
  const values: Values = new Map()
  const valuesOf = (name: string, seen: readonly string[]): readonly string[] | null | undefined => {
    if (values.has(name)) return values.get(name)
    const all = given.get(name)
    if (all === undefined) return undefined
    if (seen.includes(name) || seen.length > 8) return null
    const found: string[] = []
    for (const value of all) {
      const texts = value && textsOf(value.word, (other) => valuesOf(other, [...seen, name]), value.splits)
      if (!texts || found.length > MOST_WAYS) return null
      found.push(...texts)
    }
    return [...new Set(found)]
  }
  for (const name of given.keys()) values.set(name, valuesOf(name, []) ?? null)
  return values
}

// ---- What the shell here makes of a call ----

/** A heredoc whose word stands without quotes, with its marks: in it \\$ is a $, and all but $, ` and \\ is text. */
const inHeredoc = (text: string) =>
  text.replace(/\\([\\$`\n])/g, (_, letter: string) => (letter === '\n' ? '' : asText(letter)))

/** Every value that the line here may give a variable, `null` where Vecdo cannot tell them all. */
export type ValuesHere = (name: string) => readonly string[] | null

/**
 * The words that a call here may get, once for each way in which its shell may fill them, like `H=shop-1; ssh $H ls`, with
 * `UNKNOWN` in place of what nobody can read first. `sure`: these are all of them, and nothing in them is unknown.
 */
export function waysHere(
  call: Call,
  words: readonly string[],
  valuesOf: ValuesHere,
): { ways: string[][]; sure: boolean } {
  let ways: string[][] = [[]]
  let sure = true
  for (const word of words) {
    const marked = markedOf(call, word)
    const texts = textsOf(marked ?? word, valuesOf, false) ?? [UNKNOWN]
    const isBare = marked?.includes(SPLITS) === true
    // One value without quotes may be none, one or more words: zsh keeps it as one, bash parts it at its spaces.
    const asWords = texts.flatMap((text) => {
      const parts = isBare ? text.split(/[ \t\n]+/).filter(Boolean) : [text]
      return parts.length > 1 ? [[text], parts] : [parts]
    })
    if (marked === null || marked.includes(SPREADS) || texts.some((text) => text.includes(UNKNOWN))) sure = false
    if (isBare && texts.some((text) => /[*?[{]/.test(text))) sure = false
    if (ways.length * asWords.length > MOST_WAYS) return { ways, sure: false }
    ways = ways.flatMap((way) => asWords.map((more) => [...way, ...more]))
  }
  return { ways, sure }
}

/** What may come into a call here, once for each way: `text` says what a pipe gives it, where its words say all of it. */
export function inputsHere(call: Call, valuesOf: ValuesHere, piped: string | null): Input[] {
  const { stdin, expands, inputs = [], shares = [] } = call
  if (stdin !== '') {
    if (shares.some(mayRead)) return ['unknown']
    // The word after <<<, which ends with a new line here, or the text of a heredoc.
    const word = stdin.replace(/\n$/, '')
    const isWord = word !== stdin && call.marked?.has(word) === true
    const marked = expands ? inHeredoc(stdin) : isWord ? markedOf(call, word) : asText(word)
    const texts = marked === null ? null : textsOf(marked, valuesOf, false)
    // One with something in it that nobody can read first, like $(cat .env), is no text of the line.
    return texts?.map((text) => (text.includes(UNKNOWN) ? 'unknown' : { text: `${text}\n` })) ?? ['unknown']
  }
  if (inputs.length > 0) return inputs.every((file) => file === '/dev/null') ? ['nothing'] : ['unknown']
  if (!call.piped) return ['nothing']
  return piped === null ? ['unknown'] : [{ text: `${piped}\n` }]
}

/** Whether a call may read some of what comes into the group that it stands in. */
export function mayRead(call: Call): boolean {
  const words = ownWords(call)
  const [path = '', ...args] = words.slice(withoutWrappers(words).start)
  // case x in only compares: what comes in goes to the calls behind its patterns.
  return path !== '' && path !== 'case' && !SHAPES.has(path) && takesInput(programOf(path), args)
}

// ---- A line ----

/** `script`: the rest of the line itself, which its shell reads from there too, like that of `sh -s <<EOF`. */
type Comes = Input | 'script'

/** A line while it is judged. */
interface Line {
  text: string
  clear: boolean
  forces: boolean
  calls: readonly Call[]
  values: Values
  input: Comes
  depth: number
  /** The words of a tool here, like docker -H, and no line for a shell there. */
  ofTool?: boolean
  /** It runs on this computer, so the ssh in it is that of the user. */
  isHere?: boolean
  found: Done
  /** What it writes with >, and the commands that make a folder for that or say who may read it. */
  writes: { file: string; call: Call; by: string }[]
  makes: { words: string[]; by: string }[]
}

/** How many lines in lines are read, like sh -c '…' in docker exec, before one counts as unread. */
const MAX_LINES = 6
/** Files that are none, or go to who asked. */
const NOWHERE = /^\/dev\/(null|stdout|stderr|tty|fd\/[12])$/

/** What does nothing at all. */
const NOTHING: Done = {
  ...{ reads: false, adds: null, deletes: null, unread: null, database: null, over: null, other: null, unclear: null },
  ...{ known: null, runsInput: false, secrets: false, couldAdd: false },
}

function doneBy(text: string, input: Comes, depth: number, isHere = false): Done {
  const shell = asShellsRead(text)
  let calls: Call[]
  try {
    if (depth >= MAX_LINES) throw new Error('Too many lines in lines.')
    calls = callsIn(text)
  } catch {
    return { ...NOTHING, unread: text }
  }
  // csh ends its quotes with the line, and reads the next one as a line of its own.
  const hides = shell?.lines.some((each) => each.trim() !== '' && doneBy(each, 'nothing', depth + 1).deletes !== null)
  const values = valuesIn(calls)
  // A value like x[$(…)] would run what stands in its brackets, where a sum has its name.
  const counts = shell?.sums.every((name) => values.get(name)?.every((value) => /^\d*$/.test(value)))
  const clear = shell !== null && !hides && counts === true
  return judged({ text, clear, forces: shell?.forces === true, calls, input, depth, values, isHere })
}

function judged(given: Omit<Line, 'found' | 'writes' | 'makes'>): Done {
  const found = { ...NOTHING }
  const line: Line = { ...given, found, writes: [], makes: [] }
  const { text, clear, calls, depth } = line
  for (const call of calls) judge(line, call)
  if (!clear) {
    found.unclear ??= text
    if (writesOver(text)) found.over ??= text
  }
  const { writes, makes } = line
  const { deletes, unread, database, over, other, unclear } = found
  const isQuiet = !(deletes ?? unread ?? database ?? over ?? other ?? unclear)
  found.adds = isQuiet && depth === 0 ? newFiles(line) : null
  if (found.adds) return found
  found.reads = isQuiet && calls.length > 0 && writes.length + makes.length === 0
  found.couldAdd =
    isQuiet && depth === 0 && writes.length > 0 && writes.every(({ file, call }) => isNewData(line, file, call))
  found.over ??= writes[0]?.by ?? null
  found.other ??= makes[0]?.by ?? null
  found.known ??= writes[0]?.by ?? makes[0]?.by ?? null
  return found
}

/** Whether a line that not every shell reads alike has a > that empties a file, outside quotes. */
function writesOver(text: string): boolean {
  const unquoted = text.replace(/'[^']*'|"(?:[^"\\]|\\.)*"/g, "''")
  return /(^|[^>])>(?!>)/.test(unquoted.replace(/\d*>&\d+/g, '').replace(/\d*>>?\s*\/dev\/null/g, ''))
}

/** The words that a call may get, once for each way to fill them, `null` where Vecdo cannot tell how many they are. */
function given({ clear, values }: Line, words: readonly string[], call: Call): string[][] | null {
  if (!clear) return null
  let ways: string[][] = [[]]
  for (const word of words) {
    const marked = markedOf(call, word)
    const texts = marked === null ? null : textsOf(marked, (name) => values.get(name))
    if (marked === null || texts === null || ways.length * texts.length > MOST_WAYS) return null
    // Without quotes, a variable that is empty is no word at all.
    ways = ways.flatMap((way) => texts.map((text) => (text === '' && marked.startsWith(SPLITS) ? way : [...way, text])))
  }
  return ways
}

function judge(line: Line, call: Call): void {
  const words = ownWords(call)
  const files = (call.outputs ?? []).filter((file) => !NOWHERE.test(file))
  const by = [
    ...(words.length > 0 ? [wordsShown(words)] : []),
    ...files.map((file) => `${call.appends?.includes(file) ? '>>' : '>'} ${file}`),
  ].join(' ')
  for (const file of files) {
    // What is added to a file takes nothing away.
    if (call.appends?.includes(file)) {
      line.found.other ??= by
      line.found.known ??= by
    } else line.writes.push({ file, call, by })
  }
  if (secretWords(call.inputs ?? [], '/', { onDisk: false }).length > 0) line.found.secrets = true
  runs(line, words, call, inputOf(line, call))
}

/** What comes into a call. */
function inputOf(line: Line, call: Call): Comes {
  if (call.stdin !== '') {
    // After <<, whose end stands without quotes, and after <<< the shell may put something in.
    if (call.expands) return /[$`\\]/.test(call.stdin) ? 'unknown' : { text: call.stdin }
    const word = call.stdin.slice(0, -1)
    return markedOf(call, word) === asText(word) ? { text: call.stdin } : asOne(given(line, [word], call))
  }
  if (call.inputs?.length) return call.inputs.every((file) => file === '/dev/null') ? 'nothing' : 'unknown'
  if (call.piped) {
    // What echo says, where no shell takes a letter of it for another.
    const [program, ...rest] = call.producer ? ownWords(call.producer) : []
    if (program !== 'echo' || call.producer?.outputs?.length || rest.some((word) => /^-|\\/.test(word)))
      return 'unknown'
    return asOne(given(line, rest, call.producer ?? call))
  }
  // One text goes to the first that reads it, and nobody can tell what is left for the next.
  return typeof line.input === 'object' && line.calls.filter(takesFromLine).length > 1 ? 'unknown' : line.input
}

/** What comes in as these words, where there is one way alone to fill them and nothing in it that nobody knows. */
function asOne(ways: readonly string[][] | null): Comes {
  const text = ways?.length === 1 ? ways[0]?.join(' ') : undefined
  return text === undefined || text.includes(UNKNOWN) ? 'unknown' : { text: `${text}\n` }
}

/** Whether a call may read what comes into its line. */
function takesFromLine(call: Call): boolean {
  if (call.stdin !== '' || call.inputs?.length || call.piped) return false
  let words = ownWords(call)
  for (let inner = inContainer(words); inner; inner = inContainer(words)) {
    if (!inner.passes) return false
    words = words.slice(inner.at)
  }
  return mayRead({ words, stdin: '' })
}

// ---- What each command does ----

/** Words that only begin or end a loop, a choice or a group. */
const SHAPES = split('for fi done } esac')
/** Programs of the system, by a whole path, which are no script of a project, like /usr/bin/systemctl. */
const SYSTEM_FOLDERS = /^\/(usr\/(local\/)?)?s?bin\/[\w.[-]+$/
const isScript = (path: string) => path.includes('/') && !SYSTEM_FOLDERS.test(path)

/** What nsenter takes from a container with the files of the server: never -m, by which its programs are others. */
const NETWORK_OF = form({ alone: '--net --ipc --uts', valued: '--target', letters: 'niu', takes: 't' })

/**
 * Where the program of a call starts, after the variables in front of it and what only runs it with other rights, for a
 * time, with less weight or in the network of a container; `null` with a variable or an option that Vecdo does not know
 * as harmless.
 */
function programAt(words: readonly string[]): number | null {
  let n = 0
  const skip = (alone: RegExp, valued: RegExp = /^$/) => {
    for (; /^-./.test(words[n] ?? ''); n++) {
      if (valued.test(words[n] ?? '')) n++
      else if (!alone.test(words[n] ?? '')) return false
    }
    return true
  }
  const skipsInto = () => {
    const taken = takenApart(words.slice(n), NETWORK_OF, true)
    n = words.length - (taken?.others.length ?? 0)
    return taken !== null
  }
  for (;;) {
    const word = words[n]
    if (word === undefined) return words.length
    if (ASSIGNMENT.test(word)) {
      if (!isHarmlessSetting(word)) return null
      n++
      continue
    }
    if (isScript(word)) return n
    const program = programOf(word)
    if (!/^(sudo|timeout|nice|ionice|env|command|stdbuf|nsenter)$/.test(program)) return n
    n++
    // command -v only says where a program is. Alone, env shows all variables, with their passwords.
    if (program === 'command' && /^-[vV]$/.test(words[n] ?? '')) return words.length
    if (words[n] === undefined) return null
    const isKnown =
      program === 'sudo'
        ? skip(/^(-[nHE]+|-u[\w-]+|--(user|group)=[\w-]+)$/, /^(-u|-g|--user|--group)$/)
        : program === 'nice'
          ? skip(/^(-\d+|-n-?\d+|--adjustment=-?\d+)$/, /^-n$/)
          : program === 'ionice'
            ? skip(/^-[cn]\d$/, /^-[cn]$/)
            : program === 'stdbuf'
              ? skip(/^-[ioe][L\d]+$/)
              : program === 'timeout'
                ? skip(
                    /^--(preserve-status|foreground|verbose|(signal|kill-after)=\w+)$/,
                    /^(-[ks]|--signal|--kill-after)$/,
                  ) && /^\d+(\.\d+)?[smhd]?$/.test(words[n++] ?? '')
                : program === 'nsenter'
                  ? skipsInto()
                  : !/^-/.test(words[n] ?? '')
    if (!isKnown) return null
  }
}

/**
 * Where the command starts that docker, compose or kubectl runs in a container, and whether what comes in goes there.
 * `clear`: with options alone that Vecdo knows. `isNamed`: the line itself names a cluster or an engine, which is one
 * more computer and gets all that the command says. `null`: it runs none there.
 */
function inContainer(
  words: readonly string[],
): { at: number; passes: boolean; clear: boolean; isNamed: boolean } | null {
  const start = programAt(words) ?? withoutWrappers(words).start
  const program = programOf(words[start] ?? '')
  if (program === 'kubectl' || program === 'oc') {
    const end = words.indexOf('--')
    const before = words.slice(start + 1, end < 0 ? undefined : end)
    if (kubectlWords(before)[0] !== 'exec') return null
    // Without -- nobody can tell where the command begins.
    if (end < 0) return { at: words.length, passes: true, clear: false, isNamed: false }
    const asGet = before.map((word) => (word === 'exec' ? 'get' : word))
    const passes = before.some((word) => /^(--stdin(=true)?|-[a-z]*i[a-z]*)$/.test(word))
    return { at: end + 1, passes, clear: showsWith('kubectl', asGet), isNamed: namesAnother('kubectl', before) }
  }
  if (!/^(docker|podman|nerdctl|docker-compose)$/.test(program)) return null
  const globals = dockerGlobals(words, start + 1)
  const isOld = program === 'docker-compose'
  let n = isOld ? start + 1 : globals.next
  const isCompose = isOld || words[n] === 'compose'
  const isNamed = !isOld && namesAnother('docker', globals.options)
  let clear = isOld || showsWith('docker', [...globals.options, 'ps'])
  if (isCompose) {
    const compose = composeStart(words, isOld ? n : n + 1)
    clear &&= showsWith('docker-compose', [...compose.options, 'ps'])
    n = compose.next - 1
  } else if (words[n] === 'container') n++
  const sub = words[n++]
  if (sub !== 'exec' && sub !== 'run') return null
  let passes = isCompose
  for (; /^-/.test(words[n] ?? ''); n++) {
    const word = words[n] ?? ''
    if (/^-[itT]+$|^--(interactive|tty|no-tty|no-TTY|rm)$/.test(word)) passes ||= /^-\w*i|^--interactive/.test(word)
    else if (/^(-e|--env)$/.test(word)) clear &&= isHarmlessSetting(words[++n] ?? '')
    else if (/^(-u|--user|-w|--workdir|--index|--network|--net)$/.test(word)) n++
    else if (!/^(-u\S+|--(user|workdir|index|network|net)=\S+)$/.test(word)) clear = false
  }
  n++ // the container, the service or the image
  // A new container only for a client, like docker run --rm postgres psql -h db -c 'select 1'.
  if (sub === 'run' && clientIn({ words: words.slice(n), stdin: '' }) === null) return null
  return { at: n, passes, clear, isNamed }
}

/** What a command does. `words`: its own, without its files; `input`: what comes into it. */
function runs(line: Line, words: readonly string[], call: Call, input: Comes): void {
  const { found } = line
  const shown = wordsShown(words)
  const strict = programAt(words)
  const start = strict ?? withoutWrappers(words).start
  const wrappers = words.slice(0, start).filter((word) => !ASSIGNMENT.test(word))
  if (strict === null || given(line, wrappers, call) === null) found.unclear ??= shown
  const [path = '', ...args] = words.slice(start)
  if (path === 'for' && /^PG/.test(args[0] ?? '')) found.unclear ??= shown
  if (path === '' || SHAPES.has(path)) return
  const inner = inContainer(words)
  // A script there by its name.
  if (isScript(path)) found.unread ??= shown
  else if (path.includes('$')) {
    // A program by a variable, like $X of X='rm -rf'.
    found.unclear ??= shown
    for (const value of line.values.get(/^\$\{?(\w+)\}?$/.exec(path)?.[1] ?? '') ?? [])
      join(found, doneBy([value, wordsShown(args)].join(' '), input, line.depth + 1))
  } else if (inner) {
    // The words of a tool here name the computer that all of this is about.
    if (inner.isNamed && line.ofTool !== true) found.other ??= shown
    if (!inner.clear || given(line, words.slice(start, inner.at), call) === null) found.unclear ??= shown
    if (words[inner.at] === undefined) found.unread ??= shown
    const own = words.slice(inner.at)
    const passed = inner.passes ? input : 'nothing'
    const inside: Line = { ...line, isHere: false, found: { ...NOTHING } }
    runs(inside, own, call, passed)
    // A script of an image is none of the server: that it runs there is asked, and not as if data went.
    const isOfServer = line.ofTool !== true && !/^(kubectl|oc)$/.test(programOf(path))
    if (isOfServer && !inside.found.runsInput && !clientIn({ words: own, stdin: '' })) {
      found.other ??= inside.found.unread
      inside.found.unread = null
    }
    join(found, inside.found)
  } else ofProgram(line, [programOf(path), ...args], call, input, shown)
}

/** What a program does. `words`: its name and its words. */
function ofProgram(line: Line, words: readonly string[], call: Call, input: Comes, shown: string): void {
  const { found } = line
  const [program = '', ...args] = words
  if (!USES_KEYS.has(program) && secretWords(args, '/', { program, onDisk: false }).length > 0) found.secrets = true
  if (/^python[23]?(\.\d+)?$/.test(program) && ofPython(line, args, call, input, shown)) return
  // What it takes of the script itself is missing there for the shell, which then reads on in the middle of it.
  if (input === 'script' && takesInput(program, args)) runsWhatComes(found, shown)
  if (clientIn({ words: [...words], stdin: '' })) ofClient(line, words, call, input, shown)
  else if (SHELLS.has(program)) ofShell(line, words, call, input, shown)
  else if (program === 'ssh' && line.isHere === true) ofSsh(line, args, call, input, shown)
  else if (program === 'xargs') ofXargs(found, args, shown)
  else if (!showsAlways(program)) {
    const ways = given(line, args, call)
    if (program === 'find') ofFind(line, ways, args, shown)
    else if (/^(mkdir|chmod)$/.test(program)) line.makes.push({ words: [...words], by: shown })
    else if (!showsSome(program) || !ways?.every((way) => showsThere(program, way)))
      ofOther(line, words, { ways, input, shown })
    else if (
      sendsInput(program, args) &&
      input !== 'nothing' &&
      (typeof input !== 'object' || isOfServer(input.text))
    ) {
      found.other ??= shown
      found.known ??= shown
    }
  }
}

/** Whether a program there only shows something, and tells no other computer what is on that one. */
const showsThere = (program: string, args: readonly string[]) => showsWith(program, args) && !tellsMore(program, args)

/** A program that is not known to only read with these words. */
function ofOther(
  line: Line,
  [program = '', ...args]: readonly string[],
  { ways, input, shown }: { ways: string[][] | null; input: Comes; shown: string },
): void {
  const { found } = line
  const sends = sendsInput(program, args) && input !== 'nothing'
  if (changesThere(program, args) || sends || tellsOfServer(program, args)) found.known ??= shown
  if (deletesThere(program, args)) found.deletes ??= shown
  else if (replaces(program, args)) found.over ??= shown
  else if (runsUnread(program, args)) found.unread ??= shown
  // One that Vecdo does not know may run what comes in, like the client of another database.
  else if (input !== 'nothing' && !knowsWords(program) && takesInput(program, args) && !keepsInput(program, args))
    runsWhatComes(found, shown)
  else {
    const isUnclear = showsSome(program) && (ways === null || ways.flat().some((word) => word.includes(UNKNOWN)))
    found[isUnclear ? 'unclear' : 'other'] ??= shown
    if (RUNS_ANOTHER.has(program)) ofRunner(line, args, input, shown)
  }
}

/** Whether a program puts something in the place of what is there, or may, like > does. */
function replaces(program: string, args: readonly string[]): boolean {
  if (program === 'git') return GIT_REPLACES.test(wordsOfGit(args))
  if (/^(tee|sponge)$/.test(program))
    return !args.some((arg) => /^(-[a-z]*a|--append)/.test(arg)) && args.some((arg) => !/^-|^\/dev\/null$/.test(arg))
  return /^(mv|dd)$/.test(program)
}

/** Whether a program only stores or unpacks what comes in, like tar xz, docker load or kubectl apply -f -. */
function keepsInput(program: string, args: readonly string[]): boolean {
  if (/^(docker|podman|nerdctl)$/.test(program)) return /^(image )?(load|import)\b/.test(wordsOfGit(args))
  if (program === 'kubectl' || program === 'oc') return /^(apply|create|replace)$/.test(kubectlWords(args)[0] ?? '')
  return KEEPS_INPUT.has(program)
}
const KEEPS_INPUT = split(
  'tar bsdtar cpio pax tee gzip gunzip bzip2 bunzip2 xz unxz zstd unzstd lz4 base64 pv split install cat sed',
)

/** Programs that run another one, or a line, that stands among their words. */
const RUNS_ANOTHER = split(
  `nohup time setsid watch doas exec busybox chroot flock parallel su runuser strace ltrace unshare nsenter systemd-run
  chrt taskset setpriv script expect ssh at batch entr find env sudo timeout nice ionice stdbuf command trap alias`,
)
/** What a program runs that stands among the words of another: what deletes or surely changes something. */
function ofRunner({ found, depth }: Line, args: readonly string[], input: Comes, shown: string): void {
  for (const [n, arg] of args.entries()) {
    if (changesThere(arg, args.slice(n + 1))) found.known ??= shown
    if (deletesThere(programOf(arg), args.slice(n + 1))) found.deletes ??= shown
    else if (/\s/.test(arg)) {
      const inner = doneBy(arg.replace(/^\w+=/, ''), input, depth + 1)
      found.deletes ??= inner.deletes
      found.known ??= inner.known ?? inner.database ?? inner.over
    }
  }
}

/**
 * Python with code that opens files only to read them, whose text stands in the line or comes in with it. Each program that
 * it starts counts as one of the line.
 */
function ofPython(line: Line, args: readonly string[], call: Call, input: Comes, shown: string): boolean {
  let left = input
  const codes = given(line, args, call)?.map((way) => {
    const at = way.findIndex((word) => !/^-[IEsSuBq]+$/.test(word))
    if (way[at] === '-c') return way[at + 1]
    const isFed = at < 0 || way[at] === '-'
    if (isFed && input === 'unknown') runsWhatComes(line.found, shown)
    const isInput = isFed && typeof input === 'object'
    // Python has read all of it before it starts anything.
    if (isInput) left = 'nothing'
    return isInput ? input.text : undefined
  })
  // What it reads of a script that comes in is missing there for its shell.
  const isKnown = (code?: string): code is string =>
    code !== undefined && !code.includes(UNKNOWN) && !(input === 'script' && code.includes('stdin'))
  if (!codes?.every(isKnown)) return false
  const starts = codes.map((code) => (onlyReads(code) ? [] : linesOfReader(code)))
  // Code that only reads, compares and writes files, and not only reads them.
  if (codes.some((code, n) => starts[n] === null && onlyEdits(code))) line.found.known ??= shown
  if (starts.includes(null)) return false
  const texts = codes.flatMap((code) => textsOfPython(code) ?? []).map(({ text }) => text)
  if (secretWords(texts, '/', { onDisk: false }).length > 0) line.found.secrets = true
  for (const started of new Set(starts.flatMap((lines) => lines ?? [])))
    join(line.found, doneBy(started, left, line.depth + 1))
  return true
}

/** Programs that delete data wherever they run. */
const DELETES =
  /^(rm|rmdir|unlink|srm|shred|wipe|truncate|mkfs(\.\w+)?|wipefs|blkdiscard|fdisk|sfdisk|parted|trash|trash-put|zfs|zpool|lvremove|vgremove|pvremove)$/
/** What git throws away, by its command and what comes after it. */
const GIT_DELETES =
  /^(?:clean|rm|restore|filter-branch|filter-repo|gc|prune|(?:reset|checkout|switch)\b.* (?:--hard|--force|--discard-changes|-f|--|\.)|stash (?:drop|clear|pop)|branch\b.* (?:--delete|-[a-zA-Z]*[dD])|push\b.* (?:--delete|-d|--mirror|--prune)|reflog (?:expire|delete)|update-ref\b.* -d|worktree (?:remove|prune))(?= |$)/
/** What git puts in the place of something, or may. */
const GIT_REPLACES = /^(reset|stash|branch|push|reflog|update-ref|worktree|checkout)( |$)/
/** The command of git with what comes after it, without the options in front, like -C and its folder. */
function wordsOfGit(args: readonly string[]): string {
  const at = args.findIndex((arg, n) => !arg.startsWith('-') && !/^-[Cc]$/.test(args[n - 1] ?? ''))
  return at < 0 ? '' : args.slice(at).join(' ')
}

/** Whether a program visibly deletes data there. */
function deletesThere(program: string, args: readonly string[]): boolean {
  if (DELETES.test(program)) return true
  if (program === 'rsync') return args.some((arg) => /^--(delete|del)(-[\w-]+)?$|^--remove-source-files$/.test(arg))
  if (program === 'git') return GIT_DELETES.test(wordsOfGit(args))
  if (program === 'kubectl' || program === 'oc') return /^(delete|drain)$/.test(kubectlWords(args)[0] ?? '')
  if (!/^(docker|podman|docker-compose)$/.test(program)) return false
  const words = program === 'docker-compose' ? ['compose', ...args] : args.slice(dockerGlobals(args, 0).next)
  const { prunes, downWithVolumes, removesVolumes, removesWithVolumes } = dockerDeletes(words)
  return prunes || downWithVolumes || removesVolumes || removesWithVolumes
}

/**
 * What a command of Docker or Podman deletes, from its words after its own options: pruning, the volumes of compose down
 * -v, volume rm, or a container with its anonymous volumes, like rm -v.
 */
export function dockerDeletes(rest: readonly string[]) {
  const line = rest.join(' ')
  const prunes = /^(volume prune|system prune)\b/.test(line)
  const compose = rest[0] === 'compose' ? composeStart(rest, 1) : null
  const withVolumes = (words: readonly string[]) =>
    words.some((arg) => /^--volumes(=(true|1))?$/.test(arg) || /^-[a-z]*v/.test(arg))
  const downWithVolumes = compose?.sub === 'down' && withVolumes(rest.slice(compose.next))
  const removesVolumes = /^volume (rm|remove)\b/.test(line)
  // A container with its anonymous volumes, often the data folder of a database.
  const removesWithVolumes =
    (compose?.sub === 'rm' && withVolumes(rest.slice(compose.next))) ||
    (/^(container )?(rm|remove)\b/.test(line) && withVolumes(rest.slice(1)))
  return { prunes, compose, downWithVolumes, removesVolumes, removesWithVolumes }
}

/** Commands of package managers and the like that only install or build, which delete no data of their own. */
const INSTALLS =
  /^(npm (ci|install|i|update|prune|rebuild)|pnpm (install|i|add|update|prune|fetch)|yarn( install)?|bun (install|i|add)|pip3? install|bundle install|composer install|go (build|mod \w+|get)|cargo (build|fetch)|mix (deps\.get|compile))(\s|$)/
const RUNS_CODE = /^(python[\d.]*|node|nodejs|ruby|perl|php|deno|bun|osascript|lua|Rscript)$/
/** Those that run a script of a project by its name, or the migrations of its database. */
const RUNS_SCRIPTS =
  /^(npm|pnpm|yarn|bun|npx|pnpx|bunx|make|gmake|just|task|rake|rails|bundle|composer|mix|artisan|prisma|knex|sequelize|alembic|flyway|liquibase|dbmate|migrate|diesel|sqlx)$/

/**
 * Whether a program runs there what Vecdo cannot read first: code, a file of a language, like python3 manage.py flush, a
 * script of a package or task runner, like npm run reset or rake db:drop, a tool of migrations, or eval and source.
 * Installs and builds are no such script, and a version or a list only shows.
 */
function runsUnread(program: string, args: readonly string[]): boolean {
  if (/^(eval|source|\.)$/.test(program)) return true
  if (RUNS_CODE.test(program) && args.some((arg) => /^-(c|e|r|E|-eval|-command)$/.test(arg))) return true
  if (INSTALLS.test([program, ...args].join(' '))) return false
  const file = args.find((arg) => !arg.startsWith('-'))
  if (/^(version|ls|list|outdated|view|info|why|status|help)$/.test(file ?? '')) return false
  if (args.length === 1 && /^(-v|-V|--version|--help|-h)$/.test(args[0] ?? '')) return false
  return RUNS_SCRIPTS.test(program) || (RUNS_CODE.test(program) && file !== undefined)
}

/** The shells that read a line as Vecdo does, and the options with which they run nothing besides it, unlike --rcfile. */
const OF_SH = split('sh bash dash zsh ash ksh mksh')
const OF_SHELL = /^(-[cefhlnsuvx]*o?|--(login|noprofile|norc|posix)?|pipefail|errexit|nounset|xtrace|noglob)$/

/** A shell: the line of its -c, or what comes in. */
function ofShell(line: Line, words: readonly string[], call: Call, input: Comes, shown: string): void {
  const { found, depth, isHere } = line
  const [program = '', ...args] = words
  const takes = shellRuns(args)
  if (takes === 'nothing') return
  // A file there, what nobody can read, or one that waits for a person.
  if (typeof takes === 'object' ? 'file' in takes : typeof input !== 'object') {
    if (takes === 'input' && input !== 'nothing') runsWhatComes(found, shown)
    else found.unread ??= shown
    return
  }
  const text = typeof takes === 'object' && 'line' in takes ? takes.line : undefined
  // The words after its line, or after -s, only are $1 and so on in it.
  const end =
    text !== undefined
      ? args.indexOf(text)
      : args.findIndex((arg) => /^(--?|-[a-z]*s[a-z]*)$/.test(arg)) + 1 || args.length
  if (!OF_SH.has(program) || !args.slice(0, end).every((arg) => OF_SHELL.test(arg))) found.other ??= shown
  if (text !== undefined) {
    const ways = given(line, [words[end + 1] ?? ''], call)
    if (ways === null || ways.some(([way = '']) => way.includes(UNKNOWN))) found.unclear ??= shown
    for (const [way = ''] of ways ?? [[text]]) join(found, doneBy(way, input, depth + 1, isHere))
  } else if (typeof input === 'object') join(found, doneBy(input.text, 'script', depth + 1, isHere))
}

/**
 * ssh on this computer: what its line does there. Only where its words say all of it: straight to a host, with options
 * that only say how to connect, and with a line.
 */
function ofSsh(line: Line, args: readonly string[], call: Call, input: Comes, shown: string): void {
  const { found, depth } = line
  const ways = given(line, args, call)
  if (!ways || ways.flat().some((word) => word.includes(UNKNOWN))) found.unclear ??= shown
  for (const way of ways ?? []) {
    const { host, line: there, closed, shows, opens, known, direct, settings, runsHere } = askedOfSsh(way)
    const isPlain = known && direct && !shows && !opens && settings === null && runsHere.length === 0
    if (!isPlain || host === null || !isHost(host) || there === null) found.other ??= shown
    else join(found, doneBy(there, closed ? 'nothing' : input, depth + 1))
  }
}

/** Finds that a program runs what comes in, which Vecdo cannot read first. */
function runsWhatComes(found: Done, shown: string): void {
  found.unread ??= shown
  found.runsInput = true
}

/** Adds what a line in a line does to what is found. */
function join(found: Done, inner: Done): void {
  found.deletes ??= inner.deletes
  found.unread ??= inner.unread
  found.runsInput ||= inner.runsInput
  found.database ??= inner.database
  found.over ??= inner.over
  found.other ??= inner.other
  found.known ??= inner.known
  found.unclear ??= inner.unclear
  found.secrets ||= inner.secrets
}

/** xargs, which gives a program words that nobody can read first. */
function ofXargs(found: Done, args: readonly string[], shown: string): void {
  let n = 0
  while (/^(-[rt0]+|-[nILPdsE]\S*|--(null|no-run-if-empty|verbose|max-args=\d+|max-procs=\d+))$/.test(args[n] ?? ''))
    n += /^-[nILPdsE]$/.test(args[n] ?? '') ? 2 : 1
  // With -I ls each `ls` among its words is what comes in, also the program itself.
  const { fills } = startedBy(['xargs', ...args])
  const filled = args.slice(n).map((word) => (fills.some((fill) => word.includes(fill)) ? UNKNOWN : word))
  const [path = 'echo', ...rest] = filled
  const program = isScript(path) || path === UNKNOWN ? '' : programOf(path)
  if (showsAlways(program) || (/^(docker|podman)$/.test(program) && showsThere(program, [...rest, UNKNOWN]))) return
  if (changesThere(program, rest)) found.known ??= shown
  if (deletesThere(program, rest)) found.deletes ??= shown
  else found.unread ??= shown
}

/** What may stand in a word that Vecdo cannot fill: each part of {a,b}, and what the line gives its variables. */
function mayHold({ values }: Line, word: string): string[] {
  const names = [...word.matchAll(/\$\{?(\w+)/g)].map(([, name = '']) => name)
  return [word, ...names.flatMap((name) => values.get(name) ?? [])].flatMap((text) => text.split(/[{},\s]+/))
}

/** What find does with what it finds. `ways`: its words as it gets them. */
function ofFind(line: Line, ways: readonly string[][] | null, args: readonly string[], shown: string): void {
  const { found } = line
  if (ways === null) found.unclear ??= shown
  for (const words of ways ?? [args.flatMap((arg) => (/[{$]/.test(arg) ? mayHold(line, arg) : [arg]))]) {
    for (const [n, word] of words.entries()) {
      if (word === '-delete') found.deletes ??= shown
      else if (/^-(fprint\w*|fls)$/.test(word)) found.over ??= shown
      else if (/^-(exec|execdir|ok|okdir)$/.test(word)) {
        const end = words.findIndex((each, at) => at > n && /^[;+]$/.test(each))
        const [path = '', ...rest] = words.slice(n + 1, end < 0 ? undefined : end)
        const program = isScript(path) ? '' : programOf(path)
        if (showsThere(program, rest)) continue
        if (changesThere(program, rest)) found.known ??= shown
        if (deletesThere(program, rest)) found.deletes ??= shown
        else if (program === '' || SHELLS.has(program) || runsUnread(program, rest)) found.unread ??= shown
        else found.over ??= shown
      } else if (word.includes(UNKNOWN)) found.unclear ??= shown
    }
  }
}

/** The options of clients of databases with which they only show: none names a file that they write, load or run. */
const CLIENTS: Record<string, RegExp> = {
  psql: /^(-[AaEeHqStXxz01cdFhPpRTUWwlV]|--(csv|command|dbname|echo-all|echo-errors|echo-queries|echo-hidden|expanded|field-separator|field-separator-zero|host|html|list|no-align|no-password|no-psqlrc|no-readline|password|port|pset|quiet|record-separator|record-separator-zero|single-line|single-transaction|table-attr|tuples-only|username|version))$/,
  mysql:
    /^(-[ABCDEHNPSehnpqrstuvW]|-p.+|--(host|port|user|password|database|execute|socket|protocol|batch|silent|skip-column-names|raw|table|vertical|verbose|xml|html|connect-timeout|default-character-set|ssl-mode|ssl-ca|ssl-cert|ssl-key|quick|no-auto-rehash|skip-auto-rehash|safe-updates|version|no-defaults)(=.*)?)$/,
  mysqladmin: /^-([hPuS].*|p.*)$|^--(host|port|user|password|socket)(=.*)?$/,
  sqlite3:
    /^-{1,2}(readonly|header|noheader|column|csv|json|line|list|box|table|markdown|html|quote|tabs|bail|batch|separator|nullvalue|newline|version|cmd)$/,
  'redis-cli':
    /^(-[hpanu]|--(user|pass|tls|sni|cacert|cert|key|raw|no-raw|csv|json|no-auth-warning|scan|pattern|stat|bigkeys|memkeys|latency))$/,
  pg_restore: /^(-l|--list)$/,
}
/** Of these the next word only says where the database is, and as whom. */
const CONNECTS = /^(-[UdhpuaPD]|--(username|user|dbname|database|host|port|password|pass))$/
const MYSQLADMIN = /^(status|extended-status|processlist|version|ping|variables)$/

/** Whether a client of a database only shows with these options, whatever its statements are. */
function showsOnly({ name, args, unread }: Client): boolean {
  const own = name === 'mariadb' ? 'mysql' : name === 'valkey-cli' ? 'redis-cli' : name
  const options = Object.hasOwn(CLIENTS, own) ? CLIENTS[own] : undefined
  if (!options || unread) return false
  const isValue = (n: number) => CONNECTS.test(args[n - 1] ?? '')
  // What comes after the command of redis is its own, like the -1 of LRANGE.
  const command = own === 'redis-cli' ? args.findIndex((arg, n) => !arg.startsWith('-') && !isValue(n)) : args.length
  return args.every((arg, n) => {
    if (arg.includes(UNKNOWN)) return isValue(n) || /^(-p|--password=)/.test(arg)
    if (/^-./.test(arg)) return n > command || options.test(arg)
    return own !== 'mysqladmin' || isValue(n) || MYSQLADMIN.test(arg)
  })
}

/** The hosts that the words of a client of a database name: by an option, in an address, or in pairs like host=db. */
function hostsIn(args: readonly string[]): string[] {
  return args.flatMap((arg, n) => {
    if (/^(-h|--host)$/.test(args[n - 1] ?? '')) return [arg]
    const [, own] = /^(?:-h|--host=)(.+)$/s.exec(arg) ?? []
    const [, inAddress] =
      /:\/\/(?:[^/?#]*@)?([^/?#]*)/.exec(arg) ?? /(?:^|[\s?&])host(?:addr)?\s*=\s*([^\s&]+)/.exec(arg) ?? []
    return [own, inAddress].filter((host) => host !== undefined)
  })
}
/** A variable of the server that says by its name that it is a password or a key. */
const OF_A_KEY = /\$\{?\w*(?:PASS|PWD|SECRET|TOKEN|KEY)/i
/** A host that the server itself gives, whole, and one of its own network: itself, a socket or a service of compose. */
const OWN_HOST = /^\$\{?\w+\}?(?::[\w${}]*)?$/
const NEAR =
  /^(?:[\w-]*|\/.*|127\.[\d.]+|\[?::1\]?|[\w.-]+\.localhost|(?:host|gateway)\.(?:docker|containers)\.internal)(?::\d+)?$/
/**
 * Whether name=value in front of a program, or for a container, changes nothing of what it does. Those of the clients of
 * PostgreSQL say where these go and as whom, so they stand there as they are, but for the password.
 */
function isHarmlessSetting(word: string): boolean {
  const [, name = '', value = ''] = /^(\w+)(?:=(.*))?$/s.exec(word) ?? []
  if (!isHarmlessName(name)) return false
  if (!/^PG(?!PASSWORD$)/.test(name)) return true
  return word.includes('=') && !/[$`]/.test(value) && (name !== 'PGHOST' || NEAR.test(value))
}
/** Where a client is told its user or its database, and its password. */
const LOGIN = /^(-[UudDnp]|--(username|user|dbname|database|port))$|^(-[UudD].|--(username|user|dbname|database|port)=)/
const PASSWORD = /^(-p.|--pass(word)?=)/

/**
 * Whether a client tells a computer that the line names something that only the server has: in its statements, or in the
 * name of that computer or of its user. It gets the login, because without one it says nothing.
 */
function tellsDatabase({ name, args }: Client, input: Comes): boolean {
  const has = (text: string) => isOfServer(text) || text.includes(UNKNOWN)
  const isPlain = (text: string) => !OF_A_KEY.test(text) && !text.includes(UNKNOWN)
  const named = hostsIn(args).filter((host) => !NEAR.test(host) && host !== UNKNOWN)
  if (named.some((host) => has(host) && !(OWN_HOST.test(host) && isPlain(host)))) return true
  if (named.every(has)) return false
  if (typeof input === 'object' && isOfServer(input.text)) return true
  return args.some((arg, n) => {
    const before = args[n - 1] ?? ''
    if (!has(arg) || PASSWORD.test(arg) || (/^(redis|valkey)-cli$/.test(name) && /^(-a|--pass)$/.test(before)))
      return false
    const [, behind] = /^\w+:\/\/(?:[^/?#]*@)?(.*)$/s.exec(arg) ?? []
    return !isPlain(behind ?? arg) || (behind === undefined && !LOGIN.test(before) && !LOGIN.test(arg))
  })
}

/** A client of a database, by its statements. */
function ofClient(line: Line, words: readonly string[], call: Call, input: Comes, shown: string): void {
  const { found } = line
  const ways = given(line, words, call)
  for (const way of ways ?? [[...words]]) {
    const asked: Call = { words: way, stdin: typeof input === 'object' ? input.text : '' }
    if (input === 'unknown' || input === 'script') asked.piped = true
    const client = clientIn(asked)
    if (!client) {
      found.other ??= shown
      return
    }
    if (tellsDatabase(client, input)) {
      found.other ??= shown
      found.known ??= shown
    }
    // What it runs besides its statements, like \! of psql.
    const { commands, server, unreadable } = clientEscapes(client, [asked], 0, null)
    for (const command of [...commands, ...server]) join(found, doneBy(command, 'nothing', line.depth + 1))
    if (unreadable) found.unread ??= shown
    const effect = clientEffect(client, [asked], 0, null)
    if (effect === 'delete') found.deletes ??= shown
    else if (effect === 'change' && isUnseen(client, [asked], 0, null)) {
      if (input === 'unknown') runsWhatComes(found, shown)
      found.unread ??= shown
    } else if (effect === 'change') found.database ??= shown
    else if (ways === null) found.unclear ??= shown
    else if (!showsOnly(client)) found.other ??= shown
  }
}

// ---- New files ----

/** `set -C` in front, after which a > writes over no file. With && behind it, because csh knows no -C and goes on. */
const KEEPS_FILES = /^\s*(?:umask\s+0?[0-7]{3}\s*(?:&&|;|\n)\s*)?set\s+-C\s*&&/
/** Folders in which something runs, serves or reads what is put there. */
const USED =
  /^(www|html|htdocs|public\w*|static|sites?\S*|web|webroot|webapps?|cron\S*|spool|systemd|etc|init\S*|\S+\.d|s?bin|lib\d*|conf\S*|migrations?|docker-entrypoint\S*|plugins?|modules?|scripts?|hooks|templates?|views|functions?|jobs?|queue|inbox|imports?|incoming|uploads?|media)$/i
/** Folders for copies, by their name, and where one of them is known to be served to nobody. */
const FOR_COPIES = new Set(['backup', 'backups', 'dump', 'dumps', 'snapshot', 'snapshots'])
const HOLDS_COPIES = new Set(['srv', 'var', 'opt'])
/** Files that no system runs, loads or serves by itself: packed ones, and in a folder for copies plain ones too. */
const PACKED = /\.(dump|bak|backup|tar|tgz|tbz2?|txz|gz|bz2|xz|zst|zip|7z|png|jpe?g|webp|mp4)$/i
const PLAIN = /\.(sql|csv|tsv|parquet|sqlite3?|rdb|txt|log|json|jsonl|md5|sha256|sha512)$/i

/** Dumps, tables, archives and pictures. A .json, a .txt or a .log is none here: it may be settings, or have a key in it. */
const DATA = /^(dump|sql|csv|tsv|parquet|sqlite3?|rdb|tar|tgz|tbz2?|txz|zip|7z|png|jpe?g|webp|mp4)$/i

/**
 * Whether a file of this computer has only data, by what it is called. One that is packed, or kept under another ending,
 * counts by its name before that, so that site.yml.bak is none.
 */
export function isDataFile(name: string): boolean {
  if (name.length > 255) return false
  const itself = name.replace(/(?:\.(?:gz|bz2|xz|zst|bak|backup))+$/i, '')
  const [, ending] = /\.(7z|[a-z]\w*)$/i.exec(itself) ?? []
  return ending === undefined ? itself !== name : DATA.test(ending)
}

/** The endings of what is counted of a file. */
const SUMS = new Set(['md5', 'sha256', 'sha512'])
/**
 * Whether a file of this computer says by its name that it is a copy of data, which may go to a server by itself: one with
 * only data, or what is counted of one. Not a text, a log or JSON, which may be anything, like a list of passwords.
 */
export const isDataName = (name: string): boolean =>
  isDataFile(name) || SUMS.has(name.slice(name.lastIndexOf('.') + 1).toLowerCase())

/** Whether a new file at a path of another computer is only data: in a place for copies, where nothing uses it. */
export function isForData(path: string): boolean {
  const [, home, rest = ''] = /^(~|\$HOME|\$\{HOME\})?(\/[\w.+@:,=/-]+)$/.exec(path) ?? []
  const folders = rest.split('/').slice(1)
  const name = folders.pop() ?? ''
  // No way up, and nothing hidden.
  if ([...folders, name].some((part) => part === '' || /^\.|\.$/.test(part))) return false
  if (folders.some((part) => USED.test(part))) return false
  const [top = '', second = ''] = folders
  const isPacked = PACKED.test(name)
  const isData = isPacked || PLAIN.test(name)
  // In a home folder only itself and a folder for copies in it: what else is there may be a site.
  const inHome = (own: readonly string[]) => (own.length === 0 ? isPacked : FOR_COPIES.has(own[0] ?? '') && isData)
  if (home !== undefined) return inHome(folders)
  if (top === 'tmp' || (top === 'var' && second === 'tmp') || FOR_COPIES.has(top)) return isData
  // No server of pages may read what is in the home folder of root.
  if (top === 'root') return isPacked || (isData && folders.some((part) => FOR_COPIES.has(part)))
  if (top === 'home') return folders.length > 1 && inHome(folders.slice(2))
  return HOLDS_COPIES.has(top) && FOR_COPIES.has(second) && isData
}

/** Whether a file that a call writes with > is one for data, by every name that it may have. */
function isNewData(line: Line, file: string, call: Call): boolean {
  return given(line, [file], call)?.every(([path = '']) => isForData(path)) === true
}

/**
 * The new files with data that a line makes, when that is all that it does, `null` otherwise: with `set -C` in front no
 * shell writes over a file that is there, so that nothing can go.
 */
function newFiles(line: Line): string[] | null {
  const { text, clear, forces, calls, writes, makes } = line
  if (writes.length === 0 || !clear || forces || !KEEPS_FILES.test(text)) return null
  // Nothing after it takes that back.
  if (calls.filter(({ words }) => words.includes('set')).length !== 1) return null
  if (!writes.every(({ file, call }) => isNewData(line, file, call))) return null
  const files = writes.map(({ file }) => file)
  const isFor = ({ words: [program, ...args] }: { words: string[] }) => {
    if (program === 'chmod')
      return args.length === 2 && /^([0-7]{3}|[go]+-[rwx]+)$/.test(args[0] ?? '') && files.includes(args[1] ?? '')
    const folders = args.filter((arg, n) => !/^-(p|m|v|pv)$/.test(arg) && args[n - 1] !== '-m')
    return folders.length > 0 && folders.every((folder) => isForData(`${folder.replace(/\/$/, '')}/copy.gz`))
  }
  return makes.every(isFor) ? files : null
}
