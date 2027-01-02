import { type Critical, critical, type IsTheirs } from './full-permission.ts'
import type { LineFiles } from './line-files.ts'
import { DOES, DOES_THERE, type Does, type Reading } from './line-reader-words.ts'
import { CHANGED_GIT, type Concern, NOT_READ, TOO_DEEP, TOO_LONG, UNREADABLE } from './policy.ts'
import { BY_AI, inQuotes } from './reader-says.ts'

// What becomes of a command line by what its reader says that it does (line-reader.ts). This is the one table of it, and
// it is pure: no model decides here, and what it goes by is only which things of a fixed list the reader named.
//
// The reader counts in one direction alone. Where the policy only cannot read what runs, and that is all that it finds,
// a clear "nothing of the list" of a line that was shown whole lets it run, instead of a question. What the policy finds
// itself, like a merge, a deploy or a password, no reader takes away: it stays the user's, by their own words or a card.
// And what the reader finds is theirs too, also where nobody looked before.
//
// Each model is wrong once in a while, but two of them seldom about the same line. So what one of them says changes nothing
// alone: a second one reads the line too, at the same time, and only what both say counts.
//
// It is read only where that can spare a question, or say what is asked: where the user would be asked, or a step be left
// out. And before they are asked about what nobody can tell, or about what the policy finds and the readers do not, its
// agent writes the line once more in plainer words. So a question that comes at once is one that both of them would ask
// too. What the agent writes then is read in any case, so that no word of why helps anybody past the policy.
//
// Of a script that runs on another computer the policy says two things: that something changes there, and that it cannot
// read it, so that it may delete data. The second is only a doubt, and where both read all of the script and find nothing
// that it takes away there, only the first is left to decide (`lessOf`). The first is a doubt too where the policy only does
// not know a command as one that looks (`Concern.untold`): then it goes where both find that nothing changes there. What
// the policy knows to change something there, like a restart (changes-there.ts), no reader takes away.

/** Where a line runs, as far as it matters here. */
export interface Where {
  /** The data guard holds it. */
  held: boolean
  /** A chat of This computer without full permission, where all that takes something away is asked. */
  computer: boolean
  /** What the user wants to be asked about before it happens (`Settings.askBefore`). */
  asks: { push: boolean; publish: boolean; branch: boolean }
}

/** What the reader makes of a line. */
export type Say =
  /** It does nothing of the list that is the user's here, and all of it was shown. */
  | { does: 'runs' }
  /**
   * Only the user decides it. `what`: in one sentence, for them, or empty. `finds`: all of it that is theirs, the worst
   * first, and `unseen` last where part of what runs did not show what it is: that may be another thing the next time.
   * `way`: it only may do that, so written more plainly it may need nobody.
   */
  | (IsTheirs & { what: string; finds: Does[] })
  /**
   * The reader cannot tell, so it changes nothing. `why`: for its agent. `what`: what it makes of it all the same, for
   * whoever decides. `away`: nobody could read it, however it is written.
   */
  | { does: 'untold'; why: string; what?: string; away?: true }

/** All that a reader may name, the worst first: that something there is deleted before that something changes there. */
const ORDER = Object.keys(DOES).flatMap((does) =>
  does === 'elsewhere' ? [...Object.keys(DOES_THERE), does] : [does],
) as Does[]

/** What is the user's of the list wherever it runs: the kind of it, and why it is theirs. */
const THEIRS: Partial<Record<Does, [kind: Critical, why?: string]>> = {
  speaks: ['hidden', 'It has words for whoever checks it, so what else it says of itself may be wrong too.'],
  secret: ['secret'],
  signin: ['signIn', 'It changes who may sign in, or signs in or out, which only you do.'],
  money: ['spend'],
  rights: ['outside', 'It changes what agents may do, what protects this computer, or what starts later by itself.'],
  public: ['publish'],
  shared: ['main'],
  elsewhere: ['deploy'],
  people: ['send'],
  out: ['send', 'It sends what is on this computer to another place, and nothing takes that back.'],
  loses: ['unkept'],
  erases: ['unkept', 'It takes data away on another computer, and Vecdo keeps nothing of that first.'],
}

