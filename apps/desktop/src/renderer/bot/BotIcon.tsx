import styles from './BotIcon.module.css'
import { BotCharacter, useBotMood } from './BotMood.tsx'

/**
 * The icon of Vecdo Bot itself: its character, as the owner chose on 2026-12-23. `words` say how it is where nothing
 * beside it does, and there it has its sign.
 */
export function BotIcon({ words }: { words?: string }) {
  // How it is does not say why it is glad for a moment.
  const glad = useBotMood() === 'done'
  const name = words && glad ? 'One of its tasks has just finished' : words
  return (
    <span className={styles.icon} {...(name ? { role: 'img', 'aria-label': name, title: name } : {})}>
      <BotCharacter size={20} sign={words !== undefined} />
    </span>
  )
}
