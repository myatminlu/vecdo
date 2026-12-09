import type { EngineClient } from '@vecdo/client'
import type { BranchList, BranchSwitch, BranchSyncResult } from '@vecdo/protocol'
import { type KeyboardEvent, type RefObject, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import iconBranch from '../assets/icon-branch-14.svg'
import iconSync from '../assets/icon-sync-12.svg'
import { isCleanable, mergedLabel } from '../new-conversation/plan.ts'
import { Menu, type MenuSection } from '../parts/Menu.tsx'
import { Button, Icon } from '../parts/parts.tsx'
import { usePlacement } from '../parts/placement.ts'
import styles from './BranchMenu.module.css'
import { branchRows, syncLine } from './branches.ts'
import { CleanUp } from './CleanUp.tsx'

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

/** An engine of before, without Sync: its branches only. */
const NO_SERVER: BranchList['sync'] = { server: null, at: null, running: false, problem: null, said: null }

/** The folder that switches: the one of a project, which is the user's own checkout, or the one of a task. */
export type BranchTarget = { projectId: string } | { workspaceId: string }

/** What the menu opens instead of closing: the card of a switch, or the question before Clean up. */
type Next = { kind: 'switch'; branch: string } | { kind: 'clean'; names: string[] }

/** Enter and the space bar press a button of the menu, rather than choose a row. Escape still closes it. */
const ownKeys = (event: KeyboardEvent) => {
  if (event.key === 'Enter' || event.key === ' ') event.stopPropagation()
}

/** The time now, again every `every` milliseconds, for words like "Synced 6 min ago". */
function useNow(every: number): number {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), every)
    return () => clearInterval(timer)
  }, [every])
  return now
}

/**
 * The local branches of a project under the branch it shows, like in the title bar of a task, each with how far it is
 * from its copy on the server. Opening it gets what is new there by itself, quietly, while it shows what is known, and
 * Sync brings forward the branches that are only behind, as the owner decided on 2026-12-09; never on a timer. Picking
 * a branch shows what switching to it does, worked out by the engine, and switches only after Switch.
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
  const [list, setList] = useState<BranchList | null>(null)
  /** The menu asks the server by itself, since it opened. */
  const [looking, setLooking] = useState(true)
  const [syncing, setSyncing] = useState(false)
  /** What Sync did, while the menu is open, and how often, for the light of the line. */
  const [outcome, setOutcome] = useState<BranchSyncResult | null>(null)
  const [syncs, setSyncs] = useState(0)
  const [problem, setProblem] = useState<string | null>(null)
  const [next, setNext] = useState<Next | null>(null)
  const chosen = useRef<Next | null>(null)
  /** Once Sync has answered, what the fetch of the opening says is older. */
  const synced = useRef(false)
  const now = useNow(30_000)

  useEffect(() => {
    let gone = false
    // What is known, at once. An engine of before has no "branch.list".
    client
      .request('branch.list', { projectId })
      .catch(async () => ({
        branches: await client.request('project.branches', { projectId }),
        main: null,
        sync: NO_SERVER,
      }))
      .then(
        (found) => !gone && setList((known) => known ?? found),
        () => !gone && setList((known) => known ?? { branches: [], main: null, sync: NO_SERVER }),
      )
    // Then what the server has, which changes no branch.
    client
      .request('branch.fetch', { projectId })
      .then(
        (found) => !gone && !synced.current && setList(found),
        () => {}, // the line keeps saying what is known
      )
      .finally(() => !gone && setLooking(false))
    return () => {
      gone = true
    }
  }, [client, projectId])

  const sync = () => {
    if (syncing) return
    setSyncing(true)
    setProblem(null)
    client
      .request('branch.sync', { projectId })
      .then(
        (result) => {
          synced.current = true
          setList(result)
          setOutcome(result)
          setSyncs((count) => count + 1)
        },
        (error: unknown) => setProblem(messageOf(error)),
      )
      .finally(() => setSyncing(false))
  }

  if (next?.kind === 'switch')
    return <SwitchCard client={client} target={target} branch={next.branch} anchor={anchor} onClose={onClose} />
  if (next?.kind === 'clean')
    return <CleanUp client={client} projectId={projectId} names={next.names} onClose={onClose} />

  const here = 'workspaceId' in target ? null : list?.branches.find(({ current }) => current)?.name
  const cleanable = (list?.branches ?? []).filter(isCleanable)
  const sections: MenuSection[] = [
    {
      key: 'branches',
      searched: true,
      note: list === null ? 'Looking for branches…' : list.branches.length === 0 ? 'No branches' : undefined,
      rows: (list ? branchRows(list) : []).map(({ branch, badge, where, title }) => ({
        key: branch.name,
        icon: iconBranch,
        name: branch.name,
        detail: where,
        title,
        badge: badge ?? undefined,
        selected: branch.name === here,
        onPick: () => {
          chosen.current = { kind: 'switch', branch: branch.name }
        },
      })),
    },
    {
      key: 'clean',
      searched: false,
      rows:
        cleanable.length === 0
          ? []
          : [
              {
                key: 'clean',
                name: `Clean up ${mergedLabel(cleanable.length)}…`,
                quiet: true,
                onPick: () => {
                  chosen.current = { kind: 'clean', names: cleanable.map(({ name }) => name) }
                },
              },
            ],
    },
  ]

  const server = list?.sync.server ?? null
  const line = list && syncLine(list, { outcome, looking, now })
  return (
    <Menu
      anchor={anchor}
      search="Switch to a branch"
      width={430}
      sections={sections}
      searchEnd={
        server && (
          <button
            type="button"
            className={syncing ? styles.syncing : styles.sync}
            disabled={syncing}
            title={`Get what is new on ${server}, and bring forward the branches that are only behind`}
            onClick={sync}
            onKeyDown={ownKeys}
          >
            <Icon src={iconSync} size={12} colour="currentColor" className={styles.syncIcon} />
            {syncing ? 'Syncing…' : 'Sync'}
          </button>
        )
      }
      status={
        (problem || line) && (
          // Anew after each Sync, so that its light runs again.
          <div key={syncs} className={syncs > 0 ? styles.statusLit : styles.status} title={problem ?? line?.title}>
            <span className={styles.statusText}>
              {problem ??
                line?.parts.map((part, index) =>
                  // biome-ignore lint/suspicious/noArrayIndexKey: the parts of one line, which only change all at once
                  part.strong ? <b key={index}>{part.text}</b> : <span key={index}>{part.text}</span>,
                )}
            </span>
            {line?.update && !syncing && !problem && (
              <button type="button" className={styles.update} onClick={sync} onKeyDown={ownKeys}>
                Update
              </button>
            )}
          </div>
        )
      }
      onClose={() => {
        // A picked branch shows what switching does, and Clean up asks first, instead of closing.
        if (chosen.current) setNext(chosen.current)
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
  const placement = usePlacement(anchor, card, { content: preview ? 'seen' : problem ? 'problem' : '' })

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
    const onEscape = (event: globalThis.KeyboardEvent) => event.key === 'Escape' && onClose()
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

  return createPortal(
    <div ref={card} className={styles.card} {...placement} role="dialog" aria-label={`Switch to ${branch}`}>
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
