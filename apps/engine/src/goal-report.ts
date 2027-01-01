import { answeredItself, type Decision, type GoalReport } from '@vecdo/protocol'
import { openAsks, stillOpen } from './asks.ts'
import { membersOf } from './managing.ts'
import type { KnownGoal, Store } from './store.ts'
import { inLine, UNSEEN } from './vecdo-bot-lines.ts'

// What came out of a goal of Vecdo Bot (bot-goals.ts), as the owner asked on 2026-12-26: what was done and what proves it,
// what its tasks made, what was decided in the user's place and how to go back, and what was not done and why. It is made
// once from the database, as things stood then, and stays in the chat so. Words of tasks in it are content: one line of
// plain text without secrets, and no address that an agent wrote is a link in it.

/** So much of each is in it. The rest stands in the chats of the tasks. */
const MOST = { pictures: 6, made: 12, decided: 20, left: 30 }
/**
 * A task that the bot started so long before it wrote the goal down belongs to it from its beginning: it starts one and
 * then writes the list. Of an older one only what came after that is part of the goal.
 */
const JUST_BEFORE_MS = 60 * 60_000
/** The pictures that every client shows by itself. No SVG, which is a page that could do something. */
const PICTURE = /^image\/(?:png|jpeg|gif|webp)$/

/** Words of someone else as one line of plain text, without what nobody sees. */
export const plain = (text: string, most: number): string => inLine(text.replace(UNSEEN, ''), most)

/** Words of a task or about one, also without what the task keeps as secrets. */
export const wordsOf = (store: Store, chatId: string | null, text: string, most = 300): string =>
  plain(chatId ? store.quoted(chatId, text) : text, most)

export function reportOf(store: Store, { since, steps, left }: KnownGoal, now: number): GoalReport {
  const chats = new Map(
    steps.flatMap(({ chatId }) => {
      const chat = chatId ? store.findChat(chatId) : undefined
      return chat ? [chat, ...membersOf(store, chat.id).map((member) => member.chat)].map((one) => [one.id, one]) : []
    }),
  )
  const ids = [...chats.keys()]
  const placeOf = (chatId: string | null) => (chatId && chats.get(chatId)?.workspaceId) || null
  const words = (chatId: string | null, text: string, most?: number) => wordsOf(store, chatId, text, most)
  const beganAt = (chatId: string) => {
    const at = chats.get(chatId)?.createdAt ?? since
    return at < since && since - at <= JUST_BEFORE_MS ? at : since
  }
  const from = Math.min(since, ...ids.map(beganAt))
  const urls = new Set(steps.flatMap(({ now: { pull } }) => pull?.url ?? []))

  const pictures: GoalReport['pictures'] = []
  const made: GoalReport['made'] = []
  for (const { chatId, at: shownAt, event } of ids.length > 0 ? store.shownBy(ids, from) : []) {
    if (shownAt < beganAt(chatId)) continue
    const at = placeOf(chatId)
    const picture = (file: GoalReport['pictures'][number]['file'], title: string | null) => {
      if (pictures.some((one) => one.file.id === file.id)) return
      const { id, name, mediaType, size } = file
      const shown = { id, name: words(chatId, name, 120), mediaType, size }
      pictures.push({ file: shown, title: title === null ? null : words(chatId, title, 160), workspaceId: at })
    }
    const hands = (kind: GoalReport['made'][number]['kind'], title: string) =>
      made.push({ kind, title: words(chatId, title, 160), workspaceId: at })
    if (event.type === 'file.shown') {
      if (PICTURE.test(event.file.mediaType)) picture(event.file, event.title)
      else hands('file', event.title ?? event.file.name)
    }
    if (event.type !== 'delivered') continue
    for (const item of event.items) {
      if (item.kind === 'file' && PICTURE.test(item.file.mediaType)) picture(item.file, item.title)
      else if (item.kind === 'file') hands('file', item.title ?? item.file.name)
      else if (item.kind === 'large') hands('file', item.title ?? item.name)
      else if (item.kind === 'folder') hands('folder', item.title ?? 'A folder')
      else if (item.kind === 'page') hands('page', item.title)
      // Its pull request stands at its step already, by what GitHub says.
      else if (item.kind === 'link' && !urls.has(item.url)) hands('link', item.title ?? item.url)
    }
  }

  const decided = store
    .decidedBetween(from, now)
    .filter(
      ({ chatId, answer, answeredAt }) => chats.has(chatId) && answer !== null && (answeredAt ?? 0) >= beganAt(chatId),
    )
  const backups = new Map(store.listBackups().map((backup) => [backup.id, backup]))
  const canUndo = (id: string | null | undefined) => {
    const backup = id ? backups.get(id) : undefined
    return backup?.status === 'kept' && backup.expiresAt > now
  }
  return {
    ...{ from, to: now },
    steps: steps.map(({ text, chatId, now: { is, what, pull, ended } }) => {
      return { text: words(chatId, text), is, what, pull, ...(ended ? { ended } : {}), workspaceId: placeOf(chatId) }
    }),
    // The last ones show how it is now, and the same thing under the same name once.
    pictures: pictures.slice(-MOST.pictures),
    made: made.filter((one, index) => !made.slice(index + 1).some((later) => isSame(one, later))).slice(-MOST.made),
    decided: decided.slice(-MOST.decided).map((decision) => {
      const { chatId, title, answer, bot, byBot, byDecider } = decision
      const [why, back] = [byBot ? bot?.why : null, byBot ? bot?.back : null]
      return {
        by: byDecider ? 'decider' : byBot && !answeredItself(decision) ? 'bot' : 'vecdo',
        title: words(chatId, title, 200),
        answer: words(chatId, answer ?? '', 200),
        why: why ? words(chatId, why) : null,
        back: back ? words(chatId, back) : null,
        undo: canUndo(bot?.backup),
        workspaceId: placeOf(chatId),
      }
    }),
    decidedOf: decided.length,
    out: left.length,
    left: [
      ...left.map((text) => ({ text: words(null, text), why: 'Vecdo Bot took it off its list', workspaceId: null })),
      ...asideOf(store.listAside(Number.MAX_SAFE_INTEGER).filter(({ chatId }) => chats.has(chatId))),
      ...[...chats.values()].flatMap((chat) => {
        // Without what they dropped, and only what asks: a note is in the answer of the task.
        const [ask, ...others] = chat.status === 'finished' ? stillOpen(openAsks(store, chat)) : []
        if (!ask) return []
        const more = others.length > 0 ? `, with ${others.length} more` : ''
        return [
          { text: words(chat.id, ask.text), why: `Its task leaves it to you${more}`, workspaceId: chat.workspaceId },
        ]
      }),
    ].slice(0, MOST.left),
  }

  function asideOf(decisions: Decision[]): GoalReport['left'] {
    return decisions.map(({ chatId, title }) => ({
      ...{ text: words(chatId, title, 200), why: 'Set aside for you, who decides it' },
      workspaceId: placeOf(chatId),
    }))
  }
}

const isSame = (a: GoalReport['made'][number], b: GoalReport['made'][number]) =>
  a.kind === b.kind && a.title === b.title && a.workspaceId === b.workspaceId
