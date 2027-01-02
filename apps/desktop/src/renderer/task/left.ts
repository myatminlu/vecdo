import type { LeftItem, LeftOption, McpServer, StatusSection, TaskPull } from '@vecdo/protocol'
import { bareUrl } from './markdown.ts'

// What the card of what is left to the user does, without React, so that tests can check it. The owner asked on
// 2026-12-10 for one thing at a time, answered in the card, like a question of an agent. It shows what the Decider
// leaves to the user, and else what the agent left to them in its status, which is mostly optional.

/**
 * What the user answered to each thing of a card, by its place: `null` or missing while it has no answer, `SKIPPED`
 * when they skipped it, which is not sent.
 */
export type Answers = (string | null)[]

/** The answer of a thing that the user skipped. */
export const SKIPPED = ''

/** A thing of a card: what the Decider leaves, or a point of the agent's status, with a link and a sign-in it offers. */
export interface CardItem extends LeftItem {
  /** A link in its words, like a pull request, which opens with a button. */
  url?: string | null
  /** An MCP server that the user only needs to sign in to, which Vecdo can start. */
  signIn?: string | null
}

/**
 * The things of a card and what happens next. `decisionId`: the question that waits for them, `multiple` when it takes
 * more than one of its options.
 */
export interface CardLeft {
  items: CardItem[]
  next: string
  decisionId: string | null
  multiple?: boolean | undefined
}

/** Who left the things to the user: the Decider, or the agent in its status, whose points are optional. */
export type CardSource = 'decider' | 'agent'

/**
 * Sends the answers of a card as one message, with its id. The user gave each of them, so the app signs it as words of
 * theirs (`EngineClient.write`), whoever wrote what they answer: the engine tells that apart.
 */
export type SendsAnswers = (words: string, id: string) => Promise<void>

/** What happens with the answers to the points of the agent, on the button that sends them. */
export const AGENT_NEXT = 'The agent goes on with your answers.'

/** What closes a bracket or ends a part of a sentence in other writings, which `bareUrl` leaves to the address. */
const ENDS = /[”’»）］】」』》〉。、，；：！？…]+$/

/**
 * The first link of some words, without what follows it in the sentence, as the chat reads an address (`bareUrl`): a
 * full stop, the Burmese ။, or a bracket that closes what was opened in front of it.
 */
