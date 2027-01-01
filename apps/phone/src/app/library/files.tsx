import { useRouter } from 'expo-router'
import { useWindowDimensions, View } from 'react-native'
import { useWorld } from '@/data/source'
import { SIDE } from '@/look/look'
import { Page } from '@/parts/page'
import { File } from '@/parts/pictures'
import { Say } from '@/parts/say'
import { Tap } from '@/parts/tap'
import { useWords } from '@/words'

const GAP = 6

export default function Files() {
  const t = useWords()
  const router = useRouter()
  const { files } = useWorld()
  const { width } = useWindowDimensions()
  const size = Math.floor((width - 2 * SIDE - 2 * GAP) / 3)
  return (
    <Page>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: GAP }}>
        {files.map((file) => (
          <Tap
            key={file.id}
            onPress={() => router.navigate(`/file/${encodeURIComponent(file.id)}`)}
            accessibilityLabel={`${file.name}, ${file.project}`}
            style={{ borderRadius: 14 }}
          >
            <File file={file} size={size} />
          </Tap>
        ))}
      </View>
      {files.length === 0 && <Say soft>{t.nothingHere}</Say>}
    </Page>
  )
}
