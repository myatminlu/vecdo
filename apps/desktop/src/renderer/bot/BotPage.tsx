import type { About, BotSettings, Manages, Quote, Reference, VecdoBot } from '@vecdo/protocol'
import { BOT_DEFAULTS, EFFORT_NAMES, leftNow, workOf } from '@vecdo/protocol'
import { type RefObject, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { isLow } from '../accounts/plan.ts'
import { lessMotion } from '../appearance/prefs.ts'
import { uploadsOf } from '../composer/attachments.ts'
import { Composer, type Picker } from '../composer/Composer.tsx'
import { outgoing } from '../composer/chips.ts'
import { useDraft, useDraftReply } from '../composer/drafts.ts'
import { focusComposer, hasWords } from '../composer/MessageEditor.tsx'
import { bridge } from '../engine.ts'
import { accountColour, Button } from '../parts/parts.tsx'
import { tasksOf } from '../shell/plan.ts'
import { shortcutOf, taskKeyOf } from '../shell/shortcuts.ts'
import { type EngineData, type EngineState, useChatEvents } from '../state/engine-state.ts'
import { Conversation, type NameOf } from '../task/Conversation.tsx'
import { DecisionCard } from '../task/DecisionCard.tsx'
import { foldsNow, isFolded, setFolds, settled, useFolds, withFold } from '../task/fold.ts'
import { LatestTab } from '../task/LatestTab.tsx'
import { replyToOf, showLater } from '../task/replies.ts'
import { transcript } from '../task/transcript.ts'
import { Board } from './Board.tsx'
import { BotCharacter } from './BotMood.tsx'
import styles from './BotPage.module.css'
import { botChoice, botPicker, choiceNotes } from './choice.ts'
import { cursorPoint, type Point } from './gaze.ts'
import { handedRows } from './hand-overs.ts'
import { goneIn } from './mentions.ts'
import { Perch } from './Perch.tsx'
import { askerName, botQuestions, fromWholeTurn, haltedWords, ledByBot, RECENT_EVENTS, stoppedWords } from './plan.ts'
import { useBotMentions } from './useBotMentions.ts'

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

/** How close to the end the chat must be shown to follow what comes in, like in a task. */
const FOLLOW_PX = 48
const LATEST_PX = 160

/** How wide the page must be for the board beside the chat. */
const BOARD_FROM = 760

/** How large its character is in the empty chat, and then on the message box. */
const CHARACTER_PX = 112
const PERCH_PX = 52
/** So far above its end the chat has words where the character sits. */
const HIDES_PX = 12
/** How long it looks at the last letter after it was written. */
const LISTENS_MS = 1_500

interface PageProps {
  state: EngineState
  /** All of the engine's data, with the chat of the bot itself. */
  data: EngineData
  bot: VecdoBot
  /** Whether the board shows, and whether there is room for it beside the chat. Else it lies over the chat. */
  board: boolean
  room: boolean
  onRoom: (room: boolean) => void
  busy: boolean
  onResume: () => void
  onOpenTask: (workspaceId: string) => void
  /** Who manages the tasks of a main chat that the bot leads. */
  onManage: (workspaceId: string, who: Manages) => void
  onOpenSkill: (name: string) => void
  onOpenProject: (projectId: string) => void
  onSettings: () => void
}

/**
 * Vecdo Bot: one chat for all projects with the board beside it, as the owner chose on 2026-12-19 (design 1). The
 * questions of its tasks that are the user's come together here, each with what the bot prepared or would answer.
 */
export function BotPage(props: PageProps) {
  const { state, bot, board, room, onRoom, data, onOpenTask, onOpenProject, onSettings } = props
  const { client } = state
  const { settings } = data
  /** With what the bot itself works: one setting, for its composer, its board and its settings. */
  const [choiceProblem, setChoiceProblem] = useState<string | null>(null)
  /** The last choice on its way to the settings. */
  const choosing = useRef<Promise<void> | null>(null)
  const choose = (worksOn: BotSettings['worksOn']) => {
    setChoiceProblem(null)
    choosing.current = client.request('settings.set', { vecdoBot: { worksOn: worksOn ?? null } }).then(
      () => {},
      (error: unknown) => setChoiceProblem(messageOf(error)),
    )
  }
  const picker = settings ? botPicker({ bot, accounts: data.accounts, settings }, choose) : null
  const notes = choiceNotes(bot, data.chats, data.allAccounts)
  const { projects, workspaces, chats } = data
  const handed = useMemo(() => {
    const titles = new Map(tasksOf(workspaces, chats).map(({ workspace, chat }) => [workspace.id, chat.title]))
    return handedRows(projects, workspaces, (id) => titles.get(id))
  }, [projects, workspaces, chats])
  const { chatId } = bot
  const page = useRef<HTMLDivElement>(null)
  const told = useRef(onRoom)
  told.current = onRoom
  // biome-ignore lint/correctness/useExhaustiveDependencies: with its chat it is another page
  useLayoutEffect(() => {
    const box = page.current
    if (!box) return
    const look = () => told.current(box.clientWidth >= BOARD_FROM)
    look()
    const watch = new ResizeObserver(look)
    watch.observe(box)
    return () => watch.disconnect()
  }, [chatId])
  // Never turned on: what it is, and where it is turned on.
  if (!chatId)
    return (
      <div className={styles.page}>
        <div className={styles.empty}>
          <div className={styles.character}>
            <BotCharacter size={CHARACTER_PX} playful />
          </div>
          <h1 className={styles.emptyTitle}>One chat for all your projects</h1>
          <p className={styles.emptyText}>
            Tell Vecdo Bot a goal. It splits it into tasks, starts them in the right projects, watches them and comes
            back to you when something needs you.
          </p>
          <ul className={styles.emptyList}>
            <li>It changes no code itself, and answers for you only what can be undone.</li>
            <li>Money, passwords, releases and the main branch stay yours.</li>
            <li>It and its tasks use only the logins you tick, never an API key.</li>
            <li>One button stops it and everything it started.</li>
          </ul>
          <Button look="ember" onClick={onSettings}>
            Set it up
          </Button>
        </div>
      </div>
    )
  return (
    <div ref={page} className={styles.page}>
      <BotChat
        key={chatId}
        {...props}
        chatId={chatId}
        picker={picker}
        choose={choose}
        choosing={choosing}
        choiceProblem={choiceProblem}
      />
      {board && (
        <div className={room ? styles.side : styles.over}>
          <Board
            bot={bot}
            handed={handed}
            own={settings?.vecdoBot ?? BOT_DEFAULTS}
            picker={picker}
            notes={notes}
            onOpenTask={onOpenTask}
            onManage={props.onManage}
            onOpenProject={onOpenProject}
            onOpenLink={(url) => (bridge ? void bridge.open(url) : window.open(url, '_blank', 'noopener'))}
          />
        </div>
      )}
    </div>
  )
}

function BotChat({
  state,
  data,
  bot,
  chatId,
  busy,
  onResume,
  onOpenTask,
  onOpenSkill,
  onOpenProject,
  onSettings,
  board,
  picker,
  choose,
  choosing,
  choiceProblem,
}: PageProps & {
  chatId: string
  picker: Picker | null
  choose: (worksOn: BotSettings['worksOn']) => void
  choosing: RefObject<Promise<void> | null>
  choiceProblem: string | null
}) {
  const { client } = state
  const chat = data.chats.find(({ id }) => id === chatId)
  // It is woken for months: only the newest part of its chat is read, and more of it when the user asks.
  const readFrom = (seq: number) => {
    const from = Math.max(0, seq)
    state.readFrom(chatId, from)
    return from
  }
  // Before its events are asked for, so that the first reading begins there already.
  const [from, setFrom] = useState(() => readFrom((chat?.lastSeq ?? 0) - RECENT_EVENTS))
  const { events: all, problem: readProblem } = useChatEvents(state, chatId)
  const events = useMemo(() => fromWholeTurn(all), [all])
  const blocks = useMemo(() => transcript(events), [events])
  const worked = useMemo(() => workOf(events), [events])

  const [text, setText] = useDraft(`chat:${chatId}`)
  /** The message that the next one replies to. */
  const [reply, setReply] = useDraftReply(`chat:${chatId}`)
  const [problem, setProblem] = useState<string | null>(null)
  const [sending, setSending] = useState(false)
  const turnId = useRef<string | null>(null)
  const scroller = useRef<HTMLDivElement>(null)
  const following = useRef(true)
  const [away, setAway] = useState(false)
  const [higher, setHigher] = useState(false)
  const seen = useRef(0)

  const nameOf: NameOf = (id) => {
    const account = data.allAccounts.find((one) => one.id === id) ?? null
    return { account, name: account?.label ?? 'An account that was removed' }
  }
  const last = chat?.lastTurn ?? null
  const running = last?.status === 'running'
  const worker = data.allAccounts.find(({ id }) => id === last?.accountId)
  const colour = worker ? accountColour(worker) : 'var(--status-running)'

  // The questions of its tasks, also of those that these split off, the one asked first first.
  const { projects, workspaces, chats } = data
  const led = useMemo(() => ledByBot({ bot, projects, workspaces, chats }), [bot, projects, workspaces, chats])
  const decisions = botQuestions(led, data.waiting, data.chats)
  const [shown, setShown] = useState(0)
  const at = Math.min(shown, Math.max(0, decisions.length - 1))
  const decision = decisions[at] ?? null
  const folds = useFolds()
  const waitingIds = decisions.map(({ id }) => id)
  const waitingKey = waitingIds.join()
  const folded = decision !== null && isFolded(folds, chatId, waitingIds)
  const fold = (next: boolean) => setFolds(withFold(foldsNow(), chatId, waitingIds, next))
  // biome-ignore lint/correctness/useExhaustiveDependencies: the decisions that wait are in their key
  useEffect(() => setFolds(settled(foldsNow(), chatId, waitingIds)), [chatId, waitingKey])
  const askedBy = (asked: string) => {
    const { workspaceId, title } = data.chats.find(({ id }) => id === asked) ?? { workspaceId: '', title: 'A task' }
    const workspace = data.workspaces.find(({ id }) => id === workspaceId)
    const project = data.projects.find(({ id }) => id === workspace?.projectId)
    return { workspace, name: askerName(project?.name, title) }
  }
  const asker = decision ? askedBy(decision.chatId) : null

  // A chat shows its end and follows what comes in. Where more of its beginning came in, what was seen stays in place.
  const heldFrom = useRef<number | null>(null)
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new block, a new decision or its card folding moves it
  useLayoutEffect(() => {
    const box = scroller.current
    if (!box) return
    if (heldFrom.current !== null && blocks.length > 0) {
      box.scrollTop = box.scrollHeight - heldFrom.current
      heldFrom.current = null
    } else if (following.current) box.scrollTop = box.scrollHeight
  }, [blocks, decision?.id, folded])
  const empty = blocks.length === 0 && all.length === 0 && chat?.lastSeq === 0
  // The box grows with the message that the user writes: the end of the chat stays over it, and the character over no
  // words.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the empty chat has nothing to scroll
  useEffect(() => {
    const box = scroller.current
    if (!box) return
    const watch = new ResizeObserver(() => {
      if (following.current) box.scrollTop = box.scrollHeight
    })
    watch.observe(box)
    return () => watch.disconnect()
  }, [empty])

  const toLatest = () => {
    const box = scroller.current
    if (!box) return
    following.current = true
    box.scrollTo({ top: box.scrollHeight, behavior: lessMotion() ? 'auto' : 'smooth' })
  }
  const stop = () => {
    if (last) client.request('turn.stop', { id: last.id }).catch((error: unknown) => setProblem(messageOf(error)))
  }

  /**
   * Words of the user to the bot. The engine takes the login and the model from its settings, where the choice of the
   * composer is kept, so what is named here only says which ones the window showed.
   */
  const say = async (
    id: string,
    message: ReturnType<typeof outgoing>,
    about: About | null = null,
    replies: Quote | null = null,
  ) => {
    const { accountId, model } = bot.next ??
      bot.worksOn ?? { accountId: last?.accountId ?? '', model: last?.model ?? '' }
    if (!accountId || !model) throw new Error(bot.problem ?? 'Vecdo Bot has no login to work on now.')
    await client.request('turn.start', {
      ...{ id, chatId, accountId, model, effort: null, text: message.words, about },
      attachments: uploadsOf(message.files),
      ...(message.folders.length > 0 ? { folders: message.folders } : {}),
      ...(message.chips.length > 0 ? { chips: message.chips } : {}),
      ...(replies ? { replyTo: replyToOf(replies, chatId) } : {}),
    })
    following.current = true
  }
  const send = async () => {
    const message = outgoing(text)
    if (!message.words || sending) return
    const [gone] = goneIn(text, mentions.find)
    if (gone) return setProblem(`“${gone}” is not in Vecdo any more. Take it out of the message, or pick another one.`)
    setProblem(null)
    setSending(true)
    turnId.current ??= crypto.randomUUID()
    try {
      // A choice that was just made counts for this message already.
      await choosing.current
      await say(turnId.current, message, null, reply)
      turnId.current = null
      setText('')
      setReply(null)
    } catch (error) {
      setProblem(messageOf(error))
    } finally {
      setSending(false)
    }
  }
  const answer = (words: string): Promise<boolean> =>
    decision
      ? client.request('decision.answer', { id: decision.id, answer: words }).then(
          () => true,
          (error: unknown) => {
            setProblem(messageOf(error))
            return false
          },
        )
      : Promise.resolve(false)

  // ⌘L writes to the bot, ⌘. stops what it does now, ⌘↓ goes to the latest message, like in a task.
  const keys = useRef({ running, stop, latest: toLatest })
  keys.current = { running, stop, latest: toLatest }
  useEffect(() => {
    const mac = (bridge?.platform ?? 'darwin') === 'darwin'
    const press = (event: KeyboardEvent) => {
      const { running, stop, latest } = keys.current
      const inWords = hasWords(document.activeElement)
      const key = taskKeyOf(shortcutOf(event, mac), { running, folded: false, inWords })
      if (!key) return
      event.preventDefault()
      if (key === 'stop') stop()
      else if (key === 'latest') latest()
      else focusComposer(false)
    }
    window.addEventListener('keydown', press, true)
    return () => window.removeEventListener('keydown', press, true)
  }, [])

  const mentions = useBotMentions(client, data, text)
  // The button says with what it answers the next message, which is not the default while that cannot be used.
  const next = picker ? botChoice(bot, picker.accounts) : null
  const notes = choiceNotes(bot, data.chats, data.allAccounts)
  const nextModel = next?.account.info?.models.find(({ id }) => id === next.model)
  const opens = useRef((_: Reference) => {})
  opens.current = ({ kind, id }) => {
    if (kind === 'project') return onOpenProject(id)
    if (kind === 'skill') return onOpenSkill(id)
    if (kind === 'login') return onSettings()
    const chat = data.chats.find((one) => one.id === id)
    if (chat) onOpenTask(chat.workspaceId)
  }
  const openRef = useCallback((ref: Reference) => opens.current(ref), [])
  const readAttachment = useCallback((id: string) => client.request('attachment.read', { id }), [client])
  /** Begins a reply to a message of the chat. The words that are typed already stay. */
  const beginReply = (quote: Quote) => {
    setReply(quote)
    requestAnimationFrame(() => focusComposer(false))
  }
  /** Reads the chat from before a quoted message that is not read yet, which then shows. */
  const readQuote = (quote: Quote) => {
    if (quote.chatId !== chatId || quote.seq >= start) return
    showLater(quote)
    setFrom(readFrom(quote.seq - RECENT_EVENTS))
  }
  const chips = useMemo(
    () => ({
      describe: (path: string) => client.request('folder.describe', { path }),
      readSent: (id: string) => client.request('attachment.read', { id }),
      onProblem: setProblem,
    }),
    [client],
  )
  const stopped = bot.on ? bot.stopped : null
  const words = stopped ? stoppedWords(stopped) : null
  const halted = bot.on && !stopped && bot.halted ? haltedWords(bot.halted) : null
  const letAnswer = () => {
    setProblem(null)
    client
      .request('settings.set', { vecdoBot: { answers: true } })
      .catch((error: unknown) => setProblem(messageOf(error)))
  }
  const start = all[0]?.seq ?? 1

  return (
    <div className={styles.chat}>
      {words && (
        <div className={styles.banner} role="status" data-bot="stopped">
          <span className={styles.bannerStrong}>{words.strong}</span>
          <span className={styles.bannerRest}>{words.rest}</span>
          <Button look="primary" disabled={busy} onClick={onResume}>
            {words.action}
          </Button>
        </div>
      )}
      {halted && (
        <div className={styles.banner} role="status" data-bot="halted">
          {/* One text, because why takes more than one line. */}
          <span className={styles.bannerRest}>
            <span className={styles.bannerStrong}>{halted.strong}</span> {halted.rest}
          </span>
          <Button look="primary" onClick={letAnswer}>
            Let it answer again
          </Button>
        </div>
      )}
      {empty ? (
        <div className={styles.empty}>
          <div className={styles.character}>
            <Listener size={CHARACTER_PX} words={text} on={bot.on} />
          </div>
          <h1 className={styles.emptyTitle}>What should get done?</h1>
          <p className={styles.emptyText}>
            Tell it a goal for any project. It starts tasks, watches them, and is woken when one finishes, asks or
            fails. A task you already have, or a whole project, comes under it with “Hand to Vecdo Bot” in its menu.
          </p>
        </div>
      ) : (
        <div
          ref={scroller}
          className={styles.scroll}
          onScroll={(event) => {
            const box = event.currentTarget
            const below = box.scrollHeight - box.scrollTop - box.clientHeight
            following.current = below < FOLLOW_PX
            setHigher(below > HIDES_PX)
            if (below > LATEST_PX === away) return
            if (!away) seen.current = blocks.length
            setAway(!away)
          }}
        >
          {start > 1 && (
            <div className={styles.earlier}>
              <Button
                look="ghost"
                onClick={() => {
                  const box = scroller.current
                  if (box) heldFrom.current = box.scrollHeight - box.scrollTop
                  setFrom(readFrom(from - 2 * RECENT_EVENTS))
                }}
              >
                Show earlier
              </Button>
            </div>
          )}
          <Conversation
            blocks={blocks}
            nameOf={nameOf}
            turn={
              running && last ? { worked: worked ?? { ms: 0, since: last.createdAt }, waiting: false, colour } : null
            }
            onStop={stop}
            folder={null}
            computer
            onContinue={null}
            readAttachment={readAttachment}
            onOpenTask={onOpenTask}
            onAnswers={(reply, id) => say(id, { words: reply, files: [], folders: [], chips: [] })}
            skills={data.skills ?? []}
            onOpenSkill={onOpenSkill}
            onRef={openRef}
            chatId={chatId}
            agent="Vecdo Bot"
            onReplyTo={bot.on ? beginReply : undefined}
            onQuote={readQuote}
            onJump={() => {
              following.current = false
            }}
          />
          {readProblem && <p className={styles.problem}>{readProblem}</p>}
        </div>
      )}

      <div className={styles.dock}>
        {!empty && (
          <Perch hides={higher}>
            <Listener size={PERCH_PX} words={text} on={bot.on} />
          </Perch>
        )}
        {away && (
          <LatestTab
            fresh={Math.max(0, blocks.length - seen.current)}
            working={running}
            waiting={false}
            colour={colour}
            onClick={toLatest}
          />
        )}
        {decision && asker && (
          <DecisionCard
            key={decision.id}
            decision={decision}
            account={nameOf(decision.accountId).name}
            task={asker.name}
            position={at + 1}
            count={decisions.length}
            onMove={(step) => setShown((at + step + decisions.length) % decisions.length)}
            onAnswer={answer}
            folder={asker.workspace?.path ?? null}
            folded={folded}
            onFold={fold}
            onOpenTask={asker.workspace ? () => onOpenTask(asker.workspace?.id ?? '') : null}
            read={readAttachment}
          />
        )}
        {bot.on ? (
          <>
            <Composer
              text={text}
              onText={setText}
              placeholder={
                running
                  ? 'Tell it more while it works'
                  : 'Tell Vecdo Bot anything. @ names a project, an account or a task, / a skill'
              }
              account={next?.account ?? null}
              model={next ? (nextModel?.name ?? next.model) : null}
              effort={next?.effort ? EFFORT_NAMES[next.effort] : null}
              left={next ? leftNow(next.account, next.model).left : null}
              low={next ? isLow(next.account, next.model) : false}
              running={running}
              sending={sending}
              onSend={() => void send()}
              onStop={stop}
              chips={chips}
              mentions={mentions}
              reply={reply ? { quote: reply, agent: 'Vecdo Bot', onRemove: () => setReply(null) } : undefined}
              {...(picker && picker.accounts.length > 0 ? { picker } : { instead: <span /> })}
              limits={
                next && picker
                  ? {
                      ...{ model: next.model, context: null, accounts: picker.accounts, settings: picker.settings },
                      onSendWith: (account) => {
                        choose({ accountId: account.id, model: next.model, effort: next.effort })
                        void send()
                      },
                    }
                  : undefined
              }
            />
            {/* The board says it already, beside the chat. */}
            {(board ? [] : notes).map((note) => (
              <p key={note} className={styles.hindered} role="status">
                {note}
              </p>
            ))}
            {bot.problem && !stopped && (
              <p className={styles.hindered}>
                {bot.problem}
                <button type="button" className={styles.link} onClick={onSettings}>
                  Settings › Vecdo Bot
                </button>
              </p>
            )}
          </>
        ) : (
          <div className={styles.off}>
            <span className={styles.offText}>
              Vecdo Bot is off. Nothing wakes it, and its tasks work on as your own. Its chat and its notes stay.
            </span>
            <Button onClick={onSettings}>Settings › Vecdo Bot</Button>
          </div>
        )}
        {(problem ?? choiceProblem) && <p className={styles.problem}>{problem ?? choiceProblem}</p>}
      </div>
    </div>
  )
}

/**
 * Its character in its chat. While the user writes it looks at the last letter, and while they write or move the pointer
 * it does not sleep, unless it is off.
 */
function Listener({ size, words, on }: { size: number; words: string; on: boolean }) {
  const [letter, setLetter] = useState<Point | null>(null)
  const last = useRef(words)
  useEffect(() => {
    if (last.current === words) return
    last.current = words
    // Without a cursor it looks down, where the box is.
    setLetter(cursorPoint() ?? { x: window.innerWidth / 2, y: window.innerHeight })
    const timer = setTimeout(() => setLetter(null), LISTENS_MS)
    return () => clearTimeout(timer)
  }, [words])
  return <BotCharacter size={size} playful wakes={on} awake={on && words !== ''} looksAt={on ? letter : null} />
}
