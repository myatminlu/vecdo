import { homedir } from 'node:os'
import { basename, dirname, extname, join, resolve } from 'node:path'
import { ELSEWHERE, hereOf, insideOf } from './line-elsewhere.ts'
import { beginsWritten, isName, isNumber, isWritten, setBy, split } from './line-forms.ts'
import {
  byFolderIn,
  executedBy,
  FOLLOWED,
  Functions,
  foldersBy,
  foundBy,
  isByFolder,
  NOTHING,
  namedByList,
  namedByValue,
  runsByFolder,
  runsOf,
  speaksOfFolder,
  startedByPerl,
  toldBy,
} from './line-gets.ts'
import { leadIn } from './line-leads.ts'
import {
  endsOf,
  isEndless,
  isScript,
  type Named,
  namedIn,
  nearest,
  nearestPackage,
  READS_IN,
  type RunBy,
  Search,
  statOf,
  USUAL,
  usualFiles,
  whereModuleIs,
  wholeNames,
} from './line-names.ts'
import { printsOf } from './line-prints.ts'
import { around, callsOf, elementsIn, hasInput, looksInto, testsIn } from './line-runs.ts'
import { isShown, mayStart, startsNothing } from './line-shown.ts'
import { startedBy, startedIn } from './line-starts.ts'
import { type CopyOf, type There, thereIn } from './line-there.ts'
import { ALL, hasCommand, isCommand, isInName, isOfFolder, type Value, valuesIn, waysOf } from './line-values.ts'
import { onlyEdits } from './only-edits.ts'
import type { Packaged } from './policy.ts'
import { type Call, ownWords, programOf, SPREADS } from './shell.ts'

// What the commands of a line on this computer run in another way than by the plain name of a script, for line-files.ts.
// Each command that runs something is followed back to where that comes from: through a pipe, a value, a loop, a function,
// a file that the line writes first, or what a script and code in a word are given. What is there is shown to the reader,
// whatever it is called. What nobody can see before it runs is named, like what git prints, which files a pattern means,
// or a value that nothing in the line sets, and then the line is not shown whole. A script and code in a word are looked
// into just like the line itself: also for what they run on another computer, and for the scripts of a package.json.
//
// All of the line counts, in whatever order its commands run: one file too many is shown rather than one too few.

export interface Brought extends Named {
  /** How a file runs that a shell reads, or that runs by itself, whatever it is called. */
  runBy: ReadonlyMap<string, RunBy>
  /** What nobody can see before it runs, each in a sentence. */
  unseen: string[]
  /** Files that run, are not there now, and of which nothing says what makes them. */
  missing: string[]
  /** What it does on other computers. */
  there: readonly There[]
  /** Names with a value as a part of them, like "$i.sh": each that this makes was looked for, or that is named. */
  parts: ReadonlySet<string>
}

/** What runs, as it is written, its commands, and the folders where the names in it may be. */
export interface Written {
  text: string
  calls: readonly Call[]
  places: readonly string[]
}

/** What the words alone do not say. */
export interface Asks {
  copyOf?: CopyOf | undefined
  /** What package managers run in a text, in each of these folders. */
  packagesOf: (text: string, places: readonly string[]) => Packages
  /** Whether it has taken the engine so long already that the rest is left, which is told then. */
  isLate: () => boolean
}

/** `scripts`: only those that nobody was told before. `folders`: those of the packages in which something runs. */
export interface Packages {
  scripts: readonly Packaged[]
  files: readonly string[]
  folders: readonly string[]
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
/** How the home folder is written. */
// biome-ignore lint/suspicious/noTemplateCurlyInString: a variable of the shell
const OF_HOME = split('~ ~/ $HOME $HOME/ ${HOME} ${HOME}/')
/** Others that say by their own words which variable they set. */
const SETS = split('read mapfile readarray printf getopts')
/** Words that end a part of a line, behind which stands where all of its output goes and where its input comes from. */
const ENDS = split('done fi esac } )')
/** Those whose code is looked into like the line itself. */
const SHELLS = split('sh bash zsh dash ash ksh eval trap')
/** Those whose code runs in the shell itself, with the words that this one has. */
const IN_ITSELF = split('eval trap')
/** Those that hand functions on to the scripts that they start. */
const HANDS_ON = split('export declare typeset')
/** Variables that a shell or a system sets by itself, so that they say where something lies or which shell it is. */
const OF_SYSTEM = split(`HOME PWD OLDPWD TMPDIR USER LOGNAME SHELL BASH HOSTNAME UID EUID PPID RANDOM SECONDS LINENO
  EPOCHSECONDS BASH_SOURCE BASH_VERSION ZSH_VERSION ZSH_NAME FUNCNAME OSTYPE HOSTTYPE MACHTYPE PATH LANG TERM 0`)
/** Those of them that say where something lies: a folder, or the script itself. */
const OF_PLACES = split('HOME PWD OLDPWD TMPDIR BASH_SOURCE 0')
/** Those of them that say which shell it is. */
const OWN_SHELL = split('SHELL BASH')
/** What stands behind a number with which a shell computes, but for one more number. */
const COMPUTES = split('+ - / %')
/** How deep code in the code of a shell is looked into, and values in values. */
const DEPTH = 4
/** What keeps nothing, so that nothing is there to run. */
const NOWHERE = '/dev/null'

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

/** A command that a trail came to. */
interface Met {
  words: readonly string[]
  /** What of it may be the name of a function. */
  names: readonly string[]
  /** It stands there as it is, so that its function finds it by itself, if that is one of the same text. */
  isPlain: boolean
}

/** Where the commands of a trail stand. */
interface Around {
  /** The trails in which a value may be set that none of its own commands sets. */
  trails: readonly Trail[]
  /** The one in whose words this code stands. */
  within?: Trail | undefined
  callers: readonly Caller[]
  depth: number
  asks: Asks
}

/** Goes from each command of a line, a script or some code back to where what it runs comes from. */
export class Trail {
  readonly #written: string
  readonly #calls: readonly Call[]
  readonly #places: readonly string[]
  readonly #around: Around
  readonly #functions: Functions
  /** The words of each list, like a and b of x=(a b), by the call that sets it. */
  readonly #lists: ReadonlyMap<Call, readonly Call[]>
  /** What the reader of sh takes for commands and is none: the words of lists, and in the line itself parts of tests. */
  readonly #noCommands: ReadonlySet<Call>
  readonly #search: Search
  readonly #runBy = new Map<string, RunBy>()
  readonly #unseen = new Set<string>()
  readonly #missing = new Set<string>()
  readonly #parts = new Set<string>()
  readonly #sends: There[] = []
  /** The folders of the packages in which it runs something, and those into which its commands go. */
  readonly #packages = new Set<string>()
  readonly #folders = new Set<string>()
  /** The code in its words, and what package managers run. */
  readonly #inner: Trail[] = []
  /** What stands for a name by the command alias, each that it is given. */
  readonly #aliases: ReadonlyMap<string, readonly string[]>
  /** The functions that use what they get, and these other names. */
  readonly #asked: Set<string>
  readonly #met: Met[] = []
  /** What was looked at, by its command or for all of them, so that nothing goes round in a circle. */
  readonly #done = new Map<Call | null, Set<string>>()
  /** The files that were followed, and whether something may make them. */
  readonly #made = new Map<string, boolean>()
  /** What its variables may be, each as it stands somewhere. */
  readonly #meant = new Map<string, string[] | null | undefined>()
  /** See `#isInOrder`. */
  #inTurn: boolean | null = null

