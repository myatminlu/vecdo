import type { NetworkHost } from '@vecdo/protocol'
import { useEffect, useState } from 'react'
import type { EngineState } from '../state/engine-state.ts'
import styles from './NetworkTool.module.css'

/** How often the list is read again while it is shown. */
const EVERY_MS = 5_000

/**
 * Tool=Network of Panel, on Windows: the hosts that the programs of the task reached through Vecdo, the last one first,
 * with how often and how much. The guard of Windows reaches the network only through Vecdo, which keeps this list and
 * never what went through.
 */
export function NetworkTool({ state, workspaceId }: { state: EngineState; workspaceId: string }) {
  const [hosts, setHosts] = useState<NetworkHost[] | null>(null)
  const [problem, setProblem] = useState<string | null>(null)

  useEffect(() => {
    let gone = false
    setHosts(null)
    const read = () =>
      state.client.request('workspace.network', { id: workspaceId }).then(
        (found) => {
          if (gone) return
          setHosts(found)
          setProblem(null)
        },
        (error: unknown) => !gone && setProblem(error instanceof Error ? error.message : String(error)),
      )
    void read()
    const timer = setInterval(read, EVERY_MS)
    return () => {
      gone = true
      clearInterval(timer)
    }
  }, [state, workspaceId])

  return (
    <div className={styles.tool}>
      <p className={styles.about}>
        {problem ??
          (hosts?.length === 0
            ? 'The programs of this task have reached no host through Vecdo yet.'
            : 'The hosts that the programs of this task reached through Vecdo. Vecdo keeps only this list, never what went through.')}
      </p>
      {hosts?.map((host) => (
        <div key={`${host.host}:${host.port}`} className={styles.row} title={titleOf(host)}>
          <span className={styles.host}>
            {host.host}:{host.port}
          </span>
          <span className={styles.detail}>{detailOf(host)}</span>
        </div>
      ))}
    </div>
  )
}

/** Like "3 times, 12 KB" or "refused 2 times". */
export function detailOf({ connections, sent, received, refused }: NetworkHost): string {
  const parts = [
    connections > 0 ? `${times(connections)}, ${size(sent + received)}` : null,
    refused > 0 ? `refused ${times(refused)}` : null,
  ]
  return parts.filter(Boolean).join(' · ')
}

function titleOf({ firstAt, lastAt, sent, received }: NetworkHost): string {
  const at = (time: number) => new Date(time).toLocaleString()
  return `Sent ${size(sent)}, received ${size(received)}. First ${at(firstAt)}, last ${at(lastAt)}.`
}

const times = (count: number) => (count === 1 ? 'once' : `${count} times`)

function size(bytes: number): string {
  if (bytes < 1_000) return `${bytes} B`
  if (bytes < 1_000_000) return `${Math.round(bytes / 1_000)} KB`
  return `${(bytes / 1_000_000).toFixed(1)} MB`
}
