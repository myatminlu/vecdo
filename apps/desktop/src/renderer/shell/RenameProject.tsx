import type { Project } from '@vecdo/protocol'
import { useState } from 'react'
import { lastName } from '../../shared/paths.ts'
import { bridge } from '../engine.ts'
import { Confirm } from '../parts/Confirm.tsx'
import { shortPath } from '../settings/plan.ts'
import styles from './RenameProject.module.css'

/**
 * Asks for the name of a project, from its menu: a folder like "back_end" says nothing in the sidebar. Only Vecdo calls
 * it so; the folder and its repository keep their names.
 */
export function RenameProject({
  project,
  onRename,
  onClose,
}: {
  project: Project
  onRename: (name: string) => Promise<unknown>
  onClose: () => void
}) {
  const [name, setName] = useState(project.name)
  const folder = lastName(project.path)
  // Without a name it is called like its folder again.
  const save = async () => {
    const next = name.trim() || folder
    if (next !== project.name) await onRename(next)
  }
  return (
    <Confirm title="Rename the project" action="Rename" look="primary" enter={false} onConfirm={save} onClose={onClose}>
      {(confirm) => (
        <>
          <input
            className={styles.field}
            value={name}
            placeholder={folder}
            aria-label="Name of the project"
            // biome-ignore lint/a11y/noAutofocus: the dialog is this field
            autoFocus
            onFocus={(event) => event.target.select()}
            onChange={(event) => setName(event.target.value)}
            onKeyDown={(event) => {
              // Not the Enter that ends a word of an input method, like one for Burmese.
              if (event.key === 'Enter' && !event.nativeEvent.isComposing) confirm()
            }}
          />
          <p>Only in Vecdo. The folder keeps its name: {shortPath(project.path, bridge?.home ?? null)}</p>
        </>
      )}
    </Confirm>
  )
}
