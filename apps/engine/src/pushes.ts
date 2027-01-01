import { cutAt, DIGITS, DOTTED, folded, isOf, lettersOf, PLAIN, partsBetween, partsWith, setOf } from './letters.ts'
import { inLine } from './vecdo-bot-lines.ts'

// What a `git push` writes and where it goes, read word by word from its command. An agent that text from outside fooled
// wants the push that the user asked for, but onto another branch, or to another server. So nothing here is guessed: a word
// that is not known to change nothing makes the whole push one that nobody can tell, and the user sees the line itself
// before a yes of theirs counts for it (their-pushes.ts). What the settings of its repository add, policy.ts finds.

/** Where a push goes and what it writes there, as far as its line and the settings of its repository say it for sure. */
export interface Push {
  /** The folder of the repository from which it goes. */
  folder: string
  /** It is the checkout of the task itself, whose settings are those of the user. An agent may have written any others. */
  isOfTask: boolean
  /** The addresses to which it goes, with the whole path of a repository on this computer. `null`: nobody can tell. */
  to: readonly string[] | null
  /** The name by which the settings have these, like origin, where the line does not give the address itself. */
  by?: string
  /** All addresses that the settings of its repository have for a server: what it is a copy of. */
  remotes?: readonly string[]
  /** The branches and the tags that it writes there. `null`: nobody can tell which. */
  writes: readonly WrittenRef[] | null
  /** Its line names no branch, so only the settings and the folder say which one it writes. */
  isUnsaid?: true
  /** What else it may take along by the settings of the user, like push.followtags. */
  more?: readonly string[]
}

export interface WrittenRef {
  name: string
  /** What goes there, where that is called otherwise here. */
  from?: string
  isTag?: true
}

/** What a push is told to write, by its own words alone. `null` stands for the branch that its folder is on. */
export interface Spec {
  to: string | null
  /** What it takes, where the words say both sides. */
  from?: string | null
  /** The other side has only a short name, which the server takes for a tag where that is new and a tag goes there. */
  isShort?: true
  isTag?: true
}

const EQUALS = lettersOf('=')
const COLON = lettersOf(':')
/** The options that change neither where a push goes nor what it takes along. */
const PLAIN_OPTIONS: ReadonlySet<string> = new Set([
  ...['set-upstream', 'quiet', 'verbose', 'verify', 'progress', 'porcelain', 'atomic', 'thin'].flatMap((name) => [
    `--${name}`,
    `--no-${name}`,
  ]),
  ...['--ipv4', '--ipv6', '--no-signed', '--no-follow-tags', '--no-recurse-submodules'],
  ...['--recurse-submodules=no', '--recurse-submodules=check'],
])
const PLAIN_LETTERS = lettersOf('uqv46')
/** What a push may tell the server, as GitLab takes it, but for merging what it opens. */
const PLAIN_TOLD = setOf(
  `ci.skip merge_request.create merge_request.draft merge_request.title merge_request.description merge_request.target
  merge_request.label merge_request.unlabel`,
)

/** The server and the branches that the words behind `git push` name. `null`: something in them is not known. */
export function pushWords(words: readonly string[]): { server: string | null; specs: Spec[] } | null {
  const named: string[] = []
  let server: string | null = null
  let isPast = false
  for (let n = 0; n < words.length; n++) {
    const word = words[n] ?? ''
    const { before: option, after } = cutAt(word, EQUALS)
    if (isPast || word[0] !== '-' || word === '-') named.push(word)
    else if (word === '--') isPast = true
    else if (option === '--repo') server = after ?? words[++n] ?? ''
    else if (option === '--push-option' || (word[1] === 'o' && word[0] === '-')) {
      const told = option === '--push-option' ? after : word.slice(2) || undefined
      const { before } = cutAt(told ?? words[++n] ?? '', EQUALS)
      if (!PLAIN_TOLD.has(before)) return null
    } else if (!PLAIN_OPTIONS.has(word) && !(word[1] !== '-' && isOf(word.slice(1), PLAIN_LETTERS))) return null
  }
  // The first word is the server, also behind --repo.
  const [first = server, ...rest] = named
  if (first === '') return null
  const specs: Spec[] = []
  for (let n = 0; n < rest.length; n++) {
    const word = rest[n] ?? ''
    const spec = word === 'tag' ? tagOf(rest[++n] ?? '') : specOf(word)
    if (!spec) return null
    specs.push(spec)
  }
  return { server: first, specs }
}

const tagOf = (name: string): Spec | null => (isRefName(name) ? { to: name, isTag: true } : null)

/** The branch that the folder is on, by one of its names. */
const isCurrent = (text: string): boolean => text === 'HEAD' || text === '@'
/** What may stand on the left side besides a name, like HEAD~1. */
const OF_SOURCE = lettersOf([...DOTTED, '/+@#=,~^{}'].join(''))

