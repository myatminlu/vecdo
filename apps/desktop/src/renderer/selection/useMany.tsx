import type { EngineClient } from '@vecdo/client'
import { type DoneToMany, type LeftAsItIs, RequestError, type Result } from '@vecdo/protocol'
import { type ReactNode, useRef, useState } from 'react'
import { picksNow, savePick } from '../composer/drafts.ts'
import type { MarkHow } from '../done/useMarkDone.tsx'
import { hasNothingOpen } from '../parts/task-marks.ts'
import { isHidden } from '../shell/hiding.ts'
import type { PutAway } from '../shell/manage.tsx'
import type { Pausing } from '../shell/Pause.tsx'
import { keptNote, type Task } from '../shell/plan.ts'
import type { WindowNote } from '../shell/WindowNote.tsx'
import { useLasting } from '../state/lasting.ts'
import { DeleteTasks, type Losing, LosingTasks, OpenTasks } from './dialogs.tsx'
import type { Offered, Picked } from './plan.ts'
import {
  asSentence,
  byWhy,
  failedLines,
  joined,
  leftTasks,
  NOTHING_DONE,
  noteOf,
  type Report,
  type Stayed,
  sayOf,
  stayedLines,
  type Undo,
  waitingLines,
  whenWords,
} from './result.ts'
import type { TaskSelection } from './store.ts'
import { type Change, realChanges } from './working.ts'

// What is done to the tasks that the user chose, all of them with one press, as the owner asked on 2026-12-31: at once,
// with one Undo, and with one list of those that stayed as they were. The engine gets them in few requests, never one for
// each task, and looks at each anew when its turn comes. What it asks first, it asks once for all of them.

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

/** So many tasks go with one request of those that change folders, so that the user can stop it between two of them. */
const PART = 12
/** So many chats get another account, model or effort with one request, as the engine takes them. */
const MOST = 1_000

const STOPPED = 'You stopped it before its turn came.'
const STOPPED_ALL = 'You stopped it.'
/** Of those that were asked for when no answer came. The engine goes on with them, and only the lists show how they are. */
const NOT_HEARD = 'It may be done all the same: the lists show how it is.'
const LOSES = 'Only their folders have files that would go for good.'
const LOSES_ONE = 'Only its folder has files that would go for good.'

const idOf = ({ workspace }: Task): string => workspace.id
const idsOf = (tasks: readonly Task[]): string[] => tasks.map(idOf)
const among = (tasks: readonly Task[], ids: Iterable<string>): Task[] => {
  const wanted = new Set(ids)
  return tasks.filter((task) => wanted.has(idOf(task)))
}

/** What is being done, while the engine is at it. */
interface Doing {
  /** Like "Archiving". */
  words: string
  ids: readonly string[]
  /** How many of them the engine has answered. */
  through: number
  /** Whether it was done to a task, by what the engine says of it meanwhile. Without it only its answers count. */
  isDone: ((task: Task | undefined) => boolean) | null
  stopping: boolean
}

/** What the user is asked before something is done to many tasks. */
type Asking =
  /** Some of them are not done. */
  | { kind: 'open'; tasks: readonly Task[]; open: readonly Task[] }
  /** Files would go for good with them. `told`: those that the user archives although they are not done. */
  | { kind: 'losing'; each: Losing[]; told: ReadonlySet<string>; before: Report }
  | { kind: 'delete'; tasks: readonly Task[]; stays: readonly Task[]; own: readonly Task[]; before: Report }

/** The menus of the bar, which the menu of a chosen task opens too. */
export type Choosing = 'account' | 'model' | 'effort'

export interface Many {
  /** What is being done now, how far it is, and what ends it before the next part. `null`: nothing. */
  doing: { words: string; count: number; of: number; stopping: boolean; stop: (() => void) | null } | null
  /** Does what a button of the bar offers for what is chosen. Account, model and effort open their menus first. */
  act: (offered: Offered, picked: Picked) => void
  /** Asks before a task is deleted that nobody chose, like from its menu. `own`: what it split off, which stays. */
  askDelete: (task: Task, own: readonly Task[]) => void
  /** Gives tasks another account, model or effort. `to`: what it is, in the words that say so. */
  change: (changes: readonly Change[], to: string) => void
  menu: Choosing | null
  openMenu: (menu: Choosing | null) => void
  dialog: ReactNode
}

