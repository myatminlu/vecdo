import { createTask, taskTitle } from '@vecdo/client'
import { type Account, ago, EFFORT_NAMES, type GithubRepo, type Project, type ProjectBranch } from '@vecdo/protocol'
import { memo, useEffect, useMemo, useRef, useState } from 'react'
import { isLow } from '../accounts/plan.ts'
import { useSignIns } from '../accounts/sign-ins.ts'
import { Mark } from '../appearance/Brand.tsx'
import iconBranch from '../assets/icon-branch.svg'
import iconChevronDown from '../assets/icon-chevron-down.svg'
import iconComputer from '../assets/icon-computer.svg'
import iconFolder from '../assets/icon-folder.svg'
import iconFolderOpen from '../assets/icon-folder-open.svg'
import iconFolderPlus from '../assets/icon-folder-plus.svg'
import iconPlus from '../assets/icon-plus-14.svg'
import iconRepository from '../assets/icon-repository.svg'
import { uploadsOf } from '../composer/attachments.ts'
import { Composer } from '../composer/Composer.tsx'
import { outgoing } from '../composer/chips.ts'
import { activeChoice, pickedOf, startChoice } from '../composer/choice.ts'
import { type Command, ownCommand } from '../composer/commands.ts'
import { useDraft, useDraftPick } from '../composer/drafts.ts'
import { useMentions } from '../composer/useMentions.ts'
import { bridge } from '../engine.ts'
import { Menu, type MenuSection } from '../parts/Menu.tsx'
import { Button, Icon, projectIcon } from '../parts/parts.tsx'
import { PermissionChip } from '../permission/FullPermission.tsx'
import { onComputerWords } from '../permission/plan.ts'
import { shortPath } from '../settings/plan.ts'
import { CleanUp } from '../shell/CleanUp.tsx'
import { CloneDialog } from '../shell/CloneDialog.tsx'
import { recentProjects, repositoryName } from '../shell/plan.ts'
import type { EngineState } from '../state/engine-state.ts'
import type { StartData } from '../state/same.ts'
import type { PendingTask } from '../task/StartingTaskView.tsx'
import { thisComputer } from '../where.ts'
import { keepPlace, readPlace } from './kept-place.ts'
import styles from './NewConversation.module.css'
import {
  alsoChosen,
  branchSections,
  defaultProject,
  FROM_CURRENT,
  isPicked,
  mergedLabel,
  modelName,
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

/** For paths with the home folder as ~. */
const home = bridge?.home ?? null

/** The ids of one task while it is being made, so that trying again makes nothing twice. */
interface Ids {
  workspaceId: string
  chatId: string
  turnId: string
}

/** How long the name of a folder may be to fit beside its branch in the menu. */
const ONE_LINE_NAME = 28

/**
 * Screen "6 New conversation": what to do, with which account and model, in which folder and from which branch. Send
 * makes the task, starts its agent and opens it. `inTab`: only the composer and the branch, for a new conversation in a
 * tab beside the open tasks of its project, which the tab bar shows already.
 */
export const NewConversation = memo(function NewConversation({
  state,
  data,
  projectId,
  inTab = false,
  storageKey = 'new',
  fromDraftId = null,
  initialPlace,
  initialAlso,
  onStart,
  onOpen,
  onAddAccount,
  onOpenAccounts,
  onCommand,
}: {
  state: EngineState
  data: StartData
  /** The project of the "+" that opened the screen, else the one chosen last, else the one used last. */
  projectId: string | null
  inTab?: boolean
  storageKey?: string
  fromDraftId?: string | null
  initialPlace?: Place
  initialAlso?: readonly string[]
  onStart?: (pending: PendingTask) => void
  onOpen: (workspaceId: string) => void
  onAddAccount: () => void
  onOpenAccounts: () => void
  /** What the composer does itself, like "/mcp". */
  onCommand: (command: Command) => void
}) {
  const { client } = state
  // What the user chose here last, also when nothing was sent then.
  const [kept] = useState(() => readPlace(data.projects))
  const [chosen, setChosen] = useState(projectId ?? kept?.projectId ?? null)
  const keptHere = kept && kept.projectId === chosen ? kept : null
  const [place, setPlace] = useState<Place>(initialPlace ?? keptHere?.place ?? FROM_CURRENT)
  // What is typed and not sent yet stays: on this screen, and in a new tab of each project.
  const [text, setText] = useDraft(storageKey)
  const [menu, setMenu] = useState<'folders' | 'branches' | 'also' | null>(null)
  /** The other repositories of the project that the task may change too. */
  const [also, setAlso] = useState<readonly string[]>(initialAlso ?? keptHere?.also ?? [])
  const [branches, setBranches] = useState<ProjectBranch[] | null>(null)
  const [sending, setSending] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const signsIn = useSignIns(client).length > 0
  /** What the composer needs for the files and folders of its chips: the engine looks at folders and keeps sent files. */
  const chips = useMemo(
    () => ({
      describe: (path: string) => client.request('folder.describe', { path }),
      readSent: (id: string) => client.request('attachment.read', { id }),
      onProblem: setProblem,
    }),
    [client],
  )
  /** The merged branches that the dialog asks to delete, while it is open. */
  const [cleaning, setCleaning] = useState<string[] | null>(null)
  const [cloning, setCloning] = useState(false)
  /** The repositories of the user's GitHub account, `null` before the menu of repositories asked for them. */
  const [github, setGithub] = useState<GithubRepo[] | null>(null)
  const [githubProblem, setGithubProblem] = useState<string | null>(null)
  /** The addresses of the repositories that are being cloned for this product now. */
  const [cloningNow, setCloningNow] = useState<string[]>([])
  const [bounces, setBounces] = useState(0)
  const ids = useRef<Ids | null>(null)
  const sendingRef = useRef(false)
  /**
   * The words just handed over to start a task. A second press before the screen changes, like Enter and a click
   * together, still sees them and would start the same task twice with new ids; it starts nothing until other words
   * are written.
   */
  const handedOff = useRef<string | null>(null)
  const folderButton = useRef<HTMLButtonElement>(null)
  const branchButton = useRef<HTMLButtonElement>(null)
  const alsoButton = useRef<HTMLButtonElement>(null)

  // Opened again for another project while it is shown, like with the "+" of one in the sidebar.
  const openedFor = useRef(projectId)
  // biome-ignore lint/correctness/useExhaustiveDependencies: only when it is opened for another one
  useEffect(() => {
    if (openedFor.current === projectId) return
    openedFor.current = projectId
    const last = readPlace(data.projects)
    const next = projectId ?? last?.projectId ?? null
    if (next === project?.id) return
    setChosen(next)
    setPlace(last?.projectId === next ? last.place : FROM_CURRENT)
    setAlso(last?.projectId === next ? last.also : [])
  }, [projectId])
  useEffect(() => {
    if (text.trim()) handedOff.current = null
  }, [text])
  const project = defaultProject(data.projects, chosen)
  const mentions = useMentions(client, project?.id ?? null, null, data.settings?.skillsOff)

  // Warm origin ref in the background while the user writes so Send can create the worktree without waiting on fetch.
  const prefetchFrom = project?.git && place.kind === 'from' ? place.branch : undefined
  useEffect(() => {
    if (!project?.id || prefetchFrom === undefined) return
    const warm = () =>
      void client.request('project.prefetch', { projectId: project.id, from: prefetchFrom }).catch(() => {})
    warm()
    window.addEventListener('focus', warm)
    return () => window.removeEventListener('focus', warm)
  }, [client, project?.id, prefetchFrom])

  // Another folder, branch or repository to change is another task.
  // biome-ignore lint/correctness/useExhaustiveDependencies: these are what make it another task
  useEffect(() => {
    ids.current = null
  }, [project?.id, place, also])

  // What the user picked in the menu of the composer, else what a new task starts with.
  const [picked, setPicked] = useDraftPick(storageKey)
  const choice = activeChoice(picked, data.accounts, () => startChoice(data.accounts, data.settings))
  const account = choice?.account ?? null
  const left = choice ? usageLeft(choice.account, choice.model) : null

  const choose = (next: Project) => {
    setChosen(next.id)
    setPlace(FROM_CURRENT)
    setAlso([])
    setProblem(null)
    keepPlace({ projectId: next.id, place: FROM_CURRENT, also: [] })
  }
  const choosePlace = (next: Place) => {
    setPlace(next)
    if (project) keepPlace({ projectId: project.id, place: next, also })
  }
  /** The latest choice, also for a repository that was still being cloned while something else was chosen. */
  const latest = useRef({ place, also })
  latest.current = { place, also }
  const chooseAlso = (change: (now: readonly string[]) => readonly string[]) => {
    const next = change(latest.current.also)
    latest.current = { ...latest.current, also: next }
    setAlso(next)
    if (project) keepPlace({ projectId: project.id, place: latest.current.place, also: next })
  }

  // A branch kept from another time may be gone since: then a new branch starts from the current one, as at first.
  // biome-ignore lint/correctness/useExhaustiveDependencies: only what was kept, once
  useEffect(() => {
    const wanted = keptHere && !initialPlace ? keptHere.place : FROM_CURRENT
    if (!project?.git || !wanted.branch) return
    client.request('project.branches', { projectId: project.id }).then(
      (found) => {
        const free = found.some(
          ({ name, checkedOutIn }) => name === wanted.branch && (wanted.kind === 'from' || !checkedOutIn),
        )
        if (!free) setPlace((now) => (now === wanted ? FROM_CURRENT : now))
      },
      () => {},
    )
  }, [])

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
      chooseAlso((now) => [...now.filter((other) => other !== path), path])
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
      chooseAlso((now) => [...now.filter((other) => other !== path), path])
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
    const message = outgoing(text)
    const { words } = message
    if (!words || sending || sendingRef.current || handedOff.current === text) return
    const command = ownCommand(words)
    if (command) {
      setText('')
      return onCommand(command)
    }
    if (!project) return setProblem('Choose a folder for the task first.')
    const sendWith = other && choice ? { ...choice, account: other } : choice
    if (!sendWith) {
      return setProblem(
        picked
          ? 'The chosen account or model is no longer available. Choose another account or model.'
          : data.accounts.some((account) => account.info?.signedIn)
            ? 'No connected account has an available model. Check Accounts.'
            : 'Connect an account to send a message.',
      )
    }
    if (!other && left !== null && left <= 0) return setBounces(bounces + 1)
    if (other) setPicked(pickedOf(sendWith))
    const these = ids.current ?? {
      workspaceId: crypto.randomUUID(),
      chatId: crypto.randomUUID(),
      turnId: crypto.randomUUID(),
    }
    ids.current = these
    const repositories = alsoChosen(also, project)
    // The next one starts in the same folder. The branch of this task has its folder then, so it is not kept.
    keepPlace({ projectId: project.id, place: place.kind === 'on' ? FROM_CURRENT : place, also: repositories })
    if (onStart) {
      handedOff.current = text
      ids.current = null
      setPicked(null)
      setText('')
      onStart({
        ...these,
        projectId: project.id,
        title: taskTitle(words),
        fromDraftId,
        storageKey,
        rawText: text,
        outgoing: message,
        place,
        repositories,
        choice: sendWith,
        createdAt: Date.now(),
        stage: 'creating',
        error: null,
        createdChatId: null,
      })
      return
    }
    sendingRef.current = true
    setSending(true)
    setProblem(null)
    try {
      const { chat, workspace } = await createTask(client, project, words, {
        ...placeParams(place),
        repositories,
        ids: these,
      })
      await client.write({
        ...{ id: these.turnId, chatId: chat.id, accountId: sendWith.account.id },
        ...{ model: sendWith.model, effort: sendWith.effort, text: words, attachments: uploadsOf(message.files) },
        ...(message.folders.length > 0 ? { folders: message.folders } : {}),
        ...(message.chips.length > 0 ? { chips: message.chips } : {}),
      })
      ids.current = null
      setPicked(null)
      setText('')
      onOpen(workspace.id)
    } catch (error) {
      setProblem(messageOf(error))
    } finally {
      sendingRef.current = false
      setSending(false)
    }
  }

  const folderRow = (p: Project) => ({
    key: p.id,
    icon: projectIcon(p),
    name: p.name,
    // Two folders with the same name, like "backend", say where they are, and a long name is there as a whole.
    under:
      p.name.length > ONE_LINE_NAME ||
      folders.some((other) => other.id !== p.id && other.name.toLowerCase() === p.name.toLowerCase())
        ? shortPath(p.path, home)
        : undefined,
    title: p.path,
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
    onPick: () => choosePlace(pick(section, branch)),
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
        // The whole name, and where it is under it: repositories of different products are often called alike.
        under: shortPath(path, home),
        detail: index === 0 ? 'main' : undefined,
        // The main one, where the task works, always: only the others can be chosen.
        selected: index === 0 || also.includes(path),
        toggles: true,
        onPick: () => index > 0 && chooseAlso((now) => toggleAlso(now, path)),
      })),
    },
    {
      key: 'mac',
      heading: `Add from ${thisComputer()}`,
      searched: true,
      rows: onMac.map((other) => ({
        key: `mac:${other.id}`,
        icon: iconPlus,
        name: other.name,
        under: shortPath(other.path, home),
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
          under: cloningNow.includes(repo.url)
            ? 'Cloning…'
            : [repo.private ? 'Private' : null, `pushed ${ago(repo.pushedAt)} ago`].filter(Boolean).join(' · '),
          toggles: true,
          onPick: () => void cloneRepository(repo),
        })),
    },
  ]

  const composer = (
    <Composer
      text={text}
      onText={setText}
      draftKey={storageKey}
      placeholder={project?.computer ? 'Ask anything, also about this computer' : 'Describe a task'}
      mentions={mentions}
      account={account}
      onOpenAccounts={onOpenAccounts}
      model={account && choice ? modelName(account, choice.model) : null}
      effort={choice?.effort ? EFFORT_NAMES[choice.effort] : null}
      left={left}
      low={choice ? isLow(choice.account, choice.model) : false}
      sending={sending}
      onSend={() => void send()}
      permission={<PermissionChip project={project ?? null} />}
      chips={chips}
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
              onChoose: (next) => {
                setPicked(pickedOf(next))
                setProblem(null)
              },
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
        <span className={styles.noGit}>{onComputerWords(data.settings, project)}</span>
      ) : (
        project && !project.git && <span className={styles.noGit}>No git · Vecdo keeps the history</span>
      )}
    </div>
  )
  const menus = (
    <>
      {menu === 'folders' && (
        <Menu
          anchor={folderButton}
          search="Search folders"
          width={360}
          sections={folderSections}
          onClose={() => setMenu(null)}
        />
      )}
      {menu === 'branches' && (
        <Menu anchor={branchButton} search="Search branches" sections={branchMenu} onClose={() => setMenu(null)} />
      )}
      {menu === 'also' && (
        <Menu
          anchor={alsoButton}
          search="Search repositories"
          width={400}
          sections={alsoMenu}
          onClose={() => setMenu(null)}
        />
      )}
      {cleaning !== null && project && (
        <CleanUp client={client} projectId={project.id} names={cleaning} onClose={() => setCleaning(null)} />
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

  // Who came here from the setup without a login writes first and hears only then that nobody can work on it.
  const nobody = data.accounts.every(({ kind, info }) => kind === 'login' && !info?.signedIn)
  const noLogin = nobody && (
    <div className={styles.noLogin} role="status">
      <p className={styles.noLoginText}>
        {signsIn
          ? 'A sign-in waits for your browser. Your task can start when it is done.'
          : 'No agent is signed in yet. Sign in to one, and your task can start.'}
      </p>
      <Button look="secondary" onClick={data.accounts.length > 0 ? onOpenAccounts : onAddAccount}>
        {signsIn ? 'Show it' : 'Sign in'}
      </Button>
    </div>
  )

  if (inTab)
    return (
      <>
        {composer}
        {placeLine}
        {noLogin}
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
        {noLogin}
        {problem && <p className={styles.problem}>{problem}</p>}
      </div>
      <div className={styles.below} />
      {menus}
    </div>
  )
})
