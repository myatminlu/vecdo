import check from '@expo/material-symbols/check.xml'
import {
  FilterChip,
  FlowRow,
  Icon,
  SegmentedButton,
  SingleChoiceSegmentedButtonRow,
  Text,
} from '@expo/ui/jetpack-compose'
import { height, testID as named } from '@expo/ui/jetpack-compose/modifiers'
import { fontOf } from '@/look/letters'
import { TOUCH, useLetters } from '@/look/look'
import { Host } from './host'
import type { SegmentsProps } from './segments'

/** So many fit beside each other with their names whole. */
const BESIDE = 3

/**
 * One of a few, as Material 3 shows it: segmented buttons, or chips where these would cut off the names. The segmented
 * ones all have the same height, because Burmese stands taller than English, and one beside the other would not fit.
 */
export function Segments({ names, at, onPick, testID }: SegmentsProps) {
  const called = (n: number) => (testID ? [named(`${testID}-${n}`)] : [])
  // Material makes a line as high as the font for Burmese asks, and cuts off what does not fit between its edges.
  const { fontSize } = useLetters()(14, '')
  const high = Math.max(TOUCH, Math.ceil(fontSize * 1.8) + 16)
  return (
    <Host matchContents={{ vertical: true }}>
      {names.length > BESIDE ? (
        <FlowRow horizontalArrangement={{ spacedBy: 8 }}>
          {names.map((name, n) => (
            <FilterChip key={name} selected={n === at} onClick={() => onPick(n)} modifiers={called(n)}>
              <FilterChip.Label>
                <Text maxLines={1} style={fontOf(name)}>
                  {name}
                </Text>
              </FilterChip.Label>
              {n === at && (
                <FilterChip.LeadingIcon>
                  <Icon source={check} size={18} />
                </FilterChip.LeadingIcon>
              )}
            </FilterChip>
          ))}
        </FlowRow>
      ) : (
        <SingleChoiceSegmentedButtonRow>
          {names.map((name, n) => (
            <SegmentedButton
              key={name}
              selected={n === at}
              onClick={() => onPick(n)}
              modifiers={[height(high), ...called(n)]}
            >
              <SegmentedButton.Label>
                <Text maxLines={1} style={fontOf(name)}>
                  {name}
                </Text>
              </SegmentedButton.Label>
            </SegmentedButton>
          ))}
        </SingleChoiceSegmentedButtonRow>
      )}
    </Host>
  )
}
