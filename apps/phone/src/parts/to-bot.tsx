import { useRouter } from 'expo-router'
import { Keyboard, View } from 'react-native'
import { BOT } from '@/data/drafts'
import { useSource, useWorld } from '@/data/source'
import { useLook } from '@/look/look'
import { useWords } from '@/words'
import { standing } from './bot-page'
import { Composer } from './composer'
import { Doll } from './doll'
import { shield } from './shield'
import { Tap } from './tap'

/**
 * The strip to the bot, over the bar of each page but that of the ideas. What is written in it stands in the chat then,
 * with the answer, and the doll opens the chat without a word. `chat`: where that is in this tab.
 */
export function ToBot({ chat }: { chat: '/bot' | '/board/bot' | '/library/bot' }) {
  const look = useLook()
  const t = useWords()
  const router = useRouter()
  const source = useSource()
  const world = useWorld()
  const { unread } = world.bot
  const [mood] = standing(world, t, Date.now())
  return (
    <Composer
      place={BOT}
      testID="tell-bot"
      hint={t.bot.say}
      to={
        <Tap
          testID="open-bot"
          onPress={() => {
            shield()
            router.navigate(chat)
          }}
          accessibilityLabel={unread ? `${t.bot.name}, ${t.isNew}` : t.bot.name}
          style={{
            ...{ width: '100%', height: '100%', borderRadius: 28 },
            ...{ alignItems: 'center', justifyContent: 'center' },
          }}
        >
          <Doll mood={mood} size={36} />
          {unread && (
            <View
              style={{
                ...{ position: 'absolute', top: 9, right: 8, width: 11, height: 11, borderRadius: 6 },
                ...{ backgroundColor: look.ember, borderWidth: 2, borderColor: look.control },
              }}
            />
          )}
        </Tap>
      }
      speaks
      onSend={(text, files) => {
        source.say(text, files)
        // An iPhone would bring it back with the page, which waits without light as long as somebody writes.
        Keyboard.dismiss()
        router.navigate(chat)
      }}
    />
  )
}
