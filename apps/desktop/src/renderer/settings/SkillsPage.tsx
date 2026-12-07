import type { FoundMcpServer, McpServer, Skill } from '@vecdo/protocol'
import { useEffect, useRef, useState } from 'react'
import dotConnected from '../assets/dot-connected.svg'
import iconChevronDown from '../assets/icon-chevron-down-14.svg'
import iconNext from '../assets/icon-next.svg'
import { bridge } from '../engine.ts'
import { Button, CheckBox, Icon, Toggle } from '../parts/parts.tsx'
import type { EngineData, EngineState } from '../state/engine-state.ts'
import page from './page.module.css'
import { foundDetail, headerOf, serverStatus, shortPath, splitCommand, toolName, toolsNote } from './plan.ts'
import { FixedValue, SettingsHeading, SettingsList, SettingsRow } from './rows.tsx'
import styles from './SkillsPage.module.css'

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

/** How many skills show before "Show all". Some people have many. */
const FEW_SKILLS = 8

/**
 * Skills and tools: the skills every agent reads, and the MCP servers whose tools every agent gets through the engine,
 * with a login only once. Not drawn in the design; made of the parts of Settings.
 */
export function SkillsPage({ state, data }: { state: EngineState; data: EngineData }) {
  const { client } = state
  const [projectSkills, setProjectSkills] = useState<{ project: string; skill: Skill }[]>([])
  const [opened, setOpened] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const [allSkills, setAllSkills] = useState(false)

  // The skills in .agents/skills of each project, besides those for every project.
  useEffect(() => {
    let gone = false
    Promise.all(
      data.projects.map((project) =>
        client.request('skill.list', { projectId: project.id }).then(
          (skills) =>
            skills.filter((skill) => skill.scope === 'project').map((skill) => ({ project: project.name, skill })),
          () => [],
        ),
      ),
    ).then((lists) => !gone && setProjectSkills(lists.flat()))
    return () => {
      gone = true
    }
  }, [client, data.projects])

  // Vecdo's own first, then those of the other agents, then those for all projects, then those of each project.
  const order = { builtin: 0, agent: 1, user: 2, project: 3 }
  const skills = [
    ...(data.skills ?? []).map((skill) => ({ project: null as string | null, skill })),
    ...projectSkills,
  ].toSorted((a, b) => order[a.skill.scope] - order[b.skill.scope])
  /** One of Vecdo's own skills, or of the other agents, on or off for every agent. */
  const turnSkill = (name: string, on: boolean) => {
    const others = (data.settings?.skillsOff ?? []).filter((other) => other !== name)
    client
      .request('settings.set', { skillsOff: on ? others : [...others, name] })
      .catch((error: unknown) => setProblem(messageOf(error)))
  }

  return (
    <div className={page.page}>
      <div className={page.content}>
        <h1 className={page.title}>Skills and tools</h1>
        <p className={page.intro}>
          Every agent on every account gets the same skills and the same tools. Agents do not see the MCP servers in the
          settings of a CLI or an account, only those here.
        </p>

        <SettingsHeading
          title="MCP servers"
          note={`${data.servers.length}`}
          action={
            <Button look="secondary" onClick={() => setAdding(true)} disabled={adding}>
              Add server
            </Button>
          }
        />
        <SettingsList label="MCP servers">
          {adding && <AddServer state={state} onDone={() => setAdding(false)} />}
          {!adding && data.servers.length === 0 && (
            <p className={styles.empty}>
              No MCP servers yet. Those of your other agents come in by themselves, and every agent on every account
              gets the tools of those you add.
            </p>
          )}
          {data.servers.map((server) => (
            <ServerRow
              key={server.id}
              state={state}
              server={server}
              open={opened === server.id}
              onToggle={() => setOpened(opened === server.id ? null : server.id)}
              onProblem={setProblem}
            />
          ))}
        </SettingsList>
        {problem && <p className={page.problem}>{problem}</p>}

        <FoundServers state={state} servers={data.servers.length} />

        <SettingsHeading title="Tools of Vecdo" />
        <SettingsList>
          <SettingsRow
            name="search_history"
            detail="Finds what was asked, answered and decided in the other tasks of a project."
            control={<FixedValue>Always on</FixedValue>}
          />
        </SettingsList>
        <SettingsHeading title="Skills" note={`${skills.length}`} />
        <SettingsList label="Skills">
          {data.skills === null && <p className={styles.empty}>Looking for skills…</p>}
          {data.skills !== null && skills.length === 0 && (
            <p className={styles.empty}>
              No skills yet. A folder with a SKILL.md in ~/.agents/skills is a skill for every project, and one in
              .agents/skills of a repository is one for that project.
            </p>
          )}
          {(allSkills ? skills : skills.slice(0, FEW_SKILLS)).map(({ project, skill }) => (
            <SettingsRow
              key={skill.path}
              name={skill.name}
              detail={
                skill.scope === 'builtin'
                  ? `Built-in · ${skill.description}`
                  : skill.scope === 'agent'
                    ? `From ${skill.from ?? 'another agent'} · ${skill.description}`
                    : skill.description
              }
              control={
                (skill.scope === 'builtin' || skill.scope === 'agent') && data.settings ? (
                  <Toggle
                    on={!data.settings.skillsOff.includes(skill.name)}
                    label={`Give agents ${skill.name}`}
                    onChange={(on) => turnSkill(skill.name, on)}
                  />
                ) : (
                  <FixedValue>{project ?? 'All projects'}</FixedValue>
                )
              }
            />
          ))}
          {!allSkills && skills.length > FEW_SKILLS && (
            <button type="button" className={styles.more} onClick={() => setAllSkills(true)}>
              Show all {skills.length} skills
            </button>
          )}
        </SettingsList>
      </div>
    </div>
  )
}

