import { type About, type Account, CONTINUE, EFFORT_NAMES } from '@vecdo/protocol'
import { type ReactNode, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { isLow } from '../accounts/plan.ts'
import iconArrowDown from '../assets/icon-arrow-down-12.svg'
import iconChat from '../assets/icon-chat.svg'
import iconFile from '../assets/icon-file-14.svg'
import { type Draft, draftsOf, FILES_ONLY, uploadsOf } from '../composer/attachments.ts'
import { Composer } from '../composer/Composer.tsx'
import { type Choice, type Picked, pickedOf, resolvePicked, startChoice } from '../composer/choice.ts'
import { type Command, ownCommand } from '../composer/commands.ts'
import { useDraft } from '../composer/drafts.ts'
import { useMentions } from '../composer/useMentions.ts'
import { runOfDecision } from '../decider/plan.ts'
import type { Rate } from '../decider/Rating.tsx'
import { bridge } from '../engine.ts'
import { modelName, usageLeft } from '../new-conversation/plan.ts'
import { DiffView } from '../panel/DiffView.tsx'
import { artifactTab, fileKey, foldersOf, isSameFile, lastName, type TaskFile } from '../panel/files.ts'
import { ToolPanel } from '../panel/ToolPanel.tsx'
import { type PanelState, showTool } from '../panel/tools.ts'
import { PixelV } from '../parts/PixelV.tsx'
import { accountColour, Icon } from '../parts/parts.tsx'
import { Slide } from '../parts/Slide.tsx'
import { ViewTab } from '../parts/ViewTab.tsx'
import type { Task } from '../shell/plan.ts'
import { shortcutOf } from '../shell/shortcuts.ts'
import { type EngineData, type EngineState, useChatEvents } from '../state/engine-state.ts'
import { ArtifactView } from './ArtifactView.tsx'
import { Conversation, type NameOf } from './Conversation.tsx'
import { DecisionCard } from './DecisionCard.tsx'
import styles from './TaskView.module.css'

/** How wide the tool panel is, as its style says. */
const PANEL_WIDTH = 340

import { filesVersion, lastChecks, transcript } from './transcript.ts'

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

/** How close to the end the chat must be shown to follow what comes in. */
const FOLLOW_PX = 48
/** Further up than this, a tab above the composer leads back to the latest message. */
const LATEST_PX = 160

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
  tabBar,
  onAddAccount,
  onCommand,
  panel,
  onPanel,
  mac,
}: {
  state: EngineState
  data: EngineData
  task: Task
  /** The open tasks of the project as tabs, this one among them. */
  tabBar: ReactNode
  onAddAccount: () => void
  /** What the composer does itself, like "/mcp". */
  onCommand: (command: Command) => void
  /** The tool panel on the right, with the same tools for every task. */
  panel: PanelState
  onPanel: (panel: PanelState) => void
  mac: boolean
}) {
  const { client } = state
  const { chat } = task
  const mentions = useMentions(client, task.workspace.projectId, task.workspace.id, data.settings?.skillsOff)
  const { events, problem: readProblem } = useChatEvents(state, chat.id)
  const blocks = useMemo(() => transcript(events), [events])
  const version = useMemo(() => filesVersion(events), [events])
  // What is typed and not sent yet stays with the chat, also when another one is shown or its tab is closed.
  const [text, setText] = useDraft(`chat:${chat.id}`)
  const [problem, setProblem] = useState<string | null>(null)
  const [shown, setShown] = useState(0)
  const [bounces, setBounces] = useState(0)
  const turnId = useRef<string | null>(null)
  /** The files opened from the changes as tabs next to Chat, and the one shown; `null` is the chat. */
  const [files, setFiles] = useState<TaskFile[]>([])
  const [shownFile, setShownFile] = useState<TaskFile | null>(null)
  /** The lines of a file that the next message is about. */
  const [about, setAbout] = useState<About | null>(null)
  /** The files of the next message. */
  const [drafts, setDrafts] = useState<Draft[]>([])
  const scroller = useRef<HTMLDivElement>(null)
  const following = useRef(true)
  /** Whether the user reads higher up, and how many blocks the chat had then: those after them are new to the user. */
  const [away, setAway] = useState(false)
  const seen = useRef(0)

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
  // Pixel V of a running turn takes the colour of the agent of its account, the colour of running when it is gone.
  const worker = data.accounts.find(({ id }) => id === chat.lastTurn?.accountId)
  const workingColour = worker ? accountColour(worker) : 'var(--status-running)'

  // biome-ignore lint/correctness/useExhaustiveDependencies: another task starts at its end
  useLayoutEffect(() => {
    following.current = true
    setAway(false)
    turnId.current = null
    setFiles([])
    setShownFile(null)
    setAbout(null)
    setDrafts([])
    setPicked(null)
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
    const command = ownCommand(words)
    if (command) {
      setText('')
      return onCommand(command)
    }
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

  // ⌘L writes a message, ⌘. stops the agent, ⌘↓ goes to the latest message.
  const keys = useRef({ running, stop: () => {}, latest: () => {} })
  useEffect(() => {
    const mac = (bridge?.platform ?? 'darwin') === 'darwin'
    const press = (event: KeyboardEvent) => {
      const shortcut = shortcutOf(event, mac)
      if (shortcut === 'latest') {
        // In a field with words, ⌘↓ goes to the end of the words, as everywhere else.
        const field = document.activeElement
        if ((field instanceof HTMLTextAreaElement || field instanceof HTMLInputElement) && field.value) return
        event.preventDefault()
        return keys.current.latest()
      }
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
  /** Back to the end of the chat, which it follows again from there. */
  const toLatest = () => {
    const box = scroller.current
    if (!box) return
    following.current = true
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    box.scrollTo({ top: box.scrollHeight, behavior: still ? 'auto' : 'smooth' })
  }
  keys.current = { running, stop, latest: toLatest }

  const openFile = (file: TaskFile) => {
    setFiles((open) => (open.some((other) => isSameFile(other, file)) ? open : [...open, file]))
    setShownFile(file)
  }

  const closeFile = (file: TaskFile) => {
    const rest = files.filter((other) => !isSameFile(other, file))
    setFiles(rest)
    if (isSameFile(shownFile, file)) setShownFile(rest.at(-1) ?? null)
  }

  // The folders of the task, and the other repositories of its project that it may change as well.
  const project = data.projects.find(({ id }) => id === task.workspace.projectId)
  // Each named after its repository, also the task's own, while the project may be named after its product.
  const folders = foldersOf(project ? lastName(project.path) : 'This task', task.workspace.repositories)
  const others = (project?.repositories ?? []).filter(
    (path) => !task.workspace.repositories.some(({ repository }) => repository === path),
  )
  const also = (repository: string) => {
    setProblem(null)
    client
      .request('workspace.addRepository', { id: task.workspace.id, repository })
      .catch((error: unknown) => setProblem(messageOf(error)))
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
      {tabBar}

      <div className={styles.body}>
        <div className={styles.task}>
          {files.length > 0 && (
            <div className={styles.views} role="tablist">
              <ViewTab icon={iconChat} name="Chat" selected={shownFile === null} onSelect={() => setShownFile(null)} />
              {files.map((file) => (
                <ViewTab
                  key={fileKey(file)}
                  icon={iconFile}
                  name={file.artifact?.title ?? lastName(file.path)}
                  selected={isSameFile(shownFile, file)}
                  title={
                    file.artifact
                      ? file.artifact.title
                      : file.repository
                        ? `${file.path} in ${lastName(file.repository)}`
                        : file.path
                  }
                  onSelect={() => setShownFile(file)}
                  onClose={() => closeFile(file)}
                />
              ))}
            </div>
          )}
          {shownFile?.artifact && (
            <ArtifactView
              state={state}
              projectId={task.workspace.projectId}
              name={shownFile.artifact.name}
              title={shownFile.artifact.title}
              kind={shownFile.artifact.kind}
            />
          )}
          {shownFile !== null && !shownFile.artifact && (
            <DiffView
              state={state}
              workspaceId={task.workspace.id}
              repository={shownFile.repository}
              path={shownFile.path}
              version={version}
              onAsk={(lines) => setAbout(lines)}
            />
          )}
          <div
            ref={scroller}
            className={shownFile === null ? styles.scroll : styles.hidden}
            onScroll={(event) => {
              const box = event.currentTarget
              const below = box.scrollHeight - box.scrollTop - box.clientHeight
              following.current = below < FOLLOW_PX
              if (below > LATEST_PX === away) return
              if (!away) seen.current = blocks.length
              setAway(!away)
            }}
          >
            <Conversation
              blocks={blocks}
              nameOf={nameOf}
              turn={
                chat.lastTurn?.status === 'running'
                  ? { since: chat.lastTurn.createdAt, waiting: decisions.length > 0, colour: workingColour }
                  : null
              }
              folder={task.workspace.path}
              onContinue={goOn}
              onRun={runInTerminal}
              readAttachment={readAttachment}
              decider={{ chatId: chat.id, runs: data.deciderRuns, onRate: rate }}
              onArtifact={(artifact) => openFile(artifactTab(artifact))}
            />
            {readProblem && <p className={styles.problem}>{readProblem}</p>}
          </div>

          <div className={styles.dock}>
            {away && shownFile === null && (
              <LatestTab
                fresh={Math.max(0, blocks.length - seen.current)}
                working={chat.lastTurn?.status === 'running'}
                waiting={decisions.length > 0}
                colour={workingColour}
                onClick={toLatest}
              />
            )}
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
              mentions={mentions}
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
        <Slide open={panel.open} side="right" width={PANEL_WIDTH}>
          <ToolPanel
            state={state}
            workspaceId={task.workspace.id}
            {...{ folders, others, version, panel, onPanel, mac }}
            checks={lastChecks(blocks)}
            opened={shownFile}
            onOpen={openFile}
            onAlso={also}
          />
        </Slide>
      </div>
    </div>
  )
}

/**
 * The tab above the composer while the user reads higher up: back to the latest message, with Pixel V while the agent
 * works and how many messages came since. It stands in room kept free above the composer, so it covers no words.
 */
function LatestTab({
  fresh,
  working,
  waiting,
  colour,
  onClick,
}: {
  fresh: number
  working: boolean
  waiting: boolean
  colour: string
  onClick: () => void
}) {
  return (
    <button
      type="button"
      className={styles.latest}
      title="Go to the latest message"
      data-shortcut="⌘↓"
      onClick={onClick}
    >
      {working && <PixelV colour={colour} waiting={waiting} size={12} />}
      <span>{waiting ? 'Waits for you' : working ? 'Working' : 'Latest'}</span>
      {fresh > 0 && <span className={styles.fresh}>{fresh} new</span>}
      <Icon src={iconArrowDown} size={12} />
    </button>
  )
}
