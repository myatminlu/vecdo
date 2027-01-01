import type { EngineClient } from '@vecdo/client'
import { AGENT_NAMES, type SharedFolder } from '@vecdo/protocol'
import { type Dispatch, type ReactNode, type SetStateAction, useEffect, useEffectEvent, useRef, useState } from 'react'
import { below, isSamePath, lastName } from '../../shared/paths.ts'
import { Since } from '../accounts/SigningIn.tsx'
import iconBranch from '../assets/icon-branch.svg'
import iconChevronDown from '../assets/icon-chevron-down.svg'
import iconNext from '../assets/icon-chevron-right.svg'
import iconFolder from '../assets/icon-folder.svg'
import iconFolderPlus from '../assets/icon-folder-plus.svg'
import iconRepository from '../assets/icon-repository.svg'
import iconSearch from '../assets/icon-search.svg'
import { bridge, pathOfFile } from '../engine.ts'
import { AuthorFields, authorIn, NAMELESS } from '../git/Author.tsx'
import { Bar } from '../git/ConnectGithub.tsx'
import { type GitHere, useAuthor } from '../git/useGit.ts'
import type { GithubHere } from '../git/useGithub.ts'
import { relativeDay } from '../new-conversation/plan.ts'
import { Button, Icon, StateMark } from '../parts/parts.tsx'
import { formatBytes } from '../settings/storage.ts'
import { thisComputer } from '../where.ts'
import styles from './FirstLaunch.module.css'
import { FoundProjects } from './FoundProjects.tsx'
import { namesOf, shortPath } from './plan.ts'
import { Github, Repos } from './Repositories.tsx'
import { Box, Choice, Screen, Taken, Way } from './Screen.tsx'
import {
  type Author,
  afterLook,
  type Chosen,
  FIRST_NAME,
  here as folderHere,
  freeName,
  inPlace,
  likely,
  nameProblem,
  type Page,
  pathOf,
  placeForNew,
  SHOWN_FOLDERS,
} from './steps.ts'
import type { Here } from './useHere.ts'

/** A screen of this step as the user left it, so that Back brings it again as it was. */
export interface Shown {
  page: Page
  /** Which row of it is chosen, `null` for the one that it proposes. */
  picked: string | null
  /** What is typed in its search. */
  words: string
  /** All of its rows are shown. */
  more: boolean
}
export const shown = (page: Page): Shown => ({ page, picked: null, words: '', more: false })

/** What the user typed in this step, the same on each of its screens. */
export interface Typed {
  /** The name of a new folder, `null` for the one that is proposed. */
  name: string | null
  author: Author
  /** Start found that git still needs them, whatever it said before. */
  asked: boolean
}

/** What the screens of this step know and do. */
export interface Doing {
  client: EngineClient
  here: Here
  git: GitHere
  github: GithubHere
  /** Who works in the folder, at the start of a sentence and in it. */
  who: { at: string; in: string }
  /** Where a new folder goes. */
  place: string
  typed: Typed
  onTyped: (typed: Typed) => void
  now: Shown
  change: (part: Partial<Shown>) => void
  /** Something is being looked at, so the way on waits. */
  busy: boolean
  problem: string | null
  onProblem: (problem: string | null) => void
  go: (page: Page) => void
  /** In the place of the screen that shows, which Back does not bring again. */
  replace: (page: Page) => void
  back: () => void
  /** Takes a folder of this computer, or shows what has to be chosen first. `git`: one with git is wanted. */
  take: (path: string, git: boolean) => void
  /** Lets the user choose one in the window of the system. */
  pick: (git: boolean) => void
  /** Takes a new folder, once its name is free. */
  takeNew: (parent: string, name: string, git: boolean, author?: Author | null) => void
  choose: (chosen: Chosen) => void
  /** Runs what takes a moment, and says why it did not work. What Back left does nothing more. */
  run: (work: (still: () => boolean) => Promise<void>) => void
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))
const home = bridge?.home ?? '~'

