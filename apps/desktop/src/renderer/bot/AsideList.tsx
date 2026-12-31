import type { BotAside, Decision } from '@vecdo/protocol'
import { type ComponentProps, type ReactNode, useContext, useEffect, useRef, useState } from 'react'
import iconChevronRight from '../assets/icon-chevron-right-12.svg'
import { isPermission } from '../decisions/plan.ts'
import { Confirm } from '../parts/Confirm.tsx'
import { Button, Icon } from '../parts/parts.tsx'
import { useMeant } from '../parts/useMeant.ts'
import { commandOf } from '../task/decisions.ts'
import { Tried } from '../task/Tried.tsx'
import { VecdoLine } from '../task/WakeLine.tsx'
import styles from './AsideList.module.css'
import {
  asideFacts,
  asideItems,
  asideName,
  asideOf,
  asideTitle,
  asideWhy,
  decidedWords,
  firstAside,
  insteadWords,
  SetAside,
} from './aside.ts'
import { useSaying } from './LearnedLine.tsx'

const NONE: ReadonlyMap<string, BotAside> = new Map()

/**
 * In the Decision Box, as the owner chose on 2026-12-24: what was set aside for them while they handed over everything, and
 * are not asked. Nothing of it waits for a press. Each is a line, what matters most first, and on the Board a card, which
 * opens it here. One opens to its whole command and why nobody did it: "Do it" lets its task do exactly that, once, and
 * "Drop" is their no, also to all of them at once. With full permission nothing comes here. `none`: what stands there
 * instead when there is nothing. `step`: the one that they came for, which is open.
 */
export function AsideList({ none, step = null }: { none: ReactNode; step?: string | null }) {
  const here = useContext(SetAside)
  const [all, setAll] = useState(step !== null)
  /** What the user decided here, which stays where it was and says what became of it. */
  const [decided, setDecided] = useState(NONE)
  /** Those that "Drop all" is about, as they stood when it was pressed: nothing that comes later goes with it. */
  const [dropping, setDropping] = useState<readonly string[] | null>(null)
  const [dropped, setDropped] = useState(0)
  const items = here ? asideItems(here.list ?? [], decided, here.decisionOf) : []
  const shown = all ? items : firstAside(items)
  const open = items.filter(({ state }) => state === 'open')
  const waiting = open.length
  if (!here || items.length + dropped === 0) return none
  return (
    <>
      <section className={styles.card} aria-label="Set aside for you">
        <p className={styles.heading}>{waiting > 0 ? `Set aside · ${waiting}` : 'Set aside'}</p>
        <p className={styles.what}>
          {waiting > 0
            ? 'You need not do anything: their tasks went on without it, and what you leave here stays undone. Open one to let its task do exactly that, once, or to drop it.'
            : 'Nothing waits any more.'}
        </p>
        {dropped > 0 && (
          <p className={styles.what} role="status">
            {dropped === 1 ? 'You dropped it. Its task does' : `You dropped ${dropped} of them. Their tasks do`} not do
            that.
          </p>
        )}
        {shown.map(({ aside, state }) => (
          <AsideRow
            key={aside.decisionId}
            aside={aside}
            wanted={aside.decisionId === step}
            folder={here.folderOf(aside.workspaceId)}
            became={decidedWords(state, aside.asks === true, {
              why: here.decisionOf(aside.decisionId)?.aside?.why ?? aside.why,
              ended: here.decisionOf(aside.decisionId)?.aside?.ended,
            })}
            named
            onDecide={() => setDecided((now) => new Map(now).set(aside.decisionId, aside))}
          />
        ))}
        {(shown.length < items.length || waiting > 1) && (
          <div className={styles.ways} data-copy="skip">
            {shown.length < items.length && (
              <button type="button" className={styles.more} data-shows onClick={() => setAll(true)}>
                Show all {waiting}
              </button>
            )}
            {waiting > 1 && (
              <button
                type="button"
                className={styles.more}
                data-shows
                onClick={() => setDropping(open.map(({ aside }) => aside.decisionId))}
              >
                Drop all {waiting}…
              </button>
            )}
          </div>
        )}
      </section>
      {dropping && (
        <DropAll
          ids={dropping}
          drop={here.drop}
          isOpen={(id) => (here.list ?? []).some(({ decisionId }) => decisionId === id)}
          onDropped={(many) => setDropped((now) => now + many)}
          onClose={() => setDropping(null)}
        />
      )}
    </>
  )
}

