import type { ReactNode } from 'react'
import { View } from 'react-native'
import type { Attached } from '@/data/world'
import { useLook } from '@/look/look'
import { File } from './pictures'
import { Rich } from './rich'
import { Say } from './say'

/** What the user wrote, at the right. `side`: a small word below it, like "Sent". */
export function Mine({
  text,
  files = [],
  side,
  faint = false,
}: {
  text: string
  files?: readonly Attached[]
  side?: string | null
  faint?: boolean
}) {
  const look = useLook()
  return (
    <View style={{ alignItems: 'flex-end', gap: 4, paddingLeft: 44 }}>
      {files.length > 0 && (
        <View
          style={{
            flexDirection: 'row',
            flexWrap: 'wrap',
            justifyContent: 'flex-end',
            gap: 8,
            opacity: faint ? 0.55 : 1,
          }}
        >
          {files.map((file) => (
            <File key={file.id} file={file} size={files.length > 1 ? 92 : 128} />
          ))}
        </View>
      )}
      {text !== '' && (
        <View
          style={{
            ...{ paddingHorizontal: 15, paddingVertical: 8, borderRadius: 21, borderCurve: 'continuous' },
            ...{ borderBottomRightRadius: 7, backgroundColor: look.main, opacity: faint ? 0.55 : 1 },
          }}
        >
          <Say selectable colour={look.onMain}>
            {text}
          </Say>
        </View>
      )}
      {side && (
        <Say size="small" soft>
          {side}
        </Say>
      )}
    </View>
  )
}

/** What an agent wrote: plain, over the whole width, because that is what is read. */
export function Theirs({ text }: { text: string }) {
  return (
    <View style={{ paddingRight: 12 }}>
      <Rich text={text} />
    </View>
  )
}

/** A line of Vecdo itself, between what people and agents say. */
export function Between({ children }: { children: ReactNode }) {
  return (
    <Say size="side" soft centred style={{ paddingHorizontal: 24 }}>
      {children}
    </Say>
  )
}
