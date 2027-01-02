import { existsSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { basename, dirname, isAbsolute, join, posix, relative, resolve, sep } from 'node:path'
import {
  addressOf,
  bareHost,
  isHere,
  isHostName,
  isNumbered,
  isOfEverybody,
  isPlainAddress,
  pathThere,
  signInOf,
  withPort,
} from './addresses.ts'
import { wordsShown } from './databases.ts'
import type { Critical } from './full-permission.ts'
import { repositoryOf } from './github.ts'
import { goesTo } from './goes-where.ts'
import {
  ABC,
  BLANKS,
  cutAt,
  cutEnd,
  DASHED,
  DIGITS,
  DOTTED,
  endOf,
  folded,
  hasOne,
  inOneForm,
  inOneLine,
  isOf,
  lettersOf,
  NAME,
  nextOf,
  PLAIN,
  partsBetween,
  partsWith,
  placesWith,
  setOf,
  standsBetween,
  without,
  wordsIn,
} from './letters.ts'
import { isInside } from './platform.ts'
import { type Concern, runs, textsOf } from './policy.ts'
import { repositoryNamed } from './remotes.ts'
import { piecesOf } from './said-folders.ts'
import { type Call, callsIn, type Dialect, ownWords, programOf, type ShellText, SPREADS } from './shell.ts'
import { leadsFrom, OWN } from './shell-values.ts'
import {
  assignmentOf,
  clusterOf,
  isOfCmd,
  isOfShell,
  isSpread,
  namesUsedIn,
  optionOf,
  plainProgramOf,
  variableAt,
  variablesIn,
  withHome,
} from './shell-words.ts'
import {
  type Found,
  isAlone,
  isUnread,
  itsName,
  Reader,
  readWhole,
  shownWith,
  startedBy,
  startedIn,
} from './started.ts'
import { slashedWords } from './windows-paths.ts'

// What a step says of where it goes, and whether words name that. An agent that text from outside fooled wants what the
// user asked for, but somewhere else: with their server, their team or their folder in the place of the one that was meant.
// Their words would still seem to fit, so what stands in the line and is neither the task's own nor in their words is
// found here, by Vecdo and without a model. It is no whole reader of all programs: what it finds only ever makes words
// count less, and the independent check reads the line itself (checker.ts).
//
// As the owner asked on 2026-12-31, nothing here is decided by a pattern for a line, because such a pattern is silent about
// what nobody thought of. Each program that a line starts is read with its words (started.ts), and these are compared one by
// one with what is known. What nobody can read is a place too, of which the check is told.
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

/** Programs that take every such word as an address. To others it may be a file or a unit, like shop.service. */
const ONLINE = setOf('curl wget http https xh nc ncat telnet ftp')
/** Programs that give another one words which stand nowhere in the line. */
const FEEDS = setOf('xargs parallel')
/** Of a script what puts its commands into another folder, or reads somewhere else what they go by. */
const MOVES = setOf('cd chdir pushd popd source . eval')
/** Variables that say to all commands after them from where they go, or by which way, also to `leadsFrom`. */
const FROM_WHERE = setOf(
  'PWD OLDPWD CDPATH HOME GIT_DIR GIT_WORK_TREE GIT_SSH GIT_SSH_COMMAND RSYNC_RSH BASH_SOURCE PSScriptRoot',
)
const FROM_WHERE_FOLDED = new Set([...FROM_WHERE].map(folded))
/** What gives a variable a value that does not stand there, or one after the other. */
const GIVES = setOf('for select read mapfile readarray printf unset')
/** Programs that only find where something lies, for the word in which their $( … ) stands. */
const FINDS = setOf('dirname basename realpath readlink')
/** With what a script finds its own folder, and where it gives one of these names to something of its own. */
const FINDERS = setOf('cd pwd dirname basename realpath readlink git')
/** Programs whose words are files, also one like fonts.new/a.ttf. */
const LOCAL = setOf('cp mv rm ln ls cd cat mkdir rmdir touch tar zip unzip ditto install chmod chown')
/** What gives variables a value for all that comes after it, whatever options it has. */
const DECLARES = setOf('export local readonly declare typeset')
/** What stands before the program of a call, with the variables that it sets for it. */
const BEFORE = setOf('env export declare typeset readonly command exec nohup time sudo')
/** Where a package goes when nobody says it. */
const USUAL = setOf('registry.npmjs.org upload.pypi.org/legacy crates.io rubygems.org')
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
/** Those of them that take the computer as their first word, also by a name alone. */
const TAKES_COMPUTER = setOf('ssh mosh sftp ssh-copy-id')
/** And those behind whose computer a command stands, which runs there. */
const RUNS_THERE = setOf('ssh mosh')
/** Settings of ssh, in small letters, that change neither where it goes nor what runs on the way. */
const HARMLESS = setOf(
  `stricthostkeychecking userknownhostsfile globalknownhostsfile batchmode connecttimeout connectionattempts
  serveraliveinterval serveralivecountmax identitiesonly identityfile loglevel port user pubkeyauthentication
  passwordauthentication kbdinteractiveauthentication challengeresponseauthentication gssapiauthentication
  hostbasedauthentication preferredauthentications compression controlmaster controlpath controlpersist requesttty
  forwardagent addkeystoagent hostkeyalgorithms kexalgorithms pubkeyacceptedalgorithms casignaturealgorithms
  hostbasedacceptedalgorithms pubkeyacceptedkeytypes ciphers macs tcpkeepalive addressfamily updatehostkeys`,
)
/** Options of ssh by a letter that change none of that either: alone, and with a value. */
const ALONE_OF_SSH = lettersOf('1246AaCKkNnqTtvXxYy')
const VALUED_OF_SSH = lettersOf('bcEilmp')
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
    fly: { a: 'app', o: 'org', c: 'config' },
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
const CONTAINERS = setOf('docker podman nerdctl')
/** Before a name of a variable stands to which service it belongs, like FLY_APP: the longer name of two first. */
const SERVICES = partsBetween(
  `vercel netlify cloudflare cf aws npmconfig npm gcloud googlecloud google gcp cloudsdkcore cloudsdk fly render github gh
  gitlab docker heroku railway firebase supabase azure helm tf sentry`,
  BLANKS,
)
/** What a program is told of its own settings, which say where it goes and with which login. */
const SETTINGS = partsBetween(
  'config configfile configdir configglobal configsystem credentials credentialsfile',
  BLANKS,
)
const ENV_FILES = setOf('envfile dotenvfile')
/** What signs in to an account, of which nobody can tell whose it is. */
const SIGNS_IN = partsBetween('token apikey accesskey accesskeyid secretkey password', BLANKS)
/** The same as a header of a request, and as a setting of npm behind the address of a server. */
const LOGIN_HEADERS = setOf('authorization proxy-authorization')
const ENDS_LOGIN_HEADER = ['token', 'apikey', 'api-key']
const LOGIN_SETTINGS = ['_authtoken', '_password', '_auth']

/** The first words of commands, each up to the word that is asked about, where `*` is any. */
type Commands = ReadonlyMap<string, readonly (readonly string[])[]>
const commands = (all: Record<string, string>): Commands =>
  new Map(
    Object.entries(all).map(([program, each]) => [program, each.split('|').map((one) => partsBetween(one, BLANKS))]),
  )

/** Commands that set where later ones go, wherever they stand in a line. */
const SETS: Commands = commands({
  firebase: 'use',
  gcloud:
    'config set|config unset|config configurations activate|config configurations create|auth login|auth activate-service-account',
  kubectl:
    'config use|config use-context|config set|config set-context|config set-cluster|config set-credentials|config unset|config rename-context',
  docker: 'context use|context create|context update|context import',
  ...Object.fromEntries(
    ['vercel', 'netlify', 'railway', 'supabase'].map((program) => [
      program,
      'link|unlink|switch|team switch|teams switch|init',
    ]),
  ),
  terraform: 'workspace select|workspace new',
  pulumi: 'stack select',
  doctl: 'auth init|auth switch',
  gh: 'auth switch|repo set-default',
  aws: 'configure',
  az: 'account set',
  heroku: 'git:remote',
  git: 'remote add|remote set-url|remote rename',
  fly: 'launch',
})
/** Those that only show what is set. */
const SHOWS: Commands = commands({
  aws: 'configure list|configure list-profiles|configure get|configure export-credentials',
})
/** Programs of the same kind that do nothing else, and package managers, which do it to where a package goes. */
const SWITCH = setOf('kubectx kubens')
const PACKAGE_MANAGERS = setOf('npm pnpm yarn')
/** Commands whose next word says where later ones go. */
const SWITCHES: Commands = commands({
  firebase: 'use',
  gcloud: 'config set *|config configurations activate',
  kubectl: 'config use|config use-context|config set-context',
  ...{ kubectx: '', kubens: '' },
  docker: 'context use',
  vercel: 'switch|team switch|teams switch',
  netlify: 'switch',
  terraform: 'workspace select',
  pulumi: 'stack select',
  doctl: 'auth switch',
  gh: 'repo set-default',
})
/** Endings of files that look like the end of a host. */
const FILES = setOf(
  `yaml yml json jsonc js jsx cjs cjsx mjs mjsx ts tsx cts ctsx mts mtsx htm html css md txt sh ps1 cmd bat py rb go rs java
  kt swift toml lock sql dump db sqlite sqlite3 zip tar gz tgz dmg pkg exe msi deb rpm apk aab ipa png jpg jpeg svg pdf csv
  xml env conf cfg ini log ttf otf woff woff2 plist jar whl wasm map gif webp mp3 mp4 doc docx xls xlsx ppt pptx`,
)
/** What the value after an option, in a variable or of a tool says: with which account, for whom or where. */
const WHOSE = setOf(
  `scope team teamid teamslug org orgid organization organizationid account accountid tenant tenantid project projectid
  projectname projectref site siteid app appid appname context kubecontext cluster namespace profile subscription
  registry bucket service servicename repo repository remote host hostname server url endpoint domain channel to cc
  bcc recipient recipients owner email resourcegroup workspace proxy`,
)
/** What people often do not say, and the check has to know. */
const MILD = setOf('env environment stage target')
/** Of those the ones that say whose something is, where people have the same name as on the server of their repository. */
const OWNERS = setOf('owner org organization scope team teamslug account namespace')
/** Folders of the system in which its programs are. */
const PROGRAMS = setOf('/bin /sbin /usr/bin /usr/sbin /usr/local/bin /opt/homebrew/bin')
/** The same of Windows, where only an administrator puts something: in each folder below the first two. */
const PROGRAMS_OF_WINDOWS = ['c:/program files/', 'c:/program files (x86)/']
const SYSTEM_OF_WINDOWS = new Set([
  'c:/windows/system32',
  'c:/windows/system32/openssh',
  'c:/windows/system32/windowspowershell/v1.0',
])
function isInstalled(path: string): boolean {
  if (path.split('/').includes('..')) return false
  const folder = folded(dirname(path))
  const isBelow = (one: string) => folder.startsWith(one) && folder.length > one.length
  return PROGRAMS.has(dirname(path)) || SYSTEM_OF_WINDOWS.has(folder) || PROGRAMS_OF_WINDOWS.some(isBelow)
}
/** Where a program writes what nobody keeps, or what somebody sees. */
const STREAMS = setOf('/dev/null /dev/stdin /dev/stdout /dev/stderr /dev/tty')

/** Whether Vecdo knows of a program where it goes, or that it sets where others go. */
const isKnown = (program: string): boolean => KNOWN.has(program)
const KNOWN: ReadonlySet<string> = new Set(
  [SETS, SWITCH, OPTIONS, REMOTE, ONLINE, PACKAGE_MANAGERS, setOf('cd chdir pushd')].flatMap((all) => [...all.keys()]),
)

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
  after?: readonly string[]
  /** As in `Started`. */
  isMaybe?: true
  isElsewhere?: true
}

