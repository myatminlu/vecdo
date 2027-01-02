import { ago, type Idea } from '@vecdo/protocol'
import { useMemo, useRef, useState } from 'react'
import iconChevronRight from '../assets/icon-chevron-right-12.svg'
import iconMore from '../assets/icon-more.svg'
import iconRestore from '../assets/icon-restore.svg'
import iconEdit from '../assets/icon-square-pen.svg'
import iconTrash from '../assets/icon-trash.svg'
import { readDraft, saveDraft, useDraft } from '../composer/drafts.ts'
import { pathOfFile } from '../engine.ts'
import { Confirm } from '../parts/Confirm.tsx'
import { Menu } from '../parts/Menu.tsx'
import { Button, Icon } from '../parts/parts.tsx'
import { usePicture } from '../parts/picture.ts'
import { useRowMenu } from '../parts/useRowMenu.tsx'
import { Viewer } from '../parts/Viewer.tsx'
import { kindOfFile } from '../parts/viewer.ts'
import { isAway, isHidden } from '../shell/hiding.ts'
import type { Task } from '../shell/plan.ts'
import type { EngineData, EngineState } from '../state/engine-state.ts'
import { ChipWords } from '../task/ChipWords.tsx'
import { IdeaBox } from './IdeaBox.tsx'
import { IdeaEditor } from './IdeaEditor.tsx'
import styles from './Ideas.module.css'
import type { AddedTo } from './keeping.ts'
import { after, canDrop, composerOf, droppedOf, ideasOf, NEW_IDEA, opensCard, textOfDropped } from './plan.ts'

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

/** Said when somebody else changed an idea while the user did, like in another window. */
const BESIDE =
  'This idea was changed somewhere else while you wrote. Both are here now: what you wrote is an idea of its own.'

/**
 * Ideas: cards that the user keeps for later, like feedback to send once an agent is done, as the owner chose on
 * 2026-12-17. A card goes into a new task or into the chat of one, where it can still be changed before it is sent, and
 * is then under Used until it is deleted.
 */
