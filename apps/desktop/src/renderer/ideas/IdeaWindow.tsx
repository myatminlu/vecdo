import type { Idea, Project } from '@vecdo/protocol'
import { type ReactNode, useEffect, useState } from 'react'
import { bridge, connectEngine } from '../engine.ts'
import { useSteady } from '../parts/steady.ts'
import { AddedNote } from './AddedNote.tsx'
import { IdeaBox, useEscape } from './IdeaBox.tsx'
import styles from './Ideas.module.css'
import type { AddedTo, Kept } from './keeping.ts'
import { type IdeaClient, lazyClient } from './plan.ts'

/** How long it says that the idea was kept, before the user is back in the app they were in. */
const SAID_MS = 700

/** So often it asks for the ideas while it could not read them yet, like while the engine starts anew. */
const LOOK_MS = 3_000

/** Where its words stay until they are kept. */
const DRAFT = 'idea:anywhere'

/** The engine, asked for only once something is needed, so that the box is there at once and words can be written. */
const client: IdeaClient = lazyClient(connectEngine)

/**
 * The box over the other apps of the computer, in a window of its own (main/idea-window.ts), as the owner chose on
 * 2026-12-23: a key anywhere, the words, Return, and back to the video. The window is kept and hidden, so that it comes
 * at once the next time, with a new box in it.
 */
export function IdeaWindow() {
  const [projects, setProjects] = useState<Project[]>([])
  const [ideas, setIdeas] = useState<Idea[] | null>(null)
  const [opened, setOpened] = useState(0)
  /** What became of the words, while the window says it. */
  const [said, setSaid] = useState<Kept | null>(null)
  /** What went to an older idea last, which the next box offers to take back. */
  const [last, setLast] = useState<AddedTo | null>(null)
  const load = useSteady(() => {
    // Without the engine the words are kept as a draft, and keeping them says why it does not work.
    client.request('project.list', {}).then(
      (all) => setProjects(all.filter(({ hiddenAt, computer }) => hiddenAt === null && !computer)),
      () => undefined,
    )
    client.request('idea.list', {}).then(setIdeas, () => undefined)
  })
  const open = useSteady(() => {
    setOpened((count) => count + 1)
    setSaid(null)
    load()
  })
  const hide = useSteady(() => {
    bridge?.idea.hide()
    setSaid(null)
  })
  useEffect(() => {
    load()
    return bridge?.idea.onOpen(open)
  }, [load, open])
  const isKnown = ideas !== null
  useEffect(() => {
    if (isKnown) return
    const timer = setInterval(load, LOOK_MS)
    return () => clearInterval(timer)
  }, [isKnown, load])
  useEffect(() => {
    if (!said) return
    // The key of the box, pressed while it still says that: another one.
    const off = bridge?.idea.onClose(open)
    const timer = said.added ? undefined : setTimeout(hide, SAID_MS)
    return () => {
      off?.()
      clearTimeout(timer)
    }
  }, [said, hide, open])
  if (said?.added)
    return (
      <AddedNote
        alone
        client={client}
        added={said.added}
        draftKey={DRAFT}
        onUndone={() => {
          setLast(null)
          open()
        }}
        onDone={hide}
      />
    )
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
      ideas={ideas}
      idea={null}
      draftKey={DRAFT}
      last={last}
      onKept={({ added }) => setLast(added)}
      onUndone={() => {
        setLast(null)
        // This window does not follow the ideas, and shows what that one says now.
        load()
      }}
      onClose={(kept) => {
        if (kept) setSaid(kept)
        else bridge?.idea.hide()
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
