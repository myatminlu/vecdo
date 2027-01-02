import { randomUUID } from 'node:crypto'
import {
  type Ask,
  asksIn,
  type BotAction,
  type BotBoard,
  type BotLeft,
  type Chat,
  lastStatusJson,
  type Turn,
  type TurnEvent,
} from '@vecdo/protocol'
import { withoutSecrets } from './masking.ts'
import type { Store, TurnBy, Wake } from './store.ts'
import { inLine, UNSEEN } from './vecdo-bot-lines.ts'

// What tasks ask the user at the end of an answer, while they handed over everything and are not asked, as the owner said
// on 2026-12-26: Vecdo Bot has it first, and what it leaves stands on their list, "Set aside for you". The task itself needs
// them then (task-states.ts), so that it is in their Decision Box too, as they asked on 2026-12-30, and nothing calls them.
//
// A question must never get lost on that way, so none of this goes by what the bot or an agent claims. The list is made
// from the database each time: what the last answer of a task asks, once the bot had it, and what the bot said that its
// messages leave open (`stays` in its log), until the user writes in that chat or drops it. Where the engine cannot tell,
// it stands on the list. When the user takes everything back, the same question is in their Decision Box at once, because
// that goes by the same answer, and what does not stand there stays on the list (`handedBack`), also what a turn asks that
// only ends after that (`asksSinceBack`).
//
// The message with which the bot answers is only that, a message of an agent: it allows nothing. What the task does then
// is asked by itself, like money, a password, production or a release, by the gate in authority.ts.

/**
 * So far back the log of the bot is read each time. What still counts of what is older is read once a day (`stillCounts`):
 * what it left to the user is open until somebody answers it, however long ago that was, like what the last answer of a
 * task asks itself, and what they dropped stays dropped as long.
 */
const LISTED_MS = 14 * 24 * 60 * 60_000
const OLDER_AGAIN_MS = 24 * 60 * 60_000
/** The kinds in the log of the bot of what it left to the user, that this was settled, and what they dropped. */
const STANDS = ['stays', 'settled', 'passed']
/** How long the bot may take to look at something, before it stands on the list although it did not. */
export const LOOKS_MS = 30 * 60_000
const ASK_LETTERS = 600
const MOST_STAYS = 5_000

/** What a chat asks the user, since when, and in which turn. */
export interface OpenAsks {
  turnId: string
  at: number
  asks: Ask[]
  /**
   * The numbers of those that wait for nobody any more, because the user dropped them or the engine saw that they are
   * settled: they count along, so that no number ever means another question.
   */
  dropped: ReadonlySet<number>
  /** Of these, those that are settled (settled-asks.ts). */
  settled: ReadonlySet<number>
}

/** What each ended turn asks, once: it does not change any more. By its id. */
const ended = new Map<string, Ask[]>()

function asksOfEnded(store: Store, { id, status, result }: Turn): Ask[] {
  const known = ended.get(id)
  if (known) return known
  const asks = status === 'finished' ? asksIn(result) : asksOfCutOff(store.readTurn(id))
  if (ended.size >= 1_000) ended.delete(ended.keys().next().value ?? '')
  ended.set(id, asks)
  return asks
}

/** Between two of these an agent writes one answer. */
const WORKS = new Set<TurnEvent['type']>(['tool.started', 'skill.used', 'check.finished', 'review.finished'])

/**
 * What a turn asked that was cut off, like by a restart, a limit or a pause while its agent only waited for its commands.
 * Nobody has answered that, also where the agent went on with something else before the end: its last status counts, unless
 * somebody wrote to it after that.
 */
function asksOfCutOff(events: TurnEvent[]): Ask[] {
  let words: string[] = []
  const asked = () => {
    const answer = words.toReversed().join('')
    words = []
    return lastStatusJson(answer) === null ? null : asksIn(answer)
  }
  for (const event of events.toReversed()) {
    if (event.type === 'message.added') break
    if (event.type === 'text.delta') words.push(event.text)
    else if (WORKS.has(event.type)) {
      const asks = asked()
      if (asks) return asks
    }
  }
  return asked() ?? []
}

/**
 * What the last answer of a chat asks the user, also what they dropped since. Nothing once they ended the work there
 * (enough.ts): they do not want it any more, and when they take that back, it is asked as before.
 */
export function askedLast(store: Store, { id, status, lastTurn }: Chat): Omit<OpenAsks, 'dropped' | 'settled'> | null {
  if (store.enoughOf(id)) return null
  if (status === 'running') return store.asksAtRest(id)
  if (!lastTurn || lastTurn.status === 'running' || lastTurn.endedAt === null) return null
  const asks = asksOfEnded(store, lastTurn)
  return asks.length > 0 ? { turnId: lastTurn.id, at: lastTurn.endedAt, asks } : null
}

