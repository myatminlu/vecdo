import { memo, useEffect, useRef } from 'react'
import { Animated, Easing, View } from 'react-native'
import { useTask } from '@/data/source'
import type { Draft, Item } from '@/data/world'
import { useLook } from '@/look/look'
import { useStill } from '@/look/still'
import { useWords } from '@/words'
import { Between, Mine, Theirs } from './bubbles'
import { Card } from './card'
import { Press } from './press'
import { Say } from './say'
import { Sign } from './sign'
import { TaskRow } from './task-row'

/** Three points that say that something comes. */
export function Dots({ size = 7, label }: { size?: number; label?: string }) {
  const look = useLook()
  const still = useStill()
  const beat = useRef(new Animated.Value(0)).current
  useEffect(() => {
    if (still) return
    const going = Animated.loop(
      Animated.timing(beat, {
        toValue: 3,
        duration: 1100,
        easing: Easing.linear,
        useNativeDriver: true,
        isInteraction: false,
      }),
    )
    going.start()
    return () => going.stop()
  }, [beat, still])
  return (
    <View
      accessible={label !== undefined}
      accessibilityLabel={label}
      style={{ flexDirection: 'row', gap: size * 0.75, paddingVertical: label ? 9 : 0 }}
    >
      {[0, 1, 2].map((n) => (
        <Animated.View
          key={n}
          style={{
            ...{ width: size, height: size, borderRadius: size / 2, backgroundColor: look.soft },
            opacity: still
              ? 0.7
              : beat.interpolate({ inputRange: [0, n, n + 0.5, n + 1, 3.01], outputRange: [0.3, 0.3, 1, 0.3, 0.3] }),
          }}
        />
      ))}
    </View>
  )
}

/** The task that the bot started for what the user said. */
export function Started({ taskId, before }: { taskId: string; before?: () => void }) {
  const task = useTask(taskId)
  if (!task) return null
  return (
    <Card style={{ paddingVertical: 5 }}>
      <TaskRow task={task} before={before} />
    </Card>
  )
}

function Step({ does, runs }: Extract<Item, { kind: 'step' }>) {
  const look = useLook()
  const [now, then] = useWords().bot[does]
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
      <View style={{ width: 16, alignItems: 'center' }}>
        {runs ? <Dots size={3} /> : <Sign name="done" size={13} colour={look.soft} />}
      </View>
      <Say size="side" soft style={{ flex: 1 }}>
        {runs ? now : then}
      </Say>
    </View>
  )
}

/** One thing in the chat of the bot. */
export const InChat = memo(function InChat({ item }: { item: Item }) {
  const t = useWords()
  if (item.kind === 'said') return <Mine text={item.text} files={item.files} side={item.read ? null : t.task.sent} />
  if (item.kind === 'step') return <Step {...item} />
  if (item.kind === 'note') return <Between>{item.text}</Between>
  return (
    <View style={{ gap: 12 }}>
      <Theirs text={item.text} />
      {item.taskId !== null && <Started taskId={item.taskId} />}
    </View>
  )
})

/** What the user wrote while the computer was not there. */
export function Unsent({
  draft: { text, files, late },
  onAgain,
  onDrop,
}: {
  draft: Draft
  onAgain: () => void
  onDrop: () => void
}) {
  const t = useWords()
  return (
    <View style={{ gap: 2 }}>
      <Mine faint text={text} files={files} side={late ? t.bot.late : t.bot.waits} />
      <View style={{ flexDirection: 'row', justifyContent: 'flex-end', gap: 4 }}>
        <Press kind="quiet" label={t.bot.drop} onPress={onDrop} />
        {late && <Press kind="quiet" label={t.sendNow} onPress={onAgain} />}
      </View>
    </View>
  )
}
