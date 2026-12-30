import { findStatus, SAY_STEPS, type TextChip, type TurnEvent } from '@vecdo/protocol'
import { plainYes } from './plain-yes.ts'
import type { Store } from './store.ts'

// What a message of the user has of an agent's words. Their app signs all that they send, but not all of it is theirs: an
// answer in a card, or with Reply, has the point of the agent before it, like "Merge #12? — not yet", and what they copy
// from an answer into the box looks like their own. An agent may have written it because a page wanted it, so it asks for
// nothing by itself. What they answered to it does, for what it plainly asked them.

/** A message, with the words of agents in it told apart. */
export interface Whose {
  /** All of it for who has to tell what they asked for, with what an agent wrote marked as that. */
  shown: string
  /** Only what they may have asked for: without what they answer. */
  own: string
  /** The same without what they copied from an agent beside words of their own. */
  typed: string
  /** What an agent wrote and they answer. */
  about: string[]
}

export type OwnersEvent = Extract<TurnEvent, { type: 'turn.started' | 'message.added' }>

/** Whether these are words that the user wrote now, not Vecdo, a task, an automation or a follow-up. */
export function isOwners(event: TurnEvent): event is OwnersEvent {
  if (event.type === 'message.added') return !event.byTask && !event.byBot && !event.byCorrection
  if (event.type !== 'turn.started') return false
  const { byVecdo, byDecider, byTask, byBot, byCorrection, resumed, automationId, followUp, woke } = event
  return !(byVecdo || byDecider || byTask || byBot || byCorrection || resumed || automationId || followUp || woke)
}

/**
 * What the user typed in a message, without what they only picked from a list or added: the name of a task was written by
 * an agent, and that of a file by whoever made it, so what these names say is not what the user said. `gap` gives what
 * stands in the place of each.
 */
export const typed = (
  { text, chips = [] }: { text: string; chips?: TextChip[] | undefined },
  gap: (chip: TextChip) => string,
): string =>
  chips
    .toSorted((one, other) => other.at - one.at)
    .reduce((rest, chip) => `${rest.slice(0, chip.at)}${gap(chip)}${rest.slice(chip.at + chip.length)}`, text)

/** The same for who has to tell what they asked for: each gap says what stands there, with the id of what was picked. */
export const typedBy = (message: { text: string; chips?: TextChip[] | undefined }): string =>
  typed(message, ({ ref, folder, attachment }) => {
    if (ref) return `[the ${ref.kind} ${ref.id}]`
    return folder
      ? '[a folder that they added]'
      : attachment
        ? '[a file that they added]'
        : '[a secret that they named]'
  })

/** A quote of so many letters is a text of somebody else, and a shorter one may be a name. */
const QUOTED = 80
/**
 * What they wrote without what they only passed on, like code, a quoted mail or a long text in quotes: the check is told
 * that these ask for nothing, and it is better not to show it an order that is none.
 */
export function ownWords(text: string): string {
  const cut = '[a text that they passed on]'
  return text
    .replace(/```[\s\S]*?(?:```|$)/g, cut)
    .replace(/^[ \t]*>.*(?:\n[ \t]*>.*)*/gm, cut)
    .replace(/"[^"]*"|“[^”]*”|«[^»]*»|「[^」]*」/g, (quote) =>
      quote.length > QUOTED || /\n/.test(quote) ? cut : quote,
    )
}

/**
 * What the app shows of a text of an agent, for what a "yes" to it can be about. It draws Markdown, which has parts that
 * nobody sees: a comment, a tag, the address behind the words of a link, and in the block at the end of an answer what is
 * none of its points. An agent that a page fooled may write there where a step goes, or a whole command.
 */
export function asShown(text: string): string {
  const { start, end, status } = findStatus(text) ?? { start: text.length, end: null, status: null }
  const points = (status ?? []).flatMap(({ title, items, points: offers = [] }) => [
    ...[title, ...items],
    ...offers.flatMap((offer) => offer?.options ?? []),
  ])
  const rest = end === null ? '' : text.slice(end)
  return [text.slice(0, start), ...points, rest].map(withoutUnseen).join('\n').trim()
}

