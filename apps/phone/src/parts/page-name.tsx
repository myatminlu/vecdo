import { Stack } from 'expo-router'
import { View } from 'react-native'
import { DemoTag } from './chips'
import { Say } from './say'
import { Title } from './title'

interface PageNameProps {
  children: string
  /** Without the word "Demo", where all that the user does is real. */
  real?: boolean
}

/** The name of a main page in its bar, and that it is the demo. The iPhone writes the name large, below the bar. */
export function PageName({ children, real = false }: PageNameProps) {
  if (process.env.EXPO_OS !== 'ios')
    return (
      <Stack.Title asChild>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 9 }}>
          <Say size="sentence" numberOfLines={1} most={1.2} accessibilityRole="header">
            {children}
          </Say>
          {!real && <DemoTag />}
        </View>
      </Stack.Title>
    )
  return (
    <>
      <Title>{children}</Title>
      {!real && (
        <Stack.Toolbar placement="left">
          <Stack.Toolbar.View hidesSharedBackground>
            <DemoTag />
          </Stack.Toolbar.View>
        </Stack.Toolbar>
      )}
    </>
  )
}
