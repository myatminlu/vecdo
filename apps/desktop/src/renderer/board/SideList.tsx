import type { BotAside, BotLeft } from '@vecdo/protocol'
import { memo, type ReactNode, useRef } from 'react'
import { TaskMark } from '../parts/TaskMark.tsx'
import { isAway, isHidden } from '../shell/hiding.ts'
import { boxOf } from '../shell/lead.ts'
import { useEveryMinute } from '../state/same.ts'
import { openInPlace } from '../task/at-end.ts'
import type { BoardData } from './BoardPage.tsx'
import { CardList } from './CardList.tsx'
import { ColumnMark } from './ColumnMark.tsx'
import { Older } from './Folded.tsx'
import { onCardKeys } from './keys.ts'
import { MeaningLine } from './Meaning.tsx'
import { meaningOf, withMarks } from './meanings.ts'
import { BESIDES, type BoardCard, type BoardColumn, type BoardGroup, boardOf, NOTHING_IN, numberOf } from './plan.ts'
import { Arrow, SideHead } from './SideHead.tsx'
import styles from './SideList.module.css'
import { type RowLook, SideRow } from './SideRow.tsx'
import { openGroup, useSideView } from './side-view.ts'
import { TakeOut } from './TakeOut.tsx'
import { type CardActions, useCards } from './useCards.tsx'

/** So many of a group show at first: of what needs the user, whose rows are higher, and of the rest. */
const MOST_NEEDS = 4
const MOST = 6

type DrawRow = (card: BoardCard, look?: RowLook) => ReactNode

/**
 * The Board as a list beside the chat of Vecdo Bot, as the owner chose on 2026-12-30: the same tasks in the same groups with
 * the same numbers, so that nothing of it has to stand in the chat, where it hid what they and the bot say to each other.
 * What needs them is open and first, what goes on now is under it, and the rest is a line with its number. The filters of
 * the Board do not count here: this shows all but what the user hid.
 *
 * It is drawn again only for what it shows, and not for each word that the bot writes beside it.
 */
export const SideList = memo(function SideList({
  data,
  tasks,
  aside,
  left,
  onPutAway,
  ...actions
}: Pick<BoardData, 'data' | 'tasks'> &
  CardActions & {
    /** The steps that wait for the user's yes, and what Vecdo Bot left to them of what tasks asked. */
    aside?: readonly BotAside[] | undefined
    left?: readonly BotLeft[] | undefined
  }) {
  // For words like "2h".
  useEveryMinute()
  const { open } = useSideView()
  const cards = useCards(data, { ...actions, onPutAway })
  const inSight = tasks.filter((task) => !isAway(task))
  const { columns, all } = boardOf({ tasks: inSight, box: boxOf(data, inSight), aside, left })
  const draw: DrawRow = (card, look) => <SideRow card={card} {...look} {...cards.factsOf(card)} />
  if (all === 0) {
    const hidden = tasks.some(isHidden)
    return (
      <div className={styles.nothing}>
        <p className={styles.nothingTitle}>{hidden ? 'All tasks are hidden' : 'No tasks yet'}</p>
        <p className={styles.nothingWords}>
          {hidden
            ? 'One that needs you comes back here by itself.'
            : 'Tell Vecdo Bot what you want, and its tasks stand here.'}
        </p>
      </div>
    )
  }
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: the keys go from one task to another, and each of them is a button
    <div className={styles.list} data-column="all" onKeyDown={onCardKeys}>
      {columns.map((column) => (
        <Part key={column.is} column={column} open={open.includes(column.is)} draw={draw} onPutAway={onPutAway} />
      ))}
      {cards.menu}
    </div>
  )
})

function Part({
  column,
  open,
  draw,
  onPutAway,
}: {
  column: BoardColumn
  open: boolean
  draw: DrawRow
  onPutAway: CardActions['onPutAway']
}) {
  const { is, name, count, groups, older } = column
  const needs = is === 'needs'
  const stopped = groups.find((group) => group.is === 'problem')
  const problems = (stopped && numberOf(stopped)) ?? 0
  const means = meaningOf(column)
  const meaning = means && withMarks(means, (mark) => <TaskMark is={mark} colour="var(--status-done)" says="" />)
  return (
    <section data-part={is} aria-label={name}>
      <SideHead part={is} mark={<ColumnMark column={column} />} name={name} meaning={meaning}>
        <span className={styles.count} data-needs={needs && count > 0 ? '' : undefined}>
          {count}
        </span>
        {/* Its number does not count them, so they would be out of sight. */}
        {!open && problems > 0 && (
          <span className={styles.problems} title={`${problems} stopped by a problem`}>
            <TaskMark is="problem" colour="var(--status-danger)" />
            {problems}
          </span>
        )}
      </SideHead>
      {open && (
        <div className={styles.inside}>
          {count === 0 && <p className={styles.none}>{NOTHING_IN[is]}</p>}
          {count > 0 && meaning && <MeaningLine meaning={meaning} />}
          {needs ? (
            <Needs groups={groups} draw={draw} onPutAway={onPutAway} />
          ) : (
            // Where agents work each row shows it itself, as in the sidebar.
            groups.map((group) => (
              <Group key={group.is} group={group} draw={(card) => draw(card, { marked: is === 'works' })} />
            ))
          )}
          <Older count={older.length}>
            <CardList cards={older} most={MOST} drawCard={(card) => draw(card, { full: needs, marked: true })} />
          </Older>
        </div>
      )}
    </section>
  )
}