/**
 * The servers the user has set up in Claude Code, Codex or Antigravity and not here yet, to bring in at once. Those for
 * all projects that are no part of another app are ticked. A sign-in, where one is needed, comes after.
 */
function FoundServers({ state, servers }: { state: EngineState; servers: number }) {
  const { client } = state
  const [found, setFound] = useState<FoundMcpServer[] | null>(null)
  const [ticked, setTicked] = useState<Set<string>>(new Set())
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  /** The id of each server, made once, so that trying again adds nothing twice. */
  const ids = useRef(new Map<string, string>())

  // Again when a server was added or removed, here or elsewhere.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the number of servers is what changes the list
  useEffect(() => {
    let gone = false
    client.request('mcp.found', {}).then(
      (list) => {
        if (gone) return
        setFound(list)
        setTicked(new Set(list.filter(({ suggested }) => suggested).map(({ key }) => key)))
      },
      () => !gone && setFound([]),
    )
    return () => {
      gone = true
    }
  }, [client, servers])

  if (!found || found.length === 0) return null
  const tick = (key: string, on: boolean) =>
    setTicked((now) => {
      const next = new Set(now)
      if (on) next.add(key)
      else next.delete(key)
      return next
    })
  const add = async () => {
    setBusy(true)
    setProblem(null)
    const chosen = found
      .filter(({ key }) => ticked.has(key))
      .map(({ key }) => {
        const id = ids.current.get(key) ?? crypto.randomUUID()
        ids.current.set(key, id)
        return { key, id }
      })
    try {
      await client.request('mcp.import', { servers: chosen })
    } catch (error) {
      setProblem(messageOf(error))
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      <SettingsHeading
        title="From your other agents, not added yet"
        note={`${found.length}`}
        action={
          <Button look="secondary" onClick={() => void add()} disabled={busy || ticked.size === 0}>
            {busy ? 'Adding…' : ticked.size === 1 ? 'Add 1 server' : `Add ${ticked.size} servers`}
          </Button>
        }
      />
      <SettingsList label="From your other agents, not added yet">
        {found.map((server) => (
          <label key={server.key} className={styles.found} htmlFor={`found-${server.key}`}>
            <CheckBox
              id={`found-${server.key}`}
              checked={ticked.has(server.key)}
              label={`Add ${server.name}`}
              onChange={(on) => tick(server.key, on)}
            />
            <span className={styles.foundText}>
              <span className={styles.serverName}>{server.name}</span>
              <span className={styles.serverDetail}>{foundDetail(server, bridge?.home ?? null)}</span>
              {server.note && <span className={styles.foundNote}>{server.note}</span>}
            </span>
          </label>
        ))}
      </SettingsList>
      {problem && <p className={page.problem}>{problem}</p>}
    </>
  )
}

/** One MCP server, and its tools and buttons while it is open. */
function ServerRow({
  state,
  server,
  open,
  onToggle,
  onProblem,
}: {
  state: EngineState
  server: McpServer
  open: boolean
  onToggle: () => void
  onProblem: (problem: string | null) => void
}) {
  const { client } = state
  const [busy, setBusy] = useState<string | null>(null)
  const [sure, setSure] = useState(false)
  const status = serverStatus(server)

  // biome-ignore lint/correctness/useExhaustiveDependencies: closing it forgets a half-done remove
  useEffect(() => setSure(false), [open])

  const act = async (name: string, work: () => Promise<unknown>) => {
    setBusy(name)
    onProblem(null)
    try {
      await work()
    } catch (error) {
      onProblem(messageOf(error))
    } finally {
      setBusy(null)
    }
  }

  return (
    <div className={open ? styles.serverOpen : styles.server}>
      <button type="button" className={styles.serverHead} aria-expanded={open} onClick={onToggle}>
        <span className={styles.serverText}>
          <span className={styles.serverName}>{server.name}</span>
          <span className={styles.serverDetail} title={server.command?.join(' ') ?? server.url ?? ''}>
            {server.command?.map((word) => shortPath(word, bridge?.home ?? null)).join(' ') ?? server.url}
          </span>
        </span>
        <span className={styles.status}>
          {status.connected ? (
            <img src={dotConnected} width={7} height={7} alt="" />
          ) : (
            <span className={styles.dotOff} />
          )}
          <span className={styles.statusText}>{status.text}</span>
        </span>
        <span className={styles.tools}>{server.status === 'connected' ? toolsNote(server) : ''}</span>
        <Icon src={open ? iconChevronDown : iconNext} size={14} />
      </button>
      {open && (
        <div className={styles.details}>
          {server.error && <p className={styles.error}>{server.error}</p>}
          {server.status === 'direct' && (
            <p className={styles.empty}>
              It lets only certain apps sign in, so Claude Code and Codex connect to it themselves, each with its own
              sign-in, like in other apps. Its tools that may change something ask you first. Sign in once with each of
              their logins that has not yet.
            </p>
          )}
          <div className={server.status === 'direct' ? styles.hidden : styles.setting}>
            <span className={styles.settingText}>
              <span className={styles.settingName}>Believe what it says about its tools</span>
              <span className={styles.settingDetail}>
                Tools it marks as only reading run without asking. When off, every tool asks first.
              </span>
            </span>
            <Toggle
              on={server.trusted}
              label="Believe what it says about its tools"
              onChange={(trusted) => void act('trust', () => client.request('mcp.trust', { id: server.id, trusted }))}
            />
          </div>
          {server.command && (
            <div className={styles.setting}>
              <span className={styles.settingText}>
                <span className={styles.settingName}>Changes files only in</span>
                <span className={styles.settingDetail}>
                  {server.folders.length > 0
                    ? 'Its own folder, caches, temporary folders and these:'
                    : 'Its own folder, caches and temporary folders. It runs in the data guard, like the agents.'}
                </span>
              </span>
              {bridge && (
                <Button
                  look="secondary"
                  disabled={busy !== null}
                  onClick={async () => {
                    const folder = await bridge?.pickFolder()
                    if (folder && !server.folders.includes(folder))
                      void act('folders', () =>
                        client.request('mcp.folders', { id: server.id, folders: [...server.folders, folder] }),
                      )
                  }}
                >
                  {busy === 'folders' ? 'Starting it again…' : 'Add folder'}
                </Button>
              )}
            </div>
          )}
          {server.folders.map((folder) => (
            <div key={folder} className={styles.folder}>
              <span className={styles.folderPath} title={folder}>
                {shortPath(folder, bridge?.home ?? null)}
              </span>
              <button
                type="button"
                className={styles.folderRemove}
                disabled={busy !== null}
                onClick={() =>
                  void act('folders', () =>
                    client.request('mcp.folders', {
                      id: server.id,
                      folders: server.folders.filter((each) => each !== folder),
                    }),
                  )
                }
              >
                Remove
              </button>
            </div>
          ))}
          {server.tools.map((tool) => (
            <div key={tool.name} className={styles.tool}>
              <span className={styles.toolName}>{toolName(server, tool.name)}</span>
              <span className={styles.toolDetail} title={tool.description}>
                {tool.description}
              </span>
              {tool.asks && <span className={styles.asks}>Asks first</span>}
            </div>
          ))}
          <div className={styles.buttons}>
            {server.url && (
              <Button
                look="secondary"
                disabled={busy !== null}
                onClick={() => void act('login', () => client.request('mcp.login', { id: server.id }))}
              >
                {busy === 'login'
                  ? 'Waiting for the browser…'
                  : server.status === 'direct'
                    ? 'Sign in with each login'
                    : server.status === 'login'
                      ? 'Sign in'
                      : 'Sign in again'}
              </Button>
            )}
            <span className={styles.space} />
            <button
              type="button"
              className={styles.remove}
              disabled={busy !== null}
              onClick={() => {
                if (!sure) return setSure(true)
                void act('remove', () => client.request('mcp.remove', { id: server.id }))
              }}
            >
              {sure ? 'Remove: are you sure?' : 'Remove server'}
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

/** Adds an MCP server: a program that the engine starts, or the address of one that runs elsewhere. */
function AddServer({ state, onDone }: { state: EngineState; onDone: () => void }) {
  const [name, setName] = useState('')
  const [way, setWay] = useState<'program' | 'address'>('program')
  const [command, setCommand] = useState('')
  const [address, setAddress] = useState('')
  const [header, setHeader] = useState('')
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  // Made once, so that adding again after a failure adds nothing twice.
  const id = useRef(crypto.randomUUID())

  const add = async () => {
    setProblem(null)
    const words = splitCommand(command)
    const parsed = header.trim() ? headerOf(header) : null
    if (header.trim() && !parsed) return setProblem('A header looks like "Name: value".')
    if (way === 'program' && words.length === 0) return setProblem('Say the command that starts the server.')
    if (way === 'address' && !address.trim()) return setProblem('Say the address of the server.')
    setBusy(true)
    try {
      await state.client.request('mcp.add', {
        id: id.current,
        name: name.trim(),
        ...(way === 'program'
          ? { command: words }
          : { url: address.trim(), ...(parsed ? { headers: Object.fromEntries([parsed]) } : {}) }),
      })
      onDone()
    } catch (error) {
      setProblem(messageOf(error))
      id.current = crypto.randomUUID()
    } finally {
      setBusy(false)
    }
  }

  return (
    <form
      className={styles.add}
      onSubmit={(event) => {
        event.preventDefault()
        void add()
      }}
    >
      <label className={styles.field}>
        <span className={styles.label}>Name</span>
        <input
          className={styles.input}
          placeholder="browser"
          value={name}
          // biome-ignore lint/a11y/noAutofocus: the form opens to be filled in
          autoFocus
          onChange={(event) => setName(event.target.value)}
        />
      </label>
      <fieldset className={styles.ways} aria-label="What it is">
        {(['program', 'address'] as const).map((each) => (
          <button
            key={each}
            type="button"
            aria-pressed={way === each}
            className={way === each ? styles.waySelected : styles.way}
            onClick={() => setWay(each)}
          >
            {each === 'program' ? 'A program' : 'An address'}
          </button>
        ))}
      </fieldset>
      {way === 'program' ? (
        <label className={styles.field}>
          <span className={styles.label}>Command</span>
          <input
            className={styles.inputCode}
            placeholder="npx -y chrome-devtools-mcp@latest"
            value={command}
            onChange={(event) => setCommand(event.target.value)}
          />
        </label>
      ) : (
        <>
          <label className={styles.field}>
            <span className={styles.label}>Address</span>
            <input
              className={styles.inputCode}
              placeholder="https://mcp.example.com/mcp"
              value={address}
              onChange={(event) => setAddress(event.target.value)}
            />
          </label>
          <label className={styles.field}>
            <span className={styles.label}>Header</span>
            <input
              className={styles.inputCode}
              type="password"
              placeholder="Authorization: Bearer … (kept in the keychain)"
              value={header}
              onChange={(event) => setHeader(event.target.value)}
            />
          </label>
        </>
      )}
      {problem && <p className={styles.error}>{problem}</p>}
      <div className={styles.buttons}>
        <span className={styles.space} />
        <Button look="ghost" onClick={onDone} disabled={busy}>
          Cancel
        </Button>
        <Button type="submit" disabled={busy || !name.trim()}>
          {busy ? 'Adding…' : 'Add server'}
        </Button>
      </div>
    </form>
  )
}
