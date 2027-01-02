import { homedir } from 'node:os'
import { isAbsolute, resolve } from 'node:path'
import { type Account, type Decision, type Family, leftNow, PERMISSION, type Turn } from '@vecdo/protocol'
import type { AgentAdapter } from './adapter.ts'
import { isRefusedByBot } from './aside.ts'
import type { Checker } from './checker.ts'
import { DELETES_IN_CODE } from './full-permission-lines.ts'
import { FOUND } from './line-asks.ts'
import { isDoubt, isOnServer, needOf, plainerWords, type Where, whyTheirs } from './line-fates.ts'
import { LineJudge, type LineToJudge, type LineVerdict } from './line-judge.ts'
import { statOf } from './line-names.ts'
import { LineReader, type ReadsWith } from './line-reader.ts'
import { OwnThere } from './own-there.ts'
import { type Concern, MAY_BE_UNTOLD } from './policy.ts'
import { BY_AI, FOUND_NOTHING, inQuotes } from './reader-says.ts'
import type { Dialect } from './shell.ts'
import type { Store } from './store.ts'
import { temporaryOf } from './temporaries.ts'
import { hasRefused } from './their-no.ts'
import { botRules, brokenLogin, closedFor } from './vecdo-bot-rules.ts'

// How a command line of an agent gets read before anybody is asked about it (line-judge.ts), as the owner asked on
// 2026-12-31: the gate of permissions (`Decisions.permit`) says what the policy found in it, and gets what of that needs
// nobody any more, what its agent hears instead of a question, and what the user reads who decides it all the same.
//
// It is read with the login with which the agent works in that moment, so what a task runs goes to nobody who does not
// have it already. Where that one may not read, like an API key, because nobody said that this may cost money, or one that
// has nothing left, another login of the same company reads that the user ticked for Vecdo Bot: the independent check
// reads such lines with exactly these (`botWorker`). Never a login that the user paused, and of these, as for a task of
// Vecdo Bot, never below what they keep of it for themselves. A CLI whose models nobody has measured at this has no
// readers (`AgentAdapter.readers`), and there all is asked as the policy says, but what needs no model: a line that word
// by word only looks, and what its own turn made on another computer.
//
// The words of a reader come from what an agent wrote. So they are shown to whoever decides, as what an AI says, and
// nothing runs because of them: who checks whether the user asked for a line hears them as that, and may only find in them
// that it does something else than they meant (their-words.ts).

/** What of a line needs nobody any more, and by what. */
export type NeedsNobody = 'read' | 'looks' | 'own'

export interface LineLook {
  /** What its agent hears instead of a question: nothing of the line has run, and nobody was asked. */
  told: string | null
  /** What the policy found that nobody is asked about any more. */
  passes: ReadonlyMap<Concern, NeedsNobody>
  /** What the readers found in it that only the user decides, one for each thing, the worst first. */
  finds: readonly Concern[]
  /** The doubts of the policy in whose place these stand (`asRead`): none while something of the line was not shown. */
  gone: readonly Concern[]
  /** They read all of it and are sure, so nobody tells its agent any more to write it in plainer words. */
  whole: boolean
  /** Whether an answer to what they found counts this once alone, however often the line comes. */
  once: boolean
  /** Whether nothing that was allowed before lets go what they found, because somebody said no to such a thing since. */
  each: boolean
  /**
   * What the line runs, once a doubt is gone for which it was asked each time. What an answer for longer lets go is then
   * only a line that still runs the same, whatever its script is called. `null`: nothing of the policy went.
   */
  same: string | null
  /**
   * What the line runs, wherever somebody read it: what the user lets a task do from their list is what they read of it
   * there, and no other script that has its name by then.
   */
  exact: string | null
  /** What it does, in a sentence for whoever decides. */
  says: string | null
  /** Whether all of it is as it was read. To be asked right before it runs: what is not is decided without this. */
  still: () => boolean
}

