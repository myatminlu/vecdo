import { useState } from 'react'
import { View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { setBoard, setFilter, useBoard } from '@/data/board'
import { useWorld } from '@/data/source'
import { chosenIn, filtered, NO_FILTER } from '@/data/views'
import { AGENTS, STATES } from '@/data/world'
import { projectColour, SIDE, useLook } from '@/look/look'
import { Form, heading, row, Section, toggle } from '@/parts/form'
import { Mark } from '@/parts/mark'
import { useClose } from '@/parts/page'
import { Press } from '@/parts/press'
import { Square } from '@/parts/wordmark'
import { feel } from '@/phone/feel'
import { useWords } from '@/words'

const turned = <T,>(list: readonly T[], one: T): T[] =>
  list.includes(one) ? list.filter((other) => other !== one) : [...list, one]

/** Which tasks the board shows. It changes at once, so that the number at the end says what each choice does. */
export default function FilterPage() {
  const look = useLook()
  const t = useWords()
  const close = useClose()
  const { bottom } = useSafeAreaInsets()
  const { tasks, projects } = useWorld()
  const { filter } = useBoard()
  const [height, setHeight] = useState(80)
  const agents = AGENTS.filter((agent) => tasks.some((task) => task.agent === agent))
  const pick = (change: Parameters<typeof setFilter>[0]) => {
    feel('pick')
    setFilter(change)
  }
  return (
    <View style={{ flex: 1 }}>
      <Form style={{ marginBottom: height }}>
        <Section>
          {heading(t.board.state, look)}
          {STATES.map((state) =>
            row(
              {
                ...{ key: state, label: t.states[state], drawn: <Mark is={state} size={20} /> },
                ...{
                  many: true,
                  chosen: filter.states.includes(state),
                  onPress: () => pick({ states: turned(filter.states, state) }),
                },
              },
              look,
            ),
          )}
        </Section>
        <Section>
          {heading(t.project, look)}
          {projects.map(({ name }, place) =>
            row(
              {
                ...{ label: name, drawn: <Square colour={projectColour(place)} size={14} /> },
                ...{
                  many: true,
                  chosen: filter.projects.includes(name),
                  onPress: () => pick({ projects: turned(filter.projects, name) }),
                },
              },
              look,
            ),
          )}
        </Section>
        {agents.length > 1 && (
          <Section>
            {heading(t.board.agent, look)}
            {agents.map((label) =>
              row(
                {
                  label,
                  many: true,
                  chosen: filter.agents.includes(label),
                  onPress: () => pick({ agents: turned(filter.agents, label) }),
                },
                look,
              ),
            )}
          </Section>
        )}
        <Section>{toggle(t.board.unread, filter.unread, (unread) => setFilter({ unread }), look)}</Section>
      </Form>
      <View
        onLayout={({ nativeEvent }) => setHeight(nativeEvent.layout.height)}
        style={{
          ...{ position: 'absolute', left: 0, right: 0, bottom: 0, gap: 4 },
          ...{ paddingHorizontal: SIDE, paddingTop: 8, paddingBottom: bottom + 8 },
        }}
      >
        <Press wide label={t.board.show(filtered(tasks, filter).length)} onPress={close} testID="show" />
        {chosenIn(filter) > 0 && (
          <View style={{ alignItems: 'center' }}>
            <Press
              kind="quiet"
              label={t.board.clear}
              onPress={() => setBoard({ filter: { ...NO_FILTER, words: filter.words } })}
            />
          </View>
        )}
      </View>
    </View>
  )
}
