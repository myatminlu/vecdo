import type { ReactNode } from 'react'
import styles from './Line.module.css'
import { Button, Icon, StateMark } from './parts.tsx'

/** Something that goes on or went wrong meanwhile, or waits, in one line, with what one can press about it. */
export const Line = ({
  mark,
  icon,
  buttons,
  nudges = 0,
  children,
}: {
  mark?: 'works' | 'asks' | 'failed' | 'done'
  /** In the place of the mark, for what is only said. */
  icon?: string
  buttons?: ReactNode
  /** So often Send was pressed while it holds the message up: the line jumps. */
  nudges?: number
  children: ReactNode
}) => (
  <div className={`${styles.line} ${styles.jumps}`} role="status" data-nudged={nudges > 0 ? nudges % 2 : undefined}>
    {mark ? <StateMark is={mark} /> : icon && <Icon src={icon} />}
    <span className={styles.words}>{children}</span>
    {buttons}
  </div>
)

/** A button in such a line. `main`: what the line is there for. */
export const Press = ({
  onPress,
  main = false,
  disabled = false,
  children,
}: {
  onPress: () => void
  main?: boolean
  disabled?: boolean
  children: ReactNode
}) => (
  <Button look={main ? 'secondary' : 'ghost'} disabled={disabled} onClick={onPress}>
    {children}
  </Button>
)
