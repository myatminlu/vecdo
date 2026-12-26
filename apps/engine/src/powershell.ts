import { homedir, tmpdir } from 'node:os'
import { LineParts, type More, type Part } from './parts.ts'
import { type Call, UnreadableLine } from './shell.ts'

// The language of PowerShell, as far as Vecdo has to know what a line of an agent runs: its commands, also those after
// $out =, in ( … ), @{ … }, script blocks and the methods of .NET that delete or run something, with the values that the
// line itself gives its words, like Join-Path $HOME Documents. Nothing here decides: it says what stands there, and the
// policy judges it. What Vecdo cannot tell stays in the words with its $, like $x or $(Get-Content list.txt), which the
// policy never takes for harmless where it deletes or pushes. A line that this cannot follow is `UnreadableLine`.

/** What an expression or a command gives, as far as the line says it. */
interface Value {
  /** Its words. A part that Vecdo cannot tell has its $, like `$x\src`. */
  words: string[]
  /** What the words name: files and folders, or a program that Get-Command looked for. */
  kind?: 'path' | 'command'
  /** Nothing may be there when the line runs, like what Resolve-Path gives of a folder that does not exist. */
  maybe?: true
  /** One of the words at a time, like $f of foreach ($f in …). */
  each?: true
  /** The entries of a @{ … }, by their names in small letters. */
  table?: Map<string, Value>
  /** What a script block gives, whose commands are read where it stands. */
  block?: Value
}

/** An argument of a command: a parameter, like -Path or -Path:x, or a value. */
interface Argument {
  name?: string
  value?: Value
  /** It hands over all that a variable has, like @args. */
  splat?: true
}

/** What a pipe gives a command: its values, and the command that gives them. */
interface Pipe {
  value: Value
  call?: Call
}

/** What the whole line does with its names, which a first reading finds out, as a script block may run before or after. */
interface Names {
  /** How often the line sets each variable. */
  sets: Map<string, number>
  aliases: Map<string, Set<string>>
  /** It goes to another folder. */
  moves: boolean
  /** Where it begins to set variables in ways that Vecdo does not follow. */
  unsure: number
  /** What the drives that it makes stand for, by their names in small letters. */
  drives: Map<string, string>
  /** It goes to a place that is no folder, like a key of the registry, `maybe` where Vecdo cannot tell it. */
  goes: 'no' | 'maybe' | 'yes'
  /** Where the blocks begin in which it goes anywhere. */
  moving: Set<number>
  /** A block that may run later, like that of a function, goes to such a place. */
  goesLater: boolean
}

/** Where a command runs: in a folder, in another place, like a key of the registry, or `null` where Vecdo cannot tell. */
type Where = 'folder' | { place: string } | null

/** The home folder and the folder of the line inside of values, until it is known where in a word they stand. */
const HOME = '\ue000'
const HERE = '\ue001'
const PLACES = /[\ue000\ue001]/

/** A name that nothing has yet, and a new file in the temporary folder, whatever they are called. */
const NEW_NAME = 'new'
const NEW_FILE: Value = { words: [`${tmpdir()}/${NEW_NAME}`], kind: 'path' }

/** How a block runs: when something calls it, or for each of what there is, also for nothing. */
const LATER = { runs: 'later' } as const
const LOOPS = { runs: 'maybe', more: { loops: true } } as const
/** How the blocks of statements run, but for those that may not run at all, like that of if. */
const BLOCKS: Record<string, { runs: Part['runs']; more?: More }> = {
  ...{ while: LOOPS, for: LOOPS, until: LOOPS, do: { runs: 'surely', more: { loops: true } }, trap: LATER },
  ...{ try: { runs: 'surely', more: { tries: true } }, finally: { runs: 'surely' } },
  catch: { runs: 'maybe', more: { after: '||' } },
}
/** The commands that run a block where they stand, and not when something else calls it. */
const RUNS_BLOCKS = new Set(
  `foreach-object where-object invoke-command measure-command start-job start-threadjob sort-object select-object
  group-object`.split(/\s+/),
)
/** What stands for a stack of folders by its name, whichever it is. */
const NAMED_STACK = ['-StackName', '$()']

/** How deep a line may nest, see `MAX_NESTING` of shell.ts. */
const MAX_DEPTH = 64
/** How many texts a word with $f of foreach ($f in …) in it may become. */
const MAX_WORDS = 64
/** How long a list and a text may become, as $b = "$a$a" and so on doubles what a line says with each step. */
const MAX_LIST = 4096
const MAX_TEXT = 64 * 1024

