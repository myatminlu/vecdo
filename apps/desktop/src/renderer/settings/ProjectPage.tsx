import type { Allowed, LocalCi, Project, ProjectChecks } from '@vecdo/protocol'
import { useContext, useEffect, useRef, useState } from 'react'
import { isSamePath, lastName } from '../../shared/paths.ts'
import iconFolderOpen from '../assets/icon-folder-open.svg'
import iconRepository from '../assets/icon-repository.svg'
import { BUT, Everything, mergesNow, neverList } from '../bot/everything.ts'
import { ledUntil } from '../bot/hand-overs.ts'
import { untilWord } from '../bot/plan.ts'
import { bridge } from '../engine.ts'
import { Menu, type MenuRow } from '../parts/Menu.tsx'
import { Button, Toggle } from '../parts/parts.tsx'
import { RenameField } from '../parts/RenameField.tsx'
import { ConnectGit } from '../project/ConnectGit.tsx'
import { BranchMenu } from '../shell/BranchMenu.tsx'
import { type EngineState, useEngineData } from '../state/engine-state.ts'
import { LocalSetupList } from './LocalSetupList.tsx'
import { MemoryEditor } from './MemoryEditor.tsx'
import { NoteEditor } from './NoteEditor.tsx'
import own from './ProjectPage.module.css'
import page from './page.module.css'
import { shortPath } from './plan.ts'
import { Choice, FixedValue, SettingsHeading, SettingsList, SettingsRow } from './rows.tsx'
import styles from './SkillsPage.module.css'

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

/**
 * A project, which is a product: its name, its repositories with the main one first, its rules, what agents may always
 * do in it without asking, and the checks that run after their work.
 */