export function urlIn(text: string): string | null {
  // Not on into what a link of Markdown leads to, when the address is its words: "[https://…](https://…)".
  let url = /https?:\/\/(?:(?!\]\()[^\s<>"'`])+/.exec(text)?.[0] ?? ''
  for (let was = ''; url !== was; ) {
    was = url
    url = bareUrl(url.replace(ENDS, ''))
  }
  return url || null
}

/** The signs that enclose words: each one that opens, with the one that closes it. */
const ENCLOSING = new Map([
  ...[
    ['(', ')'],
    ['[', ']'],
    ['{', '}'],
    ['<', '>'],
    ['“', '”'],
    ['‘', '’'],
    ['«', '»'],
  ],
  ...[
    ['（', '）'],
    ['［', '］'],
    ['【', '】'],
    ['「', '」'],
    ['『', '』'],
    ['《', '》'],
    ['〈', '〉'],
  ],
] as [string, string][])
/** Marks that are the same before and after. They enclose a link only right at it: elsewhere they are of other words. */
const MARKS = new Set(['"', "'", '`'])
/** What closes a bracket or ends a part of a sentence, in front of which no space stands. */
const CLOSES = /^[)\]}>”’»）］】」』》〉.,;:!?…。、，；：！？။၊]/
/** What opens a bracket, after which no space stands. */
const OPENS = /[([{<“‘«（［【「『《〈]$/
/** What leads to a link or from it, like a colon or a dash. */
const LEADS = '[\\s:：–—-]+'

/**
 * The words of a thing without its link, which its button opens. What enclosed the link alone goes with it, like the
 * brackets of "(https://…)", so that no empty pair is left, and so does a colon or a dash that led to it. Brackets with
 * more words in them stay, and a link of Markdown leaves its words.
 */
export function withoutUrl(text: string, url: string | null): string {
  const at = url ? text.indexOf(url) : -1
  if (!url || at < 0) return text
  let [start, end] = [at, at + url.length]
  for (;;) {
    if (start > 0 && MARKS.has(text[start - 1] ?? '') && text[end] === text[start - 1]) {
      start -= 1
      end += 1
      continue
    }
    // Spaces inside the brackets go with them, like in "( https://… )".
    const open = text.slice(0, start).trimEnd().length - 1
    const close = text.length - text.slice(end).trimStart().length
    const closes = ENCLOSING.get(text[open] ?? '')
    if (!closes || text[close] !== closes) break
    start = open
    end = close + 1
    if (text[open] === '[') {
      // "[https://…](https://…)" of Markdown, with the address as its own words: what it leads to goes too.
      end += /^\([^()\s]*\)/.exec(text.slice(end))?.[0].length ?? 0
    } else if (text[open] === '(' && text[open - 1] === ']') {
      // "[words](https://…)" of Markdown: the words stay, without their brackets.
      const from = text.lastIndexOf('[', open - 2)
      const words = from < 0 ? '' : text.slice(from + 1, open - 1)
      if (from >= 0 && !/[[\]]/.test(words)) {
        if (words.trim()) return `${text.slice(0, from)}${words}${text.slice(end)}`.trim()
        start = from
      }
    }
  }
  let before = text.slice(0, start).trimEnd()
  let after = text.slice(end).trimStart()
  // A colon or a dash led to the link when no words follow it: the end, or what closes a bracket or a sentence.
  if (!after || CLOSES.test(after)) before = before.replace(new RegExp(`${LEADS}$`), '')
  // And one after a link that the words began with led from it.
  if (!before) after = after.replace(new RegExp(`^${LEADS}`), '')
  const space = before && after && !CLOSES.test(after) && !OPENS.test(before) ? ' ' : ''
  return `${before}${space}${after}`.trim() || text
}

/** What the button of a link says: a pull request or an issue of GitHub by its number, else that it opens. */
export function linkLabel(url: string): string {
  let link: URL
  try {
    link = new URL(url)
  } catch {
    return 'Open link'
  }
  const onGitHub = link.hostname === 'github.com' || link.hostname === 'www.github.com'
  const github = onGitHub ? /^\/[^/]+\/[^/]+\/(pull|issues)\/(\d+)(?:\/|$)/.exec(link.pathname) : null
  if (github) return `Open ${github[1] === 'pull' ? 'PR' : 'issue'} #${github[2]}`
  return 'Open link'
}

/**
 * Why the sign-in of the login of a task to an MCP server did not work, from the server as `mcp.login` gives it back, or
 * `null` when it did. A server that the CLIs connect to themselves needs that login signed in, as its CLI says now; one
 * that the engine connects to must neither want a sign-in still nor have failed.
 */
export function signInProblem(server: McpServer, accountId: string | null): string | null {
  const name = server.name.charAt(0).toUpperCase() + server.name.slice(1)
  const later = 'Try again, or sign in in Settings › MCP and skills.'
  if (server.status === 'direct') {
    const login = server.logins.find((one) => one.accountId === accountId)
    if (login?.state === 'signedIn') return null
    return login?.error ? `${name}: ${login.error}` : `The account of this task did not sign in to ${name}. ${later}`
  }
  if (server.status === 'login' || server.status === 'failed') {
    return server.error ? `${name}: ${server.error}` : `Vecdo is not signed in to ${name}. ${later}`
  }
  return null
}

/**
 * What the agent left to the user in its status, as things of the card: each point with the options it offers and the
 * one the agent recommends, its link, and a sign-in that Vecdo can start.
 */
export function agentLeft(section: StatusSection): CardLeft {
  return {
    items: section.items.map((text, n) => {
      const point = section.points?.[n] ?? null
      const url = urlIn(text)
      const recommended = point?.recommended ?? null
      return {
        ...{ what: withoutUrl(text, url), why: '', leaning: recommended, reason: '', sure: null, point: text },
        options: (point?.options ?? []).map((label) => ({
          ...{ label, means: '' },
          ...(label === recommended ? { leaning: true } : {}),
        })),
        ...{ url, signIn: point?.signIn ?? null },
      }
    }),
    next: AGENT_NEXT,
    decisionId: null,
  }
}

/**
 * The choices of a thing as buttons: its options, and the Decider's own answer as one more when it is none of them, so
 * that it can always be chosen with one click.
 */
export function choicesOf(item: LeftItem): LeftOption[] {
  const named = item.options.some(({ leaning }) => leaning)
  if (item.leaning === null || named) return item.options
  return [...item.options, { label: item.leaning, means: '', leaning: true }]
}

/**
 * The one message that takes the answers to the agent: a line for each answered thing, in the words the agent used for
 * it in its status when there are some, else in the Decider's, with the answer after it, like Reply in the status.
 */
export function answersMessage(left: CardLeft, answers: Answers): string {
  return left.items
    .flatMap((item, n) => {
      const answer = answers[n]?.trim()
      return answer ? [`${(item.point ?? item.what).trim()} — ${answer}`] : []
    })
    .join('\n')
}

/** Whether a thing is still open: neither answered nor skipped. */
export const isOpen = (answers: Answers, n: number) => answers[n] === null || answers[n] === undefined

/** The next thing without an answer after `from`, going round; `null` when every one has an answer or was skipped. */
export function nextOpen(answers: Answers, count: number, from: number): number | null {
  for (let step = 1; step <= count; step++) {
    const n = (((from + step) % count) + count) % count
    if (isOpen(answers, n)) return n
  }
  return null
}

/** How many of the things have an answer, not counting the skipped ones. */
export const answeredCount = (answers: Answers, count: number) =>
  Array.from({ length: count }, (_, n) => answers[n]).filter(Boolean).length

/** How many of the things were skipped. */
export const skippedCount = (answers: Answers, count: number) =>
  Array.from({ length: count }, (_, n) => answers[n]).filter((answer) => answer === SKIPPED).length

/**
 * What the quiet line of a card says once the user has dealt with it: their answer to a question, how many they
 * answered in it, that they wrote in the chat instead, or that the Decider asks its things again in a card below.
 */
export function quietWords(
  count: number,
  answered: number,
  question: string | null,
  {
    skipped = 0,
    dropped = false,
    again = false,
    ended = false,
  }: { skipped?: number; dropped?: boolean; again?: boolean; ended?: boolean } = {},
): string {
  if (question !== null) return `Answered: ${question}`
  if (dropped) return 'No longer asked: its turn ended'
  if (again) return count === 1 ? 'Asked again below' : `${count} things · asked again below`
  if (ended && answered + skipped === 0) return 'No longer asked: you ended the work here'
  if (answered + skipped === 0)
    return count === 1 ? 'You replied in the chat' : `${count} things · you replied in the chat`
  if (answered === 0) return count === 1 ? 'Skipped' : `All ${count} skipped`
  const parts = [
    answered === count ? (count === 1 ? 'Answered' : `All ${count} answered`) : `${answered} of ${count} answered`,
  ]
  if (skipped > 0) parts.push(`${skipped} skipped`)
  return parts.join(', ')
}

/**
 * A card whose things another one took on, like the agent's points that the Decider left to the user after them.
 * `source`: who left them, the Decider when it is not said. `took`: the cards that it took on itself, by their ids.
 */
export interface Carried {
  id: string
  left: CardLeft
  source?: CardSource
  took?: string[]
}

/**
 * Words to compare, as they read: without the signs that show nothing, like the zero width space that Burmese has
 * often, without case, and with one space between words.
 */
const plain = (words: string) =>
  words
    .normalize('NFC')
    .replace(/[\u200B-\u200D\u2060\uFEFF]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase()
/**
 * The words and the point of each thing, made plain once: the things of a chat are the same objects each time it is
 * drawn, every 16 ms while an agent writes, and they are compared again and again.
 */
const plainOf = new WeakMap<LeftItem, { words: string; point: string | null }>()
function keysOf(item: LeftItem) {
  let keys = plainOf.get(item)
  if (!keys) {
    keys = { words: plain(item.what), point: item.point === null ? null : plain(item.point) }
    plainOf.set(item, keys)
  }
  return keys
}
const wordsOf = (item: LeftItem) => keysOf(item).words
const pointOf = (item: LeftItem) => keysOf(item).point

/**
 * Which thing of `older` each thing of `newer` is, by its place there, `null` for none. First by the point of the
 * agent's status that both have, when no other thing of either card has it. Then the rest by their words, as long as
 * those are only once in each card, but not two things with other points, which are other things: only two of one
 * point, like a point split in two things, or where one has no point. Never two things of one card are the same thing
 * of the other.
 */
export function matchThings(newer: LeftItem[], older: LeftItem[]): (number | null)[] {
  const once = (items: LeftItem[], key: (item: LeftItem) => string | null, value: string) =>
    items.filter((item) => key(item) === value).length === 1
  const matched: (number | null)[] = newer.map(() => null)
  const used = new Set<number>()
  const take = (n: number, at: number) => {
    if (at === -1) return
    matched[n] = at
    used.add(at)
  }
  for (const [n, item] of newer.entries()) {
    const point = pointOf(item)
    if (point === null || !once(newer, pointOf, point) || !once(older, pointOf, point)) continue
    take(
      n,
      older.findIndex((other, m) => !used.has(m) && pointOf(other) === point),
    )
  }
  for (const [n, item] of newer.entries()) {
    if (matched[n] !== null) continue
    const words = wordsOf(item)
    if (!once(newer, wordsOf, words) || !once(older, wordsOf, words)) continue
    take(
      n,
      older.findIndex(
        (other, m) =>
          !used.has(m) &&
          (item.point === null || other.point === null || pointOf(item) === pointOf(other)) &&
          wordsOf(other) === words,
      ),
    )
  }
  return matched
}

/**
 * The things of a card with the link and the sign-in of the same thing in a card it took on, like a point of the agent
 * with "Sign in to Figma" that the Decider left to the user: the same things when there is nothing to add.
 */
export function withActions(items: CardItem[], carry: Carried[]): CardItem[] {
  let added = false
  const out = items.map((item, n) => {
    if (item.url || item.signIn) return item
    for (const card of carry.toReversed()) {
      const at = matchThings(items, card.left.items)[n]
      const other = at === null || at === undefined ? undefined : card.left.items[at]
      if (!other?.url && !other?.signIn) continue
      added = true
      return { ...item, url: other.url ?? null, signIn: other.signIn ?? null }
    }
    return item
  })
  return added ? out : items
}

/** Whether a later card asks all of an earlier one, by the two cards, which do not change. */
const askedAll = new WeakMap<CardLeft, WeakMap<CardLeft, boolean>>()

/**
 * Whether a later card asks every thing of an earlier one again, which it then takes the place of. Worked out once for
 * two cards: the chat is drawn again and again while an agent writes.
 */
export function asksAll(earlier: CardLeft, later: CardLeft): boolean {
  let known = askedAll.get(earlier)
  if (!known) {
    known = new WeakMap()
    askedAll.set(earlier, known)
  }
  let all = known.get(later)
  if (all === undefined) {
    all = matchThings(earlier.items, later.items).every((at) => at !== null)
    known.set(later, all)
  }
  return all
}

/**
 * The answers, and the words started for them, that a card takes on from the cards before it that asked the same
 * things, so that nothing given there is lost; `null` when none were given. For each thing the newest card that has
 * something for it says what it is: an answer, words begun, also to change an answer, or a skip, which brings nothing,
 * since a thing of the Decider cannot be skipped. A card that left it alone passes it on to the older ones, like an
 * agent's card, or a card of the Decider that was open beside another that asked it. But not to the cards that a card
 * of the Decider took on itself: it had what they had when it was first drawn, so what is empty there the user
 * emptied. What went to the agent already does not come along.
 */
export function carriedAnswers(
  left: CardLeft,
  carry: Carried[],
  keptOf: (id: string) => { answers: Answers; drafts?: (string | undefined)[]; sent: boolean } | null,
): { answers: Answers; drafts: string[] } | null {
  // The newest last, as the cards come in the chat.
  const sources = carry.flatMap((card) => {
    const kept = keptOf(card.id)
    return kept
      ? [
          {
            id: card.id,
            source: card.source,
            took: card.took ?? [],
            kept,
            matched: matchThings(left.items, card.left.items),
          },
        ]
      : []
  })
  let found = false
  const answers: Answers = left.items.map(() => null)
  const drafts = left.items.map(() => '')
  for (const n of left.items.keys()) {
    // The cards taken on by a newer card of the Decider where the user emptied this thing: theirs does not come.
    const emptied = new Set<string>()
    for (const { id, source, took, kept, matched } of sources.toReversed()) {
      if (emptied.has(id)) continue
      const m = matched[n]
      if (m === null || m === undefined) continue
      if (kept.sent) break
      const answer = kept.answers[m] ?? null
      const draft = kept.drafts?.[m] ?? ''
      if (answer === null && !draft.trim()) {
        if (source !== 'agent') for (const other of took) emptied.add(other)
        continue
      }
      if (answer) answers[n] = answer
      if (draft.trim()) drafts[n] = draft
      found ||= Boolean(answers[n] || drafts[n])
      break
    }
  }
  return found ? { answers, drafts } : null
}

/** The most dots in a row; past them, a window of them around the one shown, with how many more there are. */
export const MOST_DOTS = 12

/**
 * Which things have a dot: all of them up to `MOST_DOTS`, else as many around the one shown, from `start` to before
 * `end`, so that the row stays as short with 30 things as with 12.
 */
export function dotsOf(count: number, at: number, most = MOST_DOTS): { start: number; end: number } {
  if (count <= most) return { start: 0, end: count }
  const start = Math.min(Math.max(at - Math.floor(most / 2) + 1, 0), count - most)
  return { start, end: start + most }
}

/**
 * Where the answers of a card are: still being given, all given and ready to go, which they do at once unless sending
 * failed or the app closed meanwhile, and then a button sends them, or gone to the agent.
 */
export type CardState = 'answering' | 'ready' | 'sent'

export function cardState(answers: Answers, count: number, sent: boolean): CardState {
  if (sent) return 'sent'
  return nextOpen(answers, count, -1) === null ? 'ready' : 'answering'
}

/**
 * Whether the user picked an answer to all that a card asks and none of it went, because its chat went on before they
 * pressed Send. The card says so then and keeps its Send: left out, they would think that the agent has their answers, and
 * sent along, a click by mistake would go too.
 */
export function isUnsent(
  { open, again = false, left, replyId = null }: UnsentCard,
  kept: { answers: Answers; message: string | null; sent: boolean } | null,
): boolean {
  if (open || again || !left || left.decisionId !== null || !kept || kept.sent) return false
  // The message that closed it was its own, also when the app did not hear back.
  if (replyId !== null && kept.message === replyId) return false
  const count = left.items.length
  return answeredCount(kept.answers, count) > 0 && cardState(kept.answers, count, false) === 'ready'
}

interface UnsentCard {
  open: boolean
  again?: boolean | undefined
  left: CardLeft | null
  replyId?: string | null | undefined
}

/**
 * The id of the message that takes some answers: the one they were sent with before when the words are the same, so that
 * the engine keeps them once, else a new one, since other words are another message.
 */
export function messageIdOf(
  kept: { message: string | null; words?: string | null } | null,
  words: string,
  fresh: () => string,
): string {
  return kept?.message && kept.words === words ? kept.message : fresh()
}

const isDigit = (sign: string | undefined): boolean => sign !== undefined && sign >= '0' && sign <= '9'
/** Whether a sign goes on with a name, like that of a repository before "#12". */
const isOfName = (sign: string | undefined): boolean =>
  sign !== undefined && (isDigit(sign) || sign.toLowerCase() !== sign.toUpperCase() || '/.-_'.includes(sign))

/** Whether words have a name that ends with a number, whole: "#12" is none of "#128", and none of "shop-api#12". */
function hasName(words: string, name: string): boolean {
  for (let at = words.indexOf(name); at >= 0; at = words.indexOf(name, at + 1)) {
    if (!isOfName(words[at - 1]) && !isDigit(words[at + name.length])) return true
  }
  return false
}

/** A pull request with its repository before its number, like "me/shop-api#12", and without the owner. */
function longNames({ url, number }: TaskPull): string[] {
  const [repo, owner] = url.split('/').slice(0, -2).toReversed()
  return [`${owner}/${repo}#${number}`, `${repo}#${number}`]
}

/**
 * The pull requests of the task that the words of a thing name, each as they call it: by its address, or by its number.
 * Not where another repository stands before that, or where two of the task have the same one: nobody can tell which is
 * meant then. Only what GitHub says of them is shown by that, and never whether a question is over.
 */
export function pullsIn(
  { what, point, url }: Pick<CardItem, 'what' | 'point' | 'url'>,
  pulls: readonly TaskPull[],
): { pull: TaskPull; name: string }[] {
  const words = `${what} ${point ?? ''}`
  return pulls.flatMap((pull) => {
    const number = `#${pull.number}`
    const isOne = pulls.every((other) => other === pull || other.number !== pull.number)
    const name = [...longNames(pull), ...(isOne ? [number] : [])].find((one) => hasName(words, one))
    return name ? [{ pull, name }] : url === pull.url || hasName(words, pull.url) ? [{ pull, name: number }] : []
  })
}
