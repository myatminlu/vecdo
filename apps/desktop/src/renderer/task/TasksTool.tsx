import type { EngineClient } from '@vecdo/client'
import { ago, type ChatEvent } from '@vecdo/protocol'
import { useEffect, useMemo, useState } from 'react'
import iconFile from '../assets/icon-file-14.svg'
import { Icon } from '../parts/parts.tsx'
import { TaskMark } from '../parts/TaskMark.tsx'
import { leftLine, markOf, standsWords, toneOfMark } from '../parts/task-marks.ts'
import type { FamilyQuestion, Member } from '../shell/lead.ts'
import { type Plan, plansOf } from './family.ts'
import styles from './TasksTool.module.css'

/**
 * The tab Tasks of the tool panel in a main chat: its tasks in the order they were made, each with the mark of how it is
 * now and what it asks, what is left of it or what it does, and the plans and designs that it and its tasks showed, with
 * their version and where they are from. Everything of a task can be done from here: answer it, open it, tell it
 * something or stop it.
 */
export function TasksTool({
  members,
  questions,
  pages,
  doing,
  onOpen,
  onMessage,
  onStop,
  onAnswer,
  onPlan,
}: {
  members: Member[]
  /** What waits in the main chat, in the order the user answers it. */
  questions: FamilyQuestion[]
  /** What is read of the main chat and of each task, whose pages the list has. */
  pages: PagesOf[]
  /** What each task does now or said last, by its workspace. */
  doing: ReadonlyMap<string, string>
  onOpen: (workspaceId: string) => void
  onMessage: (member: Member) => void
  onStop: (member: Member) => void
  /** Shows the question at this place above the composer. */
  onAnswer: (order: number) => void
  onPlan: (plan: Plan) => void
}) {
  const plans = usePlans(pages)
  return (
    <div className={styles.tool}>
      <p className={styles.heading}>In the order they were made</p>
      {members.map((member) => {
        const { task } = member
        const asked = questions.findIndex((question) => question.member?.number === member.number)
        const question = questions[asked]
        const is = markOf(task.chat)
        const left = leftLine(task.chat)
        const now = question?.decision.title ?? left?.text ?? doing.get(task.workspace.id) ?? ''
        return (
          <div key={task.workspace.id} className={`${styles.card} ${question ? styles.asks : ''}`}>
            <div className={styles.top}>
              <span className={`${styles.number} ${styles[toneOfMark(is)]}`}>{member.number}</span>
              <span className={styles.title}>{task.chat.title}</span>
              <TaskMark
                is={is}
                colour="var(--status-running)"
                done="var(--status-done)"
                says={standsWords(task.chat)}
              />
            </div>
            <p className={styles.now}>{now}</p>
            <div className={styles.actions}>
              {question && (
                <button type="button" className={styles.answer} onClick={() => onAnswer(asked)}>
                  Answer
                </button>
              )}
              <button type="button" className={styles.action} onClick={() => onOpen(task.workspace.id)}>
                Open
              </button>
              <button type="button" className={styles.action} onClick={() => onMessage(member)}>
                Message
              </button>
              {task.chat.status === 'running' && (
                <button type="button" className={styles.action} onClick={() => onStop(member)}>
                  Stop
                </button>
              )}
            </div>
          </div>
        )
      })}
      <p className={`${styles.heading} ${styles.later}`}>Plans and designs</p>
      {plans.length === 0 && <p className={styles.none}>The pages that this chat and its tasks show come here.</p>}
      {plans.map((plan) => (
        <button key={plan.name} type="button" className={styles.plan} onClick={() => onPlan(plan)}>
          <Icon src={iconFile} size={14} />
          <span className={styles.planTitle}>{plan.title}</span>
          <span className={styles.planFrom}>
            v{plan.version} · {plan.member === null ? 'this chat' : `from ${plan.member}`} · {ago(plan.at)}
          </span>
        </button>
      ))}
    </div>
  )
}

/** What is read of one chat of a main chat, after the event `start`. `member`: none for the main chat itself. */
interface PagesOf {
  client: EngineClient
  chatId: string
  member: Member | null
  start: number
  events: readonly ChatEvent[]
}

/** The pages of all of these chats: of what is read of each, and of what is before that, which is asked once. */
function usePlans(chats: PagesOf[]): Plan[] {
  /** By chat, up to which event it was asked. */
  const [older, setOlder] = useState<Record<string, { until: number; events: ChatEvent[] }>>({})
  const missing = chats.filter(({ chatId, start }) => start > (older[chatId]?.until ?? 0))
  // biome-ignore lint/correctness/useExhaustiveDependencies: the chats are in the key
  useEffect(() => {
    for (const { client, chatId, start: until } of missing) {
      client.request('chat.pages', { chatId, until }).then(
        (events) => setOlder((known) => ({ ...known, [chatId]: { until, events } })),
        // Without them the list has the pages of what is read.
        () => {},
      )
    }
  }, [missing.map(({ chatId, start }) => `${chatId}:${start}`).join()])
  return useMemo(
    () =>
      plansOf(
        chats.map(({ chatId, member, start, events }) => ({
          member,
          events: [...(older[chatId]?.events.filter(({ seq }) => seq <= start) ?? []), ...events],
        })),
      ),
    [chats, older],
  )
}
