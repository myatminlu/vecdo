import { type Automation, type AutomationRun, triggerWords } from '@vecdo/protocol'
import { useEffect, useState } from 'react'
import iconArrowUp from '../assets/icon-arrow-up.svg'
import iconClock from '../assets/icon-clock.svg'
import iconMore from '../assets/icon-more.svg'
import iconEdit from '../assets/icon-square-pen.svg'
import iconTrash from '../assets/icon-trash.svg'
import { Confirm } from '../parts/Confirm.tsx'
import { Button, Icon, Tile, Toggle } from '../parts/parts.tsx'
import { TaskMark } from '../parts/TaskMark.tsx'
import { useRowMenu } from '../parts/useRowMenu.tsx'
import type { EngineData, EngineState } from '../state/engine-state.ts'
import { FollowUpCard } from '../task/FollowUpCard.tsx'
import styles from './AutomationsPage.module.css'
import { modeName, newsWords, nextWords, type RunState, runState, runsByDay, runTime } from './plan.ts'
import { Recipes } from './Recipes.tsx'

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))
/** How many runs of each automation the page shows. All of them are on its own page. */
const RECENT = 20

/**
 * Automations: the tasks that Vecdo starts by itself at the times the user set, as the owner approved on 2026-12-09
 * ("automations", tab 2). Each with when it runs next, what it may do and how its last run went, a switch, and ··· with
 * Run now, Edit, Turn off and Delete; below them their runs by day, those that found nothing new quiet. Without any, the
 * recipes of "automations-daily" (tab 2) that fill in a new one.
 */