/** A line of a turn, as the policy has judged it. */
export interface LineToLookAt {
  /** Without the shell around it. */
  line: string
  /** The folders of the task, its own first. */
  workspace: string | readonly string[]
  /** Where it runs, as the CLI says it: `undefined` for the folder of the task, `null` when nobody says it. */
  said?: string | null | undefined
  dialect: Dialect
  /** What the user would be asked about, or what would be left out. */
  open: readonly Concern[]
  /** Whether the policy found anything in it, also what needs nobody. */
  finds: boolean
  /** The data guard holds it. */
  held: boolean
  /** Full permission is on for the task. */
  full: boolean
  /** The user did not ask for it in their own words either, so what the policy finds itself is asked or left out now. */
  late?: true
  /** It is of a run that only reports: all that stands in the list of the readers counts, wherever it is done. */
  reports?: true
}

/** Where a line of a run that only reports runs, for who judges it: as if nothing held it, and with nothing let go. */
const NOTHING_GOES: Where = { held: false, computer: true, asks: { push: true, publish: true, branch: true } }

type By = ReadsWith & { turn: string }

/** An agent that works now. */
interface Working {
  accountId: string
  /** Ends what is read for it once its turn is over. */
  stop: AbortController
  /** The lines in which the policy found nothing, the newest: these change nothing on another computer. */
  quiet: Set<string>
  /** The lines that became another one while they were read. */
  changed: Set<string>
}
/** How many of its lines are kept for that. */
const QUIET = 100

export class LinesRead {
  readonly #store: Store
  readonly #adapters: Record<Family, AgentAdapter>
  readonly #style: () => string
  readonly #now: () => number
  readonly #own: OwnThere
  readonly #judge: LineJudge<By>
  readonly #working = new Map<string, Working>()

  constructor(parts: {
    store: Store
    adapters: Record<Family, AgentAdapter>
    checker: Pick<Checker, 'reads'>
    /** How the user wants to be talked to, which says in which language. */
    style: () => string
    now?: (() => number) | undefined
    tryMs?: number | undefined
  }) {
    const { store, adapters, checker, style, now = Date.now, tryMs } = parts
    this.#store = store
    this.#adapters = adapters
    this.#style = style
    this.#now = now
    this.#own = new OwnThere(now)
    const reader = new LineReader<By>({
      ask: async ({ account: id, model, turn: turnId }, question) => {
        const account = store.listAccounts().find((one) => one.id === id)
        return account ? checker.reads({ turnId, account, model }, question) : null
      },
      now,
      ...(tryMs === undefined ? {} : { tryMs }),
    })
    this.#judge = new LineJudge(reader, this.#own, now)
  }

  /** An agent begins to work on a turn, with this login: also one that goes on with another one in the same turn. */
  starts(turnId: string, accountId: string): void {
    const its = this.#working.get(turnId)
    if (its) its.accountId = accountId
    else this.#working.set(turnId, { accountId, stop: new AbortController(), quiet: new Set(), changed: new Set() })
  }

  /** A command of it is about to run. `tool`: the id by which its end comes. `folder`: `null` when nobody says it. */
  begins(turnId: string, tool: string, { line, folder }: { line: string; folder: string | null }): void {
    const isQuiet = this.#working.get(turnId)?.quiet.has(line) === true
    this.#own.begins(turnId, tool, { line, folder, asked: !isQuiet })
  }

  /** It was let use a tool that may change something, maybe on a computer where it made something itself. */
  changes(turnId: string): void {
    this.#own.changes(turnId)
  }

  /** How it ended, with what it printed. */
  ended(turnId: string, tool: string, ok: boolean, printed: string): void {
    this.#own.ended(turnId, tool, ok, printed)
  }

  /** Its turn is over: nobody waits for anything of it any more. */
  ends(turnId: string): void {
    this.#working.get(turnId)?.stop.abort()
    this.#working.delete(turnId)
    this.#judge.ends(turnId)
    this.#own.ends(turnId)
  }

