import type { EngineClient } from '@vecdo/client'
import { AGENT_NAMES, ago, type Family, isOnAtFirst, type Settings } from '@vecdo/protocol'
import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { AddAccount } from '../accounts/AddAccount.tsx'
import { Mark } from '../appearance/Brand.tsx'
import iconChevronDown from '../assets/icon-chevron-down.svg'
import iconFolder from '../assets/icon-folder.svg'
import iconPlus from '../assets/icon-plus.svg'
import iconRepository from '../assets/icon-repository.svg'
import { bridge } from '../engine.ts'
import { AgentLogo, Button, CheckBox, Icon, ProviderLogo, Tile } from '../parts/parts.tsx'
import { Risk, Ways } from '../permission/FullPermission.tsx'
import { knowsFullPermission } from '../permission/plan.ts'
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
  SHOWN_PROJECTS,
  selectedNote,
  shortPath,
  signIn,
  startUsing,
  withAddedLogin,
  withPicked,
} from './plan.ts'

/** Windows has no git of its own. */
const WINDOWS = bridge?.platform === 'win32'

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))
const listAgents = (client: EngineClient) => client.request('agent.list', {})

/**
 * The first screen of the app, when the engine has no accounts yet: the agents of this computer, the projects with old
 * chats, and when to ask.
 */
