import { randomUUID } from 'expo-crypto'
import { Stack, useLocalSearchParams, useRouter } from 'expo-router'
import { useState } from 'react'
import { View } from 'react-native'
import { isNothing, moveUnsent, NEW_IDEA, setFiles, setUnsent, unsentAt, useUnsent } from '@/data/drafts'
import { useIsHere, useSource, useWorld } from '@/data/source'
import type { Kind } from '@/data/world'
import { BAR } from '@/look/bar-icons'
import { SIDE, useLook } from '@/look/look'
import { Card, Line } from '@/parts/card'
import { DemoTag } from '@/parts/chips'
import { Choice } from '@/parts/choice'
import { Floor } from '@/parts/floor'
import { useClose } from '@/parts/page'
import { Press } from '@/parts/press'
import { Say } from '@/parts/say'
import { Segments } from '@/parts/segments'
import { Title } from '@/parts/title'
import { Along, InProject, Writing } from '@/parts/writing'
import { feel } from '@/phone/feel'
import { useWords } from '@/words'

const IOS = process.env.EXPO_OS === 'ios'
/** Where what is written here waits, as long as it was never an idea. */
const NEW = 'new'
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
  const close = useClose()
  const source = useSource()
  const here = useIsHere()
  const { projects } = useWorld()
  // Whoever closed it over an idea that they had not kept yet finds that again.
  const [kind, setKind] = useState<keyof Kind>(
    () => only ?? (isNothing(unsentAt(NEW)) && !isNothing(unsentAt(NEW_IDEA)) ? 'idea' : 'task'),
  )
  const [chosen, setChosen] = useState(() => projects.find(({ name }) => name === asked.project)?.name ?? null)
  const [when, setWhen] = useState(0)
  const [may, setMay] = useState(0)
  // Once for this page, so that pressing twice makes one.
  const [id] = useState(randomUUID)
  // Where the words wait, whichever kind they are for. An idea has a place of its own, because it alone outlives the app, and
  // so has a project, which is only a name.
  const [place, setPlace] = useState(kind === 'idea' ? NEW_IDEA : only ? `new-${only}` : NEW)
  const draft = kind === 'project' ? 'new-project' : place
  const { text, files } = useUnsent(draft)
  const takesFiles = kind === 'task' || kind === 'idea'
  // Only an idea may be for no project, and only an idea waits on the phone while the computer is away.
  const project = chosen ?? projects[0]?.name ?? null
  const possible = kind === 'idea' || (here && (kind === 'project' || project !== null))
  const ready = possible && (text.trim() !== '' || (takesFiles && files.length > 0))

  /** Who finds that it is something else has written it already. What was an idea once stays where that outlives the app. */
  const become = (next: keyof Kind) => {
    if (next === 'idea') {
      moveUnsent(place, NEW_IDEA)
      setPlace(NEW_IDEA)
    } else if (isNothing(unsentAt(place))) setPlace(NEW)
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
    close()
    // It shows what was made, which says more than a word that it was. Whoever noted an idea beside a task stays there.
    if (kind === 'task') router.navigate(`/task/${id}`)
    else if (!only || kind !== 'idea') router.navigate(PLACES[kind])
  }
  const main = { task: t.add.start, idea: t.add.keep, automation: t.add.turnOn, project: t.add.addIt }[kind]
  const why = kind === 'automation' ? t.add.codeMac : kind === 'project' ? t.add.folderMac : null
  return (
    <>
      <Title>{only ? t.add.names[only] : t.add.title}</Title>
      {IOS && (
        <Stack.Toolbar placement="left" tintColor={look.text}>
          <Stack.Toolbar.Button icon={BAR.close} accessibilityLabel={t.close} onPress={close} />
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
