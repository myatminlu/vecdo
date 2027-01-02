import { type Allowed, type Decision, withoutTaskLinks } from '@vecdo/protocol'
import { useCallback, useContext, useEffect, useState } from 'react'
import iconRepository from '../assets/icon-repository.svg'
import { AsideList } from '../bot/AsideList.tsx'
import { SetAside } from '../bot/aside.ts'
import { whoAnswered } from '../bot/plan.ts'
import type { MenuRow } from '../parts/Menu.tsx'
import { AccountTile, Icon, projectIcon } from '../parts/parts.tsx'
import { knowsFullPermission } from '../permission/plan.ts'
import type { BoxEntry } from '../shell/lead.ts'
import type { Task } from '../shell/plan.ts'
import type { EngineData, EngineState } from '../state/engine-state.ts'
import { LazyPicture } from '../task/ShownFiles.tsx'
import { pickedPicture } from '../task/shown.ts'
import { timeOfDay } from '../task/transcript.ts'
import { BotLog } from './BotLog.tsx'
import { DeciderLearned } from './DeciderLearned.tsx'
import { DeciderLog } from './DeciderLog.tsx'
import styles from './DecisionsPage.module.css'
import { DoneLog } from './DoneLog.tsx'
import { NeedsYou } from './NeedsYou.tsx'
import { byDay, decidedAt, FROM_TERMINAL, type LogPart, resultOf } from './plan.ts'

type Tab = 'needs' | 'aside' | 'decided' | 'done' | 'decider' | 'bot' | 'allowed'

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

/**
 * Screen "3 Decision Box": what needs the user, as in the sidebar and on the Board, what is set aside for them, what was
 * decided, by day, what was done without asking, and the commands that are always allowed. What waits is answered here, all
 * of it on one page, or in its chat.
 */
