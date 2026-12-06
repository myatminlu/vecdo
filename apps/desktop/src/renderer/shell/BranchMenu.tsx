import type { EngineClient } from '@vecdo/client'
import type { BranchSwitch, ProjectBranch } from '@vecdo/protocol'
import { type RefObject, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import iconBranch from '../assets/icon-branch-14.svg'
import { Menu, type MenuSection } from '../parts/Menu.tsx'
import { Button } from '../parts/parts.tsx'
import styles from './BranchMenu.module.css'

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))
const GAP = 6

/** The folder that switches: the one of a project, which is the user's own checkout, or the one of a task. */
export type BranchTarget = { projectId: string } | { workspaceId: string }

/**
 * The local branches of a project under the branch it shows, like in the title bar of a task. Picking one shows what
 * switching to it does, worked out by the engine, and switches only after Switch.
 */
export function BranchMenu({
  client,
  projectId,
  target,
  anchor,
  onClose,
}: {
  client: EngineClient
  projectId: string
  target: BranchTarget
  anchor: RefObject<HTMLElement | null>
  onClose: () => void
}) {
  const [branches, setBranches] = useState<ProjectBranch[] | null>(null)
  const [picked, setPicked] = useState<string | null>(null)
  const chosen = useRef<string | null>(null)

  useEffect(() => {
    let gone = false
    client.request('project.branches', { projectId }).then(
      (found) => !gone && setBranches(found),
      () => !gone && setBranches([]),
    )
    return () => {
      gone = true
    }
  }, [client, projectId])

  if (picked) return <SwitchCard client={client} target={target} branch={picked} anchor={anchor} onClose={onClose} />

  const here = 'workspaceId' in target ? null : branches?.find(({ current }) => current)?.name
  const sections: MenuSection[] = [
    {
      key: 'branches',
      searched: true,
      note: branches === null ? 'Looking for branches…' : branches.length === 0 ? 'No branches' : undefined,
      rows: (branches ?? []).map((branch) => ({
        key: branch.name,
        icon: iconBranch,
        name: branch.name,
        detail: branch.current ? 'Project folder' : branch.checkedOutIn ? 'In a task' : undefined,
        selected: branch.name === here,
        onPick: () => {
          chosen.current = branch.name
        },
      })),
    },
  ]
  return (
    <Menu
      anchor={anchor}
      search="Switch to a branch"
      sections={sections}
      onClose={() => {
        // A picked branch shows what switching does, instead of closing.
        if (chosen.current) setPicked(chosen.current)
        else onClose()
      }}
    />
  )
}

/** What switching to the branch does, and Switch. */
function SwitchCard({
  client,
  target,
  branch,
  anchor,
  onClose,
}: {
  client: EngineClient
  target: BranchTarget
  branch: string
  anchor: RefObject<HTMLElement | null>
  onClose: () => void
}) {
  const card = useRef<HTMLDivElement>(null)
  const [preview, setPreview] = useState<BranchSwitch | null>(null)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const [place, setPlace] = useState<{ top: number; left: number } | null>(null)

  useLayoutEffect(() => {
    const box = anchor.current?.getBoundingClientRect()
    if (box) setPlace({ top: box.bottom + GAP, left: Math.min(box.left, window.innerWidth - 360 - 16) })
  }, [anchor])

  // By its value, because the screen makes the target anew each time it draws.
  const where = JSON.stringify(target)
  useEffect(() => {
    let gone = false
    client.request('branch.preview', { ...(JSON.parse(where) as BranchTarget), branch }).then(
      (found) => !gone && setPreview(found),
      (error: unknown) => !gone && setProblem(messageOf(error)),
    )
    return () => {
      gone = true
    }
  }, [client, where, branch])

  useEffect(() => {
    const outside = (event: MouseEvent) => {
      if (!card.current?.contains(event.target as Node)) onClose()
    }
    const onEscape = (event: KeyboardEvent) => event.key === 'Escape' && onClose()
    document.addEventListener('mousedown', outside)
    document.addEventListener('keydown', onEscape)
    return () => {
      document.removeEventListener('mousedown', outside)
      document.removeEventListener('keydown', onEscape)
    }
  }, [onClose])

  const switchNow = async () => {
    setBusy(true)
    setProblem(null)
    try {
      await client.request('branch.switch', { ...target, branch })
      onClose()
    } catch (error) {
      setProblem(messageOf(error))
      setBusy(false)
    }
  }

  if (!place) return null
  return createPortal(
    <div ref={card} className={styles.card} style={place} role="dialog" aria-label={`Switch to ${branch}`}>
      <p className={styles.title}>Switch to {branch}?</p>
      {preview === null && !problem && <p className={styles.note}>Looking at what that does…</p>}
      {preview && (
        <ul className={styles.consequences}>
          {preview.consequences.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      )}
      {problem && <p className={styles.problem}>{problem}</p>}
      <div className={styles.buttons}>
        <Button look="secondary" onClick={onClose}>
          Cancel
        </Button>
        <Button disabled={!preview?.canSwitch || busy} onClick={() => void switchNow()}>
          {busy ? 'Switching…' : 'Switch'}
        </Button>
      </div>
    </div>,
    document.body,
  )
}