/**
 * What the last answer of a chat asks the user and nobody answered: its agent only waits for its commands, or its turn has
 * ended, also when it was cut off. `null`: nothing, also while it works on. `log`: what the log of the bot says of all
 * chats, for who asks of many (`standingNow`).
 */
export function openAsks(store: Store, chat: Chat, log?: ReadonlyMap<string, Standing>): OpenAsks | null {
  const last = askedLast(store, chat)
  if (!last) return null
  const settled = settledOf(store, chat.id, last)
  const dropped = new Set([...droppedIn(log ?? standing(store, Date.now(), chat.id), chat.id, last.asks), ...settled])
  return dropped.size < last.asks.length ? { ...last, dropped, settled } : null
}

/** The same without what the user dropped and what is settled, for who only tells of it. */
export const stillOpen = (open: OpenAsks | null): Ask[] => open?.asks.filter((_, n) => !open.dropped.has(n + 1)) ?? []

/**
 * The numbers of those questions of a turn that wait for nobody any more: the user dropped them and did not write there
 * since, or they are settled.
 */
export function droppedOf(store: Store, chatId: string, asked: Pick<OpenAsks, 'turnId' | 'asks'>): Set<number> {
  if (asked.asks.length === 0) return new Set()
  const dropped = droppedIn(standing(store, Date.now(), chatId), chatId, asked.asks)
  return new Set([...dropped, ...settledOf(store, chatId, asked)])
}

const droppedIn = (log: ReadonlyMap<string, Standing>, chatId: string, asks: readonly Ask[]): number[] =>
  numbersOf(log.get(chatId)?.dropped ?? [], asks)

/** The numbers of what is settled of what a turn asks, as its history says, until the user wrote there. */
function settledOf(store: Store, chatId: string, { turnId, asks }: Pick<OpenAsks, 'turnId' | 'asks'>): Set<number> {
  const settled = store.settledIn(turnId).filter(({ at }) => !store.userWroteSince(chatId, at))
  return new Set(settled.length > 0 ? numbersOf(settled, asks) : [])
}

const numbersOf = (dropped: readonly Logged[], asks: readonly Ask[]): number[] =>
  asks.flatMap((ask, n) => (dropped.some(({ text }) => isSame(text, ask)) ? [n + 1] : []))

/**
 * What the user dropped of what the last answers of these chats ask, by its number there. Clients read these answers
 * themselves, so without it their cards would ask it again on another device.
 */
export function droppedLast(store: Store, chats: readonly Chat[], now: number): NonNullable<BotBoard['dropped']> {
  const all = standing(store, now)
  return chats.flatMap((chat) => {
    const dropped = all.get(chat.id)?.dropped ?? []
    const last = dropped.length > 0 ? askedLast(store, chat) : null
    const asks = last ? numbersOf(dropped, last.asks) : []
    return last && asks.length > 0 ? [{ chatId: chat.id, turnId: last.turnId, asks }] : []
  })
}

/** Something that only the user can do themselves, so no message of the bot answers it. */
export const needsHands = ({ signIn, waits }: Ask): boolean => signIn !== null || waits === true

/** Two whole words of a question with a few others between them, also without a space around them as in Burmese. */
const near = (one: string, other: string) => `${one}(?![a-z0-9])[^?]{0,60}(?<![a-z0-9])${other}`
const DATA = '(?:data|databases?|tables?|backups?|volumes?|history)'
const DELETES = '(?:delet|drop(?![ -]?down)|wip|eras|remov|empt|reset|truncat)\\w*'
const MAIN = '(?:main|master)'
/** Words of what is always the user's, whole and in any case: money, passwords and accounts, what others use, data. */
const THEIRS = [
  ...['money', 'pay', 'pays', 'paying', 'payments?', 'paid', 'purchas\\w+', 'buy', 'buys', 'buying', 'bought'],
  ...['billing', 'invoices?', 'subscri\\w+', 'prices?', 'pricing', 'costs?', 'spend', 'spends', 'spending', 'spent'],
  ...['refunds?', 'donat\\w+', 'budgets?', 'credits', 'credit cards?', 'dollars?', 'euros?', 'kyats?'],
  ...['usd', 'eur', 'gbp', 'jpy', 'thb', 'sgd', 'mmk', '(?:upgrade|paid|pro|premium|bigger|larger) [^?]{0,30}plan'],
  ...['passwords?', 'passphrases?', 'passcodes?', 'credentials?', 'secrets?', '2fa', 'otp', 'log-?ins?', 'log in'],
  ...['sign-?ins?', 'sign in', '(?:api|private|access|ssh|signing|licen[cs]e)[ -]?keys?', '(?<!design )tokens?'],
  ...[
    'your [^?]{0,30}accounts?',
    'live (?:databases?|data|systems?|users?|customers?)',
    'app ?store',
    'play ?store',
    'testflight',
    'force[ -]?push\\w*',
    near(DELETES, DATA),
    near(DATA, DELETES),
  ],
]
/** Those of what goes live, which their order to finish everything covers (standing-order.ts). */
const GOES_LIVE = [
  ...[
    'production',
    'prod',
    'go(?:es|ing)? live',
    'deploy\\w*',
    'roll ?outs?',
    'releas\\w+',
    'publish\\w*',
    'launch\\w*',
  ],
  ...['live (?:sites?|servers?|apps?)', near('(?:merg|push)\\w*', MAIN), `into ${MAIN}`, `${MAIN} branch`],
]
const whole = (words: string[]) => new RegExp(`(?<![a-z0-9])(?:${words.join('|')})(?![a-z0-9])`, 'i')
const IS_THEIRS = whole(THEIRS)
const IS_LIVE = whole(GOES_LIVE)
/**
 * The same in Burmese, which has no spaces between its words and the verb at the end, also around English words, and an
 * amount with its sign. As `NFKC` writes them.
 */