/**
 * What needs the user: the first group, for which somebody waits, stands open in a frame, and each of the others is a line
 * that opens in its place, so that the most important is never far down.
 */
function Needs({
  groups,
  draw,
  onPutAway,
}: {
  groups: readonly BoardGroup[]
  draw: DrawRow
  onPutAway: CardActions['onPutAway']
}) {
  const { groups: pressed } = useSideView()
  const first = groups.find(({ is }) => !BESIDES.includes(is))
  return groups.map((group) => (
    <NeedsGroup
      key={group.is}
      {...{ group, draw, onPutAway }}
      first={group === first}
      pressed={pressed[group.is] ?? null}
    />
  ))
}

function NeedsGroup({
  group,
  first,
  pressed,
  draw,
  onPutAway,
}: {
  group: BoardGroup
  /** It is the first one for which somebody waits. */
  first: boolean
  /** Whether the user opened or folded it, and `null` where they did neither. */
  pressed: boolean | null
  draw: DrawRow
  onPutAway: CardActions['onPutAway']
}) {
  const { is, name, mark, tip, cards, older } = group
  const number = numberOf(group)
  // What stood open by itself stays so when another one comes before it: nothing folds while it is read.
  const stood = useRef(first)
  if (first) stood.current = true
  const open = pressed ?? stood.current
  // One alone is its own line, without a second press. All that is asked while its task goes on stands only on its row,
  // so there it is a row always.
  const alone = cards.length === 1 && older.length === 0 && is !== 'asked'
  // The marks that say more than that it needs them, which the part itself has.
  const hasMark = is === 'problem' || is === 'goes'
  if (alone && !open)
    return (
      <div data-is={is}>
        <CardList cards={cards} drawCard={(card) => draw(card, { of: name, marked: hasMark })} />
      </div>
    )
  const head = (
    <>
      {hasMark && <TaskMark is={mark} colour="var(--status-danger)" says="" />}
      <span className={styles.groupName}>{name}</span>
      {number !== null && <span className={styles.groupCount}>{number}</span>}
    </>
  )
  return (
    <section className={open ? styles.frame : styles.folded} data-is={is} aria-label={name ?? undefined}>
      <div className={styles.frameHead}>
        <h4 className={styles.groupHeading}>
          {alone ? (
            <span className={styles.fold} title={tip}>
              {head}
            </span>
          ) : (
            <button
              type="button"
              className={styles.fold}
              aria-expanded={open}
              title={tip}
              onClick={({ currentTarget }) =>
                openInPlace(currentTarget.closest('section'), !open, (next) => openGroup(is, next))
              }
            >
              {head}
              {!open && <span className={styles.newest}>{(cards[0] ?? older[0])?.task.chat.title}</span>}
              <Arrow />
            </button>
          )}
        </h4>
        {open && <TakeOut cards={cards} className={styles.takeOut} onPutAway={onPutAway} />}
      </div>
      {open && (
        <>
          <CardList cards={cards} most={MOST_NEEDS} drawCard={(card) => draw(card, { full: true })} />
          <Older count={older.length}>
            <CardList cards={older} most={MOST} drawCard={(card) => draw(card, { full: true })} />
          </Older>
        </>
      )}
    </section>
  )
}

/** The tasks that work, wait or are done for the same reason, which is said once above them. */
function Group({ group, draw }: { group: BoardGroup; draw: (card: BoardCard) => ReactNode }) {
  const { is, name, says, cards } = group
  const number = numberOf(group)
  return (
    <section data-is={is} aria-label={name ?? undefined}>
      {(name || says) && (
        <h4 className={styles.groupLine}>
          {name && <span className={styles.groupName}>{name}</span>}
          {name && number !== null && <span className={styles.groupCount}>{number}</span>}
          {says && <span className={styles.says}>{says}</span>}
        </h4>
      )}
      <CardList cards={cards} most={MOST} drawCard={draw} />
    </section>
  )
}
