import type { EngineClient } from '@vecdo/client'
import {
  type Account,
  FAMILY_NAMES,
  namesOf,
  type Params,
  type Project,
  type Settings,
  type StaysYours,
  staysList,
  WAITS_FOR_YOU,
} from '@vecdo/protocol'
import { type ReactNode, useContext, useEffect, useRef, useState } from 'react'
import iconAgents from '../assets/icon-agents.svg'
import { Everything } from '../bot/everything.ts'
import { base64Of } from '../composer/attachments.ts'
import { MODEL_LOGOS } from '../composer/ModelMenu.tsx'
import { MERGE_WARNING } from '../decider/plan.ts'
import { bridge } from '../engine.ts'
import { Menu, type MenuSection } from '../parts/Menu.tsx'
import { Button, logoColour, Toggle } from '../parts/parts.tsx'
import {
  FullAccessEverywhere,
  GiveEveryProject,
  isFullAccessUsed,
  WithoutFullAccess,
} from '../permission/FullAccess.tsx'
import { AsksLess, PermissionHere, Risk, TurnOn, Ways } from '../permission/FullPermission.tsx'
import { OwnWordRow } from '../permission/OwnWordRow.tsx'
import {
  ASKED_WITH_ACCESS,
  beganWords,
  type Does,
  givesMore,
  knowsFullPermission,
  LEVELS,
  type Level,
  levelOf,
  stillUnguarded,
  toLevel,
  withFullAccess,
  withFullPermission,
  withOwnWord,
} from '../permission/plan.ts'
import { useUpdateRestart, WhatsNew } from '../shell/UpdateCard.tsx'
import { pageVersion, updateRow } from '../shell/update-plan.ts'
import { type EngineState, useEngineData } from '../state/engine-state.ts'
import { BotEverything } from './BotEverything.tsx'
import { setKeepKeyboard, useKeepKeyboard } from './keyboard.ts'
import page from './page.module.css'
import { ANSWER_AFTER, answerAfterLabel, reviewerChoices, reviewerLabel } from './plan.ts'
import { Choice, FixedValue, SettingsFold, SettingsHeading, SettingsList, SettingsRow } from './rows.tsx'
import { useStartAtLogin } from './start-at-login.ts'
import risk from './WhenToAsk.module.css'

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

/** Changes settings of the engine, and says why when it cannot. */
function useChange(state: EngineState) {
  const [problem, setProblem] = useState<string | null>(null)
  const run = (does: Promise<unknown>) => {
    setProblem(null)
    does.catch((error: unknown) => setProblem(messageOf(error)))
  }
  const change = (changes: Params<'settings.set'>) => run(state.client.request('settings.set', changes))
  return { problem, change, run }
}

