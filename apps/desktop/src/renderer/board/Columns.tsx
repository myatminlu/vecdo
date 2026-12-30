import { type ReactNode, useRef, useState } from 'react'
import iconDisclosure from '../assets/icon-disclosure.svg'
import { StillV } from '../parts/PixelV.tsx'
import { Icon } from '../parts/parts.tsx'
import { TaskMark } from '../parts/TaskMark.tsx'
import type { MarkIs } from '../parts/task-marks.ts'
import styles from './Columns.module.css'
import { onCardKeys } from './keys.ts'
import {
  type Board,
  type BoardCard,
  type BoardColumn,
  type BoardGroup,
  type BoardView,
  COLUMNS,
  type ColumnIs,
} from './plan.ts'
import { TakeOut } from './TakeOut.tsx'
import type { CardActions } from './useCards.tsx'

/** The mark of each column, the one that its tasks have in every other list. */
const MARKS: Record<ColumnIs, MarkIs> = { needs: 'needs', works: 'works', watches: 'watches', done: 'done' }

/** Said where a column has nothing, so that an empty one does not look broken. */
const EMPTY: Record<ColumnIs, string> = {
  needs: 'Nothing needs you now.',
  works: 'No agent works now.',
  watches: 'Nothing waits by itself.',
  done: 'Nothing is done yet.',
}

/** The same while the filters leave tasks out, which may stand there. */
const EMPTY_HERE: Record<ColumnIs, string> = {
  needs: 'Nothing that the filters show needs you.',
  works: 'No agent works on what the filters show.',
  watches: 'Nothing that the filters show waits.',
  done: 'Nothing that the filters show is done.',
}

/** What needs the user outside the filters. What is set aside is not in the number of the column, so it is said apart. */
function outsideWords(beyond: readonly BoardCard[]): string {
  const besides = beyond.filter(({ aside }) => aside).length
  const tasks = beyond.length - besides
  if (tasks === 0) return `${besides} set aside outside the filters`
  return `${tasks} more outside the filters${besides > 0 ? `, and ${besides} set aside` : ''}`
}

/** So many cards of a group show at first, so that one long group does not push the others away. */
const FIRST = 6

/** `marked`: it stands where nothing else says how its task is, so the card shows that itself. */
type DrawCard = (card: BoardCard, marked: boolean) => ReactNode

/**
 * The Board as columns by whose turn it is, as the owner chose on 2026-12-30. It is only the layout: what stands where
 * comes from plan.ts and how a card looks from `drawCard`, so that another layout can take its place without them.
 *
 * Each column scrolls by itself and folds to its name. In a narrow window "Needs you" stays, and one other column stands
 * beside it. Cards are not dragged: where one stands is what Vecdo measured, so moving it would say something that is not so.
 */
export function Columns({
  board,
  view,
  onView,
  onPutAway,
  drawCard,
}: {
  board: Board
  view: Pick<BoardView, 'folded' | 'beside'>
  onView: (change: Partial<BoardView>) => void
  onPutAway: CardActions['onPutAway']
  drawCard: DrawCard
}) {
  const { columns, needs, beyond, out } = board
  const fold = (is: ColumnIs) => {
    const next = view.folded.includes(is) ? view.folded.filter((one) => one !== is) : [...view.folded, is]
    // One always stays open, so the last one that is folded opens the others.
    onView({ folded: next.length < COLUMNS.length ? next : [] })
  }
  const [first, ...others] = columns
  const draw = (column: BoardColumn) => (
    <Column
      key={column.is}
      column={column}
      needs={needs}
      beyond={column.is === 'needs' ? beyond : []}
      empty={(out + beyond.length > 0 ? EMPTY_HERE : EMPTY)[column.is]}
      folded={view.folded.includes(column.is)}
      beside={view.beside === column.is}
      onFold={() => fold(column.is)}
      onPutAway={onPutAway}
      drawCard={drawCard}
    />
  )
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: the keys go from one card to another, and each card is a button
    <div className={styles.columns} onKeyDown={onCardKeys}>
      {first && draw(first)}
      {/* biome-ignore lint/a11y/useSemanticElements: a fieldset is for a form, and these choose what stands beside "Needs you" */}
      <div className={styles.tabs} role="group" aria-label="The column beside “Needs you”">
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

function Column({
  column: { is, name, count, groups, older },
  needs,
  beyond,
  empty,
  folded,
  beside,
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
  onFold: () => void
  onPutAway: CardActions['onPutAway']
  drawCard: DrawCard
}) {
  const problems = groups.find((group) => group.is === 'problem')?.cards.length ?? 0
  const problemsAt = useRef<HTMLElement>(null)
  // With a filter it says how many there are in all, because the sidebar has that number.
  const counted = is === 'needs' && needs > count ? `${count} of ${needs}` : String(count)
  const head = (
    <>
      {/* Only the marks of those that work move. */}
      {is === 'works' ? <StillV size={12} /> : <TaskMark is={MARKS[is]} colour="var(--status-done)" says="" />}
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
              problemsAt.current?.querySelector<HTMLElement>('[data-card]')?.focus({ preventScroll: true })
            }}
          >
            <TaskMark is="problem" colour="var(--status-danger)" says="" />
            {problems}
          </button>
        )}
      </div>
      <div className={styles.list}>
        {groups.length === 0 && older.length === 0 && <p className={styles.empty}>{empty}</p>}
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
        <Folded
          cards={beyond}
          needs
          words={outsideWords(beyond)}
          title="These need you too, in tasks that the filters leave out"
          drawCard={drawCard}
        />
        <Folded
          cards={older}
          words={`${older.length} older than a week`}
          title="Nothing has happened in these for more than a week"
          drawCard={drawCard}
        />
      </div>
    </section>
  )
}