export function FirstLaunch({
  client,
  onDone,
  platform = bridge?.platform,
}: {
  client: EngineClient
  onDone: () => void
  /** The system of this computer, as Node names it. */
  platform?: string | undefined
}) {
  const [agents, setAgents] = useState<AgentChoice[] | null>(null)
  const [projects, setProjects] = useState<ProjectChoice[] | null>(null)
  const [askBefore, setAskBefore] = useState<AskBefore>({ push: true, publish: true, branch: false })
  /** `null` until the engine said them. */
  const [settings, setSettings] = useState<Settings | null>(null)
  /**
   * Full permission is chosen at first, as the owner decided on 2026-12-25: the user reads its risk under it. Where that
   * is not so yet (`isOnAtFirst`), they can still choose it.
   */
  const onAtFirst = isOnAtFirst(platform)
  const [way, setWay] = useState<'full' | 'ask'>(onAtFirst ? 'full' : 'ask')
  const [adding, setAdding] = useState(false)
  const [showAll, setShowAll] = useState(false)
  /**
   * What signs in or is installed now, each by itself: agents, "git", or "start". Two installs run at once, like those of
   * Claude Code and Codex, and each row shows its own.
   */
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set())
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

  useEffect(() => {
    let gone = false
    const fail = (error: unknown) => !gone && setProblem(messageOf(error))
    listAgents(client).then((found) => {
      if (gone) return
      setAgents(agentChoices(found))
      installMissing(found)
    }, fail)
    client.request('settings.get', {}).then((now) => {
      if (gone) return
      setSettings(now)
      setAskBefore(now.askBefore)
      if (now.fullPermission === false) setWay('ask')
    }, fail)
    if (WINDOWS) client.request('git.find', {}).then(({ path }) => !gone && setNoGit(path === null), fail)
    // Looking through the chats of the CLIs takes a moment, so the rest is shown first.
    client.request('import.scan', {}).then((found) => !gone && setProjects(projectChoices(found)), fail)
    return () => {
      gone = true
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
  const begin = (what: string) => setBusy((now) => new Set(now).add(what))
  const end = (what: string) =>
    setBusy((now) => {
      const left = new Set(now)
      left.delete(what)
      return left
    })

  const signInTo = async (agent: AgentChoice) => {
    begin(agent.family)
    failedAt(agent.family, null)
    try {
      change(await signIn(client, agent))
    } catch (error) {
      failedAt(agent.family, messageOf(error))
    } finally {
      end(agent.family)
    }
  }

  /**
   * Installs a CLI, or git, with the installer of its maker, as the owner chose on 2026-12-10, and looks for the CLIs
   * again. Windows may ask for the password of an administrator for git.
   */
  const installIt = async (what: 'git' | 'claude' | 'codex' | 'antigravity') => {
    begin(what)
    failedAt(what, null)
    try {
      const { ok, output, help } = await client.request('agent.install', { what })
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

  const start = async () => {
    if (!agents || !projects) return
    begin('start')
    setProblem(null)
    try {
      await startUsing(client, {
        agents,
        projects,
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
        Vecdo checks this computer and installs missing agents. You can sign in when they are ready.
      </p>

      {noGit && (
        <>
          <Heading title="Git" note="Needed for the branches of tasks" />
          <div className={styles.list}>
            <div className={rowClass(failed.has('git'))}>
              <div className={styles.agentContent}>
                <div className={styles.agentText}>
                  <p className={styles.agentName}>Git for Windows</p>
                  <p className={styles.agentDetail}>Not installed</p>
                </div>
                <Button
                  look="secondary"
                  onClick={() => void installIt('git')}
                  disabled={busy.has('git') || busy.has('start')}
                >
                  {busy.has('git') ? 'Installing…' : 'Install'}
                </Button>
              </div>
              <RowProblem text={failed.get('git')} />
            </div>
          </div>
        </>
      )}

      <Heading title="Environment" note={agents ? readyNote(agents) : ''} />
      <div className={styles.list}>
        {agents === null && <p className={styles.projectsNote}>Looking for the agents on this computer…</p>}
        {(agents ?? []).map((agent, n) => (
          <Agent
            key={agent.family}
            agent={agent}
            first={n === 0}
            busy={busy.has(agent.family)}
            problem={failed.get(agent.family)}
            onChange={change}
            onSignIn={() => void signInTo(agent)}
            onInstall={installerOf(agent)}
          />
        ))}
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
          <Ways value={way} recommended={onAtFirst} onChange={setWay} />
        </>
      )}
      {knows && way === 'full' && (
        <div className={styles.risk}>
          <Risk projects={[]} />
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
            Your old chats stay where they are. You can change the rest later in Settings.
          </p>
        )}
        <Button
          onClick={() => void start()}
          disabled={
            !agents ||
            !projects ||
            !settings ||
            busy.has('start') ||
            busy.has('git') ||
            agents.some((agent) => agent.state === 'sign-in' && busy.has(agent.family))
          }
        >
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

/** A row of the list, taller when what went wrong with it shows under it. */
const rowClass = (problem: boolean) => (problem ? `${styles.agent} ${styles.withProblem}` : styles.agent)

/** What went wrong with a row, under it, where it can be selected and copied, like the command to install it yourself. */
function RowProblem({ text }: { text: string | undefined }) {
  if (!text) return null
  return (
    <p className={styles.rowProblem} role="alert">
      {text}
    </p>
  )
}

function Agent({
  agent,
  first,
  busy,
  problem,
  onChange,
  onSignIn,
  onInstall,
}: {
  agent: AgentChoice
  first: boolean
  /** Whether it signs in or is installed now. */
  busy: boolean
  /** What went wrong when it was last installed or signed in. */
  problem: string | undefined
  onChange: (agent: AgentChoice) => void
  onSignIn: () => void
  /** Installs it with the installer of its maker. */
  onInstall: (() => void) | null
}) {
  const name = AGENT_NAMES[agent.family]
  const install = INSTALL_PAGES[agent.family]
  return (
    <div className={rowClass(problem !== undefined)}>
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
          {!(busy && agent.state === 'install') && <p className={styles.agentDetail}>{agent.detail}</p>}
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
        {agent.state === 'sign-in' && (
          <Button look="secondary" onClick={onSignIn} disabled={busy}>
            {busy ? 'Signing in…' : 'Sign in'}
          </Button>
        )}
        {agent.state === 'install' && onInstall && (
          <Button look="secondary" onClick={onInstall} disabled={busy}>
            {busy ? 'Installing…' : problem ? 'Retry' : 'Install'}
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