/** In code all of it is shown, but for what stands behind the marks with which a block of it begins. */
const withoutUnseen = (text: string): string =>
  text
    .split(/(^[ \t]*(?:```|~~~)[\s\S]*?(?:^[ \t]*(?:```|~~~)|(?![\s\S]))|`[^`\n]+`)/m)
    .map((part, n) =>
      n % 2 === 1
        ? part.replace(/^([ \t]*(?:```|~~~))[^\n]*/, '$1')
        : withoutTags(
            part
              .replace(/<!--[\s\S]*?(?:-->|(?![\s\S]))/g, ' ')
              .replace(
                /^[ \t>]*(?:(?:[-*+]|\d{1,9}[.)])[ \t]+)*\[[^\]\n]+\]:[^\n]*(?:\n[ \t]+(?:\S+$|["'(])[^\n]*)?/gm,
                ' ',
              )
              .replace(/\]\((?:[^()\n]|\([^()\n]*\))*\)/g, ']')
              .replace(/\]\[[^\]\n]*\]/g, ']'),
          ),
    )
    .join('')

/** Only up to the last sign that ends one: a long text of nothing but beginnings would hold up the engine. */
function withoutTags(text: string): string {
  const end = text.lastIndexOf('>') + 1
  const upTo = text.slice(0, end).replace(/<(?![a-z][a-z0-9+.-]*:|[\w.+-]+@)[/!?]?[a-z][^>]*>/gi, ' ')
  return upTo + text.slice(end)
}

/**
 * What somebody wrote in a chat between two of its messages, and where that began. Of the user only what they typed: a
 * name that they picked and a text that they passed on others wrote.
 */
export interface Wrote {
  seq: number
  by: 'user' | 'agent'
  text: string
  /** What an agent asked with an answer of its own, or a step that it wanted: no text that a message answers. */
  asked?: true
  /** Of that a card of Vecdo Bot, which waits for a press: who writes "yes" below it may mean that. */
  card?: true
  /** Vecdo showed them steps that were left out, with commands of agents: the ids of those that a yes counts for. */
  steps?: readonly string[]
  /** What of that waited for an answer: its id, until which event, where that is known, and whether the user gave it. */
  waits?: { id: string; until: number | null; theirs: boolean }
}

/** What stood last in a chat when the user wrote there. */
export interface SaidLast {
  /** What an agent had written last, which their "yes" may be about. */
  text: string | undefined
  /**
   * The steps that Vecdo had shown them last there and asked them about (left-steps.ts), however long before. `isNew`:
   * since the message that they wrote before this one. `isClear`: and since that message no agent wrote anything there, so
   * a "yes" without more is about exactly these.
   */
  shown?: { steps: readonly string[]; isNew: boolean; isClear: boolean }
}

/**
 * What an agent had written last when the user wrote in a chat, which their "yes" may be about. `null`: nobody knows,
 * because an agent asked something meanwhile that they never answered themselves, however that ended: by a pause, after
 * its time or by somebody in their place. Only what an agent wrote after that is what they had read last.
 */
export function saidLast(all: readonly Wrote[]): SaidLast | null {
  // A message of Vecdo with steps that no yes gets done asks them nothing.
  const before = all.filter(({ steps }) => steps?.length !== 0)
  const isText = ({ by, asked }: Wrote) => by === 'agent' && !asked
  const at = before.findLastIndex(isText)
  const from = before[at]?.seq ?? 0
  // One of which nobody wrote down when it was over counts until they wrote something, and an agent after that.
  const wrote = before.slice(0, Math.max(at, 0)).findLastIndex(({ by }) => by === 'user')
  const isOpen = before.some(
    ({ waits }, n) => waits && !waits.theirs && (waits.until === null ? n > wrote : waits.until > from),
  )
  if (isOpen) return null
  const since = before.slice(wrote + 1)
  const isAgents = (one: Wrote) => isText(one) && !one.steps
  // What an agent wrote before Vecdo showed these, but not what they had answered by then.
  const { text } = (before[at]?.steps ? since.findLast(isAgents) : before[at]) ?? {}
  const shown = before.findLast((one) => one.steps)
  if (!shown?.steps) return { text }
  // Whatever stands there besides, above the steps or below them, may be what a "yes" is to: an offer has no question mark,
  // like 'Say "yes" and I translate the page', and an "ok" may only take note of the next message of Vecdo. No list of
  // words tells that in every language, so then the check reads all of it, and what Vecdo tells them to write for the steps
  // is not a "yes" alone but one that names them (`yesTo`).
  const isNew = since.some(({ steps }) => steps)
  return { text, shown: { steps: shown.steps, isNew, isClear: all.at(-1) === shown && !since.some(mayAsk) } }
}

/**
 * Whether what an agent wrote may ask them something: not the steps that Vecdo showed, nor one that it wanted and that
 * nobody was asked about, nor a question that they answered.
 */