/** General: what Vecdo does by itself, which the user turns on. */
export function GeneralPage({
  state,
  settings,
  accounts,
}: {
  state: EngineState
  settings: Settings
  accounts: Account[]
}) {
  const { problem, change } = useChange(state)
  const [choosing, setChoosing] = useState(false)
  const reviewerChoice = useRef<HTMLButtonElement>(null)
  /** Whether Vecdo starts with the session of the user. */
  const [service, setService] = useStartAtLogin(state.client)
  const [serviceProblem, setServiceProblem] = useState<string | null>(null)
  /** Whether the Mac stays awake with its lid closed. `null` off macOS, or until the app has said it. */
  const [lid, setLid] = useState<boolean | null>(null)
  useEffect(() => {
    let gone = false
    bridge?.lidAwake().then(
      (now) => !gone && setLid(now),
      () => {},
    )
    return () => {
      gone = true
    }
  }, [])
  const turnLid = (on: boolean) => {
    setServiceProblem(null)
    bridge?.lidAwake(on).then(
      (now) => {
        setLid(now)
        if (now !== on) setServiceProblem('macOS did not change it, so it stays as it was.')
      },
      (error: unknown) => setServiceProblem(messageOf(error)),
    )
  }
  const startAtLogin = (on: boolean) => {
    setServiceProblem(null)
    setService(on).catch((error: unknown) => setServiceProblem(messageOf(error)))
  }
  /** Only a Mac lets an app that an agent started take the keyboard this way. */
  const macOS = (bridge?.platform ?? 'darwin') === 'darwin'
  const keepsKeyboard = useKeepKeyboard()
  const { reviewer, docker, leftRunning } = settings
  const sections: MenuSection[] = [
    {
      key: 'same',
      searched: true,
      rows: [
        {
          key: 'same',
          icon: iconAgents,
          name: 'The agent that did the work',
          selected: reviewer === null,
          onPick: () => change({ reviewer: null }),
        },
      ],
    },
    ...reviewerChoices(accounts).map(({ account, models }) => ({
      key: account.id,
      heading: `${FAMILY_NAMES[account.family]} ${account.label}`,
      searched: true,
      rows: models.map((model) => ({
        key: model.id,
        icon: MODEL_LOGOS[account.family] ?? iconAgents,
        iconColour: MODEL_LOGOS[account.family] ? logoColour(account.family) : undefined,
        name: model.name,
        detail: model.isDefault ? 'Default' : undefined,
        selected: reviewer?.accountId === account.id && reviewer.model === model.id,
        onPick: () => change({ reviewer: { accountId: account.id, model: model.id } }),
      })),
    })),
  ]
  return (
    <div className={page.page}>
      <div className={page.content}>
        <h1 className={page.title}>General</h1>
        <SettingsHeading title="Connected accounts" />
        <SettingsList>
          <SettingsRow
            name="Go on with another account at a limit"
            detail="Only with an account of the same agent that has more left. Never with an API key."
            control={
              <Toggle
                on={settings.autoSwitch}
                label="Go on with another account at a limit"
                onChange={(on) => change({ autoSwitch: on })}
              />
            }
          />
        </SettingsList>
        {macOS && (
          <>
            <SettingsHeading title="While you type" />
            <SettingsList>
              <SettingsRow
                name="Keep the keyboard"
                detail="When an app that an agent started, like an emulator, takes the keys while you type, Vecdo comes back in front."
                control={
                  <Toggle on={keepsKeyboard} label="Keep the keyboard while you type" onChange={setKeepKeyboard} />
                }
              />
            </SettingsList>
          </>
        )}
        <SettingsHeading title="While you are away" />
        <SettingsList>
          <SettingsRow
            name="Go on when a limit resets"
            detail="A task that a limit stopped goes on with the same account when it resets. Never with an API key."
            control={
              <Toggle
                on={settings.goOnAtReset}
                label="Go on when a limit resets"
                onChange={(on) => change({ goOnAtReset: on })}
              />
            }
          />
          <SettingsRow
            name="Go on after a restart"
            detail="A task that a shutdown of Vecdo or of the computer cut off goes on when Vecdo runs again."
            control={
              <Toggle
                on={settings.goOnAfterRestart}
                label="Go on after a restart"
                onChange={(on) => change({ goOnAfterRestart: on })}
              />
            }
          />
          <SettingsRow
            name="Tell a chat about the tasks it started"
            detail="Vecdo wakes it when one finishes, asks or fails, with the same account: with an API key as far as its budget."
            control={
              <Toggle
                on={settings.wakeLeads ?? true}
                label="Tell a chat about the tasks it started"
                onChange={(on) => change({ wakeLeads: on })}
              />
            }
          />
          {service?.supported && (
            <SettingsRow
              name="Start with your computer"
              detail={
                bridge?.platform === 'win32'
                  ? 'Vecdo starts with Windows, without its window, so that automations run. It is next to the clock then.'
                  : 'When you sign in to it, and again after a crash, so that work goes on without opening Vecdo.'
              }
              control={<Toggle on={service.on} label="Start with your computer" onChange={startAtLogin} />}
            />
          )}
          <SettingsRow
            name="Keep the computer awake"
            detail={
              lid === null
                ? 'While agents work or wait for a limit. With the lid closed it still sleeps, unless it is plugged in with a screen.'
                : 'While agents work or wait for a limit. With the lid closed it still sleeps, unless the next switch is on.'
            }
            control={
              <Toggle
                on={settings.keepAwake}
                label="Keep the computer awake"
                onChange={(on) => change({ keepAwake: on })}
              />
            }
          />
          {lid !== null && (
            <SettingsRow
              name="Even with the lid closed"
              detail="Asks for the password of your Mac. It then does not sleep by itself at all, also in a bag, until you turn this off. Keep it plugged in."
              control={<Toggle on={lid} label="Stay awake with the lid closed" onChange={turnLid} />}
            />
          )}
        </SettingsList>
        {serviceProblem && <p className={page.problem}>{serviceProblem}</p>}
        {/* As the owner chose on 2027-01-02. An engine from before that does not say it. */}
        {leftRunning && (
          <>
            <SettingsHeading title="What tasks leave running" />
            <SettingsList>
              <SettingsRow
                wrap
                name="Stop it once nobody uses it"
                detail="Servers, containers and emulators that a task started, after 30 minutes without use. Nothing is deleted, and the chat says what it was."
                control={
                  <Toggle
                    on={leftRunning.ends}
                    label="Stop it once nobody uses it"
                    onChange={(ends) => change({ leftRunning: { ends } })}
                  />
                }
              />
            </SettingsList>
          </>
        )}
        {/* As the owner asked on 2026-12-29. An engine from before that does not say it. */}
        {docker && (
          <>
            <SettingsHeading title="Docker" />
            <SettingsList>
              <SettingsRow
                wrap
                name="Open Docker when work needs it"
                detail="Vecdo opens it and starts the project's own containers, like its database. It installs and removes nothing."
                control={
                  <Toggle
                    on={docker.opens}
                    label="Open Docker when work needs it"
                    onChange={(opens) => change({ docker: { ...docker, opens } })}
                  />
                }
              />
              {docker.opens && (
                <SettingsRow
                  wrap
                  name="Close it again after the work"
                  detail="Only when Vecdo opened it, nothing of yours runs in it, and nobody used it for 10 minutes."
                  control={
                    <Toggle
                      on={docker.closes}
                      label="Close Docker again after the work"
                      onChange={(closes) => change({ docker: { ...docker, closes } })}
                    />
                  }
                />
              )}
            </SettingsList>
          </>
        )}
        <SettingsHeading title="Changes" />
        <SettingsList>
          <SettingsRow
            name="Review what a task changed"
            detail="After the checks pass, an agent in a clean session looks at the changes. It uses a little of a plan."
            control={
              <Toggle
                on={settings.review}
                label="Review what a task changed"
                onChange={(on) => change({ review: on })}
              />
            }
          />
          <SettingsRow
            name="Who reviews"
            detail="Another agent, best of another kind, finds more than the one that did the work."
            control={
              <Choice
                ref={reviewerChoice}
                label={reviewerLabel(settings, accounts)}
                open={choosing}
                onClick={() => setChoosing(!choosing)}
              />
            }
          />
        </SettingsList>
        {choosing && (
          <Menu
            anchor={reviewerChoice}
            align="right"
            search="Search accounts and models"
            sections={sections}
            onClose={() => setChoosing(false)}
          />
        )}
        {problem && <p className={page.problem}>{problem}</p>}
        <UpdatesSection client={state.client} goOnAfterRestart={settings.goOnAfterRestart} />
        <HelpSection state={state} />
      </div>
    </div>
  )
}

