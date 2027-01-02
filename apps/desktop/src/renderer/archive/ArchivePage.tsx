import type { Account, Project } from '@vecdo/protocol'
import { type KeyboardEvent, memo, useMemo, useState } from 'react'
import { shortPath } from '../../shared/paths.ts'
import iconArchive from '../assets/icon-archive.svg'
import iconHide from '../assets/icon-hide.svg'
import iconSearch from '../assets/icon-search-14.svg'
import { onCardKeys } from '../board/keys.ts'
import log from '../decisions/DoneLog.module.css'
import { bridge } from '../engine.ts'
import { FilterButton, FilteredOut } from '../parts/Filter.tsx'
import { type Filter, stillThere } from '../parts/filtering.ts'
import type { MenuRow } from '../parts/Menu.tsx'
import { accountColour, Icon, projectIcon } from '../parts/parts.tsx'
import { useRowMenu } from '../parts/useRowMenu.tsx'
import page from '../project/ProjectHome.module.css'
import { usePlace } from '../selection/Selection.tsx'
import type { Task } from '../shell/plan.ts'
import { useEveryMinute, useSame } from '../state/same.ts'
import { timeOfDay } from '../task/transcript.ts'
import styles from './ArchivePage.module.css'
import { PutAwayRow } from './PutAwayRow.tsx'
import {
  ALL_PUT_AWAY,
  foundPutAway,
  hiddenProjectsOf,
  type PutAwayView,
  projectsOfPutAway,
  putAwayByDay,
  putAwayOf,
} from './plan.ts'

/** So many show at first, and so many more with each press: over the years there can be thousands. */
const MOST = 50

/** What is typed and chosen here. */
interface Looked extends PutAwayView {
  words: string
}

/**
 * The same while the window is open, by the project that the page was opened for, so that it is there again after a look
 * into a chat. It is not kept longer: whoever looks for a lost task weeks later must not miss it for an old filter.
 */
const LOOKED = new Map<string, Looked>()

/**
 * "Hidden and archived": all that the user put out of the lists, of every project, by the day on which they did, with a
 * search. Before, the archived tasks stood only at the end of the page of their project, where nobody found them. Both
 * kinds stand here, because who looks for a task that is gone does not know which of the two they did.
 *
 * It is drawn again only for what it shows, and not for each word of an agent.
 */
