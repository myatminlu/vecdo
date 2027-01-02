import {
  type ChatEvent,
  findStatus,
  MOST_QUOTED,
  type Quote,
  type ReplyTo,
  RequestError,
  type TextChip,
  type TurnEvent,
  writerOf,
} from '@vecdo/protocol'
import { withoutSecrets } from './masking.ts'
import type { Store } from './store.ts'

// The message that a message of the user replies to, as the owner asked on 2026-12-23, so that the agent knows which one
// is meant, also Vecdo Bot, for whom every turn is a new session. A client says only which message it is, and which words
// of it. What it says, who wrote it and when comes from the database, so that nobody is quoted with what they never said.

/** What does not end what an agent says: its next words go on with it, as the chat shows them. */
const BESIDE = new Set<TurnEvent['type']>([
  ...(['tool.finished', 'cost', 'usage', 'context.updated', 'message.read', 'jobs', 'session.started'] as const),
  // The chat lists what ran unread, and what went on without a question, at the end of the turn.
  ...(['unread.ran', 'passed'] as const),
])

const ENDS = new Set<TurnEvent['type']>(['turn.finished', 'turn.failed', 'turn.stopped', 'turn.paused'])

/** What an agent said in a turn, each thing with the event that it begins with. */
function saidIn(events: ChatEvent[]): { seq: number; at: number; text: string }[] {
  const all: { seq: number; at: number; text: string }[] = []
  let goesOn = false
  for (const { seq, at, event } of events) {
    if (event.type !== 'text.delta') {
      if (!BESIDE.has(event.type)) goesOn = false
      continue
    }
    const last = all.at(-1)
    if (goesOn && last) last.text += event.text
    else if (event.text.trim()) {
      all.push({ seq, at, text: event.text })
      goesOn = true
    }
  }
  return all
}

/** An answer as words, with the points of its status, which the chat draws as a checklist, instead of its block. */
function answerWords(text: string): string {
  const found = findStatus(text)
  if (!found) return text.trim()
  const points = (found.status ?? []).map(
    ({ title, items }) => `${title}:\n${items.map((item) => `- ${item}`).join('\n')}`,
  )
  return [text.slice(0, found.start), found.end === null ? '' : text.slice(found.end), ...points]
    .map((part) => part.trim())
    .filter(Boolean)
    .join('\n\n')
}

/** What the user wrote, with a secret as its name instead of the words about its file. */
function writtenWords(text: string, chips: TextChip[] = []): string {
  let words = ''
  let at = 0
  for (const chip of chips) {
    if (!chip.secret || chip.at < at || chip.at + chip.length > text.length) continue
    words += `${text.slice(at, chip.at)}🔑 ${chip.secret}`
    at = chip.at + chip.length
  }
  return (words + text.slice(at)).trim()
}

const lettersOf = (text: string) => text.normalize('NFC').replace(/[^\p{L}\p{M}\p{N}]+/gu, '')

/**
 * Whether these words, selected where the chat shows a message, are of it. The chat shows its Markdown drawn, so only
 * letters and digits count: without the signs, the addresses of links and the numbers of a list.
 */
export function isPartOf(words: string, text: string): boolean {
  const picked = lettersOf(words)
  if (picked === '') return text.includes(words)
  const drawn = text.replace(/!?\[([^\]\n]*)\]\([^)\n]*\)/g, '$1').replace(/^[ \t]*\d{1,9}[.)][ \t]/gm, '')
  return [text, drawn].some((one) => lettersOf(one).includes(picked))
}

/** The beginning and the end of a long message, which say most of what it is. Never half of a letter of two parts. */
function shortened(text: string): { text: string; cut?: true } {
  if (text.length <= MOST_QUOTED) return { text }
  const begins = text.slice(0, MOST_QUOTED - 1_003).replace(/[\uD800-\uDBFF]$/, '')
  const ends = text.slice(-1_000).replace(/^[\uDC00-\uDFFF]/, '')
  return { text: `${begins}\n…\n${ends}`, cut: true }
}

/** What a chat may see of the words of another one: no secret that one of the two keeps, nor what looks like one. */
const hiddenFor = (store: Pick<Store, 'quoted'>, chatId: string, from: string, text: string): string =>
  withoutSecrets(store.quoted(chatId, store.quoted(from, text))).trim()

/**
 * All of the message that a reply in the chat `chatId` quotes, for who has to know what the user had read: of a long one
 * the quote has only the beginning and the end. Where its agent went on with it after they replied, no more than that.
 */
