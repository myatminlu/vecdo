import { View } from 'react-native'
import { useSource, useWorld } from '@/data/source'
import { projectColour, useLook } from '@/look/look'
import { AddHere } from '@/parts/add-here'
import { Card } from '@/parts/card'
import { Turn } from '@/parts/form'
import { Page } from '@/parts/page'
import { Say } from '@/parts/say'
import { Square } from '@/parts/wordmark'
import { useWords } from '@/words'

export default function Automations() {
  const look = useLook()
  const t = useWords()
  const source = useSource()
  const { automations, projects, computer } = useWorld()
  return (
    <View style={{ flex: 1 }} collapsable={false}>
      <Page under={76}>
        {automations.map(({ id, name, when, may, project, on, runs }) => (
          <Card key={id} style={{ padding: 15, gap: 10 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
              <View style={{ flex: 1, opacity: on ? 1 : 0.6 }}>
                <Say size="strong">{name}</Say>
                <Say size="side" soft>
                  {when} · {may}
                </Say>
              </View>
              <Turn label={name} on={on} off={computer.is !== 'here'} onTurn={(turns) => source.turn(id, turns)} />
            </View>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7 }}>
              <Square colour={projectColour(projects.findIndex((one) => one.name === project))} />
              <Say size="small" soft style={{ flex: 1 }}>
                {project}
              </Say>
              {runs.length > 0 && (
                <View
                  accessible
                  accessibilityLabel={t.library.lastRuns(runs.filter(Boolean).length, runs.length)}
                  style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}
                >
                  {runs.map((well, n) => (
                    <View
                      // biome-ignore lint/suspicious/noArrayIndexKey: the runs are one after the other, and nothing else
                      key={n}
                      style={{
                        ...{ width: 7, height: well ? 7 : 13, borderRadius: 4 },
                        backgroundColor: well ? look.good : look.bad,
                      }}
                    />
                  ))}
                </View>
              )}
            </View>
          </Card>
        ))}
        {automations.length === 0 && <Say soft>{t.nothingHere}</Say>}
        <Say size="small" soft style={{ paddingHorizontal: 4 }}>
          {t.add.codeMac}
        </Say>
      </Page>
      <AddHere kind="automation" />
    </View>
  )
}