export function AutomationsPage({
  state,
  data,
  onOpen,
  onEdit,
  onNew,
}: {
  state: EngineState
  data: EngineData
  /** Opens the task of a run. */
  onOpen: (workspaceId: string) => void
  /** Opens an automation, to change it and see all its runs. */
  onEdit: (id: string) => void
  /** Makes a new one, filled in with one of the recipes or empty. */
  onNew: (recipe: number | null) => void
}) {
  const { client } = state
  const [runs, setRuns] = useState<(AutomationRun & { automation: Automation })[]>([])
  const [service, setService] = useState<{ supported: boolean; on: boolean } | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [removing, setRemoving] = useState<Automation | null>(null)
  const rowMenu = useRowMenu(220)
  const { automations } = data
  const followUps = data.followUps.filter(({ status }) => status === 'waiting' || status === 'failed')

  // The runs are read again whenever one of them changes, which the automations say with their last run.
  const changed = automations.map(({ id, lastRun }) => `${id}:${lastRun?.id ?? ''}:${lastRun?.status ?? ''}`).join()
  // biome-ignore lint/correctness/useExhaustiveDependencies: `changed` is what makes them be read again
  useEffect(() => {
    let gone = false
    Promise.all(
      automations.map((automation) =>
        client
          .request('automation.runs', { id: automation.id })
          .then((list) => list.slice(0, RECENT).map((run) => ({ ...run, automation }))),
      ),
    ).then(
      (lists) => !gone && setRuns(lists.flat()),
      (error: unknown) => !gone && setProblem(messageOf(error)),
    )
    return () => {
      gone = true
    }
  }, [client, changed])

  useEffect(() => {
    client.request('service.get', {}).then(setService, () => setService(null))
  }, [client])

  const act = (work: Promise<unknown>) =>
    work.then(
      () => setProblem(null),
      (error: unknown) => setProblem(messageOf(error)),
    )
  const runNow = (automation: Automation) =>
    client.request('automation.run', { id: automation.id, runId: crypto.randomUUID() }).then(
      (run) => {
        setProblem(run.status === 'started' ? null : `${automation.name}: ${run.reason ?? 'it could not start'}`)
        if (run.workspaceId && run.status === 'started') onOpen(run.workspaceId)
      },
      (error: unknown) => setProblem(messageOf(error)),
    )
  const actions = (automation: Automation) => [
    { key: 'run', icon: iconArrowUp, name: 'Run now', onPick: () => void runNow(automation) },
    { key: 'edit', icon: iconEdit, name: 'Edit', onPick: () => onEdit(automation.id) },
    {
      key: 'switch',
      icon: iconClock,
      name: automation.on ? 'Turn off' : 'Turn on',
      detail: automation.on ? 'Its times start nothing' : 'From now',
      onPick: () => void act(client.request('automation.switch', { id: automation.id, on: !automation.on })),
    },
    { key: 'delete', icon: iconTrash, name: 'Delete', danger: true, onPick: () => setRemoving(automation) },
  ]

  const projectOf = (automation: Automation) => data.projects.find(({ id }) => id === automation.projectId)
  const accountOf = (automation: Automation) => data.allAccounts.find(({ id }) => id === automation.accountId)

  return (
    <div className={styles.page}>
      <div className={automations.length === 0 ? styles.emptyContent : styles.content}>
        {automations.length > 0 && (
          <>
            <div className={styles.top}>
              <h1 className={styles.title}>Automations</h1>
              <span className={styles.space} />
              <Button onClick={() => onNew(null)}>New automation</Button>
            </div>
            <p className={styles.intro}>
              Tasks that Vecdo starts by itself, at the times you set or when something happens. Each run is a new task.
            </p>
          </>
        )}
        {automations.length > 0 && service && !service.supported && (
          <div className={styles.note}>
            <Icon src={iconClock} />
            <p className={styles.noteText}>
              Automations run while Vecdo runs. After your computer restarts, open Vecdo once, so that they go on.
            </p>
          </div>
        )}
        {service?.supported && !service.on && (
          <div className={styles.note}>
            <Icon src={iconClock} />
            <p className={styles.noteText}>
              Automations run while Vecdo runs. Turn on <b>Start when you log in</b>, so that they also run after your
              computer restarts.
            </p>
            <Button
              look="secondary"
              onClick={() => void act(client.request('service.set', { on: true }).then(setService))}
            >
              Turn on
            </Button>
          </div>
        )}
        {problem && <p className={styles.problem}>{problem}</p>}

        {followUps.length > 0 && (
          <section className={styles.once} aria-label="Follow-ups">
            <h2 className={styles.onceTitle}>
              Follow-ups <span className={styles.onceNote}>Planned by agents, each runs once in its chat</span>
            </h2>
            {followUps.map((followUp) => {
              const chat = data.chats.find(({ id }) => id === followUp.chatId)
              return (
                <FollowUpCard
                  key={followUp.id}
                  block={followUp}
                  {...(chat ? { task: chat.title, onOpen: () => onOpen(chat.workspaceId) } : {})}
                />
              )
            })}
          </section>
        )}

        {automations.length === 0 ? (
          <div className={styles.empty}>
            <span className={styles.emptyIcon}>
              <Icon src={iconClock} size={18} />
            </span>
            <h1 className={styles.title}>No automations yet</h1>
            <p className={styles.emptyText}>
              Vecdo starts a task by itself at the times you choose, with the account and model you choose. It may only
              report, ask before it changes something, or change code on one branch of its own.
            </p>
            <Button onClick={() => onNew(null)}>New automation</Button>
            <Recipes servers={data.servers} onPick={onNew} />
            <p className={styles.hint}>A recipe fills in a new automation, which you change before you create it.</p>
          </div>
        ) : (
          <>
            <div className={styles.list}>
              {automations.map((automation) => {
                const account = accountOf(automation)
                const last = automation.lastRun ? runState(automation.lastRun, data.chats) : null
                return (
                  <div key={automation.id} className={automation.on ? styles.row : styles.rowOff}>
                    <button type="button" className={styles.rowMain} onClick={() => onEdit(automation.id)}>
                      {account ? (
                        <Tile name={account.label} family={account.family} />
                      ) : (
                        <span className={styles.noTile} />
                      )}
                      <span className={styles.rowText}>
                        <span className={styles.rowName}>{automation.name}</span>
                        <span className={styles.rowDetail}>
                          {triggerWords(automation.trigger, automation.schedule)} ·{' '}
                          {projectOf(automation)?.name ?? 'Removed project'} · {modeName(automation.mode)}
                        </span>
                      </span>
                      <span className={styles.rowSide}>
                        <span className={styles.next}>{automation.stopped ? 'Turned off' : nextWords(automation)}</span>
                        {automation.stopped ? (
                          <span className={styles.failed} title={automation.stopped}>
                            {automation.stopped}
                          </span>
                        ) : (
                          last && <LastRun state={last.state} words={last.words} />
                        )}
                      </span>
                    </button>
                    <Toggle
                      on={automation.on}
                      label={`${automation.name} runs at its times`}
                      onChange={(on) => void act(client.request('automation.switch', { id: automation.id, on }))}
                    />
                    <button
                      type="button"
                      className={styles.more}
                      aria-label={`What to do with ${automation.name}`}
                      aria-haspopup="menu"
                      aria-expanded={rowMenu.openKey === automation.id}
                      onClick={(event) => rowMenu.open(automation.id, actions(automation), event.currentTarget)}
                    >
                      <Icon src={iconMore} />
                    </button>
                  </div>
                )
              })}
            </div>
            {runsByDay(runs).map(({ day, runs: ofDay }) => (
              <section key={day} className={styles.group} aria-label={day}>
                <div className={styles.heading}>
                  <span className={styles.headingTitle}>{day}</span>
                  <span className={styles.headingNote}>{ofDay.length}</span>
                </div>
                {ofDay.map((run) => {
                  const { state: how, words } = runState(run, data.chats)
                  const workspace = data.workspaces.find(({ id }) => id === run.workspaceId)
                  return (
                    <button
                      key={run.id}
                      type="button"
                      className={styles.runRow}
                      disabled={!workspace}
                      onClick={() => workspace && onOpen(workspace.id)}
                    >
                      <RunMark state={how} />
                      <span className={run.nothing ? styles.whatQuiet : styles.what}>
                        {run.automation.name}
                        {run.news.length > 0 && <span className={styles.news}> · {newsWords(run.news)}</span>}
                      </span>
                      <span className={stateClass(how)}>{words}</span>
                      {/* The branch of a run that found nothing new went with it. */}
                      <span className={styles.branch}>{run.nothing ? '' : (workspace?.branch ?? '')}</span>
                      <span className={styles.time}>{runTime(run)}</span>
                    </button>
                  )
                })}
              </section>
            ))}
          </>
        )}
      </div>
      {rowMenu.menu}
      {removing && (
        <Confirm
          title={`Delete ${removing.name}?`}
          action="Delete"
          onConfirm={() => client.request('automation.remove', { id: removing.id })}
          onClose={() => setRemoving(null)}
        >
          It starts nothing any more. The tasks of its runs stay, like other tasks.
        </Confirm>
      )}
    </div>
  )
}

const stateClass = (state: RunState) =>
  state === 'waiting'
    ? styles.waiting
    : state === 'running'
      ? styles.running
      : state === 'failed'
        ? styles.failed
        : styles.quiet

/** How a run is, with the marks of the tasks; a time that started nothing has a dashed ring. */
function RunMark({ state }: { state: RunState }) {
  if (state === 'skipped') return <span className={styles.skipped} title="Skipped" />
  return <TaskMark status={state} colour="var(--status-running)" done="var(--status-done)" />
}

function LastRun({ state, words }: { state: RunState; words: string }) {
  return (
    <span className={styles.last}>
      <RunMark state={state} />
      <span className={stateClass(state)}>{words}</span>
    </span>
  )
}