export function DecisionsPage({
  state,
  data,
  box = [],
  first,
  step = null,
  chatId = null,
  part = null,
  onOpen,
  onPutAway,
  onNote,
  handOver,
}: {
  state: EngineState
  data: EngineData
  /** What the Decision Box of the sidebar has (`boxOf`). */
  box?: readonly BoxEntry[]
  /**
   * What it opens with. When not given, what Vecdo Bot did for a `part` of that, else what needs the user, what is set
   * aside for them, or what was decided when nothing is.
   */
  first?: Tab | undefined
  /** The one that is open among what is set aside, by its decision. */
  step?: string | null | undefined
  /** The chat whose log it shows at first. */
  chatId?: string | null | undefined
  /** Opens with this part of what Vecdo Bot did. */
  part?: LogPart | null
  /** Opens the task of a decision. */
  onOpen: (workspaceId: string) => void
  /** Takes out of the Decision Box what the last answer of a chat asked at a time. */
  onPutAway?: (chatId: string, at: number) => void
  /** Says over all pages why an answer did not go, once they have left this one. */
  onNote?: (note: string) => void
  /** "Hand to Vecdo Bot" of a task, or "Take back from Vecdo Bot", as on the cards of its chat. */
  handOver?: (task: Task) => MenuRow | undefined
}) {
  const { client } = state
  // The same while the page shows, so that a picture that could not be read is not read again with every change.
  const read = useCallback((id: string) => client.request('attachment.read', { id }), [client])
  const aside = useContext(SetAside)?.list ?? []
  const waits = box.length > 0 ? 'needs' : aside.length > 0 ? 'aside' : 'decided'
  const [chosen, setTab] = useState<Tab>(first ?? (part ? 'bot' : waits))
  const [only, setOnly] = useState(part)
  const knows = data.settings !== null && knowsFullPermission(data.settings)
  const [decided, setDecided] = useState<Decision[] | null>(null)
  const [allowed, setAllowed] = useState<Allowed[] | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  /** Goes up when an always allowed command is removed, so that the list is read again. */
  const [removed, setRemoved] = useState(0)

  // A decision that is answered or dropped leaves the waiting ones, so the lists are read again then.
  // biome-ignore lint/correctness/useExhaustiveDependencies: `data.waiting` and `removed` are what make it read again
  useEffect(() => {
    let gone = false
    Promise.all([client.request('decision.list', {}), client.request('allowed.list', {})]).then(
      ([decisions, commands]) => {
        if (gone) return
        setDecided(decisions.filter((decision) => decision.status !== 'waiting'))
        setAllowed(commands.toReversed())
        setProblem(null)
      },
      (error: unknown) => !gone && setProblem(messageOf(error)),
    )
    return () => {
      gone = true
    }
  }, [client, data.waiting, removed])

  const remove = (id: string) =>
    client.request('allowed.remove', { id }).then(
      () => setRemoved((count) => count + 1),
      (error: unknown) => setProblem(messageOf(error)),
    )

  const workspaceOf = (chatId: string) => data.chats.find((chat) => chat.id === chatId)?.workspaceId
  const accountOf = (id: string) => data.allAccounts.find((account) => account.id === id)
  const projectOf = (id: string) => data.projects.find((project) => project.id === id)
  const tabs: { id: Tab; name: string }[] = [
    { id: 'needs', name: box.length > 0 ? `Needs you ${box.length}` : 'Needs you' },
    // With full permission nothing is put on that list: what was left out stands with what was decided.
    ...((knows && data.settings?.fullPermission !== true) || aside.length > 0
      ? [{ id: 'aside' as const, name: aside.length > 0 ? `Set aside ${aside.length}` : 'Set aside' }]
      : []),
    { id: 'decided', name: decided ? `Decided ${decided.length}` : 'Decided' },
    ...(knows ? [{ id: 'done' as const, name: 'Done without asking' }] : []),
    { id: 'decider', name: 'Decider' },
    ...(data.bot?.chatId ? [{ id: 'bot' as const, name: 'By the bot' }] : []),
    { id: 'allowed', name: allowed ? `Always allowed ${allowed.length}` : 'Always allowed' },
  ]
  const has = (tab: Tab) => tabs.some(({ id }) => id === tab)
  // The one that was open can go, like the list when full permission is turned on: what stood there is decided now.
  const tab = has(chosen) ? chosen : 'decided'

  return (
    <div className={styles.page}>
      <div className={styles.content}>
        <h1 className={styles.title}>Decision Box</h1>
        <p className={styles.intro}>
          What needs you stands first, here, in the sidebar and on the Board. Answer all of it right here, or each in
          its chat: it counts the same.{' '}
          {data.settings?.fullPermission
            ? 'Agents work until they are done. What nobody was asked about is written down here, and so is what they left out, with why.'
            : 'Agents work without asking, and stop only when something could lose data, go public or cost money.'}
        </p>
        <div className={styles.filter} role="tablist">
          {tabs.map(({ id, name }) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={tab === id}
              className={tab === id ? styles.chipSelected : styles.chip}
              onClick={() => setTab(id)}
            >
              {name}
            </button>
          ))}
        </div>
        {problem && <p className={styles.problem}>{problem}</p>}

        {tab === 'needs' && (
          <NeedsYou
            {...{ state, data, box, onOpen, onPutAway, onNote, handOver }}
            onAside={has('aside') ? () => setTab('aside') : null}
          />
        )}
        {tab === 'aside' && (
          <AsideList
            step={step}
            none={
              <p className={styles.empty}>
                Nothing is set aside for you. What only you can let an agent do, like a release, waits here while its
                task goes on with the rest.
              </p>
            }
          />
        )}
        {tab === 'done' && <DoneLog state={state} data={data} chatId={chatId} onOpen={onOpen} />}

        {tab === 'decided' && decided?.length === 0 && <p className={styles.empty}>Nothing has been decided yet.</p>}
        {tab === 'decided' &&
          byDay(decided ?? []).map(({ day, decisions }) => (
            <section key={day} className={styles.group} aria-label={day}>
              <div className={styles.heading}>
                <span className={styles.headingTitle}>{day}</span>
                <span className={styles.headingNote}>{decisions.length}</span>
              </div>
              <div className={styles.gap} />
              {decisions.map((decision) => {
                const account = accountOf(decision.accountId)
                const workspaceId = workspaceOf(decision.chatId)
                // The picture of the choice that was picked, as the owner chose on 2026-12-10, when it had one.
                const picture = pickedPicture(decision)
                return (
                  <button
                    key={decision.id}
                    type="button"
                    className={styles.row}
                    disabled={!workspaceId}
                    title={
                      withoutTaskLinks(
                        [decision.about && decision.title, decision.detail].filter(Boolean).join('\n'),
                      ) || undefined
                    }
                    onClick={() => workspaceId && onOpen(workspaceId)}
                  >
                    {account ? <AccountTile account={account} /> : <span className={styles.noTile} />}
                    {picture && (
                      <span className={styles.picked} title={picture.title ?? undefined}>
                        <LazyPicture file={picture.file} read={read} className={styles.pickedFrame} />
                      </span>
                    )}
                    {/* What the agent said its command does, when it said it, else the question. */}
                    <span className={styles.what}>{decision.about ?? decision.title}</span>
                    {decision.fromTerminal && <span className={styles.fromTerminal}>{FROM_TERMINAL}</span>}
                    {decision.byBot && (
                      <span
                        className={styles.fromTerminal}
                        title={decision.bot?.why ?? decision.bot?.left ?? undefined}
                      >
                        {whoAnswered(decision)}
                      </span>
                    )}
                    <span className={styles.result}>{resultOf(decision)}</span>
                    <span className={styles.time}>{timeOfDay(decidedAt(decision))}</span>
                  </button>
                )
              })}
            </section>
          ))}

        {tab === 'decider' && data.settings && (
          <DeciderLearned state={state} mode={data.settings.decider.mode} runs={data.deciderRuns} />
        )}
        {tab === 'decider' && (
          <DeciderLog
            runs={data.deciderRuns}
            decisions={[...(decided ?? []), ...data.waiting]}
            onRate={async (run, rating, wanted, why) => {
              await client.request('decider.rate', { id: run.id, rating, wanted, why })
            }}
          />
        )}

        {tab === 'bot' && (
          <BotLog
            state={state}
            data={data}
            decisions={[...(decided ?? []), ...data.waiting]}
            part={only}
            onAll={() => setOnly(null)}
            onOpen={onOpen}
          />
        )}

        {tab === 'allowed' && allowed?.length === 0 && (
          <p className={styles.empty}>
            Nothing is always allowed. "Always allow in this project" on a permission adds its command here.
          </p>
        )}
        {tab === 'allowed' && allowed && allowed.length > 0 && (
          <section className={styles.group} aria-label="Always allowed">
            <div className={styles.gap} />
            {allowed.map((command) => {
              const project = projectOf(command.projectId)
              return (
                <div key={command.id} className={styles.allowedRow}>
                  <Icon src={project ? projectIcon(project) : iconRepository} />
                  <span className={command.detail ? styles.command : styles.what} title={command.title}>
                    {command.detail ?? command.title}
                  </span>
                  <span className={styles.result}>{project?.name ?? 'A project that was removed'}</span>
                  <button type="button" className={styles.remove} onClick={() => void remove(command.id)}>
                    Remove
                  </button>
                </div>
              )
            })}
          </section>
        )}
      </div>
    </div>
  )
}
