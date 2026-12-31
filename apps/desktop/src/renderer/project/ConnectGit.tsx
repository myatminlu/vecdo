import type { EngineClient } from '@vecdo/client'
import type { Project } from '@vecdo/protocol'
import { useState } from 'react'
import { bridge } from '../engine.ts'
import { AuthorFields, authorIn, NAMELESS, NOBODY } from '../git/Author.tsx'
import { GitLine } from '../git/GitLine.tsx'
import { useAuthor, useGit } from '../git/useGit.ts'
import { Button } from '../parts/parts.tsx'
import styles from './ConnectGit.module.css'

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

/**
 * A folder without a git history, like a repository without its first commit: its tasks work in copies until it gets
 * git. Connecting makes the first commit in the folder with the user's own git name, and new tasks get branches. Where
 * nobody has said that name yet, it is asked here. Tasks whose changes are not in the folder yet are named first, as the
 * engine says, and stay copies.
 */
export function ConnectGit({
  client,
  project,
  names,
}: {
  client: EngineClient
  project: Project
  /** The names of the tasks of the project, by the id of their folder. */
  names: Map<string, string>
}) {
  // This computer is no folder of the user: it never gets git.
  return project.git || project.computer ? null : <NoGitYet key={project.id} {...{ client, project, names }} />
}

function NoGitYet({ client, project, names }: Parameters<typeof ConnectGit>[0]) {
  const git = useGit(client)
  /** Whose name git would write, `null` when nobody said it: what it makes up then names this computer. */
  const known = useAuthor(client, true, git.there)
  const [busy, setBusy] = useState(false)
  const [left, setLeft] = useState<{ workspaceId: string; files: string[] }[]>([])
  const [problem, setProblem] = useState<string | null>(null)
  /** Whether the user is asked for that name, and whether they said that it goes on in spite of `left`. */
  const [asks, setAsks] = useState(false)
  const [anyway, setAnyway] = useState(false)
  const [typed, setTyped] = useState(NOBODY)
  /** Nothing can be connected before git is here. On Windows it comes by itself, also with this press. */
  const lacksGit = git.there === false && bridge?.platform !== 'win32'

  const connect = (inSpite: boolean) => {
    if (!asks && known === null) return setAsks(true)
    const author = asks && authorIn(typed)
    if (asks && !author) return setProblem(NAMELESS)
    setAnyway(inSpite)
    setBusy(true)
    setProblem(null)
    client.request('project.connectGit', { id: project.id, anyway: inSpite, ...(author && { author }) }).then(
      (done) => {
        setBusy(false)
        setLeft(done.project.git || done.needsAuthor ? [] : done.left)
        if (done.needsAuthor) setAsks(true)
      },
      (error: unknown) => {
        setBusy(false)
        setProblem(messageOf(error))
      },
    )
  }
  const files = left.reduce((count, { files: changed }) => count + changed.length, 0)
  const asking = left.length > 0 && (
    <div className={styles.asking} role="alert">
      <p className={styles.line}>
        {left.length === 1 ? 'A task has' : `${left.length} tasks have`} {files} {files === 1 ? 'change' : 'changes'}{' '}
        that {files === 1 ? 'is' : 'are'} not in the folder yet:{' '}
        {left.map(({ workspaceId }) => names.get(workspaceId) ?? 'a task').join(', ')}.{' '}
        {left.length === 1
          ? 'It stays a copy, and you can still put its changes in later.'
          : 'They stay copies, and you can still put their changes in later.'}
      </p>
      <div className={styles.buttons}>
        <Button look="ghost" onClick={() => setLeft([])}>
          Cancel
        </Button>
        <Button disabled={busy} onClick={() => connect(true)}>
          Connect anyway
        </Button>
      </div>
    </div>
  )
  return (
    <section className={styles.panel} aria-label="Git">
      <div className={styles.row}>
        <div className={styles.words}>
          <p className={styles.title}>No git history yet</p>
          <p className={styles.line}>
            Tasks work in copies of {project.name}, and you put their changes into it. Connect git to make its first
            commit, and each new task gets a branch of its own.
          </p>
        </div>
        <Button look="secondary" disabled={busy || lacksGit} onClick={() => connect(anyway)}>
          {busy ? 'Connecting…' : 'Connect git'}
        </Button>
      </div>
      <GitLine git={git} asks />
      {asks && (
        <div className={styles.asking}>
          <AuthorFields
            asked
            typed={typed}
            onType={(author) => {
              setTyped(author)
              setProblem(null)
            }}
          />
        </div>
      )}
      {asking}
      {problem && (
        <p className={styles.problem} role="alert">
          {problem}
        </p>
      )}
    </section>
  )
}
