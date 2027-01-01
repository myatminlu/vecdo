import { randomUUID } from 'expo-crypto'
import { useNavigation, useRouter } from 'expo-router'
import { type ComponentRef, type RefObject, useEffect, useRef, useState } from 'react'
import { AccessibilityInfo, Keyboard, type TextInput, View } from 'react-native'
import { IDEAS, useUnsent } from '@/data/drafts'
import { useSource, useWorld } from '@/data/source'
import { ideasOf } from '@/data/views'
import type { Idea } from '@/data/world'
import { ask } from '@/lock/question'
import { projectColour, useLook } from '@/look/look'
import { Card, Line } from '@/parts/card'
import { DemoTag } from '@/parts/chips'
import { Composer } from '@/parts/composer'
import { Doll } from '@/parts/doll'
import { useEnds } from '@/parts/ends'
import { Floor } from '@/parts/floor'
import { PageName } from '@/parts/page-name'
import { File } from '@/parts/pictures'
import { Press } from '@/parts/press'
import { Say } from '@/parts/say'
import { Sign } from '@/parts/sign'
import { Tap } from '@/parts/tap'
import { Square } from '@/parts/wordmark'
import { useWords } from '@/words'
import { brief } from '@/words/time'

/**
 * Who presses the tab has something to write down, so the keyboard is there at once. It stays away when the user comes
 * back from a page, and where the phone reads the screen out, which would begin in the middle of it then.
 */
function useWritesFromTab(input: RefObject<ComponentRef<typeof TextInput> | null>) {
  const navigation = useNavigation()
  // Not in the effect, which begins anew between the press and the page when the page is shown for the first time.
  const wants = useRef(false)
  useEffect(() => {
    const write = async () => {
      if (!wants.current || !navigation.isFocused()) return
      wants.current = false
      if (await AccessibilityInfo.isScreenReaderEnabled()) return
      // Before Android 9 the phone puts the cursor there as soon as it shows the page, but without the keyboard.
      if (!Keyboard.isVisible()) input.current?.blur()
      input.current?.focus()
    }
    // `tabPress` is of the bar of the tabs, which `getParent` does not know.
    const tabs = navigation.getParent() as { addListener(event: 'tabPress', then: () => void): () => void } | undefined
    const pressed = tabs?.addListener('tabPress', () => {
      wants.current = true
      write()
    })
    const shown = navigation.addListener('focus', write)
    write()
    return () => {
      pressed?.()
      shown()
    }
  }, [navigation, input])
}

/** Whether an idea was kept a moment ago, so that the user sees where it went, until they write on. */
function useJustKept() {
  const [kept, setKept] = useState(false)
  const { text, files } = useUnsent(IDEAS)
  useEffect(() => {
    const gone = Keyboard.addListener('keyboardDidHide', () => setKept(false))
    return () => gone.remove()
  }, [])
  return [kept && text === '' && files.length === 0, () => setKept(true)] as const
}

function Row({ idea, colour, now }: { idea: Idea; colour: string; now: number }) {
  const look = useLook()
  const t = useWords()
  const router = useRouter()
  const { id, text, project, files, taskId, waits, madeUp } = idea
  const used = taskId !== null
  const when = brief(idea.usedAt ?? idea.at, now)
  const [file] = files
  return (
    <Tap
      testID="idea"
      onPress={() => router.navigate(used ? `/task/${taskId}` : `/idea/${id}`)}
      accessibilityLabel={[text, project, when, waits && t.ideas.waits, madeUp && t.demo].filter(Boolean).join(', ')}
      style={{ flexDirection: 'row', alignItems: 'center', gap: 13, paddingHorizontal: 16, paddingVertical: 13 }}
    >
      <View style={{ flex: 1, gap: 4 }}>
        <Say numberOfLines={used ? 1 : 3} soft={used}>
          {text}
        </Say>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7 }}>
          {project && <Square colour={colour} />}
          <Say size="small" soft numberOfLines={1} style={{ flexShrink: 1 }}>
            {[project, when].filter(Boolean).join(' · ')}
          </Say>
          {waits && <Sign name="waits" size={13} colour={look.soft} />}
          {madeUp && <DemoTag />}
        </View>
      </View>
      {file && !used && <File file={file} size={52} />}
      <Sign name="next" size={15} colour={look.soft} />
    </Tap>
  )
}

