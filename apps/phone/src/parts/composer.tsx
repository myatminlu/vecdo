import { useSegments } from 'expo-router'
import { type ComponentRef, type ReactNode, type RefObject, useEffect, useRef, useState } from 'react'
import { ScrollView, type TextInput, View } from 'react-native'
import { type FilesChange, setFiles, setUnsent, useUnsent } from '@/data/drafts'
import type { Attached } from '@/data/world'
import { tell } from '@/lock/question'
import { BAR } from '@/look/bar-icons'
import { SIDE, TOUCH, useLetters, useLook } from '@/look/look'
import { firstTaps } from '@/look/meant'
import { feel } from '@/phone/feel'
import { MOST_FILES, pickFiles, pickPhotos } from '@/phone/pick'
import { useWords } from '@/words'
import { Chips } from './chips'
import { Fades } from './fades'
import { Field } from './field'
import { Glass } from './glass'
import { Menu } from './menu'
import { File } from './pictures'
import { Say, SIZES } from './say'
import { Sign } from './sign'
import { Tap } from './tap'

export interface FilesProps {
  files: readonly Attached[]
  onFiles: (change: FilesChange) => void
}

/** The menu of the system behind "+", with its own pages for photos and files. `bare`: on glass that is there already. */
export function AddFiles({ files, onFiles, bare = false }: FilesProps & { bare?: boolean }) {
  const t = useWords()
  const room = MOST_FILES - files.length
  // To read a photo takes a moment. Where the words went to another place meanwhile, it goes there too.
  const give = useRef(onFiles)
  useEffect(() => {
    give.current = onFiles
  })
  const add = async (pick: typeof pickPhotos) => {
    try {
      const { files: more, tooLarge, tooMany } = await pick(room)
      if (more.length > 0) give.current((before) => [...before, ...more].slice(0, MOST_FILES))
      const why: string[] = []
      if (tooLarge.length > 0) why.push(t.files.tooLarge(tooLarge.join(', ')))
      if (tooMany > 0) why.push(t.files.tooMany(MOST_FILES))
      if (why.length > 0) tell(t.files.notAll, why.join('\n\n'))
    } catch {
      tell(t.files.failed, t.files.failedWhy)
    }
  }
  const Ground = bare ? View : Glass
  return (
    <Menu
      entries={[
        { title: t.files.photo, icon: BAR.photo, off: room <= 0, act: () => add(pickPhotos) },
        { title: t.files.file, icon: BAR.file, off: room <= 0, act: () => add(pickFiles) },
      ]}
    >
      <View accessible accessibilityRole="button" accessibilityLabel={t.files.add} testID="add-files">
        <Ground
          style={{
            ...{ width: TOUCH, height: TOUCH, borderRadius: TOUCH / 2 },
            ...{ alignItems: 'center', justifyContent: 'center' },
          }}
        >
          <Sign name="add" />
        </Ground>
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

/** As high as the strip is with one line of ordinary letters, what is free above and below a line, and the round button. */
const HIGH = 56
const FREE = 12
const ROUND = 44

/** For all of them, because the button to speak comes where the one to send was, also on the next page. */
const isFirst = firstTaps()

/** The sheets of an iPhone are of glass, and through one that is open over the page a bright button would be seen. */
const SHEETS = process.env.EXPO_OS === 'ios' ? ['filter', 'new', 'idea'] : []

interface ComposerProps {
  /** Where what is written waits until it is sent. */
  place: string
  hint: string
  onSend: (text: string, files: readonly Attached[]) => void
  /** What the button that sends it is called. */
  sends?: string
  /** Short words for who does not want to write. */
  quick?: readonly string[]
  /** What it is about, until they take that away. */
  about?: string
  onNotAbout?: () => void
  /** To whom it goes, in the place of "+" while nobody writes. It is the button there, where it is one. */
  to?: ReactNode
  /** With a button to speak. Voice is not built yet, so it only says so and lets the user write. */
  speaks?: boolean
  /** Whether the keyboard is there at once. */
  autoFocus?: boolean
  off?: boolean
  /** Hears when the user begins to write, and when they stop. */
  onWrites?: (writes: boolean) => void
  input?: RefObject<ComponentRef<typeof TextInput> | null>
  testID?: string
}

/** One strip of glass in which the user writes a message, with what goes along, at the same place of every page. */
export function Composer(props: ComposerProps) {
  const { place, hint, onSend, sends, quick = [], to, speaks = false, off = false, onWrites, autoFocus, testID } = props
  const { about, onNotAbout } = props
  const look = useLook()
  const t = useWords()
  const own = useRef<ComponentRef<typeof TextInput>>(null)
  const input = props.input ?? own
  const { text, files } = useUnsent(place)
  const onFiles = (change: FilesChange) => setFiles(place, change)
  const [page = ''] = useSegments()
  const [writes, setWrites] = useState(false)
  const [asked, setAsked] = useState(false)
  // What stands at its ends is in the middle of one line, however large the letters are.
  const high = Math.max(HIGH, useLetters()(SIZES.text.fontSize, text || hint).lineHeight + 2 * FREE)
  const edge = (high - ROUND) / 2
  const empty = text === '' && files.length === 0
  const ready = !off && (text.trim() !== '' || files.length > 0)
  const waits = to !== undefined && !writes
  const writing = (now: boolean) => {
    setWrites(now)
    if (!now) setAsked(false)
    onWrites?.(now)
  }
  const send = (words: string) => {
    if (!isFirst()) return
    feel('done')
    setAsked(false)
    setUnsent(place, { text: '', files: [] })
    onSend(words.trim(), files)
  }
  const speak = () => {
    if (!isFirst()) return
    feel('pick')
    setAsked(true)
    input.current?.focus()
  }
  return (
    <View style={{ paddingHorizontal: SIDE, gap: 8 }}>
      {quick.length > 0 && !writes && empty && !off && <Chips words={quick} onPick={send} />}
      {asked && !ready && (
        <Say size="side" centred testID="no-voice">
          {t.bot.noVoice}
        </Say>
      )}
      <Glass style={{ minHeight: high, borderRadius: high / 2, borderCurve: 'continuous' }}>
        {about && (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, paddingTop: 6, paddingHorizontal: edge }}>
            <Say size="side" soft numberOfLines={1} testID="about" style={{ flex: 1, paddingLeft: 14 }}>
              {about}
            </Say>
            <Tap
              onPress={onNotAbout}
              accessibilityLabel={t.files.remove(about)}
              hitSlop={6}
              style={{ width: ROUND, height: 34, alignItems: 'center', justifyContent: 'center', borderRadius: 17 }}
            >
              <Sign name="close" size={13} colour={look.soft} />
            </Tap>
          </View>
        )}
        <View style={{ paddingHorizontal: files.length > 0 ? 14 : 0 }}>
          <Files {...{ files, onFiles }} />
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'flex-end' }}>
          <Field
            input={input}
            testID={testID}
            text={text}
            onText={(words) => {
              setAsked(false)
              setUnsent(place, { text: words })
            }}
            hint={hint}
            onFocus={() => writing(true)}
            onBlur={() => writing(false)}
            editable={!off}
            autoFocus={autoFocus}
            size="text"
            from="center"
            style={{ flex: 1 }}
            room={{
              minHeight: high,
              maxHeight: 156,
              paddingLeft: off ? 20 : 54,
              paddingRight: 6,
              paddingVertical: FREE,
            }}
          />
          {!off && (
            // It stays there behind the other, or its menu would go with it as the keyboard does.
            <View
              style={{ position: 'absolute', left: 6, bottom: (high - TOUCH) / 2, opacity: waits ? 0 : 1 }}
              pointerEvents={waits ? 'none' : 'auto'}
              accessibilityElementsHidden={waits}
              importantForAccessibility={waits ? 'no-hide-descendants' : 'auto'}
            >
              <AddFiles bare {...{ files, onFiles }} />
            </View>
          )}
          {waits && (
            <View
              pointerEvents="box-none"
              style={{
                ...{ position: 'absolute', left: 0, bottom: 0, width: HIGH, height: high },
                ...{ alignItems: 'center', justifyContent: 'center' },
              }}
            >
              {to}
            </View>
          )}
          {(ready || (speaks && !off)) && (
            <Fades to={SHEETS.includes(page) ? 0 : 1} style={{ padding: edge, paddingLeft: 0 }}>
              <Tap
                testID={ready ? 'send' : 'speak'}
                onPress={() => (ready ? send(text) : speak())}
                // Who hears the screen hears before the press that it does nothing but let them write.
                accessibilityLabel={ready ? (sends ?? t.send) : `${t.bot.speak}. ${t.bot.noVoice}`}
                hitSlop={edge}
                style={{
                  ...{ width: ROUND, height: ROUND, borderRadius: ROUND / 2 },
                  ...{ alignItems: 'center', justifyContent: 'center' },
                  backgroundColor: ready ? look.main : look.ember,
                }}
              >
                <Sign name={ready ? 'send' : 'mic'} size={21} colour={ready ? look.onMain : look.onEmber} />
              </Tap>
            </Fades>
          )}
        </View>
      </Glass>
    </View>
  )
}