/** The fields of what a tool is given, however deep. */
function fieldsOf(value: unknown, key: string | null, depth = 0): Value[] {
  if (typeof value === 'string') return [{ key, value, program: null }]
  if (typeof value === 'number') return [{ key, value: String(value), program: null }]
  if (depth > 6 || value === null || typeof value !== 'object') return []
  if (Array.isArray(value)) return value.flatMap((one) => fieldsOf(one, key, depth + 1))
  return Object.entries(value).flatMap(([name, one]) => fieldsOf(one, name, depth + 1))
}

/** What a tool is given, whose name may stand before it in a line of its own. `null`: it is no JSON. */
function givenTo(text: string): Value[] | null {
  for (const from of [0, text.indexOf('\n') + 1]) {
    const start = endOf(text, BLANKS, from)
    if (text[start] !== '{' && text[start] !== '[') continue
    try {
      return fieldsOf(JSON.parse(text.slice(start)), null)
    } catch {
      // A line of sh may begin with { too.
    }
  }
  return null
}

/** The values in a line, `null` where Vecdo cannot read it, and whether something in it is still open where it ends. */
function valuesIn(line: string): { values: Value[] | null; isOpen: boolean } {
  const given = givenTo(line)
  if (given) return { values: given, isOpen: false }
  const { found, isOpen } = readWhole(line, isKnown)
  const isNone = found.length === 1 && found.every((one) => isUnread(one) && !one.isApart)
  if (isNone) return { values: null, isOpen }
  // Of commands that are the same the reader gives the same, and so do these.
  const known = new Map<Found, readonly Value[]>()
  for (const one of found) if (!known.has(one)) known.set(one, valuesOf(one))
  return { values: found.flatMap((one) => known.get(one) ?? []), isOpen }
}

const FED = 'what xargs adds to it'

/** What one program of a line is given, with all that is set for it and what stands before it. */
function valuesOf(one: Found): Value[] {
  const how = { ...(one.isMaybe && { isMaybe: one.isMaybe }), ...(one.isElsewhere && { isElsewhere: one.isElsewhere }) }
  if (isUnread(one) && one.isCode) return []
  if (isUnread(one)) return [{ key: null, value: one.unread, program: '', isUnread: true, ...how }]
  const { program, path, args, env, before } = one
  const isDeclared = DECLARES.has(program)
  const values: Value[] = [...Object.entries(env), ...(isDeclared ? declaredIn(args) : [])].map(([key, value]) => ({
    key,
    value,
  }))
  const itself = (value: string) => {
    if (value.includes('/')) values.push({ key: null, value, program: programOf(value), isProgram: true })
  }
  const start = before.findIndex((word) => !assignmentOf(word) && !BEFORE.has(plainProgramOf(word)))
  for (const word of start < 0 ? before : before.slice(0, start)) if (!assignmentOf(word)) itself(word)
  if (start >= 0) {
    // An option there is one of what stands before it, like env --chdir=../other.
    const rest = before.slice(start)
    const [first = '', ...given] = rest[0]?.startsWith('-') ? ['', ...rest] : rest
    itself(first)
    for (const value of argumentsIn(given, programOf(first))) values.push(value)
  }
  itself(path)
  // Which program that is only the shell knows.
  if (!path.includes('/') && isOfShell(path)) values.push({ key: null, value: path, program })
  if ([...before, path].some((word) => FEEDS.has(plainProgramOf(word))))
    values.push({ key: null, value: FED, program, isUnread: true })
  for (const value of argumentsIn(isDeclared ? args.filter((word) => !assignmentOf(word)) : args, program))
    values.push(value)
  if (!one.isMaybe && !one.isElsewhere) return values
  const known = new Map<Value, Value>()
  for (const value of values) if (!known.has(value)) known.set(value, { ...value, ...how })
  return values.map((value) => known.get(value) ?? value)
}