export function wholeQuote(
  store: Pick<Store, 'eventAt' | 'eventsOf' | 'quoted'>,
  chatId: string,
  { chatId: from, seq, text, cut, part }: Quote,
): string {
  const found = cut && !part ? store.eventAt(from, seq) : null
  const message = found ? messageAt(store, found) : null
  if (!message) return text
  const whole = hiddenFor(store, chatId, from, message.text)
  return shortened(whole).text === text ? whole : text
}

const GONE = 'The message that you reply to is not in this chat. Take the quote away, or choose another message.'

/**
 * The message that `replyTo` names, for a message in the chat `chatId`. Only of that chat, or among a main chat and
 * its tasks: the chat of Vecdo Bot is no main chat in that sense, and nothing of it goes to a task this way.
 */
export function quoteFor(store: Store, chatId: string, { seq, chatId: from = chatId, words }: ReplyTo): Quote {
  const gone = new RequestError('invalid', GONE)
  if (from !== chatId && !areFamily(store, chatId, from)) throw gone
  const found = store.eventAt(from, seq)
  if (!found) throw gone
  const message = messageAt(store, found)
  if (!message) throw gone
  const { text: whole, ...rest } = message
  const part = words !== undefined && isPartOf(words, whole)
  const isOfSteps = found.event.type === 'notice' && Boolean(found.event.steps?.length)
  // A yes to one step never becomes one to all of them.
  if (isOfSteps && words !== undefined && !part) throw gone
  const said = shortened(hiddenFor(store, chatId, from, part ? words : whole))
  if (!said.text) throw gone
  const task = from === chatId ? null : store.quoted(from, store.getChat(from).title)
  const steps = isOfSteps && from === chatId ? stepsMeant(found.event, part ? words : null) : null
  return {
    ...{ chatId: from, ...rest, ...(task ? { task } : {}), ...said },
    ...(part ? { part: true } : {}),
    ...(steps ? { steps } : {}),
  }
}

/**
 * Which steps a reply to what Vecdo showed as left out is about, of those that a yes gets done: all of them, or the one
 * whose whole command was selected. `null`: nobody can tell from these words, like from a part of a command.
 */
function stepsMeant(event: TurnEvent, words: string | null): string[] | null {
  if (event.type !== 'notice') return null
  const { steps = [], asks = [] } = event
  const those = words === null ? steps : steps.filter(({ detail, title }) => (detail ?? title).trim() === words.trim())
  if (words !== null && those.length !== 1) return null
  return those.flatMap(({ id }) => (asks.includes(id) ? [id] : []))
}

/** Whether one of these chats is the main chat of the other, or both are of tasks of the same main chat. */
function areFamily(store: Store, one: string, other: string): boolean {
  const bot = store.getBot().chatId
  if (one === bot || other === bot) return false
  const leadOf = (chatId: string) => {
    const chat = store.findChat(chatId)
    return chat && store.getWorkspace(chat.workspaceId).leadChatId
  }
  const lead = leadOf(one)
  return lead === other || leadOf(other) === one || (Boolean(lead) && lead !== bot && lead === leadOf(other))
}

/** The message that an event is of, with who wrote it. `null`: it is of none. */
function messageAt(
  store: Pick<Store, 'eventsOf'>,
  { turnId, seq, at, event }: ChatEvent,
): Pick<Quote, 'seq' | 'at' | 'who' | 'text'> | null {
  if (event.type === 'turn.started') {
    // What Vecdo wrote to begin a turn with words of its own is a line there, no message.
    if (event.woke || event.letDo || event.wentOn) return null
    return { seq, at, who: writerOf(event), text: writtenWords(event.text, event.chips) }
  }
  if (event.type === 'message.added' && event.letDo) return null
  if (event.type === 'message.added')
    return { seq, at, who: writerOf(event), text: writtenWords(event.text, event.chips) }
  // What was left out, with the steps that a yes gets done, or what became of something that the task had left running,
  // which the user may want to have again: their answer may be to exactly this.
  if (event.type === 'notice' && (event.steps?.length || event.programs?.length))
    return { seq, at, who: 'vecdo', text: event.text }
  if (event.type !== 'text.delta' && !ENDS.has(event.type)) return null
  const said = saidIn(store.eventsOf(turnId))
  const answer = event.type === 'text.delta' ? said.findLast((one) => one.seq <= seq) : said.at(-1)
  return answer ? { ...answer, who: 'agent', text: answerWords(answer.text) } : null
}
