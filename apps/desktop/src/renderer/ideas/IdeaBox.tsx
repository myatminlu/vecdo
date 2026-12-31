import { ago, type Idea, type Project, RequestError } from '@vecdo/protocol'
import { type ReactNode, useContext, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import iconClose from '../assets/icon-close.svg'
import { leavesKeys, useKeysBack } from '../composer/cursor.ts'
import { changeDraft, readDraft, readIdea, saveDraft, useDraft } from '../composer/drafts.ts'
import { composing } from '../composer/MessageEditor.tsx'
import { Button, Icon } from '../parts/parts.tsx'
import { useSteady } from '../parts/steady.ts'
import { VoiceContext } from '../voice/context.ts'
import { isUndo, UNDO_KEYS } from './AddedNote.tsx'
import { AddTo, Already, FIND_KEYS } from './AddTo.tsx'
import { IdeaFields, useIdeaDraft, useIdeaFocus } from './IdeaEditor.tsx'
import styles from './Ideas.module.css'
import { type AddedTo, type Kept, undoAdded } from './keeping.ts'
import { hasIdea, type IdeaClient, ideaName, NEW_IDEA } from './plan.ts'

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

/** So long the box offers to take back what went to an older idea last. */
const OFFERED_MS = 10 * 60_000

/** What is done with an idea that is open, once what was changed in it is kept. */
export interface IdeaActions {
  onAdd: (idea: Idea) => void
  onStart: (idea: Idea) => void
}

/**
 * The one large box for an idea, as the owner chose on 2026-12-23 (B 1): for a new one, for one that is kept already,
 * and over another app of the computer (`IdeaWindow`). Closing it keeps what is written, however it is closed: nobody
 * loses words with Escape. A new one that is not wanted goes with Discard. Instead of a new one, the words can go to the
 * end of an older one, as the owner asked on 2026-12-29 (`AddTo`).
 */
export function IdeaBox({
  client,
  projects,
  ideas = [],
  idea,
  first = '',
  project = null,
  draftKey = idea ? `idea:${idea.id}` : NEW_IDEA,
  last = null,
  actions,
  onKept,
  onUndone,
  onClose,
  frame: Frame = Dialog,
}: {
  client: IdeaClient
  projects: Project[]
  /** The older ones to which a new one can be added, `null` until they are known. */
  ideas?: Idea[] | null
  /** The one that is open, `null` for a new one. */
  idea: Idea | null
  /** The words that it has now, as a composer has them. */
  first?: string
  /** The project that a new one is about at first. */
  project?: string | null
  /** Where its words stay until they are kept. A window of its own has its own, so that two never write one over. */
  draftKey?: string
  /** What went to an older one last, which an empty box offers to take back for a while. */
  last?: AddedTo | null
  actions?: IdeaActions
  /** Something was kept, new or changed, or added to an older one. */
  onKept?: (kept: Kept) => void
  /** What was `last` is taken back, and its words are in the box again. */
  onUndone?: () => void
  /** `kept`: what became of what was written, when something was. */
  onClose: (kept: Kept | null) => void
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
  // Which version of the idea these words are of, also when they were written before somebody else changed it.
  const [since] = useState(() => (idea ? (readIdea(draftKey).since ?? idea.changedAt) : null))
  const [chosen, setChosen] = useState(() => (idea ? null : (readIdea(draftKey).into ?? null)))
  const older = ideas?.find(({ id }) => id === chosen) ?? null
  /** It was deleted since it was chosen: the words are a new one then. */
  const isGone = chosen !== null && ideas !== null && !older
  const into = isGone ? null : chosen
  const hasWords = written.trim() !== ''
  useEffect(() => {
    if (!hasWords) return
    const { into: _, since: __, ...theirs } = readIdea(draftKey)
    const which = since !== null ? { since } : into ? { into } : {}
    changeDraft(draftKey, { idea: { ...which, ...theirs } })
  }, [draftKey, hasWords, since, into])

  const draft = useIdeaDraft(client, idea, text, write, project, { key: draftKey, since, first, into })
  const box = useRef<HTMLDivElement>(null)
  useIdeaFocus(box)
  const voice = useContext(VoiceContext)
  /** While the user speaks into it, a button only finishes that: they see the words before the box goes with them. */
  const speaks = () => voice?.control.finishIn(box.current) === true

  const changed = idea === null ? hasIdea(text) : text !== first || draft.projectId !== idea.projectId
  /** Keeps what was written, when something was. `null`: it could not be kept, and the box stays and says why. */
  const kept = async (): Promise<{ idea: Idea | null; saved: Kept | null } | null> => {
    // A kept idea whose words were all taken out stays as it was: Delete in its menu takes it away.
    if (!changed || !hasIdea(text)) {
      saveDraft(draftKey, '')
      return { idea, saved: null }
    }
    const saved = await draft.save()
    if (!saved) return null
    // Not what was written in another box meanwhile, like over the other apps while the engine is slow.
    if (readDraft(draftKey) === saved.text) saveDraft(draftKey, '')
    onKept?.(saved)
    return { idea: saved.idea, saved }
  }
  /** Another box took its place meanwhile, and that one stays. */
  const gone = useRef(false)
  useEffect(() => {
    gone.current = false
    return () => {
      gone.current = true
    }
  }, [])
  const close = useSteady(async () => {
    if (draft.busy || speaks()) return
    const now = await kept()
    if (now && !gone.current) onClose(now.saved)
  })
  const then = async (act: (idea: Idea) => void) => {
    if (speaks()) return
    const now = await kept()
    if (!now?.idea) return
    onClose(now.saved)
    act(now.idea)
  }

  const isFresh = !idea && !into && !touched && !hasIdea(text)
  /** The engine does not take it back any more, like after somebody wrote on in it. */
  const [stays, setStays] = useState(false)
  const offered = last && isFresh && !stays && Date.now() - last.at < OFFERED_MS ? last : null
  const undo = useSteady(async () => {
    if (!offered) return
    setChosen(offered.idea.id)
    try {
      await undoAdded(client, draftKey, offered)
      onUndone?.()
    } catch (error) {
      setChosen(readIdea(draftKey).into ?? null)
      setStays(error instanceof RequestError)
      draft.setProblem(messageOf(error))
    }
  })
  const offers = offered !== null
  useEffect(() => {
    if (!offers) return
    // Before the composer, which has nothing to take back while nothing was written. The search of a menu has words of
    // its own.
    const key = (event: KeyboardEvent) => {
      if (!isUndo(event) || event.target instanceof HTMLInputElement) return
      event.preventDefault()
      event.stopPropagation()
      void undo()
    }
    document.addEventListener('keydown', key, true)
    return () => document.removeEventListener('keydown', key, true)
  }, [offers, undo])

  return (
    <Frame name={idea ? 'Idea' : 'Keep an idea'} onClose={() => void close()}>
      <div ref={box} className={styles.box}>
        <div className={styles.boxHead} {...leavesKeys}>
          {idea ? (
            <h2 className={styles.dialogTitle}>Idea</h2>
          ) : (
            <AddTo ideas={ideas} projects={projects} into={into} onChoose={setChosen} />
          )}
          {offered ? (
            <span className={styles.offered}>
              <span className={styles.boxAbout}>Added to “{ideaName(offered.idea)}”</span>
              <button type="button" className={styles.noteButton} title={UNDO_KEYS} onClick={() => void undo()}>
                Undo
              </button>
            </span>
          ) : (
            <span className={styles.boxAbout}>
              {idea ? `${ago(idea.createdAt)} · ` : ''}
              {draft.busy
                ? 'Keeping it…'
                : isGone
                  ? 'That idea was deleted, so this is a new one'
                  : into
                    ? 'Added when you close it'
                    : 'Kept when you close it'}
              {isFresh && ideas && ideas.length > 0 ? ` · ${FIND_KEYS} adds it to an older idea` : ''}
            </span>
          )}
          <button
            type="button"
            className={styles.more}
            aria-label={into ? 'Close and add it' : 'Close and keep it'}
            onClick={() => void close()}
          >
            <Icon src={iconClose} />
          </button>
        </div>
        {older && <Already idea={older} client={client} />}
        <IdeaFields
          large
          adds={into !== null}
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
                  disabled={draft.busy}
                  onClick={() => {
                    if (speaks()) return
                    saveDraft(draftKey, '')
                    onClose(null)
                  }}
                >
                  Discard
                </Button>
              )}
              <Button disabled={draft.busy || !hasIdea(text)} onClick={() => void close()}>
                {idea ? 'Done' : into ? 'Add' : 'Keep'}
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
  useKeysBack()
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

/**
 * Escape closes the box, unless what is open in it, like a menu, took the key, or it only ends a word. Held down a little
 * longer, it is still the one that closed the menu.
 */
export function useEscape(onClose: () => void): void {
  const close = useSteady(onClose)
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.repeat && !event.defaultPrevented && !composing(event)) close()
    }
    document.addEventListener('keydown', key)
    return () => document.removeEventListener('keydown', key)
  }, [close])
}