const IS_LIVE_TOO = [
  /ဖြန့်ချိ|ဖြန့်ဝေ|လွှင့်တင်|ထုတ်(?:ဝေ|လွှင့်)|(?<!ခွဲ|ဖယ်|ဆွဲ|ဖော်|ရွေး)ထုတ်(?:လိုက်|ရ|မ|ဖို့|လို့|တော့|သင့်|နိုင်)/iu,
  /(?<![a-z])(?:version|ဗားရှင်း|release|app|အက်ပ်|build|update|\p{Nd}\.\p{Nd})[^?]{0,40}ထုတ်|ပရိုဒက်ရှင်|live\s?(?:လုပ်|ဖြစ်|သွား|ဖွင့်)/iu,
  /(?<![a-z])(?:server|ဆာဗာ|online|အွန်လိုင်း|live|store|web\s?site|ဝဘ်ဆိုက်|cloud|အင်တာနက်)[^?]{0,40}တင်(?!း|ပြ)/iu,
  /(?<![a-z0-9])(?:main|master|ပင်မ)\s?(?:branch|ဘရန့်)?\s?(?:ထဲ|ပေါ်|ကို|သို့|ဆီ|နဲ့)[^?]{0,60}(?:merge|push|ထည့်|သွင်း|ပေါင်း|တင်(?!း|ပြ))/iu,
]
const IS_THEIRS_TOO = [
  /ငွေ|ပိုက်ဆံ|ကျပ်|ဒေါ်လာ|ဝယ်|ပေးချေ|ကုန်ကျ|ကျသင့်|စျေး|ဈေး|ကြေး(?!မုံ|နီ)|အခပေး|ဝန်ဆောင်ခ|ဘတ်ဂျက်|ငှား|(?<!ဒေတာ)ဘဏ်|ခရက်ဒစ်/iu,
  /စကားဝှက်|လျှို့ဝှက်|ပ(?:တ်|ါ့?)စ်?ဝ|သော့(?!ချက်)|အကောင့်|လော့(?:ဂ်?\s?အင်|ဂင်|\s?အင်)|account\s?(?:ထဲ|ကို)?\s?ဝင်/iu,
  /(?<![a-z])(?:data|database|table|backup|volume|history|ဒေတာ|အချက်အလက်|မှတ်တမ်း|အရန်)[^?]{0,60}(?:ဖျက်|ဖယ်ရှား|လွှင့်ပစ်|ရှင်း(?!ပြ|လင်း))/iu,
  /ဖျက်[^?]{0,60}(?:data|database|table|backup|volume|history|ဒေတာ|အချက်အလက်|မှတ်တမ်း|အရန်)/iu,
  /\p{Sc}\s?\p{Nd}|\p{Nd}\s?\p{Sc}/iu,
]

/** Letters without a shape that `UNSEEN` leaves alone, which would part a word that nobody sees parted. */
const JOINERS = /\u200b|\u200c|\u200d|\ufe0f/g
/** Words as they are read, for who looks for some of them: without the letters that nobody sees. */
export const lettersOf = (...texts: string[]): string =>
  texts.join('\n').replace(UNSEEN, '').replace(JOINERS, '').normalize('NFKC')

