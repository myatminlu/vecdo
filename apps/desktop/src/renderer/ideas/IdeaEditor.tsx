import type { Idea, Project } from '@vecdo/protocol'
import { type ReactNode, type RefObject, useContext, useEffect, useMemo, useRef, useState } from 'react'
import iconChevronDown from '../assets/icon-chevron-down.svg'
import iconClose from '../assets/icon-close.svg'
import iconIdea from '../assets/icon-idea.svg'
import { Composer } from '../composer/Composer.tsx'
import {
  changeDraft,
  type DraftIdea,
  idOfWords,
  isShown,
  noteIdea,
  readDraft,
  readIdea,
  saveDraft,
  useInto,
} from '../composer/drafts.ts'
import { selectEnd } from '../composer/editor.ts'
import { Menu } from '../parts/Menu.tsx'
import { Button, Icon, projectIcon } from '../parts/parts.tsx'
import { VoiceContext } from '../voice/context.ts'
import styles from './Ideas.module.css'
import { type AddedTo, asItsOwn, atTheEnd, type Keep, type Kept, keepIdea } from './keeping.ts'
import { hasIdea, type IdeaClient, ideaName, NEW_IDEA } from './plan.ts'

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

/** An idea while it is written: the project it is about, and what keeps it. */
export interface IdeaDraft {
  client: IdeaClient
  text: string
  onText: (text: string) => void
  projectId: string | null
  setProjectId: (id: string | null) => void
  busy: boolean
  problem: string | null
  setProblem: (problem: string | null) => void
  /**
   * Keeps what is written, which leaves the draft then, and says what became of it. `null` when nothing went: there is
   * nothing in it, it is on its way already, or it failed, which `problem` says. Files that are still read go along.
   */
  save: () => Promise<Kept | null>
  /** Files are read for it, and whether they come. */
  onReading: (done: Promise<boolean>) => void
  isReading: () => boolean
  /** The box is not on the screen any more: another one took its place meanwhile. */
  isGone: () => boolean
}

/**
 * `idea`: the one that is changed, `null` for a new one, which is about `project` at first. `key`: where its words stay
 * until they are kept. `first`: the words that the idea has now. `into`: an older one, to whose end a new one goes.
 */