/**
 * Help: one file for whoever helps the user, like the friend who tries Vecdo on Windows and sends it to the owner. What
 * is in it is in diagnostics.ts of the engine. Only in the app, which saves it where the user chooses.
 */
function HelpSection({ state }: { state: EngineState }) {
  const [said, setSaid] = useState<string | null>(null)
  // The task that the file holds, which the user sees first and can leave out: the newest, looked up again whenever the
  // window comes back, as the user may have worked meanwhile.
  const [task, setTask] = useState<{ turnId: string; title: string } | null>(null)
  const [withTask, setWithTask] = useState(true)
  // What the file holds, shown before it is saved, and saved exactly so.
  const [shown, setShown] = useState<{ name: string; text: string } | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (!bridge) return
    let gone = false
    const look = () =>
      void state.client.request('diagnostics.task', {}).then(
        (found) => !gone && setTask(found),
        () => {}, // it stays as it was
      )
    look()
    window.addEventListener('focus', look)
    return () => {
      gone = true
      window.removeEventListener('focus', look)
    }
  }, [state.client])
  if (!bridge) return null
  const collect = async () => {
    setSaid(null)
    setBusy(true)
    try {
      const status = await bridge?.updates.status()
      const electron = /Electron\/([\d.]+)/.exec(navigator.userAgent)?.[1]
      const client = `Vecdo ${status?.version ?? 'unknown'}${electron ? `, Electron ${electron}` : ''}`
      // Only the task that the user saw, never one that started since.
      const turnId = task && withTask ? task.turnId : null
      setShown(await state.client.request('diagnostics.collect', { client, turnId }))
    } catch (error) {
      setSaid(messageOf(error))
    } finally {
      setBusy(false)
    }
  }
  const save = async () => {
    if (!shown) return
    try {
      if (await bridge?.saveFile(shown.name, base64Of(new TextEncoder().encode(shown.text)), { onlyMe: true })) {
        setShown(null)
        setSaid('Saved. Send this file to whoever helps you.')
      }
    } catch (error) {
      setSaid(messageOf(error))
    }
  }
  return (
    <>
      <SettingsHeading title="Help" />
      <SettingsList>
        <SettingsRow
          name="Save diagnostics"
          wrap
          detail="One file for whoever helps you: the versions, the data guard, the agents found, and the task below with its logs, shortened. Vecdo hides the secrets it finds. Look through it before you send it."
          control={
            <Button look="secondary" disabled={busy} onClick={() => void collect()}>
              {busy ? 'Collecting…' : 'Show…'}
            </Button>
          }
        />
        <SettingsRow
          name="With the task"
          wrap
          detail={task ? `“${task.title}”, your newest task.` : 'No task yet.'}
          control={
            <Toggle
              on={withTask && task !== null}
              label="With the task"
              disabled={!task || busy}
              onChange={(on) => {
                setWithTask(on)
                setShown(null) // what was shown is no longer what would be saved
              }}
            />
          }
        />
      </SettingsList>
      {shown && (
        <>
          <section className={page.preview} aria-label="What the file holds">
            <pre className={page.previewText}>{shown.text}</pre>
          </section>
          <div className={page.previewActions}>
            <Button look="ghost" onClick={() => setShown(null)}>
              Cancel
            </Button>
            <Button look="secondary" onClick={() => void save()}>
              Save…
            </Button>
          </div>
        </>
      )}
      {said && <p className={page.problem}>{said}</p>}
    </>
  )
}

