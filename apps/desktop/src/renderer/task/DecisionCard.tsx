import { type DeciderRun, type Decision, FULL_ACCESS, PERMISSION, type TrashItem, trashOnly } from '@vecdo/protocol'
import {
  type ComponentProps,
  type KeyboardEvent,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'
import iconArrowUp from '../assets/icon-arrow-up.svg'
import iconChevronDown from '../assets/icon-chevron-down.svg'
import iconChevronRight from '../assets/icon-chevron-right-12.svg'
import iconChevronUp from '../assets/icon-chevron-up-14.svg'
import iconNext from '../assets/icon-next.svg'
import iconPrevious from '../assets/icon-previous.svg'
import iconShield from '../assets/icon-shield.svg'
import { BotMark } from '../bot/BotMark.tsx'
import { BotSays } from '../bot/BotSays.tsx'
import { BotSuggestion, BotTag } from '../bot/BotSuggestion.tsx'
import { BOT_LOOKS, botLooks } from '../bot/plan.ts'
import { composing } from '../composer/MessageEditor.tsx'
import { DeciderAdvice } from '../decider/DeciderAnswer.tsx'
import { adviceOfRun, type DeciderAdviceInfo } from '../decider/plan.ts'
import { bridge } from '../engine.ts'
import type { MenuRow } from '../parts/Menu.tsx'
import { Button, CheckBox, Icon } from '../parts/parts.tsx'
import { withTasks } from '../parts/TaskLink.tsx'
import { useMeant } from '../parts/useMeant.ts'
import { Viewer } from '../parts/Viewer.tsx'
import { PermissionHere } from '../permission/FullPermission.tsx'
import { shortPath } from '../settings/plan.ts'
import { formatBytes } from '../settings/storage.ts'
import { keysOf } from '../shell/shortcuts.ts'
import { onMac, theTrash } from '../where.ts'
import { answerOnce, useAnswering } from './answering.ts'
import { copySelection } from './copying.ts'
import styles from './DecisionCard.module.css'
import {
  answerOf,
  CONSEQUENCES,
  commandOf,
  deciderOptions,
  firstLineOf,
  lookOf,
  otherAnswers,
  ownAnswerHint,
  pickedNote,
  SCOPES,
  scopeNote,
  startingScope,
  unansweredNote,
} from './decisions.ts'
import { useFileViewer } from './file-preview.ts'
import { cardDraft, escapeFolds, focusAfter, forgetCardDraft, keepCardDraft, keptNote } from './fold.ts'
import { PageRow } from './PageRow.tsx'
import type { Locator } from './paths.ts'
import { LazyPicture, type Read, ShownFiles, useOrigins } from './ShownFiles.tsx'
import { alsoShown, choicePictures, type PageBeside, type Shown, type ShownPage } from './shown.ts'
import { Tried } from './Tried.tsx'
import { useReady } from './together.ts'
import { elapsed } from './transcript.ts'

/** The other decisions that wait, which the card goes through one at a time. */
interface Pager {
  position: number
  count: number
  onMove: (step: 1 | -1) => void
}

/**
 * Decision of the design, as the owner chose on 2026-12-08: one request from one agent, in place of the composer. It
 * says first what the agent wants to do, in its own words, what kind of decision it is and what it can bring about, with
 * the command folded under it. The user can always answer in their own words, in the field at its end.
 */
export function DecisionCard({
  decision,
  account,
  task,
  position,
  count,
  onMove,
  onAnswer: answerIt,
  folder = null,
  decider = null,
  folded = false,
  onFold = () => {},
  onStop = null,
  shown = [],
  page = null,
  onPage = null,
  read,
  locator = null,
  onOpenTask = null,
  handOver = null,
}: {
  decision: Decision
  /** What the Decider thinks of it, when it is turned on: that it thinks, or its advice. */
  decider?: DeciderRun | DeciderAdviceInfo | null
  /** The folder of the task, which the command shows without. */
  folder?: string | null
  /** The name of the account that asks. */
  account: string
  /** The title of its task. */
  task: string
  position: number
  count: number
  onMove: (step: 1 | -1) => void
  /** Sends an answer, and says whether it went. */
  onAnswer: (answer: string) => Promise<boolean>
  /** Folded while the user reads, to a line with the question. What was picked or typed in it stays. */
  folded?: boolean
  onFold?: (folded: boolean) => void
  /** Stops the turn that still runs while the decision waits, from the folded line, which is all there is then. */
  onStop?: (() => void) | null
  /**
   * What was shown for the question, like screenshots of designs, as the owner chose on 2026-12-10, so that the user
   * decides on them in the card, also in the main chat.
   */
  shown?: readonly Shown[]
  /** The page that was shown for it, like mock-ups to choose from, and what previews it beside the chat. */
  page?: PageBeside | null
  onPage?: ((page: ShownPage) => void) | null
  read?: Read | undefined
  /** Where the originals of its pictures are: of the task that asked. */
  locator?: Locator | null
  /** Opens the task that asks, where the card shows questions of several. */
  onOpenTask?: (() => void) | null
  /** "Hand to Vecdo Bot" of the task that asks, or "Take back from Vecdo Bot", as in its menu. */
  handOver?: MenuRow | null
}) {
  const look = lookOf(decision)
  const permission = look === 'scoped' || look === 'once'
  const offered = SCOPES.filter((scope) => decision.options.some((option) => option.label === scope.answer))
  // What was picked, chosen and typed stays while the decision waits, also when the card is drawn again.
  const [scope, setScope] = useState<string>(() => cardDraft(decision.id).scope ?? startingScope(decision))
  const [picked, setPicked] = useState<readonly string[]>(() => cardDraft(decision.id).picked)
  const [whole, setWhole] = useState(false)
  const [words, setWords] = useState(() => cardDraft(decision.id).words)
  const starting = startingScope(decision)
  const isTrash = decision.trash !== null
  useEffect(() => {
    // A move to the Trash keeps its own, in its card.
    if (isTrash) return
    keepCardDraft(decision.id, scope === starting ? { picked, words } : { picked, words, scope })
  }, [decision.id, isTrash, starting, picked, words, scope])
  const { answer: sending, late } = useAnswering(decision.id)
  const onAnswer = (answer: string) => sendOnce(decision.id, answer, answerIt)
  const command = decision.detail === null ? null : commandOf(decision.detail, folder)
  // What the agent says the command does comes first; the command opens under it. A sign-in says what it is for.
  const about = permission || look === 'signIn' ? decision.about : null
  const [open, setOpen] = useState(about === null)
  // What Vecdo keeps first, Undo puts back: then the card does not say that it cannot. The exact words of the engine
  // stay, where those of the category would be wrong, like what deleting a worktree takes away.
  const keptFirst = decision.backup?.kept === true
  const consequence = permission
    ? (decision.consequence ?? (keptFirst ? undefined : CONSEQUENCES[decision.category]))
    : undefined
  const here = useContext(PermissionHere)
  const unanswered = unansweredNote(decision, {
    ...{ minutes: here?.settings?.answerAfter, full: here?.isOn(decision.chatId) === true },
  })
  const note =
    look === 'question'
      ? decision.options.length > 0
        ? pickedNote(decision, picked, words, unanswered)
        : unanswered
      : look === 'spend'
        ? 'Nothing more is spent before you answer.'
        : look === 'once'
          ? decision.category === 'guard'
            ? null
            : keptFirst
              ? 'Asked every time.'
              : 'Asked every time, because it can lose data.'
          : scopeNote(decision, scope)

  // Choices with pictures, which the agent gave with ask_user: each picture on its choice, the rest beside them.
  const withPictures = look === 'question' && decision.options.some(({ picture }) => picture)
  const advice = decider ? ('mode' in decider ? adviceOfRun(decider) : decider) : null
  const leaning = deciderOptions(decision, advice)
  // What Vecdo Bot would answer, for a question of a task that it leads. It answers nothing, and nothing is picked.
  const suggestion = look === 'question' ? (decision.suggestion ?? null) : null
  const suggests = (label: string) => suggestion?.answer === label

  // A click only picks, as the owner chose on 2026-12-17: nothing goes before Send, so that a click by mistake, or one
  // while the user still thinks, costs nothing. The buttons of a permission name what they do, and do it at once.
  const picks = look === 'question' && decision.options.length > 0
  const choose = (label: string) => {
    if (sending !== null) return
    if (!decision.multiple) return setPicked([label])
    const next = picked.includes(label) ? picked.filter((other) => other !== label) : [...picked, label]
    // In the order of the question, however they were clicked.
    setPicked(decision.options.flatMap((option) => (next.includes(option.label) ? [option.label] : [])))
  }
  const ready = answerOf(picked, words)
  const sendPicked = () => {
    if (ready !== null) void onAnswer(ready)
  }
  // On a page with the cards of other tasks, one press sends this answer with theirs. Only what was picked, because words
  // alone may not be finished, and never a permission, each of which takes a press of its own.
  useReady(decision.id, picks && picked.length > 0 && sending === null ? sendPicked : null)

  const pager = count > 1 ? { position, count, onMove } : null
  if (decision.trash) {
    return (
      <TrashCard
        decision={decision}
        items={decision.trash}
        account={account}
        task={task}
        pager={pager}
        onAnswer={onAnswer}
        folded={folded}
        onFold={onFold}
        onStop={onStop}
        onOpenTask={onOpenTask}
      />
    )
  }

  return (
    <Card
      decision={decision}
      title={about ?? decision.title}
      account={account}
      task={task}
      pager={pager}
      folded={folded}
      onFold={onFold}
      onStop={onStop}
      onOpenTask={onOpenTask}
      kept={keptNote(picked.length, words)}
      onSend={picks ? sendPicked : null}
    >
      {about && <span className={styles.kind}>{decision.title}</span>}
      <p className={styles.title}>{about ?? decision.title}</p>
      {consequence && <p className={styles.consequence}>{consequence}</p>}
      {decision.backup && (
        // Whether Undo will put it back, as the engine found it: it makes and proves the backup itself.
        <p className={styles.consequence}>
          <b className={styles.backup}>{decision.backup.kept ? 'Vecdo keeps it first.' : 'No backup.'}</b>{' '}
          {decision.backup.text}
        </p>
      )}
      {decision.also.length > 0 && (
        // One answer for the whole line: the question is about the most severe of what it does.
        <p className={styles.consequence}>Also in this command: {alsoInWords(decision)}</p>
      )}
      {decision.tried && <Tried tried={decision.tried} />}
      {decider && <DeciderAdvice run={decider} />}
      {suggestion && <BotSuggestion suggestion={suggestion} />}
      <BotSays decision={decision} />

      {look === 'question' || look === 'spend' || look === 'signIn'
        ? decision.detail && <p className={styles.explanation}>{withTasks(decision.detail)}</p>
        : command &&
          (open ? (
            <div className={styles.commandBox}>
              <pre className={whole ? styles.commandWhole : styles.command}>
                {whole || !command.cut ? command.text : command.start}
              </pre>
              {(command.cut || about) && (
                <span className={styles.commandLinks} data-copy="skip">
                  {command.cut && (
                    <button type="button" className={styles.more} data-shows onClick={() => setWhole(!whole)}>
                      {whole ? 'Show less' : `Show all ${command.lines} lines`}
                    </button>
                  )}
                  {about && (
                    <button type="button" className={styles.more} data-shows onClick={() => setOpen(false)}>
                      Hide the command
                    </button>
                  )}
                </span>
              )}
            </div>
          ) : (
            <button type="button" className={styles.folded} data-shows onClick={() => setOpen(true)}>
              <Icon src={iconChevronRight} size={12} />
              <span>Command</span>
              <code className={styles.foldedCommand}>{firstLineOf(command.text)}</code>
            </button>
          ))}

      {look === 'signIn' && (
        <div className={styles.choices} data-copy="skip">
          {decision.options.map((option, index) => (
            <AnswerButton
              key={option.label}
              look={index === 0 ? 'primary' : 'secondary'}
              answer={option.label}
              sending={sending}
              onAnswer={onAnswer}
            >
              {option.label}
            </AnswerButton>
          ))}
        </div>
      )}

      {/* A question shows what was shown for it; a permission does not. */}
      {look === 'question' && page && <PageRow beside={page} onPage={onPage ?? null} />}
      {look === 'question' &&
        (withPictures ? (
          <PictureChoices
            decision={decision}
            picked={picked}
            leaning={leaning}
            suggests={suggests}
            read={read}
            locator={locator}
            onChoose={(label) => choose(label)}
          />
        ) : (
          <ShownFiles files={shown} read={read} locator={locator} label="Shown for this question" />
        ))}

      {picks && !withPictures && (
        // What the user can choose is part of the question: copied, its options are points.
        // biome-ignore lint/a11y/noStaticElementInteractions lint/a11y/useAriaPropsSupportedByRole: it has a role, of two
        <div
          className={styles.rows}
          data-copy="list"
          role={decision.multiple ? 'group' : 'radiogroup'}
          aria-label={decision.title}
          onKeyDown={decision.multiple || sending !== null ? undefined : (event) => pickByArrow(event, setPicked)}
        >
          {decision.options.map((option, index) => {
            const on = picked.includes(option.label)
            return (
              // biome-ignore lint/a11y/useAriaPropsSupportedByRole: a radio button or a check box, both of which are checked
              <button
                key={option.label}
                type="button"
                className={styles.choice}
                role={decision.multiple ? 'checkbox' : 'radio'}
                aria-checked={on}
                // One stop for Tab, like every group of radio buttons: the arrows go through the others.
                tabIndex={decision.multiple || on || (picked.length === 0 && index === 0) ? 0 : -1}
                data-label={option.label}
                data-leaning={leaning.has(option.label) ? 'true' : undefined}
                data-copy-text={option.label}
                onClick={() => choose(option.label)}
              >
                <span className={decision.multiple ? styles.tick : styles.radio} aria-hidden />
                <span className={styles.choiceText}>
                  <span className={styles.choiceLabel}>
                    {option.label}
                    {leaning.has(option.label) && <span className={styles.deciderTag}>◆ Decider</span>}
                    {suggests(option.label) && <BotTag />}
                  </span>
                  {option.description && <span className={styles.choiceMeans}>{option.description}</span>}
                </span>
              </button>
            )
          })}
        </div>
      )}
      {withPictures && (
        <ShownFiles files={alsoShown(shown, decision.options)} read={read} locator={locator} label="Also shown" />
      )}

      {picks && (
        <OwnAnswer
          hint={ownAnswerHint(decision)}
          words={words}
          onWords={setWords}
          sending={sending !== null}
          onAnswer={onAnswer}
          onEnter={sendPicked}
        />
      )}

      {(permission || look === 'spend' || note || handOver || late) && (
        <Footer
          note={late ? SENDING : note}
          status={picks || sending !== null}
          bot={
            handOver && (
              <Button look="ghost" title={handOver.title} onClick={() => handOver.onPick?.()}>
                <span className={styles.hand}>
                  <BotMark />
                  {handOver.name}
                </span>
              </Button>
            )
          }
          lead={
            look === 'scoped' && (
              <label className={styles.scope}>
                <span className={styles.scopeLabel}>{offered.find((choice) => choice.answer === scope)?.label}</span>
                <Icon src={iconChevronDown} size={12} />
                <select
                  className={styles.scopeSelect}
                  aria-label="How long it lasts"
                  disabled={sending !== null}
                  value={scope}
                  onChange={(event) => setScope(event.target.value)}
                >
                  {offered.map((choice) => (
                    <option key={choice.answer} value={choice.answer}>
                      {choice.label}
                    </option>
                  ))}
                </select>
              </label>
            )
          }
        >
          {picks && (
            <>
              {picked.length > 0 && (
                <Button look="ghost" disabled={sending !== null} onClick={() => setPicked([])}>
                  Clear
                </Button>
              )}
              <Button
                disabled={ready === null}
                aria-disabled={sending !== null || undefined}
                title={`Send this answer · ${keysOf('⌘Return', onMac)}`}
                onClick={sendPicked}
              >
                {sending !== null ? 'Sending…' : 'Send'}
              </Button>
            </>
          )}
          {permission && (
            <>
              {otherAnswers(decision).map((option) => (
                <AnswerButton
                  key={option.label}
                  look={option.label === FULL_ACCESS ? 'secondary' : 'ghost'}
                  title={option.description ?? option.label}
                  answer={option.label}
                  sending={sending}
                  onAnswer={onAnswer}
                >
                  {option.label === PERMISSION.everything ? 'Bypass all permissions' : option.label}
                </AnswerButton>
              ))}
              <AnswerButton look="ghost" answer={PERMISSION.no} sending={sending} onAnswer={onAnswer}>
                Don’t allow
              </AnswerButton>
              <AnswerButton answer={look === 'once' ? PERMISSION.once : scope} sending={sending} onAnswer={onAnswer}>
                {look === 'once' ? 'Allow once' : 'Allow'}
              </AnswerButton>
            </>
          )}
          {look === 'spend' &&
            decision.options.toReversed().map((option, index) => (
              <AnswerButton
                key={option.label}
                look={index === 0 ? 'ghost' : 'primary'}
                answer={option.label}
                sending={sending}
                onAnswer={onAnswer}
              >
                {option.label}
              </AnswerButton>
            ))}
        </Footer>
      )}

      {!picks && (
        <OwnAnswer
          hint={ownAnswerHint(decision)}
          words={words}
          onWords={setWords}
          sending={sending !== null}
          onAnswer={onAnswer}
        />
      )}
    </Card>
  )
}

/** What a card says when the engine needs a while for the answer. */
const SENDING = 'Sending your answer…'

/** An answer from any part of a card, once: what was kept for the card goes when it went. */
const sendOnce = (id: string, answer: string, go: (answer: string) => Promise<boolean>): Promise<boolean> =>
  answerOnce(id, answer, async () => {
    const went = await go(answer)
    if (went) forgetCardDraft(id)
    return went
  })

/**
 * A button that answers with one press. While an answer is on its way it takes none, and the one that was pressed stands
 * out. It keeps the keys, which a disabled one loses, for when the engine does not take the answer.
 */
function AnswerButton({
  answer,
  sending,
  onAnswer,
  ...button
}: {
  answer: string
  /** The answer that is on its way. */
  sending: string | null
  onAnswer: (answer: string) => Promise<boolean>
} & Omit<ComponentProps<typeof Button>, 'onClick'>) {
  return (
    <Button
      {...button}
      aria-disabled={sending !== null || undefined}
      data-pressed={sending === answer || undefined}
      onClick={() => void onAnswer(answer)}
    />
  )
}

/** ↑ and ↓ pick the choice before or after, like in every group of radio buttons, and go round at its ends. */
function pickByArrow(event: KeyboardEvent<HTMLElement>, pick: (labels: string[]) => void) {
  const step = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[event.key]
  if (!step) return
  const all = [...event.currentTarget.querySelectorAll<HTMLElement>('[data-label]')]
  const at = all.indexOf(document.activeElement as HTMLElement)
  const next = at === -1 ? undefined : all[(at + step + all.length) % all.length]
  if (!next?.dataset.label) return
  event.preventDefault()
  next.focus()
  pick([next.dataset.label])
}

/**
 * The choices of a question with their pictures, as the owner chose on 2026-12-10: each picture on its choice, which a
 * click picks, and a Preview that shows all of them large, with the original in Finder. A choice without a picture shows
 * its words only.
 */
function PictureChoices({
  decision,
  picked,
  leaning,
  suggests,
  read,
  locator,
  onChoose,
}: {
  decision: Decision
  picked: readonly string[]
  leaning: Set<string>
  /** Whether Vecdo Bot would choose it. */
  suggests: (label: string) => boolean
  read?: Read | undefined
  locator: Locator | null
  onChoose: (label: string) => void
}) {
  const pictures = choicePictures(decision.options)
  const [viewing, setViewing] = useFileViewer(pictures, locator)
  const originOf = useOrigins(viewing === null ? null : locator, pictures)
  return (
    // Copied, its options are points with their words, like the options without pictures.
    <div className={styles.pictureChoices} data-copy="list">
      {decision.options.map((option) => {
        const at = pictures.findIndex(({ title }) => title === option.label)
        const picture = pictures[at]
        const on = picked.includes(option.label)
        return (
          <div key={option.label} className={styles.pictureChoice} data-copy-text={option.label}>
            <button
              type="button"
              className={on ? styles.pictureChosen : styles.pictureChoose}
              aria-pressed={on}
              data-leaning={leaning.has(option.label) ? 'true' : undefined}
              title={option.description ?? undefined}
              onClick={() => onChoose(option.label)}
            >
              {picture ? (
                <LazyPicture file={picture.file} read={read} className={styles.pictureFrame} />
              ) : (
                <span className={styles.pictureNone} />
              )}
              <span className={styles.pictureLabel}>{option.label}</span>
              {leaning.has(option.label) && (
                <span className={styles.pictureDecider} data-copy="skip">
                  ◆ Decider
                </span>
              )}
              {suggests(option.label) && <BotTag />}
            </button>
            {picture && read && (
              <button
                type="button"
                className={styles.pictureView}
                data-shows
                aria-label={`Preview ${option.label}`}
                onClick={() => setViewing(at)}
              >
                Preview
              </button>
            )}
          </div>
        )
      })}
      {viewing !== null && read && (
        <Viewer
          files={pictures.map(({ file }) => file)}
          start={viewing}
          read={read}
          originOf={originOf}
          onClose={() => setViewing(null)}
        />
      )}
    </div>
  )
}

/**
 * The frame of every decision: who asks, and what under it. Folded while the user reads, as the owner chose on
 * 2026-12-10, it is one line in place of the head, and what it asks stays in the page, hidden, so that nothing picked or
 * typed in it is lost. Escape in it folds it; a click on the line, Show, ⌘L or a new decision opens it. To somebody who
 * writes in the message box a new one comes as that line, over the box (box-stays.ts).
 */
function Card({
  decision,
  title,
  account,
  task,
  pager,
  folded,
  onFold,
  onStop,
  onOpenTask = null,
  kept,
  onSend = null,
  children,
}: {
  decision: Decision
  /** What the folded line says: the question, or what the agent wants to do. */
  title: string
  account: string
  task: string
  pager: Pager | null
  folded: boolean
  onFold: (folded: boolean) => void
  onStop: (() => void) | null
  onOpenTask?: (() => void) | null
  /** What the user picked or wrote in it, which the folded line says stays, like "1 picked · draft kept". */
  kept: string | null
  /** Sends what was picked or written, with ⌘Return anywhere in the card. */
  onSend?: (() => void) | null
  children: ReactNode
}) {
  const waits = botLooks(decision) ? BOT_LOOKS : 'Waiting for your answer'
  const body = useId()
  const card = useRef<HTMLElement>(null)
  // The next decision comes into the place of the one that was answered, with its "Allow" where that one had it. The second
  // half of a double click, or a press in the moment in which it comes, is not for that: nobody has read it yet.
  const meant = useMeant(decision.id)
  const foldButton = useRef<HTMLButtonElement>(null)
  const showButton = useRef<HTMLButtonElement>(null)
  // Where the keys go after it folded or opened, by focusAfter: the user's own fold keeps them in the card, and a new
  // decision takes none from elsewhere, like from someone who writes in the terminal.
  const byUser = useRef(false)
  const focusInside = useRef(false)
  useLayoutEffect(() => {
    const field = card.current?.querySelector('textarea')
    const to = focusAfter({
      byUser: byUser.current,
      folded,
      hadKeys: focusInside.current,
      lost: document.activeElement === null || document.activeElement === document.body,
      draft: Boolean(field?.value.trim()),
    })
    byUser.current = false
    if (to === 'show') {
      showButton.current?.focus()
      focusInside.current = true
    } else if (to === 'fold') foldButton.current?.focus()
    else if (to === 'field' && field) {
      field.focus()
      field.setSelectionRange(field.value.length, field.value.length)
    }
  }, [folded])
  const fold = (next: boolean) => {
    byUser.current = true
    onFold(next)
  }

  return (
    <section
      ref={card}
      className={folded ? styles.cardFolded : styles.card}
      aria-label={decision.title}
      // A copy area, read together with the chat above it when a selection runs from one into the other.
      data-copy-area
      onCopy={(event) => copySelection(event.nativeEvent, event.currentTarget)}
      onFocus={() => {
        focusInside.current = true
      }}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) focusInside.current = false
      }}
      onKeyDown={(event) => {
        // A held Return presses a button of the card once, not the arrow and Show again and again.
        if (event.key === 'Enter' && event.repeat && event.target instanceof HTMLButtonElement) {
          event.preventDefault()
          return
        }
        const { key, altKey, ctrlKey, metaKey, shiftKey, defaultPrevented } = event
        if (onSend && !folded && key === 'Enter' && (metaKey || ctrlKey) && !defaultPrevented && !event.repeat) {
          event.preventDefault()
          onSend()
          return
        }
        const press = { key, altKey, ctrlKey, metaKey, shiftKey, defaultPrevented, composing: composing(event) }
        if (folded || !escapeFolds(press)) return
        event.preventDefault()
        fold(true)
      }}
    >
      {folded ? (
        // biome-ignore lint/a11y/noStaticElementInteractions lint/a11y/useKeyWithClickEvents: a click anywhere on the line opens it, for the keys there is Show
        <div
          className={styles.line}
          // Copied, the folded line is its question, when some of the question is selected: the rest of the line is
          // no words of it.
          data-copy-text={title}
          onClick={(event) => {
            // Words of the question that the user selects in it, like to copy them, leave it folded.
            const selection = window.getSelection()
            if (selection && !selection.isCollapsed && event.currentTarget.contains(selection.anchorNode)) return
            fold(false)
          }}
        >
          <Icon src={iconShield} size={14} colour="var(--status-waiting)" />
          <span className={styles.who} data-copy="skip">
            {account} asks you
          </span>
          <span className={styles.question}>{title}</span>
          {kept && (
            <span className={styles.kept} data-copy="skip">
              {kept}
            </span>
          )}
          {pager && (
            <span className={styles.position} data-copy="skip">
              {pager.position} of {pager.count}
            </span>
          )}
          <Waited since={decision.createdAt} words={waits} short />
          {onStop && (
            <button
              type="button"
              className={styles.stop}
              data-copy="skip"
              onClick={(event) => {
                event.stopPropagation()
                onStop()
              }}
            >
              Stop the task
            </button>
          )}
          <button
            ref={showButton}
            type="button"
            className={styles.show}
            data-copy="skip"
            aria-expanded={false}
            aria-controls={body}
            data-shortcut="⌘L"
            onClick={(event) => {
              event.stopPropagation()
              fold(false)
            }}
          >
            Show
            <Icon src={iconChevronUp} size={14} colour="currentColor" />
          </button>
        </div>
      ) : (
        <div className={styles.header} data-copy="skip">
          <Icon src={iconShield} size={14} colour="var(--status-waiting)" />
          <span className={onOpenTask ? styles.whoBeside : styles.who}>
            {account}
            <span className={styles.asks}> asks you</span>
          </span>
          {onOpenTask ? (
            <button type="button" className={styles.openTask} title="Open this task by itself" onClick={onOpenTask}>
              {task}
            </button>
          ) : (
            <span className={styles.task}>{task}</span>
          )}
          <Waited since={decision.createdAt} words={waits} />
          {pager && (
            <span className={styles.pager}>
              <button
                type="button"
                className={styles.pagerButton}
                aria-label="Previous decision"
                onClick={() => pager.onMove(-1)}
              >
                <Icon src={iconPrevious} size={14} />
              </button>
              <span className={styles.position}>
                {pager.position} of {pager.count}
              </span>
              <button
                type="button"
                className={styles.pagerButton}
                aria-label="Next decision"
                onClick={() => pager.onMove(1)}
              >
                <Icon src={iconNext} size={14} />
              </button>
            </span>
          )}
          <button
            ref={foldButton}
            type="button"
            className={styles.fold}
            aria-label="Fold while you read"
            title="Fold while you read · Esc"
            aria-expanded
            aria-controls={body}
            onClick={() => fold(true)}
          >
            <Icon src={iconChevronDown} size={16} colour="currentColor" />
          </button>
        </div>
      )}
      <div ref={meant} id={body} className={styles.body} hidden={folded}>
        {children}
      </div>
    </section>
  )
}

