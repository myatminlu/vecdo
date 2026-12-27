import { useContext } from 'react'
import { BACK, useHanded } from '../bot/Everything.tsx'
import { BUT, Everything, leftWords, neverList } from '../bot/everything.ts'
import { useSaying } from '../bot/LearnedLine.tsx'
import { Button } from '../parts/parts.tsx'
import page from './page.module.css'
import { SettingsRow } from './rows.tsx'

/**
 * Settings / Vecdo Bot / Hand over everything: the way to it without the chat of the bot, and back. Its button only opens
 * the dialog that says what it means.
 */
export function BotEverything() {
  const here = useContext(Everything)
  const { now, handed } = useHanded(here)
  const { busy, problem, say } = useSaying()
  if (!here) return null
  if (handed) {
    const leads = here.taken ? `${here.taken}. It leads all the rest` : 'It leads every task of every project'
    const words = `${leftWords(handed, now)}. ${leads}${here.asks ? `. ${here.asks}.` : ', and you are not asked.'}`
    return (
      <SettingsRow
        name="Everything is handed over"
        wrap
        detail={problem ? `It is not taken back: ${problem}` : words.charAt(0).toUpperCase() + words.slice(1)}
        control={
          <span className={page.rowActions}>
            <Button look="ghost" disabled={busy} onClick={here.ask}>
              Change how long…
            </Button>
            <Button look="secondary" disabled={busy} title={BACK} onClick={() => say(here.takeBack)}>
              {problem ? 'Try again' : 'Take everything back'}
            </Button>
          </span>
        }
      />
    )
  }
  return (
    <SettingsRow
      name="Hand over everything"
      wrap
      detail={`It leads every task of every project, and you are not asked: for 24 hours, or as long as you choose. ${neverList(here.merges)} stay yours, ${BUT}.`}
      control={
        <Button
          look="secondary"
          disabled={!here.on}
          title={here.on ? undefined : 'Turn on Vecdo Bot first'}
          onClick={here.ask}
        >
          Hand over everything…
        </Button>
      }
    />
  )
}