export function useIdeaDraft(
  client: IdeaClient,
  idea: Idea | null,
  text: string,
  onText: (text: string) => void,
  project: string | null,
  { key, first = '', into = null }: { key: string; first?: string; into?: string | null },
): IdeaDraft {
  const [projectId, setProjectId] = useState(idea ? idea.projectId : project)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const saving = useRef(false)
  /** As what the words are kept, and what keeps them as an idea of their own, until they are. */
  const own = useRef<{ id: string; keep: Keep } | null>(null)
  /** The newest words, also before they are drawn. */
  const words = useRef(text)
  words.current = text
  const newest = () => words.current
  /** What is still read, like a picture that was pasted right before Return. */
  const reading = useRef<Promise<void> | null>(null)
  /** Something could not be read since the words were to be kept. The box says it, and stays. */
  const missed = useRef(false)
  const onReading = (done: Promise<boolean>) => {
    const all = Promise.all([reading.current, done]).then(([, came]) => {
      if (!came) missed.current = true
    })
    const ends = () => {
      if (reading.current === all) reading.current = null
    }
    reading.current = all
    all.then(ends, ends)
  }
  /** The connection of now: the window has another one once the engine was away and is back. */
  const line = useRef(client)
  line.current = client
  const engine: IdeaClient = { request: (method, params) => line.current.request(method, params) }
  const gone = useRef(false)
  useEffect(() => {
    gone.current = false
    return () => {
      gone.current = true
    }
  }, [])
  /** Another box has the words by now, and goes on with them. */
  const isElsewhere = () => gone.current && isShown(key)
  const note = (known: DraftIdea) => {
    if (own.current && known.id) own.current.id = known.id
    noteIdea(key, known)
  }
  const save = async () => {
    if (saving.current || !(hasIdea(newest()) || reading.current)) return null
    saving.current = true
    missed.current = false
    setBusy(true)
    setProblem(null)
    try {
      if (reading.current) {
        await reading.current
        if (missed.current || !hasIdea(newest())) return null
      }
      // A kept one has an id of its own already: this is what may have to stand beside it.
      const id = idea && own.current ? own.current.id : idOfWords(key, own.current?.id ?? null)
      if (own.current?.id !== id) {
        const before = readIdea(key)
        // What is known of a new one is of these words only when they go on from what was sent of it.
        const { since, sent }: DraftIdea = idea || before.id === id ? before : {}
        const began = {
          ...{ id: idea?.id ?? id, since: since ?? idea?.changedAt ?? 0 },
          unheard: sent === undefined ? null : { text: sent, projectId: idea ? idea.projectId : projectId },
          kept: idea && { read: first, other: id },
        }
        own.current = { id, keep: asItsOwn(engine, began, note) }
      }
      const keep = into ? atTheEnd(engine, id, into, note) : own.current.keep
      const andWhatComes = async (text: string) => {
        const kept = await keep(text, projectId)
        await reading.current
        return kept
      }
      const kept = await keepIdea(newest, andWhatComes, isElsewhere)
      // The words are kept already: when they go again, as the same, that changes nothing.
      if (missed.current) return null
      own.current = null
      // Not what was written in another box meanwhile, like over the other apps while the engine is slow.
      if (kept && readDraft(key) === kept.text && !isElsewhere()) saveDraft(key, '')
      return kept
    } catch (error) {
      setProblem(messageOf(error))
      return null
    } finally {
      saving.current = false
      setBusy(false)
    }
  }
  return {
    ...{ client, text, projectId, setProjectId, busy, problem, setProblem, save, onReading },
    onText: (now) => {
      words.current = now
      onText(now)
    },
    isReading: () => reading.current !== null,
    isGone: () => gone.current,
  }
}