export function ProjectPage({
  state,
  project,
  projects,
  projectActions,
}: {
  state: EngineState
  project: Project
  /** All projects, whose folders can be other repositories of this one's product. */
  projects: Project[]
  /** Hide from the sidebar, Show again and Remove from Vecdo, which asks first. */
  projectActions: (project: Project, tasks: number) => MenuRow[]
}) {
  const { client } = state
  /** This computer has no folder of the user: no repositories, branches or checks, and its name stays. */
  const computer = project.computer
  const [adding, setAdding] = useState(false)
  const addButton = useRef<HTMLButtonElement>(null)
  /** The other repositories of the product after a change, which the engine checks. */
  const setRepositories = (paths: string[]) => {
    setProblem(null)
    client
      .request('project.repositories', { projectId: project.id, paths })
      .catch((error: unknown) => setProblem(messageOf(error)))
  }
  const addFolder = async () => {
    const path = await bridge?.pickFolder()
    if (path) setRepositories([...project.repositories, path])
  }
  const candidates: MenuRow[] = [
    ...projects
      .filter((other) => other.id !== project.id && !project.repositories.some((path) => isSamePath(path, other.path)))
      .map((other) => ({
        key: other.id,
        icon: iconRepository,
        name: other.name,
        under: shortPath(other.path, bridge?.home ?? null),
        onPick: () => setRepositories([...project.repositories, other.path]),
      })),
    ...(bridge ? [{ key: 'open', icon: iconFolderOpen, name: 'Open a folder', onPick: () => void addFolder() }] : []),
  ]
  const [allowed, setAllowed] = useState<Allowed[] | null>(null)
  const [checks, setChecks] = useState<ProjectChecks | null>(null)
  const [ci, setCi] = useState<LocalCi | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [switching, setSwitching] = useState(false)
  const [renaming, setRenaming] = useState(false)
  const branchButton = useRef<HTMLButtonElement>(null)
  const home = bridge?.home ?? null
  const data = useEngineData(state)
  /** The names of the tasks of the project, for what connecting git asks about. */
  const names = new Map(
    data.workspaces
      .filter(({ projectId }) => projectId === project.id)
      .map((workspace) => [
        workspace.id,
        data.chats.find(({ workspaceId }) => workspaceId === workspace.id)?.title ?? workspace.name,
      ]),
  )
  /** What can be done with it and Vecdo Bot, as in its menu. Nothing while the bot is off. */
  const withBot = computer
    ? []
    : projectActions(project, names.size).filter(({ key }) => key === 'bot' || key === 'bot-until')
  /** Everything at once, with which the project can have come under the bot too. */
  const everything = useContext(Everything)
  const ledTo = ledUntil(project, everything?.handed ?? null)
  /** For a project that was handed over alone only where the Decider may merge: else the user is asked there. */
  const merges = mergesNow(everything)
  /** The repository the tasks work in, the folder of the project. */
  const main = lastName(project.path)
  const rename = (name: string | null) => {
    setRenaming(false)
    if (!name || name === project.name) return
    setProblem(null)
    client.request('project.rename', { id: project.id, name }).catch((error: unknown) => setProblem(messageOf(error)))
  }

  useEffect(() => {
    let gone = false
    setAllowed(null)
    setChecks(null)
    setCi(null)
    client.request('allowed.list', { projectId: project.id }).then(
      (rules) => !gone && setAllowed(rules),
      (error: unknown) => !gone && setProblem(messageOf(error)),
    )
    client.request('checks.get', { projectId: project.id }).then(
      (found) => !gone && setChecks(found),
      () => {},
    )
    client.request('ci.get', { projectId: project.id }).then(
      (found) => !gone && setCi(found),
      () => {},
    )
    return () => {
      gone = true
    }
  }, [client, project.id])

  const remove = (rule: Allowed) => {
    setProblem(null)
    client.request('allowed.remove', { id: rule.id }).then(
      () => setAllowed((rules) => rules?.filter(({ id }) => id !== rule.id) ?? null),
      (error: unknown) => setProblem(messageOf(error)),
    )
  }

  return (
    <div className={page.page}>
      <div className={page.content}>
        <div className={own.title}>
          {renaming ? (
            <RenameField value={project.name} label="Name of the project" big onDone={rename} />
          ) : (
            <>
              <h1 className={page.title}>{project.name}</h1>
              {!computer && (
                <Button look="ghost" onClick={() => setRenaming(true)}>
                  Rename
                </Button>
              )}
            </>
          )}
        </div>
        <p className={page.intro}>
          {computer
            ? 'Chats about no folder: about anything, and about this computer itself. Its agents read the whole computer, make new files where you say, and ask before they change or delete something. Each chat keeps its own scripts and reports in a folder of Vecdo.'
            : project.repositories.length > 0
              ? `A product of ${project.repositories.length + 1} repositories. Its tasks work in ${main}, and can change the others too.`
              : `${shortPath(project.path, home)}${project.git ? '' : ', without git'}`}
        </p>

        {!computer && (
          <>
            <SettingsHeading
              title="Repositories"
              note={`${project.repositories.length + 1}`}
              action={
                <Button ref={addButton} look="secondary" onClick={() => setAdding(!adding)}>
                  Add
                </Button>
              }
            />
            <SettingsList label="Repositories">
              <SettingsRow
                name={main}
                detail={
                  project.git
                    ? `The main one, ${shortPath(project.path, home)}. Tasks work in folders of their own; yours stays on its branch.`
                    : `The main one, ${shortPath(project.path, home)}, without a git history yet. Tasks work in copies of it.`
                }
                control={
                  project.git ? (
                    <Choice
                      ref={branchButton}
                      label={project.branch ?? 'No branch'}
                      open={switching}
                      onClick={() => setSwitching(!switching)}
                    />
                  ) : (
                    <FixedValue>Main</FixedValue>
                  )
                }
              />
              {project.repositories.map((path) => (
                <SettingsRow
                  key={path}
                  name={projects.find((other) => isSamePath(other.path, path))?.name ?? lastName(path)}
                  detail={`${shortPath(path, home)}. A task can change it too, when you choose it for the task.`}
                  control={
                    <Button
                      look="ghost"
                      onClick={() => setRepositories(project.repositories.filter((other) => other !== path))}
                    >
                      Remove
                    </Button>
                  }
                />
              ))}
              {project.repositories.length === 0 && (
                <p className={styles.empty}>
                  When the backend, the web app or the mobile app of the same product is in another repository, add it
                  here. Agents read it, and a task can change it too, on a branch of its own.
                </p>
              )}
            </SettingsList>
            <ConnectGit client={client} project={project} names={names} />
            {switching && (
              <BranchMenu
                client={client}
                projectId={project.id}
                target={{ projectId: project.id }}
                anchor={branchButton}
                onClose={() => setSwitching(false)}
              />
            )}
            {adding && (
              <Menu
                anchor={addButton}
                align="right"
                search="Search projects"
                sections={[{ key: 'add', searched: true, rows: candidates }]}
                onClose={() => setAdding(false)}
              />
            )}
          </>
        )}

        <SettingsHeading
          title={computer ? 'Rules for this computer' : 'Rules of this project'}
          note={computer ? 'For every chat about this computer' : 'Besides AGENTS.md, and never committed'}
        />
        <NoteEditor
          key={project.id}
          client={client}
          projectId={project.id}
          name="rules.md"
          label={`Rules of ${project.name}`}
          placeholder={
            computer
              ? 'For example: Never touch ~/Pictures. Keep the Docker volume of shop-db. Ask before you install anything.'
              : 'For example: The API is in backend/ and the app in mobile/. Ask before you change the database.'
          }
        />

        <SettingsHeading
          title={computer ? 'Memory of this computer' : 'Memory of this project'}
          note="Active memory.md + unlimited daily logs"
        />
        <MemoryEditor
          key={`memory:${project.id}`}
          client={client}
          projectId={project.id}
          projectName={project.name}
          computer={computer}
        />

        {!computer && <LocalSetupList key={`local:${project.id}`} state={state} project={project} />}

        <SettingsHeading
          title={computer ? 'Always allowed for this computer' : 'Always allowed in this project'}
          note={allowed ? `${allowed.length}` : undefined}
        />
        <SettingsList label="Always allowed in this project">
          {allowed === null && <p className={styles.empty}>Looking…</p>}
          {allowed?.length === 0 && (
            <p className={styles.empty}>
              Nothing yet. What you answer with "Always allow in this project" shows here, and can be asked again.
            </p>
          )}
          {allowed?.map((rule) => (
            <SettingsRow
              key={rule.id}
              name={rule.title}
              code={rule.detail !== null}
              detail={rule.detail ?? 'This tool, whatever it is given'}
              control={
                <Button look="ghost" onClick={() => remove(rule)}>
                  Ask again
                </Button>
              }
            />
          ))}
        </SettingsList>
        {problem && <p className={page.problem}>{problem}</p>}

        <SettingsHeading title="In Vecdo" />
        <SettingsList label="In Vecdo">
          <SettingsRow
            name="Full access"
            wrap
            detail={
              computer
                ? project.access === 'full'
                  ? 'Its agents work without the data guard, as in your own terminal: they change what you ask for without asking first. Deleting something, rewriting git history that Vecdo could not keep first, spending money and showing passwords, keys or tokens are still asked.'
                  : 'Off: agents read everything, and ask you before they change something outside their own folder. On: as in your own terminal, but deleting is still asked.'
                : project.access === 'full'
                  ? 'Its agents and checks work without the data guard and without the usual questions, as in your own terminal. Deleting data, rewriting git history that Vecdo could not keep first, spending money and showing passwords, keys or tokens are still asked.'
                  : 'Off: agents work in the data guard, and ask you when it blocks something. On: as in your own terminal, without the guard and the usual questions.'
            }
            control={
              <Toggle
                on={project.access === 'full'}
                label="Full access"
                onChange={(on) =>
                  void client
                    .request('project.access', { id: project.id, access: on ? 'full' : 'guarded' })
                    .catch((error: unknown) => setProblem(messageOf(error)))
                }
              />
            }
          />
          {withBot.length > 0 && (
            <SettingsRow
              name="Vecdo Bot"
              wrap
              detail={
                ledTo !== undefined
                  ? `It leads the tasks of the project, and those that begin later, until ${ledTo ? untilWord(ledTo) : 'you take it back'}. ${neverList(merges)} stay yours, ${BUT}.`
                  : 'The tasks here are your own. Handed over, it leads all of them, and those that begin later, until a time or until you take it back.'
              }
              control={
                <span className={own.buttons}>
                  {withBot.toReversed().map(({ key, title, onPick }) => (
                    <Button key={key} look="ghost" title={title} onClick={onPick}>
                      {key === 'bot-until' ? 'Change how long…' : ledTo !== undefined ? 'Take back' : 'Hand over…'}
                    </Button>
                  ))}
                </span>
              }
            />
          )}
          <SettingsRow
            name="Show in the sidebar"
            detail="Hidden, it is only in Hidden projects of the sidebar's menu. Its tasks go on, and their questions still come."
            control={
              <Toggle
                on={project.hiddenAt === null}
                label="Show in the sidebar"
                onChange={(on) =>
                  void client
                    .request('project.hide', { id: project.id, hidden: !on })
                    .catch((error: unknown) => setProblem(messageOf(error)))
                }
              />
            }
          />
          <SettingsRow
            name="Remove from Vecdo"
            wrap
            detail={
              computer
                ? 'Vecdo forgets it and deletes its chats. Your files stay as they are.'
                : `Vecdo forgets it and deletes its tasks with their chats. ${shortPath(project.path, home)} stays as it is.`
            }
            control={
              <Button
                look="ghost"
                onClick={() =>
                  projectActions(project, names.size)
                    .find(({ key }) => key === 'remove')
                    ?.onPick?.()
                }
              >
                Remove…
              </Button>
            }
          />
        </SettingsList>

        {!computer && (
          <>
            <SettingsHeading title="Checks" note={checks?.automatic ? 'Found in the project' : 'Set by you'} />
            <SettingsList label="Checks">
              {checks === null && <p className={styles.empty}>Looking…</p>}
              {checks?.checks.length === 0 && <p className={styles.empty}>None. Change them with: vecdo checks set</p>}
              {checks?.checks.map((check) => (
                <SettingsRow
                  key={check.name}
                  name={check.name}
                  code
                  detail={check.command}
                  control={<FixedValue>After every change</FixedValue>}
                />
              ))}
            </SettingsList>

            <SettingsHeading
              title="CI on this computer"
              note={ci === null ? undefined : ci.automatic ? 'The checks count' : 'Set by you'}
            />
            <SettingsList label="CI on this computer">
              {ci === null && <p className={styles.empty}>Looking…</p>}
              {ci &&
                !ci.automatic &&
                ci.commands.map((command) => (
                  <SettingsRow
                    key={command.name}
                    name={command.name}
                    code
                    detail={command.command}
                    control={
                      <FixedValue>
                        {command.container
                          ? `In a container of ${command.image ?? 'no image'}`
                          : project.access === 'full'
                            ? 'As you (Full access)'
                            : 'In the data guard'}
                      </FixedValue>
                    }
                  />
                ))}
              <SettingsRow
                name="When it runs"
                wrap
                detail={`Only before a merge of the Decider, when GitHub could not run its CI, like at the limit of its minutes: on exactly the commit it merges, and only for your own tasks. ${
                  ci?.automatic === false
                    ? 'Without it the checks of the project count.'
                    : 'Until you set your own, the checks of the project count, which passed on that commit already.'
                } A command in a container runs in one that Vecdo starts, with a copy of the commit and no folder of this computer. Change it with: vecdo ci set "pnpm check" --container "pnpm install && pnpm check" --image node:26`}
                control={null}
              />
            </SettingsList>
          </>
        )}
      </div>
    </div>
  )
}
