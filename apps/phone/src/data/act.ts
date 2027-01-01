import { useNavigation, useRouter } from 'expo-router'
import { ask } from '@/lock/question'
import { feel } from '@/phone/feel'
import { useWords } from '@/words'
import { askAbout } from './drafts'
import { useSource } from './source'

/** Stops the bot and all that it leads, once the user has read what that means. */
export function useStopAll(): () => void {
  const source = useSource()
  const t = useWords()
  return () => {
    const working = source.now().tasks.filter(({ state }) => state === 'working').length
    ask({
      ...{ title: t.stop.button, why: t.stop.ask(working), cancel: t.cancel, yes: t.stop.button },
      act() {
        feel('stop')
        source.stopAll()
      },
    })
  }
}

interface Pages {
  routes: readonly { name: string; state?: Pages }[]
}
const isOpen = (page: string, pages?: Pages): boolean =>
  pages?.routes.some(({ name, state }) => name === page || isOpen(page, state)) ?? false

/**
 * Opens the chat of the bot with the beginning of a message about something, over the page that shows it, so that back
 * leads there again. Who came there from the chat goes back to it, and never has it open twice.
 */
export function useAskBot(): (about: string) => void {
  const router = useRouter()
  const navigation = useNavigation()
  return (about) => {
    askAbout(about)
    const pages: Pages | undefined = navigation.getState()
    if (isOpen('ask-bot', pages)) router.dismissTo('/ask-bot')
    else if (isOpen('bot', pages)) router.dismissAll()
    else router.push('/ask-bot')
  }
}
