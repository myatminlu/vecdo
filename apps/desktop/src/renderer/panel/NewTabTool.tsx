import iconBrowser from '../assets/icon-browser.svg'
import iconFile from '../assets/icon-file.svg'
import iconFolder from '../assets/icon-folder.svg'
import iconTerminal from '../assets/icon-terminal.svg'
import { Icon } from '../parts/parts.tsx'
import styles from './NewTabTool.module.css'
import { type Listed, shortcutLabel, type Tool } from './tools.ts'

const ROWS: { tool: Listed; name: string; icon: string }[] = [
  { tool: 'changes', name: 'Changes', icon: iconFile },
  { tool: 'files', name: 'Files', icon: iconFolder },
  { tool: 'terminal', name: 'Terminal', icon: iconTerminal },
  { tool: 'browser', name: 'Browser', icon: iconBrowser },
]

/** Tool=New tab of Panel: the tools with their shortcuts. */
export function NewTabTool({
  changed,
  mac,
  network = false,
  onChoose,
}: {
  /** How many files the task has changed, `null` while that is not known. */
  changed: number | null
  mac: boolean
  /** Whether there is Network, on Windows, which has no shortcut. */
  network?: boolean
  onChoose: (tool: Exclude<Tool, 'new'>) => void
}) {
  return (
    <div className={styles.tool}>
      {ROWS.map(({ tool, name, icon }) => {
        const detail = tool === 'changes' && changed !== null ? `${changed} ${files(changed)}` : null
        return (
          <button key={tool} type="button" className={styles.row} onClick={() => onChoose(tool)}>
            <Icon src={icon} />
            <span className={styles.name}>{name}</span>
            {detail && <span className={styles.detail}>{detail}</span>}
            <span className={styles.space} />
            <span className={styles.keys}>{shortcutLabel(tool, mac)}</span>
          </button>
        )
      })}
      {network && (
        <button type="button" className={styles.row} onClick={() => onChoose('network')}>
          <Icon src={iconBrowser} />
          <span className={styles.name}>Network</span>
          <span className={styles.space} />
        </button>
      )}
    </div>
  )
}

const files = (count: number) => (count === 1 ? 'file' : 'files')
