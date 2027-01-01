import { Stack, useRouter } from 'expo-router'
import { useIsHere } from '@/data/source'
import type { Kind } from '@/data/world'
import { BAR } from '@/look/bar-icons'
import { inBar, useLook } from '@/look/look'
import { useWords } from '@/words'
import { DemoTag } from './chips'

interface AddHereProps {
  kind?: keyof Kind
  label?: string
  project?: string
  /** Whether the name of the page says already that this is the demo. */
  named?: boolean
}

/** The button for something new, at the same place of every page that has one. Without `kind` the user chooses what it is. */
export function AddHere({ kind, project, named = false, ...own }: AddHereProps) {
  const look = useLook()
  const t = useWords()
  const router = useRouter()
  const here = useIsHere()
  return (
    <Stack.Toolbar placement="right" tintColor={look.text} backgroundColor={look.card}>
      <Stack.Toolbar.View hidesSharedBackground hidden={named}>
        <DemoTag />
      </Stack.Toolbar.View>
      <Stack.Toolbar.Button
        icon={BAR.add}
        {...inBar(look, !here)}
        accessibilityLabel={own.label ?? (kind ? t.add.names[kind] : t.home.add)}
        onPress={() =>
          router.navigate({ pathname: '/new', params: { ...(kind && { kind }), ...(project && { project }) } })
        }
      />
    </Stack.Toolbar>
  )
}