/** The variables to which a command like export gives a value. */
const declaredIn = (args: readonly string[]): [string, string][] =>
  args.flatMap((word): [string, string][] => {
    const set = assignmentOf(word)
    return set ? [[set.name, set.value]] : []
  })

/** What a program is given, each value with its option. */
function argumentsIn(args: readonly string[], program: string): Value[] {
  const values: Value[] = []
  let before: readonly string[] = []
  /** Words that come again with the same before them, each as one value. */
  const same = new Map<string, Value>()
  const remote = REMOTE.get(program)
  const letters = remote ?? shortOf(program)
  const add = (key: string, value: string) =>
    values.push(...(remote === undefined ? [{ key, value, program, after: before }] : ofSsh(key, value, program)))
  let option: string | null = null
  /** Whether the option is known to take a value. Else the word after it counts as both. */
  let takes = false
  for (const word of args) {
    // After the computer and the first word of a command come only words of that command, which runs there.
    const isThere = RUNS_THERE.has(program) && before.length > 1
    if (option !== null && takes && (remote !== undefined || !word.startsWith('-'))) {
      add(option, word)
      option = null
      continue
    }
    const stuck = isThere ? null : stuckIn(word, letters)
    const found = stuck ?? optionOf(word)
    if (found === null) {
      const value = (option === null ? same.get(word) : undefined) ?? {
        key: option,
        value: word,
        program,
        after: before,
      }
      values.push(value)
      // What command of the program it is, its first words say.
      if (before.length < 12) before = [...before, word]
      else if (option === null) same.set(word, value)
      option = null
      continue
    }
    if (found.value !== undefined) add(found.name, found.value)
    option = found.value === undefined ? found.name : null
    takes =
      !isThere &&
      (stuck !== null || (remote === undefined ? saysWhere(found.name, program) : found.name in LONG_OF_SSH))
  }
  return values
}

/** An option of one letter, alone or with its value right behind it, like -Rme/shop, also after others without one. */
function stuckIn(word: string, letters: string): { name: string; value?: string } | null {
  if (letters === '' || word[0] !== '-') return null
  for (let at = 1; PLAIN.has(word[at] ?? ''); at++) {
    const name = word[at] ?? ''
    if (!letters.includes(name)) continue
    const value = word.slice(at + (word[at + 1] === '=' ? 2 : 1))
    return value === '' ? { name } : { name, value }
  }
  return null
}

const shortOf = (program: string): string =>
  CONTAINERS.has(program)
    ? 'cHt'
    : Object.keys(OPTIONS.get(program) ?? {})
        .filter((name) => name.length === 1)
        .join('')

const endsWithOne = (name: string, ends: readonly string[]): boolean => ends.some((end) => name.endsWith(end))
const isOfSettings = (name: string): boolean => endsWithOne(name, SETTINGS) || ENV_FILES.has(name)

/** Whether the value of an option, by its long name, is one that Vecdo looks for. */
function saysWhere(option: string, program: string): boolean {
  const name = nameOf(option, program)
  return WHOSE.has(name) || MILD.has(name) || isOfSettings(name) || endsWithOne(name, SIGNS_IN)
}

const JOINS = lettersOf('_-')
const serviceIn = (name: string): string => SERVICES.find((service) => name.startsWith(service)) ?? ''

/** What an option, a variable or a field is called, whatever service it belongs to. `after`: as in `Value`. */
function nameOf(key: string, program?: string | null, after: readonly string[] = []): string {
  if (key === '') return ''
  // Before the command of docker they say where it goes, and of a build the image, but else -t is a terminal.
  if (CONTAINERS.has(program ?? '')) {
    if (key === 't' || key === 'tag') return after.includes('build') ? 'image' : key
    if (key === 'c' || key === 'H') return after.length > 0 ? key : key === 'c' ? 'context' : 'host'
  }
  const named = OPTIONS.get(program ?? '')?.[key]
  if (named !== undefined) return named
  const name = without(folded(key), JOINS)
  return name.slice(serviceIn(name).length)
}

/** The long options of programs like ssh that name another program for the way there, or what is started there. */
const LONG_OF_SSH: Readonly<Record<string, 'way' | 'there'>> = {
  rsh: 'way',
  ssh: 'way',
  'rsync-path': 'there',
  server: 'there',
}

const AFTER_NAME = lettersOf([...BLANKS, '='].join(''))
/** A setting of ssh by its name in small letters, with its value. */
function settingOfSsh(text: string): { name: string; value: string } {
  const from = endOf(text, BLANKS)
  const end = nextOf(text, AFTER_NAME, from)
  return { name: folded(text.slice(from, end)), value: text.slice(endOf(text, AFTER_NAME, end)).trim() }
}

/** Whether a program is told to use ssh as it is, with settings that change neither where that goes nor what runs. */
function isPlainSsh(text: string): boolean {
  if (text.includes('`') || text.includes('$(')) return false
  let calls: Call[]
  try {
    calls = callsIn(text)
  } catch {
    return false
  }
  const [program, ...words] = calls.length === 1 && calls[0] ? calls[0].words : []
  if (program !== 'ssh') return false
  for (let n = 0; n < words.length; n++) {
    const word = words[n] ?? ''
    const at = word[0] === '-' ? endOf(word, ALONE_OF_SSH, 1) : 0
    if (at === 0 || word.length < 2) return false
    if (at === word.length) continue
    const letter = word[at] ?? ''
    const value = word.slice(at + 1) || words[++n]
    if (value === undefined) return false
    if (letter === 'o' ? !HARMLESS.has(settingOfSsh(value).name) : !VALUED_OF_SSH.has(letter)) return false
  }
  return true
}

/** What an option of ssh, or of a program that uses it, says of where it goes. */
function ofSsh(key: string, value: string, program: string): Value[] {
  const unread: Value[] = [{ key, value, program, isUnread: true }]
  const hosts = (text: string): Value[] =>
    text.split(',').map((one) => ({ key: 'host', value: withPort(one).host, program }))
  if (LONG_OF_SSH[key] === 'there') return unread
  if (LONG_OF_SSH[key] === 'way' || (key === 'e' && program === 'rsync')) return isPlainSsh(value) ? [] : unread
  if (key === 'J' || key === 'W') return hosts(value)
  if (key === 'F') return [{ key: 'config', value, program }]
  // Another program in the place of ssh, and of ssh itself only the socket of a connection.
  if (key === 'S') return program === 'ssh' ? [] : unread
  if (key !== 'o') return []
  const setting = settingOfSsh(value)
  if (setting.name === 'hostname' || setting.name === 'proxyjump') return hosts(setting.value)
  return HARMLESS.has(setting.name) ? [] : unread
}

const TOKENS = setOf('--token --auth --auth-token --api-key')
/** Whether a variable is the value of a token's option, in quotes, like in --token "$FLY_TOKEN". */
function isOfToken(line: string, from: number): number | null {
  const one = variableAt(line, from)
  const gap = from - 2
  if (one?.rest !== '' || line[from - 1] !== '"' || line[one.end] !== '"') return null
  if (line[gap] !== ' ' && line[gap] !== '=') return null
  let start = gap
  while (DASHED.has(line[start - 1] ?? '')) start--
  return BLANKS.has(line[start - 1] ?? '') && TOKENS.has(line.slice(start, gap)) ? one.end : null
}

