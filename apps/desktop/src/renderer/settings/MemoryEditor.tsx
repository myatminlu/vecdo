import type { EngineClient } from '@vecdo/client'
import {
  MEMORY_BYTES,
  type MemoryDay,
  parseMemory,
  pinMemoryFact,
  removePinnedFact,
  unpinMemoryFact,
  utf8Bytes,
} from '@vecdo/protocol'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Button } from '../parts/parts.tsx'
import styles from './MemoryEditor.module.css'
import { formatBytes } from './storage.ts'

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

/** Longest `memory.md` accepted by the engine before older unpinned facts roll over. */
const MOST_SUMMARY = 50_000
/** Longest single daily log accepted by the engine (`context.write`). */
const MOST_DAILY = 500_000

type Tab = 'summary' | 'pinned' | 'daily'

/**
 * Edits the 3-layer project memory in Settings: active `memory.md` (`## Pinned`, `## Key Facts`, `## Daily Notes`) and
 * unlimited daily archive logs (`memory/YYYY-MM-DD.md`).
 */
export function MemoryEditor({
  client,
  projectId,
  projectName,
  computer = false,
}: {
  client: EngineClient
  projectId: string
  projectName: string
  computer?: boolean
}) {
  const [tab, setTab] = useState<Tab>('summary')
  /** Saved `memory.md` text on disk, `null` while initially reading. */
  const [saved, setSaved] = useState<string | null>(null)
  const [text, setText] = useState('')
  const [saving, setSaving] = useState(false)
  const [done, setDone] = useState(false)
  const [pinDraft, setPinDraft] = useState('')

  const [days, setDays] = useState<MemoryDay[]>([])
  const [selectedDay, setSelectedDay] = useState<string | null>(null)
  const [daySaved, setDaySaved] = useState<string | null>(null)
  const [dayText, setDayText] = useState('')
  const [daySaving, setDaySaving] = useState(false)
  const [dayDone, setDayDone] = useState(false)

  const [problem, setProblem] = useState<string | null>(null)

  const summaryCleanRef = useRef(true)
  summaryCleanRef.current = saved !== null && text === saved

  useEffect(() => {
    let gone = false
    setTab('summary')
    setSaved(null)
    setText('')
    setDone(false)
    setPinDraft('')
    setDays([])
    setSelectedDay(null)
    setDaySaved(null)
    setDayText('')
    setDayDone(false)
    setProblem(null)

    client.request('context.read', { projectId }).then(
      (files) => {
        if (gone) return
        const found = files.find((file) => file.name === 'memory.md')?.text ?? ''
        setSaved(found)
        setText(found)
      },
      (error: unknown) => !gone && setProblem(messageOf(error)),
    )
    client.request('context.memoryDays', { projectId }).then(
      (foundDays) => {
        if (gone) return
        setDays(foundDays)
        setSelectedDay((current) =>
          current && foundDays.some((entry) => entry.day === current) ? current : (foundDays[0]?.day ?? null),
        )
      },
      () => {},
    )
    return () => {
      gone = true
    }
  }, [client, projectId])

  useEffect(() => {
    if (tab !== 'daily' || !selectedDay) return
    let gone = false
    setDaySaved(null)
    setDayText('')
    setDayDone(false)
    setProblem(null)
    client.request('context.readMemoryDay', { projectId, day: selectedDay }).then(
      ({ text: loaded }) => {
        if (gone) return
        setDaySaved(loaded)
        setDayText(loaded)
      },
      (error: unknown) => !gone && setProblem(messageOf(error)),
    )
    return () => {
      gone = true
    }
  }, [client, projectId, tab, selectedDay])

  const parsed = useMemo(() => parseMemory(text), [text])
  const bytes = useMemo(() => utf8Bytes(text), [text])
  const changed = saved !== null && text !== saved
  const dayChanged = daySaved !== null && dayText !== daySaved

  const persistSummary = async (next: string): Promise<boolean> => {
    setSaving(true)
    setProblem(null)
    try {
      const file = await client.request('context.write', { projectId, name: 'memory.md', text: next })
      setSaved(file.text)
      setText(file.text)
      setDone(true)
      return true
    } catch (error) {
      setProblem(messageOf(error))
      return false
    } finally {
      setSaving(false)
    }
  }

  const addPin = async () => {
    if (!pinDraft.trim() || saving || saved === null) return
    const next = pinMemoryFact(text, pinDraft)
    if (next === text) {
      setPinDraft('')
      return
    }
    if (await persistSummary(next)) setPinDraft('')
  }

  const refreshAfterDayWrite = async (deletedDay?: string) => {
    const refreshed = await client.request('context.memoryDays', { projectId })
    setDays(refreshed)
    if (deletedDay) {
      const nextDay = refreshed[0]?.day ?? null
      setSelectedDay(nextDay)
      if (!nextDay) {
        setDaySaved(null)
        setDayText('')
      }
    }
    if (summaryCleanRef.current) {
      const files = await client.request('context.read', { projectId }).catch(() => null)
      const latest = files?.find((file) => file.name === 'memory.md')?.text
      if (latest !== undefined && summaryCleanRef.current) {
        setSaved(latest)
        setText(latest)
      }
    }
  }

  const saveDay = async (content: string, deleting = false) => {
    if (!selectedDay || daySaving) return
    setDaySaving(true)
    setProblem(null)
    try {
      const written = await client.request('context.write', {
        projectId,
        name: `memory/${selectedDay}.md`,
        text: content,
      })
      if (!deleting) {
        setDaySaved(written.text)
        setDayText(written.text)
        setDayDone(true)
      } else {
        setDayDone(false)
      }
      await refreshAfterDayWrite(deleting || content.trim() === '' ? selectedDay : undefined)
    } catch (error) {
      setProblem(messageOf(error))
    } finally {
      setDaySaving(false)
    }
  }

  const capLabel = formatBytes(MEMORY_BYTES)
  const targetLabel = computer ? 'Memory of this computer' : `Memory of ${projectName}`

  return (
    <div className={styles.card}>
      <div className={styles.tabs} role="tablist" aria-label={`${targetLabel} sections`}>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'summary'}
          className={tab === 'summary' ? styles.tabActive : styles.tab}
          onClick={() => setTab('summary')}
        >
          Summary
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'pinned'}
          className={tab === 'pinned' ? styles.tabActive : styles.tab}
          onClick={() => setTab('pinned')}
        >
          Pinned ({parsed.pinned.length})
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'daily'}
          className={tab === 'daily' ? styles.tabActive : styles.tab}
          onClick={() => setTab('daily')}
        >
          Daily logs ({days.length})
        </button>
        <span className={styles.summaryMeta}>
          {formatBytes(bytes)} / {capLabel}
        </span>
      </div>

      {tab === 'summary' && (
        <>
          <textarea
            className={styles.text}
            aria-label={targetLabel}
            value={text}
            placeholder={
              saved === null && !problem
                ? 'Reading…'
                : 'Facts that tasks remember across sessions. Older unpinned items move to Daily logs automatically.'
            }
            disabled={saved === null}
            maxLength={MOST_SUMMARY}
            onChange={(event) => {
              setText(event.target.value)
              setDone(false)
            }}
          />
          <div className={styles.foot}>
            {problem ? (
              <span className={styles.problem}>{problem}</span>
            ) : (
              <span className={styles.status}>
                {changed
                  ? `Not saved yet · ${formatBytes(bytes)} of ${capLabel} active`
                  : done
                    ? 'Saved. Agents read it on the next task; older facts auto-archive to daily logs.'
                    : `${formatBytes(bytes)} of ${capLabel} active · older facts auto-archive to daily logs`}
              </span>
            )}
            <Button
              look="secondary"
              disabled={!changed || saving || saved === null}
              onClick={() => void persistSummary(text)}
            >
              {saving ? 'Saving…' : 'Save'}
            </Button>
          </div>
        </>
      )}

      {tab === 'pinned' && (
        <>
          <form
            className={styles.pinForm}
            onSubmit={(event) => {
              event.preventDefault()
              void addPin()
            }}
          >
            <input
              className={styles.pinInput}
              aria-label="Pin a critical fact"
              placeholder={saved === null ? 'Reading…' : 'Add a fact that agents must never forget…'}
              disabled={saved === null || saving}
              value={pinDraft}
              onChange={(event) => setPinDraft(event.target.value)}
              onKeyDown={(event) => {
                if (event.key !== 'Enter') return
                event.preventDefault()
                void addPin()
              }}
            />
            <Button
              look="secondary"
              disabled={!pinDraft.trim() || saving || saved === null}
              onClick={() => void addPin()}
            >
              Pin
            </Button>
          </form>
          {parsed.pinned.length === 0 ? (
            <p className={styles.empty}>
              No pinned facts yet. Pinned facts stay in ## Pinned of memory.md and are never auto-archived.
            </p>
          ) : (
            <ul className={styles.pinList} aria-label="Pinned facts">
              {parsed.pinned.map((fact, index) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: list order follows markdown lines and supports duplicates cleanly
                <li key={`${index}:${fact}`} className={styles.pinRow}>
                  <span className={styles.pinFact}>{fact}</span>
                  <span className={styles.pinActions}>
                    <Button
                      look="ghost"
                      disabled={saving}
                      onClick={() => void persistSummary(unpinMemoryFact(text, index))}
                    >
                      Unpin
                    </Button>
                    <Button
                      look="ghost"
                      disabled={saving}
                      onClick={() => void persistSummary(removePinnedFact(text, index))}
                    >
                      Remove
                    </Button>
                  </span>
                </li>
              ))}
            </ul>
          )}
          {problem && (
            <div className={styles.foot}>
              <span className={styles.problem}>{problem}</span>
            </div>
          )}
        </>
      )}

      {tab === 'daily' &&
        (days.length === 0 ? (
          <p className={styles.empty}>
            No daily logs yet. Facts learned in tasks are saved automatically by date into memory/YYYY-MM-DD.md.
          </p>
        ) : (
          <>
            <div className={styles.days} role="listbox" aria-label="Daily memory logs">
              {days.map((entry) => {
                const active = entry.day === selectedDay
                return (
                  <button
                    key={entry.day}
                    type="button"
                    role="option"
                    aria-selected={active}
                    className={active ? styles.dayButtonActive : styles.dayButton}
                    onClick={() => setSelectedDay(entry.day)}
                  >
                    <span>{entry.day}</span>
                    <span className={styles.dayMeta}>
                      {entry.entries} · {formatBytes(entry.bytes)}
                    </span>
                  </button>
                )
              })}
            </div>
            {selectedDay && (
              <>
                <textarea
                  className={styles.dayText}
                  aria-label={`Daily log ${selectedDay}`}
                  value={dayText}
                  placeholder={daySaved === null && !problem ? 'Reading…' : ''}
                  disabled={daySaved === null || daySaving}
                  maxLength={MOST_DAILY}
                  onChange={(event) => {
                    setDayText(event.target.value)
                    setDayDone(false)
                  }}
                />
                <div className={styles.foot}>
                  {problem ? (
                    <span className={styles.problem}>{problem}</span>
                  ) : (
                    <span className={styles.status}>
                      {dayChanged
                        ? 'Not saved yet.'
                        : dayDone
                          ? 'Saved.'
                          : `memory/${selectedDay}.md · ${days.find((d) => d.day === selectedDay)?.entries ?? 0} entries`}
                    </span>
                  )}
                  <Button look="ghost" disabled={daySaved === null || daySaving} onClick={() => void saveDay('', true)}>
                    Delete
                  </Button>
                  <Button
                    look="secondary"
                    disabled={!dayChanged || daySaving || daySaved === null}
                    onClick={() => void saveDay(dayText)}
                  >
                    {daySaving ? 'Saving…' : 'Save'}
                  </Button>
                </div>
              </>
            )}
          </>
        ))}
    </div>
  )
}
