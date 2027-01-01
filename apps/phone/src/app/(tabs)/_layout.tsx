import { NativeTabs } from 'expo-router/native-tabs'
import { useWorld } from '@/data/source'
import { countsOf } from '@/data/views'
import { BURMESE } from '@/look/letters'
import { useLook } from '@/look/look'
import { useLanguage, useWords } from '@/words'

const ANDROID = process.env.EXPO_OS === 'android'
/** As an iPhone writes the names below the icons itself. It takes the letters of the app only for a font that is named. */
const OWN = { fontFamily: 'System', fontSize: 10, fontWeight: '500' } as const

/**
 * The four main pages in the bar of the system: Liquid Glass on the iPhone, Material 3 on Android. The bot has no place in
 * it, because the strip right over it leads there.
 */
export default function Tabs() {
  const look = useLook()
  const { tabs } = useWords()
  const isBurmese = useLanguage()[0] === 'my'
  const { turn } = countsOf(useWorld().tasks, Date.now())
  return (
    <NativeTabs
      minimizeBehavior="never"
      tintColor={look.text}
      badgeBackgroundColor={look.ember}
      labelStyle={!ANDROID && isBurmese ? OWN : undefined}
      {...(ANDROID && {
        ...{ backgroundColor: look.card, indicatorColor: look.chosen, rippleColor: look.line },
        iconColor: { default: look.soft, selected: look.text },
        labelStyle: {
          default: { color: look.soft, ...(isBurmese && { fontFamily: BURMESE }) },
          selected: { color: look.text },
        },
        ...{ badgeTextColor: look.onEmber, labelVisibilityMode: 'labeled' as const },
      })}
    >
      <NativeTabs.Trigger name="(home)" testID="tab-home">
        <NativeTabs.Trigger.Icon sf={{ default: 'house', selected: 'house.fill' }} md="home" />
        <NativeTabs.Trigger.Label>{tabs.home}</NativeTabs.Trigger.Label>
        {/* Android writes what is only a number in the digits of the language, and the app has the same ones everywhere. */}
        <NativeTabs.Trigger.Badge hidden={turn === 0}>
          {ANDROID ? `${turn}\u2060` : String(turn)}
        </NativeTabs.Trigger.Badge>
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="board" testID="tab-board">
        <NativeTabs.Trigger.Icon sf="rectangle.split.3x1" md="view_kanban" />
        <NativeTabs.Trigger.Label>{tabs.board}</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="ideas" testID="tab-ideas">
        <NativeTabs.Trigger.Icon sf={{ default: 'lightbulb', selected: 'lightbulb.fill' }} md="lightbulb" />
        <NativeTabs.Trigger.Label>{tabs.ideas}</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="library" testID="tab-library">
        <NativeTabs.Trigger.Icon sf={{ default: 'square.grid.2x2', selected: 'square.grid.2x2.fill' }} md="grid_view" />
        <NativeTabs.Trigger.Label>{tabs.library}</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
    </NativeTabs>
  )
}