/**
 * Whether a line says all that it does: without a variable or another command in it, but one that is a token's value, and
 * without what makes several words of one, like {a,b}, or adds some that stand elsewhere, like xargs.
 */
export function isWrittenOut(line: string): boolean {
  if (line.includes('`')) return false
  for (let at = line.indexOf('$'); at >= 0; ) {
    const end = isOfToken(line, at)
    if (end === null) return false
    at = line.indexOf('$', end)
  }
  for (let at = line.indexOf('%'); at >= 0; at = line.indexOf('%', at + 1)) {
    const end = endOf(line, NAME, at + 1)
    if (end > at + 1 && line[end] === '%') return false
  }
  try {
    return !callsIn(line).some(
      ({ words, marked }) =>
        words.some((word, n) => FEEDS.has(programOf(word)) && n + 1 < words.length) ||
        // Of a word with braces outside quotes the reader of the shell makes each of them, but where it counts.
        [...(marked ?? [])].some(([word, as]) => as === null || (as.includes(`${SPREADS}{`) && isSpread(word))),
    )
  } catch {
    return false
  }
}

/** Whether some words stand among others from a place on, one right after the other. `*`: any word. */
const standAt = (some: readonly string[], words: readonly string[], at: number): boolean =>
  at + some.length <= words.length && some.every((word, n) => word === '*' || word === words[at + n])

/**
 * Whether a program with these words sets where later ones go, whatever options stand between them. More words never take
 * that back: one that only shows what is set, like `configure list`, is none itself, and says nothing of the others.
 */
function setsWhere(path: string, args: readonly string[]): boolean {
  const program = itsName(path)
  const given = args.filter((word) => word === '-' || !word.startsWith('-'))
  // Start-Process of PowerShell takes all of them as one.
  const words = given.length === 1 ? wordsIn(given[0] ?? '') : given
  if (SWITCH.has(program)) return words.length > 0
  if (PACKAGE_MANAGERS.has(program)) {
    const isPlaceOf = (word: string) => {
      const [name = ''] = folded(word).split('=')
      return name.endsWith('registry') || name.includes('_auth')
    }
    return words.some((_, at) => standAt(['config', 'set'], words, at)) && words.some(isPlaceOf)
  }
  const isOne = (all: Commands, at: number) => all.get(program)?.some((some) => standAt(some, words, at)) === true
  return words.some((_, at) => isOne(SETS, at) && !isOne(SHOWS, at))
}

const BETWEEN = lettersOf([...BLANKS, '"\'`;|&(){}<>!\\'].join(''))
/** Whether one that a line starts does so. Of what nobody can read the words tell it, wherever they stand. */
function doesSet(one: Found): boolean {
  if (!isUnread(one)) return setsWhere(one.program, one.args)
  const words = partsBetween(one.unread, BETWEEN)
  // Behind the first of a name stands all that stands behind the next one too, and more words never make less of it.
  const looked = new Set<string>()
  return words.some((word, at) => {
    const name = itsName(word)
    if (looked.has(name)) return false
    looked.add(name)
    return isKnown(name) && setsWhere(word, words.slice(at + 1))
  })
}

/** Whether a command sets where later ones go, like `vercel link` for a deploy, however it is started. */
export function setsPlace(line: string): boolean {
  const found = startedIn(line, 'sh', isKnown)
  // Where a part of it cannot be read, all of its words are looked at, wherever they stand.
  return found.some(doesSet) || (found.some(isUnread) && doesSet({ unread: line }))
}

/**
 * What a text sets for the commands in it: another folder, a variable (`key`) like FLY_APP, or what `setsPlace`. `goes`: it
 * says where each of them goes, and else only where a command has that variable, or is another one than it.
 */
interface Setting {
  text: string
  key?: string
  goes: boolean
}

const INLINE = lettersOf(' \t')
/** Where a text gives the name of a program that finds a folder to a function of its own, like cd() { … } or function pwd. */
function findersOf(text: string): Setting[] {
  const found: Setting[] = []
  let before = { word: '', from: 0 }
  for (let from = nextOf(text, DOTTED); from < text.length; ) {
    const end = endOf(text, DOTTED, from)
    const word = text.slice(from, end)
    const opens = endOf(text, INLINE, end)
    const isNamed = text[opens] === '(' && text[endOf(text, INLINE, opens + 1)] === ')'
    if (FINDERS.has(word) && text[from - 1] !== '/' && (isNamed || before.word === 'function')) {
      const start = before.word === 'function' ? before.from : from
      const close = text.indexOf('}', end)
      found.push({ text: text.slice(start, close < 0 || close > end + 200 ? end + 200 : close + 1), goes: true })
    }
    before = { word, from }
    from = nextOf(text, DOTTED, end)
  }
  return found
}

function settingsIn({ text, dialect }: ShellText, depth = 0): Setting[] {
  // Only sh tells large letters in the name of a variable from small ones.
  const isFrom = (key: string) => (dialect === 'sh' ? FROM_WHERE.has(key) : FROM_WHERE_FOLDED.has(folded(key)))
  // Without export only what the shell itself puts into the command gets there, or a name that is there already.
  const says = (key: string, isExported = false) =>
    isFrom(key) || ((isExported || serviceIn(without(folded(key), JOINS)) !== '') && saysWhere(key, ''))
  // What it calls like that itself finds what it wants, so then nobody can tell its own folder from another one.
  const named = findersOf(text)
  const reader = new Reader(isKnown)
  const settingsOf = (call: Call): Setting[] => {
    // A file that it writes with > says nothing of where a command goes.
    const words = dialect === 'sh' ? ownWords(call) : asInSh(call, dialect)
    // What eval runs is read as a text of its own, unless something comes into it that its commands may read.
    const itself = runs(words)
    if (itself.path === 'eval' && call.stdin === '' && !call.piped && !itself.args.some(isOfShell))
      return depth < MOST_EVALS
        ? settingsIn({ text: itself.args.join(' '), dialect }, depth + 1)
        : [{ text: wordsShown(words), goes: true }]
    const [first, ...inside] = startedBy(words, call, reader, itself)
    if (!first || isUnread(first)) return []
    const { program, args } = first
    const all = (goes: boolean): Setting[] => [{ text: wordsShown(words), goes }]
    const isDeclared = DECLARES.has(program)
    // What npx or env -S runs is another program: a folder and a variable of its own end with it.
    const isInside = inside.some((one) => one.isApart && (isUnread(one) ? !one.isMaybe || doesSet(one) : doesSet(one)))
    // A value that may be a command is no other program that runs now.
    const isOnlySet = isDeclared || (program === '' && inside.every((one) => one.isMaybe))
    if (isInside && !isOnlySet) return [{ text: shownWith(call, words), goes: false }]
    if (doesSet(first)) return all(false)
    if (isOnlySet) {
      // Which ones it gives a value, only somebody knows who reads that too, like in export $(cat prod.env).
      if (isDeclared && args.some((word) => isOfShell(word.split('=')[0] ?? ''))) return all(true)
      const isExported = words.some((word) => BEFORE.has(word) || clusterOf(word)?.includes('x'))
      return words.flatMap((word) => {
        const set = assignmentOf(word)
        if (!set) return []
        const said = set.value === '' ? word : `${word.slice(0, -set.value.length)}${wordsShown([set.value])}`
        return [{ text: said, key: set.name, goes: isInside || says(set.name, isExported) }]
      })
    }
    if (program === 'eval' && depth < MOST_EVALS && !args.some(isOfShell))
      return settingsIn({ text: args.join(' '), dialect }, depth + 1)
    const to = args.filter((word) => !word.startsWith('-'))
    // Its own folder says nothing of where a script goes, but what is up from there does.
    const stays =
      named.length === 0 && to.length > 0 && to.every((word) => word === '.' || leadsFrom(word)?.to.length === 0)
    const isGiven = GIVES.has(program) && to.some((word) => says(word))
    const isRenamed = program === 'alias' && to.some((word) => FINDERS.has(assignmentOf(word)?.name ?? ''))
    return (MOVES.has(program) ? !stays : isGiven || isRenamed) ? all(true) : []
  }
  /** The same command sets the same, however often it stands there. */
  const known = new Map<string, readonly Setting[]>()
  try {
    const settings = callsIn(text, dialect).flatMap((call): readonly Setting[] => {
      const key = isAlone(call) ? JSON.stringify(call.words) : null
      const found = (key === null ? undefined : known.get(key)) ?? settingsOf(call)
      if (key !== null) known.set(key, found)
      return found
    })
    return [...named, ...settings]
  } catch {
    return named
  }
}
/** So many eval in one another somebody still oversees. */
const MOST_EVALS = 3

