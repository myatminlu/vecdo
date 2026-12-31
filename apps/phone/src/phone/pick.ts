import { randomUUID } from 'expo-crypto'
import { File } from 'expo-file-system'
import { launchImageLibraryAsync } from 'expo-image-picker'
import type { Attached } from '@/data/world'
import { nameOf } from '.'

// The system shows the photos and the files itself, and the app gets only what the user takes there. So it needs no
// permission for either, and asks for none.

/** So many go along with one message at most. */
export const MOST_FILES = 6
/** And each is only so large, as on the Mac. */
const MOST_BYTES = 10 * 1024 * 1024

interface Picked {
  files: Attached[]
  /** The names of those that are larger than a computer takes. */
  tooLarge: string[]
  /** How many there was no room for. */
  tooMany: number
}
const NONE: Picked = { files: [], tooLarge: [], tooMany: 0 }

let picks = 0
/** Whether the user takes something now. The copies that the system makes for that stand nowhere in the app yet. */
export const isPicking = (): boolean => picks > 0
async function picking<T>(pick: () => Promise<T>): Promise<T> {
  picks += 1
  try {
    return await pick()
  } finally {
    picks -= 1
  }
}

function picked(all: { name?: string | null; uri: string }[], most: number): Picked {
  const named = all.slice(0, most).map(({ name, uri }) => ({ name: name || nameOf(uri), uri }))
  const isLarge = ({ uri }: { uri: string }) => new File(uri).size > MOST_BYTES
  return {
    files: named.filter((one) => !isLarge(one)).map((one) => ({ ...one, id: randomUUID(), picture: null })),
    tooLarge: named.filter(isLarge).map(({ name }) => name),
    tooMany: Math.max(0, all.length - most),
  }
}

export const pickPhotos = (most: number): Promise<Picked> =>
  picking(async () => {
    const { assets, canceled } = await launchImageLibraryAsync({
      mediaTypes: ['images'],
      allowsMultipleSelection: true,
      selectionLimit: most,
      quality: 0.8,
    })
    if (canceled) return NONE
    return picked(
      assets.map(({ fileName, uri }) => ({ name: fileName, uri })),
      most,
    )
  })

export const pickFiles = (most: number): Promise<Picked> =>
  picking(async () => {
    const { result, canceled } = await File.pickFileAsync({ multipleFiles: true })
    if (canceled) return NONE
    return picked(
      result.map(({ uri }) => ({ uri })),
      most,
    )
  })