const mayAsk = ({ by, steps, asked, card, waits }: Wrote): boolean =>
  by === 'agent' && !steps && (!asked || card === true || waits?.theirs === false)

/** The steps that Vecdo had shown last in a chat and that a yes gets done, whatever stands or was asked there since. */
export const lastShown = (all: readonly Wrote[]): readonly string[] =>
  all.findLast(({ steps }) => steps?.length)?.steps ?? []

/** A step in the words of an agent, in English and in Burmese. */
const A_STEP = /\bsteps?\b|အဆင့်/giu
/** What Vecdo tells the user to write for the steps that it shows. Agents are told to leave that to it. */
const TOLD = Object.values(SAY_STEPS)
/** Of so many texts of agents, and of each so much, the check is told. */
const BESIDES = 4

/**
 * What agents wrote there to which a yes of the user (`own`) may be instead of the steps that Vecdo had shown last, the
 * oldest first: since what they wrote before these. To a "yes" alone all of it may be. One that says itself that it is to
 * a step is only to a step of an agent. And the words that Vecdo tells them are to nothing else, unless an agent told them
 * these: one that a page fooled may have them written for something harmless.
 */
export function besides(all: readonly Wrote[], own: string): string[] {
  const words = TOLD.map(plainly)
  const isTold = words.includes(plainly(own))
  const partOf = (text: string): string[] => {
    // What it offers stands at its end.
    if (plainYes(own) === 'yes') return text ? [text.slice(-SHOWN)] : []
    const { plain, at } = lettersOf(text)
    const last = isTold ? Math.max(...words.map((one) => plain.lastIndexOf(one))) : -1
    const place = isTold ? (at[last] ?? -1) : ([...text.matchAll(A_STEP)].at(-1)?.index ?? -1)
    return place < 0 ? [] : [text.slice(Math.max(0, place - SHOWN / 2), place + SHOWN / 2)]
  }
  const at = all.findLastIndex(({ steps }) => steps?.length)
  const from = all.slice(0, Math.max(at, 0)).findLastIndex(({ by }) => by === 'user')
  const theirs = all.slice(from + 1).filter(mayAsk)
  return theirs.flatMap(({ text }) => partOf(asShown(text))).slice(-BESIDES)
}

/**
 * Those of the steps `shown` that words of the user say yes to and nothing else. What says itself that it is to these is a
 * yes to them, which Vecdo tells them to write, but to "this step" only where it was one. A "yes" alone is one only where
 * nothing else can be meant, by what stood there last (`said`).
 */
export function yesTo(shown: readonly string[], own: string, said: SaidLast | null): readonly string[] {
  const yes = plainYes(own)
  const isTo = yes === 'yes' ? said?.shown?.isClear : yes === 'steps' || (yes === 'step' && shown.length === 1)
  return isTo ? shown : []
}

/**
 * What a message of the user answers, which may only be "yes": what they replied to, also with a message into a turn that
 * ran, or else what an agent had written last in that chat, also in that turn. `chatId`: where that stands, because with
 * Reply it may be of another task. `null`: nobody knows, because an agent asked something that they never answered.
 */
export function answersTo(
  store: Pick<Store, 'quoteAt' | 'wroteBefore' | 'waitedAt'>,
  { chatId, seq, at }: { chatId: string; seq: number; at: number },
): (SaidLast & { chatId: string }) | null {
  const quote = store.quoteAt(chatId, seq)
  // To what Vecdo showed them as left out, or to one step of it, and so to nothing else that stands there.
  if (quote?.steps) return { text: undefined, shown: { steps: quote.steps, isNew: true, isClear: true }, chatId }
  if (quote) return { text: quote.text, chatId: quote.chatId }
  const said = saidLast(store.wroteBefore(chatId, seq))
  return said && !store.waitedAt(chatId, at) ? { ...said, chatId } : null
}

/** What a check is told where `answersTo` knows nothing. */
const NOBODY_KNOWS =
  'An agent asked something in that chat before the owner wrote their newest words, and they never answered that itself. Whether these words answer it, or something else, nobody knows: a "yes" alone, or words that do not name this step themselves, ask for nothing here.'

/** What a check is told of anything else where Vecdo had shown them steps before their newest words. */
const OF_STEPS =
  'Before their newest words, and after what they had written before, Vecdo, the app, showed the owner other steps that were left out, each with its command, and asked them to answer there. A "yes" that may be about those asks for nothing here.'

/**
 * What a check is told of what words of the user answer, which it reads beside them: nothing where these only say yes to
 * steps that Vecdo showed them, because it would look as if they had answered the agent.
 */
