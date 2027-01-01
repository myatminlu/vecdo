import { randomUUID } from 'expo-crypto'
import { Stack, useLocalSearchParams, useRouter } from 'expo-router'
import { type ComponentRef, useEffect, useRef, useState } from 'react'
import { AppState, type TextInput, View } from 'react-native'
import { useIsHere, useSource, useWorld } from '@/data/source'
import type { Idea } from '@/data/world'
import { ask } from '@/lock/question'
import { BAR } from '@/look/bar-icons'
import { SIDE, useLook } from '@/look/look'
import { Card } from '@/parts/card'
import { DemoTag } from '@/parts/chips'
import { Floor } from '@/parts/floor'
import { NO_TITLE, Page, useClose } from '@/parts/page'
import { Press } from '@/parts/press'
import { Say } from '@/parts/say'
import { Along, InProject, Writing } from '@/parts/writing'
import { feel } from '@/phone/feel'
import { useWords } from '@/words'
import { brief } from '@/words/time'

const IOS = process.env.EXPO_OS === 'ios'

/** Does this when the page closes, and each time that the app goes out of sight, because it may not come back. */
function useOnLeaving(act: () => void) {
  const last = useRef(act)
  useEffect(() => {
    last.current = act
  })
  useEffect(() => {
    const heard = AppState.addEventListener('change', (state) => state !== 'active' && last.current())
    return () => {
      heard.remove()
      last.current()
    }
  }, [])
}

/** One idea: to read it again, to change it, to start it as a task, or to throw it away. */
function Open({ idea }: { idea: Idea }) {
  const look = useLook()
  const t = useWords()
  const router = useRouter()
  const close = useClose()
  const source = useSource()
  const here = useIsHere()
  const { projects, ideas } = useWorld()
  const [now, setNow] = useState({ text: idea.text, project: idea.project, files: idea.files })
  // Once for this page, so that pressing twice makes one.
  const [taskId] = useState(randomUUID)
  const change = (part: Partial<typeof now>) => setNow((before) => ({ ...before, ...part }))
  const { project } = now
  // The phone may still open those of an idea of before when its page is there already.
  const opened = ideas.find(({ id }) => id === idea.id)?.files
  const files = now.files.map((file) => (file.uri ? file : (opened?.find(({ id }) => id === file.id) ?? file)))
  const text = now.text.trim() || (files[0]?.name ?? '')
  const isThere = projects.some(({ name }) => name === project)

  // What is changed is kept by itself, as on paper: there is no button for it that could be forgotten. Who takes all of
  // the words away and closes it has not said that the idea may go, so it stays as it was.
  const kept = useRef<typeof now | null>(now)
  const keep = () => {
    if (kept.current === null || kept.current === now || text === '') return
    kept.current = now
    source.add({ kind: 'idea', id: idea.id, text, project, files })
  }
  useOnLeaving(keep)

  // An iPhone has its cursor after the last word and goes there, but what is opened to be read again begins with its first.
  const field = useRef<ComponentRef<typeof TextInput>>(null)
  const isRead = useRef(IOS)
  const toFirst = () => {
    if (isRead.current) field.current?.setSelection(0, 0)
  }

  const start = () => {
    if (project === null) return
    feel('done')
    keep()
    kept.current = null
    source.add({ kind: 'task', id: taskId, text, project, files, idea: idea.id })
    close()
    router.navigate(`/task/${taskId}`)
  }
  const remove = () =>
    ask({
      ...{ title: t.ideas.removeAsk(1), why: t.ideas.removeWhy, cancel: t.cancel, yes: t.ideas.remove },
      act() {
        kept.current = null
        source.dropIdea(idea.id)
        close()
      },
    })
  const why = here ? (isThere ? null : t.ideas.needs) : t.home.gone
  return (
    <>
      <Stack.Title>{t.ideas.from(brief(idea.at, Date.now()))}</Stack.Title>
      {IOS && (
        <Stack.Toolbar placement="left" tintColor={look.text}>
          <Stack.Toolbar.Button icon={BAR.close} accessibilityLabel={t.close} onPress={close} />
        </Stack.Toolbar>
      )}
      <Stack.Toolbar placement="right" tintColor={look.text} backgroundColor={IOS ? undefined : look.card}>
        <Stack.Toolbar.Button icon={BAR.remove} accessibilityLabel={t.ideas.remove} onPress={remove} />
      </Stack.Toolbar>
      <Floor
        clear
        contentContainerStyle={{ gap: 16 }}
        floor={
          <View style={{ paddingHorizontal: SIDE, gap: 10 }}>
            <View style={{ alignItems: 'center', gap: 6 }}>
              {why && (
                <Say size="side" soft centred>
                  {why}
                </Say>
              )}
              {/* The idea is real, and only what starts with it is not. */}
              <DemoTag />
            </View>
            <Press wide off={why !== null || text === ''} label={t.ideas.start} onPress={start} testID="start-idea" />
          </View>
        }
      >
        <Writing
          testID="idea-words"
          text={now.text}
          onText={(words) => change({ text: words })}
          hint={t.add.idea}
          input={field}
          onLayout={toFirst}
          onFocus={() => {
            isRead.current = false
          }}
        />
        <Along files={files} onFiles={(turn) => setNow((before) => ({ ...before, files: turn(before.files) }))} />
        <Card style={{ paddingVertical: 2, backgroundColor: look.control }}>
          <InProject project={project} none onPick={(picked) => change({ project: picked })} />
        </Card>
      </Floor>
    </>
  )
}

export default function IdeaPage() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const t = useWords()
  const { ideas } = useWorld()
  // As it was when the page opened, so that it is still shown while the page closes behind one that is thrown away.
  const [idea] = useState(() => ideas.find((one) => one.id === id))
  if (idea) return <Open idea={idea} />
  return (
    <>
      <Stack.Title>{NO_TITLE}</Stack.Title>
      <Page clear>
        <Say soft>{t.nothingHere}</Say>
      </Page>
    </>
  )
}
