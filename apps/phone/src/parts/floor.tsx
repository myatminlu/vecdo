import { useIsFocused } from 'expo-router'
import { type ComponentRef, createContext, type ReactNode, use, useEffect, useRef, useState } from 'react'
import { Animated, Keyboard, Pressable, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useKeyboard } from '@/look/keyboard'
import { useLook } from '@/look/look'
import { showCursor } from '@/phone'
import { useBars } from './ends'
import { Page, type PageProps } from './page'
import { useAbove } from './tab-stack'

const IOS = process.env.EXPO_OS === 'ios'

/** The page fades so far above the place where the user writes, and behind that nothing of it is seen. */
const FADE = 22
/** So much stays free above and below what stands at the end of a sheet. */
const [OVER, UNDER] = [10, 8]

interface FloorProps extends PageProps {
  /** What stays at the end of the screen, over the page, and goes up with the keyboard. */
  floor: ReactNode
  /**
   * Whether only what the user writes is bright, as long as the keyboard is there. The page waits then, and a touch on it
   * ends the writing. A page that never does that leaves it out.
   */
  dims?: boolean
}

/** Less light for what is not meant now. */
function Dims({ dim, children }: { dim: boolean; children: ReactNode }) {
  const light = useRef(new Animated.Value(1)).current
  useEffect(() => {
    Animated.timing(light, { toValue: dim ? 0.2 : 1, duration: 200, useNativeDriver: true }).start()
  }, [dim, light])
  return (
    <Animated.View style={{ flex: 1, opacity: light }}>
      {children}
      {dim && (
        <Pressable
          testID="end-writing"
          accessible={false}
          onPressIn={Keyboard.dismiss}
          style={{ position: 'absolute', left: 0, right: 0, top: 0, bottom: 0 }}
        />
      )}
    </Animated.View>
  )
}

/**
 * A page on which the user writes: what they write in stays where the thumb is. In a sheet they write in the page itself.
 * That one ends above the floor and not behind it, so that the system can move it to where they write.
 */
export function Floor({ floor, dims, children, ...rest }: FloorProps) {
  const look = useLook()
  const { bottom } = useSafeAreaInsets()
  const above = useAbove()
  // The keyboard of a sheet above this page is not the one of this page.
  const isFocused = useIsFocused()
  const whole = useRef<ComponentRef<typeof View>>(null)
  const covered = useKeyboard(whole)
  const [height, setHeight] = useState(60)
  const isSheet = rest.clear === true
  const free = Math.max(covered, bottom + above) + UNDER
  const page =
    isSheet && IOS ? (
      <InSheet {...rest} covers={OVER + height + free} writes={covered > 0}>
        {children}
      </InSheet>
    ) : (
      // The bars already keep what they cover free, and only the keyboard covers more than that.
      <Page {...rest} under={isSheet ? 0 : height + Math.max(0, covered - bottom)}>
        {children}
      </Page>
    )
  return (
    <View ref={whole} style={{ flex: 1 }} collapsable={false}>
      {dims === undefined ? page : <Dims dim={dims && isFocused && covered > bottom}>{page}</Dims>}
      <View
        pointerEvents="box-none"
        style={{
          ...(!isSheet && { position: 'absolute', left: 0, right: 0, bottom: 0 }),
          paddingTop: isSheet ? OVER : FADE,
          paddingBottom: free,
        }}
      >
        {!isSheet && (
          <View
            pointerEvents="none"
            style={{
              ...{ position: 'absolute', left: 0, right: 0, top: 0, bottom: 0 },
              backgroundImage: `linear-gradient(${look.ground}00, ${look.ground}e6 ${FADE}px, ${look.ground} ${FADE * 2}px)`,
            }}
          />
        )}
        <View pointerEvents="box-none" onLayout={({ nativeEvent }) => setHeight(Math.round(nativeEvent.layout.height))}>
          {floor}
        </View>
      </View>
    </View>
  )
}

const Seen = createContext<number | undefined>(undefined)
/** How much of its page is seen above the floor, where that is less than the page thinks: in a sheet of the iPhone. */
export const useSeen = (): number | undefined => use(Seen)

/**
 * The page in a sheet of the iPhone. The sheet makes it as large as itself, whatever stands below it, so here it is cut
 * off where the floor begins and told how much of it is covered. It goes to the cursor only as the user writes, and not
 * when the keyboard comes or a line begins, so it is asked to do that then.
 */
function InSheet({ covers, writes, ...rest }: PageProps & { covers: number; writes: boolean }) {
  const { bottom } = useSafeAreaInsets()
  const { top } = useBars()
  const [height, setHeight] = useState<number>()
  const covered = { bottom: Math.max(0, covers - bottom) }
  // biome-ignore lint/correctness/useExhaustiveDependencies: what covers more of the page may cover the cursor
  useEffect(() => {
    if (writes) showCursor()
  }, [writes, covers])
  return (
    <View
      style={{ flex: 1, overflow: 'hidden' }}
      collapsable={false}
      onLayout={({ nativeEvent }) => setHeight(Math.round(nativeEvent.layout.height))}
    >
      <Seen value={height === undefined ? undefined : height - top}>
        <Page
          {...rest}
          contentInset={covered}
          scrollIndicatorInsets={covered}
          onContentSizeChange={() => writes && showCursor()}
        />
      </Seen>
    </View>
  )
}
