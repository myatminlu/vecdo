import { createTask } from '@vecdo/client'
import { type Account, ago, EFFORT_NAMES, type GithubRepo, type Project, type ProjectBranch } from '@vecdo/protocol'
import { useEffect, useRef, useState } from 'react'
import { isLow } from '../accounts/plan.ts'
import { Mark } from '../appearance/Brand.tsx'
import iconBranch from '../assets/icon-branch.svg'
import iconChevronDown from '../assets/icon-chevron-down.svg'
import iconComputer from '../assets/icon-computer.svg'
import iconFolder from '../assets/icon-folder.svg'
import iconFolderOpen from '../assets/icon-folder-open.svg'
import iconFolderPlus from '../assets/icon-folder-plus.svg'
import iconPlus from '../assets/icon-plus-14.svg'
import iconRepository from '../assets/icon-repository.svg'
import { type Draft, draftsOf, FILES_ONLY, FOLDERS_ONLY, uploadsOf } from '../composer/attachments.ts'
import { Composer } from '../composer/Composer.tsx'
import { type Picked, pickedOf, resolvePicked, startChoice } from '../composer/choice.ts'
import { type Command, ownCommand } from '../composer/commands.ts'
import { useDraft } from '../composer/drafts.ts'
import { useSharedFolders } from '../composer/folders.ts'
import { useMentions } from '../composer/useMentions.ts'
import { bridge } from '../engine.ts'
import { Confirm } from '../parts/Confirm.tsx'
import { Menu, type MenuSection } from '../parts/Menu.tsx'
import { Icon, projectIcon } from '../parts/parts.tsx'
import { CloneDialog } from '../shell/CloneDialog.tsx'
import { recentProjects, repositoryName } from '../shell/plan.ts'
import type { EngineData, EngineState } from '../state/engine-state.ts'
import styles from './NewConversation.module.css'
import {
  alsoChosen,
  branchSections,
  defaultProject,
  FROM_CURRENT,
  isPicked,
  mergedLabel,
  modelName,
  namesLine,
  type Place,
  pick,
  placeLabel,
  placeParams,
  relativeDay,
  repositoriesLabel,
  toggleAlso,
  usageLeft,
} from './plan.ts'

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

/** The ids of one task while it is being made, so that trying again makes nothing twice. */
interface Ids {
  workspaceId: string
  chatId: string
  turnId: string
}

/**
 * Screen "6 New conversation": what to do, with which account and model, in which folder and from which branch. Send
 * makes the task, starts its agent and opens it. `inTab`: only the composer and the branch, for a new conversation in a
 * tab beside the open tasks of its project, which the tab bar shows already.
 */
