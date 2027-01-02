import type { EngineClient } from '@vecdo/client'
import type { BotGoal, BotMemory, BotMemoryChanged, NoteSaid, VecdoBot } from '@vecdo/protocol'
import { type KeyboardEvent, useLayoutEffect, useRef, useState } from 'react'
import iconChevronRight from '../../assets/icon-chevron-right-12.svg'
import iconClose from '../../assets/icon-close-12.svg'
import iconSearch from '../../assets/icon-search-14.svg'
import { composing } from '../../composer/MessageEditor.tsx'
import { Button, Icon } from '../../parts/parts.tsx'
import { isSecondHalf } from '../../parts/useMeant.ts'
import { useEveryMinute } from '../../state/same.ts'
import {
  type Asks,
  anotherWords,
  asksFor,
  forgotWords,
  isAnother,
  savedWords,
  textAt,
  UNDONE,
  wordsAt,
} from './changes.ts'
import styles from './Memory.module.css'
import { MemoryFound, MemoryKinds } from './MemoryKinds.tsx'
import { MemoryLately, MemoryList, MemoryPlans } from './MemoryList.tsx'
import { Gone, MemoryOne, MemoryPlan, MemoryWrites } from './MemoryOne.tsx'
import { MemoryTodo } from './MemoryTodo.tsx'
import {
  aboutGoals,
  aboutKind,
  findsIn,
  hasKind,
  kindName,
  LATELY,
  PLANS,
  pieceOf,
  planName,
  type Row,
  rowAt,
  TODO,
  wordsOf,
  writtenAt,
} from './memory.ts'
import {
  type Bar,
  back,
  besides,
  bringsBack,
  type Done,
  edits,
  failed,
  footOf,
  forgot,
  type Keys,
  keepScrolled,
  keepView,
  keptView,
  type Left,
  landed,
  letsGo,
  looksFor,
  opens,
  type Place,
  placeKey,
  restored,
  type Step,
  saved,
  scrolledTo,
  stopsWriting,
  takesKeys,
  turns,
  types,
  undid,
  unfolds,
  type Where,
} from './steps.ts'
import { messageOf, useBotMemory } from './useBotMemory.ts'

/** Gives the keys to a part of the pane, or to what scrolls where that part is not there. */
function giveKeys(pane: HTMLElement | null, keys: Keys): void {
  const part =
    typeof keys === 'string'
      ? pane?.querySelector<HTMLElement>(`[data-keys="${keys}"]`)
      : [...(pane?.querySelectorAll<HTMLElement>('[data-row]') ?? [])].find(({ dataset }) => dataset.row === keys.row)
  if (!part || keys === 'all') {
    // It is as far as they had scrolled it.
    pane?.querySelector<HTMLElement>('[data-keys="all"]')?.focus({ preventScroll: true })
    return
  }
  part.focus()
  if (part instanceof HTMLTextAreaElement) part.setSelectionRange(part.value.length, part.value.length)
}

/** How what shows is called, for who hears the screen, and over a list. */
function nameOf(memory: BotMemory | null, place: Place): string {
  if (place.is === 'kinds' || !memory) return 'Memory'
  if (place.is === 'lately') return 'Changed lately'
  if (place.is === 'plan') return planName(place.name)
  return kindName(memory, place.is === 'one' ? place.row.kind : place.kind)
}

/** What the way back leads to. `null`: this is the first view. */
function backTo(memory: BotMemory | null, place: Place): string | null {
  if (place.is === 'kinds') return null
  if (place.is === 'list' || place.is === 'lately' || !memory) return 'Memory'
  if ('found' in place && place.found) return 'Search'
  return kindName(memory, place.is === 'plan' ? PLANS : place.is === 'one' ? place.row.kind : place.kind)
}

/** Beside the name of a list: how much is in it, and what it is. */
function aboutList(memory: BotMemory, goals: readonly BotGoal[], kind: string): { count: number; about: string } {
  if (kind === TODO) return { count: memory.todo.length, about: aboutGoals(goals).about }
  if (kind === PLANS) return { count: memory.plans.length, about: 'One for each large goal' }
  const its = memory.kinds.find(({ id }) => id === kind)
  return { count: its?.entries.length ?? 0, about: its ? aboutKind(its) : '' }
}

/**
 * What Vecdo Bot remembers, as the owner chose on 2027-01-02 (page "bot-memory", design 1): the kinds, a list, one of it, each
 * a step further, beside its chat and in its settings. All of it can be read, looked through, changed and forgotten there,
 * and each of these taken back. What the bot wrote is only text: no address in it leads anywhere.
 */
