import type { EngineClient } from '@vecdo/client'
import { AGENT_NAMES, ago, type Family, type Settings } from '@vecdo/protocol'
import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { AddAccount } from '../accounts/AddAccount.tsx'
import { SignInButtons, SignInCode, Since } from '../accounts/SigningIn.tsx'
import {
  cancelSignIn,
  codeHelp,
  NEEDS,
  runSignIn,
  type SignIn,
  useSignIns,
  WAITING_HELP,
} from '../accounts/sign-ins.ts'
import { Mark } from '../appearance/Brand.tsx'
import iconChevronDown from '../assets/icon-chevron-down.svg'
import iconFolder from '../assets/icon-folder.svg'
import iconPlus from '../assets/icon-plus.svg'
import iconRepository from '../assets/icon-repository.svg'
import { bridge } from '../engine.ts'
import { BeginOrCancel } from '../parts/BeginOrCancel.tsx'
import { AgentLogo, Button, CheckBox, Icon, ProviderLogo, StateMark, Tile } from '../parts/parts.tsx'
import { Risk, StillYours, Ways } from '../permission/FullPermission.tsx'
import { knowsFullPermission } from '../permission/plan.ts'
import { UpdateCard } from '../shell/UpdateCard.tsx'
import styles from './FirstLaunch.module.css'
import {
  type AgentChoice,
  type AskBefore,
  agentChoices,
  INSTALL_PAGES,
  type ProjectChoice,
  permissionOf,
  projectChoices,
  readyNote,
  reservedLocalFamilies,
  rowDetail,
  SHOWN_PROJECTS,
  selectedNote,
  shortPath,
  signIn,
  startNote,
  startUsing,
  withAddedLogin,
  withKnownLogins,
  withPicked,
} from './plan.ts'

/** Windows has no git of its own. */
const WINDOWS = bridge?.platform === 'win32'

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))
const listAgents = (client: EngineClient) => client.request('agent.list', {})
/** So long Start waits for what is on this computer at most. A CLI that hangs, or a slow disk, keeps nobody here. */
const LOOKING_MS = 15_000

/**
 * The first screen of the app, when the engine has no accounts yet: the agents of this computer, the projects with old
 * chats, and when to ask. Nothing on it holds the user: every sign-in can be cancelled, whatever its browser and its
 * program do, and Start waits for none of them, because one agent is enough and all of it can be done later.
 */