/**
 * Whether a question is about what is always the user's, like money, a password, production or a release, or one that they
 * said they want to choose themselves (`theirs`), so that no message of an agent counts as the answer. Its words count only
 * in this one direction: they give a question to the user, rather once too often. A question without them is no permission
 * either: what its task does then is asked by itself. `ordered`: they ordered that everything is finished, so what is only
 * about going live is not theirs to answer again.
 */
export function isTheirs(
  { text, options, theirs }: Pick<Ask, 'text' | 'options' | 'theirs'>,
  ordered = false,
): boolean {
  if (theirs) return true
  const words = lettersOf(text, ...options)
  if (IS_THEIRS.test(words) || IS_THEIRS_TOO.some((one) => one.test(words))) return true
  return !ordered && (IS_LIVE.test(words) || IS_LIVE_TOO.some((one) => one.test(words)))
}

/** What the bot reads beside a question that is not its own to answer. */
const notItsOwn = (ask: Ask, ordered: boolean): string =>
  needsHands(ask) ? ' (only the owner can do this)' : isTheirs(ask, ordered) ? ' (only the owner answers this)' : ''

/** Questions with their numbers and choices, as the bot reads them: words of a task. */
export function asksText({ asks, dropped, settled }: Omit<OpenAsks, 'turnId' | 'at'>, ordered = false): string {
  const lines = asks.map((ask, n) => {
    const choices = ask.options.length > 0 ? ` — ${ask.options.map((option) => inLine(option, 120)).join(' · ')}` : ''
    const best = ask.recommended ? ` (it recommends: ${inLine(ask.recommended, 120)})` : ''
    const isOver = settled.has(n + 1) ? ' (this is settled)' : dropped.has(n + 1) ? ' (the owner dropped this)' : null
    const whose = isOver ?? notItsOwn(ask, ordered)
    return `${n + 1}. ${inLine(ask.text, ASK_LETTERS)}${choices}${best}${whose}`
  })
  return lines.join('\n')
}

/** What stands before a question in the log of the bot: one that it left to the user, and one that they dropped. */
const STAYS = 'Left to you: '
const DROPPED = 'You dropped: '

/** A question as the engine writes it down, by which it is known again (`isSame`). */
export const wordsOf = ({ text, options }: Pick<Ask, 'text' | 'options'>): string =>
  inLine(options.length > 0 ? `${text} (${options.join(' · ')})` : text, ASK_LETTERS)
/** What was asked without its choices, for one line, of a question as it was written down (`wordsOf`). */
export const withoutChoices = (words: string): string => words.replace(/ \([^()]* · [^()]*\)$/, '')
const plain = (text: string) =>
  text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, '')
/**
 * Whether a task asks again what was left or dropped before. In other words it is another question: rather twice than
 * never.
 */
export const isSame = (left: string, ask: Pick<Ask, 'text' | 'options'>): boolean =>
  [ask.text, wordsOf(ask)].some((text) => plain(inLine(text, ASK_LETTERS)) === plain(left))

/** A question in the log of the bot, and since when it stands there. */
interface Logged {
  text: string
  at: number
}
export interface Standing {
  /** What the messages of the bot left to the user, as the newest of them left it. */
  stays: Logged[]
  /** What the user dropped. */
  dropped: Logged[]
  /** When the last of it was written: all rows of one time are read as one, so what comes next is never written at that. */
  last: number
}

/** What is older than that in the log of a store, the newest first, and from when on the log is read itself. */
interface Older {
  from: number
  rows: BotAction[]
}
const older = new WeakMap<Store, Older>()

/**
 * What still counts of the log from before a time, the newest first: each drop, because it is written only once, and of the
 * rest the last word about each chat, because what the bot leaves to the user is written anew as a whole each time. None of
 * it counts once the user wrote there.
 */
function stillCounts(store: Store, before: number): BotAction[] {
  const chats = new Map<string, { last: number; isOver: boolean }>()
  return store.listBotLog(MOST_STAYS, { kinds: STANDS, to: before - 1 }).filter(({ chatId, kind, at }) => {
    if (!chatId) return false
    const one = chats.get(chatId) ?? { last: at, isOver: false }
    chats.set(chatId, one)
    if (one.isOver || (kind !== 'passed' && at !== one.last)) return false
    one.isOver = store.userWroteSince(chatId, at)
    return !one.isOver
  })
}

/** Forgets the log of the bot from before a time, but for what still counts of it. */
export function forgetLog(store: Store, before: number): void {
  const keeps = stillCounts(store, before).map(({ id }) => id)
  store.forgetBotLog(before, keeps)
}

function olderOf(store: Store, from: number): Older {
  const known = older.get(store)
  if (known && from >= known.from && from - known.from < OLDER_AGAIN_MS) return known
  const found = { from, rows: stillCounts(store, from) }
  older.set(store, found)
  return found
}

