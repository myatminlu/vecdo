import { basename, dirname, extname, join, resolve } from 'node:path'
import { ELSEWHERE, hereOf, insideOf } from './line-elsewhere.ts'
import { beginsWritten, IN_NAMES, isNumber, setBy, split } from './line-forms.ts'
import { FOLLOWED, Functions, foundBy, NOTHING, namedByValue, runsOf, startedByPerl } from './line-gets.ts'
import { leadIn } from './line-leads.ts'
import {
  type Named,
  namedIn,
  READS_IN,
  type RunBy,
  Search,
  statOf,
  USUAL,
  whereModuleIs,
  wholeNames,
} from './line-names.ts'
import { printsOf } from './line-prints.ts'
import { around, callsOf, elementsIn, hasInput, looksInto } from './line-runs.ts'
import { mayStart, startsNothing } from './line-shown.ts'
import { startedBy } from './line-starts.ts'
import { onlyEdits } from './only-edits.ts'
import { type Call, ownWords, programOf, SPREADS } from './shell.ts'

// What the commands of a line on this computer run in another way than by the plain name of a script, for line-files.ts.
// Each command that runs something is followed back to where that comes from: through a pipe, a value, a loop, a function,
// a file that the line writes first, or what a script and code in a word are given. What is there is shown to the reader,
// whatever it is called. What nobody can see before it runs is named, like what git prints, which files a pattern means,
// or a value that nothing in the line sets, and then the line is not shown whole.
//
// All of the line counts, in whatever order its commands run: one file too many is shown rather than one too few.

export interface Brought extends Named {
  /** How a file runs that a shell reads, or that runs by itself, whatever it is called. */
  runBy: ReadonlyMap<string, RunBy>
  /** What nobody can see before it runs, each in a sentence. */
  unseen: string[]
  /** Files that run, are not there now, and of which nothing says what makes them. */
  missing: string[]
}

/** Programs that work on another computer, and the options behind which stands what they start or read here. */
const THERE = split('ssh scp sftp rsync')
const HERE_BY = split('-o -S -e -F')
/** Programs that put a file in the place of another one, and options of them with a value of their own. */
const COPIES = split('cp mv ln install ditto dd')
const COPIES_WITH = split('-m -o -g --mode --owner --group')
/** Programs that write a file here only with the word cp. */
const WITH_CP = split('docker podman nerdctl kubectl aws')
/** Options behind which a file stands that says what a program does, whatever that is called. */
const BY_FILE = split('-f --file --makefile --justfile --taskfile --rakefile')
/** Words of the shell that put what comes in into a variable, that go through a list, and that go into a folder. */
const READ_IN = split('read mapfile readarray')
const LOOPS = split('for select')
const GOES = split('cd pushd')
/** Words that end a part of a line, behind which stands where all of its output goes and where its input comes from. */
const ENDS = split('done fi esac } )')
/** Those whose code is looked into like the line itself. */
const SHELLS = split('sh bash zsh dash ash ksh eval')
/** Variables that a shell or a system sets by itself, so that they say where something lies or which shell it is. */
const OF_SYSTEM = split(`HOME PWD OLDPWD TMPDIR USER LOGNAME SHELL BASH HOSTNAME UID EUID PPID RANDOM SECONDS LINENO
  EPOCHSECONDS BASH_SOURCE BASH_VERSION ZSH_VERSION ZSH_NAME FUNCNAME OSTYPE HOSTTYPE MACHTYPE PATH LANG TERM 0`)
/** How deep code in the code of a shell is looked into. */
const DEPTH = 4
/** What keeps nothing, so that nothing is there to run. */
const NOWHERE = '/dev/null'
/** Stands for all the words that a script gets, like $@. */
const ALL = '@'

/** What a word is for what runs. */
type Kind =
  /** A file that runs or comes into what does, by exactly this name. */
  | 'file'
  /** What a command starts: a file by where it lies, or a program by its name, which is found elsewhere. */
  | 'program'
  /** One that another program finds, maybe by a part of its name, or a word that is no file at all. */
  | 'module'
  /** A part of what runs, wherever it stands in the word. */
  | 'text'
  /** It runs itself. */
  | 'code'
  /** It only says where such a file lies. */
  | 'folder'

interface Use {
  kind: Kind
  /** How the file runs in the end, where it is known. */
  by?: RunBy | undefined
}
const FOLDER: Use = { kind: 'folder' }
const OF_SHELL: Use = { kind: 'code', by: 'shell' }

