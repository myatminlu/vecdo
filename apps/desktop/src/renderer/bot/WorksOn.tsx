import type { BotSettings } from '@vecdo/protocol'
import { useRef, useState } from 'react'
import iconChevronDown from '../assets/icon-chevron-down.svg'
import type { Picker } from '../composer/Composer.tsx'
import { OwnMenu, ownWords } from '../composer/OwnMenu.tsx'
import { Icon } from '../parts/parts.tsx'
import { choiceWords } from './choice.ts'
import styles from './WorksOn.module.css'

/**
 * The default account, model and effort of Vecdo Bot itself, which opens the menu to change them, beside its chat and in
 * its settings. Both, and the composer, show the one setting that the engine keeps.
 */
export function WorksOn({
  own,
  picker,
  wide = false,
}: {
  own: Pick<BotSettings, 'worksOn'>
  picker: Picker
  wide?: boolean
}) {
  const button = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(false)
  const { who, how } = choiceWords(own, picker.choice)
  return (
    <>
      <button
        ref={button}
        type="button"
        className={`${styles.button} ${wide ? styles.wide : ''}`}
        aria-label={`Works on: ${who} · ${how}`}
        title={picker.accounts.length > 0 ? picker.own && ownWords(picker.own) : 'Connect a Claude account first'}
        aria-haspopup="menu"
        aria-expanded={open}
        disabled={picker.accounts.length === 0}
        onClick={() => setOpen(!open)}
      >
        <span className={styles.words}>
          <span className={styles.who}>{who}</span>
          <span className={styles.how}>{how}</span>
        </span>
        <Icon src={iconChevronDown} size={12} />
      </button>
      {open && picker.own && <OwnMenu anchor={button} {...picker} own={picker.own} onClose={() => setOpen(false)} />}
    </>
  )
}