export function useMany({
  client,
  tasks,
  selection,
  manage,
  pausing,
  marking,
  onTaskGone,
  onNote,
  onProblem,
  openIds,
  onOpen,
}: {
  client: EngineClient
  /** All tasks as they are now. */
  tasks: readonly Task[]
  selection: TaskSelection
  manage: {
    setAway: (tasks: readonly Task[], hidden: boolean) => Promise<PutAway | null>
    hideAgain: (were: readonly Task[]) => Promise<void>
    archive: (task: Task) => Promise<void>
    restore: (task: Task) => Promise<void>
    unseen: (tasks: readonly Task[]) => string
  }
  pausing: Pick<Pausing, 'pauseTasks' | 'resumeTasks'>
  /** "Done", which asks itself what the user has to know first, and says it with Undo (done/). */
  marking: { mark: (chatIds: readonly string[], how?: MarkHow) => void }
  /** Tasks left the lists. Their tabs close, and they are not chosen any more. */
  onTaskGone: (...workspaceIds: string[]) => void
  onNote: (note: WindowNote) => void
  onProblem: (problem: string) => void
  /** The tasks on the screen, which Undo shows again. */
  openIds: readonly string[]
  onOpen: (workspaceId: string) => void
}): Many {
  const [doing, setDoing] = useState<Doing | null>(null)
  const [asking, setAsking] = useState<Asking | null>(null)
  const [menu, openMenu] = useState<Choosing | null>(null)
  const stopped = useRef(false)
  const shown = useRef(openIds)
  shown.current = openIds
  // All of it does nothing twice, however often it is asked for.
  const engine = useLasting(client)

  const line = useRef<Promise<void>>(Promise.resolve())
  /** One after the other: an Undo that is pressed while something else is done waits for the end of that. */
  const inTurn = (work: () => Promise<void>) => {
    line.current = line.current
      .then(work)
      .catch((error: unknown) => onProblem(messageOf(error)))
      .finally(() => setDoing(null))
  }

  /**
   * Does it to all of them, a part after the other. A request that fails as a whole ends it, and so does Stop. `rest`:
   * those that it did not get to then, which are among `left` too. `why`: what ended it, `null` for Stop.
   */
  const inParts = async <One extends { workspaceId: string }>(
    words: string,
    all: readonly One[],
    isDone: Doing['isDone'],
    ask: (part: One[]) => Promise<DoneToMany>,
  ): Promise<DoneToMany & { rest?: { ids: string[]; why: string | null } }> => {
    const done: string[] = []
    const left: LeftAsItIs[] = []
    const ids = all.map(({ workspaceId }) => workspaceId)
    const stay = (these: readonly string[], why: string) =>
      left.push(...these.map((workspaceId) => ({ workspaceId, why })))
    stopped.current = false
    for (let at = 0; at < all.length; at += PART) {
      const rest = ids.slice(at)
      if (stopped.current) {
        stay(rest, STOPPED)
        return { done, left, rest: { ids: rest, why: null } }
      }
      setDoing({ words, ids, through: at, isDone, stopping: false })
      try {
        const answer = await ask(all.slice(at, at + PART))
        done.push(...answer.done)
        left.push(...answer.left)
      } catch (error) {
        const why = asSentence(messageOf(error))
        // The engine refused all of them, or it was asked for these and never said what it did.
        const first = error instanceof RequestError ? why : `${why} ${NOT_HEARD}`
        stay(rest.slice(0, PART), first)
        stay(rest.slice(PART), why)
        return { done, left, rest: { ids: rest, why: first } }
      }
    }
    return { done, left }
  }

  /** What became of an Undo that did something in parts. `again`: does it to those that it did not get to. */
  const takenBack = (
    { done, left, rest }: Awaited<ReturnType<typeof inParts>>,
    these: readonly Task[],
    again: (these: readonly Task[]) => ReturnType<Undo>,
  ): Awaited<ReturnType<Undo>> => {
    if (!rest) return { stayed: leftTasks(left, these) }
    const isRest = new Set(rest.ids)
    return {
      stayed: leftTasks(
        left.filter(({ workspaceId }) => !isRest.has(workspaceId)),
        these,
      ),
      rest: {
        why: rest.why ?? STOPPED_ALL,
        undo: () => again(among(these, rest.ids)),
        isAll: done.length === 0 && rest.ids.length === these.length,
      },
    }
  }

  const tell = (report: Report) => onNote(noteOf(report, () => takeBack(report)))

  const takeBack = ({ undo, lost }: Report) =>
    inTurn(async () => {
      const stayed: Stayed[] = []
      const rests: NonNullable<Awaited<ReturnType<Undo>>['rest']>[] = []
      for (const one of undo.toReversed()) {
        // One that fails holds up none of the others, and can be tried again.
        const did = await one().catch((error: unknown): Awaited<ReturnType<Undo>> => {
          return { rest: { why: asSentence(messageOf(error)), undo: one, isAll: true } }
        })
        stayed.push(...(did.stayed ?? []))
        if (did.rest) rests.unshift(did.rest)
      }
      const all = lost
        ? 'They are there again, without the files that went for good.'
        : 'All of it is as it was before.'
      const done = stayed.length > 0 ? 'The others are as they were before.' : all
      const isNone = rests.length === undo.length && rests.every(({ isAll }) => isAll)
      const not = isNone ? 'It could not be taken back.' : 'Not all of it could be taken back.'
      const words = rests.length > 0 ? [not, ...new Set(rests.map(({ why }) => why))] : [done]
      const again = rests.map((rest) => rest.undo)
      tell(joined(NOTHING_DONE, { words, undo: again, lost, stayed: stayedLines(stayed) }))
    })

  /** Those that stayed for no reason that the user can do something about right here, and those that were stopped. */
  const others = (left: readonly LeftAsItIs[], these: readonly Task[]) =>
    stayedLines(leftTasks(left, these).filter((one) => !one.for))

  const setAway = (these: readonly Task[], hidden: boolean, before = NOTHING_DONE) =>
    inTurn(async () => {
      const did = await manage.setAway(these, hidden)
      // They were archived, deleted or shown meanwhile.
      if (!did) return tell(before)
      if (!hidden) selection.drop(did.ids)
      const undo = async () => {
        await did.undo()
        return {}
      }
      tell(joined(before, { words: [did.words, hidden ? '' : manage.unseen(these)], undo: [undo] }))
    })

  const restoring = (all: readonly Task[]) =>
    inParts(
      'Restoring',
      all.map((task) => ({ workspaceId: idOf(task) })),
      (task) => task?.workspace.archivedAt === null,
      (part) => engine.request('workspace.restoreMany', { workspaceIds: part.map(({ workspaceId }) => workspaceId) }),
    )

  /** `told`: those that the user archives although they are not done. `losing`: the files that may go for good with each. */
  const archive = (
    these: readonly Task[],
    {
      told = new Set(),
      losing = new Map(),
      before = NOTHING_DONE,
    }: { told?: ReadonlySet<string>; losing?: ReadonlyMap<string, string[] | null>; before?: Report } = {},
  ) =>
    inTurn(async () => {
      const { done, left } = await inParts(
        'Archiving',
        these.map((task) => ({
          workspaceId: idOf(task),
          ...(told.has(idOf(task)) ? { open: true } : {}),
          ...(losing.has(idOf(task)) ? { losing: losing.get(idOf(task)) ?? null } : {}),
        })),
        (task) => task?.workspace.archivedAt !== null,
        (part) => engine.request('workspace.archiveMany', { tasks: part }),
      )
      const open = shown.current.filter((id) => done.includes(id))
      onTaskGone(...done)
      const archived = among(these, done)
      const lost = archived.some((task) => losing.has(idOf(task)))
      const undo = async (all: readonly Task[]): ReturnType<Undo> => {
        const back = await restoring(all)
        // Restoring shows a task, and before it was hidden.
        const again = among(all, back.done).filter(isHidden)
        if (again.length > 0) await manage.hideAgain(again)
        for (const id of open) if (back.done.includes(id)) onOpen(id)
        return takenBack(back, all, undo)
      }
      const stayed = leftTasks(left, these)
      const losers = stayed.filter((one) => one.for === 'loses')
      const unfinished = byWhy(stayed.filter((one) => one.for === 'open'))
      const without = lost
        ? `, without the files that only ${archived.length === 1 ? 'its folder' : 'their folders'} had`
        : ''
      tell(
        joined(before, {
          words: archived.length > 0 ? [`${sayOf(archived, ['is archived', 'are archived'])}${without}.`] : [],
          undo: archived.length > 0 ? [() => undo(archived)] : [],
          lost,
          stayed: [
            ...(losers.length > 0
              ? [
                  {
                    titles: losers.map(({ title }) => title),
                    why: losers.length === 1 ? LOSES_ONE : LOSES,
                    again: {
                      name: 'See the files…',
                      go: (rest: Report) => {
                        const each = losers.map(({ task, losses }) => ({
                          task,
                          losses: losses ?? { workspaceId: idOf(task), names: [], known: false },
                        }))
                        setAsking({ kind: 'losing', each, told, before: rest })
                      },
                    },
                  },
                ]
              : []),
            ...unfinished.map(({ why, these: some }) => ({
              titles: some.map(({ title }) => title),
              why,
              again: {
                name: 'Archive all the same',
                go: (rest: Report) => {
                  const chosen = some.map(({ task }) => task)
                  archive(chosen, { told: new Set([...told, ...idsOf(chosen)]), losing, before: rest })
                },
              },
            })),
            ...others(left, these),
          ],
        }),
      )
    })

  const restore = (these: readonly Task[]) =>
    inTurn(async () => {
      const { done, left } = await restoring(these)
      selection.drop(done)
      const back = among(these, done)
      const undo = async (all: readonly Task[]): ReturnType<Undo> => {
        const again = await inParts(
          'Archiving',
          all.map((task) => ({ workspaceId: idOf(task), open: true })),
          (task) => task?.workspace.archivedAt !== null,
          (part) => engine.request('workspace.archiveMany', { tasks: part }),
        )
        onTaskGone(...again.done)
        return takenBack(again, all, undo)
      }
      tell(
        joined(NOTHING_DONE, {
          words: back.length > 0 ? [`${sayOf(back, ['is restored', 'are restored'])}.`, manage.unseen(back)] : [],
          undo: back.length > 0 ? [() => undo(back)] : [],
          stayed: others(left, these),
        }),
      )
    })

  /** `marks`: how the user saw each when they agreed to it. */
  const remove = (these: readonly Task[], marks: ReadonlyMap<string, string>, before: Report) =>
    inTurn(async () => {
      const kept: string[] = []
      const { done, left } = await inParts(
        'Deleting',
        these.map((task) => ({ workspaceId: idOf(task), mark: marks.get(idOf(task)) ?? '' })),
        (task) => task === undefined,
        async (part) => {
          const answer = await engine.request('workspace.deleteMany', { tasks: part })
          kept.push(...answer.kept)
          return answer
        },
      )
      onTaskGone(...done)
      const gone = among(these, done)
      const changed = byWhy(leftTasks(left, these).filter((one) => one.for === 'changed'))
      tell(
        joined(before, {
          words: [
            gone.length > 0 ? `${sayOf(gone, ['is deleted', 'are deleted'])}.` : '',
            kept.length > 0 ? keptNote(kept) : '',
          ],
          stayed: [
            ...changed.map(({ why, these: some }) => ({
              titles: some.map(({ title }) => title),
              why,
              again: {
                name: 'Look again…',
                go: (rest: Report) =>
                  setAsking({ kind: 'delete', tasks: some.map(({ task }) => task), stays: [], own: [], before: rest }),
              },
            })),
            ...others(left, these),
          ],
        }),
      )
    })

  const chatsOf = (these: readonly Task[], chatIds: readonly string[]) =>
    these.filter(({ chat }) => chatIds.includes(chat.id))

  const pause = (these: readonly Task[]) => {
    const ids = these.map(({ chat }) => chat.id)
    pausing.pauseTasks(ids, ({ pausing: all }, except) => {
      const paused = chatsOf(these, all)
      const ended = these.filter(({ chat }) => !all.includes(chat.id) && !except.includes(chat.id))
      const undo = async () => {
        const chatIds = paused.map(({ chat }) => chat.id)
        // They worked with it a moment ago, so nothing is asked again.
        const said = { keys: true, offline: true }
        const { failed } = await engine.request('pause.resume', { id: crypto.randomUUID(), chatIds, ...said })
        return { stayed: failedLines(failed) }
      }
      selection.keepShown()
      tell(
        joined(NOTHING_DONE, {
          words:
            paused.length > 0
              ? [`${sayOf(paused, ['pauses once its step is done', 'pause, each once its step is done'])}.`]
              : [],
          undo: paused.length > 0 ? [undo] : [],
          stayed: stayedLines(ended.map(({ chat }) => ({ title: chat.title, why: 'It had ended by then.' }))),
        }),
      )
    })
  }

  const resume = (these: readonly Task[]) =>
    pausing.resumeTasks(
      these.map(({ chat }) => chat.id),
      ({ resumed, workOn = [], waits = [], failed }) => {
        const later = waits.map(({ chatId }) => chatId)
        const chatIds = [...resumed, ...workOn]
        const now = chatsOf(these, chatIds).filter(({ chat }) => !later.includes(chat.id))
        const undo = async () => {
          await engine.request('pause.start', { id: crypto.randomUUID(), chatIds })
          return {}
        }
        selection.keepShown()
        tell(
          joined(NOTHING_DONE, {
            words: [
              now.length > 0 ? `${sayOf(now, ['goes on', 'go on'])}.` : '',
              later.length > 0 ? `${sayOf(chatsOf(these, later), ['goes on later', 'go on later'])}.` : '',
            ],
            undo: chatIds.length > 0 ? [undo] : [],
            stayed: [...stayedLines(waitingLines(waits)), ...stayedLines(failedLines(failed))],
          }),
        )
      },
    )

  /** In as many requests as it takes, which is one. `stayed`: with their chats, for what else was to be done to these. */
  const switching = async (all: readonly Pick<Change, 'task' | 'from' | 'to'>[]) => {
    const answers: Result<'chat.switchMany'>[] = []
    for (let at = 0; at < all.length; at += MOST) {
      const chats = all.slice(at, at + MOST).map(({ task, from, to }) => ({ chatId: task.chat.id, from, to }))
      answers.push(await engine.request('chat.switchMany', { chats }))
    }
    const left = new Map(answers.flatMap((answer) => answer.left).map(({ chatId, why }) => [chatId, why]))
    return {
      switched: answers.flatMap(({ switched }) => switched),
      same: answers.flatMap(({ same }) => same),
      warning: [...new Set(answers.flatMap((answer) => answer.warning ?? []))].join(' '),
      stayed: all.flatMap(({ task: { chat } }): (Stayed & { chatId: string })[] => {
        const why = left.get(chat.id)
        return why ? [{ chatId: chat.id, title: chat.title, why }] : []
      }),
    }
  }

  const change = (changes: readonly Change[], to: string) =>
    inTurn(async () => {
      const real = realChanges(changes)
      const ids = idsOf(real.map(({ task }) => task))
      if (ids.length > 0) setDoing({ words: 'Changing', ids, through: 0, isDone: null, stopping: false })
      const { switched, same, warning, stayed } = await switching(real)
      const those = (chatIds: readonly string[]) => real.filter(({ task }) => chatIds.includes(task.chat.id))
      const went = those(switched.map(({ chatId }) => chatId))
      // What was picked in a message box and not sent yet would be sent instead of this.
      const pickOf = picksNow()
      const picks = [...went, ...those(same)].flatMap(({ task: { chat } }) => {
        const key = `chat:${chat.id}`
        const picked = pickOf(key)
        return picked ? [{ chatId: chat.id, key, picked }] : []
      })
      for (const { key } of picks) savePick(key, null)
      const undo = async () => {
        const again = await switching(went.map(({ task, from, to: now }) => ({ task, from: now, to: from })))
        // What they picked in one of the boxes since, or gave to one of these tasks, is newer and stays.
        const pickNow = picksNow()
        const isNewer = (chatId: string, key: string) =>
          pickNow(key) !== null || again.stayed.some((one) => one.chatId === chatId)
        for (const { chatId, key, picked } of picks) if (!isNewer(chatId, key)) savePick(key, picked)
        return { stayed: again.stayed }
      }
      selection.keepShown()
      const these = went.map(({ task }) => task)
      const had = changes.length - real.length + same.length
      const goesOn = sayOf(these, [`goes on with ${to}`, `go on with ${to}`])
      tell(
        joined(NOTHING_DONE, {
          words: [
            these.length > 0 ? `${goesOn}${whenWords(switched)}.` : '',
            had === 0
              ? ''
              : had < changes.length
                ? `${had} had it already.`
                : had === 1
                  ? 'It has it already.'
                  : 'They have it already.',
            warning,
          ],
          undo: these.length > 0 || picks.length > 0 ? [undo] : [],
          stayed: stayedLines(stayed),
        }),
      )
    })

  const askArchive = (these: readonly Task[]) => {
    const [one] = these
    // The same as in the menu of its row, which asks about its files in words of its own.
    if (one && these.length === 1) return void manage.archive(one)
    const open = these.filter(({ chat }) => !hasNothingOpen(chat))
    if (open.length > 0) setAsking({ kind: 'open', tasks: these, open })
    else archive(these)
  }

  const act: Many['act'] = ({ act: what, tasks: these }, picked) => {
    const [one] = these
    if (!one) return
    switch (what) {
      case 'done':
        return marking.mark(
          these.map(({ chat }) => chat.id),
          { onMarked: () => selection.keepShown() },
        )
      // The engine takes along what a main chat split off, and it is said by the name of that.
      case 'hide':
      case 'show':
        return setAway(among(picked.tasks, idsOf(these)), what === 'hide')
      case 'archive':
        return askArchive(these)
      case 'restore':
        if (these.length > 1) return restore(these)
        return void manage.restore(one).then(
          () => selection.drop([idOf(one)]),
          (error: unknown) => onProblem(messageOf(error)),
        )
      case 'pause':
        return pause(these)
      case 'resume':
        return resume(these)
      case 'change':
        return openMenu('account')
      case 'remove': {
        const stays = picked.tasks.filter((task) => !these.includes(task))
        const own = picked.own.filter((task) => !picked.tasks.includes(task))
        return setAsking({ kind: 'delete', tasks: these, stays, own, before: NOTHING_DONE })
      }
    }
  }

  const askDelete: Many['askDelete'] = (task, own) =>
    setAsking({ kind: 'delete', tasks: [task], stays: [], own, before: NOTHING_DONE })

  // Not what it asks next, like about files after what is not done: only the question that was answered.
  const close = () => setAsking((now) => (now === asking ? null : now))
  let dialog: ReactNode = null
  if (asking?.kind === 'open') {
    dialog = (
      <OpenTasks
        key="open"
        tasks={asking.tasks}
        open={asking.open}
        onArchive={(these) => archive(these, { told: new Set(idsOf(asking.open)) })}
        onHide={() => setAway(asking.tasks, true)}
        onClose={close}
      />
    )
  } else if (asking?.kind === 'losing') {
    const { each, told, before } = asking
    const these = each.map(({ task }) => task)
    dialog = (
      <LosingTasks
        key="losing"
        each={each}
        onArchive={() => {
          // Only what stood here may go: one that has other files by then is asked about once more.
          const losing = new Map(each.map(({ task, losses }) => [idOf(task), losses.known ? losses.names : null]))
          archive(these, { told, losing, before })
        }}
        onHide={() => setAway(these, true, before)}
        onClose={close}
      />
    )
  } else if (asking?.kind === 'delete') {
    const { tasks: these, stays, own, before } = asking
    dialog = (
      <DeleteTasks
        key={idsOf(these).join()}
        client={engine}
        {...{ tasks: these, stays, own }}
        onDelete={(some, marks) => remove(some, marks, before)}
        onArchive={askArchive}
        onClose={close}
      />
    )
  }

  const progress = (): Many['doing'] => {
    if (!doing) return null
    const { words, ids, through, isDone, stopping } = doing
    const now = isDone && new Map(tasks.map((task) => [idOf(task), task]))
    const count = Math.max(through, now ? ids.filter((id) => isDone(now.get(id))).length : 0)
    const stop = () => {
      stopped.current = true
      setDoing((still) => still && { ...still, stopping: true })
    }
    // Within a part nothing can be stopped any more.
    const last = through + PART >= ids.length
    return { words, count, of: ids.length, stopping, stop: isDone && !last ? stop : null }
  }

  return { doing: progress(), act, askDelete, change, menu, openMenu, dialog }
}
