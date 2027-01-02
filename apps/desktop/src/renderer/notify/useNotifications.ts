import { useEffect, useRef } from 'react'
import type { Note } from '../../shared/notes.ts'
import { inGoals } from '../bot/goals.ts'
import { lookedAfter, unaskedNow } from '../bot/plan.ts'
import { openAway } from '../bot/useWhileAway.ts'
import { bridge } from '../engine.ts'
import type { Route } from '../shell/plan.ts'
import type { EngineData, EngineState } from '../state/engine-state.ts'
import { answerOnce } from '../task/answering.ts'
import {
  answerOf,
  badgeOf,
  botNotes,
  budgetNotes,
  changesOf,
  decidedNote,
  placeOf,
  type Seen,
  together,
  waitingFor,
} from './plan.ts'
import { botToldLast, budgetsTold, keepBotTold, keepBudgetsTold, useNotePrefs } from './prefs.ts'

/** How long a notification waits for others that come with it, like the decisions of several tasks at once. */
const TOGETHER_MS = 1_500

/**
 * Shows notifications of the system for what happens in the engine, and does what the user picks in them. `go` with
 * `whole`: to the page itself, also where a part of it shows already, like the chat of Vecdo Bot on the Board.
 */
export function useNotifications(
  state: EngineState,
  data: EngineData,
  go: (route: Route, whole?: boolean) => void,
): void {
  const prefs = useNotePrefs()
  const latest = useRef({ data, prefs, go })
  latest.current = { data, prefs, go }
  const seen = useRef<Seen | null>(null)
  /** The number that the icon of the app shows now. */
  const badge = useRef<number | null>(null)
  const pending = useRef<Note[]>([])
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  const queue = useRef((notes: Note[]) => {
    if (!bridge || notes.length === 0) return
    pending.current.push(...notes)
    clearTimeout(timer.current)
    timer.current = setTimeout(() => {
      const { data: now, prefs: wanted } = latest.current
      const waiting = new Set(now.waiting.map(({ id }) => id))
      // What was answered in the meantime is not shown any more.
      const open = pending.current.filter(
        ({ id }) => !id.startsWith('decision:') || waiting.has(id.split(':')[2] ?? ''),
      )
      pending.current = []
      for (const note of together(open, now.waiting, now.chats, wanted)) bridge?.notify(note)
    }, TOGETHER_MS)
  }).current

  useEffect(() => () => clearTimeout(timer.current), [])

  // What has changed. The first lists only say how it is.
  useEffect(() => {
    if (!bridge || !data.loaded) return
    const now: Seen = {
      ...{ waiting: waitingFor(data.waiting), chats: data.chats, accounts: data.accounts },
      automations: data.automations,
      followUps: data.followUps,
      looked: lookedAfter(data),
      goals: inGoals(data),
      unasked: unaskedNow(data),
    }
    // Also with the first lists: by what was told last on this computer, not by what this window has seen.
    const told = botNotes(data.bot, botToldLast(), prefs)
    keepBotTold(told.last)
    queue(told.show)
    const spent = budgetNotes(data.accounts, budgetsTold(), prefs, now.unasked !== null)
    keepBudgetsTold(spent.last)
    queue(spent.show)
    const before = seen.current
    seen.current = now
    // Said to the app only when the number is another one: this runs for every change that the engine says.
    const count = badgeOf(now, prefs)
    if (count !== badge.current) bridge.badge(count)
    badge.current = count
    if (!before) return
    const { show, close } = changesOf(before, now, prefs)
    for (const id of close) bridge.unnotify(id)
    // One that is over before it was shown, like a question that the Decider looks at first after all, is not shown then.
    pending.current = pending.current.filter(({ id }) => !close.includes(id))
    queue(show)
  }, [data, prefs, queue])

  // A question that Vecdo answered, which then no longer waits.
  useEffect(
    () =>
      state.onDecision((decision) => {
        const { data: now, prefs: wanted } = latest.current
        const note = decidedNote(decision, now.chats, wanted, unaskedNow(now), inGoals(now))
        if (note) queue([note])
      }),
    [state, queue],
  )

  // What the user did in a notification: an answer, or a click that opens what it is about.
  useEffect(() => {
    if (!bridge) return
    return bridge.onNote((response) => {
      const { data: now, prefs: wanted, go: open } = latest.current
      const place = placeOf(response.id, now.chats)
      // What it is about stands beside the chat of the bot, where it opens. What came out of a goal the chat has.
      const away = place?.kind === 'bot' && !response.id.startsWith('bot:goals:')
      if (away) openAway()
      const show = () => place && open(place.kind === 'accounts' ? { kind: 'accounts', adding: false } : place, away)
      const answer = answerOf(response, now.waiting, wanted)
      if (!answer) return show()
      // Its card says that this answer is on its way, too, and sends no other one.
      const send = () =>
        state.client.request('decision.answer', { id: answer.decisionId, answer: answer.answer }).then(() => true)
      // Answered in the window in the meantime, or the task has ended: then it shows the task.
      void answerOnce(answer.decisionId, answer.answer, send).then((went) => went || show())
    })
  }, [state])
}