/** What came to the user's mind, the newest first, and the place to write down the next one before it is gone. */
export default function Ideas() {
  const look = useLook()
  const t = useWords()
  const source = useSource()
  const { ideas, unopened, projects, computer } = useWorld()
  const { moves, toTop } = useEnds()
  const input = useRef<ComponentRef<typeof TextInput>>(null)
  const [unfolded, setUnfolded] = useState(false)
  const [justKept, hasKept] = useJustKept()
  useWritesFromTab(input)
  const now = Date.now()
  const { open, used } = ideasOf(ideas)
  const rows = (some: Idea[]) => (
    <Card style={{ paddingVertical: 4 }}>
      {some.map((idea, n) => (
        <View key={idea.id}>
          {n > 0 && <Line from={16} />}
          <Row {...{ idea, now }} colour={projectColour(projects.findIndex(({ name }) => name === idea.project))} />
        </View>
      ))}
    </Card>
  )
  return (
    <>
      {/* The ideas are real, but not the Mac that sleeps. */}
      <PageName real={computer.is === 'here'}>{t.ideas.title}</PageName>
      <Floor
        {...moves}
        dims={!justKept}
        fills
        floor={
          <Composer
            place={IDEAS}
            input={input}
            testID="note"
            hint={t.add.idea}
            to={
              <View pointerEvents="none">
                <Sign name="idea" size={22} colour={look.soft} />
              </View>
            }
            speaks
            sends={t.add.keep}
            onSend={(text, files) => {
              const words = text || (files[0]?.name ?? '')
              source.add({ kind: 'idea', id: randomUUID(), text: words, project: null, files })
              hasKept()
              toTop()
            }}
          />
        }
      >
        {computer.is === 'gone' && (
          <Say size="side" soft style={{ paddingHorizontal: 4 }}>
            {t.ideas.away}
          </Say>
        )}
        {open.length > 0 && rows(open)}
        {open.length === 0 && (
          <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12, paddingVertical: 20 }}>
            <Doll mood="listen" size={130} alive />
            <Say soft centred>
              {t.ideas.empty}
            </Say>
          </View>
        )}
        {used.length > 0 && (
          <Tap
            testID="used"
            onPress={() => setUnfolded(!unfolded)}
            accessibilityState={{ expanded: unfolded }}
            style={{ flexDirection: 'row', alignItems: 'center', gap: 7, minHeight: 44, paddingHorizontal: 4 }}
          >
            <Say size="side" soft>
              {t.ideas.used(used.length)}
            </Say>
            <View style={{ transform: [{ rotate: unfolded ? '180deg' : '0deg' }] }}>
              <Sign name="down" size={14} colour={look.soft} />
            </View>
          </Tap>
        )}
        {unfolded && used.length > 0 && rows(used)}
        {unopened > 0 && (
          <View style={{ alignItems: 'flex-start', gap: 4, paddingHorizontal: 4, paddingTop: 8 }}>
            <Say size="side" soft testID="unopened">
              {t.ideas.unopened(unopened)}
            </Say>
            <Press
              kind="quiet"
              label={t.ideas.remove}
              onPress={() =>
                ask({
                  ...{ title: t.ideas.removeAsk(unopened), why: t.ideas.removeWhy },
                  ...{ cancel: t.cancel, yes: t.ideas.remove, act: () => source.dropUnopened() },
                })
              }
            />
          </View>
        )}
      </Floor>
    </>
  )
}
