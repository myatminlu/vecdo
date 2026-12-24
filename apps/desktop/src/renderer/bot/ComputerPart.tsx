import type { ComputerNow } from '@vecdo/protocol'
import { memoryText } from '@vecdo/protocol'
import board from './Board.module.css'
import styles from './Computer.module.css'
import { partsOf } from './computer.ts'
import type { Seen } from './useComputer.ts'

/** Before the first numbers the lines are there already, so that the board does not jump. */
const NAMES = ['CPU', 'Memory', 'Disk', 'Heat']

/**
 * How this computer is, always on the board of Vecdo Bot, because all its tasks share it. A click on a line opens the
 * tab Computer, which says what uses it. An engine that does not look at its computer has no such part.
 */
export function ComputerPart({ seen: { look, problem }, onOpen }: { seen: Seen<ComputerNow>; onOpen: () => void }) {
  if (!look && problem) return null
  const title = look ? `COMPUTER · ${look.cpu.cores} cores, ${memoryText(look.memory.total)}` : 'COMPUTER'
  const lines = look
    ? partsOf(look)
    : NAMES.map((name) => ({ key: name, name, word: '…', percent: name === 'Heat' ? null : 0, tone: null }))
  return (
    <section className={board.part} aria-label={title}>
      <div className={board.heading}>
        <span className={board.headingText}>{title}</span>
        <span title="Vecdo measures it every few seconds, and only while it is shown.">now</span>
      </div>
      {lines.map(({ key, name, word, percent, tone }) => (
        <button
          key={key}
          type="button"
          className={styles.line}
          title={`${name}: ${word}\nShows what uses this computer`}
          onClick={onOpen}
        >
          <span className={styles.words}>
            <span className={board.name}>{name}</span>
            <span className={styles.word} data-tone={tone ?? undefined}>
              {word}
            </span>
          </span>
          {percent !== null && <Meter percent={percent} tone={tone} />}
        </button>
      ))}
    </section>
  )
}

/** How full something is. Its number is beside it in words. */
export function Meter({ percent, tone }: { percent: number; tone: string | null }) {
  return (
    <span className={styles.meter} aria-hidden>
      <span className={styles.full} data-tone={tone ?? undefined} style={{ width: `${percent}%` }} />
    </span>
  )
}
