import { randomUUID } from 'expo-crypto'
import { File } from 'expo-file-system'
import { launchImageLibraryAsync } from 'expo-image-picker'
import type { Attached } from '@/data/world'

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

function nameIn(uri: string): string {
  const name = uri.split('/').at(-1) ?? ''
  try {
    return decodeURIComponent(name)
  } catch {
    // A "%" that stands for itself, like in "100%.pdf".
    return name
  }
}

function picked(all: { name: string | null | undefined; uri: string }[], most: number): Picked {
  const named = all.slice(0, most).map(({ name, uri }) => ({ name: name || nameIn(uri), uri }))
  const isLarge = ({ uri }: { uri: string }) => new File(uri).size > MOST_BYTES
  return {
    files: named.filter((one) => !isLarge(one)).map((one) => ({ ...one, id: randomUUID(), picture: null })),
    tooLarge: named.filter(isLarge).map(({ name }) => name),
    tooMany: Math.max(0, all.length - most),
  }
}

export async function pickPhotos(most: number): Promise<Picked> {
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
}

export async function pickFiles(most: number): Promise<Picked> {
  const { result, canceled } = await File.pickFileAsync({ multipleFiles: true })
  return canceled ? NONE : picked(result, most)
}
