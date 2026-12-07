import { type About, type Account, CONTINUE, EFFORT_NAMES } from '@vecdo/protocol'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { isLow } from '../accounts/plan.ts'
import dotRunning from '../assets/dot-tab-running.svg'
import dotWaiting from '../assets/dot-tab-waiting.svg'
import iconChat from '../assets/icon-chat.svg'
import iconFile from '../assets/icon-file-14.svg'
import iconPlus from '../assets/icon-plus.svg'
import { type Draft, draftsOf, FILES_ONLY, uploadsOf } from '../composer/attachments.ts'
import { Composer } from '../composer/Composer.tsx'
import { type Choice, type Picked, pickedOf, resolvePicked, startChoice } from '../composer/choice.ts'
import { runOfDecision } from '../decider/plan.ts'
import type { Rate } from '../decider/Rating.tsx'
import { bridge } from '../engine.ts'
import { modelName, usageLeft } from '../new-conversation/plan.ts'
import { DiffView } from '../panel/DiffView.tsx'
import { ToolPanel } from '../panel/ToolPanel.tsx'
import { type PanelState, showTool } from '../panel/tools.ts'
import { Icon, Tile } from '../parts/parts.tsx'
import { ViewTab } from '../parts/ViewTab.tsx'
import type { Task } from '../shell/plan.ts'
import { shortcutOf } from '../shell/shortcuts.ts'
import { type EngineData, type EngineState, useChatEvents } from '../state/engine-state.ts'
import { Conversation, type NameOf } from './Conversation.tsx'
import { DecisionCard } from './DecisionCard.tsx'
import styles from './TaskView.module.css'
import { filesVersion, lastChecks, transcript } from './transcript.ts'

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
  panel,
  onPanel,
  mac,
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
  /** The tool panel on the right, with the same tools for every task. */
  panel: PanelState
  onPanel: (panel: PanelState) => void
  mac: boolean
}) {
  const { client } = state
  const { chat } = task
  const { events, problem: readProblem } = useChatEvents(state, chat.id)
  const blocks = useMemo(() => transcript(events), [events])
  const version = useMemo(() => filesVersion(events), [events])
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
  /** The files of the next message. */
  const [drafts, setDrafts] = useState<Draft[]>([])
  const scroller = useRef<HTMLDivElement>(null)
  const following = useRef(true)

  const nameOf: NameOf = (id) => {
    const account = data.allAccounts.find((a) => a.id === id) ?? null
    return { account, name: account?.label ?? 'An account that was removed' }
  }
  const decisions = data.waiting.filter((decision) => decision.chatId === chat.id)
  /** What the user says of an answer of the Decider. */
  const rate: Rate = async (run, rating, wanted, why) => {
    await state.client.request('decider.rate', { id: run.id, rating, wanted, why })
  }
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
    setDrafts([])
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
      ...{ model: next.model, effort: next.effort, text: words, about, attachments: uploadsOf(drafts) },
    })
    turnId.current = null
    setAbout(null)
    setDrafts([])
  }

  /** Sends with the choice of the composer, or with another login picked at 0%, which the choice becomes then. */
  const send = async (other?: Account) => {
    const words = text.trim() || (drafts.length > 0 && !decision ? FILES_ONLY : '')
    if (!words) return
    setProblem(null)
    try {
      // While the agent waits for a decision, what the user writes answers it, in their own words.
      if (decision) await client.request('decision.answer', { id: decision.id, answer: words })
      else {
        // While the agent works, the message goes to it, with the account that works.
        if (!running && !other && left !== null && left <= 0) return setBounces(bounces + 1)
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

  // ⌘L writes a message, ⌘. stops the agent.
  const keys = useRef({ running, stop: () => {} })
  useEffect(() => {
    const mac = (bridge?.platform ?? 'darwin') === 'darwin'
    const press = (event: KeyboardEvent) => {
      const shortcut = shortcutOf(event, mac)
      if (shortcut !== 'focus' && (shortcut !== 'stop' || !keys.current.running)) return
      event.preventDefault()
      if (shortcut === 'focus') document.querySelector<HTMLTextAreaElement>('textarea[data-composer]')?.focus()
      else keys.current.stop()
    }
    window.addEventListener('keydown', press, true)
    return () => window.removeEventListener('keydown', press, true)
  }, [])

  const readAttachment = useCallback((id: string) => client.request('attachment.read', { id }), [client])

  /** Runs a command of an answer in the terminal of the task, which the panel shows. The user's own shell. */
  const runInTerminal = (command: string) => {
    const workspaceId = task.workspace.id
    const id = state.terminalOf(workspaceId)
    onPanel(showTool(panel, 'terminal'))
    client
      .request('terminal.open', { id, workspaceId, cols: 100, rows: 30 })
      .then(() => client.request('terminal.write', { id, data: `${command.split('\n').join('\r')}\r` }))
      .catch((error: unknown) => setProblem(messageOf(error)))
  }

  const stop = () => {
    const turn = chat.lastTurn
    if (turn) client.request('turn.stop', { id: turn.id }).catch((error: unknown) => setProblem(messageOf(error)))
  }
  keys.current = { running, stop }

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
        <button
          type="button"
          className={styles.newTab}
          aria-label="New conversation"
          title="New conversation (⌘N)"
          onClick={onNew}
        >
          <Icon src={iconPlus} />
        </button>
      </div>

      <div className={styles.body}>
        <div className={styles.task}>
          {files.length > 0 && (
            <div className={styles.views} role="tablist">
              <ViewTab icon={iconChat} name="Chat" selected={shownFile === null} onSelect={() => setShownFile(null)} />
              {files.map((path) => (
                <ViewTab
                  key={path}
                  icon={iconFile}
                  name={path.split('/').at(-1) ?? path}
                  selected={shownFile === path}
                  title={path}
                  onSelect={() => setShownFile(path)}
                  onClose={() => closeFile(path)}
                />
              ))}
            </div>
          )}
          {shownFile !== null && (
            <DiffView
              state={state}
              workspaceId={task.workspace.id}
              path={shownFile}
              version={version}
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
              turn={
                chat.lastTurn?.status === 'running'
                  ? { since: chat.lastTurn.createdAt, waiting: decisions.length > 0 }
                  : null
              }
              folder={task.workspace.path}
              onContinue={goOn}
              onRun={runInTerminal}
              readAttachment={readAttachment}
              decider={{ chatId: chat.id, runs: data.deciderRuns, onRate: rate }}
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
                folder={task.workspace.path}
                decider={runOfDecision(data.deciderRuns, decision.id)}
              />
            )}
            <Composer
              text={text}
              onText={setText}
              placeholder={
                decision ? 'Or say what to do instead' : running ? 'Tell it more while it works' : 'Add a follow-up'
              }
              account={next?.account ?? null}
              model={next ? modelName(next.account, next.model) : null}
              effort={next?.effort ? EFFORT_NAMES[next.effort] : null}
              left={left}
              low={next ? isLow(next.account, next.model) : false}
              running={running && !decision}
              onSend={() => void send()}
              onStop={stop}
              files={{
                drafts,
                onAdd: (added) =>
                  void draftsOf(added, drafts).then(({ drafts: more, problem: wrong }) => {
                    setDrafts((now) => [...now, ...more])
                    setProblem(wrong)
                  }),
                onRemove: (id) => setDrafts((now) => now.filter((draft) => draft.id !== id)),
              }}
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
                      onOrder: (order, chosen) =>
                        void client
                          .request('settings.set', chosen ? { menuModels: order } : { modelOrder: order })
                          .catch((error: unknown) => setProblem(messageOf(error))),
                    }
                  : undefined
              }
            />
            {problem && <p className={styles.problem}>{problem}</p>}
          </div>
        </div>
        {panel.open && (
          <ToolPanel
            state={state}
            workspaceId={task.workspace.id}
            version={version}
            checks={lastChecks(blocks)}
            opened={shownFile}
            {...{ panel, onPanel, mac }}
            onOpen={openFile}
          />
        )}
      </div>
    </div>
  )
}
