import { stateOf } from '@vecdo/protocol'
import { type FocusEvent, type ReactNode, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { FilterButton, FilteredOut } from '../parts/Filter.tsx'
import { type Filter, lets, stillThere } from '../parts/filtering.ts'
import type { MenuRow } from '../parts/Menu.tsx'
import { Button, projectIcon } from '../parts/parts.tsx'
import { useSteady } from '../parts/steady.ts'
import { useMeant } from '../parts/useMeant.ts'
import type { BoxEntry } from '../shell/lead.ts'
import { type Task, tasksOf } from '../shell/plan.ts'
import type { EngineData, EngineState } from '../state/engine-state.ts'
import { useEveryMinute } from '../state/same.ts'
import { holdsAsks } from '../task/card-answers.ts'
import { Together, useTogether } from '../task/together.ts'
import page from './DecisionsPage.module.css'
import styles from './NeedsYou.module.css'
import { firstOf, type Placed, placed } from './needs-you.ts'
import { type PageOfTasks, TaskOfPage } from './TaskAsks.tsx'

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

/** So many tasks of a group show their cards at first, because the chat of each is read for them. */
const MOST = 10

const openIn = (all: readonly Placed[]) => all.filter(({ open }) => open)

/**
 * What needs the user, all of the Decision Box of the sidebar on one page, answered right here: whoever gave work to many
 * tasks and comes back answers once, in one place, and not in ten chats. First what waits for them, what holds an agent up
 * before the rest, then the tasks that go on by themselves with what their agents recommend, where nothing has to be done.
 * Several answers go with one press. What is answered stays in its place as one quiet line, so that nothing changes its
 * place while they answer the others.
 */
export function NeedsYou({
  state,
  data,
  box,
  onOpen,
  onPutAway,
  onAside,
  onNote,
  handOver,
}: {
  state: EngineState
  data: EngineData
  box: readonly BoxEntry[]
  /** Opens the chat of a task. */
  onOpen: (workspaceId: string) => void
  /** For a question that they do not want to answer: its task counts as done then, and its chat still has it. */
  onPutAway?: ((chatId: string, at: number) => void) | undefined
  /** Opens the list of what is set aside for them, `null` where there is none. */
  onAside: (() => void) | null
  /** Says over all pages why an answer did not go, once its task is not here any more. */
  onNote?: ((note: string) => void) | undefined
  /** "Hand to Vecdo Bot" of a task, or "Take back from Vecdo Bot", as on the cards of its chat. */
  handOver?: ((task: Task) => MenuRow | undefined) | undefined
}) {
  // How long ago each asked, and "in a moment" once the time has come at which one goes on.
  useEveryMinute()
  const { workspaces, chats } = data
  const tasks = useMemo(() => tasksOf(workspaces, chats), [workspaces, chats])
  const list = useRef<HTMLDivElement>(null)

  /** Where each task stood when the page was drawn last. */
  const before = useRef<readonly Placed[]>([])
  const putAway = useRef(new Map<string, number>())
  const all = placed(before.current, box, tasks, putAway.current)
  useLayoutEffect(() => {
    before.current = all
  })
  const [, drawAgain] = useState(0)
  // Nobody sees the page while the window is hidden: then it begins anew, without the lines of what was answered.
  useEffect(() => {
    const hides = () => {
      if (document.visibilityState !== 'hidden' || list.current?.contains(document.activeElement)) return
      before.current = []
      drawAgain((count) => count + 1)
    }
    document.addEventListener('visibilitychange', hides)
    return () => document.removeEventListener('visibilitychange', hides)
  }, [])

  const [projectIds, setProjectIds] = useState<string[]>([])
  const projects = data.projects.filter(({ id }) => all.some(({ entry }) => entry.task.workspace.projectId === id))
  const filter: Filter = {
    ...{ one: 'project', many: 'projects', onChoose: setProjectIds },
    options: projects.map((project) => ({ id: project.id, name: project.name, icon: projectIcon(project) })),
    chosen: stillThere(projectIds, projects),
  }
  const shown = all.filter(({ entry }) => lets(filter.chosen, entry.task.workspace.projectId))
  const goes = shown.filter(({ group }) => group === 'goes')
  const waits = shown.filter(({ group }) => group === 'waits')

  const { says, count, sendAll } = useTogether()
  const meant = useMeant('send all')
  /** The task in which the keys are, or were last: none while the pointer is used, which finds its way itself. */
  const keysIn = useRef<string | null>(null)
  const noteKeys = ({ target }: FocusEvent<HTMLElement>) => {
    keysIn.current = target.matches(':focus-visible') ? taskAt(target) : null
  }
  /** Whether nothing has them now, because the button that sent an answer is off, or gone with its card. */
  const lostKeys = (workspaceId: string) => {
    const now = document.activeElement
    return keysIn.current === workspaceId && (!now || now === document.body)
  }
  const putsAway = useSteady((task: Task, at: number) => {
    const { id } = task.workspace
    putAway.current.set(id, at)
    if (keysIn.current === id) toNext(list.current, id)
    else list.current?.focus({ preventScroll: true })
    onPutAway?.(task.chat.id, at)
  })

  const each: PageOfTasks = {
    ...{ state, data, tasks, onOpen, onPutAway: onPutAway && putsAway },
    ...{ onAside, onNote, handOver, lostKeys },
  }
  if (all.length === 0)
    return (
      <Together.Provider value={says}>
        <div ref={list} className={styles.list} tabIndex={-1}>
          <p className={page.empty}>
            Nothing needs you. A task that asks you something, or cannot go on without you, stands here until you have
            dealt with it.
          </p>
        </div>
      </Together.Provider>
    )
  return (
    <Together.Provider value={says}>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: it only sees where the keys are */}
      <div ref={list} className={styles.list} tabIndex={-1} onFocus={noteKeys}>
        {/* In no group, because either can come and go while its list is open and one project after the other is chosen. */}
        {projects.length > 1 && (
          <div className={styles.filter}>
            <FilterButton filter={filter} align="right" />
          </div>
        )}
        {(waits.length > 0 || goes.length === 0) && <Tasks name="Waits for you" all={waits} each={each} />}
        {goes.length > 0 && (
          <Tasks name="Goes on by itself" all={goes} each={each}>
            <GoOnNow state={state} all={goes} />
          </Tasks>
        )}
        <FilteredOut
          filters={[filter]}
          count={openIn(all).length - openIn(shown).length}
          onClear={() => setProjectIds([])}
        />
        {/* Both stand there before they say something, so that who hears the screen hears it. */}
        <p className={styles.over} role="status">
          {openIn(all).length === 0 && 'Nothing needs you any more.'}
        </p>
        <div ref={meant} className={count > 1 ? styles.together : undefined} data-together={count > 1 || undefined}>
          <span className={styles.togetherWords} role="status">
            {count > 1 && `Your answers in ${count} cards are not sent yet`}
          </span>
          {count > 1 && (
            <Button
              title="Sends what you picked in each of them, like Send in the card"
              onClick={() => {
                // The button goes with the last of them: the keys stay on the page.
                list.current?.focus({ preventScroll: true })
                sendAll()
              }}
            >
              Send all
            </Button>
          )}
        </div>
      </div>
    </Together.Provider>
  )
}