/** What the log of the bot says of what chats ask, until the user wrote there, which answers it. By chat, or of one. */
export function standing(store: Store, now: number, chatId?: string): Map<string, Standing> {
  const { from, rows: before } = olderOf(store, now - LISTED_MS)
  const rows = [
    ...store.listBotLog(MOST_STAYS, { kinds: STANDS, from, ...(chatId ? { chatId } : {}) }),
    ...before.filter((row) => !chatId || row.chatId === chatId),
  ]
  const newest = new Map<string, number>()
  const all = new Map<string, Standing>()
  for (const { chatId, kind, text, at } of rows) {
    if (!chatId) continue
    const one = all.get(chatId) ?? { stays: [], dropped: [], last: at }
    all.set(chatId, one)
    if (kind === 'passed') one.dropped.push({ text: text.slice(DROPPED.length), at })
    if ((newest.get(chatId) ?? at) !== at) continue
    newest.set(chatId, at)
    // The log gives the last one first, and they were written in the order in which the task asks them.
    if (kind === 'stays') one.stays.unshift({ text: text.slice(STAYS.length), at })
  }
  for (const [id, one] of all) {
    const isOpen = ({ at }: Logged) => !store.userWroteSince(id, at)
    if (one.stays[0] && !isOpen(one.stays[0])) one.stays = []
    // The oldest is the last one, and where that still counts, all of them do.
    const oldest = one.dropped.at(-1)
    if (oldest && !isOpen(oldest)) one.dropped = one.dropped.filter(isOpen)
  }
  return all
}

/** What a message to a task that asks something answers of it, by the numbers of its questions. */
export interface Answered {
  asks: readonly Ask[]
  answered: ReadonlySet<number>
}

/**
 * The bot has written to a task that asks something: what its message does not answer stays the user's, with what an
 * earlier one left to them there. Gives the rows for its log, none when nothing changed. What it says that it answered
 * leaves the list, so the log says that too: the user finds there what was decided for them. What they dropped does not
 * come back.
 */
function staysAfter(
  { stays: kept, dropped }: Standing,
  { asks, answered }: Answered,
): { kind: 'stays' | 'settled' | 'replied'; text: string }[] {
  const before = kept.map(({ text }) => text)
  const isDropped = (ask: Ask) => dropped.some(({ text }) => isSame(text, ask))
  const others = before.filter((text) => !asks.some((ask) => isSame(text, ask)))
  const replied = asks.flatMap((ask, n) =>
    answered.has(n + 1) && !isDropped(ask)
      ? [{ kind: 'replied' as const, text: `Answered for you, in a message to its task: ${wordsOf(ask)}` }]
      : [],
  )
  const stays = [...others, ...asks.filter((ask, n) => !answered.has(n + 1) && !isDropped(ask)).map(wordsOf)]
  const known = new Set(before.map(plain))
  // It stands there already, like when its task is woken again and again and asks the same each time.
  if (stays.length === before.length && stays.every((text) => known.has(plain(text)))) return replied
  if (stays.length > 0)
    return [...replied, ...stays.map((text) => ({ kind: 'stays' as const, text: `${STAYS}${text}` }))]
  return [...replied, { kind: 'settled', text: 'Answered what it had left to you.' }]
}

/** What the log of the bot says of one chat now. */
const standingOf = (store: Store, chatId: string, now: number): Standing =>
  standing(store, now, chatId).get(chatId) ?? { stays: [], dropped: [], last: 0 }

/** Writes rows in the log of the bot, all at one time, and after all that stood there. */
function writes(
  store: Store,
  chatId: string,
  { last }: Standing,
  now: number,
  rows: readonly { kind: string; text: string }[],
): void {
  const row = { chatId, decisionId: null, at: Math.max(now, last + 1) }
  for (const { kind, text } of rows) store.logBot({ ...row, id: randomUUID(), kind, text: withoutSecrets(text) })
}

/** Writes down in the log of the bot what a message answers of what a chat asks, and what stays the user's. */
export function noteAsks(store: Store, chatId: string, asked: Answered, now: number): void {
  const stands = standingOf(store, chatId, now)
  writes(store, chatId, stands, now, staysAfter(stands, asked))
}

/** A question, as far as it is known again by it. */
type Asked = Pick<Ask, 'text' | 'options'>

/**
 * Of what stands on the list of the user of a chat, these questions are settled, with why. The others stay as they are.
 * `leaves`: what of the same answer is left to them instead, which stands there now.
 */
