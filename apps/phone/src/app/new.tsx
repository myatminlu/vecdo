import { randomUUID } from 'expo-crypto'
import { Stack, useLocalSearchParams, useRouter } from 'expo-router'
import { useState } from 'react'
import { View } from 'react-native'
import { moveUnsent, NEW_IDEA, setFiles, setUnsent, useUnsent } from '@/data/drafts'
import { useIsHere, useSource, useWorld } from '@/data/source'
import type { Kind } from '@/data/world'
import { BAR } from '@/look/bar-icons'
import { SIDE, useLook } from '@/look/look'
import { Card, Line } from '@/parts/card'
import { DemoTag } from '@/parts/chips'
import { Choice } from '@/parts/choice'
import { Floor } from '@/parts/floor'
import { Press } from '@/parts/press'
import { Say } from '@/parts/say'
import { Segments } from '@/parts/segments'
import { Along, InProject, Writing } from '@/parts/writing'
import { feel } from '@/phone/feel'
import { useWords } from '@/words'

const IOS = process.env.EXPO_OS === 'ios'
const KINDS = ['task', 'idea', 'automation', 'project'] as const satisfies readonly (keyof Kind)[]
const PLACES = { idea: '/ideas', automation: '/library/automations', project: '/library/projects' } as const

/**
 * Something new, in the words of the user. Opened for one kind it is about that alone, and else the user picks one. What
 * they wrote stays when they close it, until it is made.
 */
export default function New() {
  const asked = useLocalSearchParams<{ kind?: string; project?: string }>()
  const only = KINDS.find((one) => one === asked.kind)
  const look = useLook()
  const t = useWords()
  const router = useRouter()
  const source = useSource()
  const here = useIsHere()
  const { projects } = useWorld()
  const [kind, setKind] = useState<keyof Kind>(only ?? 'task')
  const [chosen, setChosen] = useState(() => projects.find(({ name }) => name === asked.project)?.name ?? null)
  const [when, setWhen] = useState(0)
  const [may, setMay] = useState(0)
  // Once for this page, so that pressing twice makes one.
  const [id] = useState(randomUUID)
  // An idea has a draft of its own, because it alone outlives the app, and so has a project, which is only a name.
  const draftOf = (one: keyof Kind) => (one === 'idea' ? NEW_IDEA : only || one === 'project' ? `new-${one}` : 'new')
  // What it was before it became a project: there are the words that the next kind goes on with.
  const [written, setWritten] = useState(kind)
  const draft = draftOf(kind)
  const { text, files } = useUnsent(draft)
  const takesFiles = kind === 'task' || kind === 'idea'
  // Only an idea may be for no project, and only an idea waits on the phone while the computer is away.
  const project = chosen ?? projects[0]?.name ?? null
  const possible = kind === 'idea' || (here && (kind === 'project' || project !== null))
  const ready = possible && (text.trim() !== '' || (takesFiles && files.length > 0))

  /** Who finds that it is something else has written it already. */
  const become = (next: keyof Kind) => {
    if (next !== 'project') {
      if (written !== 'project') moveUnsent(draftOf(written), draftOf(next))
      setWritten(next)
    }
    setKind(next)
  }
  const make = () => {
    if (!ready) return
    feel('done')
    const words = text.trim() || (files[0]?.name ?? '')
    if (kind === 'idea') source.add({ kind, id, text: words, project: chosen, files })
    else if (kind === 'project') source.add({ kind, id, text: words })
    else if (project === null) return
    else if (kind === 'task') source.add({ kind, id, text: words, project, files, idea: null })
    else source.add({ kind, id, text: words, project, when, may })
    setUnsent(draft, { text: '', files: [] })
    router.back()
    // It shows what was made, which says more than a word that it was. Whoever noted an idea beside a task stays there.
    if (kind === 'task') router.push(`/task/${id}`)
    else if (!only || kind !== 'idea') router.navigate(PLACES[kind])
  }
  const main = { task: t.add.start, idea: t.add.keep, automation: t.add.turnOn, project: t.add.addIt }[kind]
  const why = kind === 'automation' ? t.add.codeMac : kind === 'project' ? t.add.folderMac : null
  return (
    <>
      <Stack.Title>{only ? t.add.names[only] : t.add.title}</Stack.Title>
      {IOS && (
        <Stack.Toolbar placement="left" tintColor={look.text}>
          <Stack.Toolbar.Button icon={BAR.close} accessibilityLabel={t.close} onPress={() => router.back()} />
        </Stack.Toolbar>
      )}
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.View hidesSharedBackground hidden={kind === 'idea'}>
          <DemoTag />
        </Stack.Toolbar.View>
      </Stack.Toolbar>
      <Floor
        clear
        contentContainerStyle={{ gap: 16 }}
        floor={
          <View style={{ paddingHorizontal: SIDE }}>
            <Press wide off={!ready} label={main} onPress={make} testID="make" />
          </View>
        }
      >
        {!only && (
          <Segments
            names={KINDS.map((one) => t.add.kinds[one])}
            at={KINDS.indexOf(kind)}
            onPick={(at) => become(KINDS[at] ?? 'task')}
            testID="kinds"
          />
        )}
        <Writing
          testID="what"
          text={text}
          onText={(words) => setUnsent(draft, { text: words })}
          hint={t.add[kind]}
          autoFocus
          line={kind === 'project'}
        />
        {takesFiles && <Along files={files} onFiles={(change) => setFiles(draft, change)} />}
        {kind !== 'project' && (
          <Card style={{ paddingVertical: 2, backgroundColor: look.control }}>
            <InProject project={kind === 'idea' ? chosen : project} none={kind === 'idea'} onPick={setChosen} />
            {kind === 'automation' && (
              <>
                <Line from={16} />
                <Choice name={t.add.when} options={t.add.whens} at={when} onPick={setWhen} />
                <Line from={16} />
                <Choice name={t.add.may} options={t.add.mays} at={may} onPick={setMay} />
              </>
            )}
          </Card>
        )}
        {why && (
          <Say size="side" soft style={{ paddingHorizontal: 4 }}>
            {why}
          </Say>
        )}
      </Floor>
    </>
  )
}
