import { useState } from 'react'
import { ScrollView, View } from 'react-native'
import { type FilesChange, setFiles, setUnsent, useUnsent } from '@/data/drafts'
import type { Attached } from '@/data/world'
import { tell } from '@/lock/question'
import { BAR } from '@/look/bar-icons'
import { SIDE, TOUCH, useLook } from '@/look/look'
import { feel } from '@/phone/feel'
import { MOST_FILES, pickFiles, pickPhotos } from '@/phone/pick'
import { useWords } from '@/words'
import { Chips } from './chips'
import { Field, type FieldProps } from './field'
import { Glass } from './glass'
import { Menu } from './menu'
import { File } from './pictures'
import { Sign } from './sign'
import { Tap } from './tap'

export interface FilesProps {
  files: readonly Attached[]
  onFiles: (change: FilesChange) => void
}

/** The menu of the system behind "+", with its own pages for photos and files. */
export function AddFiles({ files, onFiles }: FilesProps) {
  const t = useWords()
  const room = MOST_FILES - files.length
  const add = async (pick: typeof pickPhotos) => {
    try {
      const { files: more, tooLarge, tooMany } = await pick(room)
      if (more.length > 0) onFiles((before) => [...before, ...more].slice(0, MOST_FILES))
      const why: string[] = []
      if (tooLarge.length > 0) why.push(t.files.tooLarge(tooLarge.join(', ')))
      if (tooMany > 0) why.push(t.files.tooMany(MOST_FILES))
      if (why.length > 0) tell(t.files.notAll, why.join('\n\n'))
    } catch {
      tell(t.files.failed, t.files.failedWhy)
    }
  }
  return (
    <Menu
      entries={[
        { title: t.files.photo, icon: BAR.photo, off: room <= 0, act: () => add(pickPhotos) },
        { title: t.files.file, icon: BAR.file, off: room <= 0, act: () => add(pickFiles) },
      ]}
    >
      <View accessible accessibilityRole="button" accessibilityLabel={t.files.add} testID="add-files">
        <Glass
          style={{
            ...{ width: TOUCH, height: TOUCH, borderRadius: TOUCH / 2 },
            ...{ alignItems: 'center', justifyContent: 'center' },
          }}
        >
          <Sign name="add" />
        </Glass>
      </View>
    </Menu>
  )
}

/** What goes along, each with a way to take it back. */
export function Files({ files, onFiles }: FilesProps) {
  const look = useLook()
  const t = useWords()
  if (files.length === 0) return null
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      keyboardShouldPersistTaps="handled"
      style={{ flexGrow: 0 }}
      contentContainerStyle={{ gap: 10, paddingTop: 8, paddingRight: 8 }}
    >
      {files.map((file) => (
        <View key={file.id}>
          <File wide file={file} size={64} />
          <Tap
            onPress={() => onFiles((before) => before.filter(({ id }) => id !== file.id))}
            hitSlop={12}
            accessibilityLabel={t.files.remove(file.name)}
            style={{
              ...{ position: 'absolute', top: -7, right: -7, width: 24, height: 24, borderRadius: 12 },
              ...{ alignItems: 'center', justifyContent: 'center', backgroundColor: look.text },
            }}
          >
            <Sign name="close" size={12} colour={look.ground} />
          </Tap>
        </View>
      ))}
    </ScrollView>
  )
}

interface ComposerProps {
  /** Where what is written waits until it is sent. */
  place: string
  hint: string
  onSend: (text: string, files: readonly Attached[]) => void
  /** What the button that sends it is called. */
  sends?: string
  /** Short words for who does not want to write. */
  quick?: readonly string[]
  off?: boolean
  /** Hears when the user begins to write, and when they stop. */
  onWrites?: (writes: boolean) => void
  input?: FieldProps['input']
  testID?: string
}

/** Where the user writes a message, with what goes along. */
export function Composer({
  place,
  hint,
  onSend,
  sends,
  quick = [],
  off = false,
  onWrites,
  input,
  testID,
}: ComposerProps) {
  const look = useLook()
  const t = useWords()
  const { text, files } = useUnsent(place)
  const onFiles = (change: FilesChange) => setFiles(place, change)
  const [writes, setWrites] = useState(false)
  const ready = !off && (text.trim() !== '' || files.length > 0)
  const writing = (now: boolean) => {
    setWrites(now)
    onWrites?.(now)
  }
  const send = (words: string) => {
    feel('done')
    setUnsent(place, { text: '', files: [] })
    onSend(words.trim(), files)
  }
  return (
    <View style={{ paddingHorizontal: SIDE, gap: 8 }}>
      {quick.length > 0 && !writes && text === '' && files.length === 0 && !off && (
        <Chips words={quick} onPick={send} />
      )}
      <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 8 }}>
        {!off && <AddFiles {...{ files, onFiles }} />}
        <Glass style={{ flex: 1, minHeight: TOUCH, borderRadius: TOUCH / 2, borderCurve: 'continuous' }}>
          <View style={{ paddingHorizontal: files.length > 0 ? 14 : 0 }}>
            <Files {...{ files, onFiles }} />
          </View>
          <View style={{ flexDirection: 'row', alignItems: 'flex-end' }}>
            <Field
              input={input}
              testID={testID}
              text={text}
              onText={(words) => setUnsent(place, { text: words })}
              hint={hint}
              onFocus={() => writing(true)}
              onBlur={() => writing(false)}
              editable={!off}
              multiline
              size="text"
              from="center"
              style={{ flex: 1 }}
              room={{ minHeight: TOUCH, maxHeight: 150, paddingLeft: 18, paddingRight: 6, paddingVertical: 9 }}
            />
            {ready && (
              <Tap
                testID="send"
                onPress={() => send(text)}
                accessibilityLabel={sends ?? t.send}
                hitSlop={6}
                style={{
                  ...{ width: 34, height: 34, borderRadius: 17, margin: (TOUCH - 34) / 2 },
                  ...{ alignItems: 'center', justifyContent: 'center', backgroundColor: look.main },
                }}
              >
                <Sign name="send" size={18} colour={look.onMain} />
              </Tap>
            )}
          </View>
        </Glass>
      </View>
    </View>
  )
}
