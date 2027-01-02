import type { BotMemory, NoteEntry, NoteLately } from '@vecdo/protocol'
import { withoutTaskLinks } from '@vecdo/protocol'
import iconBot from '../../assets/icon-bot.svg'
import iconPlus from '../../assets/icon-plus-14.svg'
import iconQuote from '../../assets/icon-quote-14.svg'
import iconSquarePen from '../../assets/icon-square-pen.svg'
import iconTrash from '../../assets/icon-trash.svg'
import iconYou from '../../assets/icon-you.svg'
import { Button, Icon } from '../../parts/parts.tsx'
import { useMeant } from '../../parts/useMeant.ts'
import styles from './Memory.module.css'
import { PlanButton } from './MemoryKinds.tsx'
import {
  DID,
  type DidIs,
  didOf,
  differAt,
  type FromIs,
  fromOf,
  fromWords,
  hasKind,
  isTheirs,
  latelyLine,
  pieceAt,
  pieceOf,
  planName,
  type Row,
  rowsOf,
  shortOf,
  timeOf,
  wordsOf,
} from './memory.ts'
import { ADD } from './steps.ts'

const FROM: Record<Exclude<FromIs, 'unknown'>, string> = { user: iconYou, said: iconQuote, bot: iconBot }

/** From whom an entry is: an icon, whose words are its tip. Of what nobody knows any more there is none. */
function FromMark({ entry }: { entry: NoteEntry }) {
  const is = fromOf(entry)
  if (is === 'unknown') return null
  const words = fromWords(entry)
  return (
    <span className={styles.fromMark} role="img" aria-label={words} title={words}>
      <Icon src={FROM[is]} size={14} />
    </span>
  )
}

/** The entries of one kind, each with the way to forget it. Those of the todo list and the plans have lists of their own. */
export function MemoryList({
  memory,
  kind,
  now,
  onOpen,
  onAdd,
  onForget,
}: {
  memory: BotMemory
  kind: string
  now: number
  onOpen: (row: Row) => void
  onAdd: () => void
  onForget: (row: Row) => void
}) {
  const rows = rowsOf(memory, kind)
  // The bot may write one meanwhile, and another one stands under the pointer then.
  const meant = useMeant(rows.map(({ key }) => key).join('\n'))
  const [theirs, others] = [rows.filter(({ entry }) => isTheirs(entry)), rows.filter(({ entry }) => !isTheirs(entry))]
  const apart = kind === 'decided' && theirs.length > 0 && others.length > 0
  const rowOf = (row: Row) => (
    <li key={row.key} className={styles.row} data-stands>
      <button type="button" className={styles.open} data-row={row.key} data-shows onClick={() => onOpen(row)}>
        <span className={styles.what}>{pieceOf(wordsOf(row.entry))}</span>
        <span className={styles.of}>
          {kind !== 'orders' && <FromMark entry={row.entry} />}
          {timeOf(row.entry, now)}
        </span>
      </button>
      <button
        type="button"
        className={styles.forget}
        aria-label={`Forget “${shortOf(row.entry)}”`}
        title="Forget. You can undo it"
        onClick={() => onForget(row)}
      >
        <Icon src={iconTrash} colour="currentColor" />
      </button>
    </li>
  )
  return (
    <div ref={meant}>
      {hasKind(memory, kind) && (
        <button type="button" className={styles.add} data-row={ADD} data-shows onClick={onAdd}>
          <Icon src={iconPlus} size={14} colour="currentColor" />
          {kind === 'orders' ? 'Write an order' : 'Add'}
        </button>
      )}
      {rows.length === 0 && <p className={styles.none}>Nothing yet.</p>}
      {rows.length > 0 && <ul className={styles.rows}>{(apart ? theirs : rows).map(rowOf)}</ul>}
      {apart && (
        <>
          <h3 className={styles.apart}>No words of yours found for these</h3>
          <ul className={styles.rows}>{others.map(rowOf)}</ul>
        </>
      )}
    </div>
  )
}

/** The plans, the one written last first. */
export function MemoryPlans({
  memory,
  now,
  onOpen,
}: {
  memory: BotMemory
  now: number
  onOpen: (name: string) => void
}) {
  if (memory.plans.length === 0) return <p className={styles.none}>Nothing yet.</p>
  return (
    <ul className={styles.rows}>
      {memory.plans.map(({ name, changed }) => (
        <li key={name}>
          <PlanButton {...{ name, changed, now, onOpen }}>
            <span className={styles.name}>{planName(name)}</span>
          </PlanButton>
        </li>
      ))}
    </ul>
  )
}

const DID_ICONS: Record<DidIs, string> = { gone: iconTrash, changed: iconSquarePen, new: iconPlus }

/** What became of the notes in the last 30 days, by the user and by the bot, each with the way to take it back. */
export function MemoryLately({
  memory,
  now,
  onUndo,
}: {
  memory: BotMemory
  now: number
  onUndo: (one: NoteLately) => void
}) {
  const meant = useMeant(memory.lately.map(({ ids }) => ids[0]).join('\n'))
  if (memory.lately.length === 0) return <p className={styles.none}>Nothing changed in the last 30 days.</p>
  return (
    <ul ref={meant} className={styles.rows}>
      {memory.lately.map((one) => {
        const is = didOf(one)
        const was = one.now === null ? null : one.was && withoutTaskLinks(one.was)
        const stands = withoutTaskLinks(one.now ?? one.was ?? '')
        // Of a long one only a piece has room: that in which it is another one.
        const first = was === null ? 0 : differAt(was, stands)
        const words = pieceAt(stands, first)
        return (
          <li key={one.ids.join()} className={styles.late}>
            <span className={styles.icon} role="img" aria-label={DID[is]} title={DID[is]}>
              <Icon src={DID_ICONS[is]} size={is === 'new' ? 14 : 16} />
            </span>
            <span className={styles.lateWords} data-did={is}>
              {was !== null && <del className={styles.struck}>{pieceAt(was, first)}</del>}
              <span>{words}</span>
              <span className={styles.says}>{latelyLine(one, now)}</span>
            </span>
            <Button
              look="ghost"
              aria-label={`Undo: ${DID[is].toLowerCase()} “${shortOf({ words })}”`}
              onClick={() => onUndo(one)}
            >
              Undo
            </Button>
          </li>
        )
      })}
    </ul>
  )
}