export function NewConversation({
  state,
  data,
  projectId,
  inTab = false,
  onOpen,
  onAddAccount,
  onCommand,
}: {
  state: EngineState
  data: EngineData
  /** The project of the "+" that opened the screen, else the one used last. */
  projectId: string | null
  inTab?: boolean
  onOpen: (workspaceId: string) => void
  onAddAccount: () => void
  /** What the composer does itself, like "/mcp". */
  onCommand: (command: Command) => void
}) {
  const { client } = state
  const [chosen, setChosen] = useState(projectId)
  const [place, setPlace] = useState<Place>(FROM_CURRENT)
  // What is typed and not sent yet stays: on this screen, and in a new tab of each project.
  const [text, setText] = useDraft(inTab ? `new:${projectId ?? 'none'}` : 'new')
  const [menu, setMenu] = useState<'folders' | 'branches' | 'also' | null>(null)
  /** The other repositories of the project that the task may change too. */
  const [also, setAlso] = useState<readonly string[]>([])
  const [branches, setBranches] = useState<ProjectBranch[] | null>(null)
  const [sending, setSending] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  /** The merged branches that the dialog asks to delete, while it is open. */
  const [cleaning, setCleaning] = useState<string[] | null>(null)
  const shared = useSharedFolders(client, setProblem)
  const [cloning, setCloning] = useState(false)
  /** The repositories of the user's GitHub account, `null` before the menu of repositories asked for them. */
  const [github, setGithub] = useState<GithubRepo[] | null>(null)
  const [githubProblem, setGithubProblem] = useState<string | null>(null)
  /** The addresses of the repositories that are being cloned for this product now. */
  const [cloningNow, setCloningNow] = useState<string[]>([])
  const [drafts, setDrafts] = useState<Draft[]>([])
  const [bounces, setBounces] = useState(0)
  const ids = useRef<Ids | null>(null)
  const folderButton = useRef<HTMLButtonElement>(null)
  const branchButton = useRef<HTMLButtonElement>(null)
  const alsoButton = useRef<HTMLButtonElement>(null)

  useEffect(() => setChosen(projectId), [projectId])
  const project = defaultProject(data.projects, chosen)
  const mentions = useMentions(client, project?.id ?? null, null, data.settings?.skillsOff)

  // Another folder, branch or repository to change is another task.
  // biome-ignore lint/correctness/useExhaustiveDependencies: these are what make it another task
  useEffect(() => {
    ids.current = null
  }, [project?.id, place, also])

  // What the user picked in the menu of the composer, else what a new task starts with.
  const [picked, setPicked] = useState<Picked | null>(null)
  const choice = resolvePicked(picked, data.accounts) ?? startChoice(data.accounts, data.settings)
  const account = choice?.account ?? null
  const left = choice ? usageLeft(choice.account, choice.model) : null

  const choose = (next: Project) => {
    setChosen(next.id)
    setPlace(FROM_CURRENT)
    setAlso([])
    setProblem(null)
  }

  /** This computer, for a chat about no folder: made the first time it is chosen. */
  const chooseComputer = async () => {
    const known = data.projects.find(({ computer }) => computer)
    if (known) return choose(known)
    try {
      choose(await client.request('project.computer', { id: crypto.randomUUID() }))
    } catch (error) {
      setProblem(messageOf(error))
    }
  }

  const add = async (path: string | null, create: boolean) => {
    if (!path) return
    try {
      choose(await client.request('project.add', { id: crypto.randomUUID(), path, create }))
    } catch (error) {
      setProblem(messageOf(error))
    }
  }

  /** The menu of repositories, which asks for those of the GitHub account the first time. */
  const openRepositories = () => {
    if (menu === 'also') return setMenu(null)
    setMenu('also')
    if (github !== null) return
    setGithubProblem(null)
    client.request('github.repos', {}).then(setGithub, (error: unknown) => {
      setGithub([])
      setGithubProblem(messageOf(error))
    })
  }

  /** Another repository of this product, like its backend, which this task then changes too. */
  const addRepository = async (path: string | null) => {
    if (!project || !path) return
    setProblem(null)
    try {
      await client.request('project.repositories', { projectId: project.id, paths: [...project.repositories, path] })
      setAlso((now) =>
        toggleAlso(
          now.filter((other) => other !== path),
          path,
        ),
      )
    } catch (error) {
      setProblem(messageOf(error))
    }
  }

  /** A repository of the GitHub account, cloned next to the folder of the project as another repository of it. */
  const cloneRepository = async (repo: GithubRepo) => {
    if (!project || cloningNow.includes(repo.url)) return
    const path = `${project.path.replace(/\/[^/]+$/, '')}/${repositoryName(repo.url)}`
    setProblem(null)
    setCloningNow((now) => [...now, repo.url])
    try {
      await client.request('project.clone', { id: crypto.randomUUID(), url: repo.url, path, repositoryOf: project.id })
      setAlso((now) =>
        toggleAlso(
          now.filter((other) => other !== path),
          path,
        ),
      )
    } catch (error) {
      setProblem(messageOf(error))
    } finally {
      setCloningNow((now) => now.filter((url) => url !== repo.url))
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

  /** Sends with the choice of the composer, or with another login picked at 0%, which the choice becomes then. */
  const send = async (other?: Account) => {
    const words = text.trim() || (drafts.length > 0 ? FILES_ONLY : shared.folders.length > 0 ? FOLDERS_ONLY : '')
    if (!words || sending) return
    const command = ownCommand(words)
    if (command) {
      setText('')
      return onCommand(command)
    }
    if (!project) return setProblem('Choose a folder for the task first.')
    const sendWith = other && choice ? { ...choice, account: other } : choice
    if (!sendWith) return setProblem('Sign in to an account first.')
    if (!other && left !== null && left <= 0) return setBounces(bounces + 1)
    if (other) setPicked(pickedOf(sendWith))
    const these = ids.current ?? {
      workspaceId: crypto.randomUUID(),
      chatId: crypto.randomUUID(),
      turnId: crypto.randomUUID(),
    }
    ids.current = these
    setSending(true)
    setProblem(null)
    try {
      const repositories = alsoChosen(also, project)
      const { chat, workspace } = await createTask(client, project, words, {
        ...placeParams(place),
        repositories,
        ids: these,
      })
      await client.request('turn.start', {
        ...{ id: these.turnId, chatId: chat.id, accountId: sendWith.account.id },
        ...{ model: sendWith.model, effort: sendWith.effort, text: words, attachments: uploadsOf(drafts) },
        folders: shared.folders.map(({ path }) => path),
      })
      ids.current = null
      setText('')
      setDrafts([])
      shared.clear()
      onOpen(workspace.id)
    } catch (error) {
      setProblem(messageOf(error))
    } finally {
      setSending(false)
    }
  }

  const folderRow = (p: Project) => ({
    key: p.id,
    icon: projectIcon(p),
    name: p.name,
    detail: p.git ? (p.branch ?? undefined) : 'No git',
    selected: p.id === project?.id,
    onPick: () => choose(p),
  })
  // This computer first, also before it was made, then the folders. Hidden from the sidebar, a project can still have
  // new tasks, from a list of its own.
  const folders = recentProjects(data.projects).filter(({ computer }) => !computer)
  const hiddenProjects = folders.filter(({ hiddenAt }) => hiddenAt !== null)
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
          selected: project?.computer === true,
          onPick: () => void chooseComputer(),
        },
      ],
    },
    {
      key: 'recent',
      heading: 'Recent',
      searched: true,
      rows: folders.filter(({ hiddenAt }) => hiddenAt === null).map(folderRow),
    },
    ...(hiddenProjects.length > 0
      ? [{ key: 'hidden', heading: 'Hidden from the sidebar', searched: true, rows: hiddenProjects.map(folderRow) }]
      : []),
    {
      key: 'add',
      searched: false,
      rows: bridge
        ? [
            {
              key: 'open',
              icon: iconFolderOpen,
              name: 'Open a folder',
              onPick: () => void bridge?.pickFolder().then((path) => add(path, false)),
            },
            {
              key: 'new',
              icon: iconFolderPlus,
              name: 'New empty folder',
              onPick: () => void bridge?.newFolder().then((path) => add(path, true)),
            },
            { key: 'clone', icon: iconRepository, name: 'Clone a repository', onPick: () => setCloning(true) },
          ]
        : [],
    },
  ]

  const { from, on, merged } = branchSections(branches ?? [])
  const branchRow = (section: 'from' | 'on') => (branch: ProjectBranch) => ({
    key: `${section}:${branch.name}`,
    icon: iconBranch,
    name: branch.name,
    detail: section === 'from' && branch.current ? 'Checked out' : relativeDay(branch.updatedAt),
    selected: isPicked(place, section, branch, project?.branch ?? null),
    onPick: () => setPlace(pick(section, branch)),
  })
  const branchMenu: MenuSection[] = [
    {
      key: 'from',
      heading: 'New branch from',
      searched: true,
      rows: from.map(branchRow('from')),
      note: branches ? undefined : 'Looking for the branches…',
    },
    { key: 'on', heading: 'Or work on a branch', searched: true, rows: on.map(branchRow('on')) },
    {
      key: 'merged',
      searched: false,
      rows:
        merged.length === 0
          ? []
          : [
              {
                key: 'merged',
                icon: iconBranch,
                name: 'Merged',
                detail: String(merged.length),
                opens: {
                  search: 'Search merged branches',
                  width: 320,
                  sections: [
                    { key: 'merged', heading: 'New branch from', searched: true, rows: merged.map(branchRow('from')) },
                  ],
                },
              },
              {
                key: 'clean',
                name: `Delete ${mergedLabel(merged.length)}`,
                danger: true,
                onPick: () => {
                  setMenu(null)
                  setCleaning(merged.map(({ name }) => name))
                },
              },
            ],
    },
  ]

  // Where the folders of this product are, so that a repository of GitHub that is one of them is not offered twice.
  const parent = project ? project.path.replace(/\/[^/]+$/, '') : ''
  const ofProduct = new Set([project?.path ?? '', ...(project?.repositories ?? [])])
  const onMac = recentProjects(data.projects).filter((other) => other.git && !ofProduct.has(other.path))
  const known = new Set(data.projects.map(({ path }) => path))
  const alsoMenu: MenuSection[] = [
    {
      key: 'also',
      heading: 'Repositories this task changes',
      searched: true,
      rows: [project?.path ?? '', ...(project?.repositories ?? [])].filter(Boolean).map((path, index) => ({
        key: path,
        icon: iconRepository,
        name: path.split('/').filter(Boolean).at(-1) ?? path,
        // The folder it is in, short enough to leave room for the name.
        detail: index === 0 ? 'main' : path.split('/').filter(Boolean).at(-2),
        // The main one, where the task works, always: only the others can be chosen.
        selected: index === 0 || also.includes(path),
        toggles: true,
        onPick: () => index > 0 && setAlso((now) => toggleAlso(now, path)),
      })),
    },
    {
      key: 'mac',
      heading: 'Add from this Mac',
      searched: true,
      rows: onMac.map((other) => ({
        key: `mac:${other.id}`,
        icon: iconPlus,
        name: other.name,
        detail: other.path.split('/').filter(Boolean).at(-2),
        toggles: true,
        onPick: () => void addRepository(other.path),
      })),
    },
    {
      key: 'folder',
      searched: false,
      rows: bridge
        ? [
            {
              key: 'folder',
              icon: iconFolderOpen,
              name: 'Add a folder…',
              onPick: () => void bridge?.pickFolder().then(addRepository),
            },
          ]
        : [],
    },
    {
      key: 'github',
      heading: 'Clone from GitHub',
      searched: true,
      note: github === null ? 'Looking at your repositories…' : (githubProblem ?? undefined),
      rows: (github ?? [])
        .filter((repo) => !known.has(`${parent}/${repositoryName(repo.url)}`))
        .map((repo) => ({
          key: `github:${repo.url}`,
          icon: iconPlus,
          name: repo.name,
          detail: cloningNow.includes(repo.url) ? 'Cloning…' : repo.private ? 'Private' : ago(repo.pushedAt),
          toggles: true,
          onPick: () => void cloneRepository(repo),
        })),
    },
  ]

  const composer = (
    <Composer
      text={text}
      onText={setText}
      placeholder={project?.computer ? 'Ask anything, also about this computer' : 'Describe a task'}
      mentions={mentions}
      account={account}
      model={account && choice ? modelName(account, choice.model) : null}
      effort={choice?.effort ? EFFORT_NAMES[choice.effort] : null}
      left={left}
      low={choice ? isLow(choice.account, choice.model) : false}
      onSend={() => void send()}
      files={{
        drafts,
        onAdd: (added) =>
          void draftsOf(added, drafts).then(({ drafts: more, problem: wrong }) => {
            setDrafts((now) => [...now, ...more])
            setProblem(wrong)
          }),
        onRemove: (id) => setDrafts((now) => now.filter((draft) => draft.id !== id)),
      }}
      folders={{
        list: shared.folders,
        onAdd: shared.add,
        onRemove: shared.remove,
        onPick: () => void shared.pick(),
      }}
      bounces={bounces}
      limits={
        choice && data.settings
          ? {
              model: choice.model,
              context: null,
              accounts: data.accounts,
              settings: data.settings,
              onSendWith: (other) => void send(other),
            }
          : undefined
      }
      picker={
        data.settings
          ? {
              accounts: data.accounts,
              settings: data.settings,
              choice,
              onChoose: (next) => setPicked(pickedOf(next)),
              onAddAccount,
              onOrder: (order, chosen) =>
                void client
                  .request('settings.set', chosen ? { menuModels: order } : { modelOrder: order })
                  .catch((error: unknown) => setProblem(messageOf(error))),
            }
          : undefined
      }
    />
  )
  const placeLine = (
    <div className={styles.placeLine}>
      {!inTab && (
        <button
          ref={folderButton}
          type="button"
          className={styles.place}
          aria-label={`Folder: ${project?.name ?? 'none'}`}
          aria-haspopup="menu"
          aria-expanded={menu === 'folders'}
          onClick={() => setMenu(menu === 'folders' ? null : 'folders')}
        >
          <Icon src={project ? projectIcon(project) : iconFolder} />
          <span className={styles.placeLabel}>{project?.name ?? 'Choose a folder'}</span>
          <Icon src={iconChevronDown} size={12} />
        </button>
      )}
      {project?.git && (
        <button
          ref={branchButton}
          type="button"
          className={styles.place}
          aria-label={`Branch: ${placeLabel(place, project)}`}
          aria-haspopup="menu"
          aria-expanded={menu === 'branches'}
          onClick={openBranches}
        >
          <Icon src={iconBranch} />
          <span className={styles.placeLabel}>{placeLabel(place, project)}</span>
          <Icon src={iconChevronDown} size={12} />
        </button>
      )}
      {project?.git && (
        <button
          ref={alsoButton}
          type="button"
          className={styles.place}
          aria-label={
            project.repositories.length > 0
              ? `Repositories: ${repositoriesLabel(also, project)}`
              : 'Add another repository of this product'
          }
          aria-haspopup="menu"
          aria-expanded={menu === 'also'}
          title="The repositories of this product that the task changes, each on a branch of its own. Agents read the others."
          onClick={openRepositories}
        >
          {project.repositories.length > 0 ? <Icon src={iconRepository} /> : <Icon src={iconPlus} size={14} />}
          <span className={styles.placeLabel}>
            {project.repositories.length > 0 ? repositoriesLabel(also, project) : 'Repository'}
          </span>
          <Icon src={iconChevronDown} size={12} />
        </button>
      )}
      {project?.computer ? (
        <span className={styles.noGit}>No folder, no git · it reads this computer, and asks before it changes it</span>
      ) : (
        project && !project.git && <span className={styles.noGit}>No git · Vecdo keeps the history</span>
      )}
    </div>
  )
  const menus = (
    <>
      {menu === 'folders' && (
        <Menu anchor={folderButton} search="Search folders" sections={folderSections} onClose={() => setMenu(null)} />
      )}
      {menu === 'branches' && (
        <Menu anchor={branchButton} search="Search branches" sections={branchMenu} onClose={() => setMenu(null)} />
      )}
      {menu === 'also' && (
        <Menu anchor={alsoButton} search="Search repositories" sections={alsoMenu} onClose={() => setMenu(null)} />
      )}
      {cleaning !== null && project && (
        <Confirm
          title={`Delete ${mergedLabel(cleaning.length)}?`}
          action="Delete"
          onConfirm={() => client.request('branch.cleanup', { projectId: project.id })}
          onClose={() => setCleaning(null)}
        >
          {namesLine(cleaning)}. All their work is in the main branch, so nothing is lost. Branches that a folder or a
          task has stay, and so do their copies on GitHub.
        </Confirm>
      )}
      {cloning && (
        <CloneDialog
          client={client}
          projects={data.projects}
          onDone={(made) => {
            setCloning(false)
            choose(made)
          }}
          onClose={() => setCloning(false)}
        />
      )}
    </>
  )

  if (inTab)
    return (
      <>
        {composer}
        {placeLine}
        {problem && <p className={styles.problem}>{problem}</p>}
        {menus}
      </>
    )
  return (
    <div className={styles.page}>
      <div className={styles.above} />
      <div className={styles.content}>
        <Mark className={styles.mark} />
        <h1 className={styles.heading}>What should we work on?</h1>
        {composer}
        {placeLine}
        {problem && <p className={styles.problem}>{problem}</p>}
      </div>
      <div className={styles.below} />
      {menus}
    </div>
  )
}
