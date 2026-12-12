import type { Account, FoundMcpServer, McpServer, Skill } from '@vecdo/protocol'
import { useEffect, useRef, useState } from 'react'
import iconChevronDown from '../assets/icon-chevron-down-14.svg'
import iconNext from '../assets/icon-next.svg'
import { bridge } from '../engine.ts'
import { Button, CheckBox, Dot, Icon, Toggle } from '../parts/parts.tsx'
import type { EngineData, EngineState } from '../state/engine-state.ts'
import { DirectLogins } from './DirectLogins.tsx'
import page from './page.module.css'
import { foundDetail, hasSignIn, headerOf, serverStatus, shortPath, splitCommand, toolName, toolsNote } from './plan.ts'
import { FixedValue, SettingsHeading, SettingsList, SettingsRow } from './rows.tsx'
import { SkillList } from './SkillList.tsx'
import styles from './SkillsPage.module.css'

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

/**
 * MCP and skills: the MCP servers whose tools every agent gets through the engine, with a login only once, and the skills
 * every agent reads. Not drawn in the design; made of the parts of Settings.
 */
export function SkillsPage({
  state,
  data,
  onAskAgent,
  openSkill = null,
}: {
  state: EngineState
  data: EngineData
  /** A skill to open at once, like one that an agent used, by its name. */
  openSkill?: string | null
  /** Starts a new conversation with these words, which ask an agent to write a skill. */
  onAskAgent: (text: string) => void
}) {
  const { client } = state
  const [projectSkills, setProjectSkills] = useState<{ project: string; skill: Skill }[]>([])
  const [opened, setOpened] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)

  // The skills in .agents/skills of each project, besides those for every project, also after one was added.
  // biome-ignore lint/correctness/useExhaustiveDependencies: asked again when the skills for every project change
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
  }, [client, data.projects, data.skills])

  return (
    <div className={page.page}>
      <div className={page.content}>
        <h1 className={page.title}>MCP and skills</h1>
        <p className={page.intro}>
          Every agent on every account gets the same MCP servers and the same skills. Agents see only those here, not
          the ones in the settings of a CLI or an account.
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
              accounts={data.accounts}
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
        <SkillList
          state={state}
          data={data}
          projectSkills={projectSkills}
          onAskAgent={onAskAgent}
          openName={openSkill}
        />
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
        title="Not added yet"
        note={`${found.length}`}
        action={
          <Button look="secondary" onClick={() => void add()} disabled={busy || ticked.size === 0}>
            {busy ? 'Adding…' : ticked.size === 1 ? 'Add 1 server' : `Add ${ticked.size} servers`}
          </Button>
        }
      />
      <SettingsList label="Not added yet">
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
  accounts,
  open,
  onToggle,
  onProblem,
}: {
  state: EngineState
  server: McpServer
  accounts: Account[]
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

  const removeButton = (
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
  )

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
          {status.tone === 'off' ? (
            <span className={styles.dotOff} />
          ) : (
            <Dot colour={status.tone === 'done' ? 'var(--status-done)' : 'var(--status-waiting)'} size={7} />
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
            <DirectLogins state={state} server={server} accounts={accounts} onProblem={onProblem}>
              {removeButton}
            </DirectLogins>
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
          {server.status !== 'direct' && (
            <div className={styles.buttons}>
              {hasSignIn(server) && (
                <Button
                  look="secondary"
                  disabled={busy !== null}
                  onClick={() => void act('login', () => client.request('mcp.login', { id: server.id }))}
                >
                  {busy === 'login'
                    ? 'Waiting for the browser…'
                    : server.status === 'login'
                      ? 'Sign in'
                      : 'Sign in again'}
                </Button>
              )}
              <span className={styles.space} />
              {removeButton}
            </div>
          )}
        </div>
      )}
    </div>
  )
}

/**
 * Google's own MCP servers for mail and calendar, which accept only an OAuth client of the user's own Google Cloud
 * project, and the one scope that reads, which Vecdo asks for.
 */