/** Whether this computer gets git only once the user says so, or has to be helped to it. On Windows it comes by itself. */
const lacksGit = ({ there, comes }: GitHere) => there === false && !comes && bridge?.platform !== 'win32'

/**
 * The second question: just a folder, or git, and then only what that needs, one thing on each screen. Nothing is made
 * here: the folder, its git and the project come with Start.
 */
export function ProjectStep({
  client,
  here,
  git,
  github,
  who,
  chosen,
  pages,
  onPages,
  typed,
  onTyped,
  problem,
  onProblem,
  onBegin,
  onChoose,
  onBack,
}: Pick<Doing, 'client' | 'here' | 'git' | 'github' | 'who' | 'typed' | 'onTyped' | 'problem' | 'onProblem'> & {
  chosen: Chosen | null
  /** The way that the user went here, empty at first. */
  pages: readonly Shown[]
  onPages: Dispatch<SetStateAction<readonly Shown[]>>
  /** The user begins with one of the two ways. */
  onBegin: () => void
  onChoose: (chosen: Chosen) => void
  onBack: () => void
}) {
  const [busy, setBusy] = useState(false)
  /** What runs now. Back, and whatever is begun after it, leaves it. */
  const turn = useRef(0)
  const [last] = here.projects
  const first = shown({ is: last && (!chosen || isSamePath(pathOf(chosen), last.path)) ? 'last' : 'how' })
  const all = pages.length > 0 ? pages : [first]
  const now = all.at(-1) ?? first
  const move = (change: (all: readonly Shown[]) => readonly Shown[]) => {
    turn.current += 1
    setBusy(false)
    onProblem(null)
    onPages((before) => change(before.length > 0 ? before : [first]))
  }
  const run: Doing['run'] = (work) => {
    if (busy) return
    const mine = ++turn.current
    const still = () => mine === turn.current
    setBusy(true)
    onProblem(null)
    work(still)
      .catch((error: unknown) => still() && onProblem(messageOf(error)))
      .finally(() => still() && setBusy(false))
  }
  const go = (page: Page) => move((before) => [...before, shown(page)])
  const take = (path: string, wantsGit: boolean) =>
    run(async (still) => {
      const look = await client.request('folder.look', { path })
      if (!still()) return
      if (!look) return onProblem(`${lastName(path)} is not there any more. Choose another one.`)
      const next = afterLook(look, wantsGit)
      if (next.is === 'closed') onProblem(next.why)
      else if (next.is === 'page') go(next.page)
      else onChoose(next.chosen)
    })
  const doing: Doing = {
    ...{ client, here, git, github, who, typed, onTyped, now, busy, problem, onProblem, go, take, run },
    place: placeForNew(here.projects, home),
    change: (part) => onPages([...all.slice(0, -1), { ...now, ...part }]),
    replace: (page) => move((before) => [...before.slice(0, -1), shown(page)]),
    back: () => {
      if (all.length === 1) return onBack()
      move((before) => before.slice(0, -1))
    },
    pick: (wantsGit) => void bridge?.pickFolder().then((path) => path && take(path, wantsGit)),
    takeNew: (parent, name, wantsGit, author = null) => {
      const why = nameProblem(name)
      if (why) return onProblem(why)
      run(async (still) => {
        const there = await client.request('folder.look', { path: below(parent, name.trim()) })
        if (!still()) return
        if (there && (!there.empty || there.git))
          return onProblem(`${name.trim()} is there already. Take another name, or choose that folder.`)
        onChoose({ kind: 'new', id: crypto.randomUUID(), parent, name: name.trim(), git: wantsGit, author })
      })
    },
    choose: onChoose,
  }
  const start = (then: 'folder' | 'repos') => {
    onBegin()
    go(lacksGit(git) ? { is: 'get-git', then } : { is: then })
  }

  // The projects with old chats decide how this begins, and they are nearly always known by now.
  if (pages.length === 0 && !here.knowsProjects)
    return (
      <p className={styles.looking} role="status">
        <StateMark is="works" />
        Vecdo looks for your projects…
      </p>
    )
  const { page } = now
  if (page.is === 'last') return <Last doing={doing} onStart={start} />
  if (page.is === 'found') return <FoundProjects here={here} onBack={doing.back} />
  if (page.is === 'how') return <How doing={doing} onStart={start} />
  if (page.is === 'get-git') return <GetGit doing={doing} next={{ is: page.then }} />
  if (page.is === 'folder') return <Folder doing={doing} />
  if (page.is === 'inside') return <Inside key={page.look.path} doing={doing} {...page} />
  if (page.is === 'repos') return <Repos doing={doing} />
  if (page.is === 'github') return <Github doing={doing} />
  if (page.is === 'new') return <New doing={doing} parent={page.parent ?? doing.place} />
  return <NoGit doing={doing} look={page.look} />
}

