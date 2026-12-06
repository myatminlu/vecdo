import { type About, type Account, CONTINUE } from '@vecdo/protocol'
import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { isLow } from '../accounts/plan.ts'
import dotRunning from '../assets/dot-tab-running.svg'
import dotWaiting from '../assets/dot-tab-waiting.svg'
import iconChat from '../assets/icon-chat.svg'
import iconClose from '../assets/icon-close-12.svg'
import iconFile from '../assets/icon-file-14.svg'
import iconPlus from '../assets/icon-plus.svg'
import { Composer } from '../composer/Composer.tsx'
import { type Choice, type Picked, pickedOf, resolvePicked, startChoice } from '../composer/choice.ts'
import { modelLabel, usageLeft } from '../new-conversation/plan.ts'
import { DiffView } from '../panel/DiffView.tsx'
import { ToolPanel } from '../panel/ToolPanel.tsx'
import { Icon, Tile } from '../parts/parts.tsx'
import type { Task } from '../shell/plan.ts'
import { type EngineData, type EngineState, useChatEvents } from '../state/engine-state.ts'
import { Conversation, type NameOf } from './Conversation.tsx'
import { DecisionCard } from './DecisionCard.tsx'
import styles from './TaskView.module.css'
import { isWorking, lastChecks, transcript } from './transcript.ts'

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

/** How close to the end the chat must be shown to follow what comes in. */
const FOLLOW_PX = 48

/** The account, model and effort of the next message of a task: those of its last turn, else what a new task starts with. */
export function nextTurnOf(task: Task, data: EngineData): Choice | null {
  const last = task.chat.lastTurn
  const account = last && data.accounts.find((a) => a.id === last.accountId)
  if (last && account) return { account, model: last.model, effort: last.effort }
  return startChoice(data.accounts, data.settings)
}