/** In which task of the page something is, by its workspace. */
const taskAt = (of: Element) => of.closest<HTMLElement>('[data-needs]')?.dataset.needs ?? null

const tasksIn = (of: HTMLElement | null) => [...(of?.querySelectorAll<HTMLElement>('[data-needs]') ?? [])]

/** Gives the keys to the task after this one, which goes with the button that had them, or else to the one before it. */
function toNext(list: HTMLElement | null, workspaceId: string): void {
  const tasks = tasksIn(list)
  const at = tasks.findIndex((task) => taskAt(task) === workspaceId)
  const next = tasks[at + 1] ?? tasks[at - 1]
  ;(next?.querySelector<HTMLElement>('button') ?? list)?.focus({ preventScroll: true })
}

/** One of the two groups, with its name: its first tasks, and the rest at a press. */
function Tasks({
  name,
  all,
  each,
  children,
}: {
  name: string
  all: readonly Placed[]
  each: PageOfTasks
  /** After the name: what is done with all of them. */
  children?: ReactNode
}) {
  const [whole, setWhole] = useState(false)
  const shown = whole ? all : firstOf(all, MOST)
  const more = openIn(all).length - openIn(shown).length
  const group = useRef<HTMLElement>(null)
  /** The place of the first of the rest, which takes the keys of the button that showed them, because that is gone. */
  const next = useRef<number | null>(null)
  useLayoutEffect(() => {
    if (!whole || next.current === null) return
    tasksIn(group.current)[next.current]?.querySelector<HTMLElement>('button')?.focus({ preventScroll: true })
  }, [whole])
  return (
    <section ref={group} className={styles.group} aria-label={name} tabIndex={-1}>
      <div className={styles.groupHead}>
        <h2 className={styles.groupName}>{name}</h2>
        <span className={styles.count}>{openIn(all).length}</span>
        {children}
      </div>
      {shown.map((one) => (
        <TaskOfPage key={one.entry.task.workspace.id} {...one} {...each} />
      ))}
      {more > 0 && (
        <button
          type="button"
          className={styles.showMore}
          onClick={({ detail }) => {
            // A press of the pointer counts its clicks, one of the keys has none.
            if (detail === 0) next.current = shown.length
            setWhole(true)
          }}
        >
          Show {more} more
        </button>
      )}
    </section>
  )
}

/** Lets the tasks that go on by themselves go on now, each with what its agent recommends. It answers nothing for the user. */
function GoOnNow({ state, all }: { state: EngineState; all: readonly Placed[] }) {
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  // It moves up when a card before it goes, and nobody can take back what goes on then.
  const meant = useMeant('go on')
  const going = openIn(all).flatMap(({ entry: { task } }) => {
    const { goesOn } = stateOf(task.chat)
    return goesOn ? [{ chatId: task.chat.id, turnId: goesOn.turnId }] : []
  })
  if (going.length === 0) return null
  const goOn = async () => {
    setBusy(true)
    setProblem(null)
    const went = await Promise.allSettled(
      going.map(({ chatId, turnId }) => holdsAsks(state.client, chatId)('goOn', turnId)),
    )
    setBusy(false)
    const failed = went.find((one) => one.status === 'rejected')
    if (failed) setProblem(messageOf(failed.reason))
  }
  return (
    <>
      <span ref={meant} className={styles.meant}>
        <button
          type="button"
          className={styles.goOn}
          title="It does not wait for that time. What waits for you keeps waiting."
          disabled={busy}
          onClick={(event) => {
            // The button goes once they all go on: the keys stay at its group.
            event.currentTarget.closest('section')?.focus({ preventScroll: true })
            void goOn()
          }}
        >
          {going.length > 1 ? 'Let all go on now' : 'Go on now'}
        </button>
      </span>
      {problem && (
        <span className={styles.problem} role="alert">
          {problem}
        </span>
      )}
    </>
  )
}
