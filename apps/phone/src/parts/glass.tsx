import { GlassView, isGlassEffectAPIAvailable, isLiquidGlassAvailable } from 'expo-glass-effect'
import { useEffect, useState } from 'react'
import { AccessibilityInfo, View, type ViewProps } from 'react-native'
import { useLook } from '@/look/look'

/** From iOS 26 on. Before that, and on Android, what floats over a page is solid, as it is there. */
export const HAS_GLASS = process.env.EXPO_OS === 'ios' && isLiquidGlassAvailable() && isGlassEffectAPIAvailable()

function useSolid(): boolean {
  const [solid, setSolid] = useState(false)
  useEffect(() => {
    if (!HAS_GLASS) return
    AccessibilityInfo.isReduceTransparencyEnabled().then(setSolid, () => {})
    const heard = AccessibilityInfo.addEventListener('reduceTransparencyChanged', setSolid)
    return () => heard.remove()
  }, [])
  return solid || !HAS_GLASS
}

/** The ground of what floats over a page: Liquid Glass where the system has it. Never the ground of what is read. */
export function Glass({ style, children, tint, ...rest }: ViewProps & { tint?: string }) {
  const look = useLook()
  if (useSolid()) {
    return (
      <View {...rest} style={[{ backgroundColor: tint ?? look.control }, style]}>
        {children}
      </View>
    )
  }
  return (
    <GlassView {...rest} isInteractive tintColor={tint} colorScheme={look.dark ? 'dark' : 'light'} style={style}>
      {children}
    </GlassView>
  )
}
