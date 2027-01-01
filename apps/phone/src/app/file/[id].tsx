import { useLocalSearchParams } from 'expo-router'
import { useWindowDimensions, View } from 'react-native'
import { useWorld } from '@/data/source'
import { SIDE } from '@/look/look'
import { NO_TITLE, Page } from '@/parts/page'
import { File } from '@/parts/pictures'
import { Say } from '@/parts/say'
import { Title } from '@/parts/title'
import { useWords } from '@/words'

/** A picture or a file alone, as large as the phone is wide. */
export default function FilePage() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const t = useWords()
  const { width } = useWindowDimensions()
  const file = useWorld().files.find((one) => one.id === id)
  return (
    <>
      <Title>{file?.name ?? NO_TITLE}</Title>
      <Page fills contentContainerStyle={{ justifyContent: 'center' }}>
        {file ? (
          <View style={{ gap: 10 }}>
            <File file={file} size={width - 2 * SIDE} />
            <Say size="side" soft centred>
              {file.project}
            </Say>
          </View>
        ) : (
          <Say soft centred>
            {t.nothingHere}
          </Say>
        )}
      </Page>
    </>
  )
}
