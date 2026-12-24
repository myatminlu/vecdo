import type { Project } from '@vecdo/protocol'
import { type ReactNode, useEffect, useRef, useState } from 'react'
import { bridge, connectEngine } from '../engine.ts'
import { useSteady } from '../parts/steady.ts'
import { IdeaBox, useEscape } from './IdeaBox.tsx'
import type { IdeaClient } from './IdeaEditor.tsx'
import styles from './Ideas.module.css'
import { lazyClient } from './plan.ts'

/** How long it says that the idea was kept, before the user is back in the app they were in. */
const SAID_MS = 700

/** The engine, asked for only once something is needed, so that the box is there at once and words can be written. */
const client: IdeaClient = lazyClient(connectEngine)

/**
 * The box over the other apps of the computer, in a window of its own (main/idea-window.ts), as the owner chose on
 * 2026-12-23: a key anywhere, the words, Return, and back to the video. The window is kept and hidden, so that it comes
 * at once the next time, with a new box in it.
 */
export function IdeaWindow() {
  const [projects, setProjects] = useState<Project[]>([])
  const [opened, setOpened] = useState(0)
  const [said, setSaid] = useState(false)
  const kept = useRef(false)
  useEffect(() => {
    const load = () =>
      client.request('project.list', {}).then(
        (all) => setProjects(all.filter(({ hiddenAt, computer }) => hiddenAt === null && !computer)),
        // Without the engine the words are kept as a draft, and keeping them says why it does not work.
        () => undefined,
      )
    void load()
    return bridge?.idea.onOpen(() => {
      setOpened((count) => count + 1)
      setSaid(false)
      void load()
    })
  }, [])
  useEffect(() => {
    if (!said) return
    const timer = setTimeout(() => {
      bridge?.idea.hide()
      setSaid(false)
    }, SAID_MS)
    return () => clearTimeout(timer)
  }, [said])
  if (said)
    return (
      <p className={styles.said} role="status">
        Kept in Ideas
      </p>
    )
  return (
    <IdeaBox
      key={opened}
      client={client}
      projects={projects}
      idea={null}
      draftKey="idea:anywhere"
      onKept={() => {
        kept.current = true
      }}
      onClose={() => {
        if (kept.current) setSaid(true)
        else bridge?.idea.hide()
        kept.current = false
      }}
      frame={Alone}
    />
  )
}

/** The box fills its window. */
function Alone({ name, onClose, children }: { name: string; onClose: () => void; children: ReactNode }) {
  useEscape(onClose)
  const close = useSteady(onClose)
  useEffect(() => bridge?.idea.onClose(() => close()), [close])
  return (
    <main className={styles.alone} aria-label={name}>
      {children}
    </main>
  )
}