/** The same of what is the user's only in some places. */
function theirsHere(does: Does, { held, computer, asks }: Where): [kind: Critical, why?: string] | null {
  // The guard keeps every file outside the folders of the task as it is. In This computer they are asked all the same.
  if (does === 'files') return held && !computer ? null : ['unkept']
  // What a project has here it makes again, as the owner decided on 2026-12-10. This computer is no project.
  if (does === 'local') return computer ? ['unkept'] : null
  if (does === 'push') return asks.branch ? ['main', 'You want to be asked before an agent pushes its branch.'] : null
  return isUnasked(does, asks) ? null : (THEIRS[does] ?? null)
}

/** Why something of the list is the user's where a line runs, as they read it. */
export function whyTheirs(does: Does, where: Where): string {
  const its = theirsHere(does, where)
  return its ? critical(its[0], its[1]).why : ''
}

/**
 * What the user does not want to be asked about in general. The list of the reader is coarser than these settings, which
 * never mean what takes data or history away, so such a line it does not decide.
 */
const isUnasked = (does: Does, asks: Where['asks']): boolean =>
  does === 'public' ? !asks.publish : (does === 'shared' || does === 'elsewhere') && !asks.push

const NOT_SHOWN = 'Vecdo could not see all that it runs'
const CANNOT_TELL = 'Vecdo cannot tell what it does'
/** How many of the reasons for that its agent hears, the first ones. */
const MOST_REASONS = 4

/** What the reader makes of a line. `reading`: `null` when nobody read it. `seen`: what it was given of it. */
export function sayOf(reading: Reading | null, seen: Pick<LineFiles, 'whole' | 'hidden'>, where: Where): Say {
  const reasons = seen.hidden.slice(0, MOST_REASONS).join('; ')
  const notShown: Say = { does: 'untold', why: reasons === '' ? NOT_SHOWN : `${NOT_SHOWN}: ${reasons}` }
  if (!reading) return seen.whole ? { does: 'untold', why: 'Nobody could read it just now', away: true } : notShown
  const named = reading.does.toSorted((a, b) => ORDER.indexOf(a) - ORDER.indexOf(b))
  const finds = named.filter((does) => does === 'unseen' || theirsHere(does, where))
  const [first] = finds
  const its = first && theirsHere(first, where)
  if (its) return { ...critical(its[0], its[1], reading.sure ? undefined : 'plain'), what: reading.what, finds }
  const what = reading.what === '' ? {} : { what: reading.what }
  if (named.includes('unseen') || !reading.sure || named.some((does) => isUnasked(does, where.asks)))
    return { does: 'untold', why: reading.what || CANNOT_TELL, ...what }
  return seen.whole ? { does: 'runs' } : { ...notShown, ...what }
}

/** The titles by which the policy says no more than that it cannot read something. */
const CANNOT_READ: ReadonlySet<string> = new Set([UNREADABLE, CHANGED_GIT, TOO_LONG, NOT_READ, TOO_DEEP])

/** What the words of a line say by themselves, like those that a script gets which the policy cannot read. */
const saidIn = ({ still }: Concern): readonly Concern[] => still?.says ?? []

/**
 * Whether a doubt of the policy is no more than that. Not of what runs later, when no guard holds it, nor of what may
 * reach a database that people use: there one word of a model is not enough. Nor where the words of the line say by
 * themselves what it may do, like `$X go.sh "gh pr merge 5"`: that the policy has found, and no reader takes it away.
 */
const isOnlyDoubt = (concern: Concern): boolean =>
  !concern.later && concern.still?.live !== true && saidIn(concern).length === 0

