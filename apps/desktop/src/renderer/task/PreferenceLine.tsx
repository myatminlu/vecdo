import { useContext, useState } from 'react'
import iconYou from '../assets/icon-you.svg'
import { Button, Icon } from '../parts/parts.tsx'
import { Preferences } from '../settings/about.ts'
import styles from './PreferenceLine.module.css'

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

/** Where an agent noticed how the user likes to work: what Vecdo remembers now, with Undo while it does. */
export function PreferenceLine({ id, text }: { id: string; text: string }) {
  const here = useContext(Preferences)
  const [problem, setProblem] = useState<string | null>(null)
  const now = here?.list.find((one) => one.id === id)
  const out = now?.status === 'removed'
  return (
    <div className={styles.line}>
      <span className={styles.icon}>
        <Icon src={iconYou} size={14} />
      </span>
      <span className={styles.words}>
        {problem ?? `${out ? 'Not remembered' : 'Remembered for all agents'}: ${now?.text ?? text}`}
      </span>
      {here && now && (
        <span className={styles.buttons} data-copy="skip">
          {!out && (
            <Button
              look="ghost"
              onClick={() => void here.remove(id).catch((error: unknown) => setProblem(messageOf(error)))}
            >
              Undo
            </Button>
          )}
          <Button look="ghost" onClick={here.open}>
            See all
          </Button>
        </span>
      )}
    </div>
  )
}
