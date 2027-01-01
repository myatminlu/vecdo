import { usePathname, useRouter, useSegments } from 'expo-router'
import { NativeTabs } from 'expo-router/native-tabs'
import { useState } from 'react'
import { View } from 'react-native'
import { useWorld } from '@/data/source'
import { countsOf } from '@/data/views'
import { useLook } from '@/look/look'
import { PagesEnd } from '@/parts/tab-stack'
import { VoiceButton } from '@/parts/voice-button'
import { feel } from '@/phone/feel'
import { useWords } from '@/words'

const ANDROID = process.env.EXPO_OS === 'android'

/** The bar of the system, Liquid Glass on the iPhone and Material 3 on Android, with the big button to the bot over it. */
export default function Tabs() {
  const look = useLook()
  const t = useWords()
  const router = useRouter()
  const place = usePathname()
  const [page] = useSegments()
  const sheet = page === 'filter' || page === 'voice' || page === 'new' || page === 'idea'
  const { tasks, bot } = useWorld()
  const { turn } = countsOf(tasks, Date.now())
  const [end, setEnd] = useState<number | null>(null)
  const talk = () => {
    feel('pick')
    router.navigate({ pathname: '/voice', params: place === '/bot' ? { from: 'bot' } : {} })
  }
  return (
    <View style={{ flex: 1 }}>
      <PagesEnd value={setEnd}>
        <NativeTabs
          minimizeBehavior="never"
          tintColor={look.text}
          badgeBackgroundColor={look.ember}
          // Whoever hears the screen presses the tab below the button, which does not open and says that it was pressed.
          screenListeners={({ route }) => ({ tabPress: () => route.name === 'mic' && talk() })}
          {...(ANDROID && {
            ...{ backgroundColor: look.card, indicatorColor: look.chosen, rippleColor: look.line },
            iconColor: { default: look.soft, selected: look.text },
            labelStyle: { default: { color: look.soft }, selected: { color: look.text } },
            ...{ badgeTextColor: look.onEmber, labelVisibilityMode: 'labeled' as const },
          })}
        >
          <NativeTabs.Trigger name="(home)">
            <NativeTabs.Trigger.Icon sf={{ default: 'house', selected: 'house.fill' }} md="home" />
            <NativeTabs.Trigger.Label>{t.tabs.home}</NativeTabs.Trigger.Label>
            {/* Android writes what is only a number in the digits of the language, and the app has the same ones everywhere. */}
            <NativeTabs.Trigger.Badge hidden={turn === 0}>
              {ANDROID ? `${turn}\u2060` : String(turn)}
            </NativeTabs.Trigger.Badge>
          </NativeTabs.Trigger>
          <NativeTabs.Trigger name="board">
            <NativeTabs.Trigger.Icon sf="rectangle.split.3x1" md="view_kanban" />
            <NativeTabs.Trigger.Label>{t.tabs.board}</NativeTabs.Trigger.Label>
          </NativeTabs.Trigger>
          <NativeTabs.Trigger name="mic" disabled accessibilityLabel={t.bot.say}>
            <NativeTabs.Trigger.Icon sf="mic.fill" />
            <NativeTabs.Trigger.Label hidden>{t.bot.say}</NativeTabs.Trigger.Label>
          </NativeTabs.Trigger>
          <NativeTabs.Trigger
            name="bot"
            // The small dot of Material 3. A badge without words is as large as one with them otherwise.
            {...(ANDROID && bot.unread && { unstable_nativeProps: { badgeValue: '' } })}
          >
            <NativeTabs.Trigger.Icon sf={{ default: 'bubble', selected: 'bubble.fill' }} md="chat_bubble" />
            <NativeTabs.Trigger.Label>{t.tabs.bot}</NativeTabs.Trigger.Label>
            <NativeTabs.Trigger.Badge hidden={!bot.unread} />
          </NativeTabs.Trigger>
          <NativeTabs.Trigger name="ideas">
            <NativeTabs.Trigger.Icon sf={{ default: 'lightbulb', selected: 'lightbulb.fill' }} md="lightbulb" />
            <NativeTabs.Trigger.Label>{t.tabs.ideas}</NativeTabs.Trigger.Label>
          </NativeTabs.Trigger>
        </NativeTabs>
      </PagesEnd>
      <VoiceButton end={end} under={sheet} onPress={talk} />
    </View>
  )
}