/** What becomes of what comes into a command. */
interface Into {
  /** It says which files run, and what each of them is then. Else its text runs itself. */
  names?: Use
  /** The program that runs the text, and whether that is a shell. */
  runner: string
  by?: RunBy | undefined
  /** The words that the text gets, as $1, $2 and so on. */
  given: readonly string[]
}

/** How a command gets the names of files as further words of it. */
interface Fed {
  by: 'xargs' | 'find' | null
  /** What stands for one of them. */
  fills: readonly string[]
}
const NOT_FED: Fed = { by: null, fills: [] }

/** A command that starts others, like the call of a function, or the one that runs a script or some code. */
interface Caller {
  trail: Trail
  call: Call
  /** The words that these get from it. `null`: its own, as with eval. */
  words: readonly string[] | null
}

/** Where the commands of a trail stand. */
interface Around {
  /** The trails in which a value may be set that none of its own commands sets. */
  trails: readonly Trail[]
  callers: readonly Caller[]
  depth: number
}

/** Goes from each command of a line, a script or some code back to where what it runs comes from. */
export class Trail {
  readonly #calls: readonly Call[]
  readonly #places: readonly string[]
  readonly #around: Around
  readonly #functions: Functions
  /** The words of each list, like a and b of x=(a b), by the call that sets it. */
  readonly #lists: ReadonlyMap<Call, readonly Call[]>
  readonly #inLists: ReadonlySet<Call>
  readonly #search: Search
  readonly #runBy = new Map<string, RunBy>()
  readonly #unseen = new Set<string>()
  readonly #missing = new Set<string>()
  /** The code in its words. */
  readonly #inner: Trail[] = []
  /** What was looked at, by its command or for all of them, so that nothing goes round in a circle. */
  readonly #done = new Map<Call | null, Set<string>>()
  /** The files that were followed, and whether something may make them. */
  readonly #made = new Map<string, boolean>()

  constructor(calls: readonly Call[], places: readonly string[], around: Partial<Around> = {}) {
    this.#calls = calls
    this.#places = places
    this.#around = { trails: [], callers: [], depth: DEPTH, ...around }
    this.#functions = new Functions(calls)
    this.#lists = elementsIn(calls)
    this.#inLists = new Set([...this.#lists.values()].flat())
    this.#search = new Search(places)
  }

