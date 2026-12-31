import { View, type ViewStyle } from 'react-native'
import { STAGES, type Task } from '@/data/world'
import { useLook } from '@/look/look'
import { useWords } from '@/words'
import { Say } from './say'
import { V } from './v'

const SIZE = 164

/** Where the words of each block stand: beside it, and below the one at the point. */
const PLACES: readonly ViewStyle[] = [
  { right: '100%', top: 0, alignItems: 'flex-end', paddingRight: 12 },
  { right: '100%', top: SIZE * 0.36, alignItems: 'flex-end', paddingRight: 12 },
  { left: 0, right: 0, top: SIZE + 6, alignItems: 'center' },
  { left: '100%', top: SIZE * 0.36, paddingLeft: 12 },
  { left: '100%', top: 0, paddingLeft: 12 },
]

/** The big V of a task, with the name of each stage and what is known of it. */
export function Stages({ task }: { task: Task }) {
  const look = useLook()
  const t = useWords()
  const { stages, notes } = task
  const told = STAGES.map((stage, n) =>
    [t.stages[stage], t.stageIs[stages[n] ?? 'open'], notes[n]].filter(Boolean).join(' '),
  )
  return (
    <View
      accessible
      accessibilityLabel={`${t.task.way}: ${told.join(', ')}`}
      style={{ alignItems: 'center', paddingBottom: 52, paddingTop: 6 }}
    >
      <View style={{ width: SIZE, height: SIZE }}>
        <V stages={stages} size={SIZE} gaps />
        {STAGES.map((stage, n) => {
          const is = stages[n] ?? 'open'
          const colour = is === 'asks' ? look.ember : is === 'bad' ? look.bad : is === 'now' ? look.text : look.soft
          const dim = is === 'open' || is === 'skipped'
          return (
            <View
              key={stage}
              style={[{ position: 'absolute', width: n === 2 ? undefined : 96, opacity: dim ? 0.6 : 1 }, PLACES[n]]}
            >
              <Say size="side" colour={colour} numberOfLines={1} most={1.25} style={{ fontWeight: '600' }}>
                {t.stages[stage]}
              </Say>
              {notes[n] && (
                <Say size="small" soft numberOfLines={1} most={1.25} style={{ fontVariant: ['tabular-nums'] }}>
                  {notes[n]}
                </Say>
              )}
            </View>
          )
        })}
      </View>
    </View>
  )
}