/** Why it does not go on, right above the way on. */
export const Problem = ({ text }: { text: string | null }) =>
  text && (
    <p className={styles.problem} role="alert">
      {text}
    </p>
  )

const Good = ({ children }: { children: ReactNode }) => (
  <span className={styles.good}>
    <StateMark is="done" />
    <span>{children}</span>
  </span>
)

/** Go on with the project that was used last, like with Claude Code in a terminal. */
function Last({ doing, onStart }: { doing: Doing; onStart: (way: 'folder' | 'repos') => void }) {
  const { here, busy, problem } = doing
  const [last, ...rest] = here.projects
  if (!last) return null
  const along = rest.filter(({ use, added }) => use && !added)
  const agents = last.families.map((family) => AGENT_NAMES[family]).join(' and ')
  return (
    <Screen
      is="last"
      title={`Go on with ${last.name}?`}
      text={`The last project that you used${agents && ` with ${agents}`}.`}
      onBack={doing.back}
      over={<Problem text={problem} />}
      main={{ label: `Use ${last.name}`, disabled: busy, onPress: () => doing.take(last.path, false) }}
    >
      <Taken
        lead={<Icon src={iconRepository} size={18} />}
        name={last.name}
        small={`${shortPath(last.path, home)}, with git`}
      />
      {rest.length > 0 && (
        <p className={styles.note}>
          {along.length > 0
            ? `Vecdo also brings in ${namesOf(along)}, which you used lately.`
            : `Vecdo found ${rest.length} more with your old chats.`}{' '}
          <button type="button" className={styles.link} onClick={() => doing.go({ is: 'found' })}>
            Choose
          </button>
        </p>
      )}
      <p className={styles.or}>Or something else</p>
      <div className={styles.list}>
        <Way
          lead={<Icon src={iconSearch} size={18} />}
          name="Another project"
          small={`On ${thisComputer()}, or on GitHub.`}
          onPress={() => onStart('repos')}
        />
        <Way
          lead={<Icon src={iconFolder} size={18} />}
          name="Just a folder"
          small="A new one, or one that you have."
          onPress={() => onStart('folder')}
        />
      </div>
    </Screen>
  )
}

