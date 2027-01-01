import { useLocalSearchParams } from 'expo-router'
import { View } from 'react-native'
import { useWorld } from '@/data/source'
import { countsOf, inOrder } from '@/data/views'
import { THIRD } from '@/look/letters'
import { projectColour, useLook } from '@/look/look'
import { AddHere } from '@/parts/add-here'
import { Card, Line } from '@/parts/card'
import { Page } from '@/parts/page'
import { Say } from '@/parts/say'
import { TaskRow } from '@/parts/task-row'
import { Title } from '@/parts/title'
import { Square } from '@/parts/wordmark'
import { useWords } from '@/words'

/** One project: how it stands in three numbers, and its tasks. */
export default function ProjectPage() {
  const { name } = useLocalSearchParams<{ name: string }>()
  const look = useLook()
  const t = useWords()
  const { tasks, projects } = useWorld()
  const place = projects.findIndex((project) => project.name === name)
  const own = inOrder(tasks.filter(({ project }) => project === name))
  const { turn, working, today } = countsOf(own, Date.now())
  const counts = [
    { n: turn, name: t.home.turn, colour: look.ember },
    { n: working, name: t.home.now, colour: look.text },
    { n: today, name: t.home.today, colour: look.text },
  ]
  return (
    <View style={{ flex: 1 }} collapsable={false}>
      <Title>{name}</Title>
      <Page>
        <View style={{ flexDirection: 'row' }}>
          {counts.map(({ n, name: words, colour }) => (
            <View key={words} accessible accessibilityLabel={`${n} ${words}`} style={{ flex: 1, alignItems: 'center' }}>
              <Say size="count" colour={n > 0 ? colour : look.soft}>
                {n}
              </Say>
              <Say size="side" soft centred room={THIRD}>
                {words}
              </Say>
            </View>
          ))}
        </View>
        {own.length > 0 && place >= 0 && (
          <Card style={{ paddingVertical: 5 }}>
            {own.map((task, n) => (
              <View key={task.id}>
                {n > 0 && <Line from={57} />}
                <TaskRow task={task} />
              </View>
            ))}
          </Card>
        )}
        {own.length === 0 && (
          <View style={{ alignItems: 'center', gap: 12, paddingTop: 30 }}>
            <Square colour={projectColour(Math.max(place, 0))} size={44} />
            <Say soft>{t.nothingHere}</Say>
          </View>
        )}
      </Page>
      {place >= 0 && <AddHere kind="task" project={name} label={t.library.startHere} />}
    </View>
  )
}
