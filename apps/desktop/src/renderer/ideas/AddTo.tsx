import { ago, type Idea, type Project } from '@vecdo/protocol'
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import iconChevronDown from '../assets/icon-chevron-down.svg'
import iconIdea from '../assets/icon-idea.svg'
import { bridge } from '../engine.ts'
import { Menu, type MenuRow } from '../parts/Menu.tsx'
import { Icon, projectIcon } from '../parts/parts.tsx'
import { Viewer } from '../parts/Viewer.tsx'
import { keysOf } from '../shell/shortcuts.ts'
import { ChipWords } from '../task/ChipWords.tsx'
import styles from './Ideas.module.css'
import { type IdeaClient, ideaName, ideasOf } from './plan.ts'

const mac = (bridge?.platform ?? 'darwin') === 'darwin'

/** The keys that choose an older idea, as this computer writes them. */
export const FIND_KEYS = keysOf('⌘F', mac)

/** By the place of the key too, for a keyboard that writes another script, like Burmese. */
export function isFind(event: Pick<KeyboardEvent, 'key' | 'code' | Held>, onMac = mac): boolean {
  const command = onMac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey
  return command && !event.shiftKey && !event.altKey && (event.key.toLowerCase() === 'f' || event.code === 'KeyF')
}
type Held = 'metaKey' | 'ctrlKey' | 'shiftKey' | 'altKey'

/**
 * The title of the box for a new idea, as the owner asked on 2026-12-29: what is written can also go to the end of an
 * older one, which is found and chosen here, with the keys alone. Until somebody does that, it is a new one as always.
 */
export function AddTo({
  ideas,
  projects,
  into,
  busy,
  onChoose,
}: {
  /** `null` until they are known. */
  ideas: Idea[] | null
  projects: Project[]
  /** The older one that the words go to, by its id, `null` for a new one. */
  into: string | null
  /** They are on their way there, so it is too late for another one. */
  busy: boolean
  onChoose: (id: string | null) => void
}) {
  const button = useRef<HTMLButtonElement>(null)
  const [choosing, setChoosing] = useState(false)
  const close = useCallback(() => setChoosing(false), [])
  /** There is no older one, which is known only once the ideas are: until then the keys open the menu, which waits. */
  const isAlone = ideas?.length === 0 && into === null
  if (isAlone && choosing) setChoosing(false)
  useEffect(() => {
    if (isAlone) return
    const key = (event: KeyboardEvent) => {
      if (!isFind(event)) return
      event.preventDefault()
      // Held down, it is one press.
      if (!event.repeat && !busy) setChoosing((open) => !open)
    }
    document.addEventListener('keydown', key)
    return () => document.removeEventListener('keydown', key)
  }, [isAlone, busy])
  if (isAlone) return <h2 className={styles.dialogTitle}>New idea</h2>

  const older = ideas?.find(({ id }) => id === into)
  const { open, used } = ideasOf((ideas ?? []).toSorted((a, b) => b.changedAt - a.changedAt))
  const row = (idea: Idea): MenuRow => {
    const project = projects.find(({ id }) => id === idea.projectId)
    const files = idea.attachments.length + idea.folders.length
    return {
      ...{ key: idea.id, icon: project ? projectIcon(project) : iconIdea, name: ideaName(idea) },
      under: [project?.name, ago(idea.changedAt), files > 0 && `${files} ${files === 1 ? 'file' : 'files'}`]
        .filter(Boolean)
        .join(' · '),
      finds: `${idea.text}\n${project?.name ?? ''}`,
      selected: idea.id === into,
      onPick: () => onChoose(idea.id),
    }
  }
  return (
    <h2 className={styles.target}>
      <button
        ref={button}
        type="button"
        className={styles.choose}
        disabled={busy}
        aria-haspopup="menu"
        aria-expanded={choosing}
        title={older ? ideaName(older) : `Add it to the end of an older idea (${FIND_KEYS})`}
        data-shortcut="⌘F"
        onClick={() => setChoosing(!choosing)}
      >
        <span className={styles.chosen}>
          {older ? `Add to “${ideaName(older)}”` : into ? 'Add to an older idea' : 'New idea'}
        </span>
        <Icon src={iconChevronDown} size={12} />
      </button>
      {choosing && (
        <Menu
          anchor={button}
          width={420}
          search="Search ideas"
          sections={[
            ...(into
              ? [
                  {
                    ...{ key: 'new', searched: false },
                    rows: [{ key: 'new', icon: iconIdea, name: 'New idea', onPick: () => onChoose(null) }],
                  },
                ]
              : []),
            {
              ...{ key: 'open', heading: 'Add to the end of', searched: true, rows: open.map(row) },
              ...(ideas ? {} : { note: 'Looking for your ideas…' }),
            },
            { key: 'used', heading: 'Used', searched: true, rows: used.map(row) },
          ]}
          onClose={close}
        />
      )}
    </h2>
  )
}

/** What the older idea says already, with its end in sight, because what is written goes there. */
export function Already({ idea, client }: { idea: Idea; client: IdeaClient }) {
  const box = useRef<HTMLElement>(null)
  const [viewing, setViewing] = useState<number | null>(null)
  const read = useCallback((id: string) => client.request('attachment.read', { id }), [client])
  // biome-ignore lint/correctness/useExhaustiveDependencies: each time that another one is chosen
  useLayoutEffect(() => {
    if (box.current) box.current.scrollTop = box.current.scrollHeight
  }, [idea.id])
  return (
    <section ref={box} className={styles.already} aria-label="What this idea says now">
      <ChipWords
        {...{ text: idea.text, chips: idea.chips, attachments: idea.attachments, folders: idea.folders, read }}
        onView={(id) => setViewing(idea.attachments.findIndex((file) => file.id === id))}
      />
      {viewing !== null && (
        <Viewer
          files={idea.attachments}
          start={Math.max(0, viewing)}
          read={read}
          originOf={() => null}
          onClose={() => setViewing(null)}
        />
      )}
    </section>
  )
}
