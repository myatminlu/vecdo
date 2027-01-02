import {
  asksUser,
  type Decision,
  findStatus,
  type LeftToYou,
  SAY_STEPS,
  type SaidSo,
  type StatusPoint,
  type StatusSection,
  type TextChip,
  type TurnEvent,
} from '@vecdo/protocol'
import { inOneForm } from './letters.ts'
import { plainYes } from './plain-yes.ts'
import type { Store } from './store.ts'

// What a message of the user has of an agent's words. Their app signs all that they send, but not all of it is theirs: an
// answer in a card, or with Reply, has the point of the agent before it, like "Merge #12? — not yet", and what they copy
// from an answer into the box looks like their own. An agent may have written it because a page wanted it, so it asks for
// nothing by itself. What they answered to it does, for what it plainly asked them. That is so for a card of the Decider
// as well, which asks in words of its own what an agent left to them: their answer there is theirs, and the rest is not.
// What they only picked in a card they want, but who offered it put it into words.

/** A message, with the words of agents in it told apart. */
export interface Whose {
  /** All of it for who has to tell what they asked for, with what an agent wrote marked as that. */
  shown: string
  /** Only what they may have asked for: without what they answer. */
  own: string
  /** The same without what they copied from an agent beside words of their own. */
  typed: string
  /** The same without what they only picked of what was offered, whose words are of an agent too. */
  byHand: string
  /** What they only picked, each as it was offered, for who has to know what they read last before they sent it. */
  picks: string[]
  /** What of the message an agent wrote, as it stands there: what they answer, with what they picked of it. */
  about: string[]
  /** What the app had shown them of each of these, with what was said of what they picked. */
  seen: string[]
  /** The same without what they picked: only what an agent had asked or said, to which they answer. */
  to: string[]
  /** All of the message: each of these with what they answered to it, and first what stands before them. */
  exchanges: Exchange[]
}

/** What an agent had asked, as the app showed it, and what they said to that: in words of their own, or only picked. */
export interface Exchange {
  /** Nothing where it stands before all that they answered. */
  asked: string[]
  typed: string
  picks: string[]
  /** What was said there of what they picked. */
  means?: string | undefined
  /** What agents wrote there after it and before the answer, which that may be to instead. */
  after?: string | undefined
}

/**
 * The words that asked for something, for whoever reads later why it was done: theirs, and apart from these what of an
 * agent they answer, because in one quote all of it would look as if the user had written it.
 */