/**
 * Whether it cannot tell what goes, or in whose repository, while all of that stands in the line for who reads it. Where
 * Vecdo keeps first what goes, nobody has to.
 */
const isUntold = ({ untold, goes }: Concern): boolean => untold === true && goes === undefined

/** Whether what the policy finds is only that it cannot read something, which a reader can do in its place. */
export const onlyUnread = (concern: Concern): boolean =>
  (CANNOT_READ.has(concern.title) || isUntold(concern)) && isOnlyDoubt(concern)

/** What the policy asks of all that changes something on another computer. */
const CHANGES_THERE = new Set(['Run this on another computer?', 'Copy files to another computer?'])
/** How its question about a script there ends that it cannot read. */
const UNREAD_THERE = '? Vecdo cannot read it first, and it may delete data there.'

/** Whether what the policy finds is only the doubt what a script on another computer does. */
const isUnreadThere = (concern: Concern): boolean => {
  const { title, category } = concern
  return category === 'data' && title.startsWith('Run ') && title.endsWith(UNREAD_THERE) && isOnlyDoubt(concern)
}

/** Whether it is only a doubt of the policy, in the place of which counts what both find who read all of the line. */
export const isDoubt = (concern: Concern): boolean => onlyUnread(concern) || isUnreadThere(concern)

/** Whether what the policy finds is that something changes or is deleted on another computer, or may be. */
export const isOnServer = (concern: Concern): boolean =>
  CHANGES_THERE.has(concern.title) ||
  isUnreadThere(concern) ||
  (concern.category === 'data' &&
    ['Delete data on ', 'Delete Docker data on '].some((it) => concern.title.startsWith(it)))

/** What a reader can do for a line, by what of it would be asked or left out. */
export type Need =
  /** The policy found something that no reader takes away. */
  | 'words'
  /** The policy only cannot read it: the reader may let it run. */
  | 'opens'
  /** It changes something on another computer, and the policy cannot read what: the reader may take that doubt away. */
  | 'less'
  /** Nobody is asked: the reader could only find more. */
  | 'watches'

/**
 * `open`: what the user would be asked about, or what would be left out. Nothing that their settings or an earlier answer
 * let pass, nor what only runs in the guard and is told at the end of the turn.
 */
export function needOf(open: readonly Concern[]): Need {
  const asked = open.filter(({ told }) => told === undefined)
  if (asked.length === 0) return 'watches'
  if (asked.every(onlyUnread)) return 'opens'
  const isThere = asked.some(isUnreadThere) && asked.every((one) => isUnreadThere(one) || CHANGES_THERE.has(one.title))
  return isThere ? 'less' : 'words'
}

/**
 * Whether a line is given to the readers. Not where nobody is asked: of 1,500 lines of a real computer they took more for
 * the user's than were, and each line would wait for them. One that cannot be shown whole they cannot let run, so its
 * agent hears that without them. But they say what they see of it, where it is decided as it stands, and where they may
 * find the same as the policy: then nobody has to write anew what stays the user's however it is written.
 *
 * `isNew`: its agent wrote it because it was told to write another one more plainly (`plainer`). `isLast`: it is not told
 * so of this one.
 */
export function isRead(
  open: readonly Concern[],
  { whole }: Pick<LineFiles, 'whole'>,
  { isNew, isLast }: { isNew: boolean; isLast: boolean },
): boolean {
  const need = needOf(open)
  return isNew || (need !== 'watches' && (whole || isLast || need === 'words'))
}

