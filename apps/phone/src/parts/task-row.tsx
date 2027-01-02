import { useRouter } from 'expo-router'
import { View } from 'react-native'
import type { Task } from '@/data/world'
import { isTall } from '@/look/letters'
import { useLook } from '@/look/look'
import { useWords } from '@/words'
import type { Words } from '@/words/en'
import { brief } from '@/words/time'
import { Mark } from './mark'
import { Say, type Size } from './say'
import { Tap } from './tap'
import { V } from './v'

/** The small word at the end of the line of a task: what the task says, or when it ended. */
export const markOf = ({ mark, state, at }: Task): string | null =>
  mark ?? (state === 'done' ? brief(at, Date.now()) : null)

/** What who hears the screen gets of a task: all that the others see at once. */
export function heard(task: Task, t: Words): string {
  const { name, state, unread, now, project } = task
  return [name, t.states[state], unread ? t.isNew : null, now, markOf(task), project].filter(Boolean).join(', ')
}

/** The name of a task. While something in it is new, a point stands right behind it, apart from how the task stands. */
export function TaskName({
  task,
  size = 'strong',
  lines = 1,
  room,
}: {
  task: Task
  size?: Size
  lines?: number
  /** How wide its place is, where that is less than a row. */
  room?: number
}) {
  const look = useLook()
  // Burmese has nothing between light and heavy.
  const fontWeight = size === 'strong' || isTall(task.name) ? '600' : '500'
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7 }}>
      <Say size={size} room={room} numberOfLines={lines} style={{ flexShrink: 1, fontWeight }}>
        {task.name}
      </Say>
      {task.unread && <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: look.ember }} />}
    </View>
  )
}

/** A task in one row, in lists. */
export function TaskRow({ task }: { task: Task }) {
  const t = useWords()
  const router = useRouter()
  const mark = markOf(task)
  return (
    <Tap
      testID={`task-${task.id}`}
      onPress={() => router.navigate(`/task/${task.id}`)}
      accessibilityLabel={heard(task, t)}
      style={{ flexDirection: 'row', alignItems: 'center', gap: 13, paddingHorizontal: 14, paddingVertical: 11 }}
    >
      <V stages={task.stages} size={30} />
      <View style={{ flex: 1 }}>
        <TaskName task={task} />
        <Say size="side" soft numberOfLines={1}>
          {task.now ?? task.project}
        </Say>
      </View>
      <View style={{ alignItems: 'flex-end', gap: 3 }}>
        <Mark is={task.state} size={16} />
        {mark && (
          <Say size="small" soft style={{ fontVariant: ['tabular-nums'] }}>
            {mark}
          </Say>
        )}
      </View>
    </Tap>
  )
}
