import type { EngineClient } from '@vecdo/client'
import { AGENT_NAMES, ago } from '@vecdo/protocol'
import { useEffect, useState } from 'react'
import mark from '../../../../../docs/brand/logo/svg/vecdo-mark-on-dark.svg'
import iconChevronDown from '../assets/icon-chevron-down.svg'
import iconFolder from '../assets/icon-folder.svg'
import iconPlus from '../assets/icon-plus.svg'
import iconRepository from '../assets/icon-repository.svg'
import { bridge } from '../engine.ts'
import { AgentLogo, Button, CheckBox, ProviderLogo, Tile } from '../parts/parts.tsx'
import styles from './FirstLaunch.module.css'
import {
  type AgentChoice,
  type AskBefore,
  agentChoices,
  INSTALL_PAGES,
  type ProjectChoice,
  projectChoices,
  readyNote,
  SHOWN_PROJECTS,
  selectedNote,
  shortPath,
  signIn,
  startUsing,
  withPicked,
} from './plan.ts'

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

/**
 * The first screen of the app, when the engine has no accounts yet: the agents of this computer, the projects with old
 * chats, and when to ask.
 */
export function FirstLaunch({ client, onDone }: { client: EngineClient; onDone: () => void }) {
  const [agents, setAgents] = useState<AgentChoice[] | null>(null)
  const [projects, setProjects] = useState<ProjectChoice[] | null>(null)
  const [askBefore, setAskBefore] = useState<AskBefore>({ push: true, publish: true, branch: false })
  const [showAll, setShowAll] = useState(false)
  /** The agent that signs in, or "start". */
  const [busy, setBusy] = useState<string | null>(null)
  const [problem, setProblem] = useState<string | null>(null)

  useEffect(() => {
    let gone = false
    const fail = (error: unknown) => !gone && setProblem(messageOf(error))
    client.request('agent.list', {}).then((found) => !gone && setAgents(agentChoices(found)), fail)
    client.request('settings.get', {}).then((settings) => !gone && setAskBefore(settings.askBefore), fail)
    // Looking through the chats of the CLIs takes a moment, so the rest is shown first.
    client.request('import.scan', {}).then((found) => !gone && setProjects(projectChoices(found)), fail)
    return () => {
      gone = true
    }
  }, [client])

  const change = (changed: AgentChoice) =>
    setAgents((all) => all?.map((agent) => (agent.family === changed.family ? changed : agent)) ?? null)

  const signInTo = async (agent: AgentChoice) => {
    setBusy(agent.family)
    setProblem(null)
    try {
      change(await signIn(client, agent))
    } catch (error) {
      setProblem(messageOf(error))
    } finally {
      setBusy(null)
    }
  }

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
    setBusy('start')
    setProblem(null)
    try {
      await startUsing(client, { agents, projects, askBefore })
      onDone()
    } catch (error) {
      setProblem(messageOf(error))
      setBusy(null)
    }
  }

  const found = projects ?? []
  // Folders that were picked are always shown, the rest up to a few until "Show more".
  const picked = found.filter(({ lastUsedAt }) => lastUsedAt === null)
  const rest = found.filter(({ lastUsedAt }) => lastUsedAt !== null)
  const shown = showAll ? found : [...picked, ...rest.slice(0, SHOWN_PROJECTS)]
  const hidden = found.length - shown.length

  return (
    <div className={styles.setUp}>
      <img className={styles.mark} src={mark} alt="" />
      <p className={styles.title}>Set up Vecdo</p>
      <p className={styles.intro}>Vecdo runs the coding agents you already have. Your sign-ins stay with each agent.</p>

      <Heading title="Accounts" note={agents ? readyNote(agents) : ''} />
      <div className={styles.list}>
        {agents === null && <p className={styles.projectsNote}>Looking for the agents on this computer…</p>}
        {(agents ?? []).map((agent, n) => (
          <Agent
            key={agent.family}
            agent={agent}
            first={n === 0}
            signingIn={busy === agent.family}
            onChange={change}
            onSignIn={() => void signInTo(agent)}
          />
        ))}
        <button
          type="button"
          className={styles.addAccount}
          onClick={() =>
            setProblem('More accounts and API keys come with the Accounts screen. Until then: vecdo accounts add')
          }
        >
          <img src={iconPlus} width={16} height={16} alt="" />
          Add another account or an API key
        </button>
      </div>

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
              <img src={iconChevronDown} width={16} height={16} alt="" className={showAll ? styles.chevronUp : ''} />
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
        <Button onClick={() => void start()} disabled={!agents || !projects || busy !== null}>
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

function Agent({
  agent,
  first,
  signingIn,
  onChange,
  onSignIn,
}: {
  agent: AgentChoice
  first: boolean
  signingIn: boolean
  onChange: (agent: AgentChoice) => void
  onSignIn: () => void
}) {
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
          <p className={styles.agentDetail}>{agent.detail}</p>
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
          <Button look="secondary" onClick={onSignIn} disabled={signingIn}>
            {signingIn ? 'Signing in…' : 'Sign in'}
          </Button>
        )}
        {agent.state === 'install' && install && (
          <Button look="secondary" onClick={() => void bridge?.open(install)}>
            How to install
          </Button>
        )}
      </div>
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
        <img src={git ? iconRepository : iconFolder} width={16} height={16} alt="" />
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