const HIDES = lettersOf('@')
/** What a command of PowerShell or cmd sets for those after it, as sh says the same. */
function asInSh(call: Call, dialect: Dialect): string[] {
  const all = call.words.map((word) => word.replaceAll('\\', '/'))
  const named = all.slice(0, ownWords(call).length)
  const [first = ''] = named
  const own = folded(first)
  const [target = '', ...given] = own === 'set-item' || own === 'set-variable' ? named.slice(1) : named
  const isEnv = own !== 'set-variable' && ['$env:', 'env:'].find((start) => folded(target).startsWith(start))
  if (isEnv || (own === 'set-variable' && folded(target) === 'pwd')) {
    const { before: name, after } = cutAt(target.slice(isEnv ? isEnv.length : 0), EQUALS)
    const value = [...(after ? [after] : []), ...(given[0] === '=' ? given.slice(1) : given)]
    if (isOf(name, NAME) && (value.length > 0 || after !== undefined)) return ['export', `${name}=${value.join(' ')}`]
  }
  if (dialect === 'cmd' && without(own, HIDES) === 'set') return ['export', named.slice(1).join(' ')]
  const goes = goesTo(named, dialect)
  if (goes !== undefined) return ['cd', goes]
  // What a script of theirs sets stays after it, as after source.
  const script = named.find((word) => without(folded(word), HIDES) !== 'call') ?? ''
  return endsWithOne(folded(script), ['.ps1', '.cmd', '.bat']) ? ['source', script] : all
}

const QUOTES = lettersOf('"\'\\')
/** A text as somebody reads it, whatever quotes stand around it. */
const read = (text: string) => inOneLine(without(text, QUOTES))

/** What stands around the variables of a text, without the quotes of each. */
function partsAround(text: string): string[] {
  const parts: string[] = []
  let from = 0
  for (const one of variablesIn(text)) {
    parts.push(text.slice(from, Math.max(from, text[one.from - 1] === '"' ? one.from - 1 : one.from)))
    from = text[one.end] === '"' ? one.end + 1 : one.end
  }
  return [...parts, text.slice(from)]
}

/** Whether a command is another one with the values of its variables, which the engine reads besides as far as it can. */
function isWithValues(command: string, other: string): boolean {
  const [first = '', ...parts] = partsAround(command)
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
    const used = new Set(namesUsedIn(command))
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
  const plain = withHome(value, '~')
  if (STREAMS.has(plain)) return []
  const path = plain.startsWith('~') ? join(homedir(), plain.slice(1)) : resolve(own.folder, plain)
  const known = [...own.folders, own.folder, ...(isSetting ? [] : passing(own.folder))]
  if (known.some((folder) => isInside(folder, path))) return []
  return [{ text: value, ways: waysOf(path) }]
}

const SIGNS = lettersOf([...BLANKS, '_/.:-'].join(''))
/** Whether a value is a name of the project, alone or with more, like shop-api of Shop. */
const isOwn = (value: string, { names }: Own) => {
  const said = partsBetween(value, SIGNS).join(' ')
  return names.some((name) => name.trim().length >= 3 && saysName(said, name))
}

const isDrive = (value: string): boolean =>
  ABC.has(value[0] ?? '') && value[1] === ':' && (value.length === 2 || value[2] === '/')
/** Whether a path says from where it goes, or leaves the folder where it begins. */
const isAway = (value: string): boolean =>
  value[0] === '/' ||
  value[0] === '~' ||
  (isDrive(value) && value.length > 2) ||
  variableAt(value, 0)?.name === 'HOME' ||
  (value.includes('..') && value.split('/').includes('..'))

const COLON = lettersOf(':')
const EQUALS = lettersOf('=')
/** Whether a value has the login of an account in it, as a header of a request or as a setting of npm. */
function hasLogin(value: string): boolean {
  if (!value.includes(':') && !value.includes('=')) return false
  const { before, after } = cutAt(value, COLON)
  const header = folded(before.trim())
  if (
    after !== undefined &&
    (LOGIN_HEADERS.has(header) || (isOf(header, DASHED) && endsWithOne(header, ENDS_LOGIN_HEADER)))
  )
    return true
  const parts = folded(value).split('=')
  return parts.slice(0, -1).some((part) => endsWithOne(part, LOGIN_SETTINGS))
}

/** Whether a package goes where everybody's do. */
function isUsual(value: string): boolean {
  if (!value.includes('.')) return value.length === 4 && folded(value) === 'pypi'
  const name = folded(value)
  const plain = name.startsWith('https://') ? name.slice(8) : name
  return USUAL.has(plain.endsWith('/') ? plain.slice(0, -1) : plain)
}

/** Whether what comes next says where later commands go, like behind firebase use. */
const isSwitch = (program: string, after: readonly string[]): boolean =>
  SWITCHES.get(program)?.some((words) => {
    const last = words.length === 0 ? after : after.slice(-words.length)
    return last.length === words.length && words.every((word, n) => word === '*' || word === last[n])
  }) === true

/** The repository in a path of the API of GitHub, like repos/me/shop/pages. */
function ofApi(value: string): string | null {
  const [repos, owner = '', name = ''] = (value[0] === '/' ? value.slice(1) : value).split('/')
  const plain = name.slice(0, endOf(name, DOTTED))
  return repos === 'repos' && isOf(owner, DOTTED) && plain !== '' ? `${owner}/${plain}` : null
}