export function MemoryPane({
  client,
  bot,
  where,
  up = null,
  onClose,
  onShow,
}: {
  client: EngineClient
  bot: VecdoBot
  where: Where
  /** What stands before its first view, where that is a page of its own. */
  up?: string | null
  /** Leaves it: back to `up`, or with Esc from its first view. */
  onClose?: (() => void) | undefined
  /** Shows the words of the user behind an entry where they stand in the chat. */
  onShow: (said: NoteSaid) => void
}) {
  useEveryMinute()
  const now = Date.now()
  const { memory, problem: unread, readAgain, change } = useBotMemory(client, bot.notes?.rev)
  const { goals } = bot.board
  const [view, setView] = useState(() => keptView(where))
  const { place, find, writes } = view
  const key = placeKey(place)
  const pane = useRef<HTMLElement>(null)
  const scroll = useRef<HTMLElement>(null)
  /** Where the keys go once what they pressed is drawn. */
  const keys = useRef<Keys | null>(null)

  const go = (step: Step) => {
    keys.current = step.keys
    keepView(where, step.view)
    setView(step.view)
  }
  // biome-ignore lint/correctness/useExhaustiveDependencies: each place is as far as it was scrolled when it was left
  useLayoutEffect(() => {
    if (scroll.current) scroll.current.scrollTop = scrolledTo(where, place)
  }, [key])
  /** Whether the keys are in it, also while the window of Vecdo is behind another one. */
  const hasKeys = useRef(false)
  useLayoutEffect(() => {
    // What had them may be gone, like an entry that the bot took out meanwhile, and nobody would hear Esc then.
    const isLost = hasKeys.current && document.activeElement === document.body
    const to = takesKeys(where) ? (writes ? 'words' : 'all') : (keys.current ?? (isLost ? 'all' : null))
    keys.current = null
    if (to !== null) giveKeys(pane.current, to)
  })

  /** One request at a time: who presses twice means it once. */
  const asking = useRef(false)
  const [isAsking, setIsAsking] = useState(false)
  const ask = async (asks: Asks | null, next: (changed: BotMemoryChanged) => Step, bar: Done | null = null) => {
    if (!asks || asking.current) return
    asking.current = true
    setIsAsking(true)
    const step = await change(asks).then(next, (error: unknown) => failed(view, messageOf(error), bar))
    asking.current = false
    setIsAsking(false)
    go(landed(keptView(where), view, step))
  }
  const forget = (from: Place) => {
    if (!memory) return
    const kind = from.is === 'one' ? from.row.kind : PLANS
    void ask(asksFor(memory, from, null), (changed) =>
      forgot(view, from, changed.ids, forgotWords(from), hasKind(changed.memory, kind)),
    )
  }
  const save = () => {
    if (!memory || !writes) return
    const { typed, was } = writes
    const isGone = textAt(memory, place) === null
    // Nothing is new, so nothing is asked for.
    if (typed.trim() === was.trim() && !isAnother(memory, place, was)) return go(stopsWriting(view))
    void ask(asksFor(memory, place, typed), (changed) => {
      const kind = place.is === 'one' ? place.row.kind : place.is === 'new' ? place.kind : null
      const before = place.is === 'one' && !isGone ? place.row : null
      const row = kind === null ? null : writtenAt(changed.memory, kind, typed, before, memory)
      return saved(view, changed.ids, row, savedWords(place))
    })
  }
  const takeBack = (bar: Done) =>
    void ask({ method: 'bot.undoNote', params: { ids: bar.ids } }, () => undid(view, bar), bar)

  /** Where Enter went down last. */
  const entered = useRef<EventTarget | null>(null)
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    const { target } = event
    if (event.key === 'Enter') {
      // While it is held down it is meant for that alone, and a button hears it once: not for the field that came with it.
      if (event.repeat && (target !== entered.current || target instanceof HTMLButtonElement))
        return event.preventDefault()
      entered.current = target
    }
    const isOther = event.metaKey || event.ctrlKey || event.altKey || event.shiftKey
    if (event.key !== 'Escape' || isOther || event.defaultPrevented || composing(event)) return
    const step = writes ? stopsWriting(view) : back(view)
    if (step) go(step)
    else if (onClose) onClose()
    else return
    event.preventDefault()
  }

  const wayBack = backTo(memory, place) ?? up
  const nth = memory && besides(memory, view)
  /** What stands there by now, for who turned to it with the keys still on "The next one". */
  const turnedTo =
    place.is === 'one' ? pieceOf(wordsOf(place.row.entry), [], 200) : place.is === 'plan' ? planName(place.name) : ''
  const list = memory && place.is === 'list' ? aboutList(memory, goals, place.kind) : null
  /** What was read before shows on when it could not be read anew, so that has to be said too. */
  const problem = view.problem ?? (memory && unread)
  const foot = footOf(view)

  return (
    <section
      ref={pane}
      className={styles.memory}
      data-where={where}
      aria-label="Memory"
      onKeyDown={onKeyDown}
      onFocus={() => {
        hasKeys.current = true
      }}
      onBlur={({ target }) => {
        if (document.activeElement !== target) hasKeys.current = false
      }}
    >
      {wayBack !== null && (
        <header className={styles.head}>
          <button
            type="button"
            className={styles.back}
            aria-label={`Back to ${wayBack}`}
            title="Back (Esc)"
            onClick={() => {
              const step = back({ ...view, find: place.is === 'kinds' ? '' : find })
              if (step) go(step)
              else onClose?.()
            }}
          >
            <span className={styles.turned}>
              <Icon src={iconChevronRight} size={12} colour="currentColor" />
            </span>
            <span className={styles.backWords}>{wayBack}</span>
          </button>
          {nth && (
            <>
              <span className={styles.nth} aria-live="polite">
                {nth.at + 1} of {nth.of}
                <span className={styles.unseen}>: {turnedTo}</span>
              </span>
              <button
                type="button"
                className={styles.step}
                aria-label="The one before"
                title="The one before"
                onClick={() => go(turns(view, nth.before))}
              >
                <span className={styles.turned}>
                  <Icon src={iconChevronRight} size={12} colour="currentColor" />
                </span>
              </button>
              <button
                type="button"
                className={styles.step}
                aria-label="The next one"
                title="The next one"
                onClick={() => go(turns(view, nth.next))}
              >
                <Icon src={iconChevronRight} size={12} colour="currentColor" />
              </button>
            </>
          )}
        </header>
      )}
      {place.is === 'kinds' && up !== null && (
        <div className={styles.headline}>
          <h1 className={styles.title}>Memory</h1>
          <span className={styles.says}>What Vecdo Bot keeps for itself, and what you want it to go by</span>
        </div>
      )}
      {(list || place.is === 'lately') && (
        <div className={styles.headline}>
          <h2 className={styles.title}>
            {nameOf(memory, place)}
            {list && <span className={styles.count}>{list.count}</span>}
          </h2>
          <span className={styles.says}>{list ? list.about : 'Kept for 30 days'}</span>
        </div>
      )}
      {place.is === 'kinds' && (
        <div className={styles.findBar}>
          <label className={styles.find}>
            <Icon src={iconSearch} size={14} />
            <input
              type="search"
              className={styles.field}
              data-keys="find"
              aria-label="Search what it remembers"
              placeholder="Search"
              autoComplete="off"
              spellCheck={false}
              value={find}
              onChange={({ target }) => {
                go(looksFor(view, target.value))
                scroll.current?.scrollTo?.(0, 0)
              }}
            />
            {find !== '' && (
              <button
                type="button"
                className={styles.clear}
                aria-label="Clear the search"
                title="Clear (Esc)"
                onClick={() => go({ ...looksFor(view, ''), keys: 'find' })}
              >
                <Icon src={iconClose} size={12} colour="currentColor" />
              </button>
            )}
          </label>
        </div>
      )}
      <section
        key={key}
        ref={scroll}
        className={styles.scroll}
        aria-label={nameOf(memory, place)}
        tabIndex={-1}
        data-keys="all"
        onScroll={({ currentTarget }) => keepScrolled(where, place, currentTarget.scrollTop)}
      >
        <div className={styles.inside}>
          {memory ? inside(memory) : <NotRead problem={unread} onAgain={readAgain} />}
        </div>
      </section>
      <div className={styles.foot}>
        {problem !== null && (
          <p className={styles.problem} role="alert">
            {problem}
          </p>
        )}
        <div role="status">
          {foot && (
            <FootBar
              bar={foot}
              onUndo={takeBack}
              onBring={(left) => go(bringsBack(view, left))}
              onLetGo={() => go(letsGo(view))}
            />
          )}
        </div>
      </div>
    </section>
  )

  function inside(memory: BotMemory) {
    const isGone = isAnother(memory, place, writes?.was ?? null)
    const gone = isGone ? (
      <Gone words={anotherWords(memory, place, false)} onLately={() => go(opens(view, { is: 'lately' }))} />
    ) : null
    const openRow = (row: Row) => go(opens(view, { is: 'one', row }))
    if (place.is === 'new' || (writes && (place.is === 'one' || place.is === 'plan')))
      return (
        <MemoryWrites
          memory={memory}
          kind={place.is === 'plan' ? null : place.is === 'new' ? place.kind : place.row.kind}
          typed={writes?.typed ?? ''}
          isNew={place.is === 'new'}
          isSaving={isAsking}
          another={isGone ? anotherWords(memory, place, true) : null}
          onType={(typed) => go(types(view, typed))}
          onSave={save}
          onStop={() => go(stopsWriting(view))}
        />
      )
    switch (place.is) {
      case 'kinds':
        return findsIn(find).length > 0 ? (
          <MemoryFound
            {...{ memory, find, now }}
            onRow={(row) => go(opens(view, { is: 'one', row, found: true }))}
            onPlan={(name) => go(opens(view, { is: 'plan', name, found: true }))}
          />
        ) : (
          <MemoryKinds
            {...{ memory, goals }}
            onOpen={(id) => go(opens(view, id === LATELY ? { is: 'lately' } : { is: 'list', kind: id }))}
          />
        )
      case 'list':
        if (place.kind === TODO)
          return (
            <MemoryTodo
              {...{ memory, goals, now, unfolded: view.unfolded }}
              onUnfold={(goal, open) => go(unfolds(view, goal, open))}
              onOpen={openRow}
            />
          )
        if (place.kind === PLANS)
          return <MemoryPlans {...{ memory, now }} onOpen={(name) => go(opens(view, { is: 'plan', name }))} />
        return (
          <MemoryList
            {...{ memory, kind: place.kind, now }}
            onOpen={openRow}
            onAdd={() => {
              const under = memory.kinds.find(({ id }) => id === place.kind)?.under ?? ''
              go(opens(view, { is: 'new', kind: place.kind, under }))
            }}
            onForget={(row) => forget({ is: 'one', row })}
          />
        )
      case 'one':
        return (
          <MemoryOne
            // As it stands there now, like the time that it got meanwhile.
            row={rowAt(memory, place.row) ?? place.row}
            {...{ memory, now, gone, onShow }}
            onEdit={() => go(edits(view, wordsAt(memory, place)))}
            onForget={() => forget(place)}
          />
        )
      case 'plan':
        return (
          <MemoryPlan
            {...{ memory, name: place.name, now, gone }}
            onEdit={() => go(edits(view, wordsAt(memory, place)))}
            onForget={() => forget(place)}
          />
        )
      case 'lately':
        return (
          <MemoryLately
            {...{ memory, now }}
            onUndo={({ ids }) =>
              void ask({ method: 'bot.undoNote', params: { ids } }, (changed) => restored(view, changed.ids, UNDONE))
            }
          />
        )
    }
  }
}

