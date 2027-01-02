import { findStatus, MOST_QUOTED, type Quote, type ReplyTo } from '@vecdo/protocol'
import { shownOf } from '../composer/chips.ts'
import type { Block, LeftRunningNote } from './transcript.ts'

// Replying to a message of a chat, as the owner chose on 2026-12-23 (A1): Reply under each message, the quote over the
// words in the composer, and over them in the sent message. No React here, so that tests can check it.

/** How much of a message the composer keeps to show. The engine quotes it from its own database, all of it. */
const SHOWN = 1_000

/** Whether Vecdo wrote it itself to begin a turn, so that it shows as a line of Vecdo and is no message. */
const isLine = ({ woke, letDo, wentOn }: Extract<Block, { type: 'user' }>): boolean => Boolean(woke || letDo || wentOn)

/** What became of something that the task had left running: "Start again" in that line is a reply to it. */
const leftRunning = (block: Block): LeftRunningNote | null =>
  block.type === 'note' && block.note.kind === 'leftRunning' ? block.note : null

/** Whether it is a message that the engine does not have yet. */
const isSending = (block: Block): boolean =>
  block.type === 'user'
    ? block.added?.state === 'sending'
    : block.type === 'member' && block.line.kind === 'to' && block.line.sending === true

/** A message, from the block that shows it. `null`: nobody said anything there that one could reply to. */
export function quoteOfBlock(block: Block, chatId: string): Quote | null {
  if (isSending(block)) return null
  if (block.type === 'text') {
    const text = wordsOfAnswer(block.text)
    return text ? { chatId, seq: Number(block.key), who: 'agent', at: block.at ?? 0, text: text.slice(0, SHOWN) } : null
  }
  if (block.type === 'user' && !isLine(block)) {
    const text = shownOf(block.text, block.chips ?? []).trim()
    return { chatId, seq: Number(block.key), who: block.by ?? 'user', at: block.at, text: text.slice(0, SHOWN) }
  }
  // What Vecdo showed as left out, or said of what the task had left running, or the words of it that were selected.
  const byVecdo = block.type === 'steps' ? block : leftRunning(block)
  if (byVecdo) {
    const { seq, at, text } = byVecdo
    return { chatId, seq, who: 'vecdo', at, text: text.slice(0, SHOWN) }
  }
  if (block.type === 'member' && (block.line.kind === 'said' || block.line.kind === 'to')) {
    const { line } = block
    const text = line.kind === 'said' ? wordsOfAnswer(line.text) : line.text
    const who = line.kind === 'said' ? 'agent' : line.by
    return { chatId: line.chatId, seq: line.seq, who, task: line.title, at: line.at, text: text.slice(0, SHOWN) }
  }
  return null
}

/** Only these words of it, as the user selected them. */
export const partOf = (quote: Quote, words: string): Quote => ({
  ...quote,
  text: words.trim().slice(0, MOST_QUOTED).trim(),
  part: true,
})

/** What a message to `chatId` sends of the one it replies to: which one, and its words only when they were selected. */
export const replyToOf = (quote: Quote, chatId: string): ReplyTo => ({
  seq: quote.seq,
  ...(quote.chatId === chatId ? {} : { chatId: quote.chatId }),
  ...(quote.part ? { words: quote.text } : {}),
})

/** An answer without the block of its status, or the points of it when it has nothing else. */
function wordsOfAnswer(text: string): string {
  const found = findStatus(text)
  if (!found) return text.trim()
  const rest = `${text.slice(0, found.start)}${found.end === null ? '' : text.slice(found.end)}`.trim()
  return rest || (found.status ?? []).flatMap(({ title, items }) => [`${title}:`, ...items]).join('\n')
}

/**
 * The key of the block that shows a quoted message in the chat `chatId`: the one that begins with its event, else the
 * one that it is in. A line of a task in its main chat stands for the end of its answer, so it comes after it. `null`:
 * it is not here, like in a part of the chat that is not read yet.
 */
export function placeOf(quote: Pick<Quote, 'chatId' | 'seq'>, blocks: Block[], chatId: string): string | null {
  if (quote.chatId === chatId) {
    const said = blocks.filter((block) => (block.type === 'user' && !isLine(block)) || block.type === 'text')
    const byVecdo = blocks.filter((block) => block.type === 'steps' || leftRunning(block))
    const exact = [...said, ...byVecdo].find(({ key }) => Number(key) === quote.seq)
    return (exact ?? said.findLast(({ key }) => Number(key) < quote.seq))?.key ?? null
  }
  const lines = blocks.flatMap((block) =>
    block.type === 'member' && block.line.chatId === quote.chatId && ['said', 'to'].includes(block.line.kind)
      ? [{ key: block.key, seq: block.line.seq }]
      : [],
  )
  return lines.find(({ seq }) => seq >= quote.seq)?.key ?? null
}

/** How long a chat may take to come before nothing is shown any more, so that it does not jump there much later. */
const COMES_WITHIN_MS = 15_000

/** Where a message is, and when it was said. */
export type Place = Pick<Quote, 'chatId' | 'seq' | 'at'>

/** The message to show once its chat is there, like one of another task that a quote opens. */
let next: { quote: Place; until: number } | null = null
const listening = new Set<() => void>()

export const showLater = (quote: Place | null) => {
  next = quote && { quote, until: Date.now() + COMES_WITHIN_MS }
  for (const listener of listening) listener()
}

export const shownLater = () => (next && Date.now() < next.until ? next.quote : null)

/** Tells of each `showLater`, for a chat that is on the screen by then, like the one beside that in which it is quoted. */
export function onShowLater(listener: () => void): () => void {
  listening.add(listener)
  return () => listening.delete(listener)
}
