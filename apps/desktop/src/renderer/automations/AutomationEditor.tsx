import {
  type AutomationRun,
  EFFORT_NAMES,
  GITHUB_EVENT_WORDS,
  type ProjectBranch,
  scheduleWords,
  timeWords,
} from '@vecdo/protocol'
import { useContext, useEffect, useRef, useState } from 'react'
import { isLow } from '../accounts/plan.ts'
import iconArrowUp from '../assets/icon-arrow-up.svg'
import iconBranch from '../assets/icon-branch.svg'
import iconChevronDown from '../assets/icon-chevron-down.svg'
import iconComputer from '../assets/icon-computer.svg'
import iconFolder from '../assets/icon-folder.svg'
import iconMore from '../assets/icon-more.svg'
import iconPlus from '../assets/icon-plus-14.svg'
import iconRepository from '../assets/icon-repository.svg'
import iconTrash from '../assets/icon-trash.svg'
import { Composer } from '../composer/Composer.tsx'
import { activeChoice, pickedOf, startChoice } from '../composer/choice.ts'
import { bridge } from '../engine.ts'
import { modelName, relativeDay, usageAge, usageLeft } from '../new-conversation/plan.ts'
import { Confirm } from '../parts/Confirm.tsx'
import { Menu, type MenuSection } from '../parts/Menu.tsx'
import { Button, Icon, projectIcon, Toggle } from '../parts/parts.tsx'
import { TaskMark } from '../parts/TaskMark.tsx'
import { toneOfMark } from '../parts/task-marks.ts'
import { useRowMenu } from '../parts/useRowMenu.tsx'
import { PermissionChip } from '../permission/FullPermission.tsx'
import { onComputerWords } from '../permission/plan.ts'
import { shortPath } from '../settings/plan.ts'
import { recentProjects } from '../shell/plan.ts'
import type { EngineData, EngineState } from '../state/engine-state.ts'
import { VoiceContext } from '../voice/context.ts'
import styles from './AutomationEditor.module.css'
import { AutomationNotes } from './AutomationNotes.tsx'
import {
  type AutomationForm,
  canUse,
  computerOf,
  EVENT_CHIPS,
  formOf,
  GITHUB_EVENTS,
  GITHUB_FIRST,
  MODES,
  newsWords,
  nextWords,
  RECIPES,
  runState,
  runsByDay,
  runsWith,
  runTime,
  SERVICES,
  sameForm,
  serverFor,
  serviceOf,
  toggleDay,
  WEEK,
} from './plan.ts'

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

/** Every quarter of an hour, for the menu of a time. Typing "9:15" finds it. */
const TIMES = Array.from({ length: 96 }, (_, quarter) => {
  const hours = Math.floor(quarter / 4)
  return `${String(hours).padStart(2, '0')}:${String((quarter % 4) * 15).padStart(2, '0')}`
})

/**
 * Screen "New automation", and the page of one automation, as the owner chose on 2026-12-09 (option 1 of "automations",
 * tab 3, and "automations-daily", tab 4): its name, when it runs, what it may do, and what each run does in the composer
 * of a new conversation, with its account and model, and below it the folder, This computer for work without code, and the
 * branch. Only logins: a key costs money with every run. A new one can start from a recipe. Of one that exists: on or
 * off, Run now, Delete, the notes its runs keep, and all its runs by day.
 */