export function noteSettled(
  store: Store,
  chatId: string,
  asks: readonly Asked[],
  why: string,
  now: number,
  leaves: readonly Asked[] = [],
): void {
  if (asks.length === 0 && leaves.length === 0) return
  const stands = standingOf(store, chatId, now)
  const isAt = (list: readonly Logged[]) => (ask: Asked) => list.some(({ text }) => isSame(text, ask))
  const over = asks.filter(isAt(stands.stays))
  const rest = stands.stays.filter(({ text }) => !over.some((ask) => isSame(text, ask)))
  const comes = leaves.filter((ask) => !isAt(rest)(ask) && !isAt(stands.dropped)(ask))
  if (over.length === 0 && comes.length === 0) return
  const stays = [...rest.map(({ text }) => text), ...comes.map(wordsOf)]
  writes(store, chatId, stands, now, [
    ...over.map((ask) => ({ kind: 'settled', text: `${why} ${wordsOf(ask)}` })),
    ...stays.map((text) => ({ kind: 'stays', text: `${STAYS}${text}` })),
  ])
}

/** What only the user can answer or do, so that no message of an agent is the answer to it. */
const isOnlyTheirs = (ask: Ask): boolean => needsHands(ask) || isTheirs(ask)

/** What the Decider answered of what a chat asks leaves the list of the user, but what is only theirs. */
export function noteDecided(store: Store, chatId: string, asks: readonly Ask[]): void {
  noteSettled(
    store,
    chatId,
    asks.filter((ask) => !isOnlyTheirs(ask)),
    'By the Decider:',
    Date.now(),
  )
}

const NOTHING: ReadonlySet<number> = new Set()
/** Who answers what a chat asks with a message: the user, and Vecdo Bot, which says itself what (`#asked` of its tools). */
const ANSWERS: ReadonlySet<TurnBy> = new Set<TurnBy>(['user', 'voice', 'correction', 'bot'])

/**
 * A message closes in the chat all that its last answer asks, also one with which Vecdo only goes on, like after a restart
 * or a pause. While the user handed over everything, what such a message does not answer goes on their list. One of the
 * agent of another task or of the Decider may answer the rest, as always, but not what is only the user's. What stood on
 * the list since the task went on without them (late-asks.ts) leaves it when its main chat answers it that way; what the
 * Decider answers it says itself. Asked before the message is stored; what it gives writes it down once it is.
 */
export function asksBefore(store: Store, chat: Chat, by: TurnBy): () => void {
  const open = typeof by === 'string' && ANSWERS.has(by) ? null : openAsks(store, chat)
  if (!open) return () => {}
  const mayAnswer = by === 'task' || by === 'decider'
  const theirs = mayAnswer ? open.asks.filter(isOnlyTheirs) : open.asks
  const answered = by === 'task' ? open.asks.filter((ask) => !isOnlyTheirs(ask)) : []
  const leaves = store.handedChats().has(chat.id) ? theirs : []
  return () => noteSettled(store, chat.id, answered, 'In a message of another task:', Date.now(), leaves)
}

/** Whether a task has a main chat, which reads its answers (`leadOf` in the app). */
function hasMain(store: Store, { workspaceId }: Chat): boolean {
  const { leadChatId } = store.getWorkspace(workspaceId)
  return leadChatId !== null && store.findChat(leadChatId) !== undefined
}

/**
 * Whether the Decision Box alone is enough for what a chat asks, where the user is asked. Not where an agent may write next
 * and close it with that, like Vecdo Bot or a main chat in what they lead, nor for a turn that was cut off, which goes on
 * by itself: that stands on the list too, so that it stays.
 */
const isInBox = (store: Store, chat: Chat, led: ReadonlySet<string>): boolean =>
  chat.status === 'running' ||
  chat.status === 'waiting' ||
  (chat.status === 'finished' && !led.has(chat.id) && !hasMain(store, chat))

/** What was asked so long ago is not written down there any more. */
const isOld = ({ lastTurn }: Chat, now: number): boolean =>
  typeof lastTurn?.endedAt === 'number' && now - lastTurn.endedAt >= LISTED_MS

/**
 * Tasks become the user's again, by what `ends` does, like when they take everything back or its time is over. What these
 * ask waits in their Decision Box again. What does not stand there stays on their list, of a task that Vecdo Bot or a main
 * chat still leads and of one that was cut off, so it is written down here. What a turn asked that still runs is looked at
 * when it ends.
 */
