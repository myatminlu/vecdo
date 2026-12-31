import { useRouter } from 'expo-router'
import { View } from 'react-native'
import { useWorld } from '@/data/source'
import { columnOf } from '@/data/views'
import { projectColour, useLook } from '@/look/look'
import { AddHere } from '@/parts/add-here'
import { Card, Line } from '@/parts/card'
import { Mark } from '@/parts/mark'
import { Page } from '@/parts/page'
import { Say } from '@/parts/say'
import { Sign } from '@/parts/sign'
import { Tap } from '@/parts/tap'
import { Square } from '@/parts/wordmark'
import { useWords } from '@/words'

export default function Projects() {
  const look = useLook()
  const t = useWords()
  const router = useRouter()
  const { projects, tasks } = useWorld()
  return (
    <View style={{ flex: 1 }} collapsable={false}>
      <Page under={76}>
        {projects.length > 0 && (
          <Card style={{ paddingVertical: 4 }}>
            {projects.map(({ name }, place) => {
              const own = tasks.filter(({ project }) => project === name)
              const turn = own.filter(({ state }) => columnOf(state) === 'you').length
              const working = own.filter(({ state }) => state === 'working').length
              const told = [turn > 0 && `${turn} ${t.home.turn}`, working > 0 && `${working} ${t.home.now}`]
              return (
                <View key={name}>
                  {place > 0 && <Line from={44} />}
                  <Tap
                    testID={`project-${name}`}
                    onPress={() => router.navigate(`/library/project/${encodeURIComponent(name)}`)}
                    accessibilityLabel={[name, ...told].filter(Boolean).join(', ')}
                    style={{
                      flexDirection: 'row',
                      alignItems: 'center',
                      gap: 14,
                      minHeight: 58,
                      paddingHorizontal: 16,
                      paddingVertical: 10,
                    }}
                  >
                    <Square colour={projectColour(place)} size={14} />
                    <Say size="strong" numberOfLines={1} style={{ flex: 1 }}>
                      {name}
                    </Say>
                    {turn > 0 && <Some is="you" n={turn} />}
                    {working > 0 && <Some is="working" n={working} />}
                    <Sign name="next" size={15} colour={look.soft} />
                  </Tap>
                </View>
              )
            })}
          </Card>
        )}
        {projects.length === 0 && <Say soft>{t.nothingHere}</Say>}
      </Page>
      <AddHere kind="project" />
    </View>
  )
}

function Some({ is, n }: { is: 'you' | 'working'; n: number }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
      <Mark is={is} size={15} />
      <Say size="side" style={{ fontVariant: ['tabular-nums'] }}>
        {n}
      </Say>
    </View>
  )
}