  constructor({ text, calls, places }: Written, around: Partial<Around> & Pick<Around, 'asks'>) {
    this.#written = text
    this.#calls = calls
    this.#places = places
    this.#around = { trails: [], callers: [], depth: DEPTH, ...around }
    this.#functions = new Functions(calls, text)
    this.#aliases = aliasesIn(calls)
    this.#asked = new Set(this.#aliases.keys())
    this.#lists = elementsIn(calls)
    // Who runs the line itself knows [[ … ]], which a sh that starts a script may not.
    this.#noCommands = new Set([...[...this.#lists.values()].flat(), ...(this.#isLine ? testsIn(calls) : [])])
    this.#search = new Search(places)
  }

  /** The trail of a script by its name, which commands of some others start. */
  static ofScript(script: Written, name: string, trails: readonly Trail[], asks: Asks): Trail {
    const callers = trails.flatMap((trail) =>
      trail.#calls.flatMap((call) => {
        const words = ownWords(call)
        const at = words.findIndex((word) => basename(word) === name)
        return at < 0 ? [] : [{ trail, call, words: words.slice(at + 1) }]
      }),
    )
    return new Trail(script, { trails, callers, asks })
  }

  /**
   * What some commands run by a function of another text, each in a sentence: by one of a script that the shell read in, or
   * by one of the line in a script. A function finds only those that call it from where it stands, or from code there.
   */
  static across(trails: readonly Trail[]): string[] {
    const all = trails.flatMap((trail) => trail.#andInner())
    const asked = new Map<string, Trail[]>()
    for (const trail of all) for (const name of trail.#asked) asked.set(name, [...(asked.get(name) ?? []), trail])
    if (asked.size === 0) return []
    const isShared = all.some((trail) => trail.#calls.some(sharesFunctions))
    return all.flatMap((trail) => trail.#callsAcross(asked, isShared))
  }

  #andInner = (): Trail[] => [this, ...this.#inner.flatMap((trail) => trail.#andInner())]

  /** It, and each in whose words it stands. */
  #lineage(): Trail[] {
    const { within } = this.#around
    return [this, ...(within ? within.#lineage() : [])]
  }

  #callsAcross(asked: ReadonlyMap<string, readonly Trail[]>, isShared: boolean): string[] {
    const own = this.#lineage()
    // Else a script has only its own, and what code in its words defines, as with eval.
    const mayBe = (trail: Trail) => isShared || own.includes(trail) || trail.#lineage().includes(this)
    const isAcross = (name: string, isPlain: boolean): boolean => {
      const those = (asked.get(name) ?? []).filter(mayBe)
      if (those.length === 0) return false
      const isHere = this.#aliases.has(name) || own.some((trail) => trail.#functions.has(name))
      // Where two have one of that name, it may be the other one by then.
      return !isPlain || !isHere || those.some((trail) => !own.includes(trail))
    }
    const found = this.#met.filter(({ names, isPlain }) => names.some((name) => isAcross(name, isPlain)))
    return found.map(({ words }) => `What ${beginningOf(words)} runs`)
  }

  /** All that is found. To be asked again once a trail was followed that stands in this one. */
  brought(): Brought {
    this.#lookAtAll()
    return this.#gathered()
  }

  #lookAtAll(): void {
    if (this.#isNew(null, 'all of it')) this.#asWhole()
    for (const call of this.#calls) if (!this.#around.asks.isLate()) this.#look(call)
    // Code may have more code in it, which stands behind it then.
    for (const trail of this.#inner) trail.#lookAtAll()
  }

  /** What was found here and in the code in its words, once all of it was looked at: one part may find it for another. */
  #gathered(): Brought {
    for (const trail of this.#inner) {
      const more = trail.#gathered()
      this.#search.add(more)
      for (const [path, by] of more.runBy) this.#runBy.set(path, by)
      for (const what of more.unseen) this.#unseen.add(what)
      for (const name of more.missing) this.#missing.add(name)
      for (const each of more.there) if (!this.#sends.includes(each)) this.#sends.push(each)
    }
    const { files, all } = this.#search.found()
    const unseen = [...this.#unseen]
    const told = { runBy: this.#runBy, unseen, missing: [...this.#missing], there: this.#sends, parts: this.#parts }
    return { files, all, ...told }
  }

  /** What no command says by its own words: files that are found by themselves, other computers and package managers. */
  #asWhole(): void {
    // Of a file in another language than that of a shell.
    if (this.#calls.length === 0) return
    const commands = this.#calls.map(({ words }) => words)
    this.#search.add({ files: usualFiles(commands, this.#written, this.#places), all: true })
    this.#sends.push(...thereIn(this.#calls, this.#around.asks.copyOf))
    if (this.#isLine) this.#ofPackages(this.#written, this.#places.slice(0, 1))
  }

  /** What package managers run in a text, in each of some folders. */
  #ofPackages(text: string, folders: readonly string[]): void {
    const found = this.#around.asks.packagesOf(text, folders)
    for (const folder of found.folders) this.#packages.add(folder)
    this.#search.add({ files: [...found.files], all: true })
    for (const { line, folder } of found.scripts) {
      const places = [...new Set([folder, ...this.#places])]
      this.#search.add(namedIn(line, join(folder, 'script.sh'), places))
      this.#into({ text: line, places }, [])
    }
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
    const isNone = this.#noCommands.has(call) || this.#functions.isHead(call) || this.#isOfCase(startedIn(call).words)
    if (!isNone) this.#starts(words, call, NOT_FED)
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
    const executed = executedBy(words)
    if (executed.length > 0) this.#starts(executed, call, NOT_FED)
  }

  #command(words: readonly string[], call: Call, fed: Fed): void {
    const [program, ...args] = words
    if (program === undefined) return
    const meant = this.#standsFor(program, call)
    if (meant) {
      this.#parts.add(program)
      for (const own of meant) this.#starts([...own, ...args], call, fed)
      return
    }
    const all = words.findIndex((word) => word === '$@' || word === '$*')
    const { files, code } = runsOf(words)
    if (all === 0 || (all > 0 && [...files, ...code].includes(words[all] ?? ''))) {
      this.#withGiven(words, all, call, fed)
      return
    }
    if (this.#isUnsaid(program, args, call)) this.#unseen.add(`What ${program} is`)
    this.#met.push({ words, names: [program], isPlain: startedIn(call).words[0] === program })
    this.#runs(words, call, fed)
    const name = programOf(program)
    if (runsByFolder(words)) this.#byFolder(words, call, fed)
    if (THERE.has(name)) this.#there(args)
    else if (ELSEWHERE.has(name)) this.#elsewhere(name, args, call)
    else if (runsOf(words) === NOTHING && !startsNothing(name) && !FOLLOWED.has(name)) this.#others(name, args, call)
    for (const word of namedByValue(name, args)) this.#follow(word, call, { kind: 'text' })
    // Behind npx or pnpm exec it is a command of its own, which comes here too.
    if (executedBy(words).length > 0 || !namedByList(words)) return
    this.#unseen.add(`Which scripts ${beginningOf(words)} runs`)
    this.#ofCommand(words, this.#everywhere())
  }

  /**
   * The words for which a value or an alias stands in the place of a program, like those of G="git -C a" in `$G status`,
   * each that the line gives it. `null` where it does not say plainly which program that is.
   */
  #standsFor(program: string, call: Call): (readonly string[])[] | null {
    const others = this.#aliases.get(program)
    // One of its own name, like ls for ls -l, is the program behind that.
    if (others && this.#isNew(call, `alias ${program}`)) return others.map((each) => each.split(' ').filter(Boolean))
    if (isWritten(program)) return null
    const [value] = valuesIn(program)
    if (value?.as === program && OWN_SHELL.has(value.name)) return [['sh']]
    // Once for each command, because a list may have itself as its first word.
    const isList = value?.as === program && this.#isNew(call, `list ${value.name}`)
    const lists = isList ? this.#listsOf(value) : undefined
    if (lists) return lists
    const those = hasCommand(program) ? this.#askedIn(program, call) : this.#waysOf(program, call)
    const all = those?.map((each) => each.split(' ').filter(Boolean)) ?? []
    const isPlain = all.length > 0 && all.every(([first = '']) => isWritten(basename(first)))
    return isPlain && !those?.includes(program) ? all : null
  }

  /** Whether nothing says plainly which program one is, so that nobody can tell what its words are for. */
  #isUnsaid(program: string, args: readonly string[], call: Call): boolean {
    // What a command prints is a whole one itself, and a value that nothing sets is named where it is followed.
    if (isWritten(basename(program))) return false
    // With only a sign and a number behind it, as in $(( $(cat n) + 1 )), these say nothing to a program.
    if (hasCommand(program)) return !args.every((word) => COMPUTES.has(word) || isNumber(word))
    const isSet = (value: Value) => !OF_SYSTEM.has(value.name) && this.#meantBy(value, call, DEPTH) !== undefined
    return valuesIn(program).some(isSet)
  }

  /** The words of the one list that a value means: all of them for ${LIST[@]}, and for $LIST in bash only the first. */
  #listsOf({ name, as, isCut }: Value): (readonly string[])[] | undefined {
    const isAll = as.endsWith('[@]}') || as.endsWith('[*]}')
    const sets = this.#calls.filter(({ words }) => words.some((word) => setBy(word)?.name === name))
    const words = sets.length === 1 ? this.#lists.get(sets[0] as Call)?.flatMap(ownWords) : undefined
    if (!words || (isCut && !isAll)) return undefined
    return isAll ? [words] : [words, words.slice(0, 1)]
  }

  /** The programs of which the commands in a word only ask where they are, as in NODE=$(command -v node). */
  #askedIn(word: string, call: Call): string[] | null {
    const names = isCommand(word) ? this.#insideOf(call).map((each) => askedBy(ownWords(each))) : []
    const those = names.filter((name) => name !== null)
    return those.length > 0 && those.length === names.length ? those : null
  }

  /** What a word may be, with what the line gives each of its values. What nobody can tell stays as it is written there. */
  #waysOf = (word: string, call: Call, left = DEPTH): string[] =>
    left === 0 ? [word] : waysOf(word, (value) => this.#meantBy(value, call, left - 1) ?? null)

  /**
   * The words that a variable may be. `null` where nobody can tell all of them, `undefined` where nothing here sets it, as
   * for one that is asked for while it is looked up. Each is looked up once.
   */
  #meantBy(value: Value, by: Call, left: number): string[] | null | undefined {
    if (value.isCut || value.isName || value.name === ALL || OF_SYSTEM.has(value.name)) return null
    const key = `${value.as} ${isNumber(value.name) ? this.#calls.indexOf(by) : ''}`
    if (this.#meant.has(key)) return this.#meant.get(key)
    this.#meant.set(key, undefined)
    const those = isNumber(value.name) ? this.#givenAs(value.name, by, left) : this.#setTo(value, by, left)
    this.#meant.set(key, those)
    return those
  }

  /** What each command that sets a variable makes of it, or one around this. */
  #setTo(value: Value, by: Call, left: number): string[] | null | undefined {
    const { name, instead } = value
    const found: string[] = instead === '' ? [] : [instead]
    /** Whether a word that the line gives it says plainly what it is, but for values in it. */
    const takes = (word: string, call: Call): boolean => {
      const isSaid = !hasCommand(word) && !hasPattern(word)
      const those = isSaid ? this.#waysOf(word, call, left) : this.#askedIn(word, call)
      found.push(...(those ?? []))
      return those !== null
    }
    for (const call of this.#calls) {
      const words = ownWords(call)
      const [first = '', second, , ...list] = startedIn(call).words
      if (SETS.has(first) && words.includes(name)) return null
      if (LOOPS.has(first) && second === name && (list.length === 0 || !all(list, (word) => takes(word, call))))
        return null
      for (const word of words) {
        const set = setBy(word)
        if (set?.name !== name) continue
        // Not one that is added to, like NAME+=x, and no list.
        if (word !== `${name}=${set.value}` || this.#lists.has(call) || !takes(set.value, call)) return null
      }
    }
    if (found.length > 0) return found
    const outer = this.#around.trails.map((trail) => trail.#meantBy(value, by, left))
    const those = outer.flatMap((each) => each ?? [])
    if (outer.includes(null)) return null
    return those.length > 0 ? those : undefined
  }

  /** What a function, a script or some code gets as $1 and so on, from each command that calls it. */
  #givenAs(name: string, by: Call, left: number): string[] | null {
    const at = Number(name) - 1
    const body = this.#functions.around(by)?.body ?? this.#calls
    if (body.some(({ words }) => words[0] === 'shift') || this.#setLists().length > 0) return null
    const given = this.#callersOf(by).map(({ trail, call, words }) => {
      const isTold = words !== null && !words.slice(0, at + 1).some(isSeveral) && !isFedInto(call, words, name)
      return isTold ? trail.#waysOf(words[at] ?? '', call, left) : null
    })
    return given.length === 0 || given.includes(null) ? null : given.flatMap((those) => those ?? [])
  }

  /**
   * One that runs what stands in the folder in which it works, like a script of the package.json there. The policy tells
   * what that is where it can follow the commands: into one folder after the other, and by a name that stands there. It
   * has read the line already. Of a script it gets these commands alone, because all of a long one takes it a second.
   * Else each command is looked up by itself in all the folders that the line speaks of, and what they do not say is
   * named.
   */
  #byFolder(words: readonly string[], call: Call, { by }: Fed): void {
    const told = toldBy(words)
    const folders = this.#everywhere()
    if (by === 'find' || (by === 'xargs' && told)) this.#unseen.add(`What ${beginningOf(ownWords(call))} runs`)
    this.#search.add({ files: usualFiles([words], '', folders), all: true })
    if (!told) return
    // The same words as the policy reads them, and none that only mean the same, like npm run a for node --run a.
    const isOwn = startedIn(call).words[0] === words[0] && told.every((word) => isWritten(word) && words.includes(word))
    if (isOwn && this.#isInOrder()) {
      const isDone = this.#isLine || !this.#isNew(null, 'in order')
      if (!isDone) this.#ofPackages(this.#inOrder(), this.#places.filter(hasPackage))
      return
    }
    const ways = told.reduce<string[][]>(
      (all, word) => all.flatMap((before) => this.#waysOf(word, call).map((each) => [...before, ...each.split(' ')])),
      [[]],
    )
    if (ways.length > MOST_WAYS || !ways.flat().every(isWritten))
      this.#unseen.add(`Which scripts ${beginningOf(words)} runs`)
    else for (const each of ways) this.#ofCommand(each.filter(Boolean), folders)
  }

  /** What one command of a package manager runs where it starts in some folders, by the package there or above it. */
  #ofCommand(words: readonly string[], folders: readonly string[]): void {
    this.#ofPackages(words.map(quoted).join(' '), [...folders.slice(0, 1), ...folders.flatMap(nearestPackage)])
  }

  /** It is that of the line itself, and none of a script or of code in a word. */
  get #isLine(): boolean {
    return this.#around.trails.length === 0
  }

  /** All the folders where one of its commands may work. */
  #everywhere(): string[] {
    this.#goes()
    return [...new Set([...this.#places, ...this.#allFolders()])]
  }

  /** The commands of package managers without all others, but for those by which they go into another folder. */
  #inOrder(): string {
    const all = this.#calls.map((call) => startedIn(call).words)
    const those = all.map((words) => (GOES.has(words[0] ?? '') ? words : toldBy(words)))
    return those.flatMap((words) => (words?.every(isWritten) ? [words.map(quoted).join(' ')] : [])).join('\n')
  }

  /**
   * Whether the policy knows in which folder each command works: they go from one to the next by its name, and never in a
   * group, a loop or a function, behind which it is another one again. And each folder has a package.json of its own, so
   * that nobody has to look for it above.
   */
  #isInOrder(): boolean {
    const isPlain = (call: Call): boolean => {
      const [program = '', ...args] = startedIn(call).words
      if (!GOES.has(program) && program !== 'popd') return true
      const isSure = around(call.part).every(({ runs, after }) => runs === 'surely' || after === '&&')
      return isSure && args.length === 1 && args.every((word) => isWritten(word) && word !== '-')
    }
    this.#inTurn ??= this.#calls.every(isPlain) && [...this.#places.slice(0, 1), ...this.#folders].every(hasPackage)
    return this.#inTurn
  }

  /** The folders into which its commands go, and those around it. */
  #allFolders = (left = DEPTH): string[] => [
    ...this.#folders,
    ...(left > 0 ? this.#around.trails.flatMap((trail) => trail.#allFolders(left - 1)) : []),
  ]

  /** What a command runs by its words. `isSure`: it is one, and no words of another program that may be. */
  #runs(words: readonly string[], call: Call, { by, fills }: Fed, isSure = true): void {
    const [program = ''] = words
    const name = programOf(program)
    const isShell = SHELLS.has(name)
    const { files, code, input, given } = runsOf(words)
    const isFill = (file: string) => fills.some((fill) => file.includes(fill))
    if (by === 'find' && files.some(isFill)) this.#unseen.add(`Which files ${beginningOf(ownWords(call))} finds`)
    const asFile: Use = isShell || READS_IN.has(name) ? { kind: isSure ? 'file' : 'module', by: 'shell' } : MODULE
    if (by === 'xargs' && (input || files.some((file) => fills.includes(file)))) this.#namesInto(call, asFile)
    for (const file of files)
      if (!isFill(file)) this.#follow(file, call, file === program ? { kind: 'program', by: 'itself' } : asFile)
      else if (by === 'xargs' && !fills.includes(file)) {
        this.#parts.add(file)
        for (const each of this.#withFills(file, words, call, { by, fills })) this.#follow(each, call, asFile)
      }
    for (const each of code.flatMap((text) =>
      isFill(text) ? this.#withFills(text, words, call, { by, fills }) : [text],
    ))
      if (isShell) this.#code(each, call, IN_ITSELF.has(name) ? null : given)
      else if (each.startsWith('$')) this.#follow(each, call, { kind: 'text' })
    if (input && by === null) this.#comesInto(call, { runner: name, by: isShell ? 'shell' : undefined, given })
  }

  /** What xargs makes of code or a name with each line that comes in. What find puts into code may be code, like any name. */
  #withFills(code: string, words: readonly string[], call: Call, { by, fills }: Fed): string[] {
    const lines = by === 'xargs' ? linesInto(call) : null
    if (lines && lines.length <= MOST_WAYS)
      return lines.map((line) => fills.reduce((text, fill) => text.split(fill).join(line), code))
    this.#unseen.add(`What ${by} puts into ${beginningOf(words)}`)
    return [code]
  }

  /** A command that has $@ in the place of what it runs, with the words that its function or its script gets. */
  #withGiven(words: readonly string[], at: number, call: Call, fed: Fed): void {
    if (!this.#isNew(call, 'all')) return
    const before = words.slice(0, at)
    for (const { trail, call: caller, words: given } of this.#callersOf(call, ALL)) {
      if (given && isFedInto(caller, given, ALL)) this.#unseen.add(`What ${beginningOf(ownWords(caller))} runs`)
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
    // What stands in the folder there is that of here only where the command says so.
    const folder = hereOf('.', inside)
    for (const own of byFolderIn(args))
      if (folder === null) this.#unseen.add(`What ${beginningOf(own)} runs on ${THAT_PLACE}`)
      else this.#ofCommand(toldBy(own) ?? own, this.#pathsOf(folder))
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
    const isData = mayStart(name) && isShown(name, args, call, false)
    if (!isData && args.some(speaksOfFolder)) {
      // The policy knows how some of them start one, like awk by system( … ).
      this.#ofCommand([name, ...args], this.#everywhere())
      for (const own of byFolderIn(args)) this.#starts(own, call, NOT_FED)
    }
    // One that is more than a command alone may be anything where it is called.
    if (name === 'alias' && args.some((word) => word.startsWith('-') || isMoreThanWords(word)))
      this.#unseen.add(`What ${beginningOf([name, ...args])} means`)
    // It may call one by a word of its own, as parallel does in `parallel go ::: a`. What a function calls stands there.
    const isOwn = this.#lineage().some((trail) => trail.#functions.has(name))
    if (!isData && !isOwn && !isByFolder(name)) this.#met.push({ words: [name, ...args], names: args, isPlain: false })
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
    this.#into({ text, places: this.#places }, [{ trail: this, call, words: given }])
  }

  /** Looks into code that this trail runs, by whom it is started. */
  #into({ text, places }: Omit<Written, 'calls'>, callers: readonly Caller[]): void {
    const { asks, depth } = this.#around
    const calls = callsOf(text)
    if (!calls || depth < 1) this.#unseen.add('Code of a shell that Vecdo cannot take apart')
    else {
      const around = { trails: [this], within: this, callers, depth: depth - 1, asks }
      this.#inner.push(new Trail({ text, calls, places }, around))
    }
  }

  /** Follows a word whose text or whose file runs, by what it is. `as`: how it is written where a value is a part of it. */
  #follow(word: string, call: Call, use: Use, as = word): void {
    const { kind, by } = use
    if (word === NOWHERE || this.#around.asks.isLate()) return
    if (isEndless(word) && kind !== 'code' && kind !== 'text') {
      this.#unseen.add(`What ${word} means`)
      return
    }
    // A value in the place of a program may have more words than one, like CMD='sh go.txt'; $CMD.
    if ((kind === 'code' && isWhole(word, call)) || (kind === 'program' && word.includes(' ') && !hasCommand(word))) {
      this.#code(word, call, [])
      return
    }
    if (isOfFile(kind) && isInName(word) && !isText(word, call)) {
      this.#byPart(word, call, use)
      return
    }
    if (kind !== 'folder')
      for (const path of this.#search.any(word)) if (by && kind !== 'module') this.#runBy.set(path, by)
    // Node and others find a module by a name without its ending.
    const modules = kind === 'module' ? this.#pathsOf(word).map(whereModuleIs) : []
    this.#search.add({ files: modules.filter((path) => path !== null), all: true })
    if (isPattern(word, call)) this.#unseen.add(`Which files ${word} means`)
    this.#filled(word, call, use)
    if (!isOfFile(kind) || word === '' || word.startsWith('-')) return
    if (!['/', '~', '$', '`'].some((sign) => word.startsWith(sign))) this.#goes()
    const isMade = [...new Set([word, as])].map((each) => this.#isMade(each, call, by)).includes(true)
    // What a value or a pattern makes of its own name is told where these are followed.
    const isPlain = ![...SIGNS].some((sign) => basename(word).includes(sign))
    if (!isMade && isPlain && !this.#isThere(word, kind)) this.#missing.add(word)
  }

  /**
   * A file with a value as a part of its name, as in "$i.sh" and scripts/$i. The value is no file itself, but each name that
   * it makes there is one. Where nobody can tell all of these, that is named.
   */
  #byPart(word: string, call: Call, use: Use): void {
    this.#parts.add(word)
    const ways = this.#waysOf(word, call)
    if (!ways.some((way) => isInName(way) || hasPattern(way))) {
      for (const way of ways) {
        // Without quotes the shell makes several words of a value with a space, and the first of these is the file.
        const isOne = use.kind === 'program' || word.includes(' ') || this.#isThere(way, use.kind)
        const [first = '', ...more] = isOne ? [way] : way.split(' ').filter(Boolean)
        this.#follow(first, call, use, word)
        for (const each of more) this.#follow(each, call, MODULE)
      }
      return
    }
    this.#unseen.add(`Which file ${word} is`)
    this.#filled(word, call, { kind: 'text' })
  }

  /** What the shell puts into a word: what commands print, and values. */
  #filled(word: string, call: Call, use: Use): void {
    if (isText(word, call)) return
    const isFile = isOfFile(use.kind)
    if (hasCommand(word)) this.#printed(call, isFile && isOfFolder(word) ? FOLDER : use)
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
    if (isSet && !OF_PLACES.has(name) && use.kind !== 'text') this.#unseen.add(`What $${name} is`)
    for (const call of this.#calls) {
      const words = ownWords(call)
      const [first = '', second, , ...list] = startedIn(call).words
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
    const at = Number(name) - 1
    for (const { words, call } of this.#setLists()) {
      // Where they move on, or one of them may be several, each of them may be it.
      const isSure = !isShifted && (name === ALL || !words.slice(0, at + 1).some(isSeveral))
      const those = isSure && name !== ALL ? words.slice(at, at + 1) : words
      for (const word of those) this.#follow(word, call, isSure ? use : maybe)
    }
    for (const { trail, call, words } of this.#callersOf(by, name)) {
      if (words === null) trail.#given(name, call, use)
      else if (name === ALL || isShifted) for (const word of words) trail.#follow(word, call, isShifted ? maybe : use)
      else trail.#follow(words[at] ?? '', call, use)
      if (words && isFedInto(call, words, isShifted ? ALL : name)) trail.#byFill(call, use)
    }
  }

  /** What xargs or find puts among the words that some code gets. */
  #byFill(call: Call, use: Use): void {
    if (fedBy(call).by === 'xargs' && use.kind !== 'folder') this.#namesInto(call, use)
    else this.#unseen.add(`Which files ${beginningOf(ownWords(call))} finds`)
  }

  /** The words that `set --` gives. */
  #setLists(): { words: readonly string[]; call: Call }[] {
    return this.#calls.flatMap((call) => {
      const [first, ...words] = startedIn(call).words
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
    for (const each of own?.names ?? []) this.#asked.add(each)
    const all = own ? this.#callsTo(own.names) : callers
    // A function that nobody calls does nothing.
    const mayRun = own ? own.names.size === 0 : trails.length > 0
    if (name !== undefined && all.length === 0 && mayRun) this.#unseen.add(`What $${name} is, which nothing here says`)
    return all
  }

  /** The commands that call a function by its name, here and in the code that stands in the words of others. */
  #callsTo(names: ReadonlySet<string>): Caller[] {
    if (this.#isNew(null, 'code')) for (const call of this.#calls) if (hasCode(call)) this.#look(call)
    const own = this.#calls.flatMap((call): Caller[] => {
      const [program = '', ...words] = startedIn(call).words
      return names.has(program) && !this.#functions.isHead(call) ? [{ trail: this, call, words }] : []
    })
    return [...own, ...this.#inner.flatMap((trail) => trail.#callsTo(names))]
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
    const { words } = startedIn(call)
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
    const { words } = startedIn(call)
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
    if (name === '[[' || name === 'alias') return false
    const isKnown = startsNothing(name) || mayStart(name) || FOLLOWED.has(name) || this.#functions.bodyOf(name)
    return !isKnown && !ELSEWHERE.has(name) && runsOf(words) === NOTHING
  }

  /** Whether a file is there by its name, or by that of a module. Any other word may be none at all. */
  #isThere(word: string, kind: Kind): boolean {
    if (kind !== 'file' && !word.includes('/') && !(kind === 'module' && isScript(word))) return true
    const isKnown = homeNames(word).length > 0 || ![...SIGNS].some((sign) => word.includes(sign))
    // In a folder that a value names it is one of those that the line speaks of.
    if (!isKnown) return this.#search.has(basename(word))
    return this.#pathsOf(word).some(
      (path) => statOf(path)?.isFile() || (kind === 'module' && whereModuleIs(path) !== null),
    )
  }

  /** Where a file may lie that a word names. */
  #pathsOf(word: string): string[] {
    const places = [...this.#places, ...this.#packages]
    return [...homeNames(word), ...places.map((place) => resolve(place, word))]
  }

  /** The folders into which the commands go: a name means another file in each, so nobody may have to guess one. */
  #goes(): void {
    if (!this.#isNew(null, 'goes')) return
    for (const trail of this.#around.trails) trail.#goes()
    // As in cd "$(git rev-parse --show-toplevel)".
    if (this.#written.includes('--show-toplevel'))
      for (const place of this.#places) for (const root of nearest(place, ['.git'])) this.#folders.add(root)
    for (const call of this.#calls) {
      if (this.#around.asks.isLate()) return
      const { words, values } = startedIn(call)
      const [program = '', ...args] = words
      const isHome = GOES.has(program) && args.length === 0
      const into = GOES.has(program) ? args : isByFolder(programOf(program)) ? foldersBy(args) : []
      for (const folder of isHome ? ['~'] : into) this.#goesInto(folder, call)
      for (const folder of [...into, ...values]) this.#follow(folder, call, FOLDER)
    }
  }

  /** Each folder that a word may mean, also behind a value that nobody can tell, as in "$ROOT/apps/web". */
  #goesInto(word: string, call: Call): void {
    const isBack = word === '-' || valuesIn(word).some(({ name }) => name === 'OLDPWD')
    const before = this.#calls.slice(0, this.#calls.indexOf(call))
    if (isBack && !before.some((each) => GOES.has(startedIn(each).words[0] ?? '')))
      this.#unseen.add(`Which folder ${word} is`)
    if (word.startsWith('-')) return
    const ways = this.#waysOf(word, call)
    // It stays as it is written where it may be more of them than anybody looks through.
    const isMany = (value: Value) => (this.#meantBy(value, call, DEPTH) ?? []).length > 1
    if (ways[0] === word && valuesIn(word).some(isMany)) this.#unseen.add(`Which folder ${word} is`)
    for (const each of ways) {
      if (isEndless(each) || this.#folders.size >= MOST_FOLDERS) {
        this.#unseen.add(`Which folder ${each} is`)
        return
      }
      if (OF_HOME.has(each)) {
        this.#folders.add(homedir())
        continue
      }
      const ends = endsOf(each).filter(isWritten)
      const all = [...homeNames(each), ...ends.flatMap((end) => this.#places.map((place) => resolve(place, end)))]
      const those = all.filter((path) => statOf(path)?.isDirectory())
      // Nothing is in a new one, so what runs there may stand above it.
      const isNew = those.length === 0 && this.#isMadeNow(each)
      for (const path of isNew ? all : those) this.#folders.add(path)
      // One that is a value as a whole is followed like any other.
      if (those.length === 0 && ends.length > 0 && !isNew) this.#unseen.add(`Which folder ${each} is`)
    }
  }

  /** Whether the line itself makes a folder, by its name or that of one in it. */
  #isMadeNow = (folder: string, left = DEPTH): boolean =>
    this.#calls.some((call) => {
      const [program, ...args] = startedIn(call).words
      if (program !== 'mkdir' && !(program === 'git' && args.includes('init'))) return false
      return args.flatMap((word) => this.#waysOf(word, call)).some((each) => `${each}/`.startsWith(`${folder}/`))
    }) ||
    (left > 0 && this.#around.trails.some((trail) => trail.#isMadeNow(folder, left - 1)))

  /** Whether what looks like a command is one of the cases of the shell, like the *) of `case $x in *) ls;; esac`. */
  #isOfCase = (words: readonly string[]): boolean =>
    words[0] === '*' && words.length === 1 && this.#calls.some((call) => call.words[0] === 'case')
}

/** How many commands of a package manager one with values may be, and into how many folders the commands may go. */
const MOST_WAYS = 20
const MOST_FOLDERS = 40

const MODULE: Use = { kind: 'module' }
// biome-ignore lint/suspicious/noTemplateCurlyInString: a variable of the shell
const homeNames = (word: string): string[] => wholeNames(word.split('${HOME}').join('$HOME'))
const isOfFile = (kind: Kind): boolean => kind === 'file' || kind === 'program' || kind === 'module'
/** How another place is called in a sentence. */
const THAT_PLACE = 'that container or device'

/** What makes a word another one each time: a value, what a command prints, or a pattern for names of files. */
const SIGNS = '$`*?[]{}'

/** Whether something is so for each of some, all of which are looked at. */
const all = <One>(those: readonly One[], is: (one: One) => boolean): boolean => those.map(is).every(Boolean)

/** Whether a call only stands for the end of a group or a loop: that of ( … ) < a the reader of sh writes as cat < a. */
const isEnd = (call: Call): boolean => ENDS.has(call.words[0] ?? '') || ownWords(call).join(' ') === 'cat'

/** Whether $ and ` in a word of a command, or in what comes into it, are only text, as between single quotes. */
const isText = (word: string, { words, literal, stdin, expands }: Call): boolean =>
  word === stdin && word !== ''
    ? !expands && literal?.get(stdin.slice(0, -1)) !== false
    : words.some((each) => each.endsWith(word) && literal?.get(each) === true)

/** Whether code stands there from its first word on, also where that is a value which the code itself puts in. */
const isWhole = (code: string, call: Call): boolean => beginsWritten(code) || isText(code, call)

/** Whether a command has code of a shell in its words, or gets some. */
function hasCode(call: Call): boolean {
  const { code, input } = runsOf(startedIn(call).words)
  return code.length > 0 || input
}

/** What stands for each name that the command alias gives, like sh for g in `alias g=sh`. */
function aliasesIn(calls: readonly Call[]): ReadonlyMap<string, readonly string[]> {
  const found = new Map<string, string[]>()
  for (const call of calls) {
    const [program, ...words] = startedIn(call).words
    for (const word of program === 'alias' ? words : []) {
      const [name = '', ...value] = word.split('=')
      if (value.length > 0) found.set(name, [...(found.get(name) ?? []), value.join('=')])
    }
  }
  return found
}
/** Whether a text of the shell has something in it that is no plain word: a quote, a pipe, the end of a command. */
const isMoreThanWords = (text: string): boolean => [...`'"\`;|&<>()\n\\`].some((sign) => text.includes(sign))

/** Whether functions go from one text into another by a command: one that reads a file in, or that hands them on. */
function sharesFunctions(call: Call): boolean {
  const [program = '', ...args] = startedIn(call).words
  const isOfFunctions = (word: string) => word.startsWith('-') && word.includes('f')
  return READS_IN.has(program) || (HANDS_ON.has(program) && args.some(isOfFunctions))
}

/** Whether the shell makes of a word the names of files that fit it, by its own signs and by how they stand there. */
function isPattern(word: string, { marked }: Call): boolean {
  const how = marked?.get(word)
  const hasSign = ['*', '?', '['].some((sign) => word.includes(sign)) || word.split('${').join('').includes('{')
  return hasSign && (how === null || how?.includes(SPREADS) === true)
}

/** The same by its letters alone, wherever it stands. */
const hasPattern = (word: string): boolean =>
  ['*', '?', '['].some((sign) => word.includes(sign)) || word.split('${').join('').includes('{')

/** Whether a word may be several others, like "$@" and $*. */
const isSeveral = (word: string): boolean => valuesIn(word).some(({ name, isCut }) => name === ALL || isCut)

/** The program of which a command asks where it is, or says how it is called else. */
function askedBy([program = '', ...args]: readonly string[]): string | null {
  const [option = '', name = ''] = args
  const only = args.length === 1 && ['which', 'echo'].includes(program) ? option : ''
  const asked = args.length === 2 && ['command -v', 'type -P'].includes(`${program} ${option}`) ? name : only
  return isName(asked) ? asked : null
}

/** By what the program that a call starts gets names of files among its words, and what stands for one of them there. */
function fedBy(call: Call): Fed {
  const { words, by, fills } = startedIn(call)
  if (by.some((each) => programOf(each) === 'xargs')) return { by: 'xargs', fills }
  return foundBy(words).length > 0 ? { by: 'find', fills: ['{}'] } : NOT_FED
}

/** The lines that come into a command, where all of them stand there word by word. */
function linesInto({ stdin, inputs, producer, literal }: Call): string[] | null {
  if (inputs) return null
  if (stdin !== '') return isWritten(stdin) || literal?.get(stdin.slice(0, -1)) === true ? stdin.split('\n') : null
  const [program = '', ...args] = producer ? ownWords(producer) : []
  if (!args.every((word) => isWritten(word) && !hasPattern(word))) return null
  if (program === 'echo') return [args.filter((word) => word !== '-n').join(' ')]
  return program === 'printf' && ['%s\\n', '%s\n'].includes(args[0] ?? '') ? args.slice(1) : null
}

/** Whether xargs or find puts something into the words that code gets, into the one at a place or into any of them. */
function isFedInto(call: Call, words: readonly string[], name: string): boolean {
  const { by, fills } = fedBy(call)
  if (by === null) return false
  const own = name === ALL ? words : words.slice(Number(name) - 1, Number(name))
  // Without a sign for them they stand behind all the others.
  return (
    own.some((word) => fills.some((fill) => word.includes(fill))) ||
    (fills.length === 0 && (name === ALL || own.length === 0))
  )
}

/** Whether a folder has a package.json of its own. */
const hasPackage = (folder: string): boolean => statOf(join(folder, 'package.json'))?.isFile() === true

/** A word as the shell reads it back as just that. */
const quoted = (word: string): string => (isName(word) ? word : `'${word.split("'").join("'\\''")}'`)

/** The first words of a command, enough to tell which one it is. */
const beginningOf = (words: readonly string[]): string =>
  words.length > 4 ? `${words.slice(0, 4).join(' ')} …` : words.join(' ')
