import { ask } from '@/lock/question'
import { feel } from '@/phone/feel'
import { useWords } from '@/words'
import { useSource } from './source'

/** Stops the bot and all that it leads, once the user has read what that means. */
export function useStopAll(): () => void {
  const source = useSource()
  const t = useWords()
  return () => {
    const working = source.now().tasks.filter(({ state }) => state === 'working').length
    ask({
      ...{ title: t.stop.button, why: t.stop.ask(working), cancel: t.cancel, yes: t.stop.button, stops: true },
      act() {
        feel('stop')
        source.stopAll()
      },
    })
  }
}