export function FirstLaunch({ client, onDone }: { client: EngineClient; onDone: () => void }) {
  const [agents, setAgents] = useState<AgentChoice[] | null>(null)
  const [projects, setProjects] = useState<ProjectChoice[] | null>(null)
  const [askBefore, setAskBefore] = useState<AskBefore>({ push: true, publish: true, branch: false })
  /** `null` until the engine said them. */
  const [settings, setSettings] = useState<Settings | null>(null)
  /** Full permission is chosen at first on every system, as the owner decided: the user reads its risk under it. */
  const [way, setWay] = useState<'full' | 'ask'>('full')
  const [adding, setAdding] = useState(false)
  const [showAll, setShowAll] = useState(false)
  /** The agents could not be looked for: the user can start all the same, or look again. */
  const [notFound, setNotFound] = useState(false)
  const [looks, setLooks] = useState(0)
  /** Looking takes longer than anybody waits. */
  const [late, setLate] = useState(false)
  /** What signs in now, each row by itself. */
  const signIns = useSignIns(client)
  const signInOf = ({ id }: AgentChoice) => signIns.find((one) => one.id === id)
  /**
   * What is installed now, or "start", and since when. Two installs run at once, like those of Claude Code and Codex, and
   * each row shows its own.
   */
  const [busy, setBusy] = useState<ReadonlyMap<string, number>>(new Map())
  /**
   * What went wrong with a row, shown under it until that row is started again: like the install of Claude Code that the
   * antivirus stopped, with how to install it yourself, which stays while Codex installs.
   */
  const [failed, setFailed] = useState<ReadonlyMap<string, string>>(new Map())
  /** What went wrong with the rest, like with the start, under the list. */
  const [problem, setProblem] = useState<string | null>(null)
  /** Whether git is missing, which only happens on Windows, which has none of its own. */
  const [noGit, setNoGit] = useState(false)
  const started = useRef(new Set<Family>())
  const installMissing = useEffectEvent((found: Awaited<ReturnType<typeof listAgents>>) => {
    for (const { family, installable, path } of found) {
      if (family === 'echo' || path || !installable || started.current.has(family)) continue
      started.current.add(family)
      void installIt(family)
    }
  })

  // biome-ignore lint/correctness/useExhaustiveDependencies: `looks` is the user who looks for the agents again
  useEffect(() => {
    let gone = false
    setNotFound(false)
    const known = client.request('account.list', {}).catch(() => [])
    Promise.all([listAgents(client), known]).then(
      ([found, accounts]) => {
        if (gone) return
        const rows = withKnownLogins(agentChoices(found), accounts)
        setAgents(rows)
        installMissing(found)
        // Signed in while the app was closed: the engine does not know it yet.
        for (const { id, added } of rows) {
          if (added && !accounts.find((account) => account.id === id)?.info?.signedIn)
            void client.request('account.check', { id }).catch(() => {})
        }
      },
      (error: unknown) => {
        if (gone) return
        setNotFound(true)
        setProblem(messageOf(error))
      },
    )
    return () => {
      gone = true
    }
  }, [client, looks])

  // Every task needs git, so a Windows without it gets it at once, like the agents, and nobody has to know of it.
  const getGit = useEffectEvent(() => {
    setNoGit(true)
    void installIt('git')
  })

  useEffect(() => {
    let gone = false
    const fail = (error: unknown) => !gone && setProblem(messageOf(error))
    const timer = setTimeout(() => setLate(true), LOOKING_MS)
    client.request('settings.get', {}).then((now) => {
      if (gone) return
      setSettings(now)
      setAskBefore(now.askBefore)
      if (now.fullPermission === false) setWay('ask')
    }, fail)
    if (WINDOWS) client.request('git.find', {}).then(({ path }) => !gone && path === null && getGit(), fail)
    // Looking through the chats of the CLIs takes a moment, so the rest is shown first.
    client.request('import.scan', {}).then((found) => !gone && setProjects(projectChoices(found)), fail)
    return () => {
      gone = true
      clearTimeout(timer)
    }
  }, [client])

  const change = (changed: AgentChoice) =>
    setAgents((all) => all?.map((agent) => (agent.family === changed.family ? changed : agent)) ?? null)
  const failedAt = (what: string, text: string | null) =>
    setFailed((now) => {
      const next = new Map(now)
      if (text) next.set(what, text)
      else next.delete(what)
      return next
    })
  const begin = (what: string) => setBusy((now) => new Map(now).set(what, Date.now()))
  const end = (what: string) =>
    setBusy((now) => {
      const left = new Map(now)
      left.delete(what)
      return left
    })

  /** Signs in, or once more with a new page in the browser, which ends the one before. */
  const signInTo = async (agent: AgentChoice) => {
    failedAt(agent.family, null)
    try {
      const signed = await runSignIn(client, agent.id, 'account.login', (signal) => signIn(client, agent, signal))
      if (!signed) return // cancelled
      change(signed)
    } catch (error) {
      failedAt(agent.family, messageOf(error))
    }
  }

  /**
   * Installs a CLI, or git, from its maker, as the owner chose on 2026-12-10, and looks for the CLIs again. One that was
   * cancelled did not fail, and everything is as before.
   */
  const installIt = async (what: 'git' | 'claude' | 'codex' | 'antigravity') => {
    begin(what)
    failedAt(what, null)
    try {
      const { ok, cancelled, output, help } = await client.request('agent.install', { what })
      if (cancelled) return
      // Its name, the last line of its installer, and what the user can do then.
      const name = what === 'git' ? 'Git for Windows' : AGENT_NAMES[what]
      const last = output.split('\n').filter(Boolean).at(-1)
      if (!ok) failedAt(what, [`${name} did not install.`, last, WINDOWS ? help : undefined].filter(Boolean).join(' '))
      if (what === 'git') setNoGit((await client.request('git.find', {})).path === null)
      else {
        const found = agentChoices(await client.request('agent.list', {})).find(({ family }) => family === what)
        if (found) change(found)
      }
    } catch (error) {
      failedAt(what, messageOf(error))
    } finally {
      end(what)
    }
  }

  const cancelInstall = ({ family }: AgentChoice) =>
    family === 'echo'
      ? Promise.resolve()
      : client.request('agent.cancelUpdate', { what: family }).then(
          () => {},
          (error: unknown) => failedAt(family, messageOf(error)),
        )

  const installerOf = ({ family, installable }: AgentChoice) =>
    family !== 'echo' && (installable ?? WINDOWS) ? () => void installIt(family) : null

  const addFolder = async () => {
    if (!bridge) return setProblem('Folders are picked in the app.')
    const path = await bridge.pickFolder()
    if (!path) return
    setProblem(null)
    try {
      const project = await client.request('project.add', { id: crypto.randomUUID(), path })
      setProjects((all) => withPicked(all ?? [], project))
    } catch (error) {
      setProblem(messageOf(error))
    }
  }

  /** Before it is known what is here, a start would leave out the logins that work. It is no longer waited for if late. */
  const looking = (!agents && !notFound && !late) || (!projects && !late)
  const start = async () => {
    if (looking) return
    begin('start')
    setProblem(null)
    try {
      await startUsing(client, {
        agents: agents ?? [],
        projects: projects ?? [],
        askBefore,
        permission: permissionOf(settings, way),
        onAgentAdded: (id) => setAgents((all) => all?.map((a) => (a.id === id ? { ...a, added: true } : a)) ?? null),
        onAgentRemoved: (id, nextId) =>
          setAgents((all) => all?.map((a) => (a.id === id ? { ...a, id: nextId, added: false } : a)) ?? null),
        onProjectAdded: (id) =>
          setProjects((all) => all?.map((p) => (p.id === id ? { ...p, added: true } : p)) ?? null),
      })
      onDone()
    } catch (error) {
      setProblem(messageOf(error))
      end('start')
    }
  }

  const waiting = (agents ?? []).filter(signInOf)
  const installs = [...busy.keys()].filter((what) => what !== 'start')

  const found = projects ?? []
  const reserved = reservedLocalFamilies(agents)
  const knows = knowsFullPermission(settings)
  // Folders that were picked are always shown, the rest up to a few until "Show more".
  const picked = found.filter(({ lastUsedAt }) => lastUsedAt === null)
  const rest = found.filter(({ lastUsedAt }) => lastUsedAt !== null)
  const shown = showAll ? found : [...picked, ...rest.slice(0, SHOWN_PROJECTS)]
  const hidden = found.length - shown.length

  return (
    <div className={styles.setUp}>
      <Mark className={styles.mark} />
      <p className={styles.title}>Set up Vecdo</p>
      <p className={styles.intro}>
        Vecdo works with the agents below. Sign in to one that you have an account for, and add the others at any time.
        Vecdo installs those that are missing.
      </p>
      <div className={styles.update}>
        <UpdateCard goOnAfterRestart client={client} />
      </div>

      {noGit && (
        <>
          <Heading title="Git" note="Every task needs it" />
          <div className={styles.list}>
            <div className={styles.agent}>
              <div className={styles.agentContent}>
                <div className={styles.agentText}>
                  <p className={styles.agentName}>Git for Windows</p>
                  <p className={styles.agentDetail}>
                    {busy.has('git') ? 'Vecdo gets it now. You need not wait for it.' : 'Not installed'}
                  </p>
                </div>
                <Button
                  look="secondary"
                  onClick={() => void installIt('git')}
                  disabled={busy.has('git') || busy.has('start')}
                >
                  {busy.has('git') ? 'Installing…' : failed.has('git') ? 'Retry' : 'Install'}
                </Button>
              </div>
              <RowProblem text={failed.get('git')} />
            </div>
          </div>
        </>
      )}

      <Heading title="Agents" detail="One is enough" note={agents ? readyNote(agents) : ''} />
      <div className={styles.list}>
        {agents === null && (
          <div className={styles.projectsNote}>
            <p className={styles.looking}>
              {notFound
                ? 'Vecdo could not look for the agents on this computer.'
                : late
                  ? 'Still looking for the agents on this computer. You need not wait for it.'
                  : 'Looking for the agents on this computer…'}
            </p>
            {notFound && (
              <Button
                look="ghost"
                onClick={() => {
                  setProblem(null)
                  setLooks(looks + 1)
                }}
              >
                Look again
              </Button>
            )}
          </div>
        )}
        {(agents ?? []).map((agent, n) => (
          <Agent
            key={agent.family}
            agent={agent}
            first={n === 0}
            signIn={signInOf(agent)}
            installs={busy.get(agent.family)}
            problem={failed.get(agent.family)}
            onChange={change}
            onSignIn={() => void signInTo(agent)}
            onCancel={() => cancelSignIn(client, agent.id)}
            onInstall={installerOf(agent)}
            onCancelInstall={() => cancelInstall(agent)}
            onSkip={() => failedAt(agent.family, null)}
          />
        ))}
        {waiting.length > 0 && (
          // One for all rows, below them, so that no button moves away under a user who clicks one after the other.
          <div className={styles.help} role="status">
            {waiting.some((agent) => (signInOf(agent)?.answer?.by ?? 'browser') === 'browser') && <p>{WAITING_HELP}</p>}
            <ul className={styles.needs}>
              {waiting.map(({ family }) => (
                <li key={family}>
                  <span className={styles.needsName}>{AGENT_NAMES[family]}</span> {NEEDS[family]}
                </li>
              ))}
            </ul>
            {waiting.map((agent) => {
              const signIn = signInOf(agent)
              if (!signIn?.answer) return null
              return (
                <div key={agent.family} className={styles.code}>
                  {signIn.answer.by !== 'browser' && (
                    <p>
                      <span className={styles.needsName}>{AGENT_NAMES[agent.family]}</span> {codeHelp(signIn.answer)}
                    </p>
                  )}
                  <SignInCode client={client} signIn={signIn} agent={AGENT_NAMES[agent.family]} />
                </div>
              )
            })}
          </div>
        )}
        <button type="button" className={styles.addAccount} disabled={agents === null} onClick={() => setAdding(true)}>
          <Icon src={iconPlus} />
          Add another account or an API key
        </button>
      </div>

      {adding && (
        <AddAccount
          state={{ client }}
          reserved={reserved}
          onAdded={(account) => setAgents((all) => (all ? withAddedLogin(all, account) : null))}
          onClose={() => setAdding(false)}
        />
      )}
      <Heading
        title="Projects"
        detail="With their Claude Code and Codex chats"
        note={projects ? selectedNote(projects) : ''}
      />
      <div className={styles.list}>
        {projects === null && <p className={styles.projectsNote}>Looking for projects with old chats…</p>}
        {projects?.length === 0 && <p className={styles.projectsNote}>No projects with old chats were found.</p>}
        {shown.map((project, n) => (
          <Project
            key={project.path}
            project={project}
            first={n === 0}
            onChange={(use) =>
              setProjects((all) => all?.map((one) => (one.path === project.path ? { ...one, use } : one)) ?? null)
            }
          />
        ))}
        <div className={styles.more}>
          {hidden > 0 || showAll ? (
            <button type="button" className={styles.showMore} onClick={() => setShowAll(!showAll)}>
              <Icon src={iconChevronDown} className={showAll ? styles.chevronUp : undefined} />
              {showAll ? 'Show fewer' : `Show ${hidden} more`}
            </button>
          ) : (
            <span className={styles.showMore} />
          )}
          <Button look="ghost" onClick={() => void addFolder()}>
            Add a folder
          </Button>
        </div>
      </div>

      {knows && (
        <>
          <Heading title="Permissions" note="Change it at any time in Settings › When to ask" />
          <Ways among={['ask', 'full']} value={way} recommended onChange={setWay} />
        </>
      )}
      {knows && way === 'full' && (
        <div className={styles.risk}>
          <Risk projects={[]} />
          {settings && <StillYours settings={{ answerAfter: settings.answerAfter, askBefore }} />}
        </div>
      )}
      {/* Nothing of it before the engine said what it knows, so that nothing changes under the hand of the user. */}
      {settings && !(knows && way === 'full') && (
        <>
          <Heading title="Ask me before an agent" note="Everything else runs without asking" />
          <div className={styles.askList}>
            <div className={styles.askRow}>
              <Ask text="Deletes files or data" alwaysOn />
              <Ask
                text="Pushes, merges or deploys"
                checked={askBefore.push}
                onChange={(push) => setAskBefore({ ...askBefore, push })}
              />
            </div>
            <div className={styles.askRow}>
              <Ask
                text="Publishes something"
                checked={askBefore.publish}
                onChange={(publish) => setAskBefore({ ...askBefore, publish })}
              />
              {/* Spending money is always asked, so it cannot be turned off, like deleting. */}
              <Ask text="Spends money" alwaysOn />
            </div>
          </div>
          <p className={styles.askNote}>
            Agents read anything but passwords and keys, and reset a database on this computer without asking: Vecdo
            tells you what went. Settings › When to ask says what they may do.
          </p>
        </>
      )}

      <div className={styles.footer}>
        {problem ? (
          <p className={styles.problem} role="alert">
            {problem}
          </p>
        ) : (
          <p className={styles.footerNote}>
            {startNote({ agents, signingIn: waiting.length > 0, installing: installs.length > 0 })}
          </p>
        )}
        <Button onClick={() => void start()} disabled={looking || !settings || busy.has('start')}>
          Start using Vecdo
        </Button>
      </div>
    </div>
  )
}