/**
 * A move to the Trash, as the owner chose on 2026-12-10: what the agent says, then each item with the size Vecdo measured
 * itself, all ticked, so that the user can keep some. Only what stays ticked goes, and it can be put back from the Trash.
 */
function TrashCard({
  decision,
  items,
  account,
  task,
  pager,
  onAnswer: answerIt,
  folded,
  onFold,
  onStop,
  onOpenTask,
}: {
  decision: Decision
  items: TrashItem[]
  account: string
  task: string
  pager: Pager | null
  onAnswer: (answer: string) => Promise<boolean>
  folded: boolean
  onFold: (folded: boolean) => void
  onStop: (() => void) | null
  onOpenTask: (() => void) | null
}) {
  const [kept, setKept] = useState<ReadonlySet<string>>(() => new Set(cardDraft(decision.id).picked))
  const [words, setWords] = useState(() => cardDraft(decision.id).words)
  useEffect(() => keepCardDraft(decision.id, { picked: [...kept], words }), [decision.id, kept, words])
  const { answer: sending, late } = useAnswering(decision.id)
  const onAnswer = (answer: string) => sendOnce(decision.id, answer, answerIt)
  const going = items.filter(({ path }) => !kept.has(path))
  const known = going.every(({ bytes }) => bytes !== null)
  const total = going.reduce((sum, { bytes }) => sum + (bytes ?? 0), 0)
  const toggle = (path: string, on: boolean) => {
    const next = new Set(kept)
    if (on) next.delete(path)
    else next.add(path)
    setKept(next)
  }
  const { trash, back } = theTrash()
  const move = kept.size === 0 ? PERMISSION.once : trashOnly(going.map(({ path }) => path))
  return (
    <Card
      decision={decision}
      title={decision.about ?? decision.title}
      account={account}
      task={task}
      pager={pager}
      folded={folded}
      onFold={onFold}
      onStop={onStop}
      onOpenTask={onOpenTask}
      kept={keptNote(kept.size, words, 'unticked')}
    >
      <span className={styles.kind}>Move to the {trash}</span>
      <p className={styles.title}>{decision.about ?? decision.title}</p>
      <p className={styles.consequence}>
        They go to the {trash}, from where {back} puts them back. Their space is free only when the {trash} is emptied.
      </p>
      <ul className={styles.trash} aria-label={`What goes to the ${trash}`}>
        {items.map(({ path, bytes }, index) => (
          <li key={path}>
            <label className={styles.trashItem} htmlFor={`${decision.id}-${index}`}>
              <CheckBox
                id={`${decision.id}-${index}`}
                checked={!kept.has(path)}
                // What goes is what was ticked at the press.
                disabled={sending !== null}
                label={`Move ${path} to the ${trash}`}
                onChange={(on) => toggle(path, on)}
              />
              <code className={styles.trashPath} title={path}>
                {shortPath(path, bridge?.home ?? null)}
              </code>
              <span className={styles.trashSize}>{bytes === null ? 'Size unknown' : formatBytes(bytes)}</span>
            </label>
          </li>
        ))}
      </ul>
      <Footer note={late ? SENDING : 'Vecdo measured the sizes itself.'} status={sending !== null}>
        <AnswerButton look="ghost" answer={PERMISSION.no} sending={sending} onAnswer={onAnswer}>
          Don’t allow
        </AnswerButton>
        <AnswerButton disabled={going.length === 0} answer={move} sending={sending} onAnswer={onAnswer}>
          {going.length === 0
            ? `Move to the ${trash}`
            : `Move ${going.length === items.length && items.length > 1 ? 'all ' : ''}${known ? formatBytes(total) : going.length} to the ${trash}`}
        </AnswerButton>
      </Footer>
      <OwnAnswer
        hint="Or answer in your own words"
        words={words}
        onWords={setWords}
        sending={sending !== null}
        onAnswer={onAnswer}
      />
    </Card>
  )
}

