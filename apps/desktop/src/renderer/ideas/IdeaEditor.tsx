import type { EngineClient } from '@vecdo/client'
import type { Idea, Project } from '@vecdo/protocol'
import { type ReactNode, type RefObject, useContext, useEffect, useMemo, useRef, useState } from 'react'
import iconChevronDown from '../assets/icon-chevron-down.svg'
import iconIdea from '../assets/icon-idea.svg'
import { Composer } from '../composer/Composer.tsx'
import { selectEnd } from '../composer/editor.ts'
import { Menu } from '../parts/Menu.tsx'
import { Button, Icon, projectIcon } from '../parts/parts.tsx'
import { VoiceContext } from '../voice/context.ts'
import styles from './Ideas.module.css'
import { hasIdea, NEW_IDEA, savedIdea } from './plan.ts'

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

/** What an idea needs of the engine: the box over the other apps connects only once it asks for something. */
export type IdeaClient = Pick<EngineClient, 'request'>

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
   * Keeps what is written, and gives it. `null` when nothing went: there is nothing in it, it is on its way already, or
   * it failed, which `problem` says.
   */
  save: () => Promise<Idea | null>
}

/** `idea`: the one that is changed, `null` for a new one, which is about `project` at first. */
export function useIdeaDraft(
  client: IdeaClient,
  idea: Idea | null,
  text: string,
  onText: (text: string) => void,
  project: string | null,
): IdeaDraft {
  const [projectId, setProjectId] = useState(idea ? idea.projectId : project)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  /** Made once for each new idea, so that pressing twice keeps it once. */
  const id = useRef(idea?.id ?? crypto.randomUUID())
  const saving = useRef(false)
  const save = async () => {
    const params = savedIdea(id.current, text, projectId)
    if (!params || saving.current) return null
    saving.current = true
    setBusy(true)
    setProblem(null)
    try {
      const kept = await client.request('idea.save', params)
      id.current = idea?.id ?? crypto.randomUUID()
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
        placeholder="An idea, feedback for later, a picture…"
        account={null}
        model={null}
        left={null}
        onSend={onEnter}
        sending={busy}
        sendless
        chips={chips}
        instead={
          <>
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
  const draft = useIdeaDraft(client, null, text, onText, null)
  const voice = useContext(VoiceContext)
  const box = useRef<HTMLDivElement>(null)
  const keep = async () => {
    // While the user speaks it only finishes that: they see the words before they are kept.
    if (voice?.control.finishIn(box.current)) return
    if (await draft.save()) onText('')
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