export function IdeasPage({
  state,
  data,
  tasks,
  onStart,
  onOpenTask,
  onAdded,
}: {
  state: EngineState
  data: EngineData
  tasks: Task[]
  /** Opens a new conversation, whose composer has the idea. */
  onStart: (projectId: string | null) => void
  onOpenTask: (workspaceId: string) => void
  /** Words of its field went to the end of an older idea, which the window says, with Undo. */
  onAdded: (added: AddedTo) => void
}) {
  const { client } = state
  const [text, setText] = useDraft(NEW_IDEA)
  const [editing, setEditing] = useState<{ idea: Idea; text: string } | null>(null)
  const [adding, setAdding] = useState<Idea | null>(null)
  const addAnchor = useRef<HTMLElement | null>(null)
  const [removing, setRemoving] = useState<Idea | null>(null)
  const [showUsed, setShowUsed] = useState(false)
  const [viewing, setViewing] = useState<{ idea: Idea; start: number } | null>(null)
  const [dropping, setDropping] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const rowMenu = useRowMenu(200)
  const { open, used } = ideasOf(data.ideas)
  const reads = useMemo(
    () => ({
      describe: (path: string) => client.request('folder.describe', { path }),
      readSent: (id: string) => client.request('attachment.read', { id }),
      pathOf: pathOfFile,
    }),
    [client],
  )
  const act = (work: Promise<unknown>) =>
    work.then(
      () => setProblem(null),
      (error: unknown) => setProblem(messageOf(error)),
    )

  /** The ideas that are on their way into a composer: one whose button is pressed twice is there once. */
  const going = useRef(new Set<string>())
  /** Puts an idea into a composer, after what it has already, and marks it used. */
  const use = async (idea: Idea, draft: string, then: () => void) => {
    if (going.current.has(idea.id)) return
    going.current.add(idea.id)
    try {
      const words = await composerOf(idea, reads, true)
      saveDraft(draft, after(readDraft(draft), words))
      await client.request('idea.use', { id: idea.id, used: true })
    } finally {
      going.current.delete(idea.id)
    }
    then()
  }
  const edit = async (idea: Idea) => setEditing({ idea, text: await composerOf(idea, reads, false) })
  /** As it is now: somebody may have added to it since it was opened, or since a task was looked for. */
  const newest = (idea: Idea) => data.ideas.find(({ id }) => id === idea.id) ?? idea

  const card = (idea: Idea) => {
    return (
      <IdeaCard
        key={idea.id}
        idea={idea}
        onOpen={() => void act(edit(idea))}
        project={data.projects.find(({ id }) => id === idea.projectId)?.name ?? null}
        read={reads.readSent}
        onView={(id) =>
          setViewing({
            idea,
            start: Math.max(
              0,
              idea.attachments.findIndex((file) => file.id === id),
            ),
          })
        }
        onStart={() => void act(use(idea, 'new', () => onStart(idea.projectId)))}
        onAdd={(anchor) => {
          addAnchor.current = anchor
          setAdding(idea)
        }}
        onMore={(anchor) =>
          rowMenu.open(
            idea.id,
            [
              { key: 'edit', icon: iconEdit, name: 'Edit', onPick: () => void act(edit(idea)) },
              ...(idea.usedAt === null
                ? []
                : [
                    {
                      ...{ key: 'back', icon: iconRestore, name: 'Keep for later again' },
                      onPick: () => void act(client.request('idea.use', { id: idea.id, used: false })),
                    },
                  ]),
              { key: 'delete', icon: iconTrash, name: 'Delete', danger: true, onPick: () => setRemoving(idea) },
            ],
            anchor,
          )
        }
      />
    )
  }

  const chats = tasks
    .filter(({ workspace }) => workspace.archivedAt === null)
    // Those that the user hid are last: they are no less a place for an idea, and only not in the way.
    .toSorted((a, b) => Number(isAway(a)) - Number(isAway(b)) || b.chat.updatedAt - a.chat.updatedAt)
  return (
    <section
      className={dropping ? styles.pageDropping : styles.page}
      aria-label="Ideas"
      onDragOver={(event) => {
        if (!canDrop(event.dataTransfer.types)) return
        event.preventDefault()
        setDropping(true)
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDropping(false)
      }}
      onDrop={(event) => {
        setDropping(false)
        // The composer takes what is dropped on it.
        if (event.defaultPrevented) return
        event.preventDefault()
        const dropped = droppedOf(event.dataTransfer, pathOfFile)
        void act(
          textOfDropped(dropped, reads, readDraft(NEW_IDEA)).then(({ text: words, problem: wrong }) => {
            if (words) saveDraft(NEW_IDEA, after(readDraft(NEW_IDEA), words))
            if (wrong) throw new Error(wrong)
          }),
        )
      }}
    >
      <div className={styles.content}>
        <h1 className={styles.title}>Ideas</h1>
        <p className={styles.intro}>
          What you want to say later: words, pictures, files, or a message dragged here. No agent sees it until you send
          it.
        </p>
        <IdeaEditor
          {...{ client, projects: data.projects, ideas: data.ideas }}
          {...{ text, onText: setText, onAdded }}
        />
        {problem && (
          <p className={styles.problem} role="alert">
            {problem}
          </p>
        )}
        {open.length > 0 ? (
          <div className={styles.cards}>{open.map(card)}</div>
        ) : (
          <p className={styles.empty}>Nothing kept yet.</p>
        )}
        {used.length > 0 && (
          <>
            <button
              type="button"
              className={styles.used}
              aria-expanded={showUsed}
              onClick={() => setShowUsed(!showUsed)}
            >
              <span className={showUsed ? styles.turned : styles.arrow}>
                <Icon src={iconChevronRight} size={12} />
              </span>
              Used <span className={styles.count}>{used.length}</span>
            </button>
            {showUsed && <div className={styles.cards}>{used.map(card)}</div>}
          </>
        )}
      </div>
      {rowMenu.menu}
      {editing && (
        <IdeaBox
          key={editing.idea.id}
          client={client}
          projects={data.projects}
          idea={editing.idea}
          first={editing.text}
          actions={{
            // One that was changed in the box is the newest, also before the window hears of it.
            onStart: (kept) => {
              const idea = kept === editing.idea ? newest(kept) : kept
              void act(use(idea, 'new', () => onStart(idea.projectId)))
            },
            onAdd: (idea) => {
              // The box is gone: the list opens at the card, like from its own button.
              addAnchor.current = document.querySelector<HTMLElement>(`[data-idea="${idea.id}"] [data-add]`)
              setAdding(idea)
            },
          }}
          onKept={({ beside }) => setProblem(beside ? BESIDE : null)}
          onClose={() => setEditing(null)}
        />
      )}
      {adding && (
        <Menu
          anchor={addAnchor}
          width={320}
          search="Search tasks"
          sections={[
            {
              key: 'tasks',
              searched: true,
              ...(chats.length === 0 ? { note: 'No tasks yet' } : {}),
              rows: chats.map((task) => {
                const { workspace, chat } = task
                const project = data.projects.find(({ id }) => id === workspace.projectId)?.name
                return {
                  key: chat.id,
                  name: chat.title,
                  detail: [project, isHidden(task) && 'hidden'].filter(Boolean).join(' · '),
                  onPick: () => {
                    setAdding(null)
                    void act(use(newest(adding), `chat:${chat.id}`, () => onOpenTask(workspace.id)))
                  },
                }
              }),
            },
          ]}
          onClose={() => setAdding(null)}
        />
      )}
      {removing && (
        <Confirm
          title="Delete this idea?"
          action="Delete"
          onConfirm={() => client.request('idea.remove', { id: removing.id })}
          onClose={() => setRemoving(null)}
        >
          <p>Its words and files are deleted. This cannot be undone.</p>
        </Confirm>
      )}
      {viewing && (
        <Viewer
          files={viewing.idea.attachments}
          start={viewing.start}
          read={reads.readSent}
          originOf={() => null}
          onClose={() => setViewing(null)}
        />
      )}
    </section>
  )
}

