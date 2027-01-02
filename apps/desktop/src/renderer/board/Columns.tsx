import { type ReactNode, type RefObject, useLayoutEffect, useRef } from 'react'
import { TaskMark } from '../parts/TaskMark.tsx'
import { usePlace } from '../selection/Selection.tsx'
import { CardList } from './CardList.tsx'
import { ColumnMark } from './ColumnMark.tsx'
import styles from './Columns.module.css'
import { Folded, Older } from './Folded.tsx'
import { onCardKeys } from './keys.ts'
import {
  type Board,
  type BoardCard,
  type BoardColumn,
  type BoardGroup,
  type BoardView,
  type ColumnIs,
  MARK_OF,
  NOTHING_IN,
  numberOf,
  withFolded,
} from './plan.ts'
import { TakeOut } from './TakeOut.tsx'
import type { CardActions } from './useCards.tsx'

/** Said where a column has nothing while the filters leave tasks out, which may stand there. */
const NOTHING_HERE: Record<ColumnIs, string> = {
  needs: 'No task that the filters show waits for you.',
  works: 'No agent works on what the filters show.',
  watches: 'Nothing that the filters show waits for something that comes by itself.',
  holds: 'Nothing that the filters show is on hold.',
  done: 'Nothing that the filters show is done.',
}

/** What needs the user outside the filters. What is set aside is not in the number of the column, so it is said apart. */
function outsideWords(beyond: readonly BoardCard[]): string {
  const besides = beyond.filter(({ aside }) => aside).length
  const tasks = beyond.length - besides
  if (tasks === 0) return `${besides} set aside outside the filters`
  return `${tasks} more outside the filters${besides > 0 ? `, and ${besides} set aside` : ''}`
}

const NO_COLUMNS: readonly ColumnIs[] = []

/** So many cards of a group show at first. */
const FIRST = 6

/** `marked`: it stands where nothing else says how its task is, so the card shows that itself. */
type DrawCard = (card: BoardCard, marked: boolean) => ReactNode

/**
 * The Board as columns by whose turn it is, as the owner chose on 2026-12-30. It is only the layout: what stands where
 * comes from plan.ts and how a card looks from `drawCard`, so that another layout can take its place without them.
 *
 * Each column scrolls by itself and folds to its name. In a narrow window "Needs you" stays, and one other column stands
 * beside it. Where Vecdo Bot has its place at their end and they would be too narrow to read, they scroll sideways instead.
 * Cards are not dragged: where one stands is what Vecdo measured, so moving it would say something that is not so.
 */
export function Columns({
  board,
  view,
  onView,
  onPutAway,
  drawCard,
  covered = NO_COLUMNS,
}: {
  board: Board
  view: Pick<BoardView, 'open' | 'beside'>
  onView: (change: Partial<BoardView>) => void
  onPutAway: CardActions['onPutAway']
  drawCard: DrawCard
  /** Those that the chat of a task lies over. They stay as they are, and nothing in them takes the keys. */
  covered?: readonly ColumnIs[]
}) {
  const { columns, needs, beyond, out } = board
  const place = usePlace('board', { beside: true })
  useStartWhile(place.ref, covered.length > 0)
  const [first, ...others] = columns
  const draw = (column: BoardColumn) => (
    <Column
      key={column.is}
      column={column}
      needs={needs}
      beyond={column.is === 'needs' ? beyond : []}
      empty={(out + beyond.length > 0 ? NOTHING_HERE : NOTHING_IN)[column.is]}
      folded={!view.open.includes(column.is)}
      beside={view.beside === column.is}
      covered={covered.includes(column.is)}
      onFold={() => onView({ open: withFolded(view.open, column.is) })}
      onPutAway={onPutAway}
      drawCard={drawCard}
    />
  )
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: the keys go from one card to another, and each card is a button
    <div className={styles.columns} data-covered={covered.length > 0 || undefined} {...place} onKeyDown={onCardKeys}>
      {first && draw(first)}
      {/* biome-ignore lint/a11y/useSemanticElements: a fieldset is for a form, and these choose what stands beside "Needs you" */}
      <div
        className={styles.tabs}
        role="group"
        aria-label="The column beside “Needs you”"
        inert={others.every(({ is }) => covered.includes(is))}
      >
        {others.map(({ is, name, count }) => (
          <button
            key={is}
            type="button"
            className={styles.tab}
            aria-pressed={view.beside === is}
            onClick={() => is !== 'needs' && onView({ beside: is })}
          >
            {name} <span className={styles.count}>{count}</span>
          </button>
        ))}
      </div>
      {others.map(draw)}
    </div>
  )
}

/**
 * While something lies over the columns they are at their start, so that "Needs you" is what stays in sight. Then they are
 * where the user had scrolled them again.
 */
function useStartWhile(box: RefObject<HTMLElement | null>, covered: boolean): void {
  useLayoutEffect(() => {
    const element = box.current
    if (!covered || !element) return
    const before = element.scrollLeft
    element.scrollLeft = 0
    return () => {
      element.scrollLeft = before
    }
  }, [box, covered])
}