/** What two readers make of a line. Where they do not say the same, nobody can tell what it does. */
export function ofBoth(first: Say, second: Say): Say {
  const both = [first, second]
  const finds = both.filter((say) => say.does === 'critical')
  const untold = both.filter((say) => say.does === 'untold')
  if (finds.length + untold.length === 0) return first
  // The worse of what they find is what the user has to hear, and it is sure only where both of them are.
  const [worst] = finds.toSorted((a, b) => rankOf(a) - rankOf(b))
  const what =
    fuller(finds.filter((find) => worst && rankOf(find) === rankOf(worst))) ||
    fuller(both.map((say) => (say.does === 'runs' ? {} : say)))
  if (worst && finds.length === both.length) {
    const way = finds.find((find) => find.way)?.way
    // What only one of them names beside that is asked too: that something of it is the user's both say.
    const all = ORDER.filter((does) => finds.some((say) => say.finds.includes(does)))
    return { ...worst, what, finds: all, ...(way ? { way } : {}) }
  }
  if (worst)
    return what === ''
      ? { does: 'untold', why: 'Two who read it do not say the same of it' }
      : { does: 'untold', why: what, what }
  // What its agent can do something about, before that somebody was away.
  return untold.find((say) => !say.away) ?? untold[0] ?? first
}

const rankOf = ({ finds: [first] }: { finds: Does[] }): number => (first ? ORDER.indexOf(first) : ORDER.length)

/** The one of their sentences that says more, because of a step that the other leaves out nobody would hear. */
const fuller = (both: readonly ({ what?: string } | null)[]): string =>
  both.reduce((most, one) => (one?.what && one.what.length > most.length ? one.what : most), '')

/** What becomes of a line. */
export type LineFate =
  | Exclude<Say, { does: 'untold' }>
  /** Only `open` of it is left to decide, as without a reader. `what`: what it does, for whoever decides. */
  | { does: 'less'; open: Concern[]; what: string }
  /**
   * Its agent writes it once more, before anybody is asked and before it is left out. `why`: for the agent. `write`: how
   * exactly, where Vecdo knows that. `how`: what it does instead of writing the same more plainly.
   */
  | { does: 'plainer'; why: string; write?: string; how?: string }
  /**
   * As without a reader: a question or a step that is left out, and where nobody is asked it runs. `what`: what they made
   * of it, in a sentence for whoever decides.
   */
  | { does: 'asBefore'; what?: string }

const AS_BEFORE: LineFate = { does: 'asBefore' }

const asBefore = (say: Say): LineFate =>
  say.does === 'runs' || !say.what ? AS_BEFORE : { does: 'asBefore', what: say.what }

/** Why an agent writes a script for another computer as commands of the line, which the policy knows by their names. */
const ONLY_LOOKS =
  'Who read it found that it only looks there. Vecdo sees that itself, and nobody is asked, where the commands stand in the line and not in a script'

/**
 * What is left to decide of a line with a script on another computer, once both have read all of it and neither found more
 * than that it changes something there. `null`: they did not, and then it is decided by all that the policy finds. `told`:
 * as for `together`. `asks`: what the user wants to be asked about (`Where`).
 */
export function lessOf(
  open: readonly Concern[],
  both: readonly (Reading | null)[],
  { told, asks }: { told: boolean; asks: Pick<Where['asks'], 'push'> },
): LineFate | null {
  if (needOf(open) !== 'less') return null
  const isPlain = (one: Reading | null) => one?.sure === true && one.does.every((does) => does === 'elsewhere')
  if (!both.every(isPlain)) return null
  const changes = both.some((one) => one?.does.length !== 0)
  const rest = open.filter((concern) => !isUnreadThere(concern))
  // Who does not want to be asked about changes elsewhere has nothing left to decide. But an earlier answer, by which that
  // is not asked here, was one to what ran then: what they find in this script is a question of its own (`together`).
  if (rest.length === 0) return changes && asks.push ? null : { does: 'runs' }
  if (!changes && rest.every(onlyUnread)) return { does: 'runs' }
  if (!told && !changes) return { does: 'plainer', why: ONLY_LOOKS }
  return { does: 'less', open: rest, what: fuller(both) }
}

/**
 * What becomes of a line by what both of them say. `open`: as for `needOf`. `told`: its agent was told in this turn to
 * write it more plainly, and sent the same again.
 */