/** How many pictures of an idea its card shows large. The others are in its words. */
const PICTURES = 3

function IdeaCard({
  idea,
  onOpen,
  project,
  read,
  onView,
  onStart,
  onAdd,
  onMore,
}: {
  idea: Idea
  onOpen: () => void
  project: string | null
  read: (id: string) => Promise<{ name: string; mediaType: string; data: string }>
  onView: (id: string) => void
  onStart: () => void
  onAdd: (anchor: HTMLElement) => void
  onMore: (anchor: HTMLElement) => void
}) {
  const add = useRef<HTMLSpanElement>(null)
  const pictures = idea.attachments.filter(({ mediaType, name }) => kindOfFile(mediaType, name) === 'picture')
  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents: Edit in its menu opens it with the keys
    <article
      className={styles.card}
      data-idea={idea.id}
      onClick={(event) => {
        if (opensCard(event.target as Element, window.getSelection())) onOpen()
      }}
    >
      {pictures.length > 0 && (
        <div className={styles.pictures}>
          {pictures.slice(0, PICTURES).map((file) => (
            <Picture key={file.id} file={file} read={read} onView={() => onView(file.id)} />
          ))}
        </div>
      )}
      <div className={styles.words}>
        <ChipWords
          {...{ text: idea.text, chips: idea.chips, attachments: idea.attachments, folders: idea.folders }}
          {...{ read, onView }}
        />
      </div>
      <div className={styles.foot}>
        <span className={styles.about}>{[project, ago(idea.createdAt)].filter(Boolean).join(' · ')}</span>
        <button
          type="button"
          className={styles.more}
          aria-label="What to do with this idea"
          aria-haspopup="menu"
          onClick={(event) => onMore(event.currentTarget)}
        >
          <Icon src={iconMore} />
        </button>
        <span ref={add} data-add>
          <Button
            look="ghost"
            title="Choose a task. The idea goes into its message box, and nothing is sent until you press Send."
            onClick={() => add.current && onAdd(add.current)}
          >
            Add to a task…
          </Button>
        </span>
        <Button
          look="secondary"
          title="Opens a new conversation with the idea in it. Nothing is sent until you press Send."
          onClick={onStart}
        >
          New task
        </Button>
      </div>
    </article>
  )
}

function Picture({
  file,
  read,
  onView,
}: {
  file: Idea['attachments'][number]
  read: (id: string) => Promise<{ mediaType: string; data: string }>
  onView: () => void
}) {
  const url = usePicture(file, read)
  return (
    <button type="button" className={styles.picture} aria-label={`Open ${file.name}`} onClick={onView}>
      {url && <img src={url} alt="" />}
    </button>
  )
}