/**
 * The user's no to all of the list at once, once more before it is one: it is about each of them. `isOpen`: whether one
 * still stands there, because its task may have closed it meanwhile.
 */
function DropAll({
  ids,
  drop,
  isOpen,
  onDropped,
  onClose,
}: {
  ids: readonly string[]
  drop: (id: string) => Promise<unknown>
  isOpen: (id: string) => boolean
  onDropped: (many: number) => void
  onClose: () => void
}) {
  const title = `Drop all ${ids.length} steps?`
  // How it stands now, and not when the dialog was drawn, because one after the other goes.
  const stands = useRef(isOpen)
  stands.current = isOpen
  return (
    <Confirm
      title={title}
      action={`Drop all ${ids.length}`}
      cancel="Keep them"
      enter="cancel"
      says={title}
      onClose={onClose}
      onConfirm={async () => {
        let many = 0
        try {
          for (const id of ids) {
            if (!stands.current(id)) continue
            await drop(id)
            many += 1
          }
        } finally {
          if (many > 0) onDropped(many)
        }
      }}
    >
      <p>
        None of them is done. Each task goes on without its step, and does not ask for the same again until you write in
        its chat. What is dropped stays written down under Decided.
      </p>
    </Confirm>
  )
}

const Chevron = ({ open }: { open: boolean }) => (
  <span className={open ? styles.chevronOpen : styles.chevron}>
    <Icon src={iconChevronRight} size={12} />
  </span>
)

/**
 * One of the list: a line that says which it is, and all of it with its answers after a press. One that was decided only
 * says so. `wanted`: the user came for this one, so it is open, in sight, and has the keys.
 */
function AsideRow({ wanted, ...props }: ComponentProps<typeof AsideWhole> & { wanted: boolean }) {
  const [open, setOpen] = useState(wanted)
  const line = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (!wanted) return
    line.current?.scrollIntoView?.({ block: 'center' })
    line.current?.focus({ preventScroll: true })
  }, [wanted])
  const { aside, became } = props
  if (became) return <AsideWhole {...props} />
  const { name, which } = asideName(aside)
  return (
    <>
      <button ref={line} type="button" className={styles.line} aria-expanded={open} onClick={() => setOpen(!open)}>
        <b>{name}</b>
        <span className={styles.which}>{which}</span>
        <span className={styles.whose}>{aside.name}</span>
        <Chevron open={open} />
      </button>
      {open && <AsideWhole {...props} />}
    </>
  )
}

/** All of one. `became`: it is decided already, and only says so. `named`: with its task, which it opens, under a line
 * that says what it is already. */