function How({ doing, onStart }: { doing: Doing; onStart: (way: 'folder' | 'repos') => void }) {
  const { git, problem } = doing
  return (
    <Screen
      is="how"
      title="How do you want to start?"
      // Where git is missing it comes next, whatever they take.
      text={`Not sure? Take a folder.${git.there === false ? '' : ' You can add git later.'}`}
      onBack={doing.back}
      over={<Problem text={problem} />}
    >
      <div className={styles.two}>
        <button type="button" className={styles.pick} data-main="" onClick={() => onStart('folder')}>
          <span className={styles.pickIcon}>
            <Icon src={iconFolder} size={20} />
          </span>
          <span className={styles.pickName}>Just a folder</span>
          <span className={styles.pickText}>A new one, or one that you have on this computer.</span>
          <span className={styles.pickNote}>{git.there && <Good>Nothing else to set up.</Good>}</span>
          <span className={styles.pickGo}>
            Start with a folder
            <Icon src={iconNext} colour="currentColor" />
          </span>
        </button>
        <button type="button" className={styles.pick} onClick={() => onStart('repos')}>
          <span className={styles.pickIcon}>
            <Icon src={iconBranch} size={20} />
          </span>
          <span className={styles.pickName}>With git</span>
          <span className={styles.pickText}>Your code is on GitHub, or in a folder that has git.</span>
          <span className={styles.pickNote}>
            <GitNote {...doing} />
          </span>
          <span className={styles.pickGo}>
            Start with git
            <Icon src={iconNext} />
          </span>
        </button>
      </div>
    </Screen>
  )
}

/** What Vecdo found out by itself: whether git is here, and whether GitHub is connected. */
function GitNote({ git, github }: Pick<Doing, 'git' | 'github'>) {
  if (github.connecting)
    return (
      <>
        Waiting for GitHub, <Since at={github.connecting.since} />
      </>
    )
  if (git.comes) return 'Vecdo gets git now.'
  if (git.there === false) return `Git is not on ${thisComputer()} yet.`
  if (github.name) return <Good>GitHub is connected, as {github.name}.</Good>
  return git.there && <Good>Git is on {thisComputer()}.</Good>
}

/**
 * Only where there is no git. On a Mac Vecdo gets one with the press on this page, which says what it is and where it is
 * from. It goes on by itself once git is there, and who does not want to wait goes on meanwhile. It holds nobody up: who
 * does not want it now, or cannot have it, begins with a folder, and is asked again where the first task needs it.
 */
function GetGit({ doing, next }: { doing: Doing; next: Page }) {
  const { git, back, problem } = doing
  const without = (
    <Button look="ghost" onClick={() => doing.replace({ is: 'folder' })}>
      Go on without it
    </Button>
  )
  const goOn = useEffectEvent(() => doing.replace(next))
  useEffect(() => {
    if (git.there) goOn()
  }, [git.there])
  const what = `It keeps every version of your work, so every project needs it. It is not on ${thisComputer()} yet.`
  if (git.comes)
    return (
      <Screen
        is="git comes"
        title="Installing git"
        text={what}
        onBack={back}
        main={{ label: 'Go on meanwhile', onPress: () => doing.replace(next) }}
      >
        <Box icon={<StateMark is="works" />}>
          <b>
            Installing git, <Since at={git.comes.since} />.
          </b>{' '}
          It takes about a minute, and there is nothing to press. It goes on by itself.
          <Bar part={git.comes.part ?? 0} />
        </Box>
      </Screen>
    )
  if (git.problem)
    return (
      <Screen
        is="git failed"
        title="Git could not be installed"
        text="Vecdo keeps every version of your work with it, so every project needs it."
        onBack={back}
        beside={without}
        main={{ label: 'Try again', onPress: git.get }}
      >
        <Box icon={<StateMark is="failed" />} warn>
          {git.problem}
        </Box>
      </Screen>
    )
  if (!git.offer)
    return (
      <Screen
        is="git missing"
        title="Git is missing"
        text={what}
        onBack={back}
        beside={without}
        over={<Problem text={problem} />}
      >
        <Box icon={<Icon src={iconBranch} size={18} />}>
          Install it as your system installs its programs, and come back here. Vecdo sees it by itself and goes on.
        </Box>
      </Screen>
    )
  return (
    <Screen
      is="get git"
      title="First, install git"
      text={what}
      onBack={back}
      beside={without}
      main={{ label: 'Install git', onPress: git.get }}
    >
      <Box icon={<Icon src={iconBranch} size={18} />}>
        <b>Vecdo gets the git of {git.offer.from}.</b> It is a download of {formatBytes(git.offer.bytes)}. It goes into
        Vecdo’s own folder, changes nothing else on {thisComputer()}, and asks for no password.
      </Box>
    </Screen>
  )
}