/** Nothing of it is there yet, or it could not be read. */
const NotRead = ({ problem, onAgain }: { problem: string | null; onAgain: () => void }) =>
  problem === null ? (
    <p className={styles.none}>Reading…</p>
  ) : (
    <div className={styles.one}>
      <p className={styles.problem} role="alert">
        {problem}
      </p>
      <div className={styles.acts}>
        <Button look="secondary" onClick={onAgain}>
          Try again
        </Button>
      </div>
    </div>
  )

/** What was just done, or not saved, with the way back from that. */
const FootBar = ({
  bar,
  onUndo,
  onBring,
  onLetGo,
}: {
  bar: Bar
  onUndo: (bar: Done) => void
  onBring: (bar: Left) => void
  onLetGo: () => void
}) => (
  <div className={styles.bar}>
    <span className={styles.barWords}>{bar.is === 'done' ? bar.words : 'What you wrote is not saved.'}</span>
    <Button
      look="secondary"
      data-keys="bar"
      onClick={(event) => {
        if (isSecondHalf(event)) return
        if (bar.is === 'done') onUndo(bar)
        else onBring(bar)
      }}
    >
      {bar.is === 'done' ? 'Undo' : 'Bring it back'}
    </Button>
    {bar.is === 'typed' && (
      <button
        type="button"
        className={styles.clear}
        aria-label="Let it go"
        title="Let it go"
        onClick={(event) => {
          if (!isSecondHalf(event)) onLetGo()
        }}
      >
        <Icon src={iconClose} size={12} colour="currentColor" />
      </button>
    )}
  </div>
)
