import type { Passed } from '@vecdo/protocol'
import { useEffect, useRef, useState } from 'react'
import iconSearch from '../assets/icon-search-14.svg'
import { Menu } from '../parts/Menu.tsx'
import { Icon, projectIcon } from '../parts/parts.tsx'
import { Choice } from '../settings/rows.tsx'
import type { EngineData, EngineState } from '../state/engine-state.ts'
import page from './DecisionsPage.module.css'
import styles from './DoneLog.module.css'
import { DoneRow } from './DoneRow.tsx'
import { doneByDay, withMore } from './done.ts'

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

/** How long the log waits before it looks for what agents did meanwhile, so that a busy hour does not read it each time. */
const LOOK_AGAIN_MS = 2_000

/**
 * Decision Box / Done without asking: each step that an agent did and that nobody was asked about, the newest first, by
 * day, as the owner asked on 2026-12-25: with its whole command, its task, why nobody was asked, and Undo. It can be
 * searched, and it shows one project or one chat alone.
 */
export function DoneLog({
  state,
  data,
  chatId: firstChat = null,
  onOpen,
}: {
  state: EngineState
  data: EngineData
  /** Only of this chat at first, like when it was opened from there. */
  chatId?: string | null
  onOpen: (workspaceId: string) => void
}) {
  const { client } = state
  const [chatId, setChatId] = useState(firstChat)
  const [projectId, setProjectId] = useState<string | null>(null)
  const [typed, setTyped] = useState('')
  const [choosing, setChoosing] = useState(false)
  const projects = useRef<HTMLButtonElement>(null)
  /** `null` until the engine said it. */
  const [steps, setSteps] = useState<Passed[] | null>(null)
  const [more, setMore] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const search = typed.trim()
  const asked = {
    ...(chatId ? { chatId } : projectId ? { projectId } : {}),
    ...(search ? { search } : {}),
  }
  const key = JSON.stringify(asked)
  const shown = useRef(key)

  // Another project, chat or word reads the log anew, a moment after the last letter.
  // biome-ignore lint/correctness/useExhaustiveDependencies: `key` says all that is asked
  useEffect(() => {
    let gone = false
    shown.current = key
    const timer = setTimeout(
      () =>
        client.request('passed.list', asked).then(
          (log) => {
            if (gone) return
            setSteps(log.passed)
            setMore(log.more)
            setProblem(null)
          },
          (error: unknown) => !gone && setProblem(messageOf(error)),
        ),
      search ? 200 : 0,
    )
    return () => {
      gone = true
      clearTimeout(timer)
    }
  }, [client, key])

  // What agents did since comes on top while the log is open. A chat that goes on says so.
  const looksAgain = useRef<ReturnType<typeof setTimeout> | null>(null)
  const look = useRef(() => {})
  look.current = () => {
    const before = key
    client.request('passed.list', asked).then(
      (log) => shown.current === before && setSteps((now) => now && withMore(now, log.passed)),
      () => {},
    )
  }
  // biome-ignore lint/correctness/useExhaustiveDependencies: the chats as they are now are what makes it look again
  useEffect(() => {
    looksAgain.current ??= setTimeout(() => {
      looksAgain.current = null
      look.current()
    }, LOOK_AGAIN_MS)
  }, [data.chats])
  useEffect(
    () => () => {
      if (looksAgain.current) clearTimeout(looksAgain.current)
      looksAgain.current = null
    },
    [],
  )

  const older = () => {
    const before = steps?.at(-1)?.at
    if (before === undefined) return
    const from = key
    client.request('passed.list', { ...asked, before }).then(
      (log) => {
        if (shown.current !== from) return
        setSteps((now) => withMore(now ?? [], log.passed))
        setMore(log.more)
      },
      (error: unknown) => setProblem(messageOf(error)),
    )
  }

  const nameOf = ({ chatId, projectId }: Pick<Passed, 'chatId' | 'projectId'>) =>
    [data.projects.find(({ id }) => id === projectId)?.name, data.chats.find(({ id }) => id === chatId)?.title]
      .filter(Boolean)
      .join(' · ') || 'A task that is not here any more'
  const folderOf = (workspaceId: string | null) => data.workspaces.find(({ id }) => id === workspaceId)?.path ?? null
  const chat = chatId ? data.chats.find(({ id }) => id === chatId) : undefined
  const project = projectId ? data.projects.find(({ id }) => id === projectId) : undefined

  return (
    <>
      <div className={styles.filter}>
        <label className={styles.search}>
          <Icon src={iconSearch} size={14} />
          <input
            className={styles.input}
            placeholder="Search commands"
            aria-label="Search what was done without asking"
            value={typed}
            onChange={(event) => setTyped(event.target.value)}
          />
        </label>
        {chatId ? (
          <button type="button" className={styles.only} title="Show all tasks" onClick={() => setChatId(null)}>
            <span className={styles.onlyName}>Only “{chat?.title ?? 'one task'}”</span>
            <span aria-hidden="true">×</span>
          </button>
        ) : (
          <Choice
            ref={projects}
            label={project?.name ?? 'All projects'}
            open={choosing}
            onClick={() => setChoosing(!choosing)}
          />
        )}
        {choosing && (
          <Menu
            anchor={projects}
            align="right"
            width={260}
            search="Search projects"
            sections={[
              {
                key: 'all',
                searched: false,
                rows: [
                  {
                    key: 'all',
                    name: 'All projects',
                    selected: projectId === null,
                    onPick: () => {
                      setProjectId(null)
                      setChoosing(false)
                    },
                  },
                ],
              },
              {
                key: 'projects',
                searched: true,
                rows: data.projects.map((one) => ({
                  key: one.id,
                  icon: projectIcon(one),
                  name: one.name,
                  selected: one.id === projectId,
                  onPick: () => {
                    setProjectId(one.id)
                    setChoosing(false)
                  },
                })),
              },
            ]}
            onClose={() => setChoosing(false)}
          />
        )}
      </div>
      {problem && <p className={page.problem}>{problem}</p>}
      {steps?.length === 0 && !problem && (
        <p className={page.empty}>
          {search
            ? 'Nothing that was done without asking has these words.'
            : 'Nothing was done without asking yet. Each step that nobody is asked about comes here, with its command.'}
        </p>
      )}
      {doneByDay(steps ?? []).map(({ day, steps: ofDay }) => (
        <section key={day} className={page.group} aria-label={day}>
          <div className={page.heading}>
            <span className={page.headingTitle}>{day}</span>
            <span className={page.headingNote}>{ofDay.length}</span>
          </div>
          <div className={page.gap} />
          {ofDay.map((step) => (
            <DoneRow
              key={step.id}
              step={step}
              at={step.at}
              folder={folderOf(step.workspaceId)}
              task={{
                name: nameOf(step),
                onOpen: step.workspaceId ? () => onOpen(step.workspaceId ?? '') : null,
              }}
            />
          ))}
        </section>
      ))}
      {more && (
        <button type="button" className={styles.older} onClick={older}>
          Show older
        </button>
      )}
    </>
  )
}