/** How long "Checking…" shows at least after a click. */
const CHECKING_MS = 700

/** Updates: the version of Vecdo, a new one that is ready, and whether Vecdo looks for them by itself. Only in the app. */
function UpdatesSection({ client, goOnAfterRestart }: { client: EngineClient; goOnAfterRestart: boolean }) {
  const { status, restart, dialog, problem } = useUpdateRestart(goOnAfterRestart, client)
  const refreshed = useRef(false)
  useEffect(() => {
    if (refreshed.current) return
    if (status?.state.kind === 'ready' && status.waitingFor === null && status.auto) {
      refreshed.current = true
      bridge?.updates.check()
    }
  }, [status?.state.kind, status?.waitingFor, status?.auto])
  const [asked, setAsked] = useState(false)
  useEffect(() => {
    if (!asked) return
    const timer = setTimeout(() => setAsked(false), CHECKING_MS)
    return () => clearTimeout(timer)
  }, [asked])
  const check = () => {
    setAsked(true)
    bridge?.updates.check()
  }
  // "Checked 12 minutes ago" goes on counting.
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000)
    return () => clearInterval(timer)
  }, [])
  if (!status) return null
  // A check is often done in an instant: the button says so long enough to be read, after a click on it.
  const row = updateRow(
    asked && status.state.kind === 'idle' ? { ...status, state: { kind: 'checking' } } : status,
    now,
  )
  const { button } = row
  return (
    <>
      <SettingsHeading title="Updates" />
      <SettingsList>
        <SettingsRow
          name={row.name}
          wrap={row.wrap}
          detail={
            row.whatsNew ? (
              <>
                {row.detail} <WhatsNew version={pageVersion(status)}>{row.link ?? "What's new"}</WhatsNew>
              </>
            ) : row.done !== undefined ? (
              <>
                {row.detail}
                <progress className={page.download} value={row.done} max={1} aria-label="Download of the new version" />
              </>
            ) : (
              row.detail
            )
          }
          control={
            button && (
              <span className={page.rowActions}>
                {status.state.kind === 'ready' && status.waitingFor === null && (
                  <Button look="ghost" onClick={check}>
                    Check again
                  </Button>
                )}
                <Button
                  look="secondary"
                  disabled={button.disabled}
                  onClick={() =>
                    button.does === 'check' ? check() : restart(status.waitingFor === null ? 'ask' : 'now')
                  }
                >
                  {button.label}
                </Button>
              </span>
            )
          }
        />
        {status.state.kind !== 'unsupported' && (
          <SettingsRow
            name="Update by itself"
            detail="Downloads new versions in the background, and asks before it restarts."
            control={<Toggle on={status.auto} label="Update by itself" onChange={(on) => bridge?.updates.auto(on)} />}
          />
        )}
      </SettingsList>
      {problem && <p className={page.problem}>{problem}</p>}
      {dialog}
    </>
  )
}

/**
 * What agents do without asking, what they ask and what Vecdo never lets them do, as the owner decided on 2026-12-10:
 * freedom, with the risk said in clear words, and only the truly critical asked.
 */
const RISK: { look: 'done' | 'asked' | 'never'; title: string; items: string[] }[] = [
  {
    look: 'done',
    title: 'Done, then told',
    items: [
      'Read anything, also outside the task: files, git and its remotes, cloud tools and databases with queries that only read. Not passwords and keys, which are asked.',
      'Change, add and delete the files of the task. Undo brings back what a message changed.',
      'Install packages and run tests, builds and servers. Settings › Storage shows what they leave and cleans it.',
      'Use Docker and docker compose, on a Mac. A container sees only the folders of the task, and what another task or you made is not stopped, changed or removed. What Vecdo does not know of Docker, it refuses.',
      'Change and reset a database that is surely on this computer: a server here, a container of your Docker or a file of the task. The chat says what went and how to make it again. Behind a tunnel or where Vecdo cannot tell, it is asked.',
      "Push the task's own branch and open its pull request, unless you turn that on under Ask before.",
      'In the data guard, run a script that Vecdo cannot read first, unless you turn that on under Ask before. The chat lists all of them when the work is done.',
      "Move a branch forward to the server's commits, like git pull --ff-only, and open pages of this computer in a browser.",
      'Work with an API key that you chose, as far as the monthly budget that you set for it.',
    ],
  },
  {
    look: 'asked',
    title: 'Asked first',
    items: [
      'Deploying, publishing and releasing: what leaves this computer for good.',
      'Deleting or changing a database elsewhere, like staging or production.',
      'Pushing to main, other shared branches or another server, and merging, as you set it under Ask before. So is changing to which server git pushes.',
      'Force pushing, rewriting git history and deleting branches on the server, unless Vecdo kept what goes first and its switch under Ask before is off.',
      'Running a script from the internet, like curl … | sh, and with Full access, once for each task, one that neither Vecdo nor an AI can read to its end.',
      'In the data guard, changing or deleting your files outside the task, and a container that reaches more than the folders of the task, which then runs outside it.',
      'Showing a password, a key or a token, like gh auth token or a file in ~/.ssh.',
      'Spending money, like AI credits or an API key without a monthly budget, and sites in the browser where you are signed in.',
    ],
  },
  {
    look: 'never',
    title: 'Never',
    items: [
      'In the data guard, reading the files of Vecdo itself, like engine.json and its database, with which a task could act as you, and files with passwords, keys and tokens.',
      'Changing the settings and hooks of git or what starts programs, like LaunchAgents and the files of your shell.',
      'Typing a password, a code or the number of a card in the browser of the task.',
      'The Decider deciding about production, deleting, money, keys, passwords or accounts.',
    ],
  },
]

