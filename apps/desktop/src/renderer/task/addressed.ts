import type { Chat, ChatStatus } from '@vecdo/protocol'
import type { Suggestion, Typed } from '../composer/mentions.ts'
import type { Mentions } from '../composer/useMentions.ts'
import type { Member } from '../shell/lead.ts'

// "@4" in a main chat, as the owner chose on 2026-12-23 (option 1, "Direct"): at the start of a message it goes straight
// to task 4, like choosing it in To; anywhere else it only names the task for the agent of the main chat, which can tell
// it something. "@" offers the tasks by their numbers and titles. No React here, so that tests can check it.

const STATUS: Partial<Record<ChatStatus, string>> = {
  running: 'works now',
  waiting: 'waits for you',
  failed: 'failed',
  paused: 'paused',
}

/** How a task is now, in a word or two, "" where there is nothing to say. */
export const stateOf = ({ status, lined }: Pick<Chat, 'status' | 'lined'>): string =>
  lined ? 'goes on soon' : (STATUS[status] ?? '')

/** Whether a message can go to it: one that is archived has no folder to work in. */
const isOpen = ({ task }: Member) => task.workspace.archivedAt === null

/** The rows of "@" for the tasks of a main chat, in the order of their numbers, those that fit the words typed. */
export function taskRows(members: Member[], { words, start }: Pick<Typed, 'words' | 'start'>): Suggestion[] {
  const wanted = words.trim().toLowerCase()
  return members.filter(isOpen).flatMap((member): Suggestion[] => {
    const { number, task } = member
    const title = task.chat.title
    const fits = /^\d+$/.test(wanted) ? String(number).startsWith(wanted) : title.toLowerCase().includes(wanted)
    if (!fits) return []
    const status = stateOf(task.chat)
    const direct = start === 0
    return [
      {
        ...{ kind: 'task', name: `${number} · ${title}` },
        detail: [direct && 'Send it straight to this task', status].filter(Boolean).join(' · '),
        // Named in the middle, with its title, which the agent of the main chat knows it by.
        word: direct ? String(number) : `${number} (${title})`,
      },
    ]
  })
}

/** "@" with the tasks of a main chat first, then what it offers everywhere. `members`: those there are now. */
export const withTasks = (mentions: Mentions, members: () => Member[]): Mentions => ({
  ...mentions,
  rows: async (typed) => {
    const others = await mentions.rows(typed)
    return typed.sign === '@' ? [...taskRows(members(), typed), ...others] : others
  },
})

/**
 * The task that a message goes straight to, "@4" at its start, with the words after it, which may still be none. `null`
 * when it goes where the composer sends: no task has the number, or more than one is named, like "@4 @5 …", which the
 * agent of the main chat passes on.
 */
export function addressedIn(words: string, members: Member[]): { member: Member; rest: string } | null {
  const named = /^\s*@(\d+)(?:\s+([\s\S]*))?$/.exec(words)
  if (!named) return null
  const rest = named[2] ?? ''
  const member = members.find(({ number }) => String(number) === named[1])
  if (!member || !isOpen(member) || /^@\d+(\s|$)/.test(rest)) return null
  return { member, rest }
}
