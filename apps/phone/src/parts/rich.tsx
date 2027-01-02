import { useMemo } from 'react'
import { Linking, Text, View } from 'react-native'
import { ask } from '@/lock/question'
import { type Look, useLetters, useLook } from '@/look/look'
import { useWords } from '@/words'
import type { Words } from '@/words/en'
import { blocksOf, hostOf, type Run } from '@/words/rich'
import { Say } from './say'

const MONO = process.env.EXPO_OS === 'ios' ? 'Menlo' : 'monospace'

/**
 * What an agent writes may come from a page that it read. So nothing opens before the user has seen where it leads, and
 * the whole address, and it opens in the browser of the phone, never in Vecdo.
 */
const openLink = (address: string, t: Words) =>
  ask({
    ...{ title: t.link.ask(hostOf(address) ?? ''), why: address, cancel: t.cancel, yes: t.link.open, severe: false },
    act: () => Linking.openURL(address).catch(() => {}),
  })

/** No part of its own, so that the text around it finds the words that its lines have to be high enough for. */
const drawn = (runs: readonly Run[], small: number, look: Look, t: Words) =>
  runs.map(({ text, strong, code, link }, n) => (
    <Text
      // biome-ignore lint/suspicious/noArrayIndexKey: the runs of a text are made anew with it
      key={n}
      allowFontScaling={false}
      {...(link && { onPress: () => openLink(link, t), accessibilityRole: 'link' as const })}
      style={[
        strong && { fontWeight: '600' },
        code && { fontFamily: MONO, fontSize: small, backgroundColor: look.control },
        link !== undefined && { textDecorationLine: 'underline' },
      ]}
    >
      {text}
    </Text>
  ))

/** A command or some code, as it is written and with nothing left out. */
export function Code({ text }: { text: string }) {
  const look = useLook()
  return (
    <View style={{ padding: 11, borderRadius: 12, backgroundColor: look.control }}>
      <Say selectable size="small" style={{ fontFamily: MONO }}>
        {text}
      </Say>
    </View>
  )
}

/** What an agent wrote, with what is strong in it, its lists and its code. */
export function Rich({ text }: { text: string }) {
  const look = useLook()
  const small = useLetters()(14, '').fontSize
  const t = useWords()
  const blocks = useMemo(() => blocksOf(text), [text])
  return (
    <View style={{ gap: 7 }}>
      {blocks.map((block, n) => {
        const key = `${n} ${block.kind}`
        if (block.kind === 'code') return <Code key={key} text={block.text} />
        if (block.kind === 'item') {
          return (
            <View key={key} style={{ flexDirection: 'row', gap: 8, paddingLeft: block.deep * 16 }}>
              <Say soft style={{ minWidth: 12, fontVariant: ['tabular-nums'] }}>
                {block.mark}
              </Say>
              <Say selectable style={{ flex: 1 }}>
                {drawn(block.runs, small, look, t)}
              </Say>
            </View>
          )
        }
        return (
          <Say
            key={key}
            selectable
            size={block.kind === 'title' ? 'strong' : 'text'}
            soft={block.kind === 'quote'}
            accessibilityRole={block.kind === 'title' ? 'header' : undefined}
          >
            {drawn(block.runs, small, look, t)}
          </Say>
        )
      })}
    </View>
  )
}