function AsideWhole({
  aside,
  folder,
  became = null,
  named = false,
  onDecide,
}: {
  aside: BotAside
  folder: string | null
  became?: string | null
  named?: boolean
  onDecide?: () => void
}) {
  const here = useContext(SetAside)
  const { busy, problem, say } = useSaying()
  const { decisionId, workspaceId, name, project, category, cut } = aside
  const title = asideTitle(aside.title)
  const why = asideWhy(aside)
  const decision = here?.decisionOf(decisionId) ?? null
  const detail = decision?.detail ?? aside.detail
  const facts = asideFacts(aside, decision?.authority)
  // All of it can change while its buttons stay where they are, like why nobody did it once the bot refused it too.
  const meant = useMeant(JSON.stringify([decisionId, title, why, detail, facts, aside.tried]))
  if (!here) return null
  const task = [project, name].filter(Boolean).join(' · ')
  const about = named && (
    <button
      type="button"
      className={styles.task}
      title="Open this task"
      data-copy="skip"
      data-shows
      onClick={() => here.openTask(workspaceId)}
    >
      {task}
    </button>
  )
  if (became)
    return (
      <div ref={meant} className={styles.row} data-decided>
        <p className={styles.words}>
          <b>{title}</b> · {became} {about}
        </p>
      </div>
    )
  // Nobody lets a task do what they could not read to its end.
  const unread = cut === true && !decision
  const decide = (does: (id: string) => Promise<unknown>) => {
    onDecide?.()
    say(() => does(decisionId))
  }
  return (
    <div ref={meant} className={styles.row}>
      <div className={styles.head}>
        <div className={styles.words}>
          {!named && <b>{title}</b>}
          {(about || why) && (
            <p>
              {about}
              {about && why && ' · '}
              {why}
            </p>
          )}
        </div>
        <div className={styles.buttons} data-copy="skip">
          <Button look="ghost" disabled={busy} aria-label={`Drop: ${title}`} onClick={() => decide(here.drop)}>
            Drop
          </Button>
          {!unread && (
            <Button look="secondary" disabled={busy} aria-label={`Do it: ${title}`} onClick={() => decide(here.letDo)}>
              Do it
            </Button>
          )}
        </div>
      </div>
      {detail && (isPermission({ category }) ? <Command detail={detail} folder={folder} /> : <p>{detail}</p>)}
      {aside.tried && <Tried tried={aside.tried} />}
      {unread && <p>Only its beginning is here. Open its task to read all of it and to let it.</p>}
      {facts.map((fact) => (
        <p key={fact}>{fact}</p>
      ))}
      {problem && (
        <p role="alert" className={styles.problem}>
          {problem}
        </p>
      )}
    </div>
  )
}

/** The command, or what a tool is given: the beginning of a long one, and all of it after a press. */
function Command({ detail, folder }: { detail: string; folder: string | null }) {
  const [whole, setWhole] = useState(false)
  const { text, start, cut, lines } = commandOf(detail, folder)
  return (
    <div className={styles.command}>
      <pre className={whole ? styles.whole : styles.code}>{whole || !cut ? text : start}</pre>
      {cut && (
        <button type="button" className={styles.more} data-copy="skip" data-shows onClick={() => setWhole(!whole)}>
          {whole ? 'Show less' : lines > 1 ? `Show all ${lines} lines` : 'Show all of it'}
        </button>
      )}
    </div>
  )
}

/** One that waits on their list, in the chat of its task: a line that says which, and all of it after a press. */
function AsideCard({ aside, folder }: { aside: BotAside; folder: string | null }) {
  const [open, setOpen] = useState(false)
  const { name, which } = asideName(aside)
  return (
    <section className={styles.card} aria-label="Set aside for you">
      <button type="button" className={styles.foldWhole} aria-expanded={open} data-shows onClick={() => setOpen(!open)}>
        <span className={styles.heading}>Set aside for you</span>
        <span className={styles.foldWhich}>{open ? '' : [name, which].filter(Boolean).join(' · ')}</span>
        <Chevron open={open} />
      </button>
      {open && <AsideWhole aside={aside} folder={folder} />}
    </section>
  )
}

/**
 * In the chat of a task, where nobody answered because the user is not asked now: what became of the question, as a quiet
 * line of Vecdo that opens to its command. What still waits on their list they decide here too.
 */
export function InsteadLine({
  question,
  answered,
  at,
  decision,
  folder,
}: {
  question: string
  answered: { instead?: string | undefined; answer: string }
  at: number
  /** `null` until the window has it. */
  decision: Decision | null
  folder: string | null
}) {
  const here = useContext(SetAside)
  const state = decision?.aside?.state ?? null
  const aside = here?.list?.find(({ decisionId }) => decisionId === decision?.id) ?? (decision && asideOf(decision))
  // Each opens by itself: the next one that comes to its place, like in the chat of another task, is folded again.
  if (here && aside && state === 'open') return <AsideCard key={aside.decisionId} aside={aside} folder={folder} />
  const first = decision?.aside?.of ? (here?.decisionOf(decision.aside.of) ?? null) : null
  const permission = decision !== null && isPermission(decision)
  return (
    <VecdoLine
      title={permission ? asideTitle(question) : question}
      words={insteadWords(answered, decision, first) ?? ''}
      at={at}
      more={permission && decision.detail && <Command detail={decision.detail} folder={folder} />}
    />
  )
}