function Heading({ title, detail, note }: { title: string; detail?: string; note: string }) {
  return (
    <div className={styles.heading}>
      <div className={styles.headingLeft}>
        <p className={styles.headingTitle}>{title}</p>
        {detail && <p className={styles.headingDetail}>{detail}</p>}
      </div>
      <p className={styles.headingNote}>{note}</p>
    </div>
  )
}

/** What went wrong with a row, under it, where it can be selected and copied, like the command to install it yourself. */
function RowProblem({ text }: { text: string | undefined }) {
  if (!text) return null
  return (
    <p className={styles.rowProblem} role="alert">
      <StateMark is="failed" label="It did not work" />
      {text}
    </p>
  )
}

/** That an installer runs, and for how long: its makers say no more, so neither does Vecdo. */
function InstallDetail({ since, detail }: { since: number | undefined; detail: string }) {
  if (since === undefined) return detail
  return (
    <>
      Its installer runs, <Since at={since} />. It can take a few minutes, and nothing waits for it.
    </>
  )
}

function Agent({
  agent,
  first,
  signIn,
  installs,
  problem,
  onChange,
  onSignIn,
  onCancel,
  onInstall,
  onCancelInstall,
  onSkip,
}: {
  agent: AgentChoice
  first: boolean
  /** Its sign-in, while it waits for the browser. */
  signIn: SignIn | undefined
  /** Since when it is being installed, when it is. */
  installs: number | undefined
  /** What went wrong when it was last installed or signed in. */
  problem: string | undefined
  onChange: (agent: AgentChoice) => void
  onSignIn: () => void
  onCancel: () => void
  /** Installs it with the installer of its maker. */
  onInstall: (() => void) | null
  /** Ends its installer, which runs. */
  onCancelInstall: () => Promise<void>
  /** Leaves out an install that failed. */
  onSkip: () => void
}) {
  const busy = installs !== undefined
  const name = AGENT_NAMES[agent.family]
  const install = INSTALL_PAGES[agent.family]
  return (
    <div className={styles.agent}>
      {!first && <div className={styles.line} />}
      <div className={styles.agentContent}>
        <CheckBox
          checked={agent.use}
          disabled={agent.state !== 'ready'}
          label={`Use ${name}`}
          onChange={(use) => onChange({ ...agent, use })}
        />
        <AgentLogo family={agent.family} />
        <div className={styles.agentText}>
          <p className={styles.agentName}>{name}</p>
          <p className={styles.agentDetail}>
            {signIn && agent.state === 'sign-in' ? (
              signIn.answer?.by === 'device' ? (
                'Enter the code below in your browser.'
              ) : signIn.answer?.by === 'code' ? (
                <>
                  Waiting for the code, <Since at={signIn.since} />. Paste it below.
                </>
              ) : (
                <>
                  Waiting for your browser, <Since at={signIn.since} />. An error there? Cancel or try again.
                </>
              )
            ) : (
              <InstallDetail since={agent.state === 'install' ? installs : undefined} detail={rowDetail(agent)} />
            )}
          </p>
        </div>
        {agent.state === 'ready' && (
          <>
            <span className={styles.nameLabel}>Name</span>
            <label className={styles.accountName}>
              <Tile name={agent.label} family={agent.family} />
              <input
                className={styles.accountNameInput}
                value={agent.label}
                maxLength={200}
                aria-label={`Name of the ${name} account`}
                onChange={(event) => onChange({ ...agent, label: event.target.value })}
              />
            </label>
          </>
        )}
        {agent.state === 'sign-in' && <SignInButtons signIn={signIn} onSignIn={onSignIn} onCancel={onCancel} />}
        {agent.state === 'install' && onInstall && (
          <BeginOrCancel
            runs={busy}
            begin={problem ? 'Retry' : 'Install'}
            onBegin={onInstall}
            onCancel={onCancelInstall}
          />
        )}
        {agent.state === 'install' && onInstall && problem && !busy && (
          <Button look="ghost" title="Leave it out for now. You can install it later under Accounts." onClick={onSkip}>
            Skip
          </Button>
        )}
        {agent.state === 'install' && onInstall && problem && install && !WINDOWS && (
          <Button look="ghost" onClick={() => void bridge?.open(install)}>
            Installation help
          </Button>
        )}
        {agent.state === 'install' && !onInstall && install && (
          <Button look="secondary" onClick={() => void bridge?.open(install)}>
            How to install
          </Button>
        )}
      </div>
      <RowProblem text={problem} />
    </div>
  )
}