function specOf(text: string): Spec | null {
  const { before, after } = cutAt(text, COLON)
  if (after === undefined) return isCurrent(before) ? { to: null } : written(before)
  // A + writes over what is there, and nothing on the left side deletes it.
  if (before[0] === '+' || !isOf(before, OF_SOURCE)) return null
  const to = written(after)
  const isShort = !after.startsWith('refs/')
  if (!to || (before.startsWith(TAGS) && isShort)) return null
  return { ...to, from: isCurrent(before) ? null : (written(before)?.to ?? before), ...(isShort ? { isShort } : {}) }
}

const HEADS = 'refs/heads/'
const TAGS = 'refs/tags/'
/** A branch or a tag that is named on the side of the server. */
function written(text: string): Spec | null {
  if (text.startsWith(TAGS)) return tagOf(text.slice(TAGS.length))
  const name = text.startsWith(HEADS) ? text.slice(HEADS.length) : text
  return isRefName(name) ? { to: name } : null
}

const OF_NAME = lettersOf([...DOTTED, '/+@#=,'].join(''))
/** With these in front git takes a name for a whole one, or for one of another kind. */
const KINDS = setOf('refs heads tags remotes')
/**
 * Whether git takes a name for exactly that branch or tag. With other letters than these nobody sees in a line which one it
 * is, and HEAD stands for another one, on many computers in small letters as well.
 */
export function isRefName(name: string): boolean {
  const parts = name.split('/')
  const isPart = (part: string) =>
    part !== '' && part[0] !== '.' && part.at(-1) !== '.' && !folded(part).endsWith('.lock') && !part.includes('..')
  if (!isOf(name, OF_NAME) || name[0] === '-' || name[0] === '+' || name === '@' || folded(name) === 'head')
    return false
  return parts.every(isPart) && !(parts.length > 1 && KINDS.has(folded(parts[0] ?? '')))
}

/** Branches that others work on too, or from which something is released or goes live. */
const SHARED = setOf(
  'main master trunk develop development dev staging stage production prod prd live stable release releases gh-pages',
)
/** What says that as the first part of a name, like release/2 or deploy-eu, and as the last one of a name without a folder. */
const FIRST = setOf('deploy live prod production prd release releases stable')
const LAST = setOf('live prod production prd stable')
const FOLDERS = setOf('release hotfix')
const JOINTS = lettersOf('-_./')

/** Whether the name of a branch says that it is not only that of some work. */
export function isShared(branch: string): boolean {
  const name = folded(branch)
  const parts = partsBetween(name, JOINTS)
  return (
    SHARED.has(name) ||
    FIRST.has(parts[0] ?? '') ||
    (name.includes('/') ? FOLDERS.has(name.split('/')[0] ?? '') : LAST.has(parts.at(-1) ?? ''))
  )
}

/** With one of these anywhere in the name of a branch something may be released from it, or go live. */
const LIVE = setOf('main master trunk production prod prd live stable release releases hotfix')
/** Whether the name of a branch says that, or is the number of a version, which starts a release in many projects. */
export function mayGoLive(branch: string): boolean {
  const words = partsWith(folded(branch), PLAIN)
  const [first = '', second = ''] = folded(branch).split('.')
  const isNumber = isOf(first.startsWith('v') ? first.slice(1) : first, DIGITS) && DIGITS.has(second[0] ?? '')
  return isNumber || words.some((word, at) => LIVE.has(word) || (word === 'gh' && words[at + 1] === 'pages'))
}

/** Whether Vecdo itself made a branch, for a task. */
export const isVecdos = (branch: string): boolean => branch.startsWith('vecdo/')

const list = (all: readonly string[]): string => all.map((one) => `“${inLine(one, 300)}”`).join(', ')

/**
 * What a push does that its line does not say, in sentences for the user, who has to have read it before a yes to the line is
 * one to that.
 */
export function unsaidOf({ to, by, writes, isOfTask, isUnsaid, more = [] }: Push): string[] {
  const [where, which] = [to === null, writes === null]
  const unread = where ? (which ? 'which branches it writes, and where' : 'where it goes') : 'which branches it writes'
  return [
    ...(where || which ? [`Vecdo cannot tell from the line ${unread}.`] : []),
    ...(to !== null && by !== undefined && !isOfTask ? [`It goes to ${list(to)}.`] : []),
    ...(writes !== null && isUnsaid ? [`It writes the branch ${list(writes.map(({ name }) => name))}.`] : []),
    ...(more.length > 0 ? [`By the settings of git it may take more along (${more.join(', ')}).`] : []),
  ]
}