export function saidSo({ text, own, to }: Pick<Whose, 'own' | 'to'> & { text: string }): SaidSo & { words: string } {
  const wordsTo = to.map(quoted).filter(Boolean).join(' · ')
  // An answer without words, like a file alone, stands as it was sent.
  return wordsTo && own.trim() ? { words: own.trim(), wordsTo } : { words: text.trim() }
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
 * Whether these are such words that may also ask for what only the user decides. Never those from a phone, which is lost
 * more easily than a computer and allows nothing (phones.ts): a no in them counts as any other.
 */
export const mayAsk = (event: TurnEvent): event is OwnersEvent => isOwners(event) && event.fromPhone === undefined

/** The phone that they wrote it on, by its id, or `''` where that is not known. `null`: they wrote it in an app. */
export const phoneOf = ({ fromPhone, phoneId = '' }: OwnersEvent): string | null =>
  fromPhone === undefined ? null : phoneId

/** Stands before what they wrote on a phone, for who has to tell what they asked for. */
const ON_PHONE = '[on their phone] '
/** All that a text goes on in a new line with, whatever wrote it. */
const LINES = /\r\n?|[\n\v\f\u0085\u2028\u2029]/

/**
 * What they wrote on a phone, for who reads it beside other words of theirs: each line says where it is from, so that
 * none in the middle looks like a message of its own that came in another way. Without secrets already, which can go over
 * several lines.
 */
export const asOnPhone = (text: string): string =>
  text
    .split(LINES)
    .map((line) => ON_PHONE + line)
    .join('\n')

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
    if (ref) return `[the ${ref.kind === 'login' ? 'account or API key' : ref.kind} ${ref.id}]`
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
export function asShown(text: string, { asksApart = false }: { asksApart?: boolean } = {}): string {
  const { start, end, status } = findStatus(text) ?? { start: text.length, end: null, status: null }
  const points = (status ?? []).flatMap((section) => {
    const those = pointsIn(section).filter(({ asks }) => !(asks && asksApart))
    if (those.length === 0) return []
    return [section.title, ...those.map(inCard), ...those.flatMap(({ offer }) => offeredBy(offer))]
  })
  const rest = end === null ? '' : text.slice(end)
  return [text.slice(0, start), ...points, rest].map(withoutUnseen).join('\n').trim()
}

/** The points of a part of an answer, with what each offers, and whether it asks the user, who sees it in a card then. */
const pointsIn = ({ kind, items, points = [] }: StatusSection) =>
  items.map((text, n) => {
    const offer = points[n] ?? null
    return { text, offer, asks: kind === 'decide' && asksUser(text, offer) }
  })

/** What of a point its card shows as a choice. */
const offeredBy = (offer: StatusPoint | null): string[] => [
  ...new Set([...(offer?.options ?? []), ...(offer?.recommended ? [offer.recommended] : [])]),
]

/**
 * A point as its card shows it: the first address in it is a button there, which says no more than which pull request it
 * opens, or that it opens a link.
 */
function inCard({ text, asks }: { text: string; asks: boolean }): string {
  const [found = ''] = (asks && /https?:\/\/(?:(?!\]\()[^\s<>"'`])+/.exec(text)) || []
  if (!found) return text
  // What closes a bracket or ends the sentence behind it is not of the address.
  const url = found.replace(/[)\]}.,:;!?…။၊]+$/, '')
  const [, kind, number] = /^https?:\/\/(?:www\.)?github\.com\/[^/]+\/[^/]+\/(pull|issues)\/(\d+)/.exec(url) ?? []
  return `${text.replace(url, () => ' ')} (${number ? `${kind === 'pull' ? 'PR' : 'issue'} #${number}` : 'a link'})`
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
export function withoutTags(text: string): string {
  const end = text.lastIndexOf('>') + 1
  const upTo = text.slice(0, end).replace(/<(?![a-z][a-z0-9+.-]*:|[\w.+-]+@)[/!?]?[a-z][^>]*>/gi, ' ')
  return upTo + text.slice(end)
}

/**
 * What somebody wrote in a chat between two of its messages, and where that began. Of the user only what they typed: a
 * name that they picked and a text that they passed on others wrote. `phone`: what stands there from a phone of theirs,
 * whose words are never taken for theirs, but after which a "yes" alone is no longer about what stood above it.
 */
export interface Wrote {
  seq: number
  /** When the last of it was written, of a text or a card that a message there may answer. */
  at?: number
  by: 'user' | 'agent' | 'phone'
  text: string
  /** A card in which the Decider left something to them, in words of its own. */
  left?: LeftToYou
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
  /** When the last of that was written, where they did not reply to it: what came so shortly before they had not read. */
  at?: number | undefined
  /**
   * The steps that Vecdo had shown them last there and asked them about (left-steps.ts), however long before. `isNew`:
   * since the message that they wrote before this one. `isClear`: and since that message no agent wrote anything there, so
   * a "yes" without more is about exactly these.
   */
  shown?: { steps: readonly string[]; isNew: boolean; isClear: boolean }
}

/** What was written in a chat as they had it before them, with where the last text of an agent is, and all since theirs. */
function readLast(all: readonly Wrote[]): { before: Wrote[]; at: number; since: Wrote[] } | null {
  // A message of Vecdo with steps that no yes gets done asks them nothing.
  const before = all.filter(({ steps }) => steps?.length !== 0)
  const at = before.findLastIndex(isText)
  const from = before[at]?.seq ?? 0
  // One of which nobody wrote down when it was over counts until they wrote something, and an agent after that.
  const wrote = before.slice(0, Math.max(at, 0)).findLastIndex(({ by }) => by === 'user')
  const isOpen = before.some(
    ({ waits }, n) => waits && !waits.theirs && (waits.until === null ? n > wrote : waits.until > from),
  )
  return isOpen ? null : { before, at, since: before.slice(wrote + 1) }
}

const isText = ({ by, asked }: Wrote): boolean => by === 'agent' && !asked
const isAgents = (one: Wrote): boolean => isText(one) && !one.steps

/**
 * What an agent had written last when the user wrote in a chat, which their "yes" may be about. `null`: nobody knows,
 * because an agent asked something meanwhile that they never answered themselves, however that ended: by a pause, after
 * its time or by somebody in their place. Only what an agent wrote after that is what they had read last.
 */
export function saidLast(all: readonly Wrote[]): SaidLast | null {
  const found = readLast(all)
  if (!found) return null
  const { before, at, since } = found
  // What an agent wrote before Vecdo showed these, but not what they had answered by then.
  const last = before[at]?.steps ? since.findLast(isAgents) : before[at]
  // Of a card of the Decider they had the answer above it before them too, but not what the card asks in its place.
  const above = last?.left && since.findLast((one) => isAgents(one) && !one.left)
  const text = above ? `${asShown(above.text, { asksApart: true })}\n\n${last.text}` : last?.text
  const written = { text, ...(last?.at === undefined ? {} : { at: last.at }) }
  const shown = before.findLast((one) => one.steps)
  if (!shown?.steps) return written
  // Whatever stands there besides, above the steps or below them, may be what a "yes" is to: an offer has no question mark,
  // like 'Say "yes" and I translate the page', and an "ok" may only take note of the next message of Vecdo. No list of
  // words tells that in every language, so then the check reads all of it, and what Vecdo tells them to write for the steps
  // is not a "yes" alone but one that names them (`yesTo`).
  const isNew = since.some(({ steps }) => steps)
  return { ...written, shown: { steps: shown.steps, isNew, isClear: all.at(-1) === shown && !since.some(asksThem) } }
}

/**
 * Whether what an agent wrote may ask them something: not the steps that Vecdo showed, nor one that it wanted and that
 * nobody was asked about, nor a question that they answered.
 */
const asksThem = ({ by, steps, asked, card, waits }: Wrote): boolean =>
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
  const theirs = all.slice(from + 1).filter(asksThem)
  return theirs.flatMap(({ text }) => partOf(inOneForm(asShown(text)))).slice(-BESIDES)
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

/** Who says yes so soon after something came up was answering what stood there before. */
export const READ_MS = 3_000

/** What an agent asked last in a chat, as the app showed it. */
export interface AskedThere {
  /** Each thing that it asked: a point under their decision, and what of its text reads as a question. */
  asked: string[]
  /** All that it wrote with these, in its parts. */
  all: string[]
  /** What agents wrote there after that. */
  after?: string | undefined
}

/** How the status at the end of an answer begins. */
const STATUS = '```vecdo-status'
/** The answers in what an agent wrote, as one that goes on after an answer writes the next one behind it. */
function answersIn(text: string): { words: string; status: StatusSection[] }[] {
  const all: { words: string; status: StatusSection[] }[] = []
  let words = ''
  for (const [n, rest] of text.split(STATUS).entries()) {
    const part = n === 0 ? rest : STATUS + rest
    const found = findStatus(part)
    words += part.slice(0, found?.start)
    if (!found) continue
    all.push({ words, status: found.status ?? [] })
    words = found.end === null ? '' : part.slice(found.end)
  }
  return words.trim() ? [...all, { words, status: [] }] : all
}

/** The parts of a text between which a line has no word in it. */
function partsOf(text: string): string[] {
  const parts: string[][] = [[]]
  for (const line of text.split('\n')) {
    if (line.trim()) parts.at(-1)?.push(line)
    else parts.push([])
  }
  return parts.flatMap((lines) => (lines.length > 0 ? [lines.join('\n').trim()] : []))
}

/** What the last of these texts of agents asks that asks anything, the oldest first. */
function lastAsked(texts: readonly Pick<Wrote, 'by' | 'text' | 'left' | 'asked'>[]): AskedThere | null {
  const answers = texts.flatMap((one) => {
    // A card waits for a press, and a question for its own answer: what they write there may be meant for it.
    if (one.asked) return [{ asked: [], all: [asShown(one.text)] }]
    if (one.left) {
      const asked = pointsOf(one).map(({ seen }) => seen)
      return [{ asked, all: asked }]
    }
    return answersIn(one.text).map(({ words, status }) => {
      const said = partsOf(asShown(words))
      const points = status.map(({ kind, ...section }) =>
        pointsIn({ ...section, kind }).map((point) => ({ kind, text: asShown(inCard(point)) })),
      )
      const decide = points.flat().filter(({ kind }) => kind === 'decide')
      const asked = [...said.filter((part) => asksUser(part, null)), ...decide.map(({ text }) => text)]
      return { asked, all: [...said, ...points.flat().map(({ text }) => text)] }
    })
  })
  const at = answers.findLastIndex(({ asked }) => asked.length > 0)
  const last = answers[at]
  if (!last) return null
  const after = answers.slice(at + 1).flatMap(({ all }) => all)
  return { asked: last.asked.map(endOf), all: last.all, ...(after.length > 0 ? { after: after.join('\n\n') } : {}) }
}

/** Of a long part only its end is told, where its question stands, so nothing else of it counts as read. */
const endOf = (part: string): string => (part.length > SHOWN ? `…${part.slice(1 - SHOWN)}` : part)

/**
 * What an agent had asked in a chat when the user wrote there, for words that only agree to something: what they replied
 * to, or else the last that was asked since the message that they wrote before what an agent wrote there last. `null`:
 * nobody asked anything, or nobody knows what they answered, like where Vecdo had shown them steps meanwhile, or an agent
 * wrote something in the moment in which they did.
 */
export function askedThere(
  store: Pick<Store, 'quoteAt' | 'wroteBefore' | 'waitedAt'>,
  { chatId, seq, at }: { chatId: string; seq: number; at: number },
): AskedThere | null {
  const quote = store.quoteAt(chatId, seq)
  if (quote) {
    if (quote.who === 'user' || quote.who === 'vecdo') return null
    const all = partsOf(asShown(quote.text))
    // They chose it themselves, so it is what they answer, however it reads.
    return lastAsked([{ by: 'agent', text: quote.text }]) ?? { asked: [endOf(all.join('\n\n'))], all }
  }
  const since = readLast(store.wroteBefore(chatId, seq))?.since ?? []
  const isNew = (one: Wrote) => one.at !== undefined && at - one.at < READ_MS
  if (since.some((one) => one.steps || isNew(one)) || store.waitedAt(chatId, at)) return null
  // What they wrote on a phone answers nothing, but a "yes" after it is no longer to what stood above it.
  const onPhone = since.findLastIndex(({ by }) => by === 'phone')
  return lastAsked(since.slice(onPhone + 1).filter(asksThem))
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
export const MOST_READ = 600
const SHOWN = MOST_READ
/** Signs that nobody writes, which hold the places: not those of vecdo-bot-owner.ts, which stand in the same text. */
const FIRST = 0xf8000
const SIGNS = /[\u{f8000}-\u{ffffd}]/gu
/** The same for the parts of a text, each sign as one of them. */
const EACH_SIGN = /([\u{f8000}-\u{ffffd}])/u

/** Letters and digits alone, small, with where each stands in the text. A place that is held is one of them. */
function lettersOf(text: string): { plain: string; at: number[] } {
  const at: number[] = []
  const letters: string[] = []
  for (const found of text.matchAll(/[\p{L}\p{M}\p{N}\u{f8000}-\u{ffffd}]/gu)) {
    const small = found[0].toLowerCase()
    letters.push(small)
    for (let n = 0; n < small.length; n++) at.push(found.index)
  }
  // Joined at once: a text put together letter by letter stays a chain of all of them in memory, with up to 52 bytes for
  // each, and what a chat has is kept (`READ`).
  return { plain: letters.join(''), at }
}
const plainly = (text: string) => lettersOf(text.replace(SIGNS, ' ')).plain
/** By what a point is found before the answer to it: its letters, or where it has none, like "???", what it is. */
const keyOf = (point: string) => plainly(point) || point.trim()

/** A text without the signs that hold places in it, each as long as it was. */
export const withoutSigns = (text: string): string => text.replace(SIGNS, '  ')

/** What an agent, or the Decider in a card, asked or said in a point, as an answer to it has it. */
interface Point {
  key: string
  text: string
  /** What the app shows of it. */
  seen: string
  /** What they can pick there. */
  choices: Offered[]
}

/** What could be picked, with what the app showed of the point to which it was. */
type Choice = Offered & { seen: string }

function pointsOf({ by, text, left }: Pick<Wrote, 'by' | 'text' | 'left'>): Point[] {
  if (by !== 'agent') return []
  const point = (text: string, seen: string, choices: Offered[]): Point => ({
    ...{ key: keyOf(text), text: withoutSigns(text).trim(), seen },
    choices: choices.map(({ label, means }) => ({ label: withoutSigns(label).trim(), means })),
  })
  // Its own answer can be picked there as well.
  if (left)
    return left.items.map(({ what, point: of, leaning, options }) =>
      point(of ?? what, asShown(what), [...(leaning === null ? [] : [{ label: leaning, means: '' }]), ...options]),
    )
  // An agent that went on after an answer wrote more than one of them.
  const answers = text.split(/(?=```vecdo-status)/).flatMap((answer) => findStatus(answer)?.status ?? [])
  return answers.flatMap(pointsIn).map((one) =>
    point(
      one.text,
      asShown(inCard(one)),
      offeredBy(one.offer).map((label) => ({ label, means: '' })),
    ),
  )
}

/** The letters of a text and the points in it, once for each: a chat may have written much. */
const READ = new WeakMap<Wrote, { plain: string; points: Point[] }>()
function readOf(one: Wrote): { plain: string; points: Point[] } {
  const known = READ.get(one)
  if (known) return known
  const read = { plain: plainly(one.text), points: pointsOf(one) }
  READ.set(one, read)
  return read
}

/** What an agent wrote, in one line and without the signs that would end the place where it stands, so much of it. */
export const quotedTo = (text: string, most: number): string =>
  text
    .replace(/\s+/g, ' ')
    .replace(/["“”[\]]/g, "'")
    .trim()
    .slice(0, most)
export const quoted = (text: string): string => quotedTo(text, SHOWN)

/** How much of each quote stays where a message is too long, and how long the pieces of their own words are. */
const QUOTE = 200
const PIECE = 400

/** What stands in brackets, with no more than the beginning of each quote in it. */
const shortened = (mark: string): string =>
  mark
    .split('“')
    .map((part, n) => {
      const end = part.indexOf('”')
      return n > 0 && end > QUOTE ? `${part.slice(0, QUOTE)}…${part.slice(end)}` : part
    })
    .join('“')

/** A message in parts: each bracket whole, in which an agent's words stand, and the rest in pieces that end at a gap. */
function piecesOf(text: string): string[] {
  const pieces: string[] = []
  const add = (own: string) => {
    for (let at = 0; at < own.length; ) {
      const gap = own.lastIndexOf(' ', at + PIECE)
      const end = at + PIECE >= own.length ? own.length : gap > at + PIECE / 2 ? gap + 1 : at + PIECE
      pieces.push(own.slice(at, end))
      at = end
    }
  }
  let from = 0
  for (let at = text.indexOf('['); at >= 0; at = text.indexOf('[', from)) {
    const end = text.indexOf(']', at)
    if (end < 0) break
    add(text.slice(from, at))
    pieces.push(shortened(text.slice(at, end + 1)))
    from = end + 1
  }
  add(text.slice(from))
  return pieces
}

/**
 * A message in so much room, as a check reads it: of a long one the beginning, the end, and of what is between them what
 * `names` something. No bracket is cut open, or what an agent wrote would stand there as if the user had written it.
 */
export function inRoom(text: string, room: number, names: (part: string) => boolean = () => false): string {
  if (text.length <= room) return text
  const pieces = piecesOf(text)
  const taken = new Set<number>()
  const take = (order: number[], most: number, isOne: (piece: string) => boolean = () => true) => {
    let letters = 0
    for (const n of order) {
      const piece = pieces[n] ?? ''
      if (taken.has(n) || !isOne(piece)) continue
      letters += piece.length
      if (letters > most) return
      taken.add(n)
    }
  }
  const all = [...pieces.keys()]
  take(all, room / 4)
  take(all.toReversed(), room / 2)
  take(all, room / 4, names)
  const read = all.filter((n) => taken.has(n))
  return read.map((n, at) => `${at > 0 && read[at - 1] !== n - 1 ? '\n…\n' : ''}${pieces[n]}`).join('')
}

/** Something that can be picked, with what is said of it there. */
export interface Offered {
  label: string
  means: string
}

/** What they picked of what was offered, for who has to tell what they asked for. */
export const pickedOf = (picks: readonly Offered[]): string => {
  const said = picks.flatMap(({ means }) => (means.trim() ? [`“${quoted(means)}”`] : []))
  return `, and they picked what it offered${said.length > 0 ? `, of which it says ${said.join(', ')}` : ''}`
}

/**
 * What of an answer to a question they only picked, as the app writes it: one choice, or several with commas between them,
 * and `note`, what they wrote besides, behind them. A choice may have a comma in it, so all ways to read them are tried.
 */
export function picksIn(answer: string, offered: readonly Offered[]): { picks: readonly Offered[]; note: string } {
  /** Where a choice may begin, with the one before it: a list for each would be too much for a choice of many commas. */
  interface Way {
    one: Offered
    before: Way | null
  }
  const ways = new Map<number, Way | null>([[0, null]])
  let found: { way: Way | null; to: number } = { way: null, to: 0 }
  for (const [at, before] of ways)
    for (const one of offered) {
      if (!one.label || !answer.startsWith(one.label, at)) continue
      const to = at + one.label.length
      const way = { one, before }
      if (to > found.to && (to === answer.length || /^(?: — |\n\n)/.test(answer.slice(to, to + 3)))) found = { way, to }
      if (answer.startsWith(', ', to) && !ways.has(to + 2)) ways.set(to + 2, way)
    }
  const picks: Offered[] = []
  for (let { way } = found; way; way = way.before) picks.push(way.one)
  return { picks: picks.reverse(), note: answer.slice(found.to).replace(/^(?: — |\n\n)/, '') }
}

/**
 * What the user answered to a question that waited, in the same parts as a message: their app sends the answer alone, and
 * the question stands beside it here. That, and what they picked there, an agent wrote, or the Decider, which may have put
 * an answer of its own beside the choices. `wrote`: what they wrote besides, so it is empty where they only picked.
 */
export function whoseAnswer(
  store: Pick<Store, 'wroteBefore'>,
  decision: Pick<Decision, 'id' | 'chatId' | 'title' | 'detail' | 'options' | 'answer'>,
): Whose & { wrote: string } {
  const { id, chatId, title, detail, options } = decision
  const answer = decision.answer ?? ''
  const asked = asShown([title, detail ?? ''].join(' ').trim())
  const offered = options.map(({ label, description }) => ({ label, means: description ?? '' }))
  const advised = store.wroteBefore(chatId, Number.MAX_SAFE_INTEGER).flatMap(({ left }) => {
    if (left?.decisionId !== id) return []
    return left.items.flatMap(({ leaning }) => (leaning === null ? [] : [{ label: leaning.trim(), means: '' }]))
  })
  const { picks, note: wrote } = picksIn(answer, [...offered, ...advised])
  const labels = picks.map(({ label }) => label)
  const byHand = ownWords(wrote)
  const says = [quoted(labels.join(', ')), byHand].filter(Boolean).join(' — ')
  return {
    shown: `[to this question of an agent: “${quoted(asked)}”${picks.length > 0 ? pickedOf(picks) : ''}] ${says}`,
    ...{ own: ownWords(answer), typed: byHand, byHand, picks: labels, wrote, about: [] },
    ...{ seen: [asked, ...labels, ...picks.map(({ means }) => means)], to: [asked] },
    exchanges: [{ asked: [asked], typed: byHand, picks: labels, means: picks.map(({ means }) => means).join('') }],
  }
}

/** An answer up to what they answer next, behind the sign that holds the point before it. */
const ANSWERS = /([\u{f8000}-\u{ffffd}])([^\u{f8000}-\u{ffffd}]*)/gu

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
  // What was asked last with the same letters, with all that could ever be picked there, and what has more than one line.
  const asked = new Map<string, { seen: string; choices: Map<string, Choice> }>()
  const long = new Set<string>()
  for (const { key, text: point, seen, choices } of agents.flatMap(({ points }) => points)) {
    const all = asked.get(key)?.choices ?? new Map()
    for (const one of choices) if (one.label) all.set(one.label, { ...one, seen })
    asked.set(key, { seen, choices: all })
    if (point.includes('\n')) long.add(point)
  }
  let looks = 0
  const isWritten = (point: string) =>
    asked.has(point) ||
    (point.length >= POINT && looks++ < MOST_LINES && agents.some(({ plain }) => plain.includes(point)))
  type Held = Pick<Whose, 'shown' | 'own' | 'typed' | 'byHand'>
  const held = new Map<string, Held>()
  const hold = (one: Held) => {
    const sign = String.fromCodePoint(FIRST + held.size)
    held.set(sign, one)
    return sign
  }
  const about: string[] = []
  const seen: string[] = []
  const to: string[] = []
  /** What stands before an answer, by the sign that holds it: which one it is of `about`, and what could be picked. */
  const answers = new Map<string, { n: number; choices: ReadonlyMap<string, Choice> }>()
  const toThis = (what: string, picked = ''): Held => ({
    shown: `[to this, which an agent wrote: “${quoted(what)}”${picked}] `,
    ...{ own: ' ', typed: ' ', byHand: ' ' },
  })
  const answered = (point: string) => {
    const known = asked.get(keyOf(point))
    const what = known?.seen ?? asShown(point)
    const sign = hold(toThis(what))
    answers.set(sign, { n: about.push(point) - 1, choices: known?.choices ?? new Map() })
    seen.push(what)
    to.push(what)
    return sign
  }

  let rest = withoutSigns(text)
  // A point of more than one line first, as it stands.
  for (const point of [...long].toSorted((a, b) => b.length - a.length))
    if (rest.includes(`${point}${BETWEEN}`)) rest = rest.replace(`${point}${BETWEEN}`, () => answered(point))
  rest = rest
    .split('\n')
    .map((line) => {
      for (let at = line.lastIndexOf(BETWEEN); at > 0; at = line.lastIndexOf(BETWEEN, at - 1)) {
        const point = keyOf(line.slice(0, at))
        if (point && isWritten(point)) return `${answered(line.slice(0, at))}${line.slice(at + BETWEEN.length)}`
      }
      return line
    })
    .join('\n')
  // What they only picked is all of an answer, or a line of it, where a line that nobody knows stands below.
  const picks: string[] = []
  /** What they picked, by the sign that holds it. */
  const picked = new Map<string, Offered>()
  rest = rest.replace(ANSWERS, (all, sign: string, answer: string) => {
    const { n = 0, choices } = answers.get(sign) ?? {}
    const lines = [answer.trim(), answer.trimStart().split('\n', 1).join().trimEnd()]
    const choice = choices?.get(lines.find((one) => choices.has(one)) ?? '')
    if (!choice) return all
    const { label, means, seen: what } = choice
    picks.push(label)
    const at = answer.indexOf(label)
    about[n] += `${BETWEEN}${answer.slice(0, at)}${label}`
    seen[n] = [what, label, means].join('\n').trim()
    held.set(sign, toThis(what, pickedOf([choice])))
    const words = other(label)
    const pick = hold({ shown: quoted(words), own: words, typed: words, byHand: ' ' })
    picked.set(pick, choice)
    return `${sign}${answer.slice(0, at)}${pick}${answer.slice(at + label.length)}`
  })
  const runs = runsIn(rest, before)
  const isAll =
    runs.length === 1 && picks.length === 0 && plainly(rest.slice(0, runs[0]?.from) + rest.slice(runs[0]?.to)) === ''
  for (const { from, to } of runs.toReversed()) {
    const copy = rest.slice(from, to)
    const words = isAll ? copy : ' '
    const sign = hold({
      shown: `[copied from what an agent wrote: “${quoted(copy)}”]`,
      ...{ own: copy, typed: words, byHand: words },
    })
    rest = `${rest.slice(0, from)}${sign}${rest.slice(to)}`
  }
  const kept = other(rest)
  const filled = (which: keyof Held) => kept.replace(SIGNS, (sign) => held.get(sign)?.[which] ?? ' ').trim()
  const exchanges: Exchange[] = [{ asked: [], typed: '', picks: [] }]
  for (const part of kept.split(EACH_SIGN)) {
    const n = answers.get(part)?.n
    if (n !== undefined) exchanges.push({ asked: [to[n] ?? ''], typed: '', picks: [] })
    const last = exchanges.at(-1)
    if (!last || n !== undefined) continue
    const pick = picked.get(part)
    if (!pick) last.typed += held.get(part)?.own ?? part
    else {
      last.picks.push(pick.label)
      if (pick.means.trim()) last.means = [last.means ?? '', pick.means].join(' ').trim()
    }
  }
  return {
    ...{ shown: filled('shown'), own: filled('own'), typed: filled('typed'), byHand: filled('byHand') },
    ...{ picks, about, seen, to },
    exchanges: exchanges.filter((one, n) => n > 0 || one.typed.trim() !== ''),
  }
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
