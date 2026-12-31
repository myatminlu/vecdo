import { Stack, useRouter } from 'expo-router'
import { useIsHere } from '@/data/source'
import type { Kind } from '@/data/world'
import { BAR } from '@/look/bar-icons'
import { useLook } from '@/look/look'
import { useWords } from '@/words'
import { DemoTag } from './chips'
import { NewButton } from './new-button'

const IOS = process.env.EXPO_OS === 'ios'

/** The button for something new, where each system has it: in the bar of the iPhone, over the page on Android. */
export function AddHere({ kind, project, ...own }: { kind: keyof Kind; label?: string; project?: string }) {
  const look = useLook()
  const t = useWords()
  const router = useRouter()
  const here = useIsHere()
  const label = own.label ?? t.add.names[kind]
  const add = () => router.navigate({ pathname: '/new', params: { kind, ...(project && { project }) } })
  return (
    <>
      <Stack.Toolbar placement="right" tintColor={look.text}>
        <Stack.Toolbar.View hidesSharedBackground>
          <DemoTag />
        </Stack.Toolbar.View>
        <Stack.Toolbar.Button icon={BAR.add} hidden={!IOS} disabled={!here} accessibilityLabel={label} onPress={add} />
      </Stack.Toolbar>
      <NewButton label={label} off={!here} onPress={add} />
    </>
  )
}
