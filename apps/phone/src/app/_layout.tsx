import { type ErrorBoundaryProps, Stack } from 'expo-router'
import { useColorScheme, View } from 'react-native'
import { kept } from '@/data/kept'
import { Sources, useMaybeSource } from '@/data/source'
import { Closed, useLock } from '@/lock/lock'
import { LookGiver } from '@/look/giver'
import { useLook } from '@/look/look'
import { Doll } from '@/parts/doll'
import { HAS_GLASS } from '@/parts/glass'
import { NO_TITLE, useChatLook, useStackLook } from '@/parts/page'
import { Press } from '@/parts/press'
import { Say } from '@/parts/say'
import { Shield } from '@/parts/shield'
import { useNamed } from '@/parts/title'
import { Speaks, useWords } from '@/words'
import { WORDS } from '@/words/all'

const IOS = process.env.EXPO_OS === 'ios'
/** A sheet of the system on the iPhone, a page of its own on Android, as each of them asks for something new. */
const SHEET = IOS
  ? ({ presentation: 'formSheet', sheetGrabberVisible: true } as const)
  : ({ presentation: 'modal' } as const)

/** Which pages there are. Before a computer is chosen there are only two, and no link opens another one either. */
function Pages() {
  const chosen = useMaybeSource() !== null
  const t = useWords()
  const look = useStackLook(false)
  const { card } = useLook()
  const chat = useChatLook()
  const named = useNamed()
  const dark = useColorScheme() !== 'light'
  // What the app begins with, and where every page leads that is closed now, also when it was opened by a link.
  const instead = { name: chosen ? '(tabs)' : 'welcome' }
  // The lists of settings of the iPhone have a ground of their own, which goes on behind the bar over them.
  const list = dark ? '#000000' : '#f2f2f7'
  const form = IOS && {
    ...{ headerTransparent: false, headerStyle: { backgroundColor: list }, contentStyle: { backgroundColor: list } },
  }
  // The glass of a sheet lets a bright picture behind it through, and the words on it would not be read there. Before iOS
  // 26 a sheet has no glass, and without a ground of its own all of the page behind it would be seen.
  const sheet = IOS ? { ...SHEET, contentStyle: { backgroundColor: HAS_GLASS ? `${card}99` : card } } : SHEET
  // A page with a list of things has the large title of the iPhone.
  const large = IOS && { headerLargeTitleEnabled: true }
  return (
    <Stack screenOptions={look}>
      <Stack.Protected guard={!chosen} redirectTo={instead}>
        <Stack.Screen name="welcome" options={{ headerShown: false }} />
      </Stack.Protected>
      <Stack.Protected guard={chosen} redirectTo={instead}>
        <Stack.Screen name="(tabs)" options={{ headerShown: false, title: t.back }} />
        <Stack.Screen name="task/[id]" options={{ title: NO_TITLE }} />
        <Stack.Screen name="file/[id]" options={{ title: NO_TITLE }} />
        <Stack.Screen name="asks" options={{ title: NO_TITLE }} />
        <Stack.Screen name="ask-bot" options={chat} />
        <Stack.Screen name="library/projects" options={{ ...large, ...named(t.library.projects) }} />
        <Stack.Screen name="library/project/[name]" options={{ ...large, title: NO_TITLE }} />
        <Stack.Screen name="library/automations" options={{ ...large, ...named(t.library.automations) }} />
        <Stack.Screen name="library/files" options={{ ...large, ...named(t.library.files) }} />
        <Stack.Screen name="mac" options={{ ...form, ...named(t.mac.title) }} />
        <Stack.Screen name="settings" options={{ ...form, ...named(t.settings.title) }} />
        <Stack.Screen name="filter" options={{ ...sheet, ...named(t.board.filter), sheetAllowedDetents: [0.6, 1] }} />
        <Stack.Screen name="new" options={{ ...sheet, ...named(t.add.title), sheetAllowedDetents: [0.75, 1] }} />
        <Stack.Screen name="idea/[id]" options={{ ...sheet, title: NO_TITLE, sheetAllowedDetents: [0.75, 1] }} />
      </Stack.Protected>
      <Stack.Screen name="connect" options={{ ...named(t.connect.title) }} />
    </Stack>
  )
}

function App() {
  const { is, open } = useLock()
  const closed = is !== 'open'
  return (
    <View style={{ flex: 1 }}>
      <View
        style={{ flex: 1 }}
        accessibilityElementsHidden={closed}
        importantForAccessibility={closed ? 'no-hide-descendants' : 'auto'}
      >
        <Pages />
        <Shield />
      </View>
      {closed && <Closed onOpen={is === 'locked' ? open : undefined} />}
    </View>
  )
}

export default function Root() {
  return (
    <Speaks>
      <LookGiver>
        <Sources>
          <App />
        </Sources>
      </LookGiver>
    </Speaks>
  )
}

/** Instead of an app that closes. It stands outside all else, so it reads the language itself. */
export function ErrorBoundary({ retry }: ErrorBoundaryProps) {
  const { broke } = WORDS[kept().language]
  return (
    <View
      style={{
        flex: 1,
        backgroundColor: '#000000',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 14,
        padding: 28,
      }}
    >
      <Doll mood="down" size={150} />
      <Say size="title" centred colour="#ffffff">
        {broke.title}
      </Say>
      <Say centred colour="#9b9ba5">
        {broke.why}
      </Say>
      <Press label={broke.again} onPress={retry} />
    </View>
  )
}
