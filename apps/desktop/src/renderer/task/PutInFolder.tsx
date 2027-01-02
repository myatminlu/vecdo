import type { EngineClient } from '@vecdo/client'
import type { Applied, Project } from '@vecdo/protocol'
import { useCallback, useEffect, useState } from 'react'
import { below } from '../../shared/paths.ts'
import iconFolder from '../assets/icon-folder.svg'
import { bridge } from '../engine.ts'
import { Line, Press } from '../parts/Line.tsx'
import { useMeant } from '../parts/useMeant.ts'
import { REVEAL_LABEL } from './places.tsx'

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

/** Files by their names while they are few, like "index.html and style.css", else how many. */
const named = (files: readonly string[]) =>
  files.length > 2 ? `${files.length} files` : files.map((path) => path.split('/').at(-1)).join(' and ')

/** What the last press put in: the files, how many it changed with those that went, and which stay as the user has them. */
interface Put {
  files: string[]
  changed: number
  mine: string[]
}

/** What went wrong, in words, and what "Try again" does: putting in or taking out. */
interface Problem {
  words: string
  again: () => void
  takesOut: boolean
}

/**
 * What a task made in a folder without git is only in its copy until the user puts it into the folder. After an answer
 * that is said here, with the button that does it, and after that with where it is and Undo: who opens their folder and
 * finds nothing of it there cannot know why. Made anew for each turn, as each may change something again.
 */
export function PutInFolder({
  client,
  workspaceId,
  project: { name, path },
}: {
  client: EngineClient
  workspaceId: string
  project: Pick<Project, 'name' | 'path'>
}) {
  const [left, setLeft] = useState<string[]>([])
  const [put, setPut] = useState<Put | null>(null)
  /** The files that the user changed in the folder too, for which they say which ones stay. */
  const [both, setBoth] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<Problem | null>(null)
  const meant = useMeant(problem ? 'wrong' : put ? 'in' : both.length > 0 ? 'both' : 'left')

  const look = useCallback(
    () => client.request('workspace.leftToApply', { id: workspaceId }).then(({ files }) => files),
    [client, workspaceId],
  )
  useEffect(() => {
    let gone = false
    // Nothing is said while nobody knows it, like from an engine that is older than this window.
    look().then(
      (files) => !gone && setLeft(files),
      () => {},
    )
    return () => {
      gone = true
    }
  }, [look])

  /** Does it, and says what went wrong: all of it, or some files, whose reasons `work` gives. */
  const run = (takesOut: boolean, again: () => void, work: () => Promise<Applied['failed']>) => {
    setBusy(true)
    setProblem(null)
    const failed = (words: string) => setProblem({ words, again, takesOut })
    work()
      .then((some = []) => {
        if (some.length === 0) return
        const which = some.map(({ path, why }) => `${path}: ${why}`).join(' ')
        failed(`Not all of it ${takesOut ? `could be taken out of ${name}` : `is in ${name}`}. ${which}`)
      })
      .catch((error: unknown) => failed(messageOf(error)))
      .finally(() => setBusy(false))
  }
  const putIn = (keep?: 'task' | 'folder') =>
    run(
      false,
      () => putIn(keep),
      async () => {
        const kept = keep && { keep: Object.fromEntries(both.map((file) => [file, keep])) }
        const done = await client.request('workspace.apply', { id: workspaceId, ...kept })
        const changed = done.written.length + done.removed.length
        setBoth(done.conflicts)
        // With one that both have changed nothing is written yet.
        setPut(done.conflicts.length > 0 ? null : { files: done.written, changed, mine: keep === 'folder' ? both : [] })
        return done.failed
      },
    )
  const takeOut = () =>
    run(true, takeOut, async () => {
      const first = await client.request('workspace.unapply', { id: workspaceId })
      // What the user changed there since is theirs, and stays.
      const keep = Object.fromEntries(first.conflicts.map((file) => [file, 'folder' as const]))
      const done =
        first.conflicts.length > 0 ? await client.request('workspace.unapply', { id: workspaceId, keep }) : first
      setLeft(await look())
      setPut(null)
      return done.failed
    })

  const say = (): Omit<Parameters<typeof Line>[0], 'nudges'> | null => {
    const button = (label: string, onPress: () => void, main = false) => (
      <Press main={main} disabled={busy} onPress={onPress}>
        {label}
      </Press>
    )
    const undo = put && put.changed > 0 && button('Undo', takeOut)
    if (problem)
      return {
        mark: 'failed',
        children: problem.words,
        buttons: (
          <>
            {button('Try again', problem.again)}
            {!problem.takesOut && undo}
          </>
        ),
      }
    if (put) {
      const theirs = put.mine.length > 0 ? `Your ${named(put.mine)} stayed as it was.` : ''
      if (put.changed === 0) return { mark: 'done', children: `${theirs} Nothing was put into ${name}.` }
      const [first] = put.files
      return {
        mark: 'done',
        children: `It is in ${name} now. ${theirs}`,
        buttons: (
          <>
            {bridge && button(REVEAL_LABEL, () => void bridge?.reveal(first ? below(path, first) : path))}
            {undo}
          </>
        ),
      }
    }
    if (both.length > 0) {
      const [stays, theNew] = both.length === 1 ? ['one stays', 'The new one'] : ['ones stay', 'The new ones']
      return {
        mark: 'asks',
        children: `You changed ${named(both)} in ${name} too, so nothing was put in yet. Which ${stays}?`,
        buttons: (
          <>
            {button('Mine', () => putIn('folder'))}
            {button(theNew, () => putIn('task'))}
          </>
        ),
      }
    }
    if (left.length === 0) return null
    return {
      icon: iconFolder,
      children: `${named(left)} ${left.length === 1 ? 'is' : 'are'} only in a copy so far, not in ${name}.`,
      buttons: button(`Put into ${name}`, () => putIn(), true),
    }
  }
  const said = say()
  return (
    said && (
      <div ref={meant}>
        <Line {...said} />
      </div>
    )
  )
}