/** The name of a new folder in `parent`: what the user typed, else one that is free there. */
function useNewName({ client, typed }: Pick<Doing, 'client' | 'typed'>, parent: string): string {
  const [proposed, setProposed] = useState(FIRST_NAME)
  useEffect(() => {
    let gone = false
    void freeName(client, parent, FIRST_NAME).then((name) => !gone && setProposed(name))
    return () => {
      gone = true
    }
  }, [client, parent])
  return typed.name ?? proposed
}

function NameField({ doing, name, parent }: { doing: Doing; name: string; parent: string }) {
  const { typed, onTyped, onProblem } = doing
  return (
    <span className={styles.fieldRow}>
      <input
        className={styles.field}
        value={name}
        maxLength={200}
        spellCheck={false}
        aria-label="Name of the new folder"
        aria-invalid={typed.name !== null && nameProblem(name) !== null}
        onChange={(event) => {
          onTyped({ ...typed, name: event.target.value })
          onProblem(null)
        }}
      />
      <span className={styles.small}>in {shortPath(parent, home)}</span>
    </span>
  )
}

const useLabel = (name: string) => `Use ${name.trim() || 'this folder'}`

/** The folder that the user let go over the screen. */
const dropped =
  ({ take }: Doing, git: boolean) =>
  (files: FileList) => {
    const path = files[0] ? pathOfFile(files[0]) : ''
    if (path) take(path, git)
  }

function Folder({ doing }: { doing: Doing }) {
  const { who, place, busy, problem } = doing
  const name = useNewName(doing, place)
  return (
    <Screen
      is="folder"
      title="Which folder?"
      text={`${who.at} works in a copy. Your own files stay as they are until you take over what it made.`}
      onBack={doing.back}
      dropped={dropped(doing, false)}
      over={<Problem text={problem} />}
      main={{ label: useLabel(name), disabled: busy, onPress: () => doing.takeNew(place, name, false) }}
    >
      <Taken
        lead={<Icon src={iconFolderPlus} size={18} />}
        name="A new folder"
        small="Empty, and good for a first try."
      >
        <NameField doing={doing} name={name} parent={place} />
      </Taken>
      <p className={styles.or}>Or something else</p>
      <div className={styles.drop}>
        <Way
          lead={<Icon src={iconFolder} size={18} />}
          name="A folder that I have"
          small="Choose it on this computer, or drop it here."
          onPress={() => doing.pick(false)}
        />
      </div>
    </Screen>
  )
}

/**
 * They chose a folder for many things. One of the folders in it is meant most of the time, so that is what they see, and
 * no warning: a whole one, like Downloads, stays the last row, with what it takes, and a home folder is never taken.
 */