/** What agents do, in groups, each with a dot of its colour. */
function Groups({ groups }: { groups: readonly (Omit<Does, 'look'> & { look: Does['look'] | 'asked' })[] }) {
  return (
    <>
      {groups.map(({ look, title, items }) => (
        <div key={look} className={page.gapBelow}>
          <SettingsList label={title}>
            <div className={risk.group}>
              <span className={risk.groupTitle}>
                <span className={`${risk.dot} ${risk[look]}`} />
                {title}
              </span>
              <ul className={risk.items}>
                {items.map((item) => (
                  <li key={item} className={risk.item}>
                    {item}
                  </li>
                ))}
              </ul>
            </div>
          </SettingsList>
        </div>
      ))}
    </>
  )
}

/** What agents do while they ask the user first, with all that they may. */
function WhatTheyMayDo() {
  return (
    <>
      <Groups groups={RISK} />
      <p className={page.note}>
        A project with Full access has no data guard, like in your own terminal. There agents ask only before{' '}
        {ASKED_WITH_ACCESS}.
      </p>
    </>
  )
}

/** What agents stop for while they ask the user first. */
function AskBefore({ ask, change }: { ask: Settings['askBefore']; change: (changes: Partial<Settings>) => void }) {
  return (
    <>
      <SettingsHeading title="Ask before" />
      <SettingsList>
        <SettingsRow
          name="Pushing its own branch and opening its pull request"
          detail="It can be deleted or closed again, so this is off at first."
          wrap
          control={
            <Toggle
              on={ask.branch}
              label="Ask before pushing its own branch and opening its pull request"
              onChange={(on) => change({ askBefore: { ...ask, branch: on } })}
            />
          }
        />
        <SettingsRow
          name="Pushing other branches, merging and deploying"
          detail="Before an agent pushes to a branch like main or to another server, merges a pull request or deploys."
          wrap
          control={
            <Toggle
              on={ask.push}
              label="Ask before pushing other branches, merging and deploying"
              onChange={(on) => change({ askBefore: { ...ask, push: on } })}
            />
          }
        />
        <SettingsRow
          name="Publishing"
          detail="Before an agent publishes something, like a package."
          wrap
          control={
            <Toggle
              on={ask.publish}
              label="Ask before publishing"
              onChange={(on) => change({ askBefore: { ...ask, publish: on } })}
            />
          }
        />
        <SettingsRow
          name="Git history that Vecdo kept first"
          detail="Deleting or moving a branch, dropping a stash, removing a worktree of the task, a forced push of a task's own branch and deleting a merged branch on the server. Off: Vecdo keeps what goes, checks that it can be put back, and goes on without asking. Undo for 7 days. Never the main branch, release branches or tags."
          wrap
          control={
            <Toggle
              on={ask.backedUp ?? false}
              label="Ask before git history that Vecdo kept first goes"
              onChange={(on) => change({ askBefore: { ...ask, backedUp: on } })}
            />
          }
        />
        <SettingsRow
          name="Scripts that Vecdo cannot read first"
          detail="Like a script that a variable names. Off: in the data guard they run without asking, and the chat lists them when the work is done. With Full access an AI reads them first, and Vecdo asks once for each task about what that leaves. A push or a change of a database elsewhere that such a script hides shows only in that list. Always asked: what the command itself shows, like a push to main, and scripts from the internet, like curl … | sh."
          wrap
          control={
            <Toggle
              on={ask.unread ?? false}
              label="Ask before scripts that Vecdo cannot read first"
              onChange={(on) => change({ askBefore: { ...ask, unread: on } })}
            />
          }
        />
        <SettingsRow
          name="Deleting files or data, and git history that Vecdo could not keep"
          detail="It cannot be undone, so it is always asked. Not a database on this computer: Vecdo tells you what went and how to make it again."
          wrap
          control={<FixedValue>Always on</FixedValue>}
        />
        <SettingsRow
          name="Spending money"
          detail="AI credits, and an API key without a monthly budget. One with a budget is used as far as that without asking."
          wrap
          control={<FixedValue>Always on</FixedValue>}
        />
      </SettingsList>
    </>
  )
}

/**
 * What nobody but the user does, however freely agents work, for the list of what stays theirs. `everywhere`: with Full
 * access that is only what a command shows: tools and buttons go without a question there, and so does what pays.
 */
