import SegmentedControl from '@expo/ui/community/segmented-control'
import { useLook } from '@/look/look'

export interface SegmentsProps {
  names: readonly string[]
  /** Which one is chosen. */
  at: number
  onPick: (at: number) => void
  testID?: string
}

/** One of a few, as the system shows it: a segmented control on the iPhone. */
export function Segments({ names, at, onPick, testID }: SegmentsProps) {
  const look = useLook()
  return (
    <SegmentedControl
      values={[...names]}
      selectedIndex={at}
      onChange={({ nativeEvent }) => onPick(nativeEvent.selectedSegmentIndex)}
      appearance={look.dark ? 'dark' : 'light'}
      testID={testID}
    />
  )
}