const SINGLE = /['‘’‚‛]/
const DOUBLE = /["“”„]/
const DASH = /[-–—―]/
/** Where a word of a command ends. */
const ENDS_WORD = /[\s;|&(){},<>]/
const KEYWORD =
  /(?:if|elseif|else|while|until|do|for|foreach|switch|try|catch|finally|trap|function|filter|workflow|class|enum|param|return|exit|throw|break|continue|using)(?![\w\-./\\:*?])/iy
const NUMBER =
  /(?:0x[\da-f]+|\d+(?:\.\d+)?|\.\d+)(?:e[+-]?\d+)?(?:[dlnsuy]|u[lsy])?(?:[kmgtp]b)?(?=[\s;|&(){},.[\]+\-*/%=<>!?:]|$)/iy
const VARIABLE = /\$(?:\{([^}]*)\}|((?:\w+:(?!:))*[\w?]+|[$^]))/y

/** The names of the operators that begin with a -, and what else may follow a text after one. */
const OPERATOR =
  /^(?:|[ci]?(?:eq|ne|gt|ge|lt|le|like|notlike|match|notmatch|contains|notcontains|in|notin|replace|split)|is|isnot|as|join|f|and|or|xor|band|bor|bxor|shl|shr|not|\d.*)$/i

/** Ways to set a variable that no $x = shows, so that no variable of the line is known. */
const SETS_OTHERWISE =
  /\b(?:(?:set|new|clear|remove)-variable|sv|nv|clv|rv|invoke-expression|iex|psvariable|import-clixml)\b|\[ref\]|\bvariable:/i
/** The same for the variables that say where the home folder and the temporary folder are. */
const SETS_PLACES =
  /\benv:["'}]?(?:temp|tmp|home|userprofile)\b["'}]?\s*[-+]?=|\b(?:set|new|clear|copy|rename|move)-item\b[^\n;|]*\benv:|\b(?:si|ni|cli)\b[^\n;|]*\benv:|setenvironmentvariable/i

/** The names that PowerShell gives its own commands, for those that this knows more about. */
const ALIASES: Record<string, string> = {
  ...{ ri: 'remove-item', rm: 'remove-item', rmdir: 'remove-item', del: 'remove-item', erase: 'remove-item' },
  ...{ rd: 'remove-item', clc: 'clear-content', cli: 'clear-item', rp: 'remove-itemproperty' },
  ...{ gci: 'get-childitem', ls: 'get-childitem', dir: 'get-childitem', gi: 'get-item', rvpa: 'resolve-path' },
  ...{
    cvpa: 'convert-path',
    gl: 'get-location',
    pwd: 'get-location',
    gcm: 'get-command',
    ni: 'new-item',
    si: 'set-item',
  },
  ...{ mkdir: 'new-item', md: 'new-item', echo: 'write-output', write: 'write-output', select: 'select-object' },
  ...{ where: 'where-object', '?': 'where-object', sort: 'sort-object', foreach: 'foreach-object' },
  ...{ '%': 'foreach-object', iex: 'invoke-expression', saps: 'start-process', start: 'start-process' },
  ...{ sal: 'set-alias', nal: 'new-alias', sajb: 'start-job', icm: 'invoke-command', tee: 'tee-object' },
  ...{ cd: 'set-location', chdir: 'set-location', sl: 'set-location', pushd: 'push-location', popd: 'pop-location' },
  ...{ icim: 'invoke-cimmethod', iwmi: 'invoke-wmimethod', ipmo: 'import-module' },
  ...{ sp: 'set-itemproperty', cpp: 'copy-itemproperty', mp: 'move-itemproperty', rnp: 'rename-itemproperty' },
  ...{ cpi: 'copy-item', cp: 'copy-item', copy: 'copy-item', mi: 'move-item', mv: 'move-item', move: 'move-item' },
  ...{ rni: 'rename-item', ren: 'rename-item', ndr: 'new-psdrive', mount: 'new-psdrive' },
}

/** What a place begins with that is a folder, whatever else is in the word. */
const IN_FOLDERS =
  /^(?:[\\/~\ue000\ue001]|[a-z]:|\$\{?(?:PSScriptRoot|PWD|HOME|env:(?:temp|tmp|home|userprofile|appdata|localappdata|programdata|programfiles|systemroot|windir|systemdrive|public|onedrive|github_workspace))\b)/i

/** The parameters with a value that every command of PowerShell has, with their short names. */
const COMMON =
  'erroraction ea warningaction wa informationaction infa progressaction proga errorvariable ev warningvariable wv informationvariable iv outvariable ov outbuffer ob pipelinevariable pv'
/** The parameters with a value of the commands that this reads by their names. All others stand alone, like -Recurse. */
const VALUED: Record<string, string> = {
  'remove-item': 'path literalpath lp pspath filter include exclude credential stream',
  'clear-content': 'path literalpath lp pspath filter include exclude credential stream',
  'clear-item': 'path literalpath lp pspath filter include exclude credential',
  'remove-itemproperty': 'path literalpath lp pspath name filter include exclude credential',
  'set-itemproperty': 'path literalpath lp pspath name value type inputobject filter include exclude credential',
  'new-itemproperty': 'path literalpath lp pspath name value propertytype type filter include exclude credential',
  'copy-itemproperty': 'path literalpath lp pspath destination name filter include exclude credential',
  'move-itemproperty': 'path literalpath lp pspath destination name filter include exclude credential',
  'rename-itemproperty': 'path literalpath lp pspath name newname filter include exclude credential',
  'copy-item': 'path literalpath lp pspath destination filter include exclude credential fromsession tosession',
  'move-item': 'path literalpath lp pspath destination filter include exclude credential',
  'rename-item': 'path literalpath lp pspath newname credential',
  'set-location': 'path literalpath lp pspath stackname',
  'push-location': 'path literalpath lp pspath stackname',
  'pop-location': 'stackname',
  'new-psdrive': 'name psprovider root description scope credential',
  'get-childitem': 'path literalpath lp pspath filter include exclude depth attributes',
  'get-item': 'path literalpath lp pspath filter include exclude credential stream',
  'resolve-path': 'path literalpath lp pspath relativebasepath credential',
  'convert-path': 'path literalpath lp pspath',
  'join-path': 'path pspath childpath additionalchildpath credential',
  'split-path': 'path literalpath lp pspath credential',
  'get-command': 'name module commandtype totalcount argumentlist',
  'new-item': 'path name itemtype type value target credential',
  'set-item': 'path literalpath lp pspath value filter include exclude credential',
  'write-output': 'inputobject',
  'select-object': 'first last skip skiplast index property expandproperty excludeproperty inputobject',
  'sort-object': 'property inputobject culture',
  'where-object': 'property value filterscript inputobject',
  'foreach-object': 'process begin end remainingscripts membername argumentlist inputobject throttlelimit parallel',
  'invoke-expression': 'command',
  'set-alias': 'name value description option scope',
  'new-alias': 'name value description option scope',
  'import-module':
    'name fullyqualifiedname prefix function cmdlet variable alias requiredversion minimumversion version maximumversion argumentlist assembly moduleinfo pssession cimsession scope',
  'start-job': 'name filepath literalpath scriptblock initializationscript argumentlist',
  'invoke-command':
    'computername cn session scriptblock filepath argumentlist args credential throttlelimit jobname hostname username keyfilepath vmname vmid containerid connectionuri uri',
}
/** The parameters that stand alone and begin like one with a value, like -Force beside -Filter. */
const ALONE: Record<string, string> = {
  'remove-item': 'f force recurse confirm whatif verbose debug',
  'get-childitem': 'force recurse directory ad file af name hidden ah system as readonly ar followsymlink s',
  'get-item': 'force',
  'split-path': 'parent leaf leafbase qualifier noqualifier extension resolve isabsolute',
  'new-item': 'force',
  'set-itemproperty': 'force passthru',
  'new-itemproperty': 'force',
  'copy-item': 'force recurse container passthru',
  'move-item': 'force passthru',
  'rename-item': 'force passthru',
  'set-location': 'passthru',
  'push-location': 'passthru',
  'pop-location': 'passthru',
  'new-psdrive': 'persist',
  'import-module': 'force global passthru ascustomobject noclobber disablenamechecking skipeditioncheck',
  'select-object': 'unique wait',
  'sort-object': 'descending unique stable',
}

/** The variables that PowerShell sets itself, which run nothing where a line only shows them. */
const AUTOMATIC = new Set(
  '_ psitem home pwd profile pshome psversiontable psscriptroot pscommandpath psculture host error lastexitcode pid null true false args input matches myinvocation iswindows islinux ismacos iscoreclr ? ^ $'.split(
    ' ',
  ),
)

/** What passes on what a pipe gives it, or some of it. */
const PASSES_ON = new Set(['where-object', 'sort-object', 'select-object', 'get-unique', 'tee-object'])
/** What has the names of files and folders as they are, of a file that PowerShell found. */
const NAMES_ITSELF = /^(fullname|pspath|path|providerpath|literalpath|resolvedpath)$/i
/** The drives of PowerShell that have no files, and nothing that stays after the line. */
const HARMLESS_DRIVE = /^(?:env|variable|function|alias):/i
const OTHER_DRIVE = /^(?:(?:microsoft\.powershell\.\w+\\)?(?!filesystem)\w+::|[a-z]\w+:)/i
/** The types that a value stays the same in. */
const SAME_AS =
  /^(?:string|object|array|psobject|ordered|pathinfo|io\.(?:file|directory|filesystem)info|(?:string|object)\[\])$/

const unknown = (source: string): Value => ({ words: [`$(${source.trim()})`] })
const NOTHING_SAID: Value = { words: ['$()'] }
const isKnown = (value: Value) => value.words.every((word) => !/[$`]/.test(word))
const isAbsolute = (path: string) => /^(?:[\\/~\ue000]|[a-z]:)/i.test(path)

/** The calls of a line of PowerShell, in the order in which their words end. */
export function readPowerShell(text: string): Call[] {
  if (PLACES.test(text)) throw new UnreadableLine('The line has letters that Vecdo uses itself.')
  const none = (): Names => ({
    ...{ sets: new Map(), aliases: new Map(), moves: false, unsure: Number.POSITIVE_INFINITY },
    ...{ drives: new Map(), goes: 'no', moving: new Set(), goesLater: false },
  })
  const names = none()
  // The folder of .NET, which is another than that of PowerShell.
  if (/\bcurrentdirectory\s*=|\bsetcurrentdirectory\b/i.test(text)) names.moves = true
  const other = SETS_OTHERWISE.exec(text)
  // After the command that does it, or anywhere where a script block may run after it.
  if (other) names.unsure = text.includes('{') ? 0 : other.index + text.slice(other.index).search(/[;\n|&]|$/)
  new Reader(text, names, null).read()
  return new Reader(text, none(), names).read()
}

class Reader {
  readonly #text: string
  /** What this reading finds, and what the one before it found: `null` in the first. */
  readonly #names: Names
  readonly #before: Names | null
  readonly #calls: Call[] = []
  /** Whether the line changes the variables of the home folder and the temporary one. */
  readonly #placesSet: boolean
  #at = 0
  #depth = 0
  /** The values of the variables that are set here for sure, with those of the blocks around it. */
  #values: Record<string, Value> = Object.create(null)
  /** What $_ is. */
  #item: Value | null = null
  /** The block runs in a folder that Vecdo does not know, like one of Start-Job. */
  #away = false
  /** Where the next command runs, and where Pop-Location goes back to. */
  #where: Where = 'folder'
  #left: Where[] = []
  /** Where the blocks around it begin, and whether one of them may run later. */
  #blocks: number[] = []
  #later = false
  /** The parts of the line, and how a block runs that stands here as a value. */
  readonly #parts = new LineParts()
  #ofBlock: { runs: Part['runs']; more?: More } = LATER

  constructor(text: string, names: Names, before: Names | null) {
    this.#text = text
    this.#names = names
    this.#before = before
    this.#placesSet = SETS_PLACES.test(text)
  }

  read(): Call[] {
    this.#statements('')
    if (this.#parts.isPlain) for (const each of this.#calls) delete each.part
    return this.#calls
  }

  // Where it stands in the text.

  #char(after = 0): string {
    return this.#text.charAt(this.#at + after)
  }

  #starts(what: string): boolean {
    return this.#text.startsWith(what, this.#at)
  }

  /** What a pattern with the flag y finds here, and goes on after it. */
  #take(pattern: RegExp): RegExpExecArray | null {
    pattern.lastIndex = this.#at
    const found = pattern.exec(this.#text)
    if (found) this.#at += found[0].length
    return found
  }

  #since(from: number): string {
    return this.#text.slice(from, this.#at)
  }

  #inside<T>(read: () => T): T {
    if (this.#depth >= MAX_DEPTH) throw new UnreadableLine('The line nests too deep to read.')
    this.#depth++
    try {
      return read()
    } finally {
      this.#depth--
    }
  }

  /** What is set inside is known only there: outside, nothing says that it ran. */
  #scope<T>(read: () => T): T {
    const outer = this.#values
    this.#values = Object.create(outer)
    try {
      return this.#inside(read)
    } finally {
      this.#values = outer
    }
  }

  /** Goes over spaces, comments and lines that go on after a `, and over ends of lines where `lines`. */
  #space(lines = false): void {
    for (;;) {
      const c = this.#char()
      if (c === '`' && /[\r\n]/.test(this.#char(1))) this.#at += this.#starts('`\r\n') ? 3 : 2
      else if (c === '<' && this.#char(1) === '#') {
        const end = this.#text.indexOf('#>', this.#at + 2)
        this.#at = end < 0 ? this.#text.length : end + 2
      } else if (c === '#') {
        const end = this.#text.indexOf('\n', this.#at)
        this.#at = end < 0 ? this.#text.length : end
      } else if (c === '\n' ? lines : c !== '' && /\s/.test(c)) this.#at++
      else return
    }
  }

  #expect(what: string): void {
    this.#space(true)
    if (!this.#starts(what)) throw new UnreadableLine(`The line has no ${what} where one belongs.`)
    this.#at += what.length
  }

  // Statements.

  /** The statements up to a ) or }, or to the end: what they give, one after the other. */
  #statements(close: '' | ')' | '}'): Value {
    if (close === '') return this.#body('')
    this.#parts.open('surely')
    try {
      return this.#body(close)
    } finally {
      this.#parts.close()
    }
  }

  #body(close: '' | ')' | '}'): Value {
    const all: Value[] = []
    for (;;) {
      this.#space(true)
      this.#parts.next(';')
      const c = this.#char()
      if (c === ';') {
        this.#at++
        continue
      }
      if (c === '') {
        if (close !== '') throw new UnreadableLine('The line ends too early.')
        break
      }
      if (c === close) {
        this.#at++
        break
      }
      if (c === ')' || c === '}') throw new UnreadableLine(`The line has a ${c} too much.`)
      const from = this.#at
      const value = this.#statement()
      if (value) all.push(value)
      if (this.#at === from) throw new UnreadableLine('Vecdo cannot follow the line.')
    }
    const [first] = all
    return all.length === 1 && first ? first : together(all)
  }

  /** One statement: what it gives, `null` for one that keeps it, like $x = …. */
  #statement(): Value | null {
    const from = this.#at
    // The name of a loop, like :outer foreach (…) { … }.
    this.#take(/:\w+\s+(?=(?:for|foreach|while|do|switch)\b)/iy)
    const keyword = this.#take(KEYWORD)?.[0].toLowerCase()
    if (keyword === undefined) return this.#pipeline()
    this.#space()
    switch (keyword) {
      case 'return':
      case 'exit':
      case 'throw':
        if (keyword === 'return') this.#parts.mayEnd()
        if (keyword === 'throw') this.#parts.throws()
        return /^(?:[;\n)}]|$)/.test(this.#char()) ? null : this.#pipeline()
      case 'break':
      case 'continue':
        this.#parts.mayEnd()
        this.#take(/[\w$]+/y)
        return null
      case 'using':
        if (this.#take(/module[^\S\n]+/iy)) this.#module(this.#argument())
        this.#take(/[^\n;]*/y)
        return null
      case 'param':
        this.#parameters()
        return null
      case 'function':
      case 'filter':
      case 'workflow':
      case 'class':
      case 'enum': {
        this.#take(keyword === 'class' || keyword === 'enum' ? /[^{\n]*/y : /[^\s({]+/y)
        this.#space(true)
        if (this.#char() === '(') this.#parameters()
        this.#space(true)
        this.#block(null, 'later', LATER)
        return null
      }
      case 'foreach':
        this.#foreach()
        return unknown(this.#since(from))
      case 'switch':
        this.#switch()
        return unknown(this.#since(from))
      default: {
        // if, while and for with what they look at, and the types of catch, before the block.
        while (this.#char() === '[' || this.#char() === ',') {
          if (this.#char() === ',') this.#at++
          else this.#type()
          this.#space(true)
        }
        if (this.#char() === '(') {
          this.#at++
          // What a loop looks at runs again too.
          const again = /^(?:while|until|for)$/.test(keyword)
          if (again) this.#parts.open('surely', LOOPS.more)
          this.#scope(() => this.#statements(')'))
          if (again) this.#parts.close()
          this.#space(true)
        }
        const item = keyword === 'catch' || keyword === 'trap' ? null : this.#item
        if (this.#char() === '{') this.#block(item, 'here', BLOCKS[keyword] ?? { runs: 'maybe' })
        return unknown(this.#since(from))
      }
    }
  }

  #foreach(): void {
    this.#take(/-parallel\b\s*/iy)
    this.#expect('(')
    this.#space(true)
    const name = this.#take(VARIABLE)
    this.#space(true)
    if (!name || !this.#take(/in\b/iy)) throw new UnreadableLine('Vecdo cannot follow the foreach.')
    this.#space(true)
    this.#scope(() => {
      const value = this.#pipeline()
      this.#expect(')')
      this.#set(name[1] ?? name[2] ?? '', { ...value, each: true })
      this.#space(true)
      this.#block(this.#item, 'here', LOOPS)
    })
  }

  #switch(): void {
    // Its options, and what it looks at.
    while (this.#char() !== '{') {
      const from = this.#at
      if (this.#char() === '(') {
        this.#at++
        this.#scope(() => this.#statements(')'))
      } else this.#argument()
      this.#space(true)
      if (this.#at === from) throw new UnreadableLine('Vecdo cannot follow the switch.')
    }
    this.#at++
    const outer = this.#item
    this.#item = null
    this.#scope(() => {
      for (;;) {
        this.#space(true)
        const c = this.#char()
        if (c === '}') break
        if (c === '') throw new UnreadableLine('The line ends too early.')
        const from = this.#at
        if (c === ';') this.#at++
        else if (c === '{') this.#block(null, 'here', LOOPS)
        else if (startsValue(c)) this.#operand()
        else this.#bare('')
        if (this.#at === from) throw new UnreadableLine('Vecdo cannot follow the switch.')
      }
    })
    this.#item = outer
    this.#at++
  }

  /** The parameters of a function or a script block, whose values come from who calls it. */
  #parameters(): void {
    const from = this.#at
    this.#expect('(')
    this.#scope(() => this.#list(')'))
    for (const [, braced, name] of this.#since(from).matchAll(new RegExp(VARIABLE.source, 'g')))
      this.#unset(braced ?? name ?? '')
  }

  /**
   * A script block { … }: its commands are read here, wherever it runs, `here` for one that a statement runs in its place.
   * `part`: how the line runs it.
   */
  #block(item: Value | null, runs: 'here' | 'later' = 'later', part = this.#ofBlock): Value {
    if (this.#char() !== '{') throw new UnreadableLine('The line has no { where one belongs.')
    const outerPart = this.#ofBlock
    this.#ofBlock = LATER
    this.#parts.open(part.runs, part.more)
    const from = this.#at++
    const outer = { item: this.#item, where: this.#where, left: this.#left, later: this.#later }
    const goes = this.#before !== null && this.#before.goes !== 'no'
    const somewhere: Where = goes ? null : 'folder'
    this.#item = item
    // Another round of a loop, or one that runs later, may begin anywhere where the line goes.
    if (runs === 'later' || this.#before?.moving.has(from)) this.#where = somewhere
    this.#left = [...this.#left]
    this.#later ||= runs === 'later'
    this.#blocks.push(from)
    try {
      return { words: ['{}'], block: this.#scope(() => this.#statements('}')) }
    } finally {
      this.#parts.close()
      this.#ofBlock = outerPart
      this.#blocks.pop()
      const moved = this.#names.moving.has(from)
      this.#item = outer.item
      this.#where = moved ? somewhere : outer.where
      this.#left = moved ? [] : outer.left
      this.#later = outer.later
    }
  }

  // Places.

  /**
   * The word of a path with the key of the registry, or the place of another drive, that it means: a drive that the line
   * made by what it stands for, and a name alone from where the line is. `$()` for a part that Vecdo cannot tell.
   */
  #placed(word: string): string {
    const [, drive = '', rest = ''] = /^(\w+):(?!:)[\\/]?(.*)$/s.exec(word) ?? []
    const root = drive === '' ? undefined : this.#before?.drives.get(drive.toLowerCase())
    // A folder from where the line was then, and not from where it goes.
    const isFrom = this.#before?.moves === true && !/^(?:[\\/~$]|\w+:)/.test(root ?? '')
    if (root !== undefined) return within(isFrom ? '$()' : root, rest)
    if (IN_FOLDERS.test(word) && word !== '~') {
      // The place where the line is, also by its variable.
      const [, here, more = ''] = /^(\ue001|\$PWD|\$\{PWD\})[\\/]?(.*)$/is.exec(word) ?? []
      return here === undefined ? word : this.#from(more, word)
    }
    return drive !== '' || word.includes('::') || /^[$`]/.test(word) ? word : this.#from(word, word)
  }

  #from(rest: string, word: string): string {
    const where = this.#before?.goesLater ? null : this.#where
    if (where === 'folder') return word
    return where === null ? within('$()', rest) : within(where.place, rest)
  }

  /** Whether the line goes to a key of the registry for sure, so that a name alone may be one. */
  #isInKey(): boolean {
    return this.#before?.goes === 'yes' && (this.#before.goesLater || this.#where !== 'folder')
  }

  /** A method that goes somewhere, as the command that does the same. */
  #goes(name: string, target: Value | undefined, stack: boolean): void {
    const place = this.#goTo(name, target, stack)
    const words = place === undefined ? (target ? this.#final(target) : []) : [place]
    this.#push([name, ...words, ...(stack ? NAMED_STACK : [])])
  }

  /** Goes where a command like Set-Location goes: the word of the place where the policy could not follow its own word. */
  #goTo(name: string, target: Value | undefined, stack: boolean): string | undefined {
    this.#names.moves = true
    for (const block of this.#blocks) this.#names.moving.add(block)
    const [word, ...others] = target ? this.#final(target) : []
    let place: string | undefined
    if (name === 'pop-location')
      this.#where =
        (stack ? undefined : this.#left.pop()) ??
        (this.#before === null || this.#before.goes === 'no' ? 'folder' : null)
    else {
      if (name === 'push-location') this.#left.push(stack ? null : this.#where)
      if (word === undefined && name === 'push-location') return undefined
      // FileSystem::C:\x is the folder C:\x, and a drive of the line the folder that it was made for.
      // ~ is the home folder, but from a key of the registry, which has none, the line may stay there.
      const isHome = word === '~'
      const placed = word === undefined ? '' : isHome ? word : this.#placed(word)
      const to = placed.replace(/^(?:[\w.]+\\)?filesystem::/i, '')
      if (to !== word && word !== undefined) place = to
      // From a key that may not be there, a name alone may go to a folder as well.
      const isFromKey =
        this.#where !== 'folder' && word !== undefined && !/^(?:[\\/~$`\ue000\ue001]|[\w.\\]+:)/.test(word)
      if (word === undefined || others.length > 0 || /^[-+]\d*$/.test(word))
        this.#where = this.#where === 'folder' && word === undefined ? 'folder' : null
      else if (IN_FOLDERS.test(to)) this.#where = isHome && this.#where !== 'folder' ? null : 'folder'
      else if (/^[$`]/.test(to)) this.#where = null
      else if (/^\w{2,}:|::/.test(to)) {
        this.#where = { place: to }
        place = isFromKey ? '$()' : to
      } else this.#where = 'folder'
    }
    if (this.#where !== 'folder') {
      const sure = this.#where !== null && /^(?:hk\w+:|(?:[\w.]+\\)?registry::)/i.test(this.#where.place)
      if (sure || this.#names.goes === 'no') this.#names.goes = sure ? 'yes' : 'maybe'
      if (this.#later) this.#names.goesLater = true
    }
    return place
  }

  // Variables.

  /** The name of a variable without its scope, in small letters, like env:path of $env:PATH. */
  #nameOf(name: string): string {
    return name.toLowerCase().replace(/^(?:global|script|local|private|using|variable):/, '')
  }

  #set(name: string, value: Value): void {
    const key = this.#nameOf(name)
    this.#names.sets.set(key, (this.#names.sets.get(key) ?? 0) + 1)
    this.#values[key] = value
  }

  /** The variable gets a value that Vecdo does not know. */
  #unset(name: string): void {
    this.#set(name, { words: [`$${name}`] })
    this.#set(name, { words: [`$${name}`] })
  }

  /** Whether something before this may have set any variable. */
  #isUnsure(): boolean {
    return this.#at > (this.#before?.unsure ?? 0)
  }

  #valueOf(name: string): Value {
    const key = this.#nameOf(name)
    const itself: Value = { words: [`$${/^[\w:?^$]+$/.test(name) ? name : `{${name}}`}`] }
    if (key === '_' || key === 'psitem') return this.#item ? { ...this.#item, each: true } : itself
    if (key === 'pwd') return { words: [HERE], kind: 'path' }
    const sets = this.#before?.sets.get(key) ?? 0
    if (sets === 0 && !this.#isUnsure() && !this.#placesSet) {
      if (key === 'home' || key === 'env:userprofile' || (key === 'env:home' && process.platform !== 'win32'))
        return { words: [HOME], kind: 'path' }
      if (key === 'env:temp' || key === 'env:tmp' || key === 'env:tmpdir') return { words: [tmpdir()], kind: 'path' }
    }
    if (sets === 0 && key === 'env:comspec') return { words: ['cmd.exe'] }
    // Set once in the whole line, and here for sure.
    const value = this.#values[key]
    if (value === undefined || sets !== 1 || this.#isUnsure()) return itself
    // The folder of the line then, not where it went since.
    return this.#before?.moves && value.words.some((word) => word.includes(HERE)) ? itself : value
  }

  // Pipelines.

  /** Commands and expressions with | between them, also those after && and ||. */
  #pipeline(): Value {
    const from = this.#at
    let value = this.#element(null)
    for (;;) {
      this.#space()
      const here = this.#at
      if (this.#char() === '\n') {
        // PowerShell 7 goes on with a line that begins with |, && or ||.
        this.#space(true)
        if (this.#char() !== '|' && !this.#starts('&&')) {
          this.#at = here
          return value.value
        }
      }
      if (this.#starts('&&') || this.#starts('||')) {
        this.#parts.next(this.#char() === '&' ? '&&' : '||')
        this.#at += 2
        this.#space(true)
        this.#element(null)
        value = { value: unknown(this.#since(from)) }
      } else if (this.#char() === '|') {
        this.#at++
        this.#space(true)
        value = this.#element(value)
      } else {
        // In the background.
        if (this.#char() === '&') {
          this.#at++
          this.#parts.next('&')
        }
        return value.value
      }
    }
  }

  #element(pipe: Pipe | null): Pipe {
    this.#space()
    const c = this.#char()
    const next = this.#char(1)
    if (c === '&' || (c === '.' && (/[\s({$]/.test(next) || SINGLE.test(next) || DOUBLE.test(next)))) {
      this.#at++
      this.#space()
      // What a script sets here stays set.
      if (c === '.') this.#names.unsure = 0
      const outer = this.#item
      if (pipe) this.#item = pipe.value
      const outerPart = this.#ofBlock
      this.#ofBlock = pipe ? LOOPS : { runs: 'maybe' }
      const program = this.#argument()
      this.#ofBlock = outerPart
      this.#item = outer
      return this.#command(program, pipe)
    }
    if (c === '>' || (/[*\d]/.test(c) && next === '>')) return this.#command(null, pipe)
    if (SINGLE.test(c) || DOUBLE.test(c)) {
      // Read once, as a text may have others in it, and those others.
      const from = this.#at
      const text = this.#quoted()
      return this.#isProgram() ? this.#command(this.#bare(text.words), pipe) : this.#shown(this.#after(text, from))
    }
    const isNumber = /[\d.+]/.test(c) && (this.#isNumber() || (c === '+' && next === '+'))
    if (startsValue(c) || /[!,]/.test(c) || isNumber || (DASH.test(c) && next !== '\\')) return this.#shown()
    return this.#command(this.#bare(''), pipe)
  }

  /**
   * Whether the text that ended here is a program all the same, by the word after it, like "C:\\…\\git.exe" push:
   * PowerShell runs none without a &, but another shell does, which may be what reads the line.
   */
  #isProgram(): boolean {
    const [, sign = '', word = ''] = /^[^\S\n]*(.)[^\S\n]*(\w*)/s.exec(this.#text.slice(this.#at, this.#at + 200)) ?? []
    return /[\w/\\$'"~]/.test(sign) || (DASH.test(sign) && !OPERATOR.test(word))
  }

  #isNumber(): boolean {
    const from = this.#at
    if (/[+]/.test(this.#char())) this.#at++
    const found = this.#take(NUMBER) !== null
    this.#at = from
    return found
  }

  /** An expression as a statement, or in front of a pipe, with the files that it writes. `first`: it begins with this. */
  #shown(first?: Value): Pipe {
    const from = this.#at
    const { value, keeps, variable } = this.#expression(false, first)
    const outputs: string[] = []
    const appends: string[] = []
    while (this.#redirect(outputs, appends));
    if (outputs.length > 0) {
      const words = ['Write-Output', ...this.#final(value), ...outputs]
      this.#push(words, { outputs, ...(appends.length > 0 ? { appends } : {}) })
    } else if (variable !== undefined && !this.#knows(variable)) this.#push([`$${variable}`], { shown: true })
    // $(…) alone, whose text another shell may have put there, like in pwsh -Command "$(curl …)".
    else if (this.#text.startsWith('$(', from) && !isKnown(value)) this.#push([this.#since(from)], { shown: true })
    return { value: keeps ? { words: [] } : value }
  }

  /** Whether the line itself sets a variable, or PowerShell does. */
  #knows(name: string): boolean {
    const key = this.#nameOf(name)
    return key.includes(':') || AUTOMATIC.has(key) || (this.#before?.sets.get(key) ?? 1) > 0
  }

  // Expressions.

  /**
   * An expression up to the end of its statement, or to a comma where `one`: what it gives. `keeps`: a variable gets it,
   * like $out = git push, whose command is read like any other. `variable`: it is only this one.
   */
  #expression(one: boolean, first?: Value): { value: Value; keeps?: true; variable?: string } {
    const from = this.#at
    const parts: (Value | string)[] = first ? [first] : []
    /** The variables that stand here, which a = after them sets. */
    const targets: { name: string; whole: boolean }[] = []
    const typed: string[] = []
    let last = -1
    // What stands after -and, -or, ?? or ? may not run.
    let isAside = false
    const aside = () => {
      if (!isAside) this.#parts.open('maybe')
      isAside = true
    }
    const ended = <T>(given: T): T => {
      if (isAside) this.#parts.close()
      isAside = false
      return given
    }
    for (;;) {
      this.#space(typeof parts.at(-1) === 'string')
      if (this.#at === last || parts.length > MAX_LIST) throw new UnreadableLine('Vecdo cannot follow the line.')
      last = this.#at
      const c = this.#char()
      if (c === '' || /[;\n)}\]|&>]/.test(c) || (c === ',' && one)) break
      if (/^[*2-6]>/.test(this.#text.slice(this.#at, this.#at + 2))) break
      const assigns = this.#take(/(?:\?\?|[-+*/%])?=/y)?.[0]
      if (assigns) {
        this.#space(true)
        if (assigns === '??=') aside()
        const given = ended(this.#inside(() => this.#statement()))
        // Also of $a = $b = …, where the second gives nothing to a pipe, but its value to the first.
        const value = given && (given.words.length > 0 || given.table) ? given : unknown(this.#since(last))
        const [target] = targets
        if (targets.length === 1 && target?.whole && assigns === '=' && typed.every((type) => SAME_AS.test(type)))
          this.#set(target.name, value)
        else for (const { name } of targets) this.#unset(name)
        for (const { name } of targets) this.#named(name, value, assigns)
        return { value, keeps: true }
      }
      if (startsValue(c) || (/[\d.]/.test(c) && this.#isNumber())) {
        const operand = this.#operand()
        // What follows is a statement of its own.
        if (operand.ends) return ended({ value: operand.value, keeps: true })
        if (typeof parts.at(-1) === 'object') throw new UnreadableLine('Vecdo cannot follow the line.')
        if (operand.name !== undefined) targets.push({ name: operand.name, whole: operand.whole === true })
        if (operand.type !== undefined) typed.push(operand.type)
        parts.push(operand.value)
        continue
      }
      const operator = this.#take(/\+\+|--|\.\.|\?\?|[-–—―][a-z]+|[-–—―+*/%!?:,]/iy)?.[0].toLowerCase()
      if (operator === '++' || operator === '--') {
        // Before or after a variable, which it changes.
        this.#take(VARIABLE)
        for (const [, braced, name] of this.#since(from).matchAll(new RegExp(VARIABLE.source, 'g')))
          this.#unset(braced ?? name ?? '')
        parts.push(unknown(this.#since(from)))
      } else if (operator !== undefined) {
        const sign = operator.replace(DASH, '-')
        if (/^(?:-and|-or|\?\??)$/.test(sign)) aside()
        parts.push(sign)
      }
      // No word belongs here, so what follows it may be another thing than this takes it for.
      else throw new UnreadableLine('Vecdo cannot follow the line.')
    }
    const [target] = targets
    return ended({
      value: calculated(parts) ?? unknown(this.#since(from)),
      ...(parts.length === 1 && target?.whole ? { variable: target.name } : {}),
    })
  }

  /**
   * What the line sets, as a call of its own, so that two lines that set something else are not the same. One of the
   * environment stays as it is written, which others look for.
   */
  #named(name: string, value: Value, sign: string): void {
    if (/^alias:/i.test(name)) this.#alias(name.slice('alias:'.length), value)
    if (/^env:/i.test(name)) this.#push([`$${name}`, sign, ...this.#final(value)])
    else this.#push(['Set-Variable', name, ...this.#final(value)])
  }

  /** One value of an expression, with the properties, methods and places after it. */
  #operand(): { value: Value; name?: string; whole?: boolean; type?: string; ends?: true } {
    const from = this.#at
    const c = this.#char()
    if (c === '$' && this.#char(1) !== '(') {
      const found = this.#take(VARIABLE)
      if (!found) {
        this.#at++
        return { value: { words: ['$'] } }
      }
      const name = found[1] ?? found[2] ?? ''
      const end = this.#at
      // $a?.b(…) is of a variable whose name ends with ?, which mostly has no value, so that no method of it runs.
      const isAside = name.endsWith('?')
      if (isAside) this.#parts.open('maybe')
      const value = this.#after(this.#valueOf(name), from)
      if (isAside) this.#parts.close()
      // Another name for a table, or one of its methods, may change it.
      if (value.table ? this.#at === end : this.#valueOf(name).table && this.#since(end).includes('('))
        this.#unset(name)
      return { value, name, whole: this.#at === end }
    }
    if (c === '[') {
      const type = this.#type()
      // An attribute of the parameters after it, like [CmdletBinding()] param($x = 1).
      if (this.#take(/\s*param\s*(?=\()/iy)) {
        this.#parameters()
        return { value: { words: [] }, ends: true }
      }
      // A method of a class, like [void] Go([int]$n) { … }.
      if (this.#take(/[^\S\n]*\w+[^\S\n]*(?=\([^()]*\)\s*\{)/y)) {
        this.#parameters()
        this.#space(true)
        this.#block(null)
        return { value: { words: [] }, ends: true }
      }
      if (this.#starts('::')) return { value: this.#after({ words: [`[${type}]`] }, from, type) }
      if (this.#char() === '.') return { value: this.#after(unknown(this.#since(from)), from) }
      this.#space()
      if (!startsValue(this.#char()) && !this.#isNumber()) return { value: unknown(this.#since(from)) }
      const operand = this.#inside(() => this.#operand())
      // A text that becomes a script block runs like one of Invoke-Expression.
      if (/^(?:management\.automation\.)?scriptblock$/.test(type) && !operand.value.block) this.#runs(operand.value)
      return { ...operand, value: SAME_AS.test(type) ? operand.value : unknown(this.#since(from)), type }
    }
    return { value: this.#after(this.#plain(), from) }
  }

  /** A text, a number, ( … ), $( … ), @( … ), @{ … } or a script block. */
  #plain(): Value {
    const from = this.#at
    const c = this.#char()
    if (SINGLE.test(c) || DOUBLE.test(c)) return this.#quoted()
    if (c === '@' && (SINGLE.test(this.#char(1)) || DOUBLE.test(this.#char(1)))) return this.#hereString()
    if (c === '@' && this.#char(1) === '{') return this.#table()
    if (c === '{') return this.#block(this.#item)
    if (c === '(' || ((c === '$' || c === '@') && this.#char(1) === '(')) {
      this.#at += c === '(' ? 1 : 2
      const value = this.#scope(() => this.#statements(')'))
      return value.words.length > 0 ? value : c === '@' ? value : unknown(this.#since(from))
    }
    const number = this.#take(NUMBER)
    if (number) return { words: [number[0]] }
    this.#at++
    return unknown(c)
  }

  /** The name of a type in [ … ], in small letters and without System., with what its attributes run. */
  #type(): string {
    this.#at++
    let name = ''
    for (let open = 1; ; ) {
      const c = this.#char()
      if (c === '') throw new UnreadableLine('The line ends too early.')
      if (c === '(') {
        this.#at++
        this.#inside(() => this.#list(')', true))
        continue
      }
      this.#at++
      if (c === '[') open++
      if (c === ']' && --open === 0) break
      name += c
    }
    return name
      .trim()
      .toLowerCase()
      .replace(/^system\./, '')
  }

  /**
   * The values of ( … ) after the name of a method, up to its end, with commas between them. `names`: of an attribute,
   * which may have names, like [Parameter(Mandatory, Position = 0)].
   */
  #list(close: ')' | ']', names = false): Value[] {
    const values: Value[] = []
    for (;;) {
      this.#space(true)
      const c = this.#char()
      if (c === '') throw new UnreadableLine('The line ends too early.')
      if (c === close) {
        this.#at++
        return values
      }
      const from = this.#at
      if (c === ',' || (names && this.#take(/\w+\s*(?:=(?!=)|(?=[,)]))/y))) this.#at += c === ',' ? 1 : 0
      else values.push(this.#expression(true).value)
      if (this.#at === from) throw new UnreadableLine('Vecdo cannot follow the line.')
    }
  }

  /** The properties, methods and places right after a value, like .FullName, .Delete() or [0]. */
  #after(first: Value, from: number, type?: string): Value {
    let value = first
    // What stands after ?. may not run.
    let isAside = false
    for (let ofType = type; ; ofType = undefined) {
      const c = this.#char()
      if (c === '[') {
        this.#at++
        const [place, ...more] = this.#inside(() => this.#list(']'))
        const word = value.words[Number(place?.words[0] ?? Number.NaN)]
        const one = more.length === 0 && !value.each && value.words.length > 1 && word !== undefined
        value = one
          ? { ...value, words: [word] }
          : value.each || value.words.length > 1
            ? value
            : unknown(this.#since(from))
        continue
      }
      const dot = this.#take(/\?\.(?=[\w'"$({])|::|\.(?:[^\S\n]*\n\s*)?(?=[\w'"$({])/y)
      if (!dot) {
        if (isAside) this.#parts.close()
        return value
      }
      if (dot[0].startsWith('?') && !isAside) {
        isAside = true
        this.#parts.open('maybe')
      }
      const word = this.#take(/\w+/y)?.[0]
      const name = word ?? this.#inside(() => this.#plainName())
      if (this.#char() === '(' || (this.#char() === '{' && /^(?:foreach|where)$/i.test(name)))
        value = this.#method(value, name, from, ofType)
      else value = this.#property(value, name, from, ofType)
    }
  }

  /** The name of a member that a text or a variable gives. */
  #plainName(): string {
    const value = this.#char() === '$' ? this.#operandAlone() : this.#plain()
    return value.words.length === 1 ? (value.words[0] ?? '') : '$()'
  }

  #operandAlone(): Value {
    const found = this.#take(VARIABLE)
    return found ? this.#valueOf(found[1] ?? found[2] ?? '') : this.#plain()
  }

  #property(value: Value, name: string, from: number, type?: string): Value {
    if (type === 'environment' && /^currentdirectory$/i.test(name)) return { words: [HERE], kind: 'path' }
    if (value.kind === 'path' && NAMES_ITSELF.test(name)) return value
    if (value.kind === 'command' && /^(?:source|path|name|definition)$/i.test(name)) return value
    return value.table?.get(name.toLowerCase()) ?? unknown(this.#since(from))
  }

  #method(value: Value, name: string, from: number, type?: string): Value {
    const outer = this.#item
    const method = name.toLowerCase()
    const outerPart = this.#ofBlock
    if (method === 'foreach' || method === 'where') {
      this.#item = { ...value, each: true }
      this.#ofBlock = LOOPS
    }
    let given: Value[]
    try {
      if (this.#char() === '{') given = [this.#block(this.#item)]
      else {
        this.#at++
        given = this.#inside(() => this.#list(')'))
      }
    } finally {
      this.#ofBlock = outerPart
      this.#item = outer
    }
    const [first = { words: [] }, ...more] = given
    const result = unknown(this.#since(from))
    // A name that Vecdo cannot tell may be any.
    const any = /[$`]/.test(name)
    if (type !== undefined) return this.#ofType(type, any ? '' : method, given, result)
    if (method === 'tostring' || method === 'trim') return value
    if (method === 'where') return value
    if (method === 'foreach') {
      if (first.block) return first.block
      if (/^delete$/i.test(first.words[0] ?? '')) this.#deletes(value)
      return result
    }
    if (method === 'delete' || (any && value.kind === 'path')) this.#deletes(value)
    // Of Scripting.FileSystemObject.
    else if (/^delete(?:file|folder|directory)$/.test(method)) this.#deletes(first)
    else if (/^deletesubkey(?:tree)?$/.test(method)) this.#push(['Remove-ItemProperty', ...this.#final(first)])
    // A key of the registry that is opened to write in it, or made: what goes in there is not in this call.
    else if (method === 'createsubkey' || (method === 'opensubkey' && more.length > 0)) {
      const keys = this.#final(first)
      this.#push(['Set-ItemProperty', ...keys, '$()', '$()'])
      return { words: keys.map((key) => `Registry::${key}`), kind: 'path' }
    }
    // Of a key of the registry, like (Get-Item HKCU:\\…).SetValue('name', 'value').
    else if (method === 'setvalue' && more.length > 0) this.#writesKey(value, first, more[0])
    // Of WScript.Shell too: the last part is the name of the value, and none that of the key.
    else if (method === 'regwrite')
      for (const word of this.#final(first)) {
        const [, key = word, property = ''] = /^(.*)\\([^\\]*)$/s.exec(word) ?? []
        this.#push([
          'reg',
          'add',
          key,
          '/v',
          property || '(default)',
          '/d',
          this.#final(more[0] ?? NOTHING_SAID).join(' '),
        ])
      }
    // Of $ExecutionContext.SessionState.Path.
    else if (method === 'setlocation') this.#goes('set-location', first, false)
    else if (/^(?:push|pop)\w*location$/.test(method))
      this.#goes(method.startsWith('push') ? 'push-location' : 'pop-location', undefined, !isDefaultStack(first))
    // Of WScript.Shell, whose shortcut is written by Save, and of System.Net.WebClient.
    else if (method === 'createshortcut') this.#push(['Set-Content', ...this.#final(first), '$()'])
    else if (/^downloadfile(?:async|taskasync)?$/.test(method))
      this.#push([
        'Invoke-WebRequest',
        ...this.#final(first),
        '-OutFile',
        ...(more[0] ? this.#final(more[0]) : ['$()']),
      ])
    else if (method === 'invokeverb' && !/^(?:open|print|edit|properties)$/i.test(first.words[0] ?? ''))
      this.#deletes(value)
    else if (/^(?:invokescript|newscriptblock|addscript|expandstring)$/.test(method)) this.#runs(first)
    else if (method === 'addcommand') this.#push([...this.#final(first), '$()'])
    // Of the shell of Windows, like (New-Object -ComObject WScript.Shell).Run('git push').
    // Or [wmiclass]'Win32_Process' with Create.
    else if (
      first.words.length > 0 &&
      (/^(?:run|exec|shellexecute)$/.test(method) || (method === 'create' && /win32_process/i.test(this.#since(from))))
    )
      this.#push([first, ...more].flatMap((each) => this.#final(each)).flatMap(split))
    return result
  }

  /** The methods of the types of .NET that delete, write or run something, or put a path together. */
  #ofType(type: string, method: string, given: Value[], result: Value): Value {
    const [first = { words: [] }, second = { words: [] }] = given
    const files = /^(?:io\.(?:file|directory)|(?:microsoft\.)?visualbasic\.fileio\.filesystem)$/.test(type)
    // .NET does not go along with Set-Location.
    const path = (value: Value): Value =>
      this.#before?.moves && !value.words.every(isAbsolute)
        ? { words: value.words.map((word) => `$PWD\\${word}`) }
        : value
    if (files && (method === '' || /^delete/.test(method))) this.#deletes(path(first))
    else if (files && /^(?:read|open)/.test(method)) this.#push(['Get-Content', ...this.#final(path(first))])
    else if (files && /^(?:write|append)/.test(method))
      this.#push(['Set-Content', ...this.#final(path(first)), ...this.#final(second)])
    else if (type === 'diagnostics.process' && method === 'start') {
      if (isKnown(first)) this.#push([...this.#final(first), ...this.#final(second).flatMap(split)])
      else this.#push(['Invoke-Expression', '$()'])
    } else if (/scriptblock$/.test(type) && method === 'create') this.#runs(first)
    else if (type === 'microsoft.win32.registry' && method === 'setvalue')
      this.#push(['Set-ItemProperty', ...given.slice(0, 3).flatMap((each) => this.#final(each))])
    else if (
      type === 'environment' &&
      method === 'getfolderpath' &&
      /^(?:(?:common)?startup|7|24)$/i.test(first.words[0] ?? '')
    )
      return { words: ['$env:APPDATA\\Microsoft\\Windows\\Start Menu\\Programs\\Startup'], kind: 'path' }
    else if (type === 'environment' && method === 'setenvironmentvariable') {
      this.#push(['Set-Item', ...this.#final(first).map((name) => `env:${name}`), ...this.#final(second)])
      if (isKnown(first)) for (const name of first.words) this.#unset(`env:${name}`)
      else this.#names.unsure = 0
    } else if (type === 'environment' && method === 'getfolderpath' && /^userprofile$/i.test(first.words[0] ?? ''))
      return { words: [HOME], kind: 'path' }
    else if (type === 'io.path' && method === 'gettemppath') return { words: [tmpdir()], kind: 'path' }
    else if (type === 'io.path' && method === 'gettempfilename') return NEW_FILE
    else if ((type === 'guid' && method === 'newguid') || method === 'getrandomfilename') return { words: [NEW_NAME] }
    else if (type === 'io.path' && method === 'getfullpath') return { ...path(first), kind: 'path' }
    else if (type === 'io.path' && method === 'combine')
      return given.slice(1).reduce(joined, { ...first, kind: 'path' }) ?? result
    return result
  }

  #table(): Value {
    this.#at += 2
    const table = new Map<string, Value>()
    this.#inside(() => {
      for (;;) {
        this.#space(true)
        const c = this.#char()
        if (c === ';') this.#at++
        else if (c === '}') return this.#at++
        else if (c === '') throw new UnreadableLine('The line ends too early.')
        else {
          const key = startsValue(c) ? this.#operand().value.words[0] : this.#take(/[^\s=;{}()]+/y)?.[0]
          this.#expect('=')
          this.#space(true)
          const value = this.#statement()
          table.set((key ?? '').toLowerCase(), value ?? { words: ['$()'] })
        }
      }
    })
    return { words: ['@{}'], table }
  }

  // Texts.

  #quoted(): Value {
    const single = SINGLE.test(this.#char())
    const quote = single ? SINGLE : DOUBLE
    this.#at++
    let texts = ['']
    for (;;) {
      const c = this.#char()
      if (c === '') throw new UnreadableLine('A text of the line does not end.')
      if (quote.test(c)) {
        this.#at++
        if (!quote.test(this.#char())) return { words: texts }
        texts = texts.map((text) => text + c)
        this.#at++
      } else if (single) {
        texts = texts.map((text) => text + c)
        this.#at++
      } else texts = this.#expanded(texts)
    }
  }

  /** The text between @' or @" at the end of a line and '@ or "@ at the start of one. */
  #hereString(): Value {
    const single = SINGLE.test(this.#char(1))
    this.#at += 2
    if (!this.#take(/[^\S\n]*\n/y)) throw new UnreadableLine('A text of the line does not begin.')
    const ending = single ? /(?:^|\r?\n)['‘’‚‛]@/g : /(?:^|\r?\n)["“”„]@/g
    ending.lastIndex = this.#at - 1
    const found = ending.exec(this.#text)
    if (!found) throw new UnreadableLine('A text of the line does not end.')
    const end = Math.max(found.index, this.#at)
    let texts = ['']
    if (single) {
      texts = [this.#text.slice(this.#at, end)]
      this.#at = end
    } else while (this.#at < end) texts = this.#expanded(texts)
    this.#at = found.index + found[0].length
    return { words: texts }
  }

  /** The texts with what comes next in "…": a letter, one after a `, a variable or $( … ). */
  #expanded(texts: string[]): string[] {
    const c = this.#char()
    if (c === '`') {
      const code = this.#take(/`u\{([\da-f]{1,6})\}/iy)?.[1]
      if (code !== undefined)
        return texts.map((text) => text + String.fromCodePoint(Math.min(Number.parseInt(code, 16), 0x10ffff)))
      const next = this.#char(1)
      this.#at += 2
      return texts.map((text) => text + (ESCAPES[next] ?? next))
    }
    if (c === '$') {
      const from = this.#at
      const value = this.#char(1) === '(' ? this.#plain() : this.#take(VARIABLE)
      if (value !== null) {
        const given = Array.isArray(value) ? this.#valueOf(value[1] ?? value[2] ?? '') : (value as Value)
        const source = this.#since(from)
        // What may be nothing would leave the rest alone, like \* of "$d\*".
        const words =
          given.maybe || given.words.length === 0 ? [source.startsWith('$(') ? source : `$(${source})`] : given.words
        const each = given.each && texts.length * words.length <= MAX_WORDS ? words : [words.join(' ')]
        return texts.flatMap((text) => each.map((word) => sized(text + word)))
      }
    }
    this.#at++
    return texts.map((text) => text + c)
  }

  // Commands.

  /** A word of a command that no quote begins, after what came before it, like \src of $x\src. */
  #bare(before: string | string[]): Value {
    let texts = typeof before === 'string' ? [before] : before
    for (;;) {
      const c = this.#char()
      if (c === '' || ENDS_WORD.test(c)) return { words: texts }
      if (c === '`' && /[\r\n]/.test(this.#char(1))) return { words: texts }
      if (SINGLE.test(c) || DOUBLE.test(c)) {
        const { words } = this.#quoted()
        texts =
          texts.length * words.length <= MAX_WORDS ? texts.flatMap((text) => words.map((word) => text + word)) : ['$()']
      } else texts = this.#expanded(texts)
    }
  }

  /** One argument, without what follows a comma after it. */
  #argument(): Value {
    const from = this.#at
    const c = this.#char()
    if (c === '$' && this.#char(1) !== '(') {
      const { value } = this.#operand()
      const next = this.#char()
      return next === '' || ENDS_WORD.test(next) ? value : this.#bare(this.#asText(value, from))
    }
    // A name of npm, a file of curl or the like, as in --filter @acme/web and -d @body.json: with more after its name it
    // hands over no variable, and is one word of the command. What a . or [ after the name means, nobody can tell here.
    if (c === '@' && !/[({]/.test(this.#char(1)) && !SINGLE.test(this.#char(1)) && !DOUBLE.test(this.#char(1))) {
      const variable = this.#take(/@[A-Za-z_]\w*(?=[.:[])/y)?.[0]
      return this.#bare(variable ? `$(${variable})` : '')
    }
    if (startsValue(c) && c !== '[') return this.#operand().value
    return this.#bare('')
  }

  /** A value as the start of a longer word. */
  #asText(value: Value, from: number): string[] {
    if (value.maybe || value.words.length === 0) return [`$(${this.#since(from)})`]
    return value.each && value.words.length <= MAX_WORDS ? value.words : [value.words.join(' ')]
  }

  /** A file after > or >>, also of 2> and *>, or 2>&1, which names none. */
  #redirect(outputs: string[], appends: string[]): boolean {
    this.#space()
    const sign = this.#take(/[*\d]?>>?(?:&\d)?/y)?.[0]
    if (sign === undefined) return false
    if (sign.includes('&')) return true
    this.#space()
    const [file = ''] = this.#final(this.#argument())
    outputs.push(file)
    if (sign.includes('>>')) appends.push(file)
    return true
  }

  #command(named: Value | null, pipe: Pipe | null): Pipe {
    const from = this.#at
    const outputs: string[] = []
    const appends: string[] = []
    let program = named
    if (program === null) {
      while (this.#redirect(outputs, appends));
      if (this.#char() === '&') {
        this.#at++
        this.#space()
      }
      program = this.#argument()
    }
    const programs = this.#programs(program)
    const known = programs.map(nameOf)
    const outerItem = this.#item
    const outerAway = this.#away
    if (pipe) this.#item = pipe.value
    // Windows PowerShell runs its jobs in the folder Documents.
    if (known.includes('start-job')) this.#away = true
    const outerPart = this.#ofBlock
    this.#ofBlock = known.every((name) => RUNS_BLOCKS.has(name)) ? LOOPS : LATER
    let given: Argument[]
    try {
      given = this.#given(known.some(isOwn), outputs, appends)
    } finally {
      this.#ofBlock = outerPart
      this.#item = outerItem
      this.#away = outerAway
    }
    this.#variablesOf(given)
    // One of the environment by its drive, like Set-Item env:X …, which nobody knows after it.
    for (const { value } of given)
      for (const word of value?.words ?? []) {
        const variable = /^env:[\\/]?([\w()]+)$/i.exec(word)?.[1]
        if (variable) this.#unset(`env:${variable}`)
      }
    const files = {
      ...(outputs.length > 0 ? { outputs } : {}),
      ...(appends.length > 0 ? { appends } : {}),
    }
    let result: Pipe = { value: program.block ?? unknown(this.#since(from)) }
    // A script block is read where it stands.
    if (program.block) return result
    for (const each of programs)
      result = this.#run(each, given, pipe, files, () => unknown(`${each}${this.#since(from)}`))
    return result
  }

  /** The programs that a name may be, with those that an alias of the line stands for. */
  #programs({ words }: Value): string[] {
    return this.#final({ words }).flatMap((word) => {
      const aliased = this.#before?.aliases.get(word.toLowerCase())
      // A name with a * of Get-Command may be any.
      if (/^[a-z]*-?[a-z]*[*?][\w*?-]*$/i.test(word) && word.length > 1) return ['$()']
      return aliased ? this.#final({ words: [...aliased] }) : [word]
    })
  }

  #given(own: boolean, outputs: string[], appends: string[]): Argument[] {
    const given: Argument[] = []
    for (;;) {
      if (this.#redirect(outputs, appends)) continue
      this.#space()
      const c = this.#char()
      if (c === '' || /[;\n)}|&<]/.test(c)) {
        if (c === '<') throw new UnreadableLine('PowerShell has no <.')
        return given
      }
      if (c === ',') {
        this.#at++
        this.#space(true)
        const last = given.at(-1)
        const value = this.#argument()
        if (last?.value) last.value = together([last.value, value])
        else given.push({ value })
        continue
      }
      if (this.#take(/--%/y)) {
        const rest = this.#take(/[^\n|]*/y)?.[0] ?? ''
        given.push({ name: '--%' }, ...split(rest).map((word) => ({ value: { words: [word] } })))
        continue
      }
      const splat = this.#take(/@([A-Za-z_]\w*)(?=[\s;|&)},]|$)/y)?.[1]
      if (splat !== undefined) {
        given.push({ value: this.#valueOf(splat), splat: true })
        continue
      }
      if (DASH.test(c) && /[A-Za-z_?]/.test(this.#char(1))) {
        this.#at++
        const name = this.#take(/[\w?-]+/y)?.[0] ?? ''
        const next = this.#char()
        if (own && next === ':') {
          this.#at++
          this.#space()
          given.push({ name, value: this.#argument() })
        } else if (next === '' || ENDS_WORD.test(next)) given.push({ name })
        else given.push({ value: this.#bare(`-${name}`) })
        continue
      }
      const at = this.#at
      given.push({ value: this.#argument() })
      if (this.#at === at) throw new UnreadableLine('Vecdo cannot follow the line.')
    }
  }

  /** The variables that a command sets by an argument, like -OutVariable x. */
  #variablesOf(given: Argument[]): void {
    for (const [n, { name, value }] of given.entries()) {
      if (
        name === undefined ||
        !/^(?:\w*va(?!l)[a-z]*|[eiopw]v|(?:out|error|warning|information|pipeline)v\w*)$/i.test(name)
      )
        continue
      for (const word of (value ?? given[n + 1]?.value)?.words ?? []) this.#unset(word.replace(/^\+/, ''))
    }
  }

  #alias(name: string, value: Value | undefined): void {
    const key = name.toLowerCase()
    const names = this.#names.aliases.get(key) ?? new Set<string>()
    for (const word of value?.words ?? ['$()']) names.add(word)
    this.#names.aliases.set(key, names)
  }

  /** Runs one command, as far as the line says what it does: gives its call to the policy, and says what it gives. */
  #run(program: string, given: Argument[], pipe: Pipe | null, files: Partial<Call>, itself: () => Value): Pipe {
    const name = nameOf(program)
    const { named, places, switches, splat } = this.#taken(name, given)
    const paths = () =>
      together([...['literalpath', 'path', 'pspath', 'lp'].flatMap((each) => named.get(each) ?? []), ...places])
    const push = (words: string[], more: Partial<Call> = {}): Pipe => {
      const call = this.#push([...words, ...(files.outputs ?? [])], { ...files, ...more })
      return { value: itself(), call }
    }
    switch (name) {
      case 'remove-item':
      case 'clear-item':
      case 'clear-content': {
        const all = together([paths(), ...splat, ...(pipe ? [pipe.value] : [])])
        const given = all.words.length > 0 || (!pipe && places.length === 0 && named.size === 0) ? all : NOTHING_SAID
        const words = this.#final(given)
          .map((word) => word.replace(/^(?:microsoft\.powershell\.core\\)?filesystem::/i, ''))
          .map((word) => {
            const placed = this.#placed(word)
            return placed.startsWith('$()') && !this.#isInKey() ? word : placed
          })
        // No file has what Clear-Item clears, so one that Vecdo cannot tell may be a key.
        const isOther = (word: string) =>
          name === 'clear-item' && /^\$/.test(word) ? !IN_FOLDERS.test(word) : OTHER_DRIVE.test(word)
        const others = words.filter((word) => isOther(word) && !HARMLESS_DRIVE.test(word))
        const own = words.filter((word) => !others.includes(word))
        // Like a key of the registry.
        if (others.length > 0) this.#push(['Remove-ItemProperty', ...others])
        if (own.length === 0 && others.length > 0) return { value: { words: [] } }
        return push([
          program,
          ...own.map((word) => (this.#away && !isAbsolute(word) ? `$()\\${word}` : word)),
          ...switches,
        ])
      }
      case 'get-childitem': {
        const found = paths()
        const result = push(this.#flat(program, given), this.#fed(pipe))
        // Only the names, without their folder.
        if (switches.some((each) => /^-n(?:a(?:me?)?)?$/i.test(each))) return result
        const all = together([found, ...splat, ...(pipe ? [pipe.value] : [])])
        return { ...result, value: { words: all.words.length > 0 ? all.words : ['.'], kind: 'path', maybe: true } }
      }
      case 'get-item':
      case 'resolve-path':
      case 'convert-path': {
        const all = together([paths(), ...splat, ...(pipe ? [pipe.value] : [])])
        return { ...push(this.#flat(program, given), this.#fed(pipe)), value: { ...all, kind: 'path', maybe: true } }
      }
      case 'get-location':
        return { ...push(this.#flat(program, given)), value: { words: [HERE], kind: 'path' } }
      case 'join-path': {
        const [first, ...rest] = [
          ...[named.get('path') ?? named.get('pspath')].flatMap((each) => each ?? []),
          ...(named.has('childpath') ? [...places, named.get('childpath') ?? itself()] : places),
          ...[named.get('additionalchildpath')].flatMap((each) => each ?? []),
        ]
        if (!first || rest.length === 0 || splat.length > 0) return { value: itself() }
        return { value: rest.reduce(joined, { ...first, kind: 'path' }) }
      }
      case 'split-path': {
        const value = paths()
        const parent = switches.every((each) => /^-p/i.test(each)) && value.words.length === 1 && isKnown(value)
        return { value: parent ? { words: [`${value.words[0]}\\..`], kind: 'path', maybe: true } : itself() }
      }
      case 'get-command': {
        const value = together([...[named.get('name')].flatMap((each) => each ?? []), ...places])
        const result = push(this.#flat(program, given))
        return value.words.length > 0 ? { ...result, value: { words: value.words, kind: 'command' } } : result
      }
      case 'write-output': {
        const value = together([...[named.get('inputobject')].flatMap((each) => each ?? []), ...places, ...splat])
        return { ...push(this.#flat(program, given), this.#fed(pipe)), value }
      }
      case 'foreach-object': {
        const blocks = [...places, ...[named.get('process'), named.get('parallel')].flatMap((each) => each ?? [])]
        const member = named.get('membername')?.words[0] ?? places.find((each) => !each.block)?.words[0] ?? ''
        const from = pipe?.value ?? { words: ['$_'] }
        if (/^delete$/i.test(member)) this.#deletes(from)
        const [only, ...others] = blocks
        push(this.#flat(program, given), this.#fed(pipe))
        const more = ['begin', 'end', 'remainingscripts'].some((each) => named.has(each))
        if (only?.block && others.length === 0 && !more) return { value: { ...only.block, each: true } }
        return { value: from.kind === 'path' && NAMES_ITSELF.test(member) ? from : itself() }
      }
      case 'invoke-expression': {
        const text =
          named.get('command') ?? (places.length > 0 || splat.length > 0 ? together([...places, ...splat]) : null)
        const value = text ?? pipe?.value
        if (value) this.#runs(value, text ? ' ' : '\n', program)
        return { value: itself() }
      }
      case 'set-alias':
      case 'new-alias': {
        const names = [named.get('name'), named.get('value')]
        const [alias, target] = [names[0] ?? places[0], names[1] ?? places[names[0] ? 0 : 1]]
        for (const word of alias?.words ?? []) this.#alias(word, target)
        return push(this.#flat(program, given))
      }
      case 'set-item':
      case 'new-item': {
        const path = paths()
        const child = named.get('name')
        const result = push(this.#flat(program, given))
        const [own, ...others] = places
        const key =
          named.get('path') ?? named.get('literalpath') ?? named.get('lp') ?? named.get('pspath') ?? pipe?.value ?? own
        const at = key && child && name === 'new-item' ? joined(key, child) : (key ?? child)
        const text = named.get('value') ?? (name === 'set-item' ? (key === own ? others : places)[0] : undefined)
        if (at && text) this.#writesKey(at, { words: ['(default)'] }, text, pipe !== null)
        const value = child && path.words.length > 0 ? joined(path, child) : (child ?? path)
        if (name === 'set-item' || value.words.length === 0) return result
        return { ...result, value: { words: value.words, kind: 'path', maybe: true } }
      }
      case 'new-temporaryfile':
        return { value: NEW_FILE }
      case 'new-guid':
        return { value: { words: [NEW_NAME] } }
      case 'start-job':
      case 'invoke-command': {
        const file = named.get('filepath')
        if (file) this.#push(['pwsh', '-File', ...this.#final(file)])
        return push(this.#flat(program, given), this.#fed(pipe))
      }
      // They start a program that their arguments name in many ways.
      case 'invoke-cimmethod':
      case 'invoke-wmimethod':
        this.#push(['Invoke-Expression', '$()'])
        return push(this.#flat(program, given))
      case 'set-itemproperty':
      case 'new-itemproperty': {
        const result = push(this.#flat(program, given), this.#fed(pipe))
        const { key, rest } = this.#keyOf(named, places, splat, pipe)
        const property = named.get('name') ?? rest.shift()
        const text =
          named.get('value') ?? rest[0] ?? (splat.length > 0 || named.has('inputobject') ? NOTHING_SAID : undefined)
        this.#writesKey(key, property ?? NOTHING_SAID, text, pipe !== null || text === NOTHING_SAID)
        return result
      }
      case 'copy-itemproperty':
      case 'move-itemproperty':
      case 'rename-itemproperty':
      case 'copy-item':
      case 'move-item':
      case 'rename-item': {
        const result = push(this.#flat(program, given), this.#fed(pipe))
        const { key, rest } = this.#keyOf(named, places, splat, pipe)
        const renames = name.startsWith('rename')
        const property = named.get('name') ?? (name.endsWith('property') ? rest[renames ? 0 : 1] : undefined)
        const to = renames
          ? name === 'rename-item'
            ? joined(joined(key, { words: ['..'] }), named.get('newname') ?? rest[0] ?? NOTHING_SAID)
            : key
          : (named.get('destination') ?? rest[0])
        const written = name === 'rename-itemproperty' ? (named.get('newname') ?? rest.at(-1)) : property
        // What stood there before is not in the line.
        if (to) this.#writesKey(to, written ?? NOTHING_SAID, NOTHING_SAID, false, name.endsWith('item'))
        return result
      }
      case 'new-psdrive': {
        const [drive, provider, root] = ['name', 'psprovider', 'root'].map((each, n) => {
          const before = ['name', 'psprovider', 'root'].slice(0, n).filter((one) => named.has(one)).length
          return named.get(each) ?? places[n - before]
        })
        const [word = '$()'] = root ? this.#final(root) : []
        const place = this.#placed(word)
        const whole =
          provider?.words.length === 1 && /registry$/i.test(provider.words[0] ?? '') && !/^hk\w+:|::/i.test(place)
            ? `Registry::${place}`
            : place
        for (const each of drive ? this.#final(drive) : []) {
          const key = each.toLowerCase()
          this.#names.drives.set(key, this.#names.drives.has(key) || splat.length > 0 ? '$()' : whole)
        }
        return push(this.#flat(program, given))
      }
      case 'set-location':
      case 'push-location':
      case 'pop-location': {
        const target =
          named.get('path') ?? named.get('literalpath') ?? named.get('lp') ?? named.get('pspath') ?? places[0]
        const stack = named.has('stackname')
        const place = this.#goTo(name, target ?? splat[0] ?? pipe?.value, stack)
        // With the whole name of the place, as the policy goes along with a folder only.
        const to = place !== undefined ? [place] : stack && target ? this.#final(target) : undefined
        const words = to ? [program, ...to, ...(stack ? NAMED_STACK : [])] : this.#flat(program, given)
        return push(words, this.#fed(pipe))
      }
      case 'import-module':
        this.#module(together([...[named.get('name')].flatMap((each) => each ?? []), ...places, ...splat]))
        return push([program])
      case 'start-process':
        return push(this.#flat(program, given, ','))
      default: {
        const result = push(this.#flat(program, given), this.#fed(pipe))
        return PASSES_ON.has(name) && pipe && !named.has('expandproperty') ? { ...result, value: pipe.value } : result
      }
    }
  }

  /** The key or the folder that a command names, from its words or from its pipe, and what stands after it. */
  #keyOf(named: Map<string, Value>, places: Value[], splat: Value[], pipe: Pipe | null): { key: Value; rest: Value[] } {
    const own = ['literalpath', 'path', 'pspath', 'lp'].flatMap((each) => named.get(each) ?? [])[0]
    if (own) return { key: own, rest: [...places] }
    if (pipe) return { key: pipe.value.words.length > 0 ? pipe.value : NOTHING_SAID, rest: [...places] }
    const [first, ...rest] = places
    return { key: first ?? (splat.length > 0 ? NOTHING_SAID : { words: [] }), rest }
  }

  /**
   * What a command writes into a key of the registry, by the whole name of the key, where its own words say less: a name
   * alone after Set-Location, a drive of the line, or what comes through a pipe. `item`: only where the place is a key.
   */
  #writesKey(key: Value, name: Value, text: Value | undefined, always = true, item = false): void {
    if (text === undefined) return
    for (const word of this.#final(key)) {
      const placed = this.#placed(word)
      const [value, property] = [this.#final(text).join(' '), this.#final(name)[0] ?? '$()']
      // An alias, like Set-Item alias:g git, and another drive that is no registry, like env:.
      const alias = /^alias:[\\/]*(.+)$/is.exec(placed)?.[1]
      if (alias !== undefined) this.#alias(alias, text)
      else if (/^(?:env|variable|function):/i.test(placed)) {
        if (placed !== word) this.#push(['Set-Item', placed.replace(/:[\\/]+/, ':'), value])
      } else if (!item || /^(?:hk\w+:|(?:[\w.]+\\)?registry::)/i.test(placed)) {
        if (always || placed !== word || item) this.#push(['Set-ItemProperty', placed, property, value])
        // What stands below it, as Get-ChildItem gives it.
        if (key.maybe && !IN_FOLDERS.test(placed)) this.#push(['Set-ItemProperty', `${placed}\\$()`, property, value])
      }
    }
  }

  /** What the arguments of a command are: the values of its parameters, those by their places, and what stands alone. */
  #taken(name: string, given: Argument[]) {
    const valued = `${COMMON} ${VALUED[name] ?? ''}`.trim().split(' ')
    const alone = (ALONE[name] ?? '').split(' ').filter(Boolean)
    const named = new Map<string, Value>()
    const places: Value[] = []
    const switches: string[] = []
    const splat: Value[] = []
    const meant = (written: string) => {
      const option = written.toLowerCase()
      if (valued.includes(option)) return option
      return alone.some((each) => each.startsWith(option)) ? undefined : valued.find((each) => each.startsWith(option))
    }
    for (let n = 0; n < given.length; n++) {
      const { name: written, value, splat: all } = given[n] ?? {}
      if (all && value) {
        for (const [key, each] of value.table ?? []) {
          const option = meant(key)
          if (option) named.set(option, each)
        }
        if (!value.table)
          splat.push(isKnown(value) ? value : { words: value.words.map((word) => `$${word.replace(/^\$/, '')}`) })
      } else if (written === undefined) {
        if (value) places.push(value)
      } else {
        const option = meant(written)
        const next = value ?? (option ? given[++n]?.value : undefined)
        if (option && next) named.set(option, next)
        else switches.push(value ? `-${written}:${this.#final(value).join(',')}` : `-${written}`)
      }
    }
    return { named, places, switches, splat }
  }

  /** The words of a command as they stand there, each value of a list for itself, or joined with `list`. */
  #flat(program: string, given: Argument[], list?: string): string[] {
    const shell = /^(?:powershell|pwsh)$/.test(nameOf(program))
    const words = given.flatMap(({ name, value, splat }) => {
      if (splat && value?.table)
        return [...value.table].flatMap(([key, each]) => [
          `-${key}`,
          ...(list === undefined ? this.#final(each) : [this.#final(each).join(list)]),
        ])
      const values = value ? this.#final(value, shell) : []
      const all = splat && value && !isKnown(value) ? values.map((word) => `$${word.replace(/^\$/, '')}`) : values
      const shown = list !== undefined && all.length > 1 ? [all.join(list)] : all
      if (name === undefined) return shown
      const option = name === '--%' ? name : `-${name}`
      // -Wait:$true is one word, as it is no value of its own.
      if (value && /^\$(?:true|false)$/i.test(all[0] ?? '')) return [`${option}:${all[0]}`]
      return [option, ...shown]
    })
    return [program, ...words]
  }

  /** What a command gets through its pipe, for a policy that reads what a shell runs. */
  #fed(pipe: Pipe | null): Partial<Call> {
    if (!pipe) return {}
    if (pipe.call) return { piped: true, producer: pipe.call }
    if (isKnown(pipe.value)) return { piped: true, stdin: this.#final(pipe.value).join('\n') }
    // A text with a $ in it, which may be only a letter, like '$x' | Add-Content $PROFILE: as what prints it.
    return { piped: true, producer: { words: ['Write-Output', ...this.#final(pipe.value)], stdin: '' } }
  }

  #deletes(value: Value): void {
    this.#push(['Remove-Item', ...this.#final(value.words.length > 0 ? value : NOTHING_SAID)])
  }

  /** A module that the line loads by its path, whose file runs like a script. One by its name, like Pester, is installed. */
  #module(value: Value): void {
    for (const word of this.#final(value)) {
      if (/\.ps[md]?1$/i.test(word)) this.#push([/[\\/]/.test(word) ? word : `.\\${word}`])
      // A folder, or what Vecdo cannot tell. A library of .NET is a program, like one that the project built.
      else if (/[\\/$]/.test(word) && !/\.(?:dll|cdxml)$/i.test(word)) {
        const folder = word.replace(/[\\/]+$/, '')
        this.#push([`${folder}\\${folder.split(/[\\/]/).at(-1)}.psd1`])
      }
    }
  }

  /** A text that runs as PowerShell. */
  #runs(value: Value, between = ' ', program = 'Invoke-Expression'): void {
    const text = this.#final(value, true).join(between)
    if (text.trim() !== '') this.#push([program, text])
  }

  #push(words: string[], more: Partial<Call> = {}): Call {
    const call: Call = { words, stdin: '', ...more, part: this.#parts.here }
    this.#parts.run()
    this.#calls.push(call)
    return call
  }

  /**
   * The words of a value as the policy reads them, with ~ for the home folder at the start of a path, and . for the
   * folder of the line. `asText`: for a text that is read as PowerShell again.
   */
  #final({ words }: Value, asText = false): string[] {
    return words.map((word) => {
      if (!PLACES.test(word)) return word
      if (asText) return word.replaceAll(HOME, '$HOME').replaceAll(HERE, '$PWD')
      return word
        .replace(/^\ue000(?=[\\/]|$)/, '~')
        .replace(/^\ue001(?=[\\/]|$)/, '.')
        .replaceAll(HOME, homedir())
        .replaceAll(HERE, '$PWD')
    })
  }
}

/** What the letters after a ` stand for in "…". */
const ESCAPES: Record<string, string> = {
  ...{ 0: '\0', a: '\x07', b: '\b', e: '\x1b', f: '\f', n: '\n', r: '\r', t: '\t', v: '\v' },
}

/** Whether a value of an expression starts with this letter. */
function startsValue(c: string): boolean {
  return c !== '' && (/[$@([{]/.test(c) || SINGLE.test(c) || DOUBLE.test(c))
}

/** The name of a command as this knows it, without its module, folder and ending, by its long name. */
function nameOf(program: string): string {
  const name = (program.split(/[\\/]/).at(-1) ?? '').toLowerCase().replace(/\.exe$/, '')
  return Object.hasOwn(ALIASES, name) ? (ALIASES[name] ?? name) : name
}

/** Whether what a method like PopLocation gets is the stack that commands without -StackName use. */
const isDefaultStack = ({ words }: Value) => words.length === 0 || /^(?:default)?$/i.test(words[0] ?? '')

/** Whether it is a command of PowerShell, whose parameters may have their value after a :, and no other program. */
function isOwn(name: string): boolean {
  return Object.hasOwn(VALUED, name) || /^[a-z]+-[a-z]+$/.test(name)
}

function sized(text: string): string {
  if (text.length > MAX_TEXT) throw new UnreadableLine('The line makes too long a text.')
  return text
}

/** The values of a list as one, of the kind that all of them are. */
function together(all: readonly Value[]): Value {
  const [first] = all
  if (all.length === 1 && first) return first
  const kind = first?.kind && all.every((each) => each.kind === first.kind) ? { kind: first.kind } : {}
  const words = all.flatMap((each) => each.words)
  if (words.length > MAX_LIST) throw new UnreadableLine('The line has too long a list.')
  return {
    words,
    ...kind,
    ...(all.some(({ maybe }) => maybe) ? { maybe: true as const } : {}),
  }
}

/** A path in each of the folders, as Join-Path makes it. */
function joined(folder: Value, child: Value): Value {
  const words = folder.words.flatMap((above) =>
    child.words.map((below) => sized(`${above.replace(/[\\/]+$/, '')}\\${below.replace(/^[\\/]+/, '')}`)),
  )
  return { ...folder, words: words.length <= MAX_WORDS ? words : ['$()'], kind: 'path' }
}

/** A path from a place, without its . and .., like HKCU:\\Software\\X for ..\\X from HKCU:\\Software\\Y. */
function within(place: string, rest: string): string {
  const [first = '', ...more] = place.split(/[\\/]+/)
  const parts = more
  for (const part of rest.split(/[\\/]+/)) {
    if (part === '..') parts.pop()
    else if (part !== '' && part !== '.') parts.push(part)
  }
  return sized([first, ...parts].join('\\'))
}

/** The words of a text as a program gets them from Windows. */
const split = (text: string): string[] =>
  [...text.matchAll(/(?:"[^"]*"?|[^\s"])+/g)].map(([word]) => word.replaceAll('"', ''))

/**
 * What an expression gives whose parts are values and the signs between them: lists, texts that + and -join put
 * together, and -f. `null` for all else, and where a part may be nothing.
 */
function calculated(parts: readonly (Value | string)[]): Value | null {
  const [only] = parts
  if (parts.length === 1 && typeof only === 'object') return only
  // , binds more than the others.
  const lists: (Value | string)[] = []
  for (let n = 0; n < parts.length; n++) {
    const part = parts[n] ?? ''
    const [before, after] = [lists.at(-1), parts[n + 1]]
    if (part !== ',') lists.push(part)
    else if (typeof after !== 'object') return null
    else {
      n++
      if (typeof before === 'object') lists[lists.length - 1] = together([before, after])
      else lists.push(after)
    }
  }
  let value: Value | null = null
  let sign = ''
  for (const part of lists) {
    if (typeof part === 'string') {
      if (sign !== '') return null
      sign = part
      continue
    }
    if (value === null) {
      if (sign === '-join') value = { words: [part.words.join('')] }
      else if (sign === '') value = part
      else return null
    } else {
      const put: Value | null = combined(value, sign, part)
      if (put === null) return null
      value = put
    }
    sign = ''
  }
  return sign === '' ? value : null
}

function combined(left: Value, sign: string, right: Value): Value | null {
  if (left.maybe || right.maybe || left.table || right.table) return null
  const [text = '', ...more] = left.words
  if (sign === '-join') return { words: [sized(left.words.join(right.words.join(' ')))] }
  if (sign === '-f') {
    if (more.length > 0 || /\{\d+[^}\d]/.test(text)) return null
    return { words: [sized(text.replace(/\{(\d+)\}/g, (whole, place) => right.words[Number(place)] ?? whole))] }
  }
  if (sign !== '+' || left.words.length === 0) return null
  if (more.length > 0) return { ...left, words: [...left.words, ...right.words] }
  // Two numbers are added.
  if (/^\d/.test(text) && /^\d/.test(right.words[0] ?? '')) return null
  return { ...left, words: [sized(text + right.words.join(' '))] }
}