/** A note needs this much beside the pill and the buttons to be read. With less it gets a line of its own. */
const NOTE_ROOM = 240

/**
 * The end of a card: the pill of how long it lasts, the note and the buttons. As the owner chose on 2026-12-19 (C1), the
 * note has a line of its own over the whole width when it would be squeezed beside them, like in a narrow panel, where
 * it broke after every word and pushed the buttons out of the card. Measured from what is in it, not from a width, as
 * the buttons, their words and the size of the chat differ. While all fits, it is one row.
 */
function Footer({
  note,
  status = false,
  lead,
  bot,
  children,
}: {
  note: ReactNode
  /** The note changes while the user chooses, and is read out then. */
  status?: boolean
  /** Before the note, like the pill of how long it lasts. */
  lead?: ReactNode
  /** At the left, to hand the task over. */
  bot?: ReactNode
  /** The buttons, which stay at the right. */
  children: ReactNode
}) {
  const footer = useRef<HTMLDivElement>(null)
  const words = useRef<HTMLParagraphElement>(null)
  const [ownLine, setOwnLine] = useState(false)
  const measure = useCallback(() => {
    if (footer.current && words.current) setOwnLine(noteNeedsLine(footer.current, words.current))
  }, [])
  // After every render: the words of the note and of the buttons change without the footer changing its width.
  useLayoutEffect(measure)
  useLayoutEffect(() => {
    if (!footer.current || typeof ResizeObserver === 'undefined') return
    const watching = new ResizeObserver(measure)
    watching.observe(footer.current)
    return () => watching.disconnect()
  }, [measure])
  return (
    <div ref={footer} className={styles.footer} data-note={ownLine ? 'line' : undefined} data-copy="skip">
      {bot}
      {lead}
      <p ref={words} className={styles.note} role={status ? 'status' : undefined}>
        {note}
      </p>
      <span className={styles.actions}>{children}</span>
    </div>
  )
}