function Inside({ doing, look, git }: { doing: Doing; look: Extract<Page, { is: 'inside' }>['look']; git: boolean }) {
  const { client, who, now, change, busy, problem } = doing
  const isHome = isSamePath(look.path, home)
  const isAll = look.holds === 'all'
  const parent = isAll ? doing.place : look.path
  const name = useNewName(doing, parent)
  /** How much is in all of it, once it is counted. */
  const [size, setSize] = useState<SharedFolder | null>(null)
  const takesAll = !isAll && !git
  useEffect(() => {
    if (takesAll) client.request('folder.describe', { path: look.path }).then(setSize, () => {})
  }, [client, look.path, takesAll])
  const proposed = isAll ? null : likely(look.folders, git)
  const picked = now.picked ?? proposed?.path ?? 'new'
  const folders = now.more ? look.folders : look.folders.slice(0, SHOWN_FOLDERS + (isAll ? 2 : 0))
  const hidden = look.folders.length - folders.length
  const noteOf = ({ git: hasGit, hasCode }: (typeof folders)[number]) =>
    hasGit ? 'Has git' : hasCode ? 'Has code' : null
  const pick = (key: string) => () => {
    change({ picked: key })
    doing.onProblem(null)
  }
  const isNew = picked === 'new'
  const newRow = (
    <>
      <Choice
        group="inside"
        checked={isNew}
        icon={iconFolderPlus}
        name={isAll ? 'A new folder' : `A new folder ${inPlace(look.name)}`}
        onPick={pick('new')}
      />
      {isNew && (
        <div className={styles.under}>
          <NameField doing={doing} name={name} parent={parent} />
        </div>
      )}
    </>
  )
  const taken = isNew ? name : picked === 'all' ? `all of ${look.name}` : lastName(picked)
  const use = () => {
    if (picked === 'all') doing.choose(folderHere(look))
    else if (!isNew) doing.take(picked, git)
    else if (git) doing.go({ is: 'new', parent })
    else doing.takeNew(parent, name, false)
  }
  return (
    <Screen
      is={`inside ${look.path}`}
      title={isAll ? 'Which folder should it be?' : `Which folder ${inPlace(look.name)}?`}
      text={
        isHome
          ? `Everything that you have is in your user folder, so ${who.in} gets just one folder in it.`
          : isAll
            ? `There is much more in it than one project, so ${who.in} gets just one folder in it.`
            : proposed
              ? `${who.at} works in a copy of one folder. Everything else ${inPlace(look.name)} stays as it is.`
              : 'Nothing here looks like a project yet, so a new folder is a good start.'
      }
      onBack={doing.back}
      dropped={dropped(doing, git)}
      over={<Problem text={problem} />}
      main={{ label: useLabel(taken), disabled: busy, onPress: use }}
    >
      <div className={styles.list} role="radiogroup" aria-label="Folder">
        {!proposed && newRow}
        {folders.map((folder) =>
          isAll ? (
            // One of these can be a place for many things as well, like Downloads, so it is looked at first.
            <Way
              key={folder.path}
              lead={<Icon src={folder.git ? iconRepository : iconFolder} size={18} />}
              name={folder.name}
              small={noteOf(folder)}
              onPress={() => doing.take(folder.path, git)}
            />
          ) : (
            <Choice
              key={folder.path}
              group="inside"
              checked={picked === folder.path}
              icon={folder.git ? iconRepository : iconFolder}
              name={folder.name}
              title={folder.path}
              mid={noteOf(folder)}
              end={folder.changedAt > 0 && relativeDay(folder.changedAt)}
              onPick={pick(folder.path)}
            />
          ),
        )}
        {hidden > 0 && (
          <button type="button" className={styles.row} onClick={() => change({ more: true })}>
            <Icon src={iconChevronDown} />
            <span className={styles.softName}>Show {hidden} more</span>
          </button>
        )}
        {proposed && newRow}
        {takesAll && (
          <>
            <Choice
              group="inside"
              soft
              checked={picked === 'all'}
              icon={iconFolder}
              name={`All of ${look.name}`}
              end={size && allOf(size)}
              onPick={pick('all')}
            />
            {picked === 'all' && (
              <div className={styles.under}>
                <span className={styles.small}>
                  Vecdo copies all of it before {who.in} starts. That takes a while
                  {size && !size.more && size.bytes > 0 && `, and ${formatBytes(size.bytes * 2)} of room`}. To tidy up{' '}
                  {look.name} itself, take “This computer” in a new conversation later.
                </span>
              </div>
            )}
          </>
        )}
      </div>
      {look.more > 0 && now.more && (
        <p className={styles.note}>
          And {look.more} more. <Pick doing={doing} git={git} />
        </p>
      )}
    </Screen>
  )
}