function AlwaysYours({ everywhere = false }: { everywhere?: boolean }) {
  return (
    <>
      <SettingsRow
        name={
          everywhere ? 'Deleting with a command what Vecdo cannot keep first' : 'Deleting what Vecdo cannot keep first'
        }
        detail="Like a database elsewhere or a repository on GitHub, which no Undo brings back."
        wrap
        control={<FixedValue>Only when you ask for it</FixedValue>}
      />
      {everywhere ? (
        <SettingsRow
          name="Showing a password, a key or a token with a command"
          detail="A script can read them all the same, because no data guard holds it."
          wrap
          control={<FixedValue>Always yours</FixedValue>}
        />
      ) : (
        <SettingsRow
          name="Paying, signing in, passwords and keys"
          detail="Agents name once, at the start, what they need of it. An API key they use up to the monthly budget that you set for it."
          wrap
          control={<FixedValue>Always yours</FixedValue>}
        />
      )}
    </>
  )
}

/**
 * Whether the Decider merges for them, and what it goes by. `kept`: where they keep merging for themselves, which counts
 * more than that, so nobody turns it on and then waits for a merge that never comes.
 */
function mergeSays({ mode, merge }: Settings['decider'], kept: StaysYours = 'nowhere'): string {
  const isOn = mode === 'on' && merge
  if (kept === 'all')
    return `${isOn ? 'It is on, but merges nothing' : 'It is off, and would merge nothing'}: under Full access you keep merging for yourself everywhere.`
  const when = 'when the agent of its task asks and every check of Vecdo and of GitHub has passed on it'
  const but = kept === 'web' ? ', but not in web frontends, where you keep merging for yourself' : ''
  return isOn
    ? `It is on: the Decider may merge a pull request ${when}${but}. ${MERGE_WARNING}`
    : `It is off, so a finished pull request waits until you ask for its merge. On, the Decider may merge one ${when}${but}. ${MERGE_WARNING}`
}

/**
 * What of the main branch and of releases stays the user's with full permission. Work waited longest for merges, so what
 * can do them without the user when all is green stands right beside them.
 */
function WhenAsked({ settings, change }: { settings: Settings; change: (changes: Partial<Settings>) => void }) {
  const here = useContext(PermissionHere)
  const { askBefore: ask, decider, fullAccess } = settings
  // What they keep there nothing here lets go, whatever these say.
  const kept = staysList(fullAccess, null) ? ' What you keep for yourself under Full access stays yours even then.' : ''
  return (
    <>
      <SettingsRow
        name="Push to main, merge and deploy only when I ask for it"
        detail={`Off: agents do that too, also what goes live, and nothing takes it back.${kept}`}
        wrap
        control={
          <Toggle
            on={ask.push}
            label="Push to main, merge and deploy only when I ask for it"
            onChange={(on) => change({ askBefore: { ...ask, push: on } })}
          />
        }
      />
      {decider && ask.push && here?.openDecider && (
        <SettingsRow
          name="Merge when everything is green"
          detail={mergeSays(decider, fullAccess?.merge)}
          wrap
          control={
            <Button look="secondary" onClick={here.openDecider}>
              Open Decider
            </Button>
          }
        />
      )}
      <SettingsRow
        name="Publish only when I ask for it"
        detail={`Off: agents publish too, like a package or a release, and nothing takes it back.${kept}`}
        wrap
        control={
          <Toggle
            on={ask.publish}
            label="Publish only when I ask for it"
            onChange={(on) => change({ askBefore: { ...ask, publish: on } })}
          />
        }
      />
    </>
  )
}

/** Which agents no data guard holds although it is back for the others: those that work, and those that did not end. */
function stillWords(still: ReturnType<typeof stillUnguarded>): string {
  const [works, stopped] = [still.filter((one) => !one.stopped), still.filter((one) => one.stopped)]
  const names = (those: typeof still) => namesOf(those.map(({ name }) => ({ name: `“${name}”` })))
  const goesOn =
    works.length === 1
      ? 'goes on without the data guard until its answer ends. Stop it to end that sooner.'
      : 'go on without the data guard until their answers end. Stop them to end that sooner.'
  const isThere =
    stopped.length === 1
      ? 'was told to stop, but its agent has not ended yet, and no data guard holds it.'
      : 'were told to stop, but their agents have not ended yet, and no data guard holds them.'
  return [works.length > 0 && `${names(works)} ${goesOn}`, stopped.length > 0 && `${names(stopped)} ${isThere}`]
    .filter(Boolean)
    .join(' ')
}

/** What becomes of a step that stays theirs, under the list of these. */
const LEFT_OUT =
  'A step that stays yours is left out until you ask for it in your own words: the agent goes on with all the rest, and Vecdo shows you the step once, with why. Mostly a “yes” is enough then.'
/** What is not theirs any more with Full access, where they look for it: right under the list of what is. */
const NOT_HELD = {
  lead: 'Not held back with Full access: paying and signing in.',
  text: 'A command, a tool or a button that does it goes without a question, and so does a tool or a button that deletes. Where that can cost you something, leave the project out under “Different in”. An API key they use up to the monthly budget that you set for it. Only the sign-in to an MCP server in Vecdo is always yours.',
}

