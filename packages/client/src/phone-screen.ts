import {
  findStatus,
  type PhoneBot,
  type PhoneCard,
  type PhoneEvent,
  type PhoneMessage,
  type PhoneTask,
  shownSoFar,
} from '@vecdo/protocol'
import type { PhoneNow } from './phone-link.ts'

// What a phone shows, made from what the computer tells it and nothing else. It holds no state of its own and knows
// nothing of a screen, so the app on the phone and the pretended phone in a browser show the same.

interface Shown {
  /** The same as long as it is there. */
  id: string
  /** The turn of the bot that it belongs to. */
  turnId: string
  at: number
}
export interface PhoneStep {
  id: string
  /** Like "new_task", or "other" for what is no tool of Vecdo. */
  tool: string
  /** `cut`: its turn ended before it said how it went, so nobody knows whether it was done. */
  how: 'runs' | 'well' | 'failed' | 'cut'
}

/** What stands in the chat, the oldest first. */
export type PhoneItem =
  /**
   * The user wrote this, `phone`: on which phone of theirs. `waiting`: the bot takes it in at its next step. `unread`:
   * its turn ended before that, so it gets it with their next message.
   */
  | (Shown & { kind: 'said'; text: string; files: number; phone: string | null; state: 'waiting' | 'read' | 'unread' })
  /** Vecdo woke the bot, and why. */
  | (Shown & { kind: 'woke'; line: string })
  /** Vecdo tells the user something. */
  | (Shown & { kind: 'note'; line: string })
  | (Shown & { kind: 'answer'; text: string })
  /** What the bot did between its words. */
  | (Shown & { kind: 'steps'; steps: PhoneStep[] })
  /** Something that is seen and pressed only on the computer. */
  | (Shown & { kind: 'elsewhere'; what: string })
  /** A turn that ended in another way than well: "failed", "stopped", "paused" and more. */
  | (Shown & { kind: 'ended'; how: string; why: string | null })

export interface PhoneScreen {
  /** `null` until the computer has said it. */
  bot: PhoneBot | null
  cards: PhoneCard[]
  tasks: PhoneTask[]
  /** How many more there are than a phone is told. */
  more: { cards: number; tasks: number }
  /** The chat of Vecdo Bot, and its newest event that is in `items`. */
  chatId: string | null
  seq: number
  items: PhoneItem[]
}

export const EMPTY_SCREEN: PhoneScreen = {
  ...{ bot: null, cards: [], tasks: [], more: { cards: 0, tasks: 0 } },
  ...{ chatId: null, seq: 0, items: [] },
}

/** The screen after a message of the computer. */
export function nextScreen(screen: PhoneScreen, message: PhoneMessage): PhoneScreen {
  if (message.type === 'view') {
    const { bot = screen.bot, cards = screen.cards, tasks = screen.tasks, more = screen.more } = message
    return { ...screen, bot, cards, tasks, more }
  }
  if (message.type === 'chat') {
    const goesOn = message.chatId === screen.chatId && message.after === screen.seq
    return goesOn ? screen : { ...screen, chatId: message.chatId, seq: message.after, items: [] }
  }
  if (message.type === 'event') {
    const { seq } = message.event
    return seq <= screen.seq ? screen : { ...screen, seq, items: withNews(screen.items, message.event) }
  }
  return message.type === 'removed' ? EMPTY_SCREEN : screen
}

