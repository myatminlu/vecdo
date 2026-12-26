import type { BotAside, BotLeft, Decision } from '@vecdo/protocol'
import { type ComponentProps, type ReactNode, useContext, useState } from 'react'
import iconChevronRight from '../assets/icon-chevron-right-12.svg'
import { isPermission } from '../decisions/plan.ts'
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
 * At the end of the chat of Vecdo Bot, as the owner chose on 2026-12-24, and in the Decision Box: what was set aside for
 * them while they handed over everything, and are not asked. Nothing of it waits for a press, so in the chat it is one
 * line, as the owner asked on 2026-12-26, and opened a line for each, what matters most first. One opens to its whole
 * command and why nobody did it: "Do it" lets its task do exactly that, once, and "Drop" is their no. With full
 * permission nothing comes here. `onDecide`: the user decided one here, whose words then stand here also when nothing
 * waits any more. `none`: what stands there instead when there is nothing, on a page of its own, where the list is open.
 */
export function AsideList({ onDecide, none }: { onDecide?: () => void; none?: ReactNode }) {
  const here = useContext(SetAside)
  const [all, setAll] = useState(false)
  const [opened, setOpened] = useState(false)
  /** What the user decided here, which stays where it was and says what became of it. */
  const [decided, setDecided] = useState(NONE)
  const items = here ? asideItems(here.list ?? [], decided, here.decisionOf) : []
  const left = here?.left ?? []
  const shown = all ? items : firstAside(items)
  const waiting = items.filter(({ state }) => state === 'open').length
  if (!here || items.length + left.length === 0) return none ?? null
  const open = Boolean(none) || opened
  // With full permission what tasks ask is only told: nothing of it waits for a press.
  const asking = left.filter(({ told }) => !told).length
  const count = waiting + asking
  const onlyTold = items.length + asking === 0
  const heading = onlyTold ? `Open questions · ${left.length}` : count > 0 ? `Set aside · ${count}` : 'Set aside'
  return (
    <div className={none ? undefined : styles.end}>
      <section className={styles.card} aria-label={onlyTold ? 'Open questions' : 'Set aside for you'}>
        {none ? (
          <p className={styles.heading}>{heading}</p>
        ) : (
          <button type="button" className={styles.fold} aria-expanded={open} onClick={() => setOpened(!opened)}>
            <span className={styles.heading}>{heading}</span>
            <Chevron open={open} />
          </button>
        )}
        <p className={styles.what}>
          {waiting > 0
            ? 'You need not do anything: their tasks went on without it, and what you leave here stays undone. Open one to let its task do exactly that, once, or to drop it.'
            : asking > 0
              ? 'Tasks asked this at the end of an answer, and went on with the rest.'
              : onlyTold
                ? 'Tasks asked this and went on with the rest. Nothing waits for a press: write here what you want, and Vecdo Bot tells the task.'
                : 'Nothing waits any more.'}
        </p>
        {(open ? shown : []).map(({ aside, state }) => (
          <AsideRow
            key={aside.decisionId}
            aside={aside}
            folder={here.folderOf(aside.workspaceId)}
            became={decidedWords(state, aside.asks === true)}
            named
            onDecide={() => {
              setDecided((now) => new Map(now).set(aside.decisionId, aside))
              onDecide?.()
            }}
          />
        ))}
        {open && shown.length < items.length && (
          <button type="button" className={styles.more} onClick={() => setAll(true)}>
            Show all {waiting}
          </button>
        )}
        {open && left.map((one) => <LeftRow key={one.chatId} left={one} />)}
      </section>
    </div>
  )
}

/**
 * What a task asks at the end of its answer, which Vecdo Bot left to the user. They answer it in the chat of the task, in
 * their own words or on its card: nothing here is a yes to anything. `told`: with full permission it has no button, and
 * what they write to Vecdo Bot answers it.
 */
function LeftRow({ left: { workspaceId, chatId, name, project, asks, at, told } }: { left: BotLeft }) {
  const here = useContext(SetAside)
  const { busy, problem, say } = useSaying()
  const meant = useMeant(JSON.stringify([chatId, asks]))
  if (!here) return null
  const task = [project, name].filter(Boolean).join(' · ')
  return (
    <div ref={meant} className={styles.row}>
      <div className={styles.head}>
        <div className={styles.words}>
          <p>
            <button
              type="button"
              className={styles.task}
              title="Open this task"
              data-copy="skip"
              data-shows
              onClick={() => here.openTask(workspaceId)}
            >
              {task}
            </button>{' '}
            {told ? (
              'asked'
            ) : (
              <>
                asks you{' '}
                {asks.length === 1
                  ? 'something that Vecdo Bot left to you'
                  : `${asks.length} things that Vecdo Bot left to you`}
              </>
            )}
          </p>
        </div>
        {!told && (
          <div className={styles.buttons} data-copy="skip">
            <Button
              look="ghost"
              disabled={busy}
              aria-label={`Drop: ${name}`}
              onClick={() => say(async () => here.dropLeft?.({ chatId, at }))}
            >
              Drop
            </Button>
            <Button
              look="secondary"
              aria-label={`Answer: ${name}`}
              data-shows
              onClick={() => here.openTask(workspaceId)}
            >
              Answer
            </Button>
          </div>
        )}
      </div>
      {asks.map(({ text, options, recommended }) => (
        <div key={text} className={styles.words}>
          <b>{text}</b>
          {options.length > 0 && (
            <p>{options.map((one) => (one === recommended ? `${one} (recommended)` : one)).join(' · ')}</p>
          )}
        </div>
      ))}
      {problem && (
        <p role="alert" className={styles.problem}>
          {problem}
        </p>
      )}
    </div>
  )
}

const Chevron = ({ open }: { open: boolean }) => (
  <span className={open ? styles.chevronOpen : styles.chevron}>
    <Icon src={iconChevronRight} size={12} />
  </span>
)

/**
 * One of the list: a line that says which it is, and all of it with its answers after a press. One that was decided only
 * says so.
 */
function AsideRow(props: ComponentProps<typeof AsideWhole>) {
  const [open, setOpen] = useState(false)
  const { aside, became } = props
  if (became) return <AsideWhole {...props} />
  const { name, which } = asideName(aside)
  return (
    <>
      <button type="button" className={styles.line} aria-expanded={open} onClick={() => setOpen(!open)}>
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
  if (here && aside && state === 'open')
    return (
      <section className={styles.card} aria-label="Set aside for you">
        <p className={styles.heading}>Set aside for you</p>
        <AsideWhole aside={aside} folder={folder} />
      </section>
    )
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