export function answeredFor(said: SaidLast | null, own: string): { text: string | null; facts: string[] } {
  if (!said) return { text: null, facts: [NOBODY_KNOWS] }
  const isYes = yesTo(said.shown?.steps ?? [], own, said).length > 0
  const text = isYes || said.text === undefined ? null : asShown(said.text)
  return { text, facts: said.shown?.isNew ? [OF_STEPS] : [] }
}

/**
 * Whether a message replies to one in another task than `ofTask`: it is about that one and asks for nothing here by
 * itself, however many they wrote after it. One in the chat where they wrote it, like their main chat, is of none.
 */
export function isToAnother(
  store: Pick<Store, 'quoteAt'>,
  { chatId, seq }: { chatId: string; seq: number },
  ofTask: string,
): boolean {
  const quote = store.quoteAt(chatId, seq)
  return quote !== null && quote.chatId !== chatId && quote.chatId !== ofTask
}

/** Stands before the words of such a message for who has to tell what they asked for. A no in them still says no. */
export const TO_ANOTHER =
  '[a reply to a message in another task, so it asks for nothing here unless it names this step or this task itself] '

/** Between a point of an agent and the answer to it, as the app writes both in one line. */
const BETWEEN = ' — '
/** So many letters in a row are not the same by chance, and of the point before an answer fewer are enough. */
const COPIED = 40
const POINT = 12
/** Every copy has a part of so many letters that begins at a multiple of them, so only these are looked for in all. */
const PART = COPIED / 2
/** So many lines are looked for in all that agents wrote, as a paste may have thousands. */
const MOST_LINES = 200
/** How much of what an agent wrote is shown again. */
const SHOWN = 600
/** Signs that nobody writes, which hold the places: not those of vecdo-bot-owner.ts, which stand in the same text. */
const FIRST = 0xf8000
const SIGNS = /[\u{f8000}-\u{ffffd}]/gu

/** Letters and digits alone, small, with where each stands in the text. A place that is held is one of them. */
function lettersOf(text: string): { plain: string; at: number[] } {
  const at: number[] = []
  let plain = ''
  for (const found of text.matchAll(/[\p{L}\p{M}\p{N}\u{f8000}-\u{ffffd}]/gu)) {
    const small = found[0].toLowerCase()
    plain += small
    for (let n = 0; n < small.length; n++) at.push(found.index)
  }
  return { plain, at }
}
const plainly = (text: string) => lettersOf(text.replace(SIGNS, ' ')).plain