/** Words, files, pictures and folders as in a message, with the project they are about, and what is done with them. */
export function IdeaFields({
  draft: { client, text, onText, projectId, setProjectId, busy, problem, setProblem, onReading },
  projects,
  draftKey,
  box,
  onEnter,
  buttons,
  large = false,
  adds = false,
  to = null,
}: {
  draft: IdeaDraft
  projects: Project[]
  /**
   * Where what the user says arrives when the box is gone meanwhile. Not for an idea that is kept already: until it is
   * changed its draft is empty, and with only those words in it they would take the place of the idea.
   */
  draftKey?: string | undefined
  /** All of it, for what asks whether the user still speaks into it. */
  box?: RefObject<HTMLDivElement | null>
  onEnter: () => void
  buttons: ReactNode
  /** As much room as the box has, for long words. */
  large?: boolean
  /** They go to the end of an older idea, which has its project already. */
  adds?: boolean
  /** Which one, where nothing else says it. */
  to?: ReactNode
}) {
  const button = useRef<HTMLButtonElement>(null)
  const [choosing, setChoosing] = useState(false)
  const chips = useMemo(
    () => ({
      describe: (path: string) => client.request('folder.describe', { path }),
      readSent: (file: string) => client.request('attachment.read', { id: file }),
      onProblem: setProblem,
    }),
    [client, setProblem],
  )
  const project = projects.find((each) => each.id === projectId)
  const rows = [...projects].sort((a, b) => (b.usedAt ?? 0) - (a.usedAt ?? 0))
  return (
    <div ref={box} data-keeps className={large ? styles.editorLarge : styles.editor}>
      <Composer
        text={text}
        onText={onText}
        draftKey={draftKey}
        placeholder={adds ? 'What to add to it: words, a picture, a file…' : 'An idea, feedback for later, a picture…'}
        account={null}
        model={null}
        left={null}
        onSend={onEnter}
        sending={busy}
        sendless
        onReading={onReading}
        chips={chips}
        instead={
          <>
            {!adds && (
              <button
                ref={button}
                type="button"
                className={styles.project}
                disabled={busy}
                aria-haspopup="menu"
                aria-expanded={choosing}
                onClick={() => setChoosing(!choosing)}
              >
                <Icon src={project ? projectIcon(project) : iconIdea} size={14} />
                <span className={styles.projectName}>{project?.name ?? 'Any project'}</span>
                <Icon src={iconChevronDown} size={12} />
              </button>
            )}
            {to}
            {buttons}
          </>
        }
      />
      {choosing && (
        <Menu
          anchor={button}
          width={260}
          search="Search projects"
          sections={[
            {
              key: 'none',
              searched: false,
              rows: [
                {
                  ...{ key: 'none', icon: iconIdea, name: 'Any project', selected: projectId === null },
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
              rows: rows.map((each) => ({
                ...{ key: each.id, icon: projectIcon(each), name: each.name, selected: each.id === projectId },
                onPick: () => {
                  setProjectId(each.id)
                  setChoosing(false)
                },
              })),
            },
          ]}
          onClose={() => setChoosing(false)}
        />
      )}
      {problem && (
        <p className={styles.problem} role="alert">
          {problem}
        </p>
      )}
    </div>
  )
}

/**
 * The field of the page Ideas for a new one. The words that the box has for an older one stand here too, like after the
 * app ended, and go there, unless the user makes them a new one.
 */
export function IdeaEditor({
  client,
  projects,
  ideas,
  text,
  onText,
  onAdded,
}: {
  client: IdeaClient
  projects: Project[]
  ideas: Idea[]
  text: string
  onText: (text: string) => void
  /** They went to the end of an older one. */
  onAdded: (added: AddedTo) => void
}) {
  const into = useInto(NEW_IDEA)
  // One that was deleted meanwhile gets no words: they are a new one then, as in the box.
  const older = ideas.find(({ id }) => id === into)
  const draft = useIdeaDraft(client, null, text, onText, null, { key: NEW_IDEA, into: older?.id ?? null })
  const voice = useContext(VoiceContext)
  const box = useRef<HTMLDivElement>(null)
  const keep = async () => {
    // While the user speaks it only finishes that: they see the words before they are kept.
    if (voice?.control.finishIn(box.current)) return
    const kept = await draft.save()
    if (kept?.added) onAdded(kept.added)
  }
  return (
    <IdeaFields
      box={box}
      draftKey={NEW_IDEA}
      draft={draft}
      projects={projects}
      adds={older !== undefined}
      to={
        older && (
          <span className={styles.to}>
            <span className={styles.chosen}>Add to “{ideaName(older)}”</span>
            <button
              type="button"
              className={styles.more}
              disabled={draft.busy}
              aria-label="Keep it as a new idea instead"
              title="Keep it as a new idea instead"
              onClick={() => {
                const { into: _, ...theirs } = readIdea(NEW_IDEA)
                changeDraft(NEW_IDEA, { idea: theirs })
              }}
            >
              <Icon src={iconClose} size={12} />
            </button>
          </span>
        )
      }
      onEnter={() => void keep()}
      buttons={
        <Button disabled={draft.busy || !hasIdea(text)} onClick={() => void keep()}>
          {older ? 'Add' : 'Keep'}
        </Button>
      }
    />
  )
}

/** Once the box is drawn, its cursor is after the words that it has. */
export function useIdeaFocus(box: { current: HTMLElement | null }): void {
  // biome-ignore lint/correctness/useExhaustiveDependencies: once, when the box comes
  useEffect(() => {
    const words = box.current?.querySelector<HTMLElement>('[data-composer]')
    if (!words) return
    words.focus()
    selectEnd(words)
  }, [])
}
