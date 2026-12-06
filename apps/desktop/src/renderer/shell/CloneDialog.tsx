import type { EngineClient } from '@vecdo/client'
import type { Project } from '@vecdo/protocol'
import { useState } from 'react'
import { createPortal } from 'react-dom'
import dialog from '../accounts/AddAccount.module.css'
import { bridge } from '../engine.ts'
import { Button } from '../parts/parts.tsx'
import styles from './CloneDialog.module.css'
import { repositoryName } from './plan.ts'

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

/**
 * A repository from its address, cloned into a new folder that the user chooses, which then is a project. Next to the
 * folder of the newest project at first, like ~/Code.
 */
export function CloneDialog({
  client,
  projects,
  onDone,
  onClose,
}: {
  client: EngineClient
  projects: Project[]
  onDone: (project: Project) => void
  onClose: () => void
}) {
  const newest = projects.toSorted((a, b) => (b.usedAt ?? b.createdAt) - (a.usedAt ?? a.createdAt))[0]
  const [url, setUrl] = useState('')
  const [parent, setParent] = useState(newest ? newest.path.replace(/\/[^/]+$/, '') : (bridge?.home ?? ''))
  const [name, setName] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const folder = name ?? repositoryName(url)
  const path = parent && folder ? `${parent}/${folder}` : ''
  const shown = bridge?.home && path.startsWith(`${bridge.home}/`) ? `~${path.slice(bridge.home.length)}` : path

  const clone = async () => {
    if (!url.trim() || !path || busy) return
    setBusy(true)
    setProblem(null)
    try {
      onDone(await client.request('project.clone', { id: crypto.randomUUID(), url: url.trim(), path }))
    } catch (error) {
      setProblem(messageOf(error))
      setBusy(false)
    }
  }

  return createPortal(
    <div className={dialog.dim}>
      <div className={dialog.dialog} role="dialog" aria-modal aria-label="Clone a repository">
        <h2 className={dialog.title}>Clone a repository</h2>
        <label className={dialog.field}>
          <span className={dialog.label}>Address</span>
          <span className={dialog.input}>
            <input
              className={dialog.value}
              value={url}
              placeholder="https://github.com/me/shop.git"
              // biome-ignore lint/a11y/noAutofocus: the address is what the dialog asks first
              autoFocus
              spellCheck={false}
              onChange={(event) => setUrl(event.target.value)}
              onKeyDown={(event) => event.key === 'Enter' && void clone()}
            />
          </span>
        </label>
        <div className={styles.place}>
          <label className={`${dialog.field} ${dialog.grow}`}>
            <span className={dialog.label}>In</span>
            <span className={dialog.input}>
              <input
                className={dialog.value}
                value={parent}
                spellCheck={false}
                onChange={(event) => setParent(event.target.value)}
              />
            </span>
          </label>
          {bridge && (
            <Button
              look="secondary"
              onClick={() => void bridge?.pickFolder().then((chosen) => chosen && setParent(chosen))}
            >
              Choose…
            </Button>
          )}
        </div>
        <label className={dialog.field}>
          <span className={dialog.label}>Folder name</span>
          <span className={dialog.input}>
            <input
              className={dialog.value}
              value={folder}
              placeholder="shop"
              spellCheck={false}
              onChange={(event) => setName(event.target.value)}
            />
          </span>
        </label>
        {problem && <p className={dialog.problem}>{problem}</p>}
        <div className={dialog.buttons}>
          <span className={dialog.note}>
            {shown ? `Goes to ${shown}` : 'Git uses the login it has, like an SSH key or the keychain.'}
          </span>
          <Button look="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button disabled={!url.trim() || !path || busy} onClick={() => void clone()}>
            {busy ? 'Cloning…' : 'Clone'}
          </Button>
        </div>
      </div>
    </div>,
    document.body,
  )
}
