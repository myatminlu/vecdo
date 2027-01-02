import { useEffect, useState } from 'react'
import { type IdeaKey, ideaKeyName, ideaKeyOf, isIdeaKey } from '../../shared/idea-key.ts'
import { bridge } from '../engine.ts'
import { pauseIdeaKey, setIdeaKey, useIdeaKey } from '../ideas/key-choice.ts'
import { Button } from '../parts/parts.tsx'
import page from './page.module.css'
import { FixedValue, SettingsRow } from './rows.tsx'

const mac = (bridge?.platform ?? 'darwin') === 'darwin'
const TOO_LITTLE = `Hold two of ${mac ? '⌃ ⌥ ⇧ ⌘' : 'Ctrl, Alt, Shift and Win'} with a letter, so that it takes no key from another app.`

/** The key that keeps an idea from any app: what it is, whether it works, and what changes it by pressing another. */
export function IdeaKeyRow() {
  const { key, taken } = useIdeaKey()
  const [asking, setAsking] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  useEffect(() => {
    if (!asking) return
    // The one there is does not open the box while it is pressed here, like to choose it again.
    pauseIdeaKey(true)
    let chosen: IdeaKey = null
    const press = (event: KeyboardEvent) => {
      event.preventDefault()
      event.stopPropagation()
      if (event.key === 'Escape') return setAsking(false)
      const next = ideaKeyOf(event)
      if (!next) return
      if (!isIdeaKey(next)) return setProblem(TOO_LITTLE)
      chosen = next
      setProblem(null)
      setIdeaKey(next)
      setAsking(false)
    }
    // Before every other key of the app.
    window.addEventListener('keydown', press, true)
    return () => {
      window.removeEventListener('keydown', press, true)
      if (chosen === null) pauseIdeaKey(false)
    }
  }, [asking])
  const detail = asking
    ? (problem ?? 'Press the new key now. Esc keeps the one there is.')
    : taken
      ? 'Another app uses this key, so it does nothing here. Choose another one.'
      : 'Over a video, a page or any other app, while Vecdo runs, also with its window closed.'
  return (
    <SettingsRow
      name="Keep an idea from any app"
      wrap
      detail={detail}
      control={
        <span className={page.buttons}>
          <FixedValue>{asking ? 'Press a key…' : key ? ideaKeyName(key, mac) : 'Off'}</FixedValue>
          <Button
            look="secondary"
            onClick={() => {
              setProblem(null)
              setAsking(!asking)
            }}
          >
            {asking ? 'Cancel' : key ? 'Change' : 'Set a key'}
          </Button>
          {key && !asking && (
            <Button look="ghost" onClick={() => setIdeaKey(null)}>
              Turn off
            </Button>
          )}
        </span>
      }
    />
  )
}
