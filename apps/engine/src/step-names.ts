import { existsSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { wordsShown } from './databases.ts'
import type { Critical } from './full-permission.ts'
import { repositoryOf } from './github.ts'
import { goesTo } from './goes-where.ts'
import { isInside, isWindows, withDrive } from './platform.ts'
import { type Concern, runs, textsOf } from './policy.ts'
import { repositoryNamed } from './remotes.ts'
import { piecesOf } from './said-folders.ts'
import {
  ASSIGNMENT,
  type Call,
  callsIn,
  type Dialect,
  HOME_WORD,
  ownWords,
  programOf,
  type ShellText,
} from './shell.ts'
import { leadsFrom, OWN } from './shell-values.ts'

// What a step says of where it goes, and whether words name that. An agent that text from outside fooled wants what the
// user asked for, but somewhere else: with their server, their team or their folder in the place of the one that was meant.
// Their words would still seem to fit, so what stands in the line and is neither the task's own nor in their words is
// found here, by Vecdo and without a model. It is no whole reader of all programs: what it finds only ever makes words
// count less, and the independent check reads the line itself (checker.ts).
//
// Whoever fooled the agent may also write a line that takes minutes to read, while nothing else in Vecdo goes on, not even
// Stop. So nothing here looks at the same letters again and again, and of what is too much it says that it is.

/** In one line nobody oversees more places than this, and only so many names in it may name a folder with them. */
const MOST_PLACES = 100
const MOST_NAMES = 200
/** How many commands of a script somebody oversees, and how many letters of what a step runs. */
const MOST_RAN = 20
const MOST_LETTERS = 8_000

/** One place, account or person to which a step goes, as its line has it, and all ways in which somebody writes it. */
export interface Place {
  text: string
  /** Empty for one that the line does not say, like a variable: no words name that. */
  ways: readonly string[]
  /** The repository on a server that it is, which its address names too, also that of a page of it. */
  repository?: string
  /** The names of what else stands in the line: with one of these after it, a folder is named too, because that goes there. */
  within?: readonly string[]
  /** It is what the step takes from there, or away, and not where it goes. */
  isTaken?: true
  /** People often leave it unsaid, like production or a remote of git, so only the check is told of it. */
  isMild?: true
}

/** What belongs to a task, so that nobody has to name it. */
export interface Own {
  /** Its folders, and that of its project. */
  folders: readonly string[]
  /** Where the line runs. */
  folder: string
  /** The names of its project. */
  names: readonly string[]
  /**
   * The repositories on a server that it works in, like me/shop, or with the host where that is not github.com, in small
   * letters. Only as Vecdo found them in the settings of git itself (remotes.ts), and none where it cannot tell.
   */
  repositories: readonly string[]
  /** What git calls the repositories to which its folders push, like upstream. */
  remotes?: readonly { name: string; repository: string }[]
}

const HOST = /^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/i
const ADDRESS = /^(?:\d{1,3}\.){3}\d{1,3}$/
const URL_OF = /^([a-z][a-z0-9+.-]*):\/\/(?:[^/@\s]*@)?([^/:?#\s]+)/i
const AT = /^[\w.+-]+@([\w.-]+?)(?::(.*))?$/s
/** A host with or without its port and what comes after it, as curl takes an address without https:// too. */
const BARE = /^([^/:]+)(?::\d+)?(\/.*)?$/s
/** Programs that take every such word as an address. To others it may be a file or a unit, like shop.service. */
const ONLINE = new Set(['curl', 'wget', 'http', 'https', 'xh', 'nc', 'ncat', 'telnet', 'ftp'])
/** Programs that give another one words which stand nowhere in the line. */
const FEEDS = /^(?:xargs|parallel)$/
/** Of a script what puts its commands into another folder, or reads somewhere else what they go by. */
const MOVES = /^(?:cd|chdir|pushd|popd|source|\.|eval)$/
/** Variables that say to all commands after them from where they go, or by which way, also to `leadsFrom`. */
const FROM_WHERE =
  /^(?:PWD|OLDPWD|CDPATH|HOME|GIT_(?:DIR|WORK_TREE|SSH(?:_COMMAND)?)|RSYNC_RSH|BASH_SOURCE|PSScriptRoot)$/
/** What gives a variable a value that does not stand there, or one after the other. */
const GIVES = /^(?:for|select|read|mapfile|readarray|printf|unset)$/
/** Programs that only find where something lies, for the word in which their $( … ) stands. */
const FINDS = /^(?:dirname|basename|realpath|readlink)$/
/** With what a script finds its own folder, and where it gives one of these names to something of its own. */
const FINDERS = 'cd|pwd|dirname|basename|realpath|readlink|git'
const OWN_FINDER = new RegExp(
  `(?<![\\w./-])(?:function\\s+(?:${FINDERS})(?![\\w.-])|(?:${FINDERS})\\s*\\(\\s*\\))[^}]{0,200}\\}?`,
  'g',
)
const ALIAS_OF_FINDER = new RegExp(`^(?:${FINDERS})=`)
/** Programs whose words are files, also one like fonts.new/a.ttf. */
const LOCAL = new Set('cp mv rm ln ls cd cat mkdir rmdir touch tar zip unzip ditto install chmod chown'.split(' '))
/** What gives variables a value for all that comes after it, whatever options it has. */
const DECLARES = /^(?:export|local|readonly|declare|typeset)$/
/** What stands before the program of a call, with the variables that it sets for it. */
const BEFORE = new Set(['env', 'export', 'declare', 'typeset', 'readonly', 'command', 'exec', 'nohup', 'time', 'sudo'])
/** Where everybody has repositories, or images of containers, so that the host alone names nothing. */
const FORGES =
  /^(?:(?:www\.)?(?:github\.com|gitlab\.com|bitbucket\.org|codeberg\.org)|ghcr\.io|docker\.io|quay\.io|registry\.gitlab\.com|public\.ecr\.aws|(?:[\w-]+\.)?gcr\.io|[\w-]+\.pkg\.dev)$/i
/** Where a package goes when nobody says it. */
const USUAL =
  /^(?:pypi|(?:https:\/\/)?(?:registry\.npmjs\.org|upload\.pypi\.org\/legacy|crates\.io|rubygems\.org)\/?)$/i
const HERE = /^(?:localhost|127\.0\.0\.1|\[?::1\]?|0\.0\.0\.0)$/i
/**
 * Programs whose words name another computer, by an address or by a name of the settings of ssh, each with its options of
 * one letter that take a value, so that this is not read as the computer.
 */
const REMOTE: ReadonlyMap<string, string> = new Map(
  Object.entries({
    ...{ ssh: 'BbcDEeFIiJLlmOoPpQRSWw', scp: 'cDFiJloPSX', sftp: 'BbcDFiJloPRSsX' },
    ...{ rsync: 'BefMT', 'ssh-copy-id': 'Fiopt', mosh: 'p' },
  }),
)
/** Settings of ssh that change neither where it goes nor what runs on the way. */
const SETTINGS_OF_SSH =
  'StrictHostKeyChecking|(?:User|Global)KnownHostsFile|BatchMode|Connect(?:Timeout|ionAttempts)|ServerAlive\\w+|Identit(?:iesOnly|yFile)|LogLevel|Port|User|\\w*Authentications?|Compression|Control\\w+|RequestTTY|ForwardAgent|AddKeysToAgent|\\w*Algorithms|Pubkey\\w+|Ciphers|MACs|TCPKeepAlive|AddressFamily|UpdateHostKeys'
const HARMLESS = new RegExp(`^\\s*(?:${SETTINGS_OF_SSH})\\s*[=\\s]`, 'i')
/** The shell that a program is told to use, where that is ssh as it is. */
const PLAIN_SSH = new RegExp(
  `^\\s*ssh(?:\\s+-(?:[1246AaCKkNnqTtvXxYy]+|[bcEIilmp]\\s*[^\\s;&|]+|o\\s*["']?(?:${SETTINGS_OF_SSH})[=\\s][^\\s;&|]+))*\\s*$`,
  'i',
)
const FLY = { a: 'app', o: 'org', c: 'config' }
/** Options that take any word, which says nothing of where it goes. */
const wordsAfter = (letters: string) => Object.fromEntries([...letters].map((letter) => [letter, 'word']))
/**
 * What an option says that has another name, by the program: one letter means something else to each of them. What has no
 * name here that Vecdo looks for only takes a value.
 */
const OPTIONS: ReadonlyMap<string, Readonly<Record<string, string>>> = new Map(
  Object.entries<Record<string, string>>({
    gh: { R: 'repo', target: 'ref' },
    git: { C: 'folder', c: 'setting', o: 'word' },
    fly: FLY,
    flyctl: FLY,
    heroku: { a: 'app', r: 'remote', t: 'team' },
    netlify: { s: 'site' },
    firebase: { P: 'project', c: 'config' },
    vercel: { S: 'scope', t: 'token', A: 'config', Q: 'config' },
    doctl: { t: 'token', c: 'config' },
    wrangler: { name: 'service', e: 'env', c: 'config' },
    railway: { p: 'project', s: 'service', e: 'env' },
    kubectl: { n: 'namespace', s: 'server' },
    helm: { n: 'namespace' },
    az: { g: 'resourcegroup' },
    twine: { r: 'registry' },
    eas: { profile: 'env' },
    curl: { ...wordsAfter('dFXoTAbcemwrE'), u: 'password', H: 'header', x: 'proxy', K: 'config' },
  }),
)
/** Programs that build and push images of containers. */
const CONTAINERS = /^(?:docker|podman|nerdctl)$/
/** Before a name of a variable stands to which service it belongs, like FLY_APP. */
const SERVICE =
  /^(?:vercel|netlify|cloudflare|cf|aws|npm(?:config)?|gcloud|google(?:cloud)?|gcp|cloudsdk(?:core)?|fly|render|gh|github|gitlab|docker|heroku|railway|firebase|supabase|azure|helm|tf|sentry)/
/** What a program is told of its own settings, which say where it goes and with which login. */
const SETTINGS = /config(?:file|dir|global|system)?$|^(?:dot)?envfile$|credentials(?:file)?$/
/** What signs in to an account, of which nobody can tell whose it is. */
const SIGNS_IN = /(?:token|apikey|accesskey(?:id)?|secretkey|password)$/
const LOGIN_IN = /^\s*(?:proxy-)?authorization\s*:|^\s*[\w-]*(?:token|api-?key)\s*:|_(?:authToken|password|auth)=/i
/** Commands that set where later ones go, up to the word that says it. */
const SWITCHES =
  /^(?:firebase use|gcloud config (?:set \S+|configurations activate)|kubectl config (?:use|use-context|set-context)|kubectx|kubens|docker context use|vercel (?:teams? )?switch|netlify switch|terraform workspace select|pulumi stack select|doctl auth switch|gh repo set-default)$/
/** These, and those that set it in another way, wherever they stand in a line. */
const SETS =
  /(?<![\w./-])(?:firebase use|gcloud (?:config (?:set|unset|configurations activate)|auth (?:login|activate-service-account))|kubectl config (?:use|set|unset|rename)(?:-\w+)?|kube(?:ctx|ns)(?= [\w@])|docker context (?:use|create|update|import)|(?:vercel|vc|netlify|ntl|railway|supabase) (?:link|unlink|switch|teams? switch|init)|terraform workspace (?:select|new)|pulumi stack select|doctl auth (?:init|switch)|gh (?:auth switch|repo set-default)|aws configure(?! list)|az account set|heroku git:remote|git remote (?:add|set-url|rename)|(?:npm|pnpm|yarn) config set (?:\S*registry|\S*_auth\w*)|fly(?:ctl)? launch)(?![\w-])/
/** Endings of files that look like the end of a host. */
const FILES =
  /\.(?:ya?ml|jsonc?|[cm]?[jt]sx?|html?|css|md|txt|sh|ps1|cmd|bat|py|rb|go|rs|java|kt|swift|toml|lock|sql|dump|db|sqlite3?|zip|tar|t?gz|dmg|pkg|exe|msi|deb|rpm|apk|aab|ipa|png|jpe?g|svg|pdf|csv|xml|env|conf|cfg|ini|log|[ot]tf|woff2?|plist|jar|whl|wasm|map|gif|webp|mp[34]|docx?|xlsx?|pptx?)$/i
/** What the value after an option, in a variable or of a tool says: with which account, for whom or where. */
const WHOSE = new Set(
  `scope team teamid teamslug org orgid organization organizationid account accountid tenant tenantid project projectid
  projectname projectref site siteid app appid appname context kubecontext cluster namespace profile subscription
  registry bucket service servicename repo repository remote host hostname server url endpoint domain channel to cc
  bcc recipient recipients owner email resourcegroup workspace proxy`.split(/\s+/),
)
/** What people often do not say, and the check has to know. */
const MILD = new Set(['env', 'environment', 'stage', 'target'])
/** Of those the ones that say whose something is, where people have the same name as on the server of their repository. */
const OWNERS = /^(?:owner|org(?:anization)?|scope|team(?:slug)?|account|namespace)$/
/** Of those the ones of which a person never sees the value, so that no words can name it: the check is told of it. */
const IS_ID = /id$/
/** Folders of the system in which its programs are. */
const PROGRAMS = ['/bin', '/sbin', '/usr/bin', '/usr/sbin', '/usr/local/bin', '/opt/homebrew/bin']
/** The same of Windows, where only an administrator puts something: in each folder below the first two. */
const PROGRAMS_OF_WINDOWS =
  /^c:\/(?:program files(?: \(x86\))?\/.+|windows\/system32(?:\/(?:openssh|windowspowershell\/v1\.0))?)$/i
const isInstalled = (path: string): boolean =>
  PROGRAMS.includes(dirname(path)) || (PROGRAMS_OF_WINDOWS.test(dirname(path)) && !path.includes('/..'))
/** Folders of another computer that hold nothing for long, and the home folder of who signs in there. */
const PASSING = /^(?:|~\/?|\.\/?|\/tmp(?:\/.*)?|\/var\/tmp(?:\/.*)?)$/

/** One value in a line, with the option, the variable or the field that has it. */
interface Value {
  key: string | null
  value: string
  /** The program that gets it, `null` for a tool, and nothing for a variable that the line sets. */
  program?: string | null
  /** The value is that program itself. */
  isProgram?: true
  /** It says where the program goes in a way that nobody can read, like a command of its own for that. */
  isUnread?: true
  /** Of an argument: the words before it that are no options, which say what command of the program it is for. */
  after?: string
}

/** The fields of what a tool is given, however deep. */
function fieldsOf(value: unknown, key: string | null, depth = 0): Value[] {
  if (typeof value === 'string') return [{ key, value, program: null }]
  if (typeof value === 'number') return [{ key, value: String(value), program: null }]
  if (depth > 6 || value === null || typeof value !== 'object') return []
  if (Array.isArray(value)) return value.flatMap((one) => fieldsOf(one, key, depth + 1))
  return Object.entries(value).flatMap(([name, one]) => fieldsOf(one, name, depth + 1))
}

/** What the shell puts into a word, also cmd, and no letter of an address, like %cd%99. */
const PUT_IN = /[$`]|%~|%cd%(?![\da-f]{2})|%[a-z_]{4,}%/i

/** Paths of Windows: from their drive or from another computer, and those that begin at the top of a drive or go up. */
const WHOLE = /(?<!\w)(?:[a-z]:\\|\\\\(?=[\w.-]+\\))[^"'|;&<>\n]*/gi
const LEADS_OUT =
  /(?<![^\s"'|;&<>=(])(?:\\(?=[\w-]{2,}\\[\w-]{2,})|(?<=(?:cd|pushd|location|cwd|dir|prefix)[ \t=]["']?)\\(?=\w)|(?:[^\s"'|;&<>=(\\/]+[\\/]+)*\.\.\\)[^"'|;&<>\n]*/gi
/** What Git Bash writes for a drive. */
const DRIVE_FOLDER = /(?<![^\s"'|;&<>=(])\/[a-z]\//gi
/**
 * Paths of Windows with / as all others, in a line and in words: there a \ takes nothing from the sign after it. What
 * says no drive is one only on Windows itself: elsewhere ..\other is a file that is called ..other.
 */
function slashed(text: string): string {
  const turned = (path: string) => path.replaceAll('\\', '/')
  const whole = text.replace(WHOLE, turned)
  return isWindows ? whole.replace(LEADS_OUT, turned).replace(DRIVE_FOLDER, withDrive) : whole
}
/** The same in words that somebody wrote, where on Windows each \ but one before a quote stands in a path. */
const inWords = (said: string): string => slashed(isWindows ? said.replace(/\\(?!["'`])/g, '/') : said)
const DRIVE = /^[a-z]:(?=\/|$)/i

