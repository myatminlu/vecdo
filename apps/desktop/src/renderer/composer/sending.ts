import type { ChatEvent } from '@vecdo/protocol'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  changeDraft,
  type Returned,
  readAbout,
  readDraft,
  readReply,
  readReturned,
  readSending,
  type Sending,
  useSent,
} from './drafts.ts'

// A message leaves the composer and stands in its chat in the moment the user sends it, also while the engine is busy or
// far away: before, both waited for the engine, a tenth of a second and more. Until the engine has it, it stays with the
// draft of its chat, so that nothing is lost when the window closes, the connection breaks or another chat is shown. What
// the engine does not take comes back into the composer, with why.

/** What this window sends now, by the ids of the messages. Others are of another window, or of one that has ended. */
const live = new Set<string>()
/** The last message of each composer on its way, which the next one waits for, so that they stay in their order. */
const lines = new Map<string, Promise<boolean>>()
/** Who is told when messages come back, also into a composer that is not shown. */
const told = new Set<(key: string) => void>()

/**
 * The event of a message comes before the answer of the engine, and is drawn a moment later. After this long it is no
 * more on its way, also where its chat is not shown.
 */
const DRAWN_AFTER_MS = 1_000
/** A message of another window that is this old does not go any more: that window ended before. */
export const ENDED_AFTER_MS = 15_000
const ENDED =
  'Vecdo ended while your message was on its way. If the chat has it already, sending it again adds no second one.'

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))
const isSame = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
const partsOf = ({ text, to, reply, about }: Omit<Sending, 'id' | 'at'>) => [text, to, reply, about]
/** The words of several messages in one box, each apart. */
const together = (words: readonly string[]) => words.filter((one) => one.trim()).join('\n\n')
const wordsOf = (messages: readonly Sending[]) => messages.map(({ text }) => text)

const forget = (key: string, id: string) =>
  changeDraft(key, { sending: readSending(key).filter((one) => one.id !== id) })

/**
 * Sends what the composer of `key` has: it is empty at once, and the message goes with `go`, after those before it. Says
 * whether it went. The same words again after they came back are the same message, which the engine takes once, also when
 * it had it all the while.
 */
export async function send(
  key: string,
  message: Omit<Sending, 'id' | 'at'>,
  go: (id: string) => Promise<unknown>,
): Promise<boolean> {
  const again = readReturned(key).find((one) => isSame(partsOf(one), partsOf(message)))
  const id = again?.id ?? crypto.randomUUID()
  const before = lines.get(key)
  live.add(id)
  changeDraft(key, {
    ...{ text: '', reply: null, returned: [] },
    // Lines of a file that a message to a task of the chat is not about wait for the next one.
    ...(message.about ? { about: null } : {}),
    sending: [...readSending(key), { ...message, id, at: Date.now() }],
  })
  const goes = async () => {
    // When the one before it came back, this one did with it.
    if (before && !(await before)) return false
    try {
      await go(id)
      return true
    } catch (error) {
      const after = readSending(key)
      const at = after.findIndex((one) => one.id === id)
      // Those that the user wrote after it may go on from it, and have not gone either.
      const back = at === -1 ? [] : after.slice(at).filter((one) => live.has(one.id))
      comeBack(key, back, `Your message was not sent. ${messageOf(error)}`)
      return false
    }
  }
  const going = goes()
  lines.set(key, going)
  const went = await going
  if (lines.get(key) === going) lines.delete(key)
  if (!went) live.delete(id)
  else
    setTimeout(() => {
      live.delete(id)
      forget(key, id)
    }, DRAWN_AFTER_MS)
  return went
}

/** Puts messages that did not go back into the composer of `key`, before what was typed since. */
function comeBack(key: string, back: readonly Sending[], why: string): void {
  const [first] = back
  if (!first) return
  lines.delete(key)
  changeDraft(key, {
    text: together([...wordsOf(back), readDraft(key)]),
    reply: readReply(key) ?? first.reply,
    about: readAbout(key) ?? first.about,
    returned: [...back.map((one) => ({ ...one, why })), ...readReturned(key)],
    sending: readSending(key).filter(({ id }) => !back.some((one) => one.id === id)),
  })
  for (const tell of [...told]) tell(key)
}

/** Calls `listener` with the composer that messages came back into, until it is stopped. */
export function onReturned(listener: (key: string) => void): () => void {
  told.add(listener)
  return () => void told.delete(listener)
}

/** The engine had these all the same, like when the connection broke before its answer: their words are sent. */
function cameThrough(key: string, had: readonly Returned[]): void {
  const returned = readReturned(key)
  const left = returned.filter((one) => !had.includes(one))
  const [now, all] = [readDraft(key), together(wordsOf(returned))]
  const isOfThose = (part: unknown, of: 'reply' | 'about') => part !== null && had.some((one) => isSame(one[of], part))
  changeDraft(key, {
    returned: left,
    // Words that the user has changed since are theirs.
    ...(now.startsWith(all) ? { text: together([...wordsOf(left), now.slice(all.length).trimStart()]) } : {}),
    ...(isOfThose(readReply(key), 'reply') ? { reply: null } : {}),
    ...(isOfThose(readAbout(key), 'about') ? { about: null } : {}),
  })
}

/** Whether the events of a chat have the message `id`. */
export const hasMessage = (events: readonly ChatEvent[], id: string): boolean =>
  events.some(({ turnId, event }) =>
    event.type === 'turn.started' ? turnId === id : event.type === 'message.added' && event.id === id,
  )

const NONE: Sending[] = []

/**
 * The messages on their way from the composer of `key`, for its chat to show, and why those did not go whose words are
 * in it again. `has`: whether a message is in its chat, `null` while that is not read.
 */
export function useSending(
  key: string,
  has: (message: Sending) => boolean | null,
): { sending: Sending[]; problem: string | null } {
  const { sending, returned } = useSent(key)
  const [, lookAgain] = useState(0)
  useEffect(() => {
    const had = returned.filter((one) => has(one))
    if (had.length > 0) return cameThrough(key, had)
    const others = sending.filter(({ id }) => !live.has(id))
    for (const one of others) if (has(one)) forget(key, one.id)
    // Of a window that has ended, what had not gone comes back.
    const left = (one: Sending) => one.at + ENDED_AFTER_MS - Date.now()
    const waits = others.filter((one) => has(one) === false)
    const ended = waits.filter((one) => left(one) <= 0)
    if (ended.length > 0) return comeBack(key, ended, ENDED)
    const [first] = waits
    if (!first) return
    const timer = setTimeout(() => lookAgain((n) => n + 1), left(first))
    return () => clearTimeout(timer)
  })
  const shown = sending.filter((one) => !has(one))
  return {
    sending: shown.length === sending.length ? sending : shown.length === 0 ? NONE : shown,
    problem: returned[0]?.why ?? null,
  }
}

/** Lets one press through for each drawing: another one before the composer was drawn empty is the same press. */
export function usePressOnce(): () => boolean {
  const pressed = useRef(false)
  useLayoutEffect(() => {
    pressed.current = false
  })
  return () => {
    const isFirst = !pressed.current
    pressed.current = true
    return isFirst
  }
}