/** Where the user sees afterwards what nobody asked them about. */
function WhatWasDone() {
  const here = useContext(PermissionHere)
  return (
    <>
      <SettingsHeading title="What was done" />
      <SettingsList label="What was done">
        <SettingsRow
          name="What was done without asking"
          detail="Every step that no one was asked about: when, by which task, the whole command, and Undo where Vecdo kept something first."
          wrap
          control={
            <Button look="secondary" onClick={() => here?.openLog(null)}>
              Open
            </Button>
          }
        />
      </SettingsList>
    </>
  )
}

/** To be asked nothing for a while, which is Vecdo Bot's and no level: it answers in the place of the user. */
function ForAWhile() {
  const here = useContext(Everything)
  if (!here?.on) return null
  return (
    <>
      <SettingsHeading title="Vecdo Bot, for a while" />
      <SettingsList label="Vecdo Bot, for a while">
        <BotEverything />
      </SettingsList>
    </>
  )
}

/**
 * Where it is another way than in all other projects. Each project has the same choice on its own page. `children`: rows
 * of more that can be different, after those.
 */
function InOneProject({
  settings,
  projects,
  children,
}: {
  settings: Settings
  projects: readonly Project[]
  children: ReactNode
}) {
  const own = withOwnWord(projects)
  if (own.length === 0 && !children) return null
  const hasAccess = !settings.fullAccess?.all && projects.some((one) => !one.computer && one.access === 'full')
  return (
    <>
      <SettingsHeading
        title="Different in"
        note={`Every other project is as above${hasAccess ? ', but those with Full access below' : ', until you change it on its page'}`}
      />
      <SettingsList label="Different in">
        {own.map((project) => (
          <OwnWordRow key={project.id} settings={settings} project={project} name={project.name} />
        ))}
        {children}
      </SettingsList>
    </>
  )
}

/** What becomes of a question that nobody answers in time, with full permission, also with Full access, and without it. */
const QUESTIONS_ALONE = `When you do not answer in time, in the middle of its work or at the end of an answer. Where it recommends nothing, it decides that itself in the middle of its work, and waits for you at the end. A question at the end about ${WAITS_FOR_YOU} waits for you too. A question is no permission: this never allows anything.`
const QUESTIONS_WAIT =
  'When you do not answer a question in the middle of its work in time. What it asks at the end of an answer waits for you. A question is no permission: this never allows anything.'

/**
 * When to ask: how much agents do by themselves, as one choice of three, as the owner asked on 2026-12-31, because users
 * mixed up what each of the settings behind it means. Right under it stands what stays theirs all the same, then what
 * becomes of questions, and all that only some want to know is behind one heading at the end. Losing data and spending
 * money are always asked, or left out.
 */