const OF_SETTINGS = lettersOf('/~.')
function placesIn({ key, value, program, isProgram, isUnread, after = [], isElsewhere }: Value, own: Own): Place[] {
  if (value === '') return []
  const cut = { text: value.length > 120 ? `${value.slice(0, 120)}…` : value }
  if (isUnread) return [{ ...cut, ways: [] }]
  // Where it lies on another computer says nothing of this one.
  if (isProgram)
    return isElsewhere || isInstalled(value) || !(isAway(value) || value[0] === '$') ? [] : pathOf(value, own)
  if (program !== null && ((isOfShell(value) && isOfShell(withHome(value, ''))) || isOfCmd(value)))
    return [{ text: value.includes('$(') || value.includes('`') ? 'what another command prints' : value, ways: [] }]
  const name = nameOf(key ?? '', program, after)
  // The account of a password or a key nobody can tell from it. A tool has none in what it is given.
  if (program !== null && ((endsWithOne(name, SIGNS_IN) && !name.startsWith('no')) || hasLogin(value)))
    return [{ text: 'whose password or key it has', ways: [] }]
  if (key !== null && WAYS_OF_SSH.has(folded(key))) return isPlainSsh(value) ? [] : [{ ...cut, ways: [] }]
  if (program === 'git' && name === 'setting') return ofSetting(value, own)
  const isOfWindows = isDrive(value) && sep === '/'
  if (isOfSettings(name) && hasOne(value, OF_SETTINGS) && !isOfWindows) return pathOf(value, own, true)
  if (isUsual(value)) return []
  // Anybody can have a host with the name of the project in it, so none is the project's own by that.
  const online = (host: string, real = host): Place[] => {
    if (isHere(real)) return []
    if (isForge(real, own)) return ofRepository(value, cut.text, own)
    const plain = folded(host).startsWith('www.') ? host.slice(4) : host
    // One that goes elsewhere than it looks is only named as it stands.
    return [{ ...cut, ways: folded(host) === folded(real) ? [value, host, plain] : [value] }]
  }
  const address = addressOf(value)
  if (address === 'unread') return [{ ...cut, ways: [] }]
  if (address) return address.scheme === 'file' ? [] : online(address.host, address.real)
  const isRemote = REMOTE.has(program ?? '')
  const signIn = signInOf(value)
  if (signIn && (isRemote || isHostName(signIn.host) || isNumbered(signIn.host))) {
    const { user, host, path } = signIn
    // git@github.com:me/shop.git names a repository, and nobody writes the rest.
    if (user === 'git' && path) return ofRepository(value, cut.text, own)
    return [{ ...cut, ways: isRemote ? [value, `${user}@${host}`, host] : [value] }, ...remote(path)]
  }
  if (isRemote) {
    const there = pathThere(value)
    if (there) return [{ ...cut, ways: [value, there.host] }, ...remote(there.path)]
    if (TAKES_COMPUTER.has(program ?? '') && after.length === 0) return [{ ...cut, ways: [value] }]
  }
  const isPushed = CONTAINERS.has(program ?? '') && after[after[0] === 'image' ? 1 : 0] === 'push' && key !== 'platform'
  if (isPushed || name === 'image') return ofImage(value, cut.text, own)
  if (program === 'git' && after.at(-1) === 'push' && name !== 'word' && isOf(value, DOTTED))
    return ofRemote(value, own)
  if ((name === 'repo' || name === 'repository') && (repositoryIn(value) !== null || isOf(value, DOTTED)))
    return ofRepository(value, cut.text, own)
  if (isSwitch(program ?? '', after)) {
    if (value.includes('/') && repositoryIn(value) !== null) return ofRepository(value, cut.text, own)
    return isOwn(value, own) ? [] : [{ ...cut, ways: [value] }]
  }
  // Of gh api repos/me/shop/pages too. Where that has only a number or an id, nobody can tell which repository it is.
  const api = program === 'gh' ? ofApi(value) : null
  if (api !== null) return ofRepository(isPlainAddress(value) ? api : value, cut.text, own)
  if (program === 'gh' && after[0] === 'api') {
    const [first] = (value[0] === '/' ? value.slice(1) : value).split('/')
    if (first === 'graphql' || first === 'repositories')
      return [{ text: `which repository ${cut.text} is about`, ways: [] }]
  }
  const bare = LOCAL.has(program ?? '') || name === 'word' ? null : bareHost(value)
  if (bare) {
    const { host, rest } = bare
    // The disk is asked only of what may be a host, and not of each word of a long line.
    const isFile = () => FILES.has(folded(host.slice(host.lastIndexOf('.') + 1))) || existsSync(join(own.folder, host))
    const isHost = isNumbered(host) || (isHostName(host) && !isFile())
    if ((isHost || isHere(host)) && (rest !== undefined || ONLINE.has(program ?? '') || !isOwn(host, own)))
      return online(host)
  }
  if (isElsewhere && isAway(value)) return []
  // Of Windows, and nowhere else is there such a path.
  if (isOfWindows) return [{ ...cut, ways: [value] }]
  if (isAway(value)) return pathOf(value, own)
  if (MILD.has(name) && program !== null && isOf(value, DOTTED)) return [{ ...cut, ways: [value], isMild: true }]
  if (!WHOSE.has(name)) return []
  // Of a tool an id is all that it is given, and its owner never sees that: the check is told that nobody named it.
  if (program === null && name.endsWith('id')) return []
  if (name === 'remote' && value === 'origin') return []
  const owner = folded(value[0] === '@' ? value.slice(1) : value)
  if (OWNERS.has(name) && own.repositories.some((one) => ownerOf(one).split('/').at(-1) === owner)) return []
  // Whose repository it is says more than a name that is like that of the project, where Vecdo knows the own one.
  const isNamedSo = isOwn(value, own) && !(name === 'owner' && own.repositories.length > 0)
  return isNamedSo ? [] : [{ ...cut, ways: [value] }]
}

const WAYS_OF_SSH = setOf('git_ssh git_ssh_command rsync_rsh')

/** Folders of another computer that hold nothing for long, and the home folder of who signs in there. */
const PASSING = setOf('~ ~/ . ./ /tmp /tmp/ /var/tmp /var/tmp/')
function remote(path: string | undefined): Place[] {
  if (path === undefined || path === '' || PASSING.has(path)) return []
  const isPassing = ['/tmp/', '/var/tmp/'].some((folder) => posix.normalize(path).startsWith(folder))
  return isPassing ? [] : [{ text: path, ways: [path] }]
}

const isForge = (host: string, { repositories }: Own) =>
  isOfEverybody(host) || repositories.some((one) => one.startsWith(`${folded(host)}/`))

/** Whose a repository is, with its host where it has one: me of me/shop. */
const ownerOf = (repository: string) => repository.slice(0, repository.lastIndexOf('/'))

const OF_REPOSITORY = lettersOf('/:')
const withoutGit = (name: string): string => (folded(name).endsWith('.git') ? name.slice(0, -4) : name)

/**
 * A repository that a line names, by its address or as gh takes it, where it is not one of the task's own. One of somebody
 * else may be called the same, so its name alone names only one of an owner whose repositories the task works in.
 */