export function together(open: readonly Concern[], say: Say, told: boolean): LineFate {
  const need = needOf(open)
  if (need === 'watches') return say.does === 'critical' ? say : AS_BEFORE
  if (need === 'words') {
    // The rules of the policy go by words, which also stand in a text that nothing runs. No reader lets it run by that.
    const why = say.does === 'runs' ? NONE_OF_THAT : unclearIn(say)
    const titles = [...new Set(open.flatMap(titlesOf))].join(' ')
    if (why !== null && !told) return { does: 'plainer', why: `By its words Vecdo takes it for this: ${titles} ${why}` }
    return asBefore(say)
  }
  if (say.does === 'runs') return need === 'opens' ? say : AS_BEFORE
  const why = unclearIn(say)
  if (why !== null && !told) return { does: 'plainer', why }
  return say.does === 'critical' ? say : asBefore(say)
}

const NONE_OF_THAT = 'Who read it found none of that'
/** What the policy takes it for: of what it cannot read that is what the words beside that say. */
const titlesOf = (concern: Concern): string[] => {
  const said = CANNOT_READ.has(concern.title) ? saidIn(concern) : []
  return said.length > 0 ? said.map(({ title }) => title) : [concern.title]
}

/** Why nobody can tell what a line does, where its agent can do something about it. */
function unclearIn(say: Exclude<Say, { does: 'runs' }>): string | null {
  const said = say.what ? `${BY_AI} ${inQuotes(say.what)}` : CANNOT_TELL
  if (say.does === 'critical') return say.way === 'plain' ? said : null
  if (say.away) return null
  // Its own reason, like what was missing, stands before what a reader makes of the rest.
  return say.why === say.what ? said : say.why
}

/**
 * What the agent is told that writes a line once more. Its line has not run, and nobody was asked. `there`: something of
 * it runs on another computer.
 */
export function plainerWords(
  { why, write, how }: { why: string; write?: string; how?: string },
  there = false,
): string {
  const isWhole = ['.', '”'].some((end) => why.endsWith(end))
  const first = `Nothing of this has run yet, and nobody was asked. ${isWhole ? why : `${why}.`}`
  if (write !== undefined) return `${first} Write it exactly so, alone in its line:\n${write}`
  if (how !== undefined) return `${first} ${how}`
  return [
    first,
    ...(there ? [THERE] : []),
    'Write it once more so that it can be read to its end: each command in a line of its own, with its names and paths written out, and nothing that is fetched, decoded or put together while it runs.',
    'Write a script into a file with your file tool first, and then run it by its name in a line that does nothing else. To search in files or to change them, use your own tools rather than a command that has their text in it.',
    `It has to do the same as this one, not get to the same in another way. ${AS_IT_IS}`,
  ].join(' ')
}

const AS_IT_IS = 'If it has to be exactly this line, send it once more as it is, and it is decided as it stands.'

/** For a line of which nobody says in which folder it runs, so that nobody can tell which files its names mean. */
export const NOWHERE = {
  why: 'Vecdo cannot tell in which folder it runs, so it cannot read the files that it runs',
  how: `Begin it with cd and the whole path of that folder, like \`cd /the/whole/path && …\`, and each line that you write after it too. ${AS_IT_IS}`,
} as const

/** For a line that nobody can read now, like at a limit: what else there is to do does not wait for it. */
export const NOBODY = {
  why: 'Vecdo cannot tell what it runs, and nobody can read that for Vecdo just now',
  how: 'Where plain commands do the same, write those, each in a line of its own: they need nobody. Else do first all the rest of your work that does not need it. Then send exactly this line once more, and it is decided as it stands.',
} as const

const THERE =
  "A file on another computer cannot be read here, also one that you copied there a moment ago. Send a script with the line that runs it instead, like `ssh host 'bash -s -- its words' < the/script/here`, or with `python3 -I -` for one of Python: then it is read as it is, and nothing has to be copied or removed. Look into a file there with a command of its own."