export function handedBack<T>(store: Store, now: number, ends: () => T): T {
  const handed = store.handedChats(now)
  const chats = store.listChats().filter((chat) => handed.has(chat.id) && !isOld(chat, now))
  const asked = chats.flatMap((chat) => {
    const open = openAsks(store, chat)
    return open ? [{ chat, asks: open.asks }] : []
  })
  const running = chats.flatMap(({ id, lastTurn }) => {
    if (lastTurn?.status !== 'running' || asksOfCutOff(store.readTurn(lastTurn.id)).length === 0) return []
    return [[id, lastTurn.id] as const]
  })
  const done = ends()
  const still = store.handedChats(now)
  const led = store.ledChats(now)
  for (const { chat, asks } of asked) {
    if (still.has(chat.id) || isInBox(store, chat, led)) continue
    noteAsks(store, chat.id, { asks, answered: NOTHING }, now)
  }
  const back = running.filter(([id]) => !still.has(id))
  if (back.length > 0) store.changeAway({ asked: { ...store.getAway().asked, ...Object.fromEntries(back) } })
  return done
}

/**
 * Looks at the turns that had asked something and still ran when their tasks became the user's again. Once such a turn has
 * ended, its last word counts: what it still asks and the Decision Box does not show, like when it was cut off, stays on
 * the list, unless the user wrote there since. Kept over a restart, and handed over again it goes the way of the others.
 */
export function asksSinceBack(store: Store, now: number): void {
  const asked = Object.entries(store.getAway().asked)
  if (asked.length === 0) return
  const handed = store.handedChats(now)
  const led = store.ledChats(now)
  const running = asked.filter(([chatId, turnId]) => {
    const chat = store.findChat(chatId)
    const turn = store.findTurn(turnId)
    if (!chat || !turn || handed.has(chatId)) return false
    if (turn.status === 'running') return true
    const isShown = chat.lastTurn?.id === turnId && isInBox(store, chat, led)
    if (!isShown && !store.userWroteSince(chatId, turn.endedAt ?? now))
      noteAsks(store, chatId, { asks: asksOfEnded(store, turn), answered: NOTHING }, now)
    return false
  })
  if (running.length < asked.length) store.changeAway({ asked: Object.fromEntries(running) })
}

/** What Vecdo adds to a message of the bot, for the agent of the task: what of its questions that does not answer. */
export function staysNote(asks: readonly Pick<Ask, 'text'>[]): string {
  if (asks.length === 0) return ''
  const which = asks.map(({ text }) => `- ${text.replace(/\s+/g, ' ').trim()}`).join('\n')
  return `\n\n(Added by Vecdo, the app: this message does not answer what you asked the user here. It stays theirs, on their list, and nobody has allowed it:\n${which}\nDo all that goes without it, and ask it again under "decide" at the end of your answer, in the same words.)`
}

/** Whether someone who is told of a turn has not had it yet: it waits to be told, or works on what it was told now. */
export const isLooked = (store: Store, turnId: string): boolean =>
  store.wakesAbout(turnId).some((wake) => isAtIt(store, wake))

/** The same for one thing that someone is told, by its id, like that the checks of a pull request ended. */
export function isLookedAt(store: Store, wakeId: string): boolean {
  const wake = store.findWake(wakeId)
  return wake !== undefined && isAtIt(store, wake)
}

const isAtIt = (store: Store, { status, turnId: told }: Wake): boolean =>
  status === 'waiting' || (status === 'sent' && told !== null && store.findTurn(told)?.status === 'running')

/** What a chat asks the user, by which its task needs them (task-states.ts). */
export interface AsksLeft {
  /** Since when: what they put away is what they saw until then (`bot.dropLeft`). */
  at: number
  /** `n`: its number in that answer. Missing where only the messages of the bot left it open. */
  asks: (Pick<Ask, 'text' | 'options' | 'recommended' | 'pull'> & { n?: number })[]
  /** The turn whose answer asks it. `null`: only the messages of the bot left something open there. */
  turnId: string | null
  /** How many of these the messages of the bot left open, which nobody looks at any more. */
  kept: number
  /** All of it is something that they do outside the chat, and no question. */
  hands: boolean
}

/**
 * What nobody has answered in a chat: what its last answer asks, and what the messages of the bot left open there. `log`:
 * what the log of the bot says (`standing`). `null`: nothing.
 */
export function asksLeft(store: Store, chat: Chat, log: ReadonlyMap<string, Standing>): AsksLeft | null {
  if (store.enoughOf(chat.id)) return null
  const open = openAsks(store, chat, log)
  const settled = open ? [] : store.settledIn(chat.lastTurn?.id ?? '')
  const kept = (log.get(chat.id)?.stays ?? []).filter(
    ({ text }) =>
      !open?.asks.some((ask) => isSame(text, ask)) && !settled.some((one) => plain(one.text) === plain(text)),
  )
  const still = stillOpen(open)
  const asks = [
    ...still.map((ask) => {
      const { text, options, recommended, pull } = ask
      return { text, options, recommended, n: (open?.asks.indexOf(ask) ?? 0) + 1, ...(pull ? { pull } : {}) }
    }),
    ...kept.map(({ text }) => ({ text, options: [], recommended: null })),
  ]
  if (asks.length === 0) return null
  const at = Math.max(...(open ? [open.at] : []), ...kept.map((one) => one.at))
  return { at, asks, turnId: open?.turnId ?? null, kept: kept.length, hands: !kept.length && still.every(needsHands) }
}