  /** The trail of a script by its name, which commands of some others start. */
  static ofScript(calls: readonly Call[], places: readonly string[], name: string, trails: readonly Trail[]): Trail {
    const callers = trails.flatMap((trail) =>
      trail.#calls.flatMap((call) => {
        const words = ownWords(call)
        const at = words.findIndex((word) => basename(word) === name)
        return at < 0 ? [] : [{ trail, call, words: words.slice(at + 1) }]
      }),
    )
    return new Trail(calls, places, { trails, callers })
  }

  /** All that is found. To be asked again once a trail was followed that stands in this one. */
  brought(): Brought {
    for (const call of this.#calls) this.#look(call)
    // Code may have more code in it, which stands behind it then.
    for (let at = 0; at < this.#inner.length; at++) {
      const more = this.#inner[at]?.brought()
      if (!more) break
      this.#search.add(more)
      for (const [path, by] of more.runBy) this.#runBy.set(path, by)
      for (const what of more.unseen) this.#unseen.add(what)
      for (const name of more.missing) this.#missing.add(name)
    }
    const { files, all } = this.#search.found()
    return { files, all, runBy: this.#runBy, unseen: [...this.#unseen], missing: [...this.#missing] }
  }

  #isNew(call: Call | null, what: string): boolean {
    const done = this.#done.get(call) ?? new Set()
    if (done.has(what)) return false
    this.#done.set(call, done.add(what))
    return true
  }

  #look(call: Call): void {
    if (!this.#isNew(call, 'look')) return
    const words = ownWords(call)
    if (!this.#inLists.has(call) && !this.#isOfCase(startedBy(words).words)) this.#starts(words, call, NOT_FED)
    // A variable that says what else runs, like EDITOR=./go.sh.
    const lead = leadIn(call, false)
    if (lead !== undefined) this.#search.runs(lead)
  }

  /** What some words start in the end. */
  #starts(all: readonly string[], call: Call, around: Fed): void {
    const { words, by, fills } = startedBy(all)
    this.#command(words, call, by.some((each) => programOf(each) === 'xargs') ? { by: 'xargs', fills } : around)
    for (const own of foundBy(words)) this.#command(own, call, { by: 'find', fills: ['{}'] })
    this.#command(startedByPerl(words), call, NOT_FED)
  }

  #command(words: readonly string[], call: Call, fed: Fed): void {
    const [program, ...args] = words
    if (program === undefined) return
    const meant = this.#standsFor(program)
    if (meant) {
      for (const own of meant) this.#starts([...own, ...args], call, fed)
      return
    }
    const all = words.findIndex((word) => word === '$@' || word === '$*')
    const { files, code } = runsOf(words)
    if (all === 0 || (all > 0 && [...files, ...code].includes(words[all] ?? ''))) {
      this.#withGiven(words, all, call, fed)
      return
    }
    this.#runs(words, call, fed)
    const name = programOf(program)
    if (THERE.has(name)) this.#there(args)
    else if (ELSEWHERE.has(name)) this.#elsewhere(name, args, call)
    else if (runsOf(words) === NOTHING && !startsNothing(name) && !FOLLOWED.has(name)) this.#others(name, args, call)
    for (const word of namedByValue(name, args)) this.#follow(word, call, { kind: 'text' })
  }

  /**
   * The words for which a value stands in the place of a program, like those of G="git -C a" in `$G status`, each that the
   * line gives it. `null` where they do not all stand there word by word: then it is followed like any other value.
   */
  #standsFor(program: string): string[][] | null {
    const [value] = valuesIn(program)
    if (!value || value.name === ALL || ![`$${value.name}`, `\${${value.name}}`].includes(program)) return null
    const { name } = value
    const those: string[][] = []
    for (const call of this.#calls) {
      const words = ownWords(call)
      const [first = ''] = startedBy(words).words
      if ((LOOPS.has(first) || READ_IN.has(first) || first === 'printf') && words.includes(name)) return null
      for (const word of words) {
        const set = setBy(word)
        if (set?.name !== name) continue
        const isPlain = word === `${name}=${set.value}` && ![...SIGNS].some((sign) => set.value.includes(sign))
        if (!isPlain || set.value.trim() === '' || this.#lists.has(call)) return null
        those.push(set.value.split(' ').filter(Boolean))
      }
    }
    return those.length > 0 ? those : null
  }

  /** What a command runs by its words. `isSure`: it is one, and no words of another program that may be. */
  #runs(words: readonly string[], call: Call, { by, fills }: Fed, isSure = true): void {
    const [program = ''] = words
    const name = programOf(program)
    const isShell = SHELLS.has(name)
    const { files, code, input, given } = runsOf(words)
    const isFill = (file: string) => fills.some((fill) => file.includes(fill))
    if (by === 'find' && files.some(isFill)) this.#unseen.add(`Which files ${beginningOf(ownWords(call))} finds`)
    const asFile: Use = isShell || READS_IN.has(name) ? { kind: isSure ? 'file' : 'module', by: 'shell' } : MODULE
    if (by === 'xargs' && (input || files.some(isFill))) this.#namesInto(call, asFile)
    for (const file of files)
      if (!isFill(file)) this.#follow(file, call, file === program ? { kind: 'program', by: 'itself' } : asFile)
    for (const each of code)
      if (isShell) this.#code(each, call, name === 'eval' ? null : given)
      else if (each.startsWith('$')) this.#follow(each, call, { kind: 'text' })
    if (input && by === null) this.#comesInto(call, { runner: name, by: isShell ? 'shell' : undefined, given })
  }

  /** A command that has $@ in the place of what it runs, with the words that its function or its script gets. */
  #withGiven(words: readonly string[], at: number, call: Call, fed: Fed): void {
    if (!this.#isNew(call, 'all')) return
    const before = words.slice(0, at)
    for (const { trail, call: caller, words: given } of this.#callersOf(call, ALL)) {
      if (given === null) trail.#withGiven(words, at, caller, fed)
      else trail.#command([...before, ...given], caller, fed)
      if (hasInput(call)) this.#comesInto(call, { runner: 'sh', by: 'shell', given: [] })
    }
    for (const list of this.#setLists()) this.#command([...before, ...list.words], list.call, fed)
  }

  /** What stands behind the options of one that works on another computer: its other files lie there (line-there.ts). */
  #there(args: readonly string[]): void {
    for (const [at, word] of args.entries())
      if (HERE_BY.has(args[at - 1] ?? '') || word.startsWith('-o') || word.startsWith('--rsh=')) this.#search.any(word)
  }

  /** What runs in a container or the like: what goes there from here is shown, and all else lies there alone. */
  #elsewhere(name: string, args: readonly string[], call: Call): void {
    // What is copied there may run there under another name.
    if (args.includes('cp')) for (const word of args) this.#search.any(word)
    const inside = insideOf(args)
    for (const { here } of inside.mounts) this.#search.runs(here)
    this.#byFile(name, args, call)
    const { words, line } = inside
    const own = programOf(words[0] ?? '')
    const { files, code, input, given } = line === null ? runsOf(words) : { ...NOTHING, code: [line] }
    const into = { runner: own, by: SHELLS.has(own) ? ('shell' as const) : undefined, given }
    if (input) this.#comesInto(call, into)
    for (const each of code) {
      if (call.literal?.get(each) === false) this.#follow(each, call, { kind: 'text' })
      if (line === null && !SHELLS.has(own)) continue
      const { hidden, reads } = looksInto(each, { language: 'sh', host: THAT_PLACE, comesIn: true })
      for (const what of hidden) this.#unseen.add(what)
      if (reads) this.#comesInto(call, { ...into, runner: 'sh', by: 'shell' })
    }
    for (const file of files) {
      if (file.startsWith('-')) continue
      const here = hereOf(file, inside)
      if (here === null) this.#unseen.add(`What ${beginningOf(words)} runs on ${THAT_PLACE}`)
      else this.#follow(here, call, { kind: 'file', by: SHELLS.has(own) ? 'shell' : undefined })
    }
  }

  /** The files that another program may start by an option or by its own language, as sed does by 1e./go.sh. */
  #others(name: string, args: readonly string[], call: Call): void {
    // What a program only reads is no matter, and what a function of the line does with its words stands there.
    if (mayStart(name) || this.#functions.bodyOf(name)) this.#search.runs(args.join('\n'))
    else {
      this.#search.names([name, ...args].join('\n'), this.#places[0] ?? '.')
      // One that Vecdo does not know may start each of its words, as script does in `script -q log sh go.txt`.
      const { words, line } = insideOf(args)
      if (words.length > 0) this.#runs(words, call, NOT_FED, false)
      if (line !== null) this.#code(line, call, [])
    }
    // What comes into it from a file may be code in its language, like that of a database.
    for (const file of call.inputs ?? []) this.#search.any(file)
    this.#byFile(name, args, call)
  }

  #byFile(name: string, args: readonly string[], call: Call): void {
    for (const [at, word] of args.entries()) {
      const [option = '', ...value] = word.split('=')
      if ((USUAL.has(name) && BY_FILE.has(option)) || (name === 'curl' && (option === '-K' || option === '--config')))
        this.#follow(value.length > 0 ? value.join('=') : (args[at + 1] ?? ''), call, { kind: 'file' })
    }
  }

  /** Code of a shell, which is looked into like the line itself. `given`: what is $0, $1 and so on in it. */
  #code(text: string, call: Call, given: readonly string[] | null): void {
    // What stands there comes from elsewhere, like the code in "$X" or "$(cat go.txt)".
    if (!isWhole(text, call)) {
      this.#follow(text, call, OF_SHELL)
      return
    }
    if (text.trim() === '' || !this.#isNew(call, `code ${text}`)) return
    this.#filled(text, call, { kind: 'text', by: 'shell' })
    const calls = callsOf(text)
    const depth = this.#around.depth - 1
    if (!calls || depth < 0) this.#unseen.add('Code of a shell that Vecdo cannot take apart')
    else {
      const callers = [{ trail: this, call, words: given }]
      this.#inner.push(new Trail(calls, this.#places, { trails: [this], callers, depth }))
    }
  }

  /** Follows a word whose text or whose file runs, by what it is. */
  #follow(word: string, call: Call, use: Use): void {
    const { kind, by } = use
    if (word === NOWHERE) return
    // A value in the place of a program may have more words than one, like CMD='sh go.txt'; $CMD.
    if ((kind === 'code' && isWhole(word, call)) || (kind === 'program' && word.includes(' ') && !hasCommand(word))) {
      this.#code(word, call, [])
      return
    }
    if (kind !== 'folder')
      for (const path of this.#search.any(word)) if (by && kind !== 'module') this.#runBy.set(path, by)
    if (isPattern(word, call)) this.#unseen.add(`Which files ${word} means`)
    this.#filled(word, call, use)
    if (!isOfFile(kind) || word === '' || word.startsWith('-')) return
    if (!['/', '~', '$', '`'].some((sign) => word.startsWith(sign))) this.#goes()
    const isMade = this.#isMade(word, call, by)
    // What a value or a pattern makes of its own name is told where these are followed.
    const isPlain = ![...SIGNS].some((sign) => basename(word).includes(sign))
    if (!isMade && isPlain && !this.#isThere(word, kind)) this.#missing.add(word)
  }

  /** What the shell puts into a word: what commands print, and values. */
  #filled(word: string, call: Call, use: Use): void {
    if (isText(word, call)) return
    const isFile = isOfFile(use.kind)
    if (hasCommand(word)) this.#printed(call, isFile && !hasCommand(basename(word)) ? FOLDER : use)
    for (const { name, isFolder, isName, instead } of valuesIn(word)) {
      if (isName) this.#unseen.add(`What ${word} is`)
      if (instead !== '') this.#follow(instead, call, use)
      else this.#value(name, call, isFile && isFolder ? FOLDER : use)
    }
  }

  /** What a variable is, by the loop, the command or the word that sets it. */
  #value(name: string, by: Call, use: Use): void {
    if (name === ALL || (isNumber(name) && name !== '0')) {
      this.#given(name, by, use)
      return
    }
    if (!this.#isNew(null, `value ${name} ${use.kind} ${use.by}`)) return
    let isSet = OF_SYSTEM.has(name)
    for (const call of this.#calls) {
      const words = ownWords(call)
      const [first = '', second, , ...list] = startedBy(words).words
      if (LOOPS.has(first) && second === name) {
        isSet = true
        // Without a list it goes through the words that the script gets.
        for (const word of list.length > 0 ? list : [`$${ALL}`]) this.#follow(word, call, use)
      }
      if (READ_IN.has(first) && words.includes(name)) {
        isSet = true
        if (use.kind === 'text' || use.kind === 'code') this.#comesInto(call, { runner: '', by: use.by, given: [] })
        else this.#namesInto(call, use)
      }
      if (first === 'printf' && words.includes('-v') && words.includes(name)) {
        isSet = true
        for (const word of words) if (word !== name) this.#follow(word, call, use.kind === 'file' ? MODULE : use)
      }
      if (first === 'getopts' && words.includes(name)) isSet = true
      for (const word of words) {
        const set = setBy(word)
        if (set?.name !== name) continue
        isSet = true
        this.#follow(set.value, call, use)
        for (const each of this.#lists.get(call) ?? []) for (const one of each.words) this.#follow(one, each, use)
      }
    }
    const { trails } = this.#around
    if (!isSet && trails.length > 0) for (const trail of trails) trail.#value(name, by, use)
    else if (!isSet) this.#unseen.add(`What $${name} is, which nothing here says`)
  }

  /** The words that a script or a function gets where a command stands, like $1, or all of them. */
  #given(name: string, by: Call, use: Use): void {
    if (!this.#isNew(by, `given ${name} ${use.kind} ${use.by}`)) return
    const body = this.#functions.around(by)?.body ?? this.#calls
    const isShifted = body.some(({ words }) => words[0] === 'shift')
    const maybe: Use = use.kind === 'file' ? { ...use, kind: 'module' } : use
    for (const { words, call } of this.#setLists()) for (const word of words) this.#follow(word, call, maybe)
    for (const { trail, call, words } of this.#callersOf(by, name)) {
      if (words === null) trail.#given(name, call, use)
      else if (name === ALL || isShifted) for (const word of words) trail.#follow(word, call, isShifted ? maybe : use)
      else trail.#follow(words[Number(name) - 1] ?? '', call, use)
    }
  }

  /** The words that `set --` gives. */
  #setLists(): { words: readonly string[]; call: Call }[] {
    return this.#calls.flatMap((call) => {
      const [first, ...words] = startedBy(ownWords(call)).words
      const at = words.indexOf('--')
      return first === 'set' && at >= 0 ? [{ words: words.slice(at + 1), call }] : []
    })
  }

  /**
   * What calls the function in which a command stands, or else the script or the code that it is a part of. `name`: what
   * it gets from there, which is named where nobody calls it by its name.
   */
  #callersOf(call: Call, name?: string): readonly Caller[] {
    const own = this.#functions.around(call)
    const { callers, trails } = this.#around
    const all = own
      ? this.#calls.flatMap((each): Caller[] => {
          const [program = '', ...words] = startedBy(ownWords(each)).words
          return (own.name === null ? isUnknown(program) : program === own.name)
            ? [{ trail: this, call: each, words }]
            : []
        })
      : callers
    if (name !== undefined && all.length === 0 && trails.length > 0)
      this.#unseen.add(`What $${name} is, which nothing here says`)
    return all
  }

  /**
   * Follows what comes into a command, by a sign of the shell or from the commands before it. Says whether nothing is
   * left to tell of it: that all of it stands there word by word, or that what cannot be seen is named already.
   */
  #comesInto(call: Call, into: Into): boolean {
    const { names, runner, by } = into
    if (!this.#isNew(call, `into ${runner} ${by} ${names?.kind}`)) return true
    const { stdin, inputs, piped } = call
    if (stdin !== '') this.#text(stdin, call, into)
    // A list of names is no code.
    for (const file of inputs ?? []) this.#follow(file, call, { kind: 'file', by: names ? undefined : by })
    if (inputs) return false
    if (!piped) {
      const callers = stdin === '' ? this.#callersOf(call) : []
      return (
        stdin !== '' || (callers.length > 0 && all(callers, ({ trail, call: each }) => trail.#comesInto(each, into)))
      )
    }
    const those = this.#before(call)
    if (those.length > 0) return all(those, (each) => this.#prints(each, into))
    // Of a group or a loop it stands behind the end.
    const end = this.#calls.slice(this.#calls.indexOf(call)).find((each) => each.inputs && isEnd(each))
    if (end) return this.#comesInto(end, into)
    this.#unseen.add(`What comes into ${beginningOf(ownWords(call))}`)
    return true
  }

  #before = ({ fromGroup, producer }: Call): readonly Call[] => fromGroup ?? (producer ? [producer] : [])

  /** Names of files that come into a command, of which each runs. */
  #namesInto(call: Call, names: Use): void {
    if (!this.#comesInto(call, { names, runner: '', given: [] }))
      this.#unseen.add(`Which files come into ${beginningOf(ownWords(call))}`)
  }

  /** A text of the line that runs, or that names what runs. */
  #text(text: string, call: Call, { names, by, runner, given }: Into): void {
    if (names)
      for (const line of text.split('\n')) {
        const words = line.split(' ').filter(Boolean)
        const [only = '', ...more] = words
        if (more.length === 0) this.#follow(only, call, names)
        else if (all(words, (word) => this.#search.any(word).length === 0)) this.#missing.add(line)
      }
    else if (by) this.#code(text, call, given)
    // Code that only reads and writes texts names them, and runs none.
    else if (!onlyEdits(text)) {
      const as = runner.toLowerCase().includes('py') ? 'code.py' : 'code.mjs'
      this.#search.add(namedIn(text, join(this.#places[0] ?? '.', as), this.#places))
    }
  }

  /** What a command prints, where that runs or says what runs. It says the same as `#comesInto`. */
  #prints(call: Call, into: Into): boolean {
    const { names, by } = into
    if (!this.#isNew(call, `prints ${by} ${names?.kind}`)) return true
    const { words } = startedBy(ownWords(call))
    const [program = '', ...args] = words
    const name = programOf(program)
    const within = this.#functions.bodyOf(name) ?? this.#endedBy(call)
    if (within) return all(within, (each) => this.#prints(each, into))
    const printed = printsOf(name, args, hasInput(call))
    if (name === '' || printed === 'nothing') return true
    if (printed === null) {
      // The code of one that runs some is shown itself.
      if (runsOf(words) === NOTHING) this.#unseen.add(`What ${beginningOf(words)} prints`)
      return true
    }
    for (const file of printed.files) this.#follow(file, call, { kind: 'file', by: names ? undefined : by })
    const isOfName = (word: string) => !word.includes('%') && !word.includes('\\')
    const { how } = printed
    if (how === 'says' && names) for (const word of printed.words.filter(isOfName)) this.#follow(word, call, names)
    else if (how === 'says' && by) this.#said(printed.words, call, into)
    else for (const word of printed.words) this.#follow(word, call, { kind: 'text' })
    if (how === 'says' || how === 'leads') return true
    const isTold = this.#comesInto(call, into)
    return how === 'keeps' && isTold && printed.files.length === 0
  }

  /** Code of a shell that echo or printf says. */
  #said(words: readonly string[], call: Call, { given }: Into): void {
    for (const word of words) if (!beginsWritten(word)) this.#follow(word, call, OF_SHELL)
    this.#code(words.filter(beginsWritten).join(' ').split('\\n').join('\n'), call, given)
  }

  /** What the commands in $( … ) or <( … ) of a call print: of each pipe there its last one. */
  #printed(call: Call, use: Use): void {
    const { kind, by } = use
    const those = this.#insideOf(call)
    const last = those.filter((each) => !those.some((other) => this.#before(other).includes(each)))
    // What stands in the place of a program is a whole command.
    const isText = kind === 'text' || kind === 'code' || kind === 'program'
    const into: Into = { ...(isText ? { by: by && 'shell' } : { names: use }), runner: '', given: [] }
    if (!all(last, (each) => this.#prints(each, into)) && !isText)
      this.#unseen.add(`Which file ${beginningOf(last.flatMap(ownWords))} means`)
  }

  /** The commands in $( … ) of a call, which stand right before it. */
  #insideOf(call: Call): Call[] {
    const found: Call[] = []
    for (let at = this.#calls.indexOf(call) - 1; this.#calls[at]?.inside; at--) found.push(this.#calls[at] as Call)
    return found
  }

  /** The commands of the group, the loop or the like that ends with a call. */
  #endedBy(call: Call): readonly Call[] | undefined {
    if (call.group) return call.group
    if (!ENDS.has(call.words[0] ?? '') || !call.part) return undefined
    const { part } = call
    return this.#calls.filter((each) => each !== call && around(each.part).includes(part))
  }

  /** Whether something in the line, or around the script, may put a file there under a name. That is followed too. */
  #isMade(word: string, by: Call, how: RunBy | undefined): boolean {
    const key = `${how} ${word}`
    const known = this.#made.get(key)
    if (known !== undefined) return known
    this.#made.set(key, false)
    const own = this.#calls.filter((call) => call !== by && this.#makes(call, word, how)).length > 0
    const isMade = own || this.#around.trails.filter((trail) => trail.#isMade(word, by, how)).length > 0
    this.#made.set(key, isMade)
    return isMade
  }

  #makes(call: Call, file: string, by: RunBy | undefined): boolean {
    const { words } = startedBy(ownWords(call))
    const [program = '', ...args] = words
    const name = programOf(program)
    const isIt = (word: string) => basename(word) === basename(file)
    const into: Into = { runner: basename(file), by, given: [] }
    const isOutput = call.outputs?.some(isIt) === true
    if (isOutput) this.#prints(call, into)
    if (COPIES.has(name)) return this.#copies(name, args, call, file, by) || isOutput
    if (!args.some(isIt)) return isOutput
    if (name === 'tee') this.#comesInto(call, into)
    else if (!this.#mayWrite(name, words)) return isOutput
    else this.#unseen.add(`What ${beginningOf(words)} may write into ${file}`)
    return true
  }

  #copies(name: string, args: readonly string[], call: Call, file: string, by: RunBy | undefined): boolean {
    const to = args.at(-1) ?? ''
    const folder = to.endsWith('/') ? to : `${to}/`
    const rest = file.startsWith(folder) ? file.slice(folder.length) : null
    if (rest === null && !args.some((word) => basename(word) === basename(file))) return false
    const use: Use = { kind: 'file', by }
    for (const [at, word] of args.entries()) {
      if (word.startsWith('-') || word === to || COPIES_WITH.has(args[at - 1] ?? '')) continue
      const own = basename(word)
      // A pattern for other files, like *.ts, is not where a script of the shell comes from.
      const mayBeIt = isPattern(word, call) && (extname(own) === extname(file) || extname(own) === '')
      if (name === 'dd') this.#follow(word.startsWith('if=') ? word.slice('if='.length) : '', call, use)
      // A link says where it leads from its own folder.
      else if (name === 'ln' && !word.startsWith('/')) this.#follow(join(dirname(to), word), call, use)
      else if (rest === null || own === basename(file) || mayBeIt || hasCommand(own)) this.#follow(word, call, use)
      // Into a folder another one goes with all that is in it.
      else if (!isPattern(word, call)) this.#search.any(join(word, rest))
    }
    return true
  }

  /** Whether a program may write a file that its words name, by all that is not known to leave it as it is. */
  #mayWrite(name: string, words: readonly string[]): boolean {
    if (WITH_CP.has(name)) return words.includes('cp')
    if (name === 'curl') return true
    if (name === '[[') return false
    const isKnown = startsNothing(name) || mayStart(name) || FOLLOWED.has(name) || this.#functions.bodyOf(name)
    return !isKnown && !ELSEWHERE.has(name) && runsOf(words) === NOTHING
  }

  /** Whether a file is there by its name, or by that of a module. */
  #isThere(word: string, kind: Kind): boolean {
    if (kind !== 'file' && !word.includes('/')) return true
    // biome-ignore lint/suspicious/noTemplateCurlyInString: a variable of the shell
    const whole = wholeNames(word.split('${HOME}').join('$HOME'))
    const isKnown = whole.length > 0 || ![...SIGNS].some((sign) => word.includes(sign))
    // In a folder that a value names it is one of those that the line speaks of.
    if (!isKnown) return this.#search.has(basename(word))
    const paths = [...whole, ...this.#places.map((place) => resolve(place, word))]
    return paths.some((path) => statOf(path)?.isFile() || (kind === 'module' && whereModuleIs(path) !== null))
  }

  /** The folders into which the commands go: a name means another file in each, so nobody may have to guess one. */
  #goes(): void {
    if (!this.#isNew(null, 'goes')) return
    for (const call of this.#calls) {
      const { words, values } = startedBy(ownWords(call))
      const [program = '', ...args] = words
      for (const folder of [...(GOES.has(program) ? args : []), ...values]) this.#follow(folder, call, FOLDER)
    }
  }

  /** Whether what looks like a command is one of the cases of the shell, like the *) of `case $x in *) ls;; esac`. */
  #isOfCase = (words: readonly string[]): boolean =>
    words[0] === '*' && words.length === 1 && this.#calls.some((call) => call.words[0] === 'case')
}

const MODULE: Use = { kind: 'module' }
const isOfFile = (kind: Kind): boolean => kind === 'file' || kind === 'program' || kind === 'module'
/** How another place is called in a sentence. */
const THAT_PLACE = 'that container or device'

/** What makes a word another one each time: a value, what a command prints, or a pattern for names of files. */
const SIGNS = '$`*?[]{}'

/** Whether something is so for each of some, all of which are looked at. */
const all = <One>(those: readonly One[], is: (one: One) => boolean): boolean => those.map(is).every(Boolean)

/** Whether a call only stands for the end of a group or a loop: that of ( … ) < a the reader of sh writes as cat < a. */
const isEnd = (call: Call): boolean => ENDS.has(call.words[0] ?? '') || ownWords(call).join(' ') === 'cat'

/** Whether commands stand in a word whose output is a part of it. The reader of sh writes <( … ) as $() too. */
const hasCommand = (word: string): boolean => word.includes('$(') || word.includes('`')

/** Whether $ and ` in a word of a command, or in what comes into it, are only text, as between single quotes. */
const isText = (word: string, { words, literal, stdin, expands }: Call): boolean =>
  word === stdin && word !== ''
    ? !expands && literal?.get(stdin.slice(0, -1)) !== false
    : words.some((each) => each.endsWith(word) && literal?.get(each) === true)

/** Whether code stands there from its first word on, also where that is a value which the code itself puts in. */
const isWhole = (code: string, call: Call): boolean => beginsWritten(code) || isText(code, call)

/** Whether nothing says what a program is, so that it may be a function whose name nobody tells. */
const isUnknown = (program: string): boolean => {
  const name = programOf(program)
  const isKnown = startsNothing(name) || mayStart(name) || FOLLOWED.has(name) || ENDS.has(name)
  return program !== '' && !isKnown && runsOf([program, 'a']) === NOTHING
}

/** Whether the shell makes of a word the names of files that fit it, by its own signs and by how they stand there. */
function isPattern(word: string, { marked }: Call): boolean {
  const how = marked?.get(word)
  const hasSign = ['*', '?', '['].some((sign) => word.includes(sign)) || word.split('${').join('').includes('{')
  return hasSign && (how === null || how?.includes(SPREADS) === true)
}

/** A variable in a word. */
interface Value {
  /** `ALL` for $@ and $*. */
  name: string
  /** It stands in the folders of a name, like DIR of "$DIR/go.sh". */
  isFolder: boolean
  /** Its value is the name of another one, as with ${!NAME}. */
  isName: boolean
  /** What stands for it where it is not set, as in ${NAME:-go.sh}. */
  instead: string
}

function valuesIn(word: string): Value[] {
  const pieces = word.split('$')
  return pieces.flatMap((piece, at) => {
    const isBraced = piece.startsWith('{')
    const close = isBraced ? piece.indexOf('}') : -1
    const inner = isBraced ? piece.slice(1, close < 0 ? undefined : close) : piece
    const isName = isBraced && inner.startsWith('!')
    const start = isName ? 1 : 0
    let end = start
    while (IN_NAMES.has(inner[end] ?? '')) end++
    // After $ a number has one digit alone.
    if (!isBraced && isNumber(inner[0] ?? '')) end = 1
    const isAll = end === start && ['@', '*'].includes(inner[start] ?? '')
    if (at === 0 || (end === start && !isAll)) return []
    const rest = isBraced ? (close < 0 ? '' : piece.slice(close + 1)) : piece.slice(end)
    const after = isBraced ? inner.slice(end) : ''
    const sign = [':-', ':=', '-', '='].find((each) => after.startsWith(each))
    return [
      {
        ...{ name: isAll ? ALL : inner.slice(start, end), isName },
        isFolder: [rest, ...pieces.slice(at + 1)].join('$').includes('/'),
        instead: sign === undefined ? '' : after.slice(sign.length),
      },
    ]
  })
}

/** The first words of a command, enough to tell which one it is. */
const beginningOf = (words: readonly string[]): string =>
  words.length > 4 ? `${words.slice(0, 4).join(' ')} …` : words.join(' ')