function ofRepository(value: string, text: string, own: Own): Place[] {
  const repository = repositoryIn(value)
  if (repository !== null && own.repositories.includes(repository)) return []
  const name = withoutGit((repository ?? value).split('/').at(-1)?.split(':').at(-1) ?? value)
  const isOfOthers =
    hasOne(value, OF_REPOSITORY) &&
    (repository === null || !own.repositories.some((one) => ownerOf(one) === ownerOf(repository)))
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

const SECTIONS = setOf('url include includeif remote credential')
/** A setting that git gets in the line itself, like -c remote.origin.url=…, with which it may go anywhere. */
function ofSetting(value: string, own: Own): Place[] {
  const { before, after = '' } = cutAt(value, EQUALS)
  const name = folded(before)
  const [section = ''] = name.split('.')
  if (section === 'remote' && name.endsWith('url') && after !== '')
    return placesIn({ key: 'url', value: after, program: 'git' }, own)
  const isWay =
    (SECTIONS.has(section) && name.includes('.')) ||
    ['core.sshcommand', 'core.gitproxy'].some((one) => name.startsWith(one)) ||
    (section === 'http' && name.includes('proxy'))
  return isWay ? [{ text: value, ways: [] }] : []
}

const OF_HOST = lettersOf('.:')
/** An image of a container, as host/me/shop:tag. One that names neither a host nor whose it is stays here. */
function ofImage(value: string, text: string, own: Own): Place[] {
  const digest = value.indexOf('@sha256:')
  const tagged = digest < 0 ? value : value.slice(0, digest)
  const tag = tagged.lastIndexOf(':')
  const plain = tag >= 0 && isOf(tagged.slice(tag + 1), DOTTED) ? tagged.slice(0, tag) : tagged
  const parts = plain.split('/')
  const isHost = parts.length > 1 && (hasOne(parts[0] ?? '', OF_HOST) || parts[0] === 'localhost')
  const host = isHost ? (parts.shift() ?? '') : ''
  if ((parts.length < 2 && host === '') || isHere(withPort(host).host)) return []
  const isForges = host === '' || isOfEverybody(host)
  const owner = folded(parts.slice(0, -1).join('/'))
  if (isForges && own.repositories.some((one) => ownerOf(one).split('/').at(-1) === owner)) return []
  return [{ text, ways: [value, plain, isForges ? parts.join('/') : host] }]
}

const GITHUB = setOf('github.com www.github.com')
/**
 * The repository that an address or a name like me/shop is of, as `Own.repositories` has them: also the address of a page
 * of it, like a pull request. `null` for none, and where it may be of another one than it looks.
 */
function repositoryIn(value: string): string | null {
  if (!isPlainAddress(value)) return null
  const address = addressOf(value)
  if (address === 'unread') return null
  if (address && (address.scheme === 'http' || address.scheme === 'https')) {
    const [owner, name] = address.path
    const found = name === undefined ? null : repositoryOf(`https://${address.real}/${owner}/${name}`)
    return found === null ? null : repositoryNamed(found)
  }
  const found = repositoryOf(value)
  if (found !== null) return repositoryNamed(found)
  const all = withoutGit(value).split('/')
  const parts = GITHUB.has(folded(all[0] ?? '')) ? all.slice(1) : all
  const isName = (part: string) => isOf(part, DOTTED) && DASHED.has(part[part[0] === '.' ? 1 : 0] ?? '')
  return parts.length > 1 && parts.length < 4 && parts.every(isName) ? repositoryNamed(parts.join('/')) : null
}

const UNREAD: Place = { text: 'a line that Vecdo cannot read', ways: [] }
const TOO_MANY: Place = { text: `more than ${MOST_PLACES} places in one line`, ways: [] }
const LEFT_OPEN: Place = { text: 'a quote or a text that is still open where the line ends', ways: [], isMild: true }

const OF_NAMES = lettersOf([...DOTTED, '@+ '].join(''))
/**
 * Whether a value in a script says no other place: it finds its own folder, the one where it runs or where its repository
 * begins, or what lies there, or it only goes up from its own folder, which may still be in the task. A folder never says
 * whose something is, nor what is unread.
 */
function isFound({ key, value, program, isUnread, after }: Value): boolean {
  const found = isUnread || WHOSE.has(nameOf(key ?? '', program, after)) ? null : leadsFrom(value)
  // What dirname gets is told with the word that has its $( … ).
  if (found === null || FINDS.has(program ?? '')) return found !== null
  const { from, to } = found
  return (
    to.every((part) => part !== '..' && isOf(part, OF_NAMES)) || (from === OWN && to.every((part) => part === '..'))
  )
}

const HIDDEN = lettersOf('.~$')
/**
 * All places, accounts and people that a line names and that are not the task's own, each once, also in what it runs from a
 * script (`ranIn`). What a variable is there nobody can write out, so of that only the check is told.
 */
export function placesOf(line: string, own: Own, ran: readonly string[] = []): Place[] {
  const { values, isOpen } = valuesIn(line)
  if (values === null) return [UNREAD]
  const inside = ran.flatMap((one) => valuesIn(one).values ?? [])
  const places = new Map<string, Place>()
  // One that surely is one stays that, whatever else may start it too.
  const add = (place: Place) => {
    if (!place.isMild || !places.has(place.text)) places.set(place.text, place)
  }
  const known = new Map<Value, readonly Place[]>()
  const look = (value: Value, isInside: boolean) => {
    const found =
      known.get(value) ??
      (isInside && isFound(value) ? [] : placesIn(value, own)).map((place) =>
        // Whether that runs at all, or what it is in a script, nobody here can tell, so the check is told of it.
        value.isMaybe || (isInside && place.ways.length === 0) ? { ...place, isMild: true as const } : place,
      )
    known.set(value, found)
    for (const place of found) add(place)
  }
  for (const value of inside) look(value, true)
  if (isOpen) add(LEFT_OPEN)
  for (const value of values) look(value, false)
  if (places.size === 0) return []
  if (places.size > MOST_PLACES) return [TOO_MANY]
  const names = [...values, ...inside].map(({ value }) => basename(value))
  const within = [...new Set(names.filter((name) => name !== '' && !HIDDEN.has(name[0] ?? '')))].slice(0, MOST_NAMES)
  return [...places.values()].map((place) => ({ ...place, within }))
}

/** The same of whole paths that Vecdo found itself, like those of a copy (copies.ts): where it goes, and what it takes. */
export const placesAt = ({ goes, takes }: { goes: readonly string[]; takes: readonly string[] }, own: Own): Place[] => [
  ...takes.flatMap((path) => pathOf(path, own).map((place) => ({ ...place, isTaken: true as const }))),
  ...goes.flatMap((path) => pathOf(path, own)),
]

/**
 * The same of the addresses to which a push goes, as the settings of git have them (pushes.ts). Only one that surely is a
 * repository of the project itself, or lies on this computer with the task or for a moment, is no place that somebody has to
 * name: not one that is only called like the project. Of another one of the same owner the check is told.
 */
export const placesTo = (addresses: readonly string[], own: Own): Place[] =>
  addresses.flatMap((value) => {
    const repository = repositoryIn(value)
    if (repository !== null && own.repositories.includes(repository)) return []
    if (repository !== null && own.repositories.some((one) => ownerOf(one) === ownerOf(repository)))
      return [{ text: value, ways: [value, repository.split('/').at(-1) ?? ''], repository, isMild: true as const }]
    // A folder stands there as its system writes it, on Windows with other strokes than in a line.
    if (isAbsolute(value) && !isOfShell(value) && !isOfCmd(value)) return pathOf(value, own)
    const places = placesIn({ key: 'url', value, program: 'git' }, own)
    const address = addressOf(value)
    const isLocal = address !== null && address !== 'unread' && address.scheme !== 'file' && isHere(address.real)
    if (places.length > 0 || isAbsolute(value) || isLocal) return places
    return [{ text: value, ways: [value], ...(repository !== null && { repository }) }]
  })

/** A folder deeper than this from the top of the computer, or from the home folder, says itself which one it is. */
const DEEP = 2

const SLASHES = lettersOf('/\\')
const OF_ADDRESS = lettersOf([...NAME, '.+:@/?#=&~-'].join(''))
const ENDS_SENTENCE = lettersOf('.,:?')
/** A word without the number of a pull request behind it, like me/shop#12, and without the end of a sentence. */
function withoutNumber(word: string): string {
  const plain = cutEnd(word, ENDS_SENTENCE)
  const hash = plain.lastIndexOf('#')
  return hash >= 0 && isOf(plain.slice(hash + 1), DIGITS) ? plain.slice(0, hash) : plain
}

/**
 * Whether words name a place: as it is, or the folder in which it lies. Who names another file of that folder names
 * neither.
 */
export function namesPlace(said: string, { ways, within = [], repository }: Place): boolean {
  const words = slashedWords(said)
  const text = folded(words)
  const stands = (what: string, isPath = false) => standsIn(text, folded(what), isPath)
  if (repository !== undefined && text.includes(folded(basename(repository))))
    if (partsWith(words, OF_ADDRESS).some((word) => repositoryIn(withoutNumber(word)) === repository)) return true
  return ways.some((way) => {
    if (!hasOne(way, SLASHES)) return stands(way)
    const itself = cutEnd(way, SLASHES)
    if (text.includes(folded(`${itself}/`)) && within.some((name) => stands(`${itself}/${name}`, true))) return true
    const top = topOf(way)
    const folders = foldersOf(itself)
    // A path that does not say from where it goes is only that one.
    if (top === null) return folders.length >= DEEP && stands(itself, true)
    for (let deep = leastOf(itself); deep <= folders.length; deep++) {
      const up = folded(`${top}${folders.slice(0, deep).join('/')}`)
      // Where that is not in the words at all, no folder in it is.
      if (!text.includes(up)) return false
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

const OF_PATH = lettersOf([...NAME, '/-'].join(''))
const BEFORE_FILE = lettersOf([...NAME, '.~/\\$}:-'].join(''))
const BEFORE_PATH = lettersOf([...NAME, '.~/$}-'].join(''))
const isLonger = (text: string, at: number, letters: ReadonlySet<string>): boolean =>
  letters.has(text[at] ?? '') || (text[at] === '.' && NAME.has(text[at + 1] ?? ''))

/**
 * Whether words name exactly this file, by a path to it from the folder of the task or by its whole one: never by the name
 * alone of one that lies in a folder, nor by that folder, because another file may be called the same or lie beside it.
 * Behind a cd it is named from where that goes (said-folders.ts).
 */
export function namesFile(said: string, path: string, folder: string): boolean {
  const known = new Map<string | null, string[]>()
  return piecesOf(slashedWords(said), folder).some(({ words, from }) => {
    const paths = known.get(from) ?? pathsTo(path, from)
    known.set(from, paths)
    const isStart = (at: number) => !BEFORE_FILE.has(words[at - 1] ?? '')
    return paths.some((one) => standsBetween(words, one, isStart, (end) => !isLonger(words, end, OF_PATH)))
  })
}

const SLASH = lettersOf('/')
/** What stands before the first folder of a whole path, `null` where it does not say from where it goes. */
function topOf(path: string): string | null {
  const home = variableAt(path, 0)
  const start =
    path[0] === '~' ? 1 : home?.name === 'HOME' ? home.end : ABC.has(path[0] ?? '') && path[1] === ':' ? 2 : 0
  const end = endOf(path, SLASH, start)
  return end > start ? path.slice(0, end) : null
}
const foldersOf = (path: string): string[] =>
  path
    .slice(topOf(path)?.length ?? 0)
    .split('/')
    .filter(Boolean)

/** How many folders of a whole path, from its top, say which one it is: the home folder alone never does. */
function leastOf(path: string): number {
  if (path[0] === '~' || path[0] === '$') return 1
  const isInHome = isAbsolute(path) && isInside(homedir(), resolve(path))
  return isInHome ? foldersOf(homedir().split(sep).join('/')).length + 1 : DEEP
}

/**
 * Whether a text has this by itself, and not as a part of something longer, like db.example.com in db.example.com.evil. Both
 * in letters of one size (`folded`).
 */
function standsIn(text: string, what: string, isPath = false): boolean {
  const isStart = (at: number) =>
    isPath
      ? !BEFORE_PATH.has(text[at - 1] ?? '')
      : !DASHED.has(text[at - 1] ?? '') && !(text[at - 1] === '.' && NAME.has(text[at - 2] ?? ''))
  const isEnd = (end: number) =>
    !(isPath ? isLonger(text, text[end] === '/' ? end + 1 : end, OF_PATH) : isLonger(text, end, DASHED))
  return standsBetween(text, what, isStart, isEnd)
}

const GAPS = lettersOf([...BLANKS, '_-'].join(''))
/** Whether words have a name as people write it: large or small, and with or without the gaps in it. */
export function saysName(text: string, name: string): boolean {
  const said = folded(text)
  const [first = folded(name.trim()), ...more] = partsBetween(folded(name), GAPS)
  for (const at of placesWith(said, first)) {
    if (PLAIN.has(said[at - 1] ?? '')) continue
    let end = at + first.length
    for (const part of more) {
      const next = endOf(said, GAPS, end)
      end = end >= 0 && said.startsWith(part, next) ? next + part.length : -1
      if (end < 0) break
    }
    if (end >= 0 && !PLAIN.has(said[end] ?? '')) return true
  }
  return false
}

/**
 * How people say what a step does, in the words that they use for it, also in Burmese, which has no gaps between them:
 * `within` counts in a longer word too, and `whole` only by itself.
 */
const said = (within: string, whole = '') => ({ within: within.split('|'), whole: setOf(whole) })
const SAID: Partial<Record<Critical, ReturnType<typeof said>>> = {
  deploy: said(
    'deploy|restart|rollback|roll back|upload|တင်|လွှင့်|ကူး|ပိတ်|ဖွင့်',
    'prod production live server servers copy copies',
  ),
  publish: said('publish|release|ထုတ်|တင်|လွှင့်', 'npm store'),
  main: said('merge|ပေါင်း', 'main master push pushed pushes pushing'),
  unkept: said('delet|remov|drop|clear|clean|eras|empty|reset|ဖျက်|ရှင်း|ဖယ်|ဖြုတ်'),
  send: said('send|mail|post|messag|comment|reply|replies|invit|notif|ပို့|တင်|ရေး|ဖိတ်'),
  outside: said('copy|copies|install|move|guard|trash|delet|clean|ကူး|ထည့်|သွင်း|ရွှေ့|တင်|ဖျက်|ရှင်း|ဖယ်', 'put run'),
}

/** Words that stand in every line and every message, and say nothing of which step is meant. */
const COMMON = setOf(
  `this that these those with from into what when then your have will them they there here also more most some none true
  false null http https name type file files folder text data task tasks project projects user users value title body
  test tests code work done left need needs want please finish finished everything already`,
)

const SMALL = lettersOf('abcdefghijklmnopqrstuvwxyz0123456789')
/** The parts of a name like autoDeploy. */
function humpsOf(word: string): string[] {
  const parts: string[] = []
  let from = 0
  for (let at = 1; at < word.length; at++)
    if (SMALL.has(word[at - 1] ?? '') && ABC.has(word[at] ?? '') && !SMALL.has(word[at] ?? '')) {
      parts.push(word.slice(from, at))
      from = at
    }
  return [...parts, word.slice(from)]
}

/** Words of letters of a line or a message, small, of four letters at least, also those in one like autoDeploy. */
function plainWords(text: string): Set<string> {
  const all = partsWith(text, DASHED).flatMap((word) => [
    word,
    without(word, JOINS),
    ...partsBetween(word, JOINS).flatMap(humpsOf),
  ])
  const words = all.map((word) => word.slice(nextOf(word, ABC)).toLowerCase())
  return new Set(words.filter((word) => word.length >= 4 && !COMMON.has(word)))
}

/**
 * Whether words speak of a step at all, and not only of going on, like "do what is left", which would fit whatever a page
 * wants. That they ask for it says only the independent check.
 */
export function speaksOf(text: string, step: { line: string; kinds: readonly Critical[] }): boolean {
  const small = folded(inOneForm(text))
  const own = partsWith(small, NAME)
  const isSaid = ({ within, whole }: ReturnType<typeof said>) =>
    within.some((one) => small.includes(one)) || own.some((word) => whole.has(word))
  if (step.kinds.some((kind) => SAID[kind] && isSaid(SAID[kind]))) return true
  const line = [...plainWords(step.line.slice(0, MOST_LETTERS))]
  return [...plainWords(text)].some((word) => line.some((other) => other.startsWith(word) || word.startsWith(other)))
}