function Project({
  project,
  first,
  onChange,
}: {
  project: ProjectChoice
  first: boolean
  onChange: (use: boolean) => void
}) {
  const { name, path, git, worktrees, families, chats, lastUsedAt, use, added } = project
  return (
    <div className={styles.project}>
      {!first && <div className={styles.line} />}
      <div className={styles.projectContent}>
        <CheckBox checked={use} disabled={added} label={`Bring in ${name}`} onChange={onChange} />
        <Icon src={git ? iconRepository : iconFolder} />
        <p className={styles.projectName} title={name}>
          {name}
        </p>
        <p className={styles.folder} title={path}>
          <span className={styles.path}>{shortPath(path, bridge?.home ?? null)}</span>
          {worktrees > 0 && ` and ${worktrees} ${worktrees === 1 ? 'worktree' : 'worktrees'}`}
        </p>
        <span className={styles.chatsFrom}>
          {families.map((family) => (
            <ProviderLogo key={family} family={family} />
          ))}
        </span>
        <span className={styles.chats}>{chats > 0 && `${chats} ${chats === 1 ? 'chat' : 'chats'}`}</span>
        <span className={styles.lastUsed}>{lastUsedAt !== null && ago(lastUsedAt)}</span>
      </div>
    </div>
  )
}

function Ask({
  text,
  checked = true,
  alwaysOn = false,
  onChange,
}: {
  text: string
  checked?: boolean
  alwaysOn?: boolean
  onChange?: (checked: boolean) => void
}) {
  return (
    // biome-ignore lint/a11y/noLabelWithoutControl: CheckBox is the input of this label
    <label className={styles.ask}>
      <CheckBox checked={alwaysOn || checked} disabled={alwaysOn} onChange={onChange} />
      <span className={styles.askText}>{text}</span>
      {alwaysOn && <span className={styles.alwaysOn}>Always on</span>}
    </label>
  )
}