const GOOGLE = {
  gmail: {
    name: 'gmail',
    label: 'Gmail',
    url: 'https://gmailmcp.googleapis.com/mcp/v1',
    scope: 'https://www.googleapis.com/auth/gmail.readonly',
  },
  calendar: {
    name: 'google-calendar',
    label: 'Google Calendar',
    url: 'https://calendarmcp.googleapis.com/mcp/v1',
    scope: 'https://www.googleapis.com/auth/calendar.events.readonly',
  },
} as const

/**
 * Adds an MCP server: a program that the engine starts, the address of one that runs elsewhere, or Gmail or Google
 * Calendar with an OAuth client of the user's own, as the owner decided on 2026-12-09.
 */
function AddServer({ state, onDone }: { state: EngineState; onDone: () => void }) {
  const [name, setName] = useState('')
  const [way, setWay] = useState<'program' | 'address' | 'google'>('program')
  const [google, setGoogle] = useState<keyof typeof GOOGLE>('gmail')
  const [clientId, setClientId] = useState('')
  const [clientSecret, setClientSecret] = useState('')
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
    if (way === 'google' && (!clientId.trim() || !clientSecret.trim())) {
      return setProblem('Paste the client ID and the client secret of your OAuth client.')
    }
    const service = GOOGLE[google]
    setBusy(true)
    try {
      await state.client.request('mcp.add', {
        id: id.current,
        name: way === 'google' ? name.trim() || service.name : name.trim(),
        ...(way === 'program'
          ? { command: words }
          : way === 'google'
            ? {
                url: service.url,
                client: { id: clientId.trim(), secret: clientSecret.trim(), scopes: [service.scope] },
              }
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
          placeholder={way === 'google' ? GOOGLE[google].name : 'browser'}
          value={name}
          // biome-ignore lint/a11y/noAutofocus: the form opens to be filled in
          autoFocus
          onChange={(event) => setName(event.target.value)}
        />
      </label>
      <fieldset className={styles.ways} aria-label="What it is">
        {(['program', 'address', 'google'] as const).map((each) => (
          <button
            key={each}
            type="button"
            aria-pressed={way === each}
            className={way === each ? styles.waySelected : styles.way}
            onClick={() => setWay(each)}
          >
            {each === 'program' ? 'A program' : each === 'address' ? 'An address' : 'Gmail or Calendar'}
          </button>
        ))}
      </fieldset>
      {way === 'google' ? (
        <>
          <fieldset className={styles.ways} aria-label="Which">
            {(['gmail', 'calendar'] as const).map((each) => (
              <button
                key={each}
                type="button"
                aria-pressed={google === each}
                className={google === each ? styles.waySelected : styles.way}
                onClick={() => setGoogle(each)}
              >
                {GOOGLE[each].label}
              </button>
            ))}
          </fieldset>
          <ol className={styles.steps}>
            <li>
              In the Google Cloud console, make a project, and turn on the {GOOGLE[google].label} API and its MCP
              server.
            </li>
            <li>
              In Google Auth Platform: Audience <b>Personal</b>, a name under Branding, and under Data access only{' '}
              <code>{GOOGLE[google].scope.split('/').at(-1)}</code>.
            </li>
            <li>
              Under Clients, make a <b>Desktop app</b> with "Use this client for an AI-powered agent" on, and paste its
              ID and secret here.
            </li>
            <li>Add it, then Sign in, and allow Vecdo to read in your browser.</li>
          </ol>
          <label className={styles.field}>
            <span className={styles.label}>Client ID</span>
            <input
              className={styles.inputCode}
              placeholder="1234-abc.apps.googleusercontent.com"
              value={clientId}
              onChange={(event) => setClientId(event.target.value)}
            />
          </label>
          <label className={styles.field}>
            <span className={styles.label}>Client secret</span>
            <input
              className={styles.inputCode}
              type="password"
              placeholder="Kept in the keychain, never given to an agent"
              value={clientSecret}
              onChange={(event) => setClientSecret(event.target.value)}
            />
          </label>
        </>
      ) : way === 'program' ? (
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
        <Button type="submit" disabled={busy || (way !== 'google' && !name.trim())}>
          {busy ? 'Adding…' : 'Add server'}
        </Button>
      </div>
    </form>
  )
}
