import type { BotAside, BotGoal, BotLeft, Project } from '@vecdo/protocol'
import { useMemo } from 'react'
import { FilterButton, FilteredOut } from '../parts/Filter.tsx'
import type { Filter } from '../parts/filtering.ts'
import { Button, projectIcon } from '../parts/parts.tsx'
import { type Seen, seenOf, visibilityFilter } from '../shell/hiding.ts'
import { boxOf } from '../shell/lead.ts'
import { recentProjects, type Task } from '../shell/plan.ts'
import { type SidebarData, useEveryMinute } from '../state/same.ts'
import styles from './BoardPage.module.css'
import { Columns } from './Columns.tsx'
import { type BoardGoal, type BoardView, boardOf, type ColumnIs, goalsOf, shownBy, viewOf } from './plan.ts'
import { TaskCard } from './TaskCard.tsx'
import { type CardActions, useCards } from './useCards.tsx'
import { setBoardView, useBoardView } from './view.ts'

/** What the Board reads of the window: the lists of the sidebar, so that the two never disagree. */
export interface BoardData {
  data: SidebarData
  /** Every task, each with its newest chat. */
  tasks: Task[]
  /** The goals of Vecdo Bot, where there is one. */
  goals?: readonly BotGoal[] | undefined
}

const NO_GOALS: readonly BotGoal[] = []

/** What the Board can be filtered by, and how it is seen now. */
function useBoard({ data, tasks, goals = NO_GOALS }: BoardData): {
  view: BoardView
  goals: BoardGoal[]
  filters: Filter[]
  /** The tasks that it is about: all but the hidden ones, or these too while the user asks for them. */
  seen: Seen
} {
  const kept = useBoardView()
  const seen = useMemo(() => seenOf(tasks, kept.visibility), [tasks, kept.visibility])
  const known = useMemo(() => goalsOf(goals, seen.tasks, data.chats), [goals, seen.tasks, data.chats])
  const projects = useMemo(() => {
    const own = new Set(
      seen.tasks.flatMap(({ workspace }) => (workspace.archivedAt === null ? [workspace.projectId] : [])),
    )
    return recentProjects(data.projects.filter(({ id }) => own.has(id)))
  }, [data.projects, seen.tasks])
  const view = viewOf({ ...kept, visibility: seen.visibility }, projects, known)
  const filters = [
    ...filtersOf(view, projects, known),
    ...visibilityFilter(seen, (visibility) => setBoardView({ visibility })),
  ]
  return { view, goals: known, filters, seen }
}

/** Only the kinds of which there is something to choose: with one project and no goal there is no filter. */
function filtersOf(view: BoardView, projects: Project[], goals: BoardGoal[]): Filter[] {
  const all: Filter[] = [
    {
      ...{ one: 'project', many: 'projects', chosen: view.projects },
      options: projects.map((project) => ({ id: project.id, name: project.name, icon: projectIcon(project) })),
      onChoose: (chosen) => setBoardView({ projects: chosen }),
    },
    {
      ...{ one: 'goal', many: 'goals', chosen: view.goals },
      options: goals.map(({ id }) => ({ id, name: id })),
      onChoose: (chosen) => setBoardView({ goals: chosen }),
    },
  ]
  return all.filter(({ options, chosen }) => options.length > 1 || chosen.length > 0)
}

/** In the bar above the Board: its filters, of which several things can be chosen of each kind. */
export function BoardBar(board: BoardData) {
  const { filters } = useBoard(board)
  return (
    <span className={styles.bar}>
      {filters.map((filter) => (
        <FilterButton key={filter.one} align="right" filter={filter} />
      ))}
    </span>
  )
}

/**
 * The Board, as the owner chose on 2026-12-30: every task once, by whose turn it is, so that they see in one place what
 * needs them, what goes on, what waits by itself and what is done. What needs them is the list of the Decision Box, which
 * they see from every chat, so that both have the same tasks and one number. It only shows: what is asked is answered in
 * the chat of the task, which a press on its card opens.
 */
export function BoardPage({
  aside,
  left,
  taskActions,
  onOpen,
  onOpenStep,
  onPutAway,
  onNew,
  covered,
  ...board
}: BoardData &
  CardActions & {
    /** The steps that wait for the user's yes, and what Vecdo Bot left to them of what tasks asked. */
    aside?: readonly BotAside[] | undefined
    left?: readonly BotLeft[] | undefined
    /** Starts a conversation, for who has none yet. */
    onNew: () => void
    /** The columns that the chat of a task lies over. */
    covered?: readonly ColumnIs[] | undefined
  }) {
  // For words like "2h" and "Goes on at 3:01 pm".
  useEveryMinute()
  const { data } = board
  const { view, goals, filters, seen } = useBoard(board)
  const cards = useCards(data, { taskActions, onOpen, onOpenStep, onPutAway })
  const box = boxOf(data, seen.tasks, view.visibility.length > 0)
  const shown = boardOf({ tasks: seen.tasks, box, aside, left, isShown: shownBy(view, goals) })
  if (shown.all === 0 && seen.hidden > 0) {
    return (
      <div className={styles.nothing}>
        <h2 className={styles.nothingTitle}>All tasks are hidden</h2>
        <p className={styles.nothingWords}>
          They stay as they are, and what works goes on. One that needs you comes back here by itself.
        </p>
        <Button look="secondary" onClick={() => setBoardView({ visibility: ['hidden'] })}>
          Show the hidden tasks
        </Button>
      </div>
    )
  }
  if (shown.all === 0) {
    return (
      <div className={styles.nothing}>
        <h2 className={styles.nothingTitle}>No tasks yet</h2>
        <p className={styles.nothingWords}>
          Every task stands here once: what needs you, what an agent works on, what waits by itself, and what is done.
        </p>
        <Button onClick={onNew}>New conversation</Button>
      </div>
    )
  }
  return (
    <div className={styles.board}>
      <div className={styles.shows}>
        <Columns
          board={shown}
          view={view}
          onView={setBoardView}
          onPutAway={onPutAway}
          covered={covered}
          drawCard={(card, marked) => <TaskCard card={card} marked={marked} {...cards.factsOf(card)} />}
        />
        <FilteredOut
          filters={filters}
          count={shown.out}
          what={shown.out === 1 ? 'other task' : 'other tasks'}
          onClear={() => setBoardView({ projects: [], goals: [], visibility: [] })}
        />
      </div>
      {cards.menu}
    </div>
  )
}