export function AutomationEditor({
  state,
  data,
  id,
  example,
  onSaved,
  onOpen,
  onDeleted,
  onAddAccount,
}: {
  state: EngineState
  data: EngineData
  /** The automation to change, `null` for a new one. */
  id: string | null
  /** For a new one: the recipe it is filled in with. */
  example: number | null
  onSaved: (id: string) => void
  /** Opens the task of a run. */
  onOpen: (workspaceId: string) => void
  onDeleted: () => void
  onAddAccount: () => void
}) {
  const { client } = state
  const existing = id ? (data.automations.find((automation) => automation.id === id) ?? null) : null
  /** What the user changed. Without changes the form shows the automation as it is now, also after it was saved. */
  const [edited, setForm] = useState<AutomationForm | null>(null)
  const form = edited ?? formOf(existing, example, data.projects, data.servers)
  const newId = useRef(crypto.randomUUID())
  const voice = useContext(VoiceContext)
  const fields = useRef<HTMLDivElement>(null)
  const [saving, setSaving] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const [menu, setMenu] = useState<'folders' | 'branches' | 'source' | 'event' | 'server' | { time: number } | null>(
    null,
  )
  const [branches, setBranches] = useState<ProjectBranch[] | null>(null)
  const [runs, setRuns] = useState<AutomationRun[]>([])
  const [removing, setRemoving] = useState(false)
  const folderButton = useRef<HTMLButtonElement>(null)
  const branchButton = useRef<HTMLButtonElement>(null)
  const timeButton = useRef<HTMLButtonElement | null>(null)
  const sourceButton = useRef<HTMLButtonElement>(null)
  const eventButton = useRef<HTMLButtonElement>(null)
  const serverButton = useRef<HTMLButtonElement>(null)
  const more = useRowMenu(200)

  const computer = computerOf(data.projects)
  const project = data.projects.find(({ id: projectId }) => projectId === form.projectId) ?? null
  // This computer before Vecdo has made it: no folder and no git.
  const git = !form.computer && (project?.git ?? false)
  // A folder without git has no branch for code.
  const mode = git || form.mode !== 'code' ? form.mode : 'ask'
  // One that asks first does so also with full permission, and one that only reports changes nothing.
  const asks = mode !== 'code'
  // Only logins run automations, never an API key (6A).
  const logins = data.accounts.filter(({ kind }) => kind === 'login')
  const choice = activeChoice(form.picked, logins, () => startChoice(logins, data.settings))
  const saved = existing ? formOf(existing, null, data.projects) : null
  const changed = !saved || (edited !== null && !sameForm(edited, saved))

  // Its runs are read again whenever one of them changes, which its last run says.
  const lastRun = JSON.stringify(existing?.lastRun ?? null)
  // biome-ignore lint/correctness/useExhaustiveDependencies: `lastRun` is what makes them be read again
  useEffect(() => {
    if (!id) return setRuns([])
    let gone = false
    client.request('automation.runs', { id }).then(
      (list) => !gone && setRuns(list),
      () => {},
    )
    return () => {
      gone = true
    }
  }, [client, id, lastRun])

  const save = async () => {
    if (saving || voice?.control.finishIn(fields.current)) return
    const name = form.name.trim()
    const prompt = form.prompt.trim()
    if (!name) return setProblem('Give it a name.')
    if (!prompt) return setProblem('Say what each run should do.')
    if (!project && !form.computer) return setProblem('Choose a folder for its runs.')
    if (form.trigger.kind === 'service' && !form.trigger.serverId) {
      const { name: service } = serviceOf(form.trigger.event)
      return setProblem(`Add ${service} in Settings › MCP and skills first, then choose it here.`)
    }
    if (!choice) return setProblem('Choose an available account and model. Automations cannot use an API key.')
    setSaving(true)
    setProblem(null)
    try {
      // This computer is made the first time something goes there.
      const place = form.computer ? await client.request('project.computer', { id: crypto.randomUUID() }) : project
      if (!place) return
      const automation = await client.request('automation.save', {
        ...{ id: id ?? newId.current, projectId: place.id, name, prompt, mode },
        ...{ schedule: { days: form.days, times: form.times }, trigger: form.trigger },
        from: place.git ? form.from : null,
        ...{ accountId: choice.account.id, model: choice.model, effort: choice.effort },
      })
      setForm(null)
      onSaved(automation.id)
    } catch (error) {
      setProblem(messageOf(error))
    } finally {
      setSaving(false)
    }
  }

  const openBranches = () => {
    if (menu === 'branches') return setMenu(null)
    if (!project) return
    setMenu('branches')
    setBranches(null)
    client.request('project.branches', { projectId: project.id }).then(setBranches, (error: unknown) => {
      setMenu(null)
      setProblem(messageOf(error))
    })
  }

  const folderSections: MenuSection[] = [
    {
      key: 'computer',
      searched: true,
      rows: [
        {
          key: 'computer',
          icon: iconComputer,
          name: 'This computer',
          detail: 'No folder',
          selected: form.computer || (computer !== null && computer.id === project?.id),
          onPick: () =>
            setForm({
              ...{ ...form, projectId: computer?.id ?? null, computer: computer === null, from: null },
              mode: form.mode === 'code' ? 'ask' : form.mode,
            }),
        },
      ],
    },
    {
      key: 'recent',
      heading: 'Recent',
      searched: true,
      rows: recentProjects(data.projects)
        .filter((other) => other.id !== computer?.id)
        .map((other) => ({
          key: other.id,
          icon: projectIcon(other),
          name: other.name,
          detail: other.git ? (other.branch ?? undefined) : 'No git',
          selected: !form.computer && other.id === project?.id,
          onPick: () =>
            setForm({
              ...{ ...form, projectId: other.id, computer: false, from: null },
              mode: other.git || form.mode !== 'code' ? form.mode : 'ask',
            }),
        })),
    },
  ]
  const own = (branches ?? []).filter(({ workspaceId, merged }) => workspaceId === null && !merged)
  const branchSections: MenuSection[] = [
    {
      key: 'from',
      heading: mode === 'code' ? 'Its branch starts from' : 'Each run makes a new branch from',
      searched: true,
      note: branches ? undefined : 'Looking for the branches…',
      rows: [
        {
          key: 'current',
          icon: iconBranch,
          name: project?.branch ? `${project.branch}, the branch of the folder` : 'The branch of the folder',
          detail: 'Newest',
          selected: form.from === null,
          onPick: () => setForm({ ...form, from: null }),
        },
        ...own
          .filter(({ current }) => !current)
          .map((branch) => ({
            key: branch.name,
            icon: iconBranch,
            name: branch.name,
            detail: relativeDay(branch.updatedAt),
            selected: form.from === branch.name,
            onPick: () => setForm({ ...form, from: branch.name }),
          })),
      ],
    },
  ]
  const timeSections = (index: number): MenuSection[] => [
    {
      key: 'times',
      searched: true,
      rows: TIMES.map((time) => ({
        key: time,
        name: timeWords(time),
        selected: form.times[index] === time,
        disabled: form.times.includes(time) && form.times[index] !== time,
        onPick: () => setForm({ ...form, times: form.times.with(index, time).toSorted() }),
      })),
    },
    ...(form.times.length > 1
      ? [
          {
            key: 'remove',
            searched: false,
            rows: [
              {
                key: 'remove',
                icon: iconTrash,
                name: 'Remove this time',
                danger: true,
                onPick: () => setForm({ ...form, times: form.times.filter((_, other) => other !== index) }),
              },
            ],
          },
        ]
      : []),
  ]
  const addTime = () => {
    const free =
      TIMES.find((time) => time >= '12:00' && !form.times.includes(time)) ??
      TIMES.find((time) => !form.times.includes(time))
    if (free) setForm({ ...form, times: [...form.times, free].toSorted() })
  }
  const fromLabel = form.from ?? project?.branch ?? 'the branch of the folder'
  const placeName = form.computer ? 'This computer' : (project?.name ?? 'Choose a folder')
  const placeIcon = form.computer ? iconComputer : project ? projectIcon(project) : iconFolder
  /** Changes the branch or the label of a trigger of GitHub. */
  const setTrigger = (changes: { branch?: string | null; label?: string | null }) =>
    form.trigger.kind === 'github' && setForm({ ...form, trigger: { ...form.trigger, ...changes } })
  const sourceSections: MenuSection[] = [
    {
      key: 'source',
      searched: false,
      rows: [
        {
          key: 'github',
          icon: iconRepository,
          name: 'GitHub',
          detail: 'Its repository',
          selected: form.trigger.kind === 'github',
          onPick: () => form.trigger.kind !== 'github' && setForm({ ...form, trigger: GITHUB_FIRST }),
        },
        {
          key: 'folder',
          icon: iconFolder,
          name: 'A folder',
          detail: 'Files that change',
          selected: form.trigger.kind === 'folder',
          onPick: () => form.trigger.kind !== 'folder' && setForm({ ...form, trigger: { kind: 'folder', path: null } }),
        },
      ],
    },
    {
      key: 'services',
      heading: 'Through their MCP servers',
      searched: false,
      rows: SERVICES.map((service) => {
        const [event = 'sentryNewIssue'] = service.events
        const serverId = serverFor(event, data.servers)
        return {
          key: service.name,
          name: service.name,
          disabled: service.soon,
          detail: service.soon ? 'Soon' : serverId ? undefined : 'Add its MCP server first',
          selected: form.trigger.kind === 'service' && service.events.includes(form.trigger.event),
          onPick: () => setForm({ ...form, trigger: { kind: 'service', serverId, event, where: null } }),
        }
      }),
    },
  ]
  const capital = (words: string) => words.charAt(0).toUpperCase() + words.slice(1)
  const { trigger } = form
  const eventSections: MenuSection[] = [
    {
      key: 'event',
      searched: false,
      rows:
        trigger.kind === 'service'
          ? serviceOf(trigger.event).events.map((event) => ({
              key: event,
              name: capital(EVENT_CHIPS[event]),
              selected: trigger.event === event,
              onPick: () => setForm({ ...form, trigger: { ...trigger, event, where: null } }),
            }))
          : GITHUB_EVENTS.map((event) => ({
              key: event,
              name: capital(GITHUB_EVENT_WORDS[event]),
              selected: trigger.kind === 'github' && trigger.event === event,
              onPick: () => setForm({ ...form, trigger: { kind: 'github', event, branch: null, label: null } }),
            })),
    },
  ]
  const serverSections: MenuSection[] = [
    {
      key: 'server',
      heading: 'Asked through',
      searched: false,
      note: data.servers.length === 0 ? 'Add the MCP server of the service in Settings › MCP and skills.' : undefined,
      rows: data.servers.map((server) => ({
        key: server.id,
        name: server.name,
        detail:
          server.status === 'connected' ? undefined : server.status === 'login' ? 'Wants a sign-in' : server.status,
        selected: trigger.kind === 'service' && trigger.serverId === server.id,
        onPick: () => trigger.kind === 'service' && setForm({ ...form, trigger: { ...trigger, serverId: server.id } }),
      })),
    },
  ]
  const serverName = trigger.kind === 'service' ? data.servers.find(({ id }) => id === trigger.serverId)?.name : null
  const branchLabel =
    mode === 'code'
      ? `${existing?.branch && existing.projectId === project?.id ? existing.branch : 'Its own branch'}, from ${fromLabel}`
      : `New branch from ${fromLabel}`

  return (
    <div className={styles.page}>
      <div ref={fields} className={styles.content}>
        <div className={styles.top}>
          <h1 className={styles.title}>{existing ? existing.name : 'New automation'}</h1>
          <span className={styles.space} />
          {existing && (
            <>
              <span className={styles.quiet}>{existing.on ? 'On' : 'Off'}</span>
              <Toggle
                on={existing.on}
                label={`${existing.name} runs at its times`}
                onChange={(on) =>
                  void client.request('automation.switch', { id: existing.id, on }).then(
                    () => setProblem(null),
                    (error: unknown) => setProblem(messageOf(error)),
                  )
                }
              />
              <Button
                look="secondary"
                onClick={() =>
                  void client.request('automation.run', { id: existing.id, runId: crypto.randomUUID() }).then(
                    (run) => {
                      if (run.status === 'started' && run.workspaceId) onOpen(run.workspaceId)
                      else setProblem(run.reason ?? 'It could not start.')
                    },
                    (error: unknown) => setProblem(messageOf(error)),
                  )
                }
              >
                <span className={styles.runNow}>
                  <Icon src={iconArrowUp} size={14} />
                  Run now
                </span>
              </Button>
              <button
                type="button"
                className={styles.more}
                aria-label={`What to do with ${existing.name}`}
                aria-haspopup="menu"
                aria-expanded={more.openKey === existing.id}
                onClick={(event) =>
                  more.open(
                    existing.id,
                    [{ key: 'delete', icon: iconTrash, name: 'Delete', danger: true, onPick: () => setRemoving(true) }],
                    event.currentTarget,
                  )
                }
              >
                <Icon src={iconMore} />
              </button>
            </>
          )}
        </div>
        <p className={styles.intro}>
          {existing
            ? existing.stopped
              ? `Turned off: ${existing.stopped}`
              : `${nextWords(existing, Date.now(), runsWith(existing, data))}${runs.length > 0 ? ` · ${runs.length} ${runs.length === 1 ? 'run' : 'runs'}` : ''}`
            : 'Vecdo starts this task by itself, at the times you choose or when something happens. Each run is a new task.'}
        </p>

        {!existing && (
          <div className={styles.recipes}>
            <span className={styles.recipesLabel}>Start from a recipe</span>
            {RECIPES.flatMap((recipe, index) =>
              canUse(recipe)
                ? [
                    <button
                      key={recipe.name}
                      type="button"
                      className={styles.recipe}
                      onClick={() => setForm(formOf(null, index, data.projects, data.servers))}
                    >
                      <span className={styles.glyph} style={{ color: recipe.colour }}>
                        {recipe.glyph}
                      </span>
                      {recipe.name}
                    </button>,
                  ]
                : [],
            )}
          </div>
        )}

        {!existing && (
          <label className={styles.field}>
            <span className={styles.label}>Name</span>
            <input
              className={styles.input}
              value={form.name}
              placeholder="Like Dependency check"
              onChange={(event) => setForm({ ...form, name: event.target.value })}
            />
          </label>
        )}

        <div className={styles.field}>
          <span className={styles.label}>When</span>
          <div className={styles.segments}>
            <button
              type="button"
              className={styles.segment}
              aria-pressed={form.trigger.kind === 'schedule'}
              onClick={() => setForm({ ...form, trigger: { kind: 'schedule' } })}
            >
              On a schedule
            </button>
            <button
              type="button"
              className={styles.segment}
              aria-pressed={form.trigger.kind !== 'schedule'}
              onClick={() => form.trigger.kind === 'schedule' && setForm({ ...form, trigger: GITHUB_FIRST })}
            >
              When something happens
            </button>
          </div>
          {form.trigger.kind === 'schedule' ? (
            <>
              <div className={styles.when}>
                {WEEK.map(({ day, letter, name }) => (
                  <button
                    key={day}
                    type="button"
                    className={form.days.includes(day) ? styles.dayOn : styles.day}
                    aria-pressed={form.days.includes(day)}
                    title={name}
                    onClick={() => setForm({ ...form, days: toggleDay(form.days, day) })}
                  >
                    {letter}
                  </button>
                ))}
                <span className={styles.at}>at</span>
                {form.times.map((time, index) => (
                  <button
                    key={time}
                    ref={(element) => {
                      if (typeof menu === 'object' && menu?.time === index) timeButton.current = element
                    }}
                    type="button"
                    className={styles.time}
                    aria-haspopup="menu"
                    aria-expanded={typeof menu === 'object' && menu?.time === index}
                    onClick={(event) => {
                      timeButton.current = event.currentTarget
                      setMenu(typeof menu === 'object' && menu?.time === index ? null : { time: index })
                    }}
                  >
                    {timeWords(time)}
                    <Icon src={iconChevronDown} size={12} />
                  </button>
                ))}
                {form.times.length < 24 && (
                  <button type="button" className={styles.addTime} onClick={addTime}>
                    <Icon src={iconPlus} size={14} />
                    Another time
                  </button>
                )}
              </div>
              <span className={styles.hint}>
                {scheduleWords({ days: form.days, times: form.times })}.{' '}
                {nextWords({ on: true, since: Date.now(), schedule: { days: form.days, times: form.times } })}, in the
                time of this computer.
              </span>
            </>
          ) : (
            <>
              <div className={styles.when}>
                <button
                  ref={sourceButton}
                  type="button"
                  className={styles.time}
                  aria-haspopup="menu"
                  aria-expanded={menu === 'source'}
                  onClick={() => setMenu(menu === 'source' ? null : 'source')}
                >
                  {form.trigger.kind === 'github'
                    ? 'GitHub'
                    : form.trigger.kind === 'service'
                      ? serviceOf(form.trigger.event).name
                      : 'A folder'}
                  <Icon src={iconChevronDown} size={12} />
                </button>
                {trigger.kind === 'service' ? (
                  <>
                    <button
                      ref={eventButton}
                      type="button"
                      className={styles.time}
                      aria-haspopup="menu"
                      aria-expanded={menu === 'event'}
                      onClick={() => setMenu(menu === 'event' ? null : 'event')}
                    >
                      {EVENT_CHIPS[trigger.event]}
                      <Icon src={iconChevronDown} size={12} />
                    </button>
                    {serviceOf(trigger.event).where[trigger.event] && (
                      <input
                        className={styles.wide}
                        aria-label="Where"
                        value={trigger.where ?? ''}
                        placeholder={serviceOf(trigger.event).where[trigger.event]}
                        onChange={(event) =>
                          setForm({ ...form, trigger: { ...trigger, where: event.target.value.trimStart() || null } })
                        }
                      />
                    )}
                    <span className={styles.at}>through</span>
                    <button
                      ref={serverButton}
                      type="button"
                      className={styles.time}
                      aria-haspopup="menu"
                      aria-expanded={menu === 'server'}
                      onClick={() => setMenu(menu === 'server' ? null : 'server')}
                    >
                      {serverName ?? 'Choose its MCP server'}
                      <Icon src={iconChevronDown} size={12} />
                    </button>
                  </>
                ) : form.trigger.kind === 'github' ? (
                  <>
                    <button
                      ref={eventButton}
                      type="button"
                      className={styles.time}
                      aria-haspopup="menu"
                      aria-expanded={menu === 'event'}
                      onClick={() => setMenu(menu === 'event' ? null : 'event')}
                    >
                      {GITHUB_EVENT_WORDS[form.trigger.event]}
                      <Icon src={iconChevronDown} size={12} />
                    </button>
                    {form.trigger.event === 'checkFailed' && (
                      <>
                        <span className={styles.at}>on</span>
                        <input
                          className={styles.small}
                          aria-label="The branch"
                          value={form.trigger.branch ?? ''}
                          placeholder={project?.branch ?? 'main'}
                          onChange={(event) => setTrigger({ branch: event.target.value.trim() || null })}
                        />
                      </>
                    )}
                    {form.trigger.event === 'issueLabeled' && (
                      <>
                        <span className={styles.at}>label</span>
                        <input
                          className={styles.small}
                          aria-label="The label"
                          value={form.trigger.label ?? ''}
                          placeholder="vecdo"
                          onChange={(event) => setTrigger({ label: event.target.value.trim() || null })}
                        />
                      </>
                    )}
                  </>
                ) : (
                  <button
                    type="button"
                    className={styles.time}
                    onClick={() =>
                      void bridge
                        ?.pickFolder()
                        .then((path) => path && setForm({ ...form, trigger: { kind: 'folder', path } }))
                    }
                  >
                    {form.trigger.kind === 'folder' && form.trigger.path
                      ? shortPath(form.trigger.path, bridge?.home ?? null)
                      : 'Its own folder'}
                    <Icon src={iconChevronDown} size={12} />
                  </button>
                )}
              </div>
              <span className={styles.hint}>
                {trigger.kind === 'service'
                  ? `Vecdo asks ${serverName ?? 'its MCP server'} every 15 minutes with a tool that only reads. That uses nothing of your plan: a run starts only when there is something new, with all of it, at most 10 a day.${trigger.event === 'gmailNewMail' ? ' Each look uses 10 of the 5,000 requests a day of your Google project.' : ''}`
                  : form.trigger.kind === 'github'
                    ? `Vecdo looks every 15 minutes while this computer is awake, with the GitHub CLI, in the repository of ${placeName}. That uses nothing of your plan: a run starts only when there is something new, with all of it, at most 10 a day.`
                    : 'Vecdo watches the folder while it runs, and looks every 15 minutes. A run starts only when files changed, with their names, at most 10 a day.'}
              </span>
            </>
          )}
        </div>

        <div className={styles.field}>
          <span className={styles.label}>What it may do</span>
          <fieldset className={styles.modes} aria-label="What it may do">
            {MODES.map((one) => (
              <label
                key={one.mode}
                className={styles.mode}
                title={one.mode === 'code' && !git ? 'Needs a folder with git' : undefined}
              >
                <input
                  type="radio"
                  name="automation-mode"
                  className={styles.choice}
                  value={one.mode}
                  checked={mode === one.mode}
                  disabled={one.mode === 'code' && !git}
                  onChange={() => setForm({ ...form, mode: one.mode })}
                />
                <span className={styles.radio} />
                <span className={styles.modeText}>
                  <span className={styles.modeName}>{one.name}</span>
                  <span className={styles.modeWhat}>{one.what}</span>
                </span>
              </label>
            ))}
          </fieldset>
        </div>

        <div className={styles.field}>
          <span className={styles.label}>What to do</span>
          <Composer
            text={form.prompt}
            onText={(prompt) => setForm({ ...form, prompt })}
            placeholder="What each run should do, like a message to a new task"
            account={choice?.account ?? null}
            model={choice ? modelName(choice.account, choice.model) : null}
            effort={choice?.effort ? EFFORT_NAMES[choice.effort] : null}
            left={choice ? usageLeft(choice.account, choice.model) : null}
            age={choice ? usageAge(choice.account, choice.model) : null}
            low={choice ? isLow(choice.account, choice.model) : false}
            onSend={() => void save()}
            sendless
            permission={!asks && <PermissionChip project={form.computer ? computer : project} />}
            picker={
              data.settings
                ? {
                    accounts: logins,
                    settings: data.settings,
                    choice,
                    onChoose: (next) => setForm({ ...form, picked: pickedOf(next) }),
                    onAddAccount,
                    onOrder: (order, chosen) =>
                      void client
                        .request('settings.set', chosen ? { menuModels: order } : { modelOrder: order })
                        .catch((error: unknown) => setProblem(messageOf(error))),
                  }
                : undefined
            }
          />
          <div className={styles.placeLine}>
            <button
              ref={folderButton}
              type="button"
              className={styles.place}
              aria-haspopup="menu"
              aria-expanded={menu === 'folders'}
              onClick={() => setMenu(menu === 'folders' ? null : 'folders')}
            >
              <Icon src={placeIcon} />
              <span className={styles.placeLabel}>{placeName}</span>
              <Icon src={iconChevronDown} size={12} />
            </button>
            {git && (
              <button
                ref={branchButton}
                type="button"
                className={styles.place}
                aria-haspopup="menu"
                aria-expanded={menu === 'branches'}
                onClick={openBranches}
              >
                <Icon src={iconBranch} />
                <span className={styles.placeLabel}>{branchLabel}</span>
                <Icon src={iconChevronDown} size={12} />
              </button>
            )}
            {(form.computer || project?.computer) && (
              <span className={styles.noGit}>{onComputerWords(data.settings, asks ? null : computer)}</span>
            )}
            {project && !project.computer && !form.computer && !git && (
              <span className={styles.noGit}>No git · each run works in a copy</span>
            )}
          </div>
        </div>

        {problem && <p className={styles.problem}>{problem}</p>}
        {(changed || !existing) && (
          <div className={styles.actions}>
            {existing && (
              <Button look="ghost" onClick={() => setForm(null)}>
                Discard changes
              </Button>
            )}
            <Button look="ember" disabled={saving} onClick={() => void save()}>
              {existing ? 'Save' : 'Create automation'}
            </Button>
          </div>
        )}

        {existing && <AutomationNotes client={client} automation={existing} />}

        {existing &&
          runsByDay(runs.map((run) => ({ ...run, automation: existing }))).map(({ day, runs: ofDay }) => (
            <section key={day} className={styles.group} aria-label={day}>
              <div className={styles.heading}>
                <span className={styles.headingTitle}>{day}</span>
                <span className={styles.headingNote}>{ofDay.length}</span>
              </div>
              {ofDay.map((run) => {
                const { state: how, words } = runState(run, data.chats)
                const workspace = data.workspaces.find(({ id: workspaceId }) => workspaceId === run.workspaceId)
                return (
                  <button
                    key={run.id}
                    type="button"
                    className={styles.runRow}
                    disabled={!workspace}
                    onClick={() => workspace && onOpen(workspace.id)}
                  >
                    {how === 'skipped' ? (
                      <span className={styles.skipped} />
                    ) : (
                      <TaskMark is={how} colour="var(--status-running)" done="var(--status-done)" />
                    )}
                    <span className={run.nothing ? styles.whatQuiet : styles.what}>
                      {runTime(run)}
                      {run.news.length > 0 && <span className={styles.newsWords}> · {newsWords(run.news)}</span>}
                    </span>
                    <span className={(how === 'skipped' ? undefined : styles[toneOfMark(how)]) ?? styles.quiet}>
                      {words}
                    </span>
                    {/* The branch of a run that found nothing new went with it. */}
                    <span className={styles.branch}>{run.nothing ? '' : (workspace?.branch ?? '')}</span>
                  </button>
                )
              })}
            </section>
          ))}
      </div>
      {menu === 'folders' && (
        <Menu anchor={folderButton} search="Search folders" sections={folderSections} onClose={() => setMenu(null)} />
      )}
      {menu === 'branches' && (
        <Menu anchor={branchButton} search="Search branches" sections={branchSections} onClose={() => setMenu(null)} />
      )}
      {menu === 'source' && (
        <Menu anchor={sourceButton} width={320} sections={sourceSections} onClose={() => setMenu(null)} />
      )}
      {menu === 'event' && (
        <Menu anchor={eventButton} width={340} sections={eventSections} onClose={() => setMenu(null)} />
      )}
      {menu === 'server' && (
        <Menu anchor={serverButton} width={300} sections={serverSections} onClose={() => setMenu(null)} />
      )}
      {typeof menu === 'object' && menu !== null && (
        <Menu
          anchor={timeButton}
          width={200}
          search="Type a time, like 9:15"
          sections={timeSections(menu.time)}
          onClose={() => setMenu(null)}
        />
      )}
      {more.menu}
      {removing && existing && (
        <Confirm
          title={`Delete ${existing.name}?`}
          action="Delete"
          onConfirm={() => client.request('automation.remove', { id: existing.id }).then(onDeleted)}
          onClose={() => setRemoving(false)}
        >
          It starts nothing any more. The tasks of its runs stay, like other tasks.
        </Confirm>
      )}
    </div>
  )
}
