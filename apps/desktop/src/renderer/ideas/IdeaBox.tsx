import { ago, type Idea, type Project } from '@vecdo/protocol'
import { type ReactNode, useContext, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import iconClose from '../assets/icon-close.svg'
import { saveDraft, useDraft } from '../composer/drafts.ts'
import { Button, Icon } from '../parts/parts.tsx'
import { useSteady } from '../parts/steady.ts'
import { VoiceContext } from '../voice/context.ts'
import { type IdeaClient, IdeaFields, useIdeaDraft, useIdeaFocus } from './IdeaEditor.tsx'
import styles from './Ideas.module.css'
import { hasIdea, NEW_IDEA } from './plan.ts'

/** What is done with an idea that is open, once what was changed in it is kept. */
export interface IdeaActions {
  onAdd: (idea: Idea) => void
  onStart: (idea: Idea) => void
}

/**
 * The one large box for an idea, as the owner chose on 2026-12-23 (B 1): for a new one, for one that is kept already,
 * and over another app of the computer (`IdeaWindow`). Closing it keeps what is written, however it is closed: nobody
 * loses words with Escape. A new one that is not wanted goes with Discard.
 */
export function IdeaBox({
  client,
  projects,
  idea,
  first = '',
  project = null,
  draftKey = idea ? `idea:${idea.id}` : NEW_IDEA,
  actions,
  onKept,
  onClose,
  frame: Frame = Dialog,
}: {
  client: IdeaClient
  projects: Project[]
  /** The one that is open, `null` for a new one. */
  idea: Idea | null
  /** The words that it has now, as a composer has them. */
  first?: string
  /** The project that a new one is about at first. */
  project?: string | null
  /** Where its words stay until they are kept. A window of its own has its own, so that two never write one over. */
  draftKey?: string
  actions?: IdeaActions
  /** Something was kept, new or changed. */
  onKept?: () => void
  onClose: () => void
  /** What is around it: the dimmed window of the app, or the window of the box alone. */
  frame?: (props: { name: string; onClose: () => void; children: ReactNode }) => ReactNode
}) {
  // What is not kept yet stays here, also when the app ends meanwhile.
  const [written, setWritten] = useDraft(draftKey)
  // Until something is written it has the words of the idea, and after that also none, when they were all taken out.
  const [touched, setTouched] = useState(false)
  const text = touched ? written : written || first
  const write = (words: string) => {
    setTouched(true)
    setWritten(words)
  }
  const draft = useIdeaDraft(client, idea, text, write, project)
  const box = useRef<HTMLDivElement>(null)
  useIdeaFocus(box)
  const voice = useContext(VoiceContext)
  /** While the user speaks into it, a button only finishes that: they see the words before the box goes with them. */
  const speaks = () => voice?.control.finishIn(box.current) === true

  const changed = idea === null ? hasIdea(text) : text !== first || draft.projectId !== idea.projectId
  /** Keeps what was written, when something was. `null`: it could not be kept, and the box stays and says why. */
  const kept = async (): Promise<{ idea: Idea | null } | null> => {
    // A kept idea whose words were all taken out stays as it was: Delete in its menu takes it away.
    if (!changed || !hasIdea(text)) {
      saveDraft(draftKey, '')
      return { idea }
    }
    const saved = await draft.save()
    if (!saved) return null
    saveDraft(draftKey, '')
    onKept?.()
    return { idea: saved }
  }
  const close = useSteady(async () => {
    if (!draft.busy && !speaks() && (await kept())) onClose()
  })
  const then = async (act: (idea: Idea) => void) => {
    if (speaks()) return
    const now = await kept()
    if (!now?.idea) return
    onClose()
    act(now.idea)
  }

  return (
    <Frame name={idea ? 'Idea' : 'Keep an idea'} onClose={() => void close()}>
      <div ref={box} className={styles.box}>
        <div className={styles.boxHead}>
          <h2 className={styles.dialogTitle}>{idea ? 'Idea' : 'New idea'}</h2>
          <span className={styles.boxAbout}>
            {idea ? `${ago(idea.createdAt)} · ` : ''}
            {draft.busy ? 'Keeping it…' : 'Kept when you close it'}
          </span>
          <button type="button" className={styles.more} aria-label="Close and keep it" onClick={() => void close()}>
            <Icon src={iconClose} />
          </button>
        </div>
        <IdeaFields
          large
          draftKey={idea ? undefined : draftKey}
          draft={draft}
          projects={projects}
          onEnter={() => void close()}
          buttons={
            <>
              {idea && actions && (
                <>
                  <Button look="ghost" onClick={() => void then(actions.onAdd)}>
                    Add to a task…
                  </Button>
                  <Button look="secondary" onClick={() => void then(actions.onStart)}>
                    New task
                  </Button>
                </>
              )}
              {!idea && hasIdea(text) && (
                <Button
                  look="ghost"
                  onClick={() => {
                    if (speaks()) return
                    saveDraft(draftKey, '')
                    onClose()
                  }}
                >
                  Discard
                </Button>
              )}
              <Button disabled={draft.busy || !hasIdea(text)} onClick={() => void close()}>
                {idea ? 'Done' : 'Keep'}
              </Button>
            </>
          }
        />
      </div>
    </Frame>
  )
}

/** Over what the window of the app shows. A click beside it closes it, like Escape. */
function Dialog({ name, onClose, children }: { name: string; onClose: () => void; children: ReactNode }) {
  useEscape(onClose)
  /** Where the press began: words selected with a drag that ends beside the box do not close it. */
  const pressed = useRef(false)
  return createPortal(
    // biome-ignore lint/a11y/noStaticElementInteractions lint/a11y/useKeyWithClickEvents: Escape closes it too
    <div
      className={styles.dim}
      data-dim
      onMouseDown={(event) => {
        pressed.current = event.target === event.currentTarget
      }}
      onClick={(event) => {
        if (pressed.current && event.target === event.currentTarget) onClose()
      }}
    >
      <div className={styles.dialog} role="dialog" aria-modal aria-label={name}>
        {children}
      </div>
    </div>,
    document.body,
  )
}

/** Escape closes the box, unless what is open in it, like a menu, took the key. */
export function useEscape(onClose: () => void): void {
  const close = useSteady(onClose)
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented) close()
    }
    document.addEventListener('keydown', key)
    return () => document.removeEventListener('keydown', key)
  }, [close])
}
