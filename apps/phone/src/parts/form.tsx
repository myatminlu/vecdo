import { FieldGroup, Icon, ListItem, RNHostView, Switch, Text } from '@expo/ui'
import type { ReactElement, ReactNode } from 'react'
import { PixelRatio, type StyleProp, type ViewStyle } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { BAR, type BarIcon } from '@/look/bar-icons'
import { fontOf, isTall, lineOf, whole } from '@/look/letters'
import { type Look, useLook } from '@/look/look'
import { HAS_GLASS } from './glass'
import { Host } from './host'
import { named, picked } from './named'
import { switched } from './switched'
import { below, written } from './written'

const ANDROID = process.env.EXPO_OS === 'android'

/**
 * A page of settings, as each system draws it: a grouped list of SwiftUI, or a connected one of Material 3. What stands
 * in it has to be a `FieldGroup.Section` with what the functions below make, because the system looks at its rows
 * themselves and not at a part around them.
 */
export function Form({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  const look = useLook()
  const { bottom } = useSafeAreaInsets()
  return (
    <Host style={[{ flex: 1 }, style]}>
      <FieldGroup style={ANDROID ? { backgroundColor: look.ground } : undefined}>
        {children}
        {/* The iPhone keeps the end of the screen free itself. */}
        {ANDROID && <FieldGroup.Section style={{ height: bottom }}>{null}</FieldGroup.Section>}
      </FieldGroup>
    </Host>
  )
}

/** About how wide a row is for its words, beside what stands at its start and its end. */
const ROW = 240
/** Words as their lines may end in a row, and how who hears the screen hears them. */
function inRow(text: string, size: number) {
  const said = whole(text, ROW / (size * PixelRatio.getFontScale()))
  return { said, heard: said === text ? [] : named(text) }
}

interface Drawn {
  size?: number
  colour?: string
  /** What stands right above it in the same row. */
  above?: string
}

/** Words in a form. Those of Burmese need more room than both systems give them: on the iPhone `Host` sees to that. */
function words(text: string, look: Look, { size = 16, colour, above }: Drawn = {}): ReactElement {
  const drawn = { fontSize: size, lineHeight: lineOf(size, text), color: colour ?? look.text, ...fontOf(text) }
  const { said, heard } = inRow(text, size)
  return (
    <Text
      textStyle={ANDROID ? drawn : { color: colour }}
      modifiers={[...written(text), ...heard, ...(above === undefined ? [] : below(text, above))]}
    >
      {said}
    </Text>
  )
}

interface Row {
  key?: string
  label: string
  /** Smaller, below it. */
  under?: string
  /** At the end of the row. */
  side?: string
  icon?: BarIcon
  /** What stands before it in the place of an icon, drawn by the app. */
  drawn?: ReactElement
  /** Whether it is chosen, for a row of which one or more are. */
  chosen?: boolean
  /** More than one may be. */
  many?: boolean
  /** What takes something away. */
  severe?: boolean
  onPress?: () => void
}

export function row(
  { key, label, under, side, icon, drawn, chosen, many = false, severe, onPress }: Row,
  look: Look,
): ReactElement {
  const leading = drawn ? (
    ANDROID ? (
      <RNHostView matchContents>{drawn}</RNHostView>
    ) : (
      drawn
    )
  ) : icon ? (
    <Icon name={BAR[icon]} size={ANDROID ? 22 : 17} color={severe ? look.bad : look.soft} />
  ) : undefined
  return (
    <ListItem
      key={key ?? label}
      {...(chosen !== undefined && onPress ? picked(chosen, onPress, many) : { onPress })}
      leading={leading}
      supportingText={
        under === undefined ? undefined : words(under, look, { size: 14, colour: look.soft, above: label })
      }
      trailing={
        // Android draws nothing that comes into a row later, so the sign is always there, and is only not seen.
        chosen !== undefined ? (
          <Icon name={BAR.done} size={ANDROID ? 22 : 16} color={chosen ? look.text : 'transparent'} />
        ) : side === undefined ? undefined : (
          words(side, look, { size: 14, colour: look.soft })
        )
      }
    >
      {words(label, look, { colour: severe ? look.bad : undefined })}
    </ListItem>
  )
}

/** A row that is on or off. */
export function toggle(
  label: string,
  on: boolean,
  onTurn: (on: boolean) => void,
  look: Look,
  off = false,
): ReactElement {
  return switched({ label, words: words(label, look), on, onTurn, off })
}

/** What a section is called, above it: as each system writes the `title` of one, which takes no other font. */
export function heading(text: string, look: Look): ReactElement {
  const drawn = {
    ...{ fontSize: 16, fontWeight: '500' as const, letterSpacing: 0.15, color: look.soft },
    ...{ lineHeight: isTall(text) ? lineOf(16, text) : 24, ...fontOf(text, true) },
  }
  return (
    <FieldGroup.SectionHeader key="heading">
      <Text textStyle={ANDROID ? drawn : undefined} modifiers={written(text, HAS_GLASS ? 'headline' : 'footnote')}>
        {text}
      </Text>
    </FieldGroup.SectionHeader>
  )
}

/** What stands below a section, in small letters. */
export function note(text: string, look: Look): ReactElement {
  const { said, heard } = inRow(text, 13)
  return (
    <FieldGroup.SectionFooter key="note">
      {ANDROID ? (
        words(text, look, { size: 13, colour: look.soft })
      ) : (
        <Text modifiers={[...written(text, 'footnote'), ...heard]}>{said}</Text>
      )}
    </FieldGroup.SectionFooter>
  )
}

/** A switch alone, beside what it turns on. */
export function Turn({
  on,
  onTurn,
  label,
  off = false,
}: {
  on: boolean
  onTurn: (on: boolean) => void
  label: string
  off?: boolean
}) {
  return (
    <Host matchContents>
      <Switch value={on} onValueChange={onTurn} disabled={off} modifiers={named(label)} />
    </Host>
  )
}

export const { Section } = FieldGroup
