import type { BotMemory, NoteSaid } from '@vecdo/protocol'
import type { ReactNode } from 'react'
import iconChat from '../../assets/icon-chat.svg'
import iconSquarePen from '../../assets/icon-square-pen.svg'
import iconTrash from '../../assets/icon-trash.svg'
import { composing } from '../../composer/MessageEditor.tsx'
import { bridge } from '../../engine.ts'
import { Button, Icon } from '../../parts/parts.tsx'
import { rowTime, timeInWords } from '../../parts/row-time.ts'
import { useMeant } from '../../parts/useMeant.ts'
import { Markdown } from '../../task/Markdown.tsx'
import styles from './Memory.module.css'
import { aboutOf, EXAMPLES, planName, type Row, stampOf, TODO, wordsOf } from './memory.ts'

const MAC = (bridge?.platform ?? 'darwin') === 'darwin'

/** Of a longer one the letters are as large as those of an answer. */
const LONG = 280

/** The two things that can be done with what shows. */
function Acts({ of, onEdit, onForget }: { of: string; onEdit: () => void; onForget: () => void }) {
  // With "The next one" another one comes into the same place.
  const meant = useMeant(of)
  return (
    <div ref={meant} className={styles.acts}>
      <button type="button" className={styles.act} data-keys="edit" data-shows onClick={onEdit}>
        <Icon src={iconSquarePen} colour="currentColor" />
        Edit
      </button>
      <button type="button" className={styles.act} title="You can undo it" onClick={onForget}>
        <Icon src={iconTrash} colour="currentColor" />
        Forget
      </button>
    </div>
  )
}

/** It does not stand there any more as the user saw it: why, and where what became of it is. */
export const Gone = ({ words, onLately }: { words: string; onLately: (() => void) | null }) => (
  <div className={styles.gone} role="status">
    <p className={styles.line}>{words}</p>
    {onLately && (
      <Button look="ghost" onClick={onLately}>
        Changed lately
      </Button>
    )}
  </div>
)

/** One entry: all of its words, when it was noted, and the words of the user that stand behind it. */
export function MemoryOne({
  memory,
  row,
  now,
  gone,
  onEdit,
  onForget,
  onShow,
}: {
  memory: BotMemory
  row: Row
  now: number
  /** In the place of what can be done with it, once it does not stand there any more. */
  gone: ReactNode
  onEdit: () => void
  onForget: () => void
  onShow: (said: NoteSaid) => void
}) {
  const { kind, entry, at, steps } = row
  const words = wordsOf(entry)
  const { head, line } = aboutOf(kind, entry)
  const { said } = entry
  const isStep = kind === TODO && steps === undefined
  return (
    <article className={styles.one}>
      <p className={styles.big} data-long={words.length > LONG || undefined}>
        {words}
      </p>
      <p className={styles.stamp}>{stampOf(kind, entry, now)}</p>
      {isStep && <p className={styles.stamp}>A step of “{memory.todo[at ?? -1]?.goal?.words ?? entry.under}”</p>}
      {steps !== undefined && steps > 0 && (
        <p className={styles.stamp}>{steps === 1 ? 'With one step' : `With ${steps} steps`}</p>
      )}
      {said && (
        <div className={styles.from}>
          <p className={styles.stamp}>
            {head} · {rowTime(said.at, now)}
          </p>
          <blockquote className={styles.quote}>
            {said.text}
            {said.cut && '…'}
          </blockquote>
          <button type="button" className={styles.show} onClick={() => onShow(said)}>
            <Icon src={iconChat} size={14} colour="currentColor" />
            Show it in the chat
          </button>
        </div>
      )}
      {line && <p className={styles.line}>{line}</p>}
      {gone ?? <Acts of={row.key} onEdit={onEdit} onForget={onForget} />}
    </article>
  )
}

/** A whole plan. It is in the words of the bot, so no address in it leads anywhere. */
export function MemoryPlan({
  memory,
  name,
  now,
  gone,
  onEdit,
  onForget,
}: {
  memory: BotMemory
  name: string
  now: number
  gone: ReactNode
  onEdit: () => void
  onForget: () => void
}) {
  const plan = memory.plans.find((one) => one.name === name)
  return (
    <article className={styles.plan}>
      <h2 className={styles.title}>{planName(name)}</h2>
      {plan?.changed && <p className={styles.stamp}>Changed {timeInWords(plan.changed, now)}</p>}
      {plan && <Markdown text={plan.text} plain />}
      {gone ?? <Acts of={name} onEdit={onEdit} onForget={onForget} />}
    </article>
  )
}

/** The longest that the engine takes: of an order, and of all else. */
const MOST = { order: 20_000, other: 60_000 }

/** The field in which the user writes an entry or a whole plan, with Save and the way to leave it as it was. */
export function MemoryWrites({
  memory,
  kind,
  typed,
  isNew,
  isSaving,
  another,
  onType,
  onSave,
  onStop,
}: {
  memory: BotMemory
  /** The id of its kind, or `null` for a plan. */
  kind: string | null
  typed: string
  isNew: boolean
  isSaving: boolean
  /** What they began with is another by now, and what Save does then. */
  another: string | null
  onType: (typed: string) => void
  onSave: () => void
  onStop: () => void
}) {
  const is = memory.kinds.find(({ id }) => id === kind)?.is
  const isOrder = kind === 'orders'
  const isEmpty = typed.trim() === ''
  const save = () => {
    if (!isEmpty && !isSaving) onSave()
  }
  return (
    <div className={styles.writes}>
      {another !== null && <Gone words={another} onLately={null} />}
      <textarea
        className={styles.words}
        data-keys="words"
        data-whole={kind === null || undefined}
        aria-label={kind === null ? 'The plan' : isOrder ? 'Your order' : 'What it remembers'}
        placeholder={isNew && is ? EXAMPLES[is] : undefined}
        maxLength={isOrder ? MOST.order : MOST.other}
        readOnly={isSaving}
        value={typed}
        onChange={({ target }) => onType(target.value)}
        onKeyDown={(event) => {
          if (event.key !== 'Enter' || !(MAC ? event.metaKey : event.ctrlKey) || event.shiftKey || event.altKey) return
          if (composing(event)) return
          event.preventDefault()
          event.stopPropagation()
          if (!event.repeat) save()
        }}
      />
      {isOrder && (
        <p className={styles.line}>
          Vecdo Bot goes by this in every answer. It gives no permission, like for a merge or a release.
        </p>
      )}
      <div className={styles.writesFoot}>
        <Button look="ghost" onClick={onStop}>
          Cancel
        </Button>
        {/* It keeps the keys while it is saved, so only its look says that it does nothing then. */}
        <Button
          disabled={isEmpty}
          aria-disabled={isSaving || undefined}
          title={MAC ? 'Save (⌘↩)' : 'Save (Ctrl+Enter)'}
          onClick={save}
        >
          {isSaving ? 'Saving…' : 'Save'}
        </Button>
      </div>
    </div>
  )
}