/**
 * What eval, npx, pnpm exec or env -S runs is a line of its own, which may have one of them in it again: so many of these
 * somebody still oversees.
 */
const MOST_LINES = 3

/** The values in a line. `null`: Vecdo cannot read it. `depth`: in how many others it stands. */
function valuesIn(line: string, depth = 0): Value[] | null {
  // Of a tool its name stands before what it is given, in a line of its own.
  const [, given] = /^(?:[^\n]*\n)?\s*([{[][\s\S]*)$/.exec(line) ?? []
  if (given !== undefined) {
    try {
      return fieldsOf(JSON.parse(given), null)
    } catch {
      // A line of sh may begin with { too.
    }
  }
  try {
    return callsIn(slashed(line)).flatMap(({ words }) => {
      // What it starts in the end, like fly in timeout 60 env -i FLY_APP=shop fly deploy, and all that is set for it.
      const { path, args: given, env, inner } = runs(words)
      const values: Value[] = [...Object.entries(env), ...declaredIn(path, given)].map(([key, value]) => ({
        key,
        value,
      }))
      const start = words.findIndex((word) => {
        if (ASSIGNMENT.test(word)) return false
        const program = programOf(word)
        const isBefore = BEFORE.has(program)
        if (isBefore && word.includes('/')) values.push({ key: null, value: word, program, isProgram: true })
        return !isBefore
      })
      if (start < 0) return values
      const rest = words.slice(start)
      // An option there is one of what stands before it, like env --chdir=../other.
      const [first = '', ...args] = rest[0]?.startsWith('-') ? ['', ...rest] : rest
      const program = programOf(first)
      if (first.includes('/')) values.push({ key: null, value: first, program, isProgram: true })
      if (words.some((word) => FEEDS.test(word))) values.push({ key: null, value: FED, program, isUnread: true })
      const itself = path === '' || path === first ? [] : argumentsIn(given, programOf(path))
      const found = [...values, ...argumentsIn(args, program), ...itself]
      // To another program the same words say something else, like use of firebase in npx firebase use shop.
      const text = path === 'eval' ? given.join(' ') : inner
      if (text === null) return found
      const within = depth < MOST_LINES ? valuesIn(text, depth + 1) : null
      return [...found, ...(within ?? [{ key: null, value: text, program, isUnread: true as const }])]
    })
  } catch {
    return null
  }
}

const FED = 'what xargs adds to it'

/** The variables to which a command like export gives a value. */
const declaredIn = (program: string, args: readonly string[]): [string, string][] =>
  DECLARES.test(program)
    ? args.flatMap((word): [string, string][] => {
        const [, key, value = ''] = ASSIGNMENT.exec(word) ?? []
        return key === undefined ? [] : [[key, value]]
      })
    : []

/** What a program is given, each value with its option. */
function argumentsIn(args: readonly string[], program: string): Value[] {
  const values: Value[] = []
  const before: string[] = []
  const remote = REMOTE.get(program)
  const letters = remote ?? lettersOf(program)
  const add = (key: string, value: string) =>
    values.push(
      ...(remote === undefined ? [{ key, value, program, after: before.join(' ') }] : ofSsh(key, value, program)),
    )
  let option: string | null = null
  /** Whether the option is known to take a value. Else the word after it counts as both. */
  let takes = false
  for (const word of args) {
    // After the computer and the first word of a command come only words of that command, which runs there.
    const isThere = /^(?:ssh|mosh)$/.test(program) && before.length > 1
    if (option !== null && takes && (remote !== undefined || !word.startsWith('-'))) {
      add(option, word)
      option = null
      continue
    }
    const stuck = isThere ? null : stuckIn(word, letters)
    const [, name, value] = stuck ?? /^--?([\w-]+)(?:[=:](.*))?$/s.exec(word) ?? []
    if (name === undefined) {
      values.push({ key: option, value: word, program, after: before.join(' ') })
      // What command of the program it is, its first words say.
      if (before.length < 12) before.push(word)
      option = null
      continue
    }
    if (value !== undefined) add(name, value)
    option = value === undefined ? name : null
    takes = !isThere && (stuck !== null || (remote === undefined ? saysWhere(name, program) : name in LONG_OF_SSH))
  }
  return values
}

/** An option of one letter, alone or with its value right behind it, like -Rme/shop, also after others without one. */
function stuckIn(word: string, letters: string): [string, string, string | undefined] | null {
  if (letters === '' || !/^-[A-Za-z0-9]/.test(word)) return null
  for (let at = 1; /[A-Za-z0-9]/.test(word[at] ?? ''); at++) {
    const letter = word[at] ?? ''
    if (letters.includes(letter)) return [word, letter, word.slice(at + 1).replace(/^=/, '') || undefined]
  }
  return null
}

const lettersOf = (program: string) =>
  CONTAINERS.test(program)
    ? 'cHt'
    : Object.keys(OPTIONS.get(program) ?? {})
        .join(' ')
        .replace(/\S{2,}|\s/g, '')

/** Whether the value of an option, by its long name, is one that Vecdo looks for. */
function saysWhere(option: string, program: string): boolean {
  const name = nameOf(option, program)
  return WHOSE.has(name) || MILD.has(name) || SETTINGS.test(name) || SIGNS_IN.test(name)
}

/** What an option, a variable or a field is called, whatever service it belongs to. `after`: as in `Value`. */
function nameOf(key: string, program?: string | null, after = ''): string {
  // Before the command of docker they say where it goes, and of a build the image, but else -t is a terminal.
  if (CONTAINERS.test(program ?? '')) {
    if (/^(?:t|tag)$/.test(key)) return /\bbuild\b/.test(after) ? 'image' : key
    if (/^[cH]$/.test(key)) return after !== '' ? key : key === 'c' ? 'context' : 'host'
  }
  const named = OPTIONS.get(program ?? '')?.[key]
  return named ?? key.toLowerCase().replace(/[_-]/g, '').replace(SERVICE, '')
}

/** The long options of programs like ssh that name another program for the way there, or what is started there. */
const LONG_OF_SSH: Readonly<Record<string, 'way' | 'there'>> = {
  rsh: 'way',
  ssh: 'way',
  'rsync-path': 'there',
  server: 'there',
}

/** What an option of ssh, or of a program that uses it, says of where it goes. */
function ofSsh(key: string, value: string, program: string): Value[] {
  const unread: Value[] = [{ key, value, program, isUnread: true }]
  const hosts = (text: string): Value[] =>
    text.split(',').map((host) => ({ key: 'host', value: host.replace(/:\d+$/, ''), program }))
  if (LONG_OF_SSH[key] === 'there') return unread
  if (LONG_OF_SSH[key] === 'way' || (key === 'e' && program === 'rsync')) return PLAIN_SSH.test(value) ? [] : unread
  if (key === 'J' || key === 'W') return hosts(value)
  if (key === 'F') return [{ key: 'config', value, program }]
  // Another program in the place of ssh, and of ssh itself only the socket of a connection.
  if (key === 'S') return program === 'ssh' ? [] : unread
  if (key !== 'o') return []
  const [, to] = /^\s*(?:HostName|ProxyJump)\s*[=\s]\s*(.+)$/is.exec(value) ?? []
  return to !== undefined ? hosts(to) : HARMLESS.test(value) ? [] : unread
}

/**
 * Whether a line says all that it does: without a variable or another command in it, but one that is a token's value, and
 * without what makes several words of one, like {a,b}, or adds some that stand elsewhere, like xargs.
 */
export function isWrittenOut(line: string): boolean {
  if (/[$`]|%\w+%/.test(line.replace(/(\s--(?:token|auth|auth-token|api-key)[ =])"\$\{?\w+\}?"/g, '$1'))) return false
  const plain = line.replace(/\\.|'[^']*'|"(?:\\.|[^"\\])*"/gs, '_')
  if (/(?:^|[\s;|&(/])(?:xargs|parallel)\s/.test(plain)) return false
  return !plain.split(/\s+/).some((word) => {
    const [open, close] = [word.indexOf('{'), word.lastIndexOf('}')]
    return open >= 0 && open < close && /,|\.\./.test(word.slice(open, close))
  })
}

/** Whether a command sets where later ones go, like `vercel link` for a deploy. */
export const setsPlace = (line: string): boolean => SETS.test(line)

/**
 * What a text sets for the commands in it: another folder, a variable (`key`) like FLY_APP, or what `setsPlace`. `goes`: it
 * says where each of them goes, and else only where a command has that variable, or is another one than it.
 */
interface Setting {
  text: string
  key?: string
  goes: boolean
}

function settingsIn({ text, dialect }: ShellText, depth = 0): Setting[] {
  // Only sh tells large letters in the name of a variable from small ones.
  const from = dialect === 'sh' ? FROM_WHERE : new RegExp(FROM_WHERE, 'i')
  // Without export only what the shell itself puts into the command gets there, or a name that is there already.
  const says = (key: string, isExported = false) =>
    from.test(key) || ((isExported || SERVICE.test(key.toLowerCase().replaceAll('_', ''))) && saysWhere(key, ''))
  // What it calls like that itself finds what it wants, so then nobody can tell its own folder from another one.
  const named = [...text.matchAll(OWN_FINDER)].map(([said]): Setting => ({ text: said, goes: true }))
  try {
    const settings = callsIn(text, dialect).flatMap((call): Setting[] => {
      // A file that it writes with > says nothing of where a command goes.
      const words = dialect === 'sh' ? ownWords(call) : asInSh(call, dialect)
      const { path: program, args, inner } = runs(words)
      const all: Setting = { text: wordsShown(words), goes: true }
      // What npx or env -S runs is another program: a folder and a variable of its own end with it.
      if (inner !== null) return setsPlace(words.join(' ')) || setsInside(inner, depth) ? [{ ...all, goes: false }] : []
      const isDeclared = DECLARES.test(program)
      if (program === '' || isDeclared) {
        // Which ones it gives a value, only somebody knows who reads that too, like in export $(cat prod.env).
        if (isDeclared && args.some((word) => /^[^=]*[$`]/.test(word))) return [all]
        const isExported = words.some((word) => BEFORE.has(word) || /^-\w*x/.test(word))
        return words.flatMap((word) => {
          const [, key, value = ''] = ASSIGNMENT.exec(word) ?? []
          const said = value === '' ? word : `${word.slice(0, -value.length)}${wordsShown([value])}`
          return key === undefined ? [] : [{ text: said, key, goes: says(key, isExported) }]
        })
      }
      if (program === 'eval' && depth < MOST_LINES && !args.some((word) => /[$`]/.test(word)))
        return settingsIn({ text: args.join(' '), dialect }, depth + 1)
      const to = args.filter((word) => !word.startsWith('-'))
      // Its own folder says nothing of where a script goes, but what is up from there does.
      const stays =
        named.length === 0 && to.length > 0 && to.every((word) => word === '.' || leadsFrom(word)?.to.length === 0)
      const isGiven = GIVES.test(program) && to.some((word) => says(word))
      const isRenamed = program === 'alias' && to.some((word) => ALIAS_OF_FINDER.test(word))
      if (MOVES.test(program) ? !stays : isGiven || isRenamed) return [all]
      return setsPlace(words.join(' ')) ? [{ ...all, goes: false }] : []
    })
    return [...named, ...settings]
  } catch {
    return []
  }
}

/** Whether a line that another program runs `setsPlace`, however many such programs stand around it. */
function setsInside(line: string, depth: number): boolean {
  if (depth >= MOST_LINES) return true
  try {
    return callsIn(line).some(({ words }) => {
      const { path, args, inner } = runs(words)
      const text = path === 'eval' ? args.join(' ') : inner
      return setsPlace(words.join(' ')) || (text !== null && setsInside(text, depth + 1))
    })
  } catch {
    // What nobody can read may set it.
    return true
  }
}

/** What a command of PowerShell or cmd sets for those after it, as sh says the same. */
function asInSh(call: Call, dialect: Dialect): string[] {
  const all = call.words.map((word) => word.replaceAll('\\', '/'))
  const named = all.slice(0, ownWords(call).length)
  const [, name, value = ''] =
    /^(?:(?:Set-Item )?\$?env:|Set-Variable (?=PWD ))(\w+)(?: =)? (.*)$/is.exec(named.join(' ')) ?? []
  if (name !== undefined) return ['export', `${name}=${value}`]
  if (dialect === 'cmd' && /^@*set$/i.test(named[0] ?? '')) return ['export', named.slice(1).join(' ')]
  const goes = goesTo(named, dialect)
  if (goes !== undefined) return ['cd', goes]
  // What a script of theirs sets stays after it, as after source.
  const script = named.find((word) => !/^@*call$/i.test(word)) ?? ''
  return /\.(?:ps1|cmd|bat)$/i.test(script) ? ['source', script] : all
}

/** A text as somebody reads it, whatever quotes stand around it. */
const read = (text: string) =>
  text
    .replace(/["'\\]/g, '')
    .replace(/\s+/g, ' ')
    .trim()

/** Whether a command is another one with the values of its variables, which the engine reads besides as far as it can. */
function isWithValues(command: string, other: string): boolean {
  const [first = '', ...parts] = command.split(/"?\$\{?\w+\}?"?/)
  const last = parts.pop()
  if (last === undefined || command === other || !other.startsWith(first)) return false
  // Each part after the one before it, with a value between them that has no variable any more.
  let at = first.length
  const goesOnAt = (next: number, part: string): boolean => {
    if (next < at || other.slice(at, next).includes('$')) return false
    at = next + part.length
    return true
  }
  const isThere = parts.every((part) => goesOnAt(other.indexOf(part, at), part))
  return isThere && other.endsWith(last) && goesOnAt(other.length - last.length, last)
}

/**
 * What a line runs that stands in a script, or behind another program, with all that these set for it: `all`, and of these
 * what nobody knows of who reads only the line (`hidden`). `isMore`: it is so much that these are only the first of it.
 */
export function ranIn(line: string, open: readonly Concern[]): { all: string[]; hidden: string[]; isMore: boolean } {
  const found = open.flatMap(({ itself }) => (itself && itself.texts.length > 1 ? [itself] : []))
  // One with a variable stands there twice, once with its value.
  const inner = found.slice(0, 2 * MOST_RAN)
  const withValues = inner.map(({ command }) => inner.find((other) => isWithValues(command, other.command)))
  const shown = read(line)
  const known = new Map<string, { settings: Setting[]; isSeen: boolean }>()
  const lookAt = (one: ShellText) => {
    const key = `${one.dialect} ${one.text}`
    const each = known.get(key) ?? { settings: settingsIn(one), isSeen: shown.includes(read(one.text)) }
    known.set(key, each)
    return each
  }
  const [all, hidden] = [new Set<string>(), new Set<string>()]
  let isMore = found.length > inner.length
  for (const [n, one] of inner.entries()) {
    if (withValues.includes(one)) continue
    const command = withValues[n]?.command ?? one.command
    const used = new Set([...command.matchAll(/\$\{?(\w+)/g)].map(([, name]) => name))
    const texts = textsOf(one).slice(1).map(lookAt)
    const settings = texts
      .flatMap((each) => each.settings)
      .filter(({ goes, key, text }) => goes || (key === undefined ? text !== command : used.has(key)))
    const text = [...new Set([...settings.map((setting) => setting.text), command])].join('; ')
    all.add(text)
    if (!texts.every(({ isSeen }) => isSeen)) hidden.add(text)
    isMore ||= all.size > MOST_RAN || [...all].join('').length > MOST_LETTERS
    if (isMore) break
  }
  return { all: [...all], hidden: [...hidden], isMore }
}

/** The folders in which what Vecdo or a program puts away for a moment lies, on the drive of a folder. */
const passing = (from: string) => [tmpdir(), '/tmp', '/private/tmp', '/var/tmp'].map((folder) => resolve(from, folder))

/** How people write a path: as a whole one, or from the home folder. */
export function waysOf(path: string, home = homedir()): string[] {
  const ways = [path.split(sep).join('/')]
  if (path !== home && isInside(home, path)) {
    const rest = path
      .slice(home.length + 1)
      .split(sep)
      .join('/')
    ways.push(`~/${rest}`, `$HOME/${rest}`, `\${HOME}/${rest}`)
    if (rest.includes('/')) ways.push(rest)
  }
  return ways
}

/** `isSetting`: a program reads there where it goes, so that a folder for a moment is no less a place than any other. */
function pathOf(value: string, own: Own, isSetting = false): Place[] {
  const plain = value.replace(HOME_WORD, '~')
  if (/^\/dev\/(?:null|std(?:in|out|err)|tty)$/.test(plain)) return []
  const path = plain.startsWith('~') ? join(homedir(), plain.slice(1)) : resolve(own.folder, plain)
  const known = [...own.folders, own.folder, ...(isSetting ? [] : passing(own.folder))]
  if (known.some((folder) => isInside(folder, path))) return []
  return [{ text: value, ways: waysOf(path) }]
}

/** Whether a value is a name of the project, alone or with more, like shop-api of Shop. */
const isOwn = (value: string, { names }: Own) =>
  names.some((name) => name.trim().length >= 3 && namePattern(name).test(value.replace(/[_/.:-]+/g, ' ')))

function placesIn({ key, value, program, isProgram, isUnread, after = '' }: Value, own: Own): Place[] {
  if (value === '') return []
  const cut = { text: value.length > 120 ? `${value.slice(0, 120)}…` : value }
  if (isUnread) return [{ ...cut, ways: [] }]
  if (isProgram) return isInstalled(value) || !/^(?:[/~$]|[a-z]:\/)|\.\./i.test(value) ? [] : pathOf(value, own)
  if (PUT_IN.test(value.replace(HOME_WORD, '')) && program !== null)
    return [{ text: /\$\(|`/.test(value) ? 'what another command prints' : value, ways: [] }]
  const name = nameOf(key ?? '', program, after)
  // The account of a password or a key nobody can tell from it. A tool has none in what it is given.
  if (program !== null && ((SIGNS_IN.test(name) && !name.startsWith('no')) || LOGIN_IN.test(value)))
    return [{ text: 'whose password or key it has', ways: [] }]
  if (/^(?:git_ssh(?:_command)?|rsync_rsh)$/i.test(key ?? ''))
    return PLAIN_SSH.test(value) ? [] : [{ ...cut, ways: [] }]
  if (program === 'git' && name === 'setting') return ofSetting(value, own)
  const isOfWindows = DRIVE.test(value) && sep === '/'
  if (SETTINGS.test(name) && /[/~.]/.test(value) && !isOfWindows) return pathOf(value, own, true)
  if (USUAL.test(value)) return []
  // Anybody can have a host with the name of the project in it, so none is the project's own by that.
  const online = (host: string): Place[] =>
    HERE.test(host)
      ? []
      : isForge(host, own)
        ? ofRepository(value, cut.text, own)
        : [{ ...cut, ways: [value, host, host.replace(/^www\./i, '')] }]
  const [, scheme = '', host] = URL_OF.exec(value) ?? []
  if (host !== undefined) return scheme.toLowerCase() === 'file' ? [] : online(host)
  const isRemote = REMOTE.has(program ?? '')
  const [, at, there] = AT.exec(value) ?? []
  if (at !== undefined && (isRemote || HOST.test(at) || ADDRESS.test(at))) {
    // git@github.com:me/shop.git names a repository, and nobody writes the rest.
    if (/^git@/.test(value) && there) return ofRepository(value, cut.text, own)
    return [{ ...cut, ways: isRemote ? [value, value.split(':')[0] ?? value, at] : [value] }, ...remote(there)]
  }
  if (isRemote) {
    const [, alias, path] = /^([\w.-]+):(?!\/\/)(.*)$/s.exec(value) ?? []
    if (alias !== undefined) return [{ ...cut, ways: [value, alias] }, ...remote(path)]
    if (/^(?:ssh|mosh|sftp|ssh-copy-id)$/.test(program ?? '') && after === '') return [{ ...cut, ways: [value] }]
  }
  const isPushed = CONTAINERS.test(program ?? '') && /^(?:image )?push\b/.test(after) && key !== 'platform'
  if (isPushed || name === 'image') return ofImage(value, cut.text, own)
  if (program === 'git' && after === 'push' && name !== 'word' && /^[\w.-]+$/.test(value)) return ofRemote(value, own)
  if (/^repo(?:sitory)?$/.test(name) && (repositoryIn(value) !== null || /^[\w.-]+$/.test(value)))
    return ofRepository(value, cut.text, own)
  if (SWITCHES.test(`${program} ${after}`)) {
    if (value.includes('/') && repositoryIn(value) !== null) return ofRepository(value, cut.text, own)
    return isOwn(value, own) ? [] : [{ ...cut, ways: [value] }]
  }
  // Of gh api repos/me/shop/pages too. Where that has only a number or an id, nobody can tell which repository it is.
  const [, api] = (program === 'gh' && /^\/?repos\/([\w.-]+\/[\w.-]+)/.exec(value)) || []
  if (api !== undefined) return ofRepository(isPlain(value) ? api : value, cut.text, own)
  if (program === 'gh' && /^api\b/.test(after) && /^\/?(?:graphql$|repositories\/)/.test(value))
    return [{ text: `which repository ${cut.text} is about`, ways: [] }]
  const [, bare = '', rest] = LOCAL.has(program ?? '') || name === 'word' ? [] : (BARE.exec(value) ?? [])
  const isHost = ADDRESS.test(bare) || (HOST.test(bare) && !FILES.test(bare) && !existsSync(join(own.folder, bare)))
  if ((isHost || HERE.test(bare)) && (rest !== undefined || ONLINE.has(program ?? '') || !isOwn(bare, own)))
    return online(bare)
  // Of Windows, and nowhere else is there such a path.
  if (isOfWindows) return [{ ...cut, ways: [value] }]
  if (/^(?:\/|~|[a-z]:\/|\$HOME|\$\{HOME\}|\.\.(?:\/|$))|\/\.\.(?:\/|$)/i.test(value)) return pathOf(value, own)
  if (MILD.has(name) && program !== null && /^[\w.-]+$/.test(value)) return [{ ...cut, ways: [value], isMild: true }]
  if (!WHOSE.has(name)) return []
  // Of a tool an id is all that it is given, and its owner never sees that: the check is told that nobody named it.
  if (program === null && IS_ID.test(name)) return []
  if (name === 'remote' && value === 'origin') return []
  const owner = value.toLowerCase().replace(/^@/, '')
  if (OWNERS.test(name) && own.repositories.some((one) => ownerOf(one).split('/').at(-1) === owner)) return []
  // Whose repository it is says more than a name that is like that of the project, where Vecdo knows the own one.
  const isNamedSo = isOwn(value, own) && !(name === 'owner' && own.repositories.length > 0)
  return isNamedSo ? [] : [{ ...cut, ways: [value] }]
}

const remote = (path: string | undefined): Place[] =>
  path === undefined || PASSING.test(path) ? [] : [{ text: path, ways: [path] }]

const isForge = (host: string, { repositories }: Own) =>
  FORGES.test(host) || repositories.some((one) => one.startsWith(`${host.toLowerCase()}/`))

/** Whose a repository is, with its host where it has one: me of me/shop. */
const ownerOf = (repository: string) => repository.slice(0, repository.lastIndexOf('/'))

/**
 * A repository that a line names, by its address or as gh takes it, where it is not one of the task's own. One of somebody
 * else may be called the same, so its name alone names only one of an owner whose repositories the task works in.
 */
function ofRepository(value: string, text: string, own: Own): Place[] {
  const repository = repositoryIn(value)
  if (repository !== null && own.repositories.includes(repository)) return []
  const name =
    (repository ?? value)
      .split(/[/:]/)
      .at(-1)
      ?.replace(/\.git$/i, '') ?? value
  const isOfOthers =
    /[/:]/.test(value) && (repository === null || !own.repositories.some((one) => ownerOf(one) === ownerOf(repository)))
  if (isOfOthers) return [{ text, ways: [value], ...(repository !== null && { repository }) }]
  if (isOwn(name, own) || own.repositories.some((one) => one.endsWith(`/${name.toLowerCase()}`))) return []
  return [{ text, ways: [value, name], ...(repository !== null && { repository }) }]
}

/** A remote of git by its name. What it is may have been set by anybody, where the settings of git do not say it. */
function ofRemote(name: string, own: Own): Place[] {
  if (name === 'origin') return []
  const found = own.remotes?.filter((one) => one.name === name) ?? []
  const other = found.find(({ repository }) => !own.repositories.includes(repository))
  if (other) return [{ text: name, ways: [name, other.repository], repository: other.repository }]
  return found.length > 0 ? [] : [{ text: name, ways: [name], isMild: true }]
}

/** A setting that git gets in the line itself, like -c remote.origin.url=…, with which it may go anywhere. */
function ofSetting(value: string, own: Own): Place[] {
  const [, address] = /^remote\.[^=]*url=(.+)$/is.exec(value) ?? []
  if (address !== undefined) return placesIn({ key: 'url', value: address, program: 'git' }, own)
  const isWay = /^(?:url|include(?:if)?|remote|credential)\.|^core\.(?:sshcommand|gitproxy)|^http\..*proxy/i.test(value)
  return isWay ? [{ text: value, ways: [] }] : []
}

/** An image of a container, as host/me/shop:tag. One that names neither a host nor whose it is stays here. */
function ofImage(value: string, text: string, own: Own): Place[] {
  const plain = value.replace(/@sha256:.*$/, '').replace(/:[\w.-]+$/, '')
  const parts = plain.split('/')
  const host = parts.length > 1 && /[.:]|^localhost$/.test(parts[0] ?? '') ? (parts.shift() ?? '') : ''
  if ((parts.length < 2 && host === '') || HERE.test(host.replace(/:\d+$/, ''))) return []
  const isForges = host === '' || FORGES.test(host)
  const owner = parts.slice(0, -1).join('/').toLowerCase()
  if (isForges && own.repositories.some((one) => ownerOf(one).split('/').at(-1) === owner)) return []
  return [{ text, ways: [value, plain, isForges ? parts.join('/') : host] }]
}

/** Whether an address goes where it looks: with one of these a program may read another one in it. */
const isPlain = (address: string) => !/[\\%\s]|\.\.|^https?:\/\/[^/]*@/i.test(address)

/**
 * The repository that an address or a name like me/shop is of, as `Own.repositories` has them: also the address of a page
 * of it, like a pull request. `null` for none, and where it may be of another one than it looks.
 */
function repositoryIn(value: string): string | null {
  if (!isPlain(value)) return null
  const [, address = value] = /^(https?:\/\/[^/]+\/[^/]+\/[^/?#]+)(?:[/?#].*)?$/i.exec(value) ?? []
  const [, name] =
    /^(?:(?:www\.)?github\.com\/)?((?:\.?[\w-][\w.-]*\/){1,2}\.?[\w-][\w.-]*?)(?:\.git)?$/i.exec(value) ?? []
  const found = repositoryOf(address) ?? name
  return found === undefined ? null : repositoryNamed(found)
}

const UNREAD: Place = { text: 'a line that Vecdo cannot read', ways: [] }
const TOO_MANY: Place = { text: `more than ${MOST_PLACES} places in one line`, ways: [] }

/**
 * Whether a value in a script says no other place: it finds its own folder, the one where it runs or where its repository
 * begins, or what lies there, or it only goes up from its own folder, which may still be in the task. A folder never says
 * whose something is, nor what is unread.
 */
function isFound({ key, value, program, isUnread, after }: Value): boolean {
  const found = isUnread || WHOSE.has(nameOf(key ?? '', program, after)) ? null : leadsFrom(value)
  // What dirname gets is told with the word that has its $( … ).
  if (found === null || FINDS.test(program ?? '')) return found !== null
  const { from, to } = found
  return to.every((part) => /^(?!\.\.$)[\w.@+ -]+$/.test(part)) || (from === OWN && to.every((part) => part === '..'))
}

/**
 * All places, accounts and people that a line names and that are not the task's own, each once, also in what it runs from a
 * script (`ranIn`). What a variable is there nobody can write out, so of that only the check is told.
 */
export function placesOf(line: string, own: Own, ran: readonly string[] = []): Place[] {
  const values = valuesIn(line)
  if (values === null) return [UNREAD]
  const inside = ran.flatMap((one) => valuesIn(one) ?? [])
  const names = [...values, ...inside].map(({ value }) => basename(value))
  const within = [...new Set(names.filter((name) => /^[^.~$]/.test(name)))].slice(0, MOST_NAMES)
  const places = new Map(
    [
      ...inside
        .filter((value) => !isFound(value))
        .flatMap((value) => placesIn(value, own))
        .map((place) => (place.ways.length === 0 ? { ...place, isMild: true as const } : place)),
      ...values.flatMap((value) => placesIn(value, own)),
    ].map((place) => [place.text, place]),
  )
  return places.size > MOST_PLACES ? [TOO_MANY] : [...places.values()].map((place) => ({ ...place, within }))
}

/** The same of whole paths that Vecdo found itself, like those of a copy (copies.ts): where it goes, and what it takes. */
export const placesAt = ({ goes, takes }: { goes: readonly string[]; takes: readonly string[] }, own: Own): Place[] => [
  ...takes.flatMap((path) => pathOf(path, own).map((place) => ({ ...place, isTaken: true as const }))),
  ...goes.flatMap((path) => pathOf(path, own)),
]

/** A folder deeper than this from the top of the computer, or from the home folder, says itself which one it is. */
const DEEP = 2

/**
 * Whether words name a place: as it is, or the folder in which it lies. Who names another file of that folder names
 * neither.
 */
export function namesPlace(said: string, { ways, within = [], repository }: Place): boolean {
  const text = inWords(said)
  const large = text.toUpperCase()
  const has = (what: string) => large.includes(what.toUpperCase())
  const stands = (what: string, isPath = false) => has(what) && standsIn(text, what, isPath)
  if (repository !== undefined && has(basename(repository))) {
    // Also as me/shop#12, and at the end of a sentence.
    const words = text.match(/[\w.+:@/?#=&~-]+/g) ?? []
    if (words.some((word) => repositoryIn(word.replace(/#\d+$|(?<![.,:?])[.,:?]+$/, '')) === repository)) return true
  }
  return ways.some((way) => {
    if (!/[/\\]/.test(way)) return stands(way)
    const itself = way.replace(/(?<![/\\])[/\\]+$/, '')
    if (has(`${itself}/`) && within.some((name) => stands(`${itself}/${name}`, true))) return true
    const [top] = TOP.exec(way) ?? []
    const folders = foldersOf(itself)
    // A path that does not say from where it goes is only that one.
    if (top === undefined) return folders.length >= DEEP && stands(itself, true)
    for (let deep = leastOf(itself); deep <= folders.length; deep++) {
      const up = `${top}${folders.slice(0, deep).join('/')}`
      // Where that is not in the words at all, no folder in it is.
      if (!has(up)) return false
      if (standsIn(text, up, true)) return true
    }
    return false
  })
}

/** The paths that mean a file: from a folder, where that is known, from the home folder, and the whole one. */
export function pathsTo(path: string, from: string | null): string[] {
  const written = (one: string) => one.split(sep).join('/')
  const near = from === null || from === path ? [] : [written(relative(from, path))]
  const inHome = isInside(homedir(), path) ? [`~/${written(relative(homedir(), path))}`] : []
  return [...near, ...near.map((one) => `./${one}`), ...inHome, written(path)]
}

/**
 * Whether words name exactly this file, by a path to it from the folder of the task or by its whole one: never by the name
 * alone of one that lies in a folder, nor by that folder, because another file may be called the same or lie beside it.
 * Behind a cd it is named from where that goes (said-folders.ts).
 */
export function namesFile(said: string, path: string, folder: string): boolean {
  const patterns = new Map<string | null, RegExp>()
  const patternFrom = (from: string | null) => {
    const known = patterns.get(from)
    if (known) return known
    const paths = pathsTo(path, from).map(escaped).join('|')
    const pattern = new RegExp(`(?<![\\w.~/\\\\$}:-])(?:${paths})(?![\\w/-]|\\.\\w)`)
    patterns.set(from, pattern)
    return pattern
  }
  return piecesOf(inWords(said), folder).some(({ words, from }) => patternFrom(from).test(words))
}

/** What stands before the first folder of a whole path. */
const TOP = /^(?:~|\$HOME|\$\{HOME\}|[a-z]:)?\/+/i
const foldersOf = (path: string): string[] => path.replace(TOP, '').split('/').filter(Boolean)

/** How many folders of a whole path, from its top, say which one it is: the home folder alone never does. */
function leastOf(path: string): number {
  if (/^[~$]/.test(path)) return 1
  const isInHome = isAbsolute(path) && isInside(homedir(), resolve(path))
  return isInHome ? foldersOf(homedir().split(sep).join('/')).length + 1 : DEEP
}

/** Whether a text has this by itself, and not as a part of something longer, like db.example.com in db.example.com.evil. */
function standsIn(text: string, what: string, isPath = false): boolean {
  const before = isPath ? '(?<![\\w.~/$}-])' : '(?<![\\w-]|\\w\\.)'
  const after = isPath ? '/?(?![\\w/-]|\\.\\w)' : '(?![\\w-]|\\.\\w)'
  return new RegExp(`${before}${escaped(what)}${after}`, 'i').test(text)
}

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')

/** A name as people write it: large or small, and with or without the gaps in it. */
export function namePattern(name: string): RegExp {
  const parts = name.split(/[\s_-]+/).filter(Boolean)
  const said = parts.length > 0 ? parts.map(escaped).join('[\\s_-]*') : escaped(name.trim())
  return new RegExp(`(?<![A-Za-z0-9])${said}(?![A-Za-z0-9])`, 'iu')
}

/** How people say what a step does, in the words that they use for it, also in Burmese. */
const SAID: Partial<Record<Critical, RegExp>> = {
  deploy: /deploy|\bprod(?:uction)?\b|\blive\b|\bservers?\b|restart|roll ?back|\bcop(?:y|ies)\b|upload|တင်|လွှင့်|ကူး|ပိတ်|ဖွင့်/i,
  publish: /publish|release|\bnpm\b|\bstore\b|ထုတ်|တင်|လွှင့်/i,
  main: /merge|\bmain\b|\bmaster\b|\bpush|ပေါင်း/i,
  unkept: /delet|remov|drop|clear|clean|eras|empty|reset|ဖျက်|ရှင်း|ဖယ်|ဖြုတ်/i,
  send: /send|mail|post|messag|comment|repl(?:y|ies)|invit|notif|ပို့|တင်|ရေး|ဖိတ်/i,
  outside: /cop(?:y|ies)|install|move|\bput\b|\brun\b|guard|trash|delet|clean|ကူး|ထည့်|သွင်း|ရွှေ့|တင်|ဖျက်|ရှင်း|ဖယ်/i,
}

/** Words that stand in every line and every message, and say nothing of which step is meant. */
const COMMON = new Set(
  `this that these those with from into what when then your have will them they there here also more most some none true
  false null http https name type file files folder text data task tasks project projects user users value title body
  test tests code work done left need needs want please finish finished everything already`.split(/\s+/),
)

/** Words of letters of a line or a message, small, of four letters at least, also those in one like autoDeploy. */
function plainWords(text: string): Set<string> {
  const whole = text.toLowerCase().match(/[a-z][a-z0-9]*(?:[-_][a-z0-9]+)*/g) ?? []
  const parts = text.replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase()
  const words = [...whole, ...whole.map((word) => word.replace(/[-_]/g, '')), ...(parts.match(/[a-z][a-z0-9]*/g) ?? [])]
  return new Set(words.filter((word) => word.length >= 4 && !COMMON.has(word)))
}

/**
 * Whether words speak of a step at all, and not only of going on, like "do what is left", which would fit whatever a page
 * wants. That they ask for it says only the independent check.
 */
export function speaksOf(text: string, step: { line: string; kinds: readonly Critical[] }): boolean {
  if (step.kinds.some((kind) => SAID[kind]?.test(text))) return true
  const line = [...plainWords(step.line.slice(0, MOST_LETTERS))]
  return [...plainWords(text)].some((word) => line.some((other) => other.startsWith(word) || word.startsWith(other)))
}
