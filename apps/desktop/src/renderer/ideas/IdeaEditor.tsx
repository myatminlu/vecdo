import type { Idea, Project } from '@vecdo/protocol'
import { type ReactNode, type RefObject, useContext, useEffect, useMemo, useRef, useState } from 'react'
import iconChevronDown from '../assets/icon-chevron-down.svg'
import iconIdea from '../assets/icon-idea.svg'
import { Composer } from '../composer/Composer.tsx'
import { idOfWords, noteSent, readDraft, readIdea } from '../composer/drafts.ts'
import { selectEnd } from '../composer/editor.ts'
import { Menu } from '../parts/Menu.tsx'
import { Button, Icon, projectIcon } from '../parts/parts.tsx'
import { useSteady } from '../parts/steady.ts'
import { VoiceContext } from '../voice/context.ts'
import styles from './Ideas.module.css'
import { asItsOwn, atTheEnd, type Keep, type Kept, keepIdea } from './keeping.ts'
import { hasIdea, type IdeaClient, NEW_IDEA } from './plan.ts'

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
   * Keeps what is written, and says what became of it. `null` when nothing went: there is nothing in it, it is on its
   * way already, or it failed, which `problem` says.
   */
  save: () => Promise<Kept | null>
}

/**
 * `idea`: the one that is changed, `null` for a new one, which is about `project` at first. `key`: where its words stay
 * until they are kept. `since`: when the idea was changed last as its words were read, and `first`: these. `into`: an
 * older one, to whose end a new one goes.
 */
export function useIdeaDraft(
  client: IdeaClient,
  idea: Idea | null,
  text: string,
  onText: (text: string) => void,
  project: string | null,
  {
    key,
    since = null,
    first = '',
    into = null,
  }: { key: string; since?: number | null; first?: string; into?: string | null },
): IdeaDraft {
  const [projectId, setProjectId] = useState(idea ? idea.projectId : project)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const saving = useRef(false)
  /** As what the words are kept, and what keeps them as an idea of their own, until they are. */
  const own = useRef<{ id: string; keep: Keep } | null>(null)
  const newest = useSteady(() => text)
  const save = async () => {
    if (!hasIdea(text) || saving.current) return null
    saving.current = true
    setBusy(true)
    setProblem(null)
    try {
      const { sent } = readIdea(key)
      // A kept one has an id of its own already: this is what may have to stand beside it.
      const id = idea && own.current ? own.current.id : idOfWords(key, own.current?.id ?? null)
      if (own.current?.id !== id) {
        const unheard = sent === undefined ? null : { text: sent, projectId: idea?.projectId ?? null }
        const of = idea && { id: idea.id, since: since ?? idea.changedAt, read: first, unheard }
        own.current = { id, keep: asItsOwn(client, id, of) }
      }
      const keep = into ? atTheEnd(client, id, into) : own.current.keep
      const kept = await keepIdea(newest, (words) => {
        noteSent(key, id, words)
        return keep(words, projectId)
      })
      own.current = null
      return kept
    } catch (error) {
      setProblem(messageOf(error))
      return null
    } finally {
      saving.current = false
      setBusy(false)
    }
  }
  return { client, text, onText, projectId, setProjectId, busy, problem, setProblem, save }
}

/** Words, files, pictures and folders as in a message, with the project they are about, and what is done with them. */
export function IdeaFields({
  draft: { client, text, onText, projectId, setProjectId, busy, problem, setProblem },
  projects,
  draftKey,
  box,
  onEnter,
  buttons,
  large = false,
  adds = false,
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
    <div ref={box} className={large ? styles.editorLarge : styles.editor}>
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
        chips={chips}
        instead={
          <>
            {!adds && (
              <button
                ref={button}
                type="button"
                className={styles.project}
                aria-haspopup="menu"
                aria-expanded={choosing}
                onClick={() => setChoosing(!choosing)}
              >
                <Icon src={project ? projectIcon(project) : iconIdea} size={14} />
                <span className={styles.projectName}>{project?.name ?? 'Any project'}</span>
                <Icon src={iconChevronDown} size={12} />
              </button>
            )}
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

/** The field of the page Ideas for a new one. */
export function IdeaEditor({
  client,
  projects,
  text,
  onText,
}: {
  client: IdeaClient
  projects: Project[]
  text: string
  onText: (text: string) => void
}) {
  const draft = useIdeaDraft(client, null, text, onText, null, { key: NEW_IDEA })
  const voice = useContext(VoiceContext)
  const box = useRef<HTMLDivElement>(null)
  const keep = async () => {
    // While the user speaks it only finishes that: they see the words before they are kept.
    if (voice?.control.finishIn(box.current)) return
    const kept = await draft.save()
    // Not what was written in the box over this page meanwhile.
    if (kept && readDraft(NEW_IDEA) === kept.text) onText('')
  }
  return (
    <IdeaFields
      box={box}
      draftKey={NEW_IDEA}
      draft={draft}
      projects={projects}
      onEnter={() => void keep()}
      buttons={
        <Button disabled={draft.busy || !hasIdea(text)} onClick={() => void keep()}>
          Keep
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