export const ArchivePage = memo(function ArchivePage({
  projects,
  tasks,
  accounts,
  project = null,
  taskActions,
  onOpen,
  onShow,
  onRestore,
  onShowProject,
}: {
  projects: Project[]
  tasks: Task[]
  /** Also the removed ones, which old tasks name. */
  accounts: Account[]
  /** Only of this one at first, like when it was opened from its page. */
  project?: string | null | undefined
  /** What can be done with a task, like Delete. */
  taskActions: (task: Task) => MenuRow[]
  onOpen: (workspaceId: string) => void
  /** Shows a hidden task in the lists again. */
  onShow: (task: Task) => void
  /** Brings an archived one back. Rejects with why it could not. */
  onRestore: (task: Task) => Promise<void>
  /** Shows a hidden project in the sidebar again. */
  onShowProject: (projectId: string) => void
}) {
  // The names of the days change at midnight.
  useEveryMinute()
  const key = project ?? ''
  const [looked, setLooked] = useState<Looked>(
    () => LOOKED.get(key) ?? { ...ALL_PUT_AWAY, projects: project ? [project] : [], words: '' },
  )
  const look = (change: Partial<Looked>) => {
    const next = { ...looked, ...change }
    LOOKED.set(key, next)
    setLooked(next)
  }
  const [most, setMost] = useState(MOST)
  const menu = useRowMenu(264)

  const all = useMemo(() => putAwayOf(tasks), [tasks])
  const names = useMemo(() => new Map(projects.map(({ id, name }) => [id, name])), [projects])
  const nameOf = (id: string) => names.get(id) ?? 'A project that is gone'
  const own = useMemo(() => projectsOfPutAway(all, projects), [all, projects])
  const hiddenCount = all.filter(({ is }) => is === 'hidden').length
  // What is not there any more filters nothing: a project whose tasks all came back, or was removed.
  const view: PutAwayView = {
    kinds: stillThere(looked.kinds, KINDS),
    projects: stillThere(
      looked.projects,
      own.map((one) => one.project),
    ),
  }
  const filters: Filter[] = [
    {
      ...{ one: 'kind', many: 'kinds', chosen: view.kinds, onChoose: (kinds: string[]) => look({ kinds }) },
      options: [
        { id: 'hidden', name: 'Hidden', icon: iconHide, detail: String(hiddenCount) },
        { id: 'archived', name: 'Archived', icon: iconArchive, detail: String(all.length - hiddenCount) },
      ],
      usual: { name: 'Hidden and archived', label: 'Hidden and archived' },
    },
    {
      ...{ one: 'project', many: 'projects', chosen: view.projects },
      options: own.map((one) => ({
        ...{ id: one.project.id, name: one.project.name, icon: projectIcon(one.project), detail: String(one.count) },
      })),
      onChoose: (chosen: string[]) => look({ projects: chosen }),
    },
  ].filter(({ one, options, chosen }) =>
    // Only where there is something to choose.
    one === 'kind'
      ? chosen.length > 0 || (hiddenCount > 0 && hiddenCount < all.length)
      : options.length > 1 || chosen.length > 0,
  )
  const inFilters = foundPutAway(all, view, '', nameOf)
  const found = foundPutAway(inFilters, ALL_PUT_AWAY, looked.words, nameOf)
  // "Select all" is about all that was found, and draws the rest of it first.
  const ids = useSame(found.map(({ task }) => task.workspace.id))
  const place = usePlace('archive', {
    whole: { ids, draw: () => setMost((now) => Math.max(now, ids.length)) },
    beside: true,
  })
  const away = hiddenProjectsOf(projects, view, looked.words)
  const clear = () => look({ ...ALL_PUT_AWAY, words: '' })
  const colourOf = ({ chat }: Task) => {
    const account = accounts.find(({ id }) => id === chat.lastTurn?.accountId)
    return account ? accountColour(account) : 'var(--status-running)'
  }

  if (all.length === 0 && away.length === 0 && looked.words === '')
    return (
      <div className={page.page}>
        <div className={styles.nothing}>
          <h1 className={page.title}>Nothing is hidden or archived</h1>
          <p className={styles.about}>
            Both are in the menu of a task. <b>Hide</b> only takes it out of the lists, and what works goes on.{' '}
            <b>Archive</b> also removes its folder, to free the disk. What you put away stands here, with one press to
            have it back.
          </p>
        </div>
      </div>
    )

  /** Down goes from the search to the first row, and from there the arrows go on. */
  const intoList = (event: KeyboardEvent) => {
    if (event.key === 'Escape' && looked.words !== '') {
      event.preventDefault()
      event.stopPropagation()
      return look({ words: '' })
    }
    if (event.key !== 'ArrowDown') return
    event.preventDefault()
    place.ref.current?.querySelector<HTMLElement>('[data-card]')?.focus()
  }

  return (
    <div className={page.page}>
      <div className={page.content}>
        <h1 className={page.title}>Hidden and archived</h1>
        <p className={styles.about}>
          A hidden task is as it was, only out of the lists. An archived one has its chat, its branch and its changes;
          its folder was removed to free the disk.
        </p>
        <div className={log.filter}>
          <label className={log.search}>
            <Icon src={iconSearch} size={14} />
            <input
              className={log.input}
              placeholder="Search by title, branch or project"
              aria-label="Search what is hidden and archived"
              value={looked.words}
              onChange={(event) => look({ words: event.target.value })}
              onKeyDown={intoList}
            />
          </label>
          {filters.map((filter) => (
            <FilterButton key={filter.one} align="right" filter={filter} />
          ))}
        </div>
        {found.length + away.length === 0 && (
          <p className={page.empty}>
            {looked.words.trim() ? `Nothing here fits “${looked.words.trim()}”.` : 'Nothing here fits these filters.'}
            <button type="button" className={log.all} onClick={clear}>
              Show all
            </button>
          </p>
        )}
        {/* biome-ignore lint/a11y/noStaticElementInteractions: the keys go from one row to another, and each of them is a button */}
        <div {...place} data-column="all" onKeyDown={onCardKeys}>
          {putAwayByDay(found, most).map(({ day, count, put }) => (
            <section key={day} className={page.group} aria-label={day}>
              <div className={page.heading}>
                <span className={page.headingTitle}>{day}</span>
                <span className={page.headingNote}>{count}</span>
              </div>
              <div className={page.gap} />
              <ul className={styles.rows}>
                {put.map((one) => {
                  const { task } = one
                  const { id, projectId } = task.workspace
                  return (
                    <PutAwayRow
                      key={id}
                      put={one}
                      project={nameOf(projectId)}
                      when={timeOfDay(one.at)}
                      colour={colourOf(task)}
                      menuOpen={menu.openKey === id}
                      onOpen={() => onOpen(id)}
                      onMenu={(anchor) => menu.open(id, taskActions(task), anchor)}
                      onBack={() => (one.is === 'hidden' ? onShow(task) : onRestore(task))}
                    />
                  )
                })}
              </ul>
            </section>
          ))}
        </div>
        {found.length > most && (
          <button type="button" className={log.older} onClick={() => setMost(most + MOST)}>
            Show {Math.min(MOST, found.length - most)} more of {found.length}
          </button>
        )}
        <FilteredOut
          filters={filters}
          count={all.length - inFilters.length}
          onClear={() => look({ ...ALL_PUT_AWAY })}
        />
        {away.length > 0 && (
          <section className={page.group} aria-label="Hidden projects">
            <div className={page.heading}>
              <span className={page.headingTitle}>Hidden projects</span>
              <span className={page.headingNote}>{away.length}</span>
            </div>
            <p className={page.archivedNote}>
              The sidebar leaves them out with their tasks, which the Board still shows.
            </p>
            <div className={page.gap} />
            <ul className={styles.rows}>
              {away.map((one) => (
                <li key={one.id} className={styles.project}>
                  <Icon src={projectIcon(one)} />
                  <span className={page.words}>
                    <span className={page.what}>{one.name}</span>
                    {!one.computer && (
                      <span className={page.leftText} title={one.path}>
                        {shortPath(one.path, bridge?.home ?? null)}
                      </span>
                    )}
                  </span>
                  <button
                    type="button"
                    className={styles.show}
                    aria-label={`Show the project ${one.name} again`}
                    onClick={() => onShowProject(one.id)}
                  >
                    Show again
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}
        {menu.menu}
      </div>
    </div>
  )
})

const KINDS = [{ id: 'hidden' }, { id: 'archived' }] as const