function Group({
  group: { is, name, mark, says, cards },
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
  const [open, setOpen] = useState(false)
  const button = useRef<HTMLButtonElement>(null)
  // What needs the user is never cut, and never is one card alone put behind a press.
  const cut = column !== 'needs' && cards.length > FIRST + 1
  const shown = cut && !open ? cards.slice(0, FIRST) : cards
  return (
    <section ref={ref} className={styles.group} data-is={is} aria-label={name ?? undefined}>
      {(name || says) && (
        <h3 className={styles.groupHead}>
          {/* The mark of the column is not said again. */}
          {name && mark !== MARKS[column] && (
            <span className={styles.groupMark}>
              <TaskMark is={mark} colour="var(--status-running)" says="" />
            </span>
          )}
          {name && <span className={styles.groupName}>{name}</span>}
          {name && cards.length > 1 && <span className={styles.groupCount}>{cards.length}</span>}
          {says && <span className={styles.says}>{says}</span>}
          <TakeOut cards={cards} className={styles.takeOut} onPutAway={onPutAway} />
        </h3>
      )}
      <ul className={styles.cards}>
        {shown.map((card) => (
          // Only Pixel V says who works, by its colour.
          <li key={card.id}>{drawCard(card, is === 'works')}</li>
        ))}
      </ul>
      {cut && (
        <button
          ref={button}
          type="button"
          className={styles.rest}
          aria-expanded={open}
          onClick={() => {
            setOpen(!open)
            // Its place is far above when the list is short again.
            if (open) requestAnimationFrame(() => button.current?.scrollIntoView({ block: 'nearest' }))
          }}
        >
          {open ? 'Show fewer' : `Show ${cards.length - FIRST} more`}
        </button>
      )}
    </section>
  )
}

/** Cards behind one line at the end of a column, which opens in its place. Nothing where there are none. */
function Folded({
  cards,
  needs = false,
  words,
  title,
  drawCard,
}: {
  cards: readonly BoardCard[]
  /** They need the user, so their line has that colour. */
  needs?: boolean
  words: string
  title: string
  drawCard: DrawCard
}) {
  const [open, setOpen] = useState(false)
  if (cards.length === 0) return null
  return (
    <div className={styles.folded}>
      <button
        type="button"
        className={styles.foldedLine}
        data-needs={needs ? '' : undefined}
        aria-expanded={open}
        title={title}
        onClick={() => setOpen(!open)}
      >
        <span className={styles.arrow}>
          <Icon src={iconDisclosure} size={12} colour="currentColor" />
        </span>
        {words}
      </button>
      {open && (
        <div className={styles.group}>
          <ul className={styles.cards}>
            {cards.map((card) => (
              <li key={card.id}>{drawCard(card, true)}</li>
            ))}
          </ul>
        </div>
      )}
    </div>
  )
}