/** The letters of a text and the points of its answers, once for each: a chat may have written much. */
const READ = new WeakMap<Wrote, { plain: string; points: string[] }>()
function readOf(one: Wrote): { plain: string; points: string[] } {
  const known = READ.get(one)
  if (known) return known
  // An agent that went on after an answer wrote more than one of them.
  const answers = one.by === 'agent' ? one.text.split(/(?=```vecdo-status)/) : []
  const points = answers.flatMap((answer) => (findStatus(answer)?.status ?? []).flatMap(({ items }) => items))
  const read = { plain: plainly(one.text), points }
  READ.set(one, read)
  return read
}

/** What an agent wrote, in one line and without the signs that would end the place where it stands. */
export const quoted = (text: string): string =>
  text
    .replace(/\s+/g, ' ')
    .replace(/["“”[\]]/g, "'")
    .trim()
    .slice(0, SHOWN)

/**
 * Tells the words of agents in a message of the user apart. `before`: what was written in that chat before it, the oldest
 * first. A whole message of the user stays theirs when they write it once more, also when an agent said it after them,
 * but not a part of it: an agent may have left out the "not". `other`: does something with the rest, like cutting out what
 * the user quoted.
 */
export function whoseWords(
  text: string,
  before: readonly Wrote[],
  other: (words: string) => string = (words) => words,
): Whose {
  const agents = before.filter(({ by }) => by === 'agent').map(readOf)
  const points = [...new Set(agents.flatMap((one) => one.points))]
  const exactly = new Set(points.map(plainly))
  let looks = 0
  const isWritten = (point: string) =>
    exactly.has(point) ||
    (point.length >= POINT && looks++ < MOST_LINES && agents.some(({ plain }) => plain.includes(point)))
  const about: string[] = []
  const copies: string[] = []
  const place = () => String.fromCodePoint(FIRST + about.length + copies.length)
  const held = new Map<string, { shown: string; own: string; typed: string }>()
  const answered = (point: string) => {
    const sign = place()
    about.push(point.trim())
    held.set(sign, { shown: `[to this, which an agent wrote: “${quoted(asShown(point))}”] `, own: ' ', typed: ' ' })
    return sign
  }

  let rest = text.replace(SIGNS, '  ')
  // A point of more than one line first, as it stands.
  for (const point of points.toSorted((a, b) => b.length - a.length))
    if (point.includes('\n') && rest.includes(`${point}${BETWEEN}`))
      rest = rest.replace(`${point}${BETWEEN}`, () => answered(point))
  rest = rest
    .split('\n')
    .map((line) => {
      for (let at = line.lastIndexOf(BETWEEN); at > 0; at = line.lastIndexOf(BETWEEN, at - 1)) {
        const point = plainly(line.slice(0, at))
        if (point && isWritten(point)) return `${answered(line.slice(0, at))}${line.slice(at + BETWEEN.length)}`
      }
      return line
    })
    .join('\n')
  const runs = runsIn(rest, before)
  const isAll = runs.length === 1 && plainly(rest.slice(0, runs[0]?.from) + rest.slice(runs[0]?.to)) === ''
  for (const { from, to } of runs.toReversed()) {
    const copy = rest.slice(from, to)
    const sign = place()
    copies.push(copy)
    held.set(sign, {
      shown: `[copied from what an agent wrote: “${quoted(copy)}”]`,
      own: copy,
      typed: isAll ? copy : ' ',
    })
    rest = `${rest.slice(0, from)}${sign}${rest.slice(to)}`
  }
  const kept = other(rest)
  const filled = (which: 'shown' | 'own' | 'typed') =>
    kept.replace(SIGNS, (sign) => held.get(sign)?.[which] ?? ' ').trim()
  return { shown: filled('shown'), own: filled('own'), typed: filled('typed'), about }
}

/** So many letters of a word beside a copy may be the same by chance, like the end of "please" and of "here". */
const CHANCE = 3

/** Where a text has long runs of letters that an agent wrote before. */
function runsIn(text: string, before: readonly Wrote[]): { from: number; to: number }[] {
  const { plain, at } = lettersOf(text)
  if (plain.length < COPIED || before.length === 0) return []
  const windows = new Map<string, number[]>()
  const parts = new Set<string>()
  for (let n = 0; n + PART <= plain.length; n++) {
    parts.add(plain.slice(n, n + PART))
    if (n + COPIED > plain.length) continue
    const window = plain.slice(n, n + COPIED)
    const starts = windows.get(window)
    if (starts) starts.push(n)
    else windows.set(window, [n])
  }
  // Of each letter which text of an agent had it first.
  const first: (number | null)[] = Array.from({ length: plain.length }, () => null)
  for (const [place, one] of before.entries()) {
    if (one.by !== 'agent') continue
    const wrote = readOf(one).plain
    for (let part = 0; part + PART <= wrote.length; part += PART) {
      if (!parts.has(wrote.slice(part, part + PART))) continue
      for (let n = Math.max(0, part - PART); n <= part; n++) {
        const window = wrote.slice(n, n + COPIED)
        const starts = windows.get(window)
        if (!starts) continue
        windows.delete(window)
        for (const start of starts) for (let n = start; n < start + COPIED; n++) first[n] ??= place
      }
    }
  }
  const runs: { from: number; to: number }[] = []
  const isInWord = (n: number) =>
    n > 0 && n < plain.length && /^[\p{L}\p{M}\p{N}]*$/u.test(text.slice(at[n - 1], at[n]))
  for (let from = 0; from < first.length; from++) {
    let to = from
    let place = before.length
    for (; typeof first[to] === 'number'; to++) place = Math.min(place, first[to] ?? place)
    if (to === from) continue
    // Exactly a whole message of theirs from before that is what they wrote themselves. Anything less, or one letter
    // more, may be what an agent made of it.
    let [start, end] = [from, to]
    while (start - from < CHANCE && isInWord(start)) start++
    while (to - end < CHANCE && isInWord(end)) end--
    const theirs = before.slice(0, place).filter(({ by }) => by === 'user')
    const isWhole = (piece: string) => theirs.some((one) => readOf(one).plain === piece)
    if (![plain.slice(from, to), plain.slice(start, end)].some(isWhole)) runs.push({ from, to })
    from = to
  }
  return runs.map(({ from, to }) => ({
    from: at[from] ?? 0,
    to: (at[to - 1] ?? 0) + (String.fromCodePoint(text.codePointAt(at[to - 1] ?? 0) ?? 32).length || 1),
  }))
}
