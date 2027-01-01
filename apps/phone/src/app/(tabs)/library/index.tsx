import { type Href, useRouter } from 'expo-router'
import { View } from 'react-native'
import { useWorld } from '@/data/source'
import { useLook } from '@/look/look'
import { AddHere } from '@/parts/add-here'
import { Card, Line } from '@/parts/card'
import { Floor } from '@/parts/floor'
import { PageName } from '@/parts/page-name'
import { Say } from '@/parts/say'
import { Sign, type SignName } from '@/parts/sign'
import { Tap } from '@/parts/tap'
import { ToBot } from '@/parts/to-bot'
import { useWords } from '@/words'

/** One kind of thing with how many there are of it, as a big number. */
function Tile({ sign, name, n, to }: { sign: SignName; name: string; n: number; to: Href }) {
  const look = useLook()
  const router = useRouter()
  return (
    <Card
      onPress={() => router.navigate(to)}
      accessibilityLabel={`${name}, ${n}`}
      style={{ flexGrow: 1, flexBasis: '45%', minHeight: 142, padding: 16, justifyContent: 'space-between', gap: 8 }}
    >
      <Sign name={sign} size={22} colour={look.soft} />
      <View>
        <Say size="count">{n}</Say>
        <Say size="strong" most={1.35}>
          {name}
        </Say>
      </View>
    </Card>
  )
}

interface RowProps {
  sign: SignName
  name: string
  side?: string
  to: Href
  testID?: string
}

function Row({ sign, name, side, to, testID }: RowProps) {
  const look = useLook()
  const router = useRouter()
  return (
    <Tap
      onPress={() => router.navigate(to)}
      testID={testID}
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 14,
        minHeight: 54,
        paddingHorizontal: 16,
        paddingVertical: 10,
      }}
    >
      <Sign name={sign} colour={look.soft} />
      <Say size="strong" style={{ flex: 1 }}>
        {name}
      </Say>
      {side && (
        <Say size="side" soft numberOfLines={1} style={{ flexShrink: 1 }}>
          {side}
        </Say>
      )}
      <Sign name="next" size={15} colour={look.soft} />
    </Tap>
  )
}

/** All that is there, by its kind. */
export default function Library() {
  const t = useWords()
  const { projects, automations, files } = useWorld()
  const { library } = t
  return (
    <>
      <PageName>{library.title}</PageName>
      <AddHere named />
      <Floor dims floor={<ToBot chat="/library/bot" />}>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12 }}>
          <Tile sign="project" name={library.projects} n={projects.length} to="/library/projects" />
          <Tile sign="automation" name={library.automations} n={automations.length} to="/library/automations" />
          <Tile sign="photo" name={library.files} n={files.length} to="/library/files" />
        </View>
        <Card style={{ paddingVertical: 4 }}>
          <Row sign="mac" name={t.mac.title} side={t.mac.demo} to="/mac" />
          <Line from={50} />
          <Row sign="settings" name={library.settings} to="/settings" testID="settings" />
        </Card>
      </Floor>
    </>
  )
}
