import { existsSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { basename, dirname, join, resolve, sep } from 'node:path'
import type { Critical } from './full-permission.ts'
import { isInside } from './platform.ts'
import { ASSIGNMENT, callsIn, HOME_WORD, programOf } from './shell.ts'

// What a step says of where it goes, and whether words name that. An agent that text from outside fooled wants what the
// user asked for, but somewhere else: with their server, their team or their folder in the place of the one that was meant.
// Their words would still seem to fit, so what stands in the line and is neither the task's own nor in their words is
// found here, by Vecdo and without a model. It is no whole reader of all programs: what it finds only ever makes words
// count less, and the independent check reads the line itself (checker.ts).

/** One place, account or person to which a step goes, as its line has it, and all ways in which somebody writes it. */
export interface Place {
  text: string
  /** Empty for one that the line does not say, like a variable: no words name that. */
  ways: readonly string[]
  /** The names of what else stands in the line: with one of these after it, a folder is named too, because that goes there. */
  within?: readonly string[]
  /** It is what the step takes from there, or away, and not where it goes. */
  isTaken?: true
}

/** What belongs to a task, so that nobody has to name it. */
export interface Own {
  /** Its folders, and that of its project. */
  folders: readonly string[]
  /** Where the line runs. */
  folder: string
  /** The names of its project. */
  names: readonly string[]
}

const HOST = /^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/i
const ADDRESS = /^(?:\d{1,3}\.){3}\d{1,3}$/
const URL_OF = /^([a-z][a-z0-9+.-]*):\/\/(?:[^/@\s]*@)?([^/:?#\s]+)/i
const AT = /^[\w.+-]+@([\w.-]+?)(?::(.*))?$/s
const HERE = /^(?:localhost|127\.0\.0\.1|\[?::1\]?|0\.0\.0\.0)$/i
/** Programs whose words name another computer, by an address or by a name of the settings of ssh. */
const REMOTE = new Set(['ssh', 'scp', 'sftp', 'rsync', 'ssh-copy-id', 'mosh'])
const APPS = new Set(['fly', 'flyctl', 'heroku'])
/** Endings of files that look like the end of a host. */
const FILES =
  /\.(?:ya?ml|jsonc?|[cm]?[jt]sx?|html?|css|md|txt|sh|py|rb|go|rs|java|kt|swift|toml|lock|sql|dump|db|sqlite3?|zip|tar|t?gz|dmg|pkg|exe|msi|deb|rpm|apk|aab|ipa|png|jpe?g|svg|pdf|csv|xml|env|conf|cfg|ini|log|[ot]tf|woff2?|plist|jar|whl|wasm|map|gif|webp|mp[34]|docx?|xlsx?|pptx?)$/i
/** What the value after an option, in a variable or of a tool says: with which account, for whom or where. */
const WHOSE = new Set(
  `scope team teamid teamslug org orgid organization organizationid account accountid tenant tenantid project projectid
  projectname projectref site siteid app appid appname context kubecontext cluster namespace profile subscription
  registry bucket service servicename repo repository remote host hostname server url endpoint domain channel to cc
  bcc recipient recipients owner email`.split(/\s+/),
)
/** Of those the ones of which a person never sees the value, so that no words can name it: the check is told of it. */
const IS_ID = /id$/
/** Folders of the system in which its programs are. */
const PROGRAMS = ['/bin', '/sbin', '/usr/bin', '/usr/sbin', '/usr/local/bin', '/opt/homebrew/bin']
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
  /** Of an argument without an option: which it is, from 0. */
  nth?: number
}

/** The fields of what a tool is given, however deep. */
function fieldsOf(value: unknown, key: string | null, depth = 0): Value[] {
  if (typeof value === 'string') return [{ key, value, program: null }]
  if (typeof value === 'number') return [{ key, value: String(value), program: null }]
  if (depth > 6 || value === null || typeof value !== 'object') return []
  if (Array.isArray(value)) return value.flatMap((one) => fieldsOf(one, key, depth + 1))
  return Object.entries(value).flatMap(([name, one]) => fieldsOf(one, name, depth + 1))
}

/** The values in a line. `null`: Vecdo cannot read it. */
function valuesIn(line: string): Value[] | null {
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
    return callsIn(line).flatMap(({ words }) => {
      const values: Value[] = []
      const set = words.findIndex((word) => !ASSIGNMENT.test(word))
      const before = set < 0 ? words : words.slice(0, set)
      for (const word of before) {
        const [, key = '', value = ''] = ASSIGNMENT.exec(word) ?? []
        values.push({ key, value })
      }
      if (set < 0) return values
      const [first = '', ...args] = words.slice(set)
      const program = programOf(first)
      if (first.includes('/')) values.push({ key: null, value: first, program, isProgram: true })
      let option: string | null = null
      let nth = 0
      for (const word of args) {
        const [, name, value] = /^--?([\w-]+)(?:=(.*))?$/s.exec(word) ?? []
        if (name !== undefined) {
          if (value !== undefined) values.push({ key: name, value, program })
          option = value === undefined ? name : null
          continue
        }
        // Whether an option takes a value nobody here knows, so the word after one counts as both.
        values.push({ key: option, value: word, program, nth: nth++ })
        option = null
      }
      return values
    })
  } catch {
    return null
  }
}

/** The folders in which what Vecdo or a program puts away for a moment lies. */
const passing = () => [tmpdir(), '/tmp', '/private/tmp', '/var/tmp']

/** How people write a path: as a whole one, or from the home folder. */
export function waysOf(path: string, home = homedir()): string[] {
  const ways = [path]
  if (path !== home && isInside(home, path)) {
    const rest = path.slice(home.length + 1)
    ways.push(`~/${rest}`, `$HOME/${rest}`, `\${HOME}/${rest}`)
    if (rest.includes(sep)) ways.push(rest)
  }
  return ways
}

function pathOf(value: string, own: Own): Place[] {
  const plain = value.replace(HOME_WORD, '~')
  if (/^\/dev\/(?:null|std(?:in|out|err)|tty)$/.test(plain)) return []
  const path = plain.startsWith('~') ? join(homedir(), plain.slice(1)) : resolve(own.folder, plain)
  if ([...own.folders, own.folder, ...passing()].some((folder) => isInside(folder, path))) return []
  return [{ text: value, ways: waysOf(path) }]
}

/** Whether a value is a name of the project, alone or with more, like shop-api of Shop. */
const isOwn = (value: string, { names }: Own) =>
  names.some((name) => name.trim().length >= 3 && namePattern(name).test(value.replace(/[_/.:-]+/g, ' ')))

function placesIn({ key, value, program, isProgram, nth }: Value, own: Own): Place[] {
  if (value === '') return []
  if (isProgram) return PROGRAMS.includes(dirname(value)) ? [] : /^[/~$]|\.\./.test(value) ? pathOf(value, own) : []
  if (/[$`]/.test(value.replace(HOME_WORD, '')) && program !== null)
    return [{ text: /\$\(|`/.test(value) ? 'what another command prints' : value, ways: [] }]
  const cut = { text: value.length > 120 ? `${value.slice(0, 120)}…` : value }
  const [, scheme = '', host] = URL_OF.exec(value) ?? []
  if (host !== undefined)
    return HERE.test(host) || scheme.toLowerCase() === 'file' || isOwn(host, own)
      ? []
      : [{ ...cut, ways: [value, host, host.replace(/^www\./i, '')] }]
  const isRemote = REMOTE.has(program ?? '')
  const [, at, there] = AT.exec(value) ?? []
  if (at !== undefined && (isRemote || HOST.test(at) || ADDRESS.test(at))) {
    // git@github.com:me/shop.git names a repository, and nobody writes the rest.
    if (/^git@/.test(value) && there) return ofRepository(there.replace(/\.git$/, ''), cut.text, own)
    return [{ ...cut, ways: isRemote ? [value, value.split(':')[0] ?? value, at] : [value] }, ...remote(there)]
  }
  if (isRemote) {
    const [, alias, path] = /^([\w.-]+):(?!\/\/)(.*)$/s.exec(value) ?? []
    if (alias !== undefined) return [{ ...cut, ways: [value, alias] }, ...remote(path)]
    if (program === 'ssh' && nth === 0) return [{ ...cut, ways: [value] }]
  }
  if (ADDRESS.test(value.replace(/:\d+$/, ''))) return [{ ...cut, ways: [value, value.replace(/:\d+$/, '')] }]
  const bare = value.replace(/:\d+$/, '')
  if (HOST.test(bare) && !FILES.test(bare) && !existsSync(join(own.folder, value)) && !isOwn(bare, own))
    return [{ ...cut, ways: [value, bare] }]
  if (/^(?:\/|~|\$HOME|\$\{HOME\}|\.\.(?:\/|$))|\/\.\.(?:\/|$)/.test(value)) return pathOf(value, own)
  // One letter means something else to each program: these are gh, and those that start an app.
  const short = key === 'R' && program === 'gh' ? 'repo' : key === 'a' && APPS.has(program ?? '') ? 'app' : null
  const name = short ?? (key ?? '').toLowerCase().replace(/[_-]/g, '')
  if (!WHOSE.has(name.replace(/^(?:vercel|netlify|cloudflare|aws|npm|gcloud|google|fly|render)/, ''))) return []
  // Of a tool an id is all that it is given, and its owner never sees that: the check is told that nobody named it.
  if ((program === null && IS_ID.test(name)) || isOwn(value, own)) return []
  if (name === 'remote' && value === 'origin') return []
  if (/^repo(?:sitory)?$/.test(name)) return ofRepository(value, cut.text, own)
  return [{ ...cut, ways: [value] }]
}

const remote = (path: string | undefined): Place[] =>
  path === undefined || PASSING.test(path) ? [] : [{ text: path, ways: [path] }]

function ofRepository(value: string, text: string, own: Own): Place[] {
  const name = value.split('/').at(-1) ?? value
  return isOwn(name, own) ? [] : [{ text, ways: [value, name] }]
}

const UNREAD: Place = { text: 'a line that Vecdo cannot read', ways: [] }

/** All places, accounts and people that a line names and that are not the task's own, each once. */
export function placesOf(line: string, own: Own): Place[] {
  const values = valuesIn(line)
  if (values === null) return [UNREAD]
  const within = [...new Set(values.map(({ value }) => basename(value)).filter((name) => /^[^.~$]/.test(name)))]
  const places = new Map(values.flatMap((value) => placesIn(value, own)).map((place) => [place.text, place]))
  return [...places.values()].map((place) => ({ ...place, within }))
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
export function namesPlace(text: string, { ways, within = [] }: Place): boolean {
  return ways.some((way) => {
    if (!/[/\\]/.test(way)) return standsIn(text, way)
    const home = /^(?:~|\$HOME|\$\{HOME\})\//.exec(way)?.[0] ?? null
    const isWhole = home !== null || way.startsWith('/')
    const itself = way.replace(/[/\\]+$/, '')
    if (within.some((name) => standsIn(text, `${itself}/${name}`, true))) return true
    for (let up = itself; ; up = dirname(up)) {
      const parts = (home === null ? up : up.slice(home.length)).split('/').filter(Boolean)
      if (parts.length < (home !== null || isInHome(up) ? 1 : DEEP) || up === home?.slice(0, -1)) return false
      if (standsIn(text, up, true)) return true
      // A path that does not say from where it goes is only that one.
      if (!isWhole) return false
    }
  })
}

const isInHome = (path: string) => path !== homedir() && isInside(homedir(), path)

/** Whether a text has this by itself, and not as a part of something longer, like db.example.com in db.example.com.evil. */
function standsIn(text: string, what: string, isPath = false): boolean {
  const before = isPath ? '(?<![\\w.~/$}-])' : '(?<![\\w-]|\\w\\.)'
  const after = isPath ? '/?(?![\\w/-]|\\.\\w)' : '(?![\\w-]|\\.\\w)'
  return new RegExp(`${before}${escaped(what)}${after}`, 'i').test(text)
}

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')

/** A name as people write it: large or small, and with or without the gaps in it. */
export function namePattern(name: string): RegExp {
  const parts = name
    .trim()
    .split(/[\s_-]+/)
    .map(escaped)
  return new RegExp(`(?<![A-Za-z0-9])${parts.join('[\\s_-]*')}(?![A-Za-z0-9])`, 'iu')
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
  const line = plainWords(step.line)
  return [...plainWords(text)].some(
    (word) => line.has(word) || [...line].some((other) => other.startsWith(word) || word.startsWith(other)),
  )
}