function withNews(items: PhoneItem[], { seq, turnId, at, event }: PhoneEvent): PhoneItem[] {
  const last = items.at(-1)
  const shown = { id: String(seq), turnId, at }
  const instead = (item: PhoneItem) => [...items.slice(0, -1), item]
  switch (event.type) {
    case 'said': {
      const { id, text, files, phone } = event
      // The words that begin a turn are what the bot works on. Others wait until it takes them in.
      return [...items, { ...shown, kind: 'said', id, text, files, phone, state: id === turnId ? 'read' : 'waiting' }]
    }
    case 'read':
      return items.map((item) => (item.kind === 'said' && item.id === event.id ? { ...item, state: 'read' } : item))
    case 'woke':
    case 'note':
      return [...items, { ...shown, kind: event.type, line: event.line }]
    case 'text':
      if (last?.kind === 'answer' && last.turnId === turnId) return instead({ ...last, text: last.text + event.text })
      return [...items, { ...shown, kind: 'answer', text: event.text }]
    case 'step': {
      const step: PhoneStep = { id: event.id, tool: event.tool, how: 'runs' }
      if (last?.kind === 'steps' && last.turnId === turnId) return instead({ ...last, steps: [...last.steps, step] })
      return [...items, { ...shown, kind: 'steps', steps: [step] }]
    }
    case 'stepped':
      return withSteps(items, turnId, (step) =>
        step.id === event.id ? { ...step, how: event.ok ? 'well' : 'failed' } : step,
      )
    case 'elsewhere':
      return [...items, { ...shown, kind: 'elsewhere', what: event.what }]
    case 'ended': {
      const well = event.how === 'finished'
      // Nothing of a turn that is over still runs, also what never said how it ended, and it takes nothing in any more.
      const over = withSteps(items, turnId, (step) =>
        step.how === 'runs' ? { ...step, how: well ? 'well' : 'cut' } : step,
      ).map((item) => (item.kind === 'said' && item.state === 'waiting' ? { ...item, state: 'unread' as const } : item))
      return well ? over : [...over, { ...shown, kind: 'ended', how: event.how, why: event.why }]
    }
  }
}

function withSteps(items: PhoneItem[], turnId: string, change: (step: PhoneStep) => PhoneStep): PhoneItem[] {
  return items.map((item) =>
    item.kind === 'steps' && item.turnId === turnId ? { ...item, steps: item.steps.map(change) } : item,
  )
}

/** Something that the bot leaves to the user to decide, with the choices that it offers. */
export interface PhoneAsk {
  text: string
  options: string[]
  recommended: string | null
}

/**
 * An answer of the bot as a phone shows it: its words, without the block at its end that only programs read, and what it
 * leaves to the user in that block. `whole`: no more of it comes, so nothing at its end is held back.
 */
export function phoneAnswer(answer: string, whole: boolean): { text: string; asks: PhoneAsk[] } {
  const found = findStatus(answer)
  if (!found) return { text: whole ? answer.trim() : answer.slice(0, shownSoFar(answer)).trimStart(), asks: [] }
  const before = answer.slice(0, found.start)
  // One that ends in the middle of the block, or whose block cannot be read, says at least what it wrote before.
  if (found.end === null || !found.status) return { text: before.trim(), asks: [] }
  const others = found.status.filter(({ kind }) => kind !== 'decide')
  const lists = others.map(({ title, items }) => [`**${title}**`, ...items.map((item) => `- ${item}`)].join('\n'))
  const text = [before.trim(), ...lists, answer.slice(found.end).trim()].filter(Boolean).join('\n\n')
  const decide = found.status.find(({ kind }) => kind === 'decide')
  const asks = (decide?.items ?? []).map((item, n) => {
    const { options = [], recommended = null } = decide?.points?.[n] ?? {}
    return { text: item, options, recommended }
  })
  return { text, asks }
}

/** What the user sends the bot when they choose, so that it reads what the choice was about. */
export const phoneChoice = ({ text }: PhoneAsk, option: string): string => `${text} — ${option}`

/** Whether more of an answer can still come: it is the last thing in the chat, and the bot works. */
export const stillComes = ({ bot, items }: PhoneScreen, id: string): boolean =>
  bot?.working === true && items.at(-1)?.id === id

/**
 * Whether the user can still choose in an answer. Not once they have written something after it, also something that
 * waits for a line: the bot would take the choice for an answer to what it said last.
 */
export function canChoose({ screen, outbox }: Pick<PhoneNow, 'screen' | 'outbox'>, id: string): boolean {
  if (outbox.length > 0 || stillComes(screen, id)) return false
  const at = screen.items.findIndex((item) => item.id === id)
  return at >= 0 && !screen.items.slice(at + 1).some(({ kind }) => kind === 'said')
}