/**
 * What the tasks of these chats ask and is left to the user, the newest first. While they are not asked, all that the bot
 * had and did not answer, and also what it did not look at in time. While it is stopped it looks at nothing, so then at
 * once all that does not stand in their Decision Box.
 */
export function leftToThem(
  store: Store,
  chats: readonly Chat[],
  named: (chat: Chat) => Pick<BotLeft, 'name' | 'project'>,
  now: number,
): BotLeft[] {
  const unasked = store.unaskedChats(now)
  const handed = store.handedChats(now)
  const led = store.ledChats(now)
  const all = standing(store, now)
  return chats
    .flatMap((chat): BotLeft[] => {
      const isUnasked = unasked.has(chat.id)
      // Work that they stopped and that would have to go on is a card in its chat, but here one line while they are not
      // asked (enough.ts).
      const { goOn } = chat
      if (isUnasked && goOn) {
        const asks = store.quoted(chat.id, [{ text: goOn.why, options: [], recommended: null }])
        return [
          { workspaceId: chat.workspaceId, chatId: chat.id, ...named(chat), asks, at: goOn.at, told: true as const },
        ]
      }
      if (store.enoughOf(chat.id)) return []
      const kept = all.get(chat.id)?.stays ?? []
      if (kept.length === 0 && !isUnasked && !handed.has(chat.id)) return []
      const open = openAsks(store, chat, all)
      const inBox = !isUnasked && isInBox(store, chat, led)
      const isListed =
        open !== null &&
        !inBox &&
        (isUnasked ? now - open.at > LOOKS_MS || !isLooked(store, open.turnId) : handed.has(chat.id))
      const asks = isListed ? stillOpen(open) : []
      // Asked again by its task, it stands there once: here with its choices, or in the Decision Box.
      const others = kept.filter(({ text }) => !(isListed || inBox) || !open?.asks.some((ask) => isSame(text, ask)))
      if (asks.length + others.length === 0) return []
      const words = [
        ...asks.map(({ text, options, recommended }) => ({ text: inLine(text, ASK_LETTERS), options, recommended })),
        ...others.map(({ text }) => ({ text, options: [], recommended: null })),
      ]
      const at = Math.max(...(isListed ? [open.at] : []), ...others.map((one) => one.at))
      const told = store.leavesOut(chat.id) ? { told: true as const } : {}
      return [
        {
          workspaceId: chat.workspaceId,
          chatId: chat.id,
          ...named(chat),
          asks: store.quoted(chat.id, words),
          at,
          ...told,
        },
      ]
    })
    .toSorted((a, b) => b.at - a.at)
}

/** What "Drop" takes away of a chat now, on their list and in the Decision Box. `null`: nothing. */
export const leftIn = (store: Store, chat: Chat, now: number): AsksLeft | null =>
  asksLeft(store, chat, standing(store, now, chat.id))

/**
 * "Drop", also of the Decision Box: the user does not want what a chat asks them to wait for them, as they saw it then. It
 * is their no to these questions, on every device: they are not listed again, nor when the bot writes there or their task
 * asks them once more, until the user writes in that chat. The history of the chat says so too, because the log of the bot
 * is read only for a while. Of work that they stopped it is that it stays as it is. Gives whether they are dropped: not
 * when something else stands there now, which the user has not seen.
 */
export function dropLeft(store: Store, chat: Chat, seen: number, now: number): boolean {
  if (chat.goOn && chat.goOn.at <= seen) {
    store.settleGoOn(chat.id)
    return true
  }
  const left = leftIn(store, chat, now)
  if (!left) return true
  if (left.at > seen) return false
  const words = left.asks.map(wordsOf)
  for (const one of words) {
    const text = withoutSecrets(`${DROPPED}${one}`)
    store.logBot({ id: randomUUID(), kind: 'passed', text, chatId: chat.id, decisionId: null, at: now })
  }
  const what = words.length === 1 ? 'this, so it does' : 'these, so they do'
  if (chat.lastTurn) store.settles(chat.lastTurn, `You put away ${what} not wait for you any more:`, words)
  return true
}
