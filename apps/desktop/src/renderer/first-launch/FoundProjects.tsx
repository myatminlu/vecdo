import { ago } from '@vecdo/protocol'
import { useState } from 'react'
import iconChevronDown from '../assets/icon-chevron-down.svg'
import iconRepository from '../assets/icon-repository.svg'
import { bridge } from '../engine.ts'
import { CheckBox, Icon, ProviderLogo } from '../parts/parts.tsx'
import styles from './FirstLaunch.module.css'
import { type ProjectChoice, SHOWN_PROJECTS, shortPath } from './plan.ts'
import { Screen } from './Screen.tsx'
import type { Here } from './useHere.ts'

/** Which of the projects with old chats come along. */
export function FoundProjects({
  here: { projects, tickProject },
  onBack,
}: {
  here: Pick<Here, 'projects' | 'tickProject'>
  onBack: () => void
}) {
  const [all, setAll] = useState(false)
  const shown = all ? projects : projects.slice(0, SHOWN_PROJECTS)
  return (
    <Screen
      is="found"
      title="Which projects come along?"
      text="Vecdo found these with your old chats. The chats stay where they are, and you can open them in Vecdo."
      onBack={onBack}
      main={{ label: 'Done', onPress: onBack }}
    >
      <div className={styles.list}>
        {shown.map((project) => (
          <Project key={project.path} project={project} onChange={(use) => tickProject(project, use)} />
        ))}
        {projects.length > SHOWN_PROJECTS && (
          <button type="button" className={styles.row} onClick={() => setAll(!all)}>
            <Icon src={iconChevronDown} {...(all && { className: styles.turned })} />
            <span className={styles.softName}>
              {all ? 'Show fewer' : `Show ${projects.length - SHOWN_PROJECTS} more`}
            </span>
          </button>
        )}
      </div>
    </Screen>
  )
}

function Project({ project, onChange }: { project: ProjectChoice; onChange: (use: boolean) => void }) {
  const { name, path, worktrees, families, chats, lastUsedAt, use, added } = project
  return (
    // biome-ignore lint/a11y/noLabelWithoutControl: CheckBox is the input of this label
    <label className={styles.row}>
      <CheckBox checked={use} disabled={added} label={`Bring in ${name}`} onChange={onChange} />
      <Icon src={iconRepository} />
      <span className={styles.rowName} title={name}>
        {name}
      </span>
      <span className={styles.folder} title={path}>
        <span className={styles.path}>{shortPath(path, bridge?.home ?? null)}</span>
        {worktrees > 0 && ` and ${worktrees} ${worktrees === 1 ? 'worktree' : 'worktrees'}`}
      </span>
      <span className={styles.chatsFrom}>
        {families.map((family) => (
          <ProviderLogo key={family} family={family} />
        ))}
      </span>
      <span className={styles.chats}>{chats > 0 && `${chats} ${chats === 1 ? 'chat' : 'chats'}`}</span>
      <span className={styles.lastUsed}>{ago(lastUsedAt)}</span>
    </label>
  )
}
