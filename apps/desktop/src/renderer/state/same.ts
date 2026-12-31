import type { Chat } from '@vecdo/protocol'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { BotSide } from '../bot/plan.ts'
import { type Member, membersOf } from '../shell/lead.ts'
import type { Task } from '../shell/plan.ts'
import type { EngineData } from './engine-state.ts'

// Parts of the window that are drawn again only for what they show. While agents work, the engine says several times a
// second that a chat or an account changed: how full the context of a chat is after every request of its model, and what
// an account has spent. Before, each of them drew the whole window again, with every row of the sidebar and the
// composer: 2,275 components a second with five agents and 96 tasks, as measured on 2026-12-19. The lists here stay the
// same objects until something that a list shows has changed, so that `memo` leaves those parts alone.

/** Whether two values of the engine say the same, however deep: what JSON can say. */
export function sameDeep(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false
  if (Array.isArray(a) !== Array.isArray(b)) return false
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((value, at) => sameDeep(value, b[at]))
  }
  const keys = Object.keys(a)
  if (keys.length !== Object.keys(b).length) return false
  return keys.every((key) => Object.hasOwn(b, key) && sameDeep((a as never)[key], (b as never)[key]))
}

/** What a list shows of the number of the newest event of a chat: whether there is one, and one that was not read. */
const unreadSide = ({ lastSeq, readSeq }: Chat) => [lastSeq > 0, readSeq === undefined ? null : lastSeq > readSeq]

/**
 * Whether a list shows two versions of a chat the same way, like the sidebar: all of it but how full its context is,
 * which only its own screen shows, and the number of its newest event only as far as it says whether something is
 * unread. A list that needs one of them exactly reads the chat from `useEngineData` instead.
 */
export function sameInLists(a: Chat, b: Chat): boolean {
  if (a === b) return true
  const { context: _a, lastSeq: __a, ...restA } = a
  const { context: _b, lastSeq: __b, ...restB } = b
  return sameDeep(unreadSide(a), unreadSide(b)) && sameDeep(restA, restB)
}

/**
 * The list of now with the objects of before wherever they are the same, and the list of before itself when all are, so
 * that what is drawn from it is not drawn again.
 */
export function keepSame<T extends { id: string }>(
  before: readonly T[] | undefined,
  now: T[],
  same: (a: T, b: T) => boolean = sameDeep,
): T[] {
  if (!before || before === now) return now
  const known = new Map(before.map((item) => [item.id, item]))
  const kept = now.map((item) => {
    const old = known.get(item.id)
    return old && same(old, item) ? old : item
  })
  return kept.length === before.length && kept.every((item, at) => item === before[at]) ? (before as T[]) : kept
}

/** What the sidebar reads of the engine. Another list needs a name here, so that it is drawn again for it. */
export type SidebarData = Pick<EngineData, 'projects' | 'chats' | 'waiting' | 'accounts' | 'automations' | 'ideas'> & {
  /** Vecdo Bot as its row shows it, and what it leads. `null`: an engine from before it. */
  bot: BotSide | null
}
/** What "New conversation" reads of the engine. */
export type StartData = Pick<EngineData, 'projects' | 'settings' | 'accounts'>

export interface Lists {
  sidebar: SidebarData
  start: StartData
  /** The tasks as lists show them, each the same object until a list would show it differently. */
  tasks: Task[]
}

/** The lists of now, with every part of `before` that still says the same. */
export function listsOf(before: Lists | undefined, data: EngineData, tasks: Task[], bot: BotSide | null = null): Lists {
  const chats = keepSame(before?.sidebar.chats, data.chats, sameInLists)
  const accounts = keepSame(before?.sidebar.accounts, data.accounts)
  const shown = new Map(chats.map((chat) => [chat.id, chat]))
  const old = new Map(before?.tasks.map((task) => [task.workspace.id, task]))
  const listed = tasks.map((task) => {
    // A task that only the window knows yet, like one that is being started, has a chat that the engine has not.
    const chat = shown.get(task.chat.id) ?? task.chat
    const was = old.get(task.workspace.id)
    if (was && sameDeep(was.workspace, task.workspace) && (was.chat === chat || sameInLists(was.chat, chat))) return was
    return task.chat === chat ? task : { ...task, chat }
  })
  const same = before && listed.length === before.tasks.length && listed.every((task, at) => task === before.tasks[at])
  const sidebar: SidebarData = {
    ...{ projects: data.projects, chats, waiting: data.waiting, accounts },
    ...{ automations: data.automations, ideas: data.ideas },
    bot: before && sameDeep(before.sidebar.bot, bot) ? before.sidebar.bot : bot,
  }
  const start: StartData = { projects: data.projects, settings: data.settings, accounts }
  const kept = <T extends object>(was: T | undefined, now: T): T =>
    was && Object.keys(now).every((key) => (was as never)[key] === (now as never)[key]) ? was : now
  return {
    sidebar: kept(before?.sidebar, sidebar),
    start: kept(before?.start, start),
    tasks: same ? before.tasks : listed,
  }
}

/** The lists for the parts of the window that are drawn again only for what they show. */
export function useLists(data: EngineData, tasks: Task[], bot: BotSide | null = null): Lists {
  const last = useRef<Lists | undefined>(undefined)
  last.current = listsOf(last.current, data, tasks, bot)
  return last.current
}

/** The members of now, each the same object as before until a list would show it differently, and so is the list. */
export function keepMembers(before: Member[], now: Member[]): Member[] {
  const known = new Map(before.map((member) => [member.task.workspace.id, member]))
  const kept = now.map((member) => {
    const old = known.get(member.task.workspace.id)
    const same =
      old?.number === member.number &&
      sameInLists(old.task.chat, member.task.chat) &&
      sameDeep(old.task.workspace, member.task.workspace)
    return same ? old : member
  })
  return kept.length === before.length && kept.every((member, at) => member === before[at]) ? before : kept
}

/** The tasks of a main chat (`membersOf`). What another chat does draws nothing of it. */
export function useMembers(leadId: string, tasks: Task[], chats: Chat[]): Member[] {
  const now = useMemo(() => membersOf(leadId, tasks, chats), [leadId, tasks, chats])
  const last = useRef<Member[]>([])
  last.current = keepMembers(last.current, now)
  return last.current
}

/** What says the same as before, however deep, stays the same object, for a part of the window behind a `memo`. */
export function useSame<T>(now: T): T {
  const last = useRef(now)
  if (!sameDeep(last.current, now)) last.current = now
  return last.current
}

/**
 * A function that stays the same one and does what the newest one does, for a part of the window that is not drawn
 * again for a new function. Only for what is called after drawing, like a click: what is called while drawing would not
 * be drawn again when it changes.
 */
export function useStable<A extends unknown[], R>(does: (...args: A) => R): (...args: A) => R {
  const newest = useRef(does)
  newest.current = does
  return useCallback((...args: A) => newest.current(...args), [])
}

/** Draws again every minute, for words like "2m ago" in a part that is otherwise left alone. */
export function useEveryMinute(): void {
  const [, setMinute] = useState(0)
  useEffect(() => {
    const timer = setInterval(() => setMinute((minute) => minute + 1), 60_000)
    return () => clearInterval(timer)
  }, [])
}