/**
 * Whether the note has too little room beside the rest of its row. The rest is as wide as it is by itself: each button
 * and the pill, which do not shrink, so that the answer is the same in one row and in several.
 */
function noteNeedsLine(row: HTMLElement, note: HTMLElement): boolean {
  const lines = document.createRange()
  lines.selectNodeContents(note)
  // In one line it is as wide as its lines together.
  const natural = [...(lines.getClientRects?.() ?? [])].reduce((sum, { width }) => sum + width, 0)
  if (natural === 0) return false
  const gap = Number.parseFloat(getComputedStyle(row).columnGap) || 0
  const beside = [...row.children]
    .filter((part) => part !== note)
    .flatMap((part) => (part.classList.contains(styles.actions ?? '') ? [...part.children] : [part]))
  const taken = beside.reduce((sum, part) => sum + (part as HTMLElement).offsetWidth + gap, 0)
  return taken + Math.min(natural, NOTE_ROOM) > row.clientWidth
}

/**
 * How long the decision has waited for the user, as the owner decided on 2026-12-10: only here, never on the clock of
 * the working line, which stands still meanwhile. It counts on every frame without drawing the card again.
 */
function Waited({ since, words, short = false }: { since: number; words: string; short?: boolean }) {
  const clock = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    const timer = setInterval(() => {
      if (clock.current) clock.current.textContent = elapsed(Date.now() - since)
    }, 100)
    return () => clearInterval(timer)
  }, [since])
  return short ? (
    <span className={styles.waited} title={words} ref={clock} data-copy="skip">
      {elapsed(Date.now() - since)}
    </span>
  ) : (
    <span className={styles.waited} title={words}>
      <span className={styles.waitedWords}>{words} · </span>
      <span ref={clock}>{elapsed(Date.now() - since)}</span>
    </span>
  )
}

