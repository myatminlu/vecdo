import type { BotAside, BotGoal, BotLeft, Project } from '@vecdo/protocol'
import { useMemo } from 'react'
import iconInbox from '../assets/icon-inbox.svg'
import { FilterButton, FilteredOut } from '../parts/Filter.tsx'
import type { Filter } from '../parts/filtering.ts'
import { Button, Icon, projectIcon } from '../parts/parts.tsx'
import { boxOf } from '../shell/lead.ts'
import { recentProjects, type Task } from '../shell/plan.ts'
import { type SidebarData, useEveryMinute } from '../state/same.ts'
import styles from './BoardPage.module.css'
import { Columns } from './Columns.tsx'
import { type BoardGoal, type BoardView, boardOf, goalsOf, shownBy, viewOf } from './plan.ts'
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
} {
  const kept = useBoardView()
  const known = useMemo(() => goalsOf(goals, tasks, data.chats), [goals, tasks, data.chats])
  const projects = useMemo(() => {
    const own = new Set(tasks.flatMap(({ workspace }) => (workspace.archivedAt === null ? [workspace.projectId] : [])))
    return recentProjects(data.projects.filter(({ id }) => own.has(id)))
  }, [data.projects, tasks])
  const view = viewOf(kept, projects, known)
  return { view, goals: known, filters: filtersOf(view, projects, known) }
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

/**
 * In the bar above the Board: its filters, of which several things can be chosen of each kind, and the way to what is over
 * and not on it, which was decided or done without asking.
 */
export function BoardBar({ onLog, ...board }: BoardData & { onLog: () => void }) {
  const { filters } = useBoard(board)
  return (
    <span className={styles.bar}>
      {filters.map((filter) => (
        <FilterButton key={filter.one} align="right" filter={filter} />
      ))}
      <button
        type="button"
        className={styles.log}
        title="What was decided, and what was done without asking"
        onClick={onLog}
      >
        <Icon src={iconInbox} size={14} />
        Decision Box
      </button>
    </span>
  )
}

/**
 * The Board, as the owner chose on 2026-12-30: every task once, by whose turn it is, so that they see in one place what
 * needs them, what goes on, what waits by itself and what is done. It stands in the place of the Decision Box of the
 * sidebar, whose number is the one of its first column. It only shows: what is asked is answered in the chat of the task,
 * which a press on its card opens.
 */
export function BoardPage({
  aside,
  left,
  taskActions,
  onOpen,
  onOpenStep,
  onPutAway,
  onNew,
  ...board
}: BoardData &
  CardActions & {
    /** The steps that wait for the user's yes, and what Vecdo Bot left to them of what tasks asked. */
    aside?: readonly BotAside[] | undefined
    left?: readonly BotLeft[] | undefined
    /** Starts a conversation, for who has none yet. */
    onNew: () => void
  }) {
  // For words like "2h" and "Goes on at 3:01 pm".
  useEveryMinute()
  const { data, tasks } = board
  const { view, goals, filters } = useBoard(board)
  const cards = useCards(data, { taskActions, onOpen, onOpenStep, onPutAway })
  const shown = boardOf({ tasks, box: boxOf(data, tasks), aside, left, isShown: shownBy(view, goals) })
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
      <Columns
        board={shown}
        view={view}
        onView={setBoardView}
        onPutAway={onPutAway}
        drawCard={(card, marked) => <TaskCard card={card} marked={marked} {...cards.factsOf(card)} />}
      />
      <FilteredOut
        filters={filters}
        count={shown.out}
        what={shown.out === 1 ? 'other task' : 'other tasks'}
        onClear={() => setBoardView({ projects: [], goals: [] })}
      />
      {cards.menu}
    </div>
  )
}