function Column({
  column,
  needs,
  beyond,
  empty,
  folded,
  beside,
  covered,
  onFold,
  onPutAway,
  drawCard,
}: {
  column: BoardColumn
  needs: number
  beyond: readonly BoardCard[]
  /** What it says where it has nothing. */
  empty: string
  folded: boolean
  /** In a narrow window it is the one that stands beside "Needs you". */
  beside: boolean
  covered: boolean
  onFold: () => void
  onPutAway: CardActions['onPutAway']
  drawCard: DrawCard
}) {
  const { is, name, count, groups, older } = column
  const stopped = groups.find((group) => group.is === 'problem')
  const problems = (stopped && numberOf(stopped)) ?? 0
  const problemsAt = useRef<HTMLElement>(null)
  const ungrouped = (cards: readonly BoardCard[]) => (
    <div className={styles.group}>
      <CardList cards={cards} drawCard={(card) => drawCard(card, true)} />
    </div>
  )
  // With a filter it says how many there are in all, because the Decision Box has that number.
  const counted = is === 'needs' && needs > count ? `${count} of ${needs}` : String(count)
  const head = (
    <>
      <ColumnMark column={column} />
      <span className={styles.name}>{name}</span>
      <span className={styles.count} data-needs={is === 'needs' && needs > 0 ? '' : undefined}>
        {counted}
      </span>
    </>
  )
  return (
    <section
      className={styles.column}
      data-column={is}
      data-folded={folded ? '' : undefined}
      data-beside={beside ? '' : undefined}
      aria-label={name}
      inert={covered}
    >
      <div className={styles.head}>
        <h2 className={styles.heading}>
          <button
            type="button"
            className={styles.fold}
            aria-expanded={!folded}
            title={folded ? `Open “${name}”` : `Fold “${name}” to its name`}
            onClick={onFold}
          >
            {head}
          </button>
          {/* In a narrow window nothing is folded. */}
          <span className={styles.plain}>{head}</span>
        </h2>
        {problems > 0 && (
          <button
            type="button"
            className={styles.problems}
            title={`${problems} stopped by a problem, under what needs you`}
            aria-label={`${problems} stopped by a problem: go there`}
            onClick={() => {
              problemsAt.current?.scrollIntoView({ block: 'start' })
              // Or the line behind which the older ones stand, where there is no other.
              problemsAt.current?.querySelector<HTMLElement>('[data-card], button')?.focus({ preventScroll: true })
            }}
          >
            <TaskMark is="problem" colour="var(--status-danger)" says="" />
            {problems}
          </button>
        )}
      </div>
      <div className={styles.list}>
        {count === 0 && <p className={styles.empty}>{empty}</p>}
        {groups.map((group) => (
          <Group
            key={group.is}
            group={group}
            column={is}
            ref={group.is === 'problem' ? problemsAt : undefined}
            onPutAway={onPutAway}
            drawCard={drawCard}
          />
        ))}
        {beyond.length > 0 && (
          <Folded needs words={outsideWords(beyond)} title="These need you too, in tasks that the filters leave out">
            {ungrouped(beyond)}
          </Folded>
        )}
        <Older count={older.length}>{ungrouped(older)}</Older>
      </div>
    </section>
  )
}

function Group({
  group,
  column,
  ref,
  onPutAway,
  drawCard,
}: {
  group: BoardGroup
  column: ColumnIs
  ref?: React.Ref<HTMLElement> | undefined
  onPutAway: CardActions['onPutAway']
  drawCard: DrawCard
}) {
  const { is, name, mark, tip, says, cards, older } = group
  const number = numberOf(group)
  return (
    <section ref={ref} className={styles.group} data-is={is} aria-label={name ?? undefined}>
      {(name || says) && (
        <h3 className={styles.groupHead}>
          <span className={styles.groupTitle}>
            {/* The mark of the column is not said again. */}
            {name && mark !== MARK_OF[column] && (
              <span className={styles.groupMark}>
                <TaskMark is={mark} colour="var(--status-running)" says="" />
              </span>
            )}
            {name && (
              <span className={styles.groupName} title={tip}>
                {name}
              </span>
            )}
            {name && number !== null && <span className={styles.groupCount}>{number}</span>}
          </span>
          {says && <span className={styles.says}>{says}</span>}
          <TakeOut cards={cards} className={styles.takeOut} onPutAway={onPutAway} />
        </h3>
      )}
      <CardList
        cards={cards}
        // What needs the user is never cut.
        {...(column === 'needs' ? {} : { most: FIRST })}
        // Only Pixel V says who works, by its colour.
        drawCard={(card) => drawCard(card, is === 'works')}
      />
      <Older count={older.length}>
        <CardList cards={older} drawCard={(card) => drawCard(card, false)} />
      </Older>
    </section>
  )
}
