import check from '@expo/material-symbols/check.xml'
import { FilterChip, FlowRow, Icon, Text } from '@expo/ui/jetpack-compose'
import { testID as named } from '@expo/ui/jetpack-compose/modifiers'
import { fontOf } from '@/look/letters'
import { Host } from './host'
import type { SegmentsProps } from './segments'

/** One of a few, as Material 3 shows it: chips, because its segmented buttons would cut off the names of four. */
export function Segments({ names, at, onPick, testID }: SegmentsProps) {
  return (
    <Host matchContents={{ vertical: true }}>
      <FlowRow horizontalArrangement={{ spacedBy: 8 }}>
        {names.map((name, n) => (
          <FilterChip
            key={name}
            selected={n === at}
            onClick={() => onPick(n)}
            modifiers={testID ? [named(`${testID}-${n}`)] : []}
          >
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
    </Host>
  )
}