const Pick = ({ doing, git }: { doing: Doing; git: boolean }) => (
  <button type="button" className={styles.link} onClick={() => doing.pick(git)}>
    Choose another folder
  </button>
)

/** "312 files, 8.4 GB". */
const allOf = ({ files, bytes, more }: SharedFolder) =>
  `${more ? 'More than ' : ''}${files} ${files === 1 ? 'file' : 'files'}, ${formatBytes(bytes)}`

/** Whose name git writes beside each version: GitHub's or git's own when they have one, else the user says it. */
function Whose({ doing, author }: { doing: Doing; author: string | null | undefined }) {
  const { typed, onTyped, onProblem } = doing
  if (author === undefined) return <p className={styles.note}>&nbsp;</p>
  if (author)
    return (
      <p className={styles.note}>
        <Good>With git, as {author}.</Good>
      </p>
    )
  return (
    <AuthorFields
      typed={typed.author}
      onType={(author) => {
        onTyped({ ...typed, author })
        onProblem(null)
      }}
    />
  )
}

/** Who the user said it is, `null` when git knows it already, and `undefined` while it is no name and address. */
const saidAuthor = (known: string | null | undefined, typed: Author): Author | null | undefined =>
  known === null ? (authorIn(typed) ?? undefined) : null

/** A new folder with git in it. */
function New({ doing, parent }: { doing: Doing; parent: string }) {
  const { client, git, github, typed, busy, problem } = doing
  const name = useNewName(doing, parent)
  const known = useAuthor(client, true, `${git.there} ${github.name}`)
  const author = typed.asked ? null : known
  const use = () => {
    const by = saidAuthor(author, typed.author)
    if (by === undefined) return doing.onProblem(NAMELESS)
    doing.takeNew(parent, name, true, by)
  }
  return (
    <Screen
      is="new"
      title="A new project with git"
      text="Vecdo makes the folder and connects git to it."
      onBack={doing.back}
      over={<Problem text={problem} />}
      main={{ label: useLabel(name), disabled: busy || author === undefined, onPress: use }}
    >
      <Taken lead={<Icon src={iconFolderPlus} size={18} />} name="A new folder" small="Empty, with git in it.">
        <NameField doing={doing} name={name} parent={parent} />
        <Whose doing={doing} author={author} />
      </Taken>
    </Screen>
  )
}

/** They want git, and the folder that they chose has none. */
function NoGit({ doing, look }: { doing: Doing; look: Extract<Page, { is: 'no-git' }>['look'] }) {
  const { client, git, github, typed, now, change, busy, problem } = doing
  const connects = now.picked !== 'without'
  const known = useAuthor(client, connects, `${git.there} ${github.name}`)
  const author = typed.asked ? null : known
  const use = () => {
    const by = connects ? saidAuthor(author, typed.author) : null
    if (by === undefined) return doing.onProblem(NAMELESS)
    doing.choose({ ...folderHere({ ...look, git: false }), connects, author: by })
  }
  const pick = (picked: string) => () => {
    change({ picked })
    doing.onProblem(null)
  }
  return (
    <Screen
      is="no git"
      title={`${look.name} has no git yet`}
      text="Vecdo can connect it now, or you use the folder as it is."
      onBack={doing.back}
      over={<Problem text={problem} />}
      main={{ label: useLabel(look.name), disabled: busy || (connects && author === undefined), onPress: use }}
    >
      <div className={styles.list} role="radiogroup" aria-label="Git">
        <Choice
          group="git"
          checked={connects}
          icon={iconBranch}
          name="Connect git"
          small="It keeps the versions in the folder itself."
          onPick={pick('connect')}
        />
        {connects && (
          <div className={styles.under}>
            <Whose doing={doing} author={author} />
          </div>
        )}
        <Choice
          group="git"
          checked={!connects}
          icon={iconFolder}
          name="Without git"
          small="Vecdo keeps the versions for you."
          onPick={pick('without')}
        />
      </div>
    </Screen>
  )
}
