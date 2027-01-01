import type { FoundMessage } from '@vecdo/protocol'
import { type KeyboardEvent, useEffect, useRef, useState } from 'react'
import iconArchive from '../assets/icon-archive.svg'
import iconChat from '../assets/icon-chat.svg'
import iconInbox from '../assets/icon-inbox.svg'
import iconRepository from '../assets/icon-repository.svg'
import iconSearch from '../assets/icon-search.svg'
import { useKeysBack } from '../composer/cursor.ts'
import { composing } from '../composer/MessageEditor.tsx'
import { ArchivedMark, HiddenMark, Icon, projectIcon } from '../parts/parts.tsx'
import type { Task } from '../shell/plan.ts'
import type { EngineData, EngineState } from '../state/engine-state.ts'
import { marked, type SearchRow, searchSections, searchWords } from './plan.ts'
import styles from './SearchBox.module.css'

/** The engine is asked when the typing pauses this long. */
const PAUSE_MS = 200

/**
 * Search of the sidebar: the tasks and projects with all the words in their names, and what was asked, answered or
 * decided with them in any task. The arrow keys and Enter choose, Escape and a click outside close it.
 */
export function SearchBox({
  state,
  data,
  tasks,
  onOpenTask,
  onNewTask,
  onOpenPutAway,
  onClose,
}: {
  state: EngineState
  data: EngineData
  tasks: Task[]
  onOpenTask: (workspaceId: string) => void
  onNewTask: (projectId: string) => void
  /** Opens all that is hidden and archived. */
  onOpenPutAway: () => void
  onClose: () => void
}) {
  useKeysBack()
  const [query, setQuery] = useState('')
  const [found, setFound] = useState<{ query: string; messages: FoundMessage[] } | null>(null)
  const [highlighted, setHighlighted] = useState(0)
  const [problem, setProblem] = useState<string | null>(null)
  const box = useRef<HTMLDivElement>(null)

  const words = searchWords(query)
  const wanted = query.trim()
  useEffect(() => {
    if (!wanted) return
    let gone = false
    const timer = setTimeout(() => {
      state.client.request('chat.search', { query: wanted }).then(
        (messages) => {
          if (gone) return
          setFound({ query: wanted, messages })
          setProblem(null)
        },
        (error: unknown) => !gone && setProblem(error instanceof Error ? error.message : String(error)),
      )
    }, PAUSE_MS)
    return () => {
      gone = true
      clearTimeout(timer)
    }
  }, [state, wanted])

  useEffect(() => {
    const outside = (event: MouseEvent) => {
      if (box.current?.contains(event.target as Node)) return
      // It only closes Search. Without this, Chrome would take the keys from the message box, which has them again.
      event.preventDefault()
      onClose()
    }
    document.addEventListener('mousedown', outside)
    return () => document.removeEventListener('mousedown', outside)
  }, [onClose])

  const sections = searchSections(query, tasks, data.projects, found?.query === wanted ? found.messages : null)
  const rows = sections.flatMap((section) => section.rows)
  const at = Math.min(highlighted, rows.length - 1)

  const open = (row: SearchRow | undefined) => {
    if (!row) return
    if (row.kind === 'putAway') onOpenPutAway()
    else if (row.workspaceId) onOpenTask(row.workspaceId)
    else if (row.projectId) onNewTask(row.projectId)
    onClose()
  }

  const keys = (event: KeyboardEvent<HTMLElement>) => {
    // Enter then ends the word that is being written, like one in Burmese, and opens nothing.
    if (composing(event)) return
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      if (rows.length > 0) setHighlighted((at + (event.key === 'ArrowDown' ? 1 : -1) + rows.length) % rows.length)
    } else if (event.key === 'Enter') {
      event.preventDefault()
      open(rows[at])
    } else if (event.key === 'Escape') {
      event.preventDefault()
      onClose()
    }
  }

  const iconOf = (row: SearchRow) => {
    if (row.kind === 'putAway') return iconArchive
    if (row.kind === 'project') {
      const project = data.projects.find(({ id }) => id === row.projectId)
      return project ? projectIcon(project) : iconRepository
    }
    return row.decided ? iconInbox : iconChat
  }

  return (
    <div className={styles.dim} data-dim>
      <div ref={box} className={styles.box} data-dialog role="dialog" aria-modal aria-label="Search" onKeyDown={keys}>
        <label className={styles.field}>
          <Icon src={iconSearch} />
          <input
            className={styles.input}
            placeholder="Search tasks, projects and messages"
            value={query}
            // biome-ignore lint/a11y/noAutofocus: Search opens to be typed in
            autoFocus
            onChange={(event) => {
              setQuery(event.target.value)
              setHighlighted(0)
            }}
          />
        </label>
        <div className={styles.rows}>
          {problem && <p className={styles.note}>{problem}</p>}
          {sections.length === 0 && (
            <p className={styles.note}>{words.length > 0 ? 'Nothing has these words' : 'No tasks yet'}</p>
          )}
          {sections.map((section) => (
            <section key={section.key} aria-label={section.heading}>
              <p className={styles.heading}>{section.heading}</p>
              {section.rows.map((row) => {
                const index = rows.indexOf(row)
                return (
                  <button
                    key={row.key}
                    type="button"
                    className={index === at ? styles.rowHighlighted : styles.row}
                    onMouseEnter={() => setHighlighted(index)}
                    onClick={() => open(row)}
                  >
                    <Icon src={iconOf(row)} className={styles.rowIcon} />
                    <span className={styles.text}>
                      <span className={styles.top}>
                        <span className={styles.name}>{row.name}</span>
                        {row.away === 'archived' && <ArchivedMark />}
                        {row.away && row.away !== 'archived' && <HiddenMark words={row.away.hidden} />}
                        <span className={styles.detail}>{row.detail}</span>
                      </span>
                      {row.line && (
                        <span className={styles.line}>
                          {marked(row.line, words).map((part, at) => (
                            // biome-ignore lint/suspicious/noArrayIndexKey: the parts of one line, in order
                            <span key={at} className={part.hit ? styles.hit : undefined}>
                              {part.text}
                            </span>
                          ))}
                        </span>
                      )}
                    </span>
                  </button>
                )
              })}
            </section>
          ))}
        </div>
      </div>
    </div>
  )
}
