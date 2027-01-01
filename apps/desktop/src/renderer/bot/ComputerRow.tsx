import type { ComputerNow } from '@vecdo/protocol'
import iconDisk from '../assets/icon-disk-14.svg'
import iconHeat from '../assets/icon-heat-14.svg'
import iconMemory from '../assets/icon-memory-14.svg'
import iconProcessor from '../assets/icon-processor-14.svg'
import { Icon } from '../parts/parts.tsx'
import styles from './Computer.module.css'
import { computerWords, type PartOfComputer, partsOf } from './computer.ts'
import type { Seen } from './useComputer.ts'

const ICONS: Record<PartOfComputer['key'], string> = {
  ...{ cpu: iconProcessor, memory: iconMemory, disk: iconDisk, heat: iconHeat },
}

/** Before the first numbers the parts are there already, so that nothing under them jumps. */
const BEFORE = (['cpu', 'memory', 'disk', 'heat'] as const).map((key) => ({ key, short: key === 'heat' ? null : '…' }))

/**
 * How this computer is, in one line over all tasks beside the chat of Vecdo Bot, because they share it and the user wants to
 * see it without opening anything, as the owner asked on 2027-01-01: how full each part is, by an icon and a number. It is
 * quiet until a part needs a look, which then has its colour. In words it is there for the pointer and for who hears the
 * screen, and a press opens the tab Computer, which says what uses it. An engine that does not look at its computer has
 * no such line.
 */
export function ComputerRow({ seen: { look, problem }, onOpen }: { seen: Seen<ComputerNow>; onOpen: () => void }) {
  if (!look && problem) return null
  const words = look ? computerWords(look) : ['Looking at this computer…']
  const parts: Pick<PartOfComputer, 'key' | 'short' | 'tone'>[] = look
    ? partsOf(look)
    : BEFORE.map((part) => ({ ...part, tone: null }))
  return (
    <button
      type="button"
      data-over-tasks
      className={styles.row}
      aria-label={`Computer. ${words.map((line) => line.replace(/[.…]?$/, '.')).join(' ')}`}
      title={[...words, 'Shows what uses this computer'].join('\n')}
      onClick={onOpen}
    >
      {parts.map(({ key, short, tone }) => (
        <span key={key} className={styles.part} data-measure={key} data-tone={tone ?? undefined}>
          <Icon src={ICONS[key]} size={14} colour="currentColor" />
          {short !== null && <span className={styles.short}>{short}</span>}
        </span>
      ))}
    </button>
  )
}