/** The other things of the command that the answer allows too, like "Publish a package? · Push to the server?". */
export const alsoInWords = (decision: Pick<Decision, 'also'>) => decision.also.map(({ title }) => title).join(' · ')

/**
 * The answer of the user in their own words, in the card, so that they see that they can write one. The card keeps the
 * words, so that its folded line can say that they stay.
 */
function OwnAnswer({
  hint,
  words,
  onWords: setWords,
  sending,
  onAnswer,
  onEnter,
}: {
  hint: string
  words: string
  onWords: (words: string) => void
  /** An answer is on its way: the words stay as they are until the card goes, or until it did not go. */
  sending: boolean
  onAnswer: (answer: string) => Promise<boolean>
  /** Return sends with this, like the words with what was picked: the card has a Send of its own then. */
  onEnter?: () => void
}) {
  const send = () => {
    if (onEnter) return onEnter()
    if (words.trim()) void onAnswer(words.trim())
  }
  const ready = words.trim() !== '' && !sending
  return (
    <form
      className={styles.own}
      onSubmit={(event) => {
        event.preventDefault()
        send()
      }}
    >
      <textarea
        className={styles.ownField}
        data-composer
        rows={1}
        placeholder={hint}
        aria-label={hint}
        readOnly={sending}
        value={words}
        onChange={(event) => setWords(event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== 'Enter' || event.shiftKey || composing(event)) return
          event.preventDefault()
          // A held Return, like one that opened the card on Show and goes on in its field, never sends.
          if (event.repeat) return
          send()
        }}
      />
      {!onEnter && (
        <button type="submit" className={ready ? styles.ownSend : styles.ownIdle} aria-label="Send this answer">
          <Icon src={iconArrowUp} size={14} colour={ready ? 'var(--action-text)' : 'var(--text-main)'} />
        </button>
      )}
    </form>
  )
}
