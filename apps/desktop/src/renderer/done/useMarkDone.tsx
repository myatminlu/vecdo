import type { EngineClient } from '@vecdo/client'
import {
  type DoneAsking,
  doneParts,
  doneWithAll,
  doneWithLess,
  MARK_DONE,
  type MarkedDone,
  type Params,
} from '@vecdo/protocol'
import {
  createContext,
  type Dispatch,
  type MouseEvent,
  type ReactNode,
  type SetStateAction,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import iconEnough from '../assets/icon-enough.svg'
import iconOpen from '../assets/icon-not-done.svg'
import type { MenuRow } from '../parts/Menu.tsx'
import { isSecondHalf } from '../parts/useMeant.ts'
import { asSentence, joined, NOTHING_DONE, noteOf, type Stayed, stayedLines } from '../selection/result.ts'
import type { Task } from '../shell/plan.ts'
import type { WindowNote } from '../shell/WindowNote.tsx'
import { useLasting } from '../state/lasting.ts'
import { useStable } from '../state/same.ts'
import { beganAt, MEANT_MS } from '../voice/presses.ts'
import { DoneDialog } from './DoneDialog.tsx'
import { askingOf, canMark, doneMeans, isMarked } from './plan.ts'
import { doneWords, MARK_NOT_DONE, NOT_DONE_MEANS, undoneWords } from './words.ts'

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

/** What runs there began a moment ago, in a task of which the window has not heard yet. */
const NOT_KNOWN_YET = 'Vecdo has only just heard of what runs there. Mark it as done once more.'

export interface MarkHow {
  /** In the chat itself, whose line of it with Undo is right there, so that the window need not say it too. */
  here?: boolean | undefined
  /** Once it is done, like to give the keys to something else than a button that is gone. */
  onMarked?: (() => void) | undefined
}

/** For the buttons, wherever in the window they are (`DoneButton`). */
export interface Marks {
  /** Marks the task of this chat, where the press was meant for it. */
  press: (chatId: string, event: MouseEvent, how?: MarkHow) => void
  /** The chats that are being marked now. */
  busy: ReadonlySet<string>
}
export const MarksDone = createContext<Marks | null>(null)

/** All that one press does, over as many requests as it takes. */
interface Doing extends MarkHow {
  rest: readonly Params<'chat.done'>[]
  done: MarkedDone['done']
  left: MarkedDone['left']
  /** Something ended with it, which an Undo does not start again. */
  ended: boolean
}

/** The line at the top of the window that says it, while that can still say more. */
interface Said {
  doing: Doing
  words: string
  note: WindowNote
  /** The window has heard from the engine that they are marked. */
  heard: boolean
}

const NONE: ReadonlySet<string> = new Set()

/**
 * Marks tasks as done for the whole window, and takes that back. What the user has to know first it asks once, for all of
 * them, and what it says afterwards has one Undo for all of them.
 */
export function useMarkDone({
  client,
  tasks,
  onNote,
  onProblem,
}: {
  client: EngineClient
  /** All tasks as they are now. */
  tasks: readonly Task[]
  /** As from `useState`: a line that says more later takes only its own place. */
  onNote: Dispatch<SetStateAction<WindowNote | null>>
  onProblem: (problem: string | null) => void
}) {
  // All of it does nothing twice, however often it is asked for.
  const engine = useLasting(client)
  const [asking, setAsking] = useState<(DoneAsking & { doing: Doing }) | null>(null)
  const [busy, setBusy] = useState(NONE)
  /** The same at once: the second press of two can come before the window is drawn for the first. */
  const inFlight = useRef(new Set<string>())
  /** The task for which the last press was, and until when one on another task was meant for that too. */
  const last = useRef({ chatId: '', at: Number.NEGATIVE_INFINITY })
  const said = useRef<Said | null>(null)
  /** What the engine is asked takes a while, and the tasks go on meanwhile. */
  const newest = useRef(tasks)
  newest.current = tasks

  const fly = (chatIds: readonly string[], starts: boolean) => {
    for (const id of chatIds) inFlight.current[starts ? 'add' : 'delete'](id)
    setBusy(new Set(inFlight.current))
  }
  const tasksOf = (ids: readonly { id: string }[]) => {
    const byChat = new Map(newest.current.map((task) => [task.chat.id, task]))
    return ids.flatMap(({ id }) => byChat.get(id) ?? [])
  }
  const staying = (left: MarkedDone['left']): Stayed[] => {
    const titles = new Map(newest.current.map(({ chat }) => [chat.id, chat.title]))
    return left.map(({ id, why }) => ({ title: titles.get(id) ?? 'A task', why: asSentence(why) }))
  }

  const noteFor = (doing: Doing, words: string): WindowNote =>
    noteOf(
      joined(NOTHING_DONE, {
        words: [words],
        undo: doing.done.length > 0 ? [async () => ({})] : [],
        stayed: stayedLines(staying(doing.left)),
      }),
      () => void takeBack(doing),
    )
  const wordsOf = ({ done }: Doing) => (done.length > 0 ? doneWords(tasksOf(done)) : '')

  const tell = (doing: Doing) => {
    const { done, left, here, onMarked } = doing
    if (left.length === 0) onMarked?.()
    // Pressed in two places at once: the other one says it.
    if (done.length + left.length === 0 || (here && done.length < 2 && left.length === 0)) return
    const words = wordsOf(doing)
    const note = noteFor(doing, words)
    said.current = { doing, words, note, heard: false }
    onNote(note)
  }

  // What stays as it is, like files that are not committed, the engine finds out a moment after they are marked.
  // biome-ignore lint/correctness/useExhaustiveDependencies: only another word of the engine about a task says more
  useEffect(() => {
    const before = said.current
    if (!before) return
    const { doing, note } = before
    const ends = new Map(tasks.map(({ chat }) => [chat.id, chat.enough?.at]))
    const holds = doing.done.every(({ id, at }) => ends.get(id) === at)
    if (!holds) {
      if (!before.heard) return
      // They took it back or went on with it elsewhere, so there is nothing to undo here any more.
      said.current = null
      if (doing.done.length === 1) onNote((now) => (now === note ? null : now))
      return
    }
    const words = wordsOf(doing)
    const fuller = words === before.words ? note : noteFor(doing, words)
    said.current = { doing, words, note: fuller, heard: true }
    if (fuller !== note) onNote((now) => (now === note ? fuller : now))
  }, [tasks])

  /** Asks for the rest of it, until all is done or the user has to be told something first. */
  const go = async (begun: Doing): Promise<void> => {
    let doing = begun
    while (true) {
      const [request, ...rest] = doing.rest
      if (!request) return tell(doing)
      const answer = await engine.request('chat.done', request)
      if (answer.asks.length > 0) {
        const told = askingOf(request, answer, newest.current)
        if (!told) throw new Error(NOT_KNOWN_YET)
        return setAsking({ ...told, doing: { ...doing, rest } })
      }
      doing = {
        ...doing,
        rest,
        done: [...doing.done, ...answer.done],
        left: [...doing.left, ...answer.left],
        ended: doing.ended || (request.ends ?? []).length > 0,
      }
    }
  }
  const mark = useStable((chatIds: readonly string[], how: MarkHow = {}) => {
    const wanted = chatIds.filter((id) => !inFlight.current.has(id))
    if (wanted.length === 0) return
    onProblem(null)
    fly(wanted, true)
    const rest = doneParts(wanted).map((some) => ({ chatIds: some }))
    go({ ...how, rest, done: [], left: [], ended: false })
      .catch((error: unknown) => onProblem(messageOf(error)))
      .finally(() => {
        // Its row goes only now, and the next one comes into the place of the button.
        last.current.at = performance.now()
        fly(wanted, false)
      })
  })

  const press = useStable((chatId: string, event: MouseEvent, how: MarkHow = {}) => {
    // A row goes with the press, and the one below it comes under the pointer. The keys press what has the focus.
    const isOfLast = last.current.chatId !== chatId && beganAt(event.nativeEvent) < last.current.at + MEANT_MS
    if (isSecondHalf(event) || (event.detail > 0 && isOfLast)) return
    last.current = { chatId, at: performance.now() }
    mark([chatId], how)
  })

  /** Takes back just what was done with one press, and nothing that came after it. */
  const takeBack = async (doing: Pick<Doing, 'done' | 'ended'>): Promise<void> => {
    said.current = null
    try {
      const back: string[] = []
      const left: MarkedDone['left'] = []
      for (const chats of doneParts(doing.done)) {
        const answer = await engine.request('chat.notDone', { chats })
        back.push(...answer.done)
        left.push(...answer.left)
      }
      const how = { ended: doing.ended, some: left.length > 0 }
      const words = back.length > 0 ? [undoneWords(tasksOf(back.map((id) => ({ id }))), how)] : []
      onNote(noteOf(joined(NOTHING_DONE, { words, stayed: stayedLines(staying(left)) }), () => {}))
    } catch (error) {
      const words = ['It could not be taken back.', asSentence(messageOf(error))]
      onNote(noteOf(joined(NOTHING_DONE, { words, undo: [async () => ({})] }), () => void takeBack(doing)))
    }
  }

  const taskRows = (task: Task): MenuRow[] => {
    const { workspace, chat } = task
    if (canMark(task))
      return [{ key: 'done', icon: iconEnough, name: MARK_DONE, title: doneMeans(), onPick: () => mark([chat.id]) }]
    const { enough } = chat
    if (!enough || !isMarked(chat) || workspace.archivedAt !== null) return []
    const back = () => void takeBack({ done: [{ id: chat.id, at: enough.at }], ended: false })
    return [{ key: 'done', icon: iconOpen, name: MARK_NOT_DONE, title: NOT_DONE_MEANS, onPick: back }]
  }

  /** Nothing of the rest is done, and what was done before that is said. */
  const close = (answered: boolean) => {
    setAsking((now) => (now === asking ? null : now))
    if (!answered && asking && asking.doing.done.length > 0) tell({ ...asking.doing, rest: [] })
  }
  const answer = (requests: readonly Params<'chat.done'>[], { doing }: { doing: Doing }) =>
    go({ ...doing, rest: [...requests, ...doing.rest] })
  const less = asking && doneWithLess(asking)
  const dialog: ReactNode = asking && (
    <DoneDialog
      // Asked once more, like when something else began there meanwhile, it is another question.
      key={asking.asks.map(({ id, turnId }) => `${id} ${turnId}`).join()}
      asking={asking}
      tasks={tasks}
      onAll={() => answer(doneWithAll(asking), asking)}
      onLess={less && (() => void answer([less], asking).catch((error: unknown) => onProblem(messageOf(error))))}
      onClose={close}
    />
  )
  const marks = useMemo<Marks>(() => ({ press, busy }), [press, busy])
  return { mark, marks, taskRows, dialog }
}
