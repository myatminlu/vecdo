import { Children, cloneElement, isValidElement, type ReactElement, type ReactNode } from 'react'
import { type StyleProp, StyleSheet, Text, type TextProps, type TextStyle } from 'react-native'
import { longestIn, partsOf, wordsIn } from '@/look/letters'

// How an iPhone gets to draw Burmese. The font of the system has none of these letters, so it takes them from another one,
// which needs lines of nearly twice the height. In a line that is less high than that, React Native moves all letters up by
// the heights of the first font, and what stands above those of the first line is cut off. Asked for the other font itself
// it moves nothing: the lines stand where that font wants them, and only need room above.

const FONT = 'Noto Sans Myanmar'
/** Of its letters so much stands above a line of 1.65 times their size. It is given to the text and taken from what follows. */
const OVER = 0.315
/** A path or an address that is wider than its place is broken, and a line with nothing else would stand somewhere else. */
const ROOM = 180
/** How wide a letter is, for its size. */
const WIDE = 0.55

interface Lines {
  fontSize: number
  lineHeight: number
}

/** Code has a font of its own, also for its spaces. */
const isCode = ({ props }: ReactElement<TextProps>) => StyleSheet.flatten(props.style)?.fontFamily !== undefined

/** The words with nothing between those of code, so that they count as one. */
const joined = (children: ReactNode): string =>
  Children.toArray(children)
    .map((child) => {
      if (!isValidElement<TextProps>(child)) return wordsIn(child)
      return isCode(child) ? wordsIn(child).replace(/\s/g, '_') : joined(child.props.children)
    })
    .join('')

/** The same words, with the font of the system for all that is not Burmese. */
function inTwoFonts(children: ReactNode, last: boolean): ReactNode[] {
  const all = Children.toArray(children)
  return all.flatMap((child, at): ReactNode[] => {
    const ends = last && at === all.length - 1
    if (isValidElement<TextProps>(child)) {
      if (isCode(child)) return ends ? [child, ' '] : [child]
      return [cloneElement(child, {}, ...inTwoFonts(child.props.children, ends))]
    }
    return partsOf(wordsIn(child), ends).map(({ text, other }, n) =>
      other ? (
        // biome-ignore lint/suspicious/noArrayIndexKey: the parts of a text are made anew with it
        <Text key={`${at} ${n}`} allowFontScaling={false} style={{ fontFamily: 'system-ui' }}>
          {text}
        </Text>
      ) : (
        text
      ),
    )
  })
}

/** Burmese words, also with others among them, and how their lines stand. */
export function inBurmese(
  children: ReactNode,
  { fontSize, lineHeight }: Lines,
  style: StyleProp<TextStyle>,
  room = ROOM,
) {
  const isBroken = longestIn(joined(children)) * fontSize * WIDE > room
  // Then each line is as high as its letters need, which is uneven but cuts nothing off.
  if (isBroken || StyleSheet.flatten(style)?.fontFamily !== undefined) return { children, lines: { fontSize } }
  const above = fontSize * OVER
  const lines = { fontFamily: FONT, fontSize, lineHeight, paddingTop: above, marginBottom: -above }
  return { children: inTwoFonts(children, true), lines }
}