  /**
   * What becomes of a line, before anybody is asked about it. `null`: as the policy says. Nothing of it runs here, and
   * nothing that a reader says lets anything run that the policy finds itself. Asked of each line, and once more, `late`,
   * of one of which the policy finds itself what it does: the own words of the user may ask for that, and then nobody
   * reads it. Only what its own turn made on another computer it may take away at once. `over`: its turn was stopped or
   * paused meanwhile, so nothing of the line goes on and nobody is asked about it.
   */
  async look(turn: Turn, given: LineToLookAt): Promise<LineLook | 'over' | null> {
    const its = this.#working.get(turn.id)
    if (!its) return null
    const { line, workspace, said, dialect, open, full, late = false } = given
    if (given.finds) its.quiet.delete(line)
    else keep(its.quiet, line)
    const isFound = needOf(open) === 'words'
    if (its.changed.has(line) || (late && !isFound)) return null
    if (isFound && !late) {
      const itsOwn = this.#judge.ofOwn({ line, open, turn: turn.id })
      return itsOwn && this.#lookOf(turn, given, itsOwn, its, null)
    }
    const folders = typeof workspace === 'string' ? [workspace] : workspace
    const folder = said === null ? startsIn(line, dialect) : resolve(folders[0] ?? '', said ?? '')
    const { chatId } = turn
    const { workspaceId } = this.#store.getChat(chatId)
    const { branch, createdAt, projectId } = this.#store.getWorkspace(workspaceId)
    const { computer } = this.#store.getProject(projectId)
    const { askBefore } = this.#store.getSettings()
    const temporary = temporaryOf(folders)
    const hides = (text: string) => this.#store.hides(chatId, text)
    const where: Where = given.reports
      ? NOTHING_GOES
      : {
          held: given.held,
          computer: computer === true && !full,
          // With full permission a task pushes its own branch, whatever they want to be asked about first.
          asks: { ...askBefore, branch: askBefore.branch && !full },
        }
    const verdict = await this.#judge.judge({
      ...{ line, open, turn: turn.id, chat: chatId, system: SYSTEMS[process.platform] ?? process.platform },
      place: {
        ...{ folder, folders, dialect, hides, since: createdAt },
        ...(temporary === undefined ? {} : { temporary }),
      },
      branch: branch || null,
      where,
      readers: this.#readersOf(turn, its.accountId),
      stop: its.stop.signal,
    })
    return its.stop.signal.aborted ? 'over' : this.#lookOf(turn, given, verdict, its, where)
  }

  #lookOf(
    turn: Turn,
    { line, open, full }: LineToLookAt,
    verdict: LineVerdict,
    its: Working,
    where: Where | null,
  ): LineLook | null {
    const { fate, there, by, whole = false, same = '' } = verdict
    const still = () => {
      if (verdict.still()) return true
      // Where the policy finds nothing itself, nobody else would look at what it is now.
      if (open.length > 0) its.changed.add(line)
      return false
    }
    const none = { told: null, passes: new Map<Concern, NeedsNobody>(), finds: [], gone: [], same: null, says: null }
    const look = { ...none, once: false, each: false, whole, exact: verdict.same ?? null, still }
    /** What they say, without a password: they read what the task has as a secret only by its name. */
    const said = (what: string) => (what === '' ? null : `${BY_AI} ${inQuotes(this.#store.hides(turn.chatId, what))}`)
    if (fate.does === 'plainer') return { ...look, told: plainerWords(fate, there) }
    const isRefused = by !== 'looks' && this.#isRefused(turn.chatId, line)
    if (by === 'own' && isRefused) return null
    const counts = this.#counts(turn.chatId, full)
    // Whether anything of the policy goes by what both have read: a no of the user counts more.
    const may = by === 'own' || by === 'looks' || (counts && !isRefused)
    if (fate.does === 'runs') {
      if (!may) return { ...look, says: FOUND_NOTHING }
      return { ...look, passes: new Map(open.map((concern) => [concern, by ?? 'read'])) }
    }
    if (fate.does === 'less') {
      if (!may) return { ...look, says: said(fate.what) }
      const gone = open.filter((concern) => !fate.open.includes(concern))
      return { ...look, passes: new Map(gone.map((concern) => [concern, 'read'])), same, says: said(fate.what) }
    }
    if (fate.does === 'asBefore') return fate.what === undefined ? null : { ...look, says: said(fate.what) }
    const { way, what } = fate
    const finds = fate.finds.flatMap((does): Concern[] => {
      if (does === 'unseen' || where === null) return []
      const { title, category } = FOUND[does]
      const lasts = LASTS.has(category)
      return [
        {
          title,
          // With full permission the table says what becomes of each kind. A card shows some of them in a way of their
          // own, like an amount, so without it they are asked as strictly as a password.
          category: full || lasts || category === 'data' ? category : 'secret',
          consequence: whyTheirs(does, where),
          ...(way === 'plain' ? { varies: true } : {}),
          ...(does === 'push' && !isRefused ? { own: true } : {}),
          ...(lasts ? { rule: asLongAs(line, same) } : {}),
        },
      ]
    })
    // Only in the place of a doubt that stands for what they found, so that no line is ever left with nothing to ask.
    const gone = finds.length > 0 && whole && counts ? open.filter(isDoubt) : []
    return {
      ...look,
      ...{ finds, gone, same: gone.length > 0 ? same : null, says: said(what), each: isRefused },
      once: !whole || isRefused || finds.some(({ category }) => !LASTS.has(category)),
    }
  }

  /**
   * Whether a doubt of the policy goes by what both have read. Not where the user wants to be asked before each script that
   * Vecdo cannot read, nor in a task of Vecdo Bot that read text from outside, which may be what wants it.
   */
  #counts(chatId: string, full: boolean): boolean {
    if (full) return true
    if (this.#store.getSettings().askBefore.unread) return false
    return !(this.#store.ledByBot(chatId) && this.#store.outsideOf(chatId))
  }

  /**
   * Whether somebody said no to this. What the user refused may come again in other words, so nothing like it goes by
   * itself until they write there: they are asked, as without a reader. A no of Vecdo Bot is one to exactly this line. What
   * was only left to them, or left out, or what its agent was told to do in another way first, nobody has refused yet.
   */
  #isRefused(chatId: string, line: string): boolean {
    const isSo = ({ category, title, also }: Decision) =>
      [{ category, title }, ...(also ?? [])].some((one) => one.category !== 'question' && isOfReading(one as Concern))
    if (hasRefused(this.#store, chatId, isSo)) return true
    const its = this.#store.hides(chatId, line)
    // Also one that stands on their list, or was left out, because its task had wanted too much by then.
    const isLeft = ({ aside, bot }: Decision) => aside != null && !isRefusedByBot(bot?.left)
    const isNoOfBot = (one: Decision) =>
      one.byBot && !isLeft(one) && !one.bot?.way && one.answer === PERMISSION.no && one.detail === its
    return this.#store.listDecisions({ status: 'answered', chatId }).some((one) => isNoOfBot(one) && isSo(one))
  }

  /**
   * Who may read for this agent now: the login with which it works, else one of the same company that the user ticked for
   * Vecdo Bot, the one with the most left. `nobody`: there are some, but not now. `null`: there is none.
   */
  #readersOf({ id: turn, chatId }: Turn, accountId: string): LineToJudge<By>['readers'] {
    const accounts = this.#store.listAccounts()
    const own = accounts.find(({ id }) => id === accountId)
    if (!own) return null
    const now = this.#now()
    const rules = botRules(this.#store, now)
    const modelsOf = (account: Account) =>
      account.kind === 'login' ? (this.#adapters[account.family].readers?.(account) ?? null) : null
    const isLed = this.#store.ledByBot(chatId)
    const isOpen = (account: Account, model: string) =>
      isLed || account !== own
        ? closedFor(account, model, rules, now) === null
        : brokenLogin(account, now) === null && leftNow(account, model, now).left !== 0
    const leftOf = (account: Account, models: readonly string[]) =>
      Math.min(...models.map((model) => leftNow(account, model, now).left ?? 0))
    const ticked = accounts
      .filter((one) => one !== own && one.family === own.family && rules.logins.includes(one.id))
      .map((account) => ({ account, models: modelsOf(account) }))
      .toSorted((a, b) => leftOf(b.account, b.models ?? []) - leftOf(a.account, a.models ?? []))
    const all = [{ account: own, models: modelsOf(own) }, ...ticked]
    for (const { account, models } of all) {
      if (!models?.every((model) => isOpen(account, model))) continue
      const by = (model: string): By => ({ account: account.id, model, turn })
      return { by: [by(models[0]), by(models[1])], language: languageOf(this.#style()) }
    }
    return all.some(({ models }) => models !== null) ? 'nobody' : null
  }
}

/**
 * All that a line does, once it was read, and what of it needs nobody any more. What both readers found stands in the
 * place of what the policy only could not read, and beside what it found itself, like that something changes on another
 * computer. What the user keeps for themselves stays with it. Once they read all of it, plainer words are no other way:
 * what is left is for whoever decides it.
 */
export function asRead(
  concerns: readonly Concern[],
  { open, stays, detail }: { open: readonly Concern[]; stays: ReadonlyMap<Concern, string>; detail: string },
  { finds, gone, passes, whole, same }: Pick<LineLook, 'finds' | 'gone' | 'passes' | 'whole' | 'same'>,
): { concerns: Concern[]; read: Map<Concern, NeedsNobody> } {
  const read = new Map<Concern, NeedsNobody>()
  const left = concerns.filter((one) => stays.has(one) || !gone.includes(one))
  const now = left.map((one) => {
    const { way, ...rest } = one
    const its = whole && way === 'plain' ? rest : one
    const by = passes.get(one)
    if (by) read.set(its, by)
    const isAsked = by === undefined && open.includes(one) && !stays.has(one)
    return same !== null && isAsked ? { ...its, rule: asLongAs(one.rule ?? detail, same) } : its
  })
  return { concerns: [...now, ...finds], read }
}

/** What of these an answer may let go for the whole task or for good, as where the policy finds the same itself. */
const LASTS: ReadonlySet<Concern['category']> = new Set(['deploy', 'publish', 'push'] as const)
/** What such an answer lets go: this, as long as each file that it runs says the same. So much of its hash tells that. */
const asLongAs = (rule: string, same: string): string =>
  `${rule}, while what it runs stays the same (${same.slice(0, 24)})`

/** Of a question that was asked only its title is kept, so a no to one of these counts for all that is called so. */
const TITLES: ReadonlySet<string> = new Set([
  ...Object.values(FOUND).map(({ title }) => title),
  ...MAY_BE_UNTOLD,
  DELETES_IN_CODE,
])
/**
 * Whether a question was about something that readers can let go or name, or that a turn may take away itself: also what
 * is left to ask once they have read a script for another computer, that something changes there.
 */
const isOfReading = (concern: Concern): boolean => isDoubt(concern) || isOnServer(concern) || TITLES.has(concern.title)

const SYSTEMS: Partial<Record<NodeJS.Platform, string>> = { darwin: 'macOS', win32: 'Windows', linux: 'Linux' }

/** Puts a line last among those that are kept, of which the oldest goes. */
function keep(lines: Set<string>, line: string): void {
  lines.delete(line)
  lines.add(line)
  const [oldest] = lines
  if (lines.size > QUIET && oldest !== undefined) lines.delete(oldest)
}

// ---- The folder that a line says itself ----

/** What ends a word outside quotes, and what makes the shell put something else in its place. */
const ENDS = new Set([' ', '\t', '\n', '\r', ';', '&', '|', '(', ')', '<', '>'])
const PUTS_IN = new Set(['$', '`', '*', '?', '[', ']', '{', '}', '~', '#', '!', '%', '^', '\\'])

/**
 * The folder in which all of a line runs that begins with `cd` and its whole path. The shell of an agent may stand
 * anywhere after a `cd` of an earlier line, and not every CLI says where. `null`: the line does not begin so, or that
 * folder is not there, so that the rest would run where nobody knows.
 */
export function startsIn(line: string, dialect: Dialect, home = homedir()): string | null {
  const text = line.trimStart()
  if (!text.toLowerCase().startsWith('cd ')) return null
  let rest = text.slice(3).trimStart()
  if (dialect === 'cmd' && rest.toLowerCase().startsWith('/d ')) rest = rest.slice(3).trimStart()
  let folder = rest.startsWith('~/') ? home : ''
  if (folder !== '') rest = rest.slice(1)
  let quote = ''
  let at = 0
  for (; at < rest.length; at++) {
    const letter = rest[at] ?? ''
    if (quote !== '') {
      if (letter === quote) quote = ''
      else if (quote === '"' && isPutIn(letter, dialect)) return null
      else folder += letter
    } else if (letter === '"' || (letter === "'" && dialect !== 'cmd')) quote = letter
    else if (ENDS.has(letter)) break
    else if (isPutIn(letter, dialect)) return null
    else folder += letter
  }
  if (quote !== '' || !isAbsolute(folder) || statOf(folder)?.isDirectory() !== true) return null
  // Only what comes after it in the same shell, one after the other, runs there.
  const after = withoutSpaces(rest.slice(at))
  const goesOn = after.startsWith('&&') || (after.startsWith(';') && !after.startsWith(';;')) || after.startsWith('\n')
  return goesOn || after === '' ? folder : null
}

/** On Windows a backslash stands between folders. */
const isPutIn = (letter: string, dialect: Dialect): boolean =>
  PUTS_IN.has(letter) && !(letter === '\\' && dialect !== 'sh')

function withoutSpaces(text: string): string {
  let at = 0
  while (text[at] === ' ' || text[at] === '\t' || text[at] === '\r') at++
  return text.slice(at)
}

// ---- The language of the user ----

/** Languages by the name that people give them in English, as in "Always reply in Burmese". */
const LANGUAGES = new Set(
  `Arabic Bengali Bulgarian Burmese Catalan Chinese Croatian Czech Danish Dutch English Estonian Filipino Finnish French
  Georgian German Greek Gujarati Hebrew Hindi Hungarian Indonesian Italian Japanese Kannada Khmer Korean Lao Latvian
  Lithuanian Malay Malayalam Marathi Mongolian Nepali Norwegian Persian Polish Portuguese Punjabi Romanian Russian
  Serbian Sinhala Slovak Slovenian Spanish Swahili Swedish Tamil Telugu Thai Tibetan Turkish Ukrainian Urdu
  Vietnamese`
    .split(' ')
    .flatMap((word) => word.split('\n'))
    .filter((word) => word !== ''),
)
/**
 * And by the letters in which they are written, where these tell one: from, to, and which. Those of Chinese stand in
 * Japanese and Korean too, so they come after these.
 */
const BY_LETTERS: readonly [number, number, string][] = [
  [0x1000, 0x109f, 'Burmese'],
  [0x0e00, 0x0e7f, 'Thai'],
  [0x0e80, 0x0eff, 'Lao'],
  [0x1780, 0x17ff, 'Khmer'],
  [0xac00, 0xd7a3, 'Korean'],
  [0x3040, 0x30ff, 'Japanese'],
  [0x4e00, 0x9fff, 'Chinese'],
  [0x0400, 0x04ff, 'Russian'],
  [0x0370, 0x03ff, 'Greek'],
  [0x0590, 0x05ff, 'Hebrew'],
  [0x0600, 0x06ff, 'Arabic'],
  [0x0900, 0x097f, 'Hindi'],
]

/**
 * In which language a reader writes its sentence, by how the user wants to be talked to: the first that they name, else
 * by the letters in which they wrote that, else English. Only its name goes along, never the text itself, which could ask
 * for another form of the answer.
 */
export function languageOf(style: string): string {
  let word = ''
  for (const letter of `${style} `) {
    if (letter.toLowerCase() !== letter.toUpperCase()) word += letter
    else {
      const name = word.slice(0, 1).toUpperCase() + word.slice(1).toLowerCase()
      if (LANGUAGES.has(name)) return name
      word = ''
    }
  }
  const codes = [...style].map((letter) => letter.codePointAt(0) ?? 0)
  return BY_LETTERS.find(([from, to]) => codes.some((code) => code >= from && code <= to))?.[2] ?? 'English'
}
