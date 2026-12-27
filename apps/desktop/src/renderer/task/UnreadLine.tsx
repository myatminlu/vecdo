import { createContext, useContext, useState } from 'react'
import iconChevronRight from '../assets/icon-chevron-right-12.svg'
import iconShield from '../assets/icon-shield.svg'
import { Icon } from '../parts/parts.tsx'
import { shortCommand } from '../settings/kept.ts'
import { fromFolder } from './transcript.ts'
import styles from './UnreadLine.module.css'

/** Opens Settings › When to ask, where the user can want to be asked. `null` where nobody can, like in a preview. */
export const WhenToAsk = createContext<(() => void) | null>(null)

/** Why nobody was asked, under the commands. */
export function unreadWhy(ran: readonly { guarded: boolean }[]): string {
  const guarded = ran.filter((one) => one.guarded).length
  if (guarded === ran.length) return 'Vecdo could not read a script in them first. All in the data guard.'
  if (guarded === 0) return 'Vecdo could not read a script in them first. You allowed that for this task.'
  return 'Vecdo could not read a script in them first. In the data guard, or as you allowed for this task.'
}

/**
 * At the end of a turn, as the owner chose on 2026-12-23: the commands that ran without a question although Vecdo could
 * not read a script or a program of them first, folded to one line, so that the user sees all of them once the work is
 * done, instead of allowing each.
 */
export function UnreadLine({
  ran,
  folder,
  home = null,
}: {
  ran: readonly { command: string; guarded: boolean }[]
  /** The folder of the task, without which the commands are shown. */
  folder: string | null
  home?: string | null
}) {
  const [open, setOpen] = useState(false)
  const settings = useContext(WhenToAsk)
  const short = (command: string) => shortCommand(folder ? fromFolder(command, folder) : command, home)
  return (
    <div className={styles.block} data-copy="skip">
      <button type="button" className={styles.head} aria-expanded={open} onClick={() => setOpen(!open)}>
        <Icon src={iconShield} size={14} />
        <span className={styles.words}>Ran without asking · {ran.length}</span>
        <span className={open ? styles.chevronOpen : styles.chevron}>
          <Icon src={iconChevronRight} size={12} />
        </span>
      </button>
      {open && (
        <div className={styles.list}>
          {ran.map(({ command }, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: the list of a finished turn never changes
            <Command key={index} text={short(command)} />
          ))}
          <p className={styles.why}>
            {unreadWhy(ran)}
            {settings && (
              <>
                {' '}
                <button type="button" className={styles.link} onClick={settings}>
                  Change in When to ask
                </button>
              </>
            )}
          </p>
        </div>
      )}
    </div>
  )
}

/** One command: its first line, and all of it after a click. */
function Command({ text }: { text: string }) {
  const [whole, setWhole] = useState(false)
  return (
    <button type="button" className={styles.command} aria-expanded={whole} onClick={() => setWhole(!whole)}>
      <code className={whole ? styles.codeWhole : styles.code}>{whole ? text : text.split('\n')[0]}</code>
    </button>
  )
}