export function WhenToAskPage({
  state,
  settings,
  projects,
}: {
  state: EngineState
  settings: Settings
  projects: readonly Project[]
}) {
  const { problem, change, run } = useChange(state)
  /** The same for the level alone, whose reason stands where it was pressed. */
  const { problem: levelProblem, change: lower } = useChange(state)
  const { askBefore: ask, fullAccess } = settings
  const knows = knowsFullPermission(settings)
  const level = levelOf(settings)
  /** The level that gives agents more, whose risk is told before it is on. */
  const [rising, setRising] = useState<Level | null>(null)
  // Given already, by this press or by another app of theirs: there is nothing to ask any more, nor anything else.
  if (rising && !givesMore(rising, level)) setRising(null)
  const ways = useRef<HTMLDivElement>(null)
  const isAsking = rising !== null
  // However the question goes away, the keys go to the level that counts now, so who hears the screen hears which one it is.
  useEffect(() => {
    if (!isAsking) return
    return () => ways.current?.querySelector<HTMLInputElement>('input:checked')?.focus()
  }, [isAsking])
  /** Those that go on as they began, whatever is chosen now: the page says so rather than that the guard is back. */
  const still = stillUnguarded(useEngineData(state))
  const [choosing, setChoosing] = useState(false)
  const afterChoice = useRef<HTMLButtonElement>(null)
  const afterSections: MenuSection[] = [
    {
      key: 'after',
      searched: false,
      rows: ANSWER_AFTER.map((minutes) => ({
        key: `${minutes}`,
        icon: iconAgents,
        name: answerAfterLabel(minutes),
        selected: settings.answerAfter === minutes,
        onPick: () => change({ answerAfter: minutes }),
      })),
    },
  ]
  const choose = (to: Level) => (givesMore(to, level) ? setRising(to) : lower(toLevel(to, settings)))
  const rise = {
    ...{ settings, projects },
    onConfirm: () => state.client.request('settings.set', toLevel(rising ?? level, settings)),
    onClose: () => setRising(null),
  }
  /**
   * Where it stands from when somebody is in it: what they choose there must not take it away from under their keys. Until
   * the level changes or what is behind the heading closes, so that nothing that counts by then stays hidden there.
   */
  const [held, setHeld] = useState<{ level: Level; isUsed: boolean } | null>(null)
  if (held && held.level !== level) setHeld(null)
  const isUsed = held ? held.isUsed : isFullAccessUsed(settings, projects)
  /** What each project says of Full access, on the page where it counts and behind the heading where it does not. */
  const everywhere = (
    <div onFocusCapture={() => held || setHeld({ level, isUsed })}>
      <FullAccessEverywhere {...{ client: state.client, settings, projects, level }} />
    </div>
  )
  return (
    <div className={page.page}>
      <div className={page.content}>
        <h1 className={page.title}>When to ask</h1>
        <p className={page.intro}>
          {knows
            ? 'How much agents do by themselves, in every project.'
            : 'Agents get room to work, so that you are asked seldom. They stop only for what is critical and cannot be undone.'}
        </p>
        {knows && (
          <div ref={ways}>
            <div className={page.gap} />
            <Ways value={level} among={fullAccess ? LEVELS : ['ask', 'full']} atOnce onChange={choose} />
            {level === 'full' && settings.fullPermissionBegan && (
              <p className={page.note}>{beganWords(settings.fullPermissionBegan.at)}</p>
            )}
            {levelProblem && (
              <p className={page.problem} role="alert">
                {levelProblem}
              </p>
            )}
            {still.length > 0 && (
              <p className={page.note} role="status">
                {stillWords(still)}
              </p>
            )}
          </div>
        )}
        {level === 'ask' && <AsksLess settings={settings} projects={projects} />}
        {/* As long as it is on, right under what was chosen, as at the first launch. */}
        {level !== 'ask' && (
          <>
            <div className={page.gapSmall} />
            <Risk projects={projects} fullAccess={fullAccess} level={level} />
          </>
        )}
        {rising === 'access' && !fullAccess?.all && <GiveEveryProject client={state.client} {...rise} />}
        {rising && !(rising === 'access' && !fullAccess?.all) && (
          <TurnOn title="Let agents work without asking you?" cancel="Cancel" to={rising} {...rise} />
        )}
        {!knows && (
          <>
            <SettingsHeading title="What agents may do" />
            <WhatTheyMayDo />
          </>
        )}
        {level === 'ask' && <AskBefore ask={ask} change={change} />}
        {level === 'full' && (
          <>
            <SettingsHeading title="Still yours" />
            <SettingsList label="Still yours">
              <WhenAsked settings={settings} change={change} />
              <AlwaysYours />
            </SettingsList>
            <p className={page.note}>{LEFT_OUT}</p>
          </>
        )}
        {level === 'access' && (
          <>
            <FullAccessEverywhere
              {...{ client: state.client, settings, projects, level }}
              yours={<AlwaysYours everywhere />}
            />
            <p className={page.note}>{LEFT_OUT}</p>
            <p className={page.note}>
              <b>{NOT_HELD.lead}</b> {NOT_HELD.text}
            </p>
          </>
        )}
        <SettingsHeading title="Questions about the work" />
        <SettingsList>
          <SettingsRow
            name="Go on with what the agent recommends after"
            detail={level === 'ask' ? QUESTIONS_WAIT : QUESTIONS_ALONE}
            wrap
            control={
              <Choice
                ref={afterChoice}
                label={answerAfterLabel(settings.answerAfter)}
                open={choosing}
                onClick={() => setChoosing(!choosing)}
              />
            }
          />
        </SettingsList>
        {choosing && (
          <Menu
            anchor={afterChoice}
            align="right"
            search="Search"
            sections={afterSections}
            onClose={() => {
              afterChoice.current?.focus()
              setChoosing(false)
            }}
          />
        )}
        {level !== 'ask' && <WhatWasDone />}
        <ForAWhile />
        {knows && (
          <InOneProject settings={settings} projects={projects}>
            {level === 'access' && (
              <WithoutFullAccess {...{ client: state.client, projects, run }} name="Without Full access" />
            )}
          </InOneProject>
        )}
        {(isUsed || !knows) && level !== 'access' && everywhere}
        {knows && (
          <SettingsFold
            title="All of it in detail"
            note="What agents do, what they leave out and what they never do"
            onClose={() => setHeld(null)}
          >
            {level === 'ask' ? (
              <WhatTheyMayDo />
            ) : (
              <Groups groups={level === 'access' ? withFullAccess(fullAccess) : withFullPermission(ask, fullAccess)} />
            )}
            {level === 'access' && (
              <>
                <SettingsHeading title="Where you left out Full access" />
                <SettingsList label="Where you left out Full access">
                  <WhenAsked settings={settings} change={change} />
                </SettingsList>
              </>
            )}
            {!isUsed && level !== 'access' && everywhere}
          </SettingsFold>
        )}
        {problem && <p className={page.problem}>{problem}</p>}
      </div>
    </div>
  )
}