/** Screen 1: the open tasks as tabs, the chat of one, and its decision and composer at the bottom. */
export function TaskView({
  state,
  data,
  task,
  tabs,
  onOpen,
  onClose,
  onNew,
  onAddAccount,
  panelOpen,
}: {
  state: EngineState
  data: EngineData
  task: Task
  /** The tasks that are open as tabs, this one among them. */
  tabs: Task[]
  onOpen: (workspaceId: string) => void
  onClose: (workspaceId: string) => void
  onNew: () => void
  onAddAccount: () => void
  /** The tool panel is open on the right. */
  panelOpen: boolean
}) {
  const { client } = state
  const { chat } = task
  const { events, problem: readProblem } = useChatEvents(state, chat.id)
  const blocks = useMemo(() => transcript(events), [events])
  const [text, setText] = useState('')
  const [problem, setProblem] = useState<string | null>(null)
  const [shown, setShown] = useState(0)
  const [bounces, setBounces] = useState(0)
  const turnId = useRef<string | null>(null)
  /** The files opened from the changes as tabs next to Chat, and the one shown; `null` is the chat. */
  const [files, setFiles] = useState<string[]>([])
  const [shownFile, setShownFile] = useState<string | null>(null)
  /** The lines of a file that the next message is about. */
  const [about, setAbout] = useState<About | null>(null)
  const scroller = useRef<HTMLDivElement>(null)
  const following = useRef(true)

  const nameOf: NameOf = (id) => {
    const account = data.allAccounts.find((a) => a.id === id) ?? null
    return { account, name: account?.label ?? 'An account that was removed' }
  }
  const decisions = data.waiting.filter((decision) => decision.chatId === chat.id)
  const at = Math.min(shown, Math.max(0, decisions.length - 1))
  const decision = decisions[at] ?? null
  // What the user picked in the menu of the composer for this task, else what its last turn used.
  const [picked, setPicked] = useState<Picked | null>(null)
  const next = resolvePicked(picked, data.accounts) ?? nextTurnOf(task, data)
  const left = next ? usageLeft(next.account, next.model) : null
  const running = chat.status === 'running'

  // biome-ignore lint/correctness/useExhaustiveDependencies: another task starts at its end
  useLayoutEffect(() => {
    following.current = true
    turnId.current = null
    setFiles([])
    setShownFile(null)
    setAbout(null)
    setPicked(null)
    setText('')
    setProblem(null)
    setShown(0)
  }, [chat.id])
  // A chat shows its end, and keeps following what comes in while it is shown there.
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new block or a new decision is what moves it
  useLayoutEffect(() => {
    const box = scroller.current
    if (box && following.current) box.scrollTop = box.scrollHeight
  }, [blocks, decision?.id])

  const say = async (words: string, account: Account | null = next?.account ?? null) => {
    if (!next || !account) return setProblem('Sign in to an account first.')
    turnId.current ??= crypto.randomUUID()
    await client.request('turn.start', {
      ...{ id: turnId.current, chatId: chat.id, accountId: account.id },
      ...{ model: next.model, effort: next.effort, text: words, about },
    })
    turnId.current = null
    setAbout(null)
  }

  /** Sends with the choice of the composer, or with another login picked at 0%, which the choice becomes then. */
  const send = async (other?: Account) => {
    const words = text.trim()
    if (!words) return
    setProblem(null)
    try {
      // While the agent waits for a decision, what the user writes answers it, in their own words.
      if (decision) await client.request('decision.answer', { id: decision.id, answer: words })
      else {
        if (!other && left !== null && left <= 0) return setBounces(bounces + 1)
        if (other && next) setPicked(pickedOf({ ...next, account: other }))
        await say(words, other)
      }
      setText('')
      following.current = true
    } catch (error) {
      setProblem(messageOf(error))
    }
  }

  const answer = (words: string) =>
    decision &&
    client
      .request('decision.answer', { id: decision.id, answer: words })
      .catch((error: unknown) => setProblem(messageOf(error)))

  const stop = () => {
    const turn = chat.lastTurn
    if (turn) client.request('turn.stop', { id: turn.id }).catch((error: unknown) => setProblem(messageOf(error)))
  }

  const openFile = (path: string) => {
    setFiles((open) => (open.includes(path) ? open : [...open, path]))
    setShownFile(path)
  }

  const closeFile = (path: string) => {
    const rest = files.filter((other) => other !== path)
    setFiles(rest)
    if (shownFile === path) setShownFile(rest.at(-1) ?? null)
  }

  const goOn =
    chat.status === 'interrupted'
      ? () => {
          setProblem(null)
          say(CONTINUE).catch((error: unknown) => setProblem(messageOf(error)))
        }
      : null

  return (
    <div className={styles.view}>
      <div className={styles.tabs} role="tablist">
        {tabs.map(({ workspace, chat: tab }) => {
          const account = tab.lastTurn && data.allAccounts.find((a) => a.id === tab.lastTurn?.accountId)
          const selected = workspace.id === task.workspace.id
          return (
            <button
              key={workspace.id}
              type="button"
              role="tab"
              aria-selected={selected}
              className={`${styles.tab} ${selected ? styles.selectedTab : ''}`}
              title="A middle click closes it"
              onClick={() => onOpen(workspace.id)}
              onAuxClick={(event) => event.button === 1 && onClose(workspace.id)}
            >
              {account && <Tile name={account.label} family={account.family} />}
              <span className={styles.tabTitle}>{tab.title}</span>
              {tab.status === 'waiting' && <img src={dotWaiting} width={6} height={6} alt="" />}
              {tab.status === 'running' && <img src={dotRunning} width={6} height={6} alt="" />}
            </button>
          )
        })}
        <span className={styles.space} />
        <button type="button" className={styles.newTab} aria-label="New conversation" onClick={onNew}>
          <Icon src={iconPlus} />
        </button>
      </div>

      <div className={styles.body}>
        <div className={styles.task}>
          {files.length > 0 && (
            <div className={styles.views} role="tablist">
              <button
                type="button"
                role="tab"
                aria-selected={shownFile === null}
                className={shownFile === null ? styles.viewTabSelected : styles.viewTab}
                onClick={() => setShownFile(null)}
              >
                <Icon src={iconChat} size={14} />
                <span className={styles.viewTabName}>Chat</span>
              </button>
              {files.map((path) => (
                <span key={path} className={shownFile === path ? styles.viewTabSelected : styles.viewTab}>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={shownFile === path}
                    className={styles.viewTabButton}
                    title={path}
                    onClick={() => setShownFile(path)}
                  >
                    <Icon src={iconFile} size={14} />
                    <span className={styles.viewTabName}>{path.split('/').at(-1)}</span>
                  </button>
                  {shownFile === path && (
                    <button
                      type="button"
                      className={styles.close}
                      aria-label={`Close ${path}`}
                      onClick={() => closeFile(path)}
                    >
                      <Icon src={iconClose} size={12} />
                    </button>
                  )}
                </span>
              ))}
            </div>
          )}
          {shownFile !== null && (
            <DiffView
              state={state}
              workspaceId={task.workspace.id}
              path={shownFile}
              version={chat.lastSeq}
              onAsk={(lines) => setAbout(lines)}
            />
          )}
          <div
            ref={scroller}
            className={shownFile === null ? styles.scroll : styles.hidden}
            onScroll={(event) => {
              const box = event.currentTarget
              following.current = box.scrollHeight - box.scrollTop - box.clientHeight < FOLLOW_PX
            }}
          >
            <Conversation
              blocks={blocks}
              nameOf={nameOf}
              working={isWorking(blocks, chat.lastTurn)}
              onContinue={goOn}
            />
            {readProblem && <p className={styles.problem}>{readProblem}</p>}
          </div>

          <div className={styles.dock}>
            {decision && (
              <DecisionCard
                key={decision.id}
                decision={decision}
                account={nameOf(decision.accountId).name}
                task={chat.title}
                position={at + 1}
                count={decisions.length}
                onMove={(step) => setShown((at + step + decisions.length) % decisions.length)}
                onAnswer={answer}
              />
            )}
            <Composer
              text={text}
              onText={setText}
              placeholder={decision ? 'Or say what to do instead' : 'Add a follow-up'}
              account={next?.account ?? null}
              model={next ? modelLabel(next.account, next.model, next.effort) : null}
              left={left}
              low={next ? isLow(next.account, next.model) : false}
              running={running && !decision}
              onSend={() => void send()}
              onStop={stop}
              reference={
                about
                  ? {
                      label: `${about.path.split('/').at(-1)} ${about.from}–${about.to}`,
                      onRemove: () => setAbout(null),
                    }
                  : undefined
              }
              bounces={bounces}
              limits={
                next && data.settings
                  ? {
                      model: next.model,
                      context: chat.context,
                      accounts: data.accounts,
                      settings: data.settings,
                      onSendWith: (other) => void send(other),
                    }
                  : undefined
              }
              picker={
                data.settings
                  ? {
                      accounts: data.accounts,
                      settings: data.settings,
                      choice: next,
                      onChoose: (choice) => setPicked(pickedOf(choice)),
                      onAddAccount,
                      onOrder: (order) =>
                        void client
                          .request('settings.set', { modelOrder: order })
                          .catch((error: unknown) => setProblem(messageOf(error))),
                    }
                  : undefined
              }
            />
            {problem && <p className={styles.problem}>{problem}</p>}
          </div>
        </div>
        {panelOpen && (
          <ToolPanel
            state={state}
            workspaceId={task.workspace.id}
            version={chat.lastSeq}
            checks={lastChecks(blocks)}
            opened={shownFile}
            onOpen={openFile}
          />
        )}
      </div>
    </div>
  )
}
