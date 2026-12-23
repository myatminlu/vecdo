import type { Idea } from '@vecdo/protocol'
import { useContext, useEffect, useMemo, useRef, useState } from 'react'
import iconChevronDown from '../assets/icon-chevron-down.svg'
import iconIdea from '../assets/icon-idea.svg'
import { Composer } from '../composer/Composer.tsx'
import { Menu } from '../parts/Menu.tsx'
import { Button, Icon, projectIcon } from '../parts/parts.tsx'
import type { EngineData, EngineState } from '../state/engine-state.ts'
import { VoiceContext } from '../voice/context.ts'
import styles from './Ideas.module.css'
import { hasIdea, NEW_IDEA, savedIdea } from './plan.ts'

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

/** Words, files, pictures and folders as in a message, with the project they are about, that are kept and not sent. */
export function IdeaEditor({
  state,
  data,
  idea,
  text,
  onText,
  project: first,
  focus = false,
  onKept,
  onCancel,
}: {
  state: EngineState
  data: EngineData
  /** The one that is changed, `null` for a new one. */
  idea: Idea | null
  text: string
  onText: (text: string) => void
  /** The project that a new one is about at first. */
  project: string | null
  focus?: boolean
  onKept: () => void
  onCancel?: () => void
}) {
  const { client } = state
  const voice = useContext(VoiceContext)
  const box = useRef<HTMLDivElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  const [projectId, setProjectId] = useState(idea ? idea.projectId : first)
  const [choosing, setChoosing] = useState(false)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  /** Made once for each new idea, so that pressing twice keeps it once. */
  const id = useRef(idea?.id ?? crypto.randomUUID())
  const chips = useMemo(
    () => ({
      describe: (path: string) => client.request('folder.describe', { path }),
      readSent: (file: string) => client.request('attachment.read', { id: file }),
      onProblem: setProblem,
    }),
    [client],
  )
  useEffect(() => {
    if (focus) box.current?.querySelector<HTMLElement>('[data-composer]')?.focus()
  }, [focus])

  const keep = async () => {
    if (voice?.control.finishIn(box.current)) return
    const params = savedIdea(id.current, text, projectId)
    if (!params || busy) return
    setBusy(true)
    setProblem(null)
    try {
      await client.request('idea.save', params)
      id.current = idea?.id ?? crypto.randomUUID()
      onText('')
      onKept()
    } catch (error) {
      setProblem(messageOf(error))
    } finally {
      setBusy(false)
    }
  }

  const project = data.projects.find((each) => each.id === projectId)
  const rows = [...data.projects].sort((a, b) => (b.usedAt ?? 0) - (a.usedAt ?? 0))
  return (
    <div ref={box} className={styles.editor}>
      <Composer
        text={text}
        onText={onText}
        draftKey={idea ? undefined : NEW_IDEA}
        placeholder="An idea, feedback for later, a picture…"
        account={null}
        model={null}
        left={null}
        onSend={() => void keep()}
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
            {onCancel && (
              <Button look="ghost" onClick={onCancel}>
                Cancel
              </Button>
            )}
            <Button disabled={busy || !hasIdea(text)} onClick={() => void keep()}>
              {idea ? 'Save' : 'Keep'}
            </Button>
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
      {problem && <p className={styles.problem}>{problem}</p>}
    </div>
  )
}
