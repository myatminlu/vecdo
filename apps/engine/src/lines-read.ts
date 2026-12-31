import { homedir } from 'node:os'
import { isAbsolute, resolve } from 'node:path'
import { type Family, leftNow, type Turn } from '@vecdo/protocol'
import type { AgentAdapter } from './adapter.ts'
import type { Checker } from './checker.ts'
import { FOUND } from './line-asks.ts'
import { isDoubt, needOf, plainerWords } from './line-fates.ts'
import { LineJudge, type LineToJudge, type LineVerdict } from './line-judge.ts'
import { statOf } from './line-names.ts'
import { LineReader, type ReadsWith } from './line-reader.ts'
import { OwnThere } from './own-there.ts'
import type { Concern } from './policy.ts'
import type { Dialect } from './shell.ts'
import type { Store } from './store.ts'
import { temporaryOf } from './temporaries.ts'
import { botRules, brokenLogin, closedFor } from './vecdo-bot-rules.ts'

// How a command line of an agent gets read before anybody is asked about it (line-judge.ts), as the owner asked on
// 2026-12-31: the gate of permissions (`Decisions.permit`) says what the policy found in it, and gets what of that needs
// nobody any more, what its agent hears instead of a question, and what the user reads who decides it all the same.
//
// It is read with the login with which the agent works in that moment, so what a task runs goes to nobody who does not
// have it already. Never with an API key, because nobody said that this may cost money, never with a login that the user
// paused, and for a task of Vecdo Bot never below what they keep of it for themselves. A CLI whose models nobody has
// measured at this has no readers (`AgentAdapter.readers`), and there all is asked as the policy says.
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
  /** What both readers found in it that only the user decides, in the place of the doubts of the policy (`asRead`). */
  finds: Concern | null
  /** They read all of it and are sure, so nobody tells its agent any more to write it in plainer words. */
  whole: boolean
  /** Whether an answer to that counts this once alone: what it runs may be another thing next time, under the same name. */
  once: boolean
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
}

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
   * reads it. Only what its own turn made on another computer it may take away at once.
   */
  async look(turn: Turn, given: LineToLookAt): Promise<LineLook | null> {
    const its = this.#working.get(turn.id)
    if (!its) return null
    const { line, workspace, said, dialect, open, full, late = false } = given
    if (given.finds) its.quiet.delete(line)
    else keep(its.quiet, line)
    const isFound = needOf(open) === 'words'
    if (its.changed.has(line) || (late && !isFound)) return null
    if (isFound && !late) {
      const itsOwn = this.#judge.ofOwn({ line, open, turn: turn.id })
      return itsOwn && this.#lookOf(turn, given, itsOwn, its)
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
    const verdict = await this.#judge.judge({
      ...{ line, open, turn: turn.id, chat: chatId, system: SYSTEMS[process.platform] ?? process.platform },
      place: {
        ...{ folder, folders, shell: dialect, hides, since: createdAt },
        ...(temporary === undefined ? {} : { temporary }),
      },
      branch: branch || null,
      // With full permission a task pushes its own branch, whatever they want to be asked about first.
      where: {
        held: given.held,
        computer: computer === true && !full,
        asks: { ...askBefore, branch: askBefore.branch && !full },
      },
      readers: this.#readersOf(turn, its.accountId),
      stop: its.stop.signal,
    })
    return this.#lookOf(turn, given, verdict, its)
  }

  #lookOf(turn: Turn, { line, open, full }: LineToLookAt, verdict: LineVerdict, its: Working): LineLook | null {
    const { fate, there, by, whole = false } = verdict
    const still = () => {
      if (verdict.still()) return true
      its.changed.add(line)
      return false
    }
    const none = { told: null, passes: new Map<Concern, NeedsNobody>(), finds: null, once: false, says: null }
    const look = { ...none, whole, still }
    /** What they say, without a password: they read what the task has as a secret only by its name. */
    const said = (what: string) => (what === '' ? null : `${BY_AI} “${this.#store.hides(turn.chatId, what)}”`)
    if (fate.does === 'plainer') return { ...look, told: plainerWords(fate, there) }
    if (fate.does === 'runs') {
      if (by === 'read' && !this.#mayRun(turn.chatId, full)) return { ...look, says: FOUND_NOTHING }
      return { ...look, passes: new Map(open.map((concern) => [concern, by ?? 'read'])) }
    }
    if (fate.does === 'less') {
      const gone = open.filter((concern) => !fate.open.includes(concern))
      return { ...look, passes: new Map(gone.map((concern) => [concern, 'read'])), says: said(fate.what) }
    }
    if (fate.does === 'asBefore') return fate.what === undefined ? null : { ...look, says: said(fate.what) }
    const { why, way, what, finds } = fate
    const [worst] = finds
    if (worst === undefined || worst === 'unseen') return { ...look, says: said(what) }
    const { title, category } = FOUND[worst]
    const lasts = LASTS.has(category)
    return {
      ...look,
      finds: {
        title,
        // With full permission the table says what becomes of each kind. A card shows some of them in a way of their own,
        // like an amount, so without it they are asked as strictly as a password.
        category: full || lasts || category === 'data' ? category : 'secret',
        consequence: why,
        ...(way === 'plain' ? { varies: true } : {}),
        ...(worst === 'push' ? { own: true } : {}),
      },
      once: !lasts,
      says: said(what),
    }
  }

  /**
   * Whether what both have read runs without a question. Not where the user wants to be asked before each script that
   * Vecdo cannot read, nor in a task of Vecdo Bot that read text from outside, which may be what wants it.
   */
  #mayRun(chatId: string, full: boolean): boolean {
    if (full) return true
    if (this.#store.getSettings().askBefore.unread) return false
    return !(this.#store.ledByBot(chatId) && this.#store.outsideOf(chatId))
  }

  /** Who may read for this agent now. `nobody`: its CLI has some, but not now. `null`: it has none. */
  #readersOf({ id: turn, chatId }: Turn, accountId: string): LineToJudge<By>['readers'] {
    const account = this.#store.listAccounts().find(({ id }) => id === accountId)
    const models = account?.kind === 'login' ? (this.#adapters[account.family].readers?.(account) ?? null) : null
    if (!account || !models) return null
    const now = this.#now()
    if (brokenLogin(account, now) !== null) return 'nobody'
    const rules = this.#store.ledByBot(chatId) ? botRules(this.#store, now) : null
    const isOpen = (model: string) =>
      rules ? closedFor(account, model, rules, now) === null : leftNow(account, model, now).left !== 0
    if (!models.every(isOpen)) return 'nobody'
    const by = (model: string): By => ({ account: account.id, model, turn })
    return { by: [by(models[0]), by(models[1])], language: languageOf(this.#style()) }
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
  { open, stays }: { open: readonly Concern[]; stays: ReadonlyMap<Concern, string> },
  { finds, passes, whole }: Pick<LineLook, 'finds' | 'passes' | 'whole'>,
): { concerns: Concern[]; read: Map<Concern, NeedsNobody> } {
  const read = new Map<Concern, NeedsNobody>()
  const left = finds ? concerns.filter((one) => stays.has(one) || !open.includes(one) || !isDoubt(one)) : [...concerns]
  const now = left.map((one) => {
    const { way, ...rest } = one
    const its = whole && way === 'plain' ? rest : one
    const by = passes.get(one)
    if (by) read.set(its, by)
    return its
  })
  return { concerns: finds ? [...now, finds] : now, read }
}

/** What of these an answer may let go for the whole task or for good, as where the policy finds the same itself. */
const LASTS: ReadonlySet<Concern['category']> = new Set(['deploy', 'publish', 'push'] as const)

const SYSTEMS: Partial<Record<NodeJS.Platform, string>> = { darwin: 'macOS', win32: 'Windows', linux: 'Linux' }

/** How the user hears what a reader made of a line: it may be wrong, and it is no word of Vecdo. */
const BY_AI = 'An AI that read it says:'
const FOUND_NOTHING = 'An AI read all that it runs and found nothing in it that only you decide.'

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
