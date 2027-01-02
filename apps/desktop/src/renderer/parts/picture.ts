import { useEffect, useState } from 'react'
import { bytesOf, kindOfFile, pictureType } from './viewer.ts'

// How the window shows a picture that it has the bytes of, like a screenshot of a chat.
//
// Never with a `data:` address. Chromium keeps the whole text of each one that an <img> ever had for as long as the
// window is open, also when nothing shows the picture any more: 96 screenshots that were looked at once left 240 MB
// behind (tried in Electron 45, in a page with nothing of Vecdo). An address of `URL.createObjectURL` leaves nothing,
// once it is given back, which each place here does when the picture goes. `picture.test.ts` finds one that comes back.

/** A file as the engine sends it, with its bytes as base64. */
export interface Content {
  mediaType: string
  data: string
}

/** A picture that is there, so that an `<img>` draws it in its first frame. */
export interface Picture {
  /** For the `src` of an `<img>`. */
  address: string
  /** How many bytes it has. */
  size: number
  /** Gives back what it takes, once nothing shows it any more. */
  drop: () => void
}

/**
 * Makes a picture, and waits until it is loaded: an `<img>` with such an address is empty for a frame at first, and the
 * chat would jump. One that cannot be drawn comes too, and shows that where it stands.
 */
export async function pictureFrom(bytes: Uint8Array<ArrayBuffer>, type: string): Promise<Picture> {
  const address = URL.createObjectURL(new Blob([bytes], { type }))
  const image = new Image()
  await new Promise<void>((there) => {
    image.onload = () => there()
    image.onerror = () => there()
    image.src = address
  })
  return {
    address,
    size: bytes.length,
    drop: () => {
      // It was kept until now, because only a picture that somebody has is drawn in the first frame.
      image.removeAttribute('src')
      URL.revokeObjectURL(address)
    },
  }
}

/** The picture of a file as the engine sent it. */
export const pictureOfFile = ({ mediaType, data }: Content, name: string): Promise<Picture> =>
  pictureFrom(bytesOf(data), pictureType(mediaType, name))

/**
 * Tells the address of a picture once it is there, `null` when there is none. What comes back ends that, and gives the
 * picture back: an `<img>` that has it goes on showing it until it gets another address.
 */
export function showPicture(making: Promise<Picture | null>, show: (address: string | null) => void): () => void {
  let gone = false
  let shown: Picture | null = null
  making
    .catch(() => null)
    .then((picture) => {
      if (gone) return picture?.drop()
      shown = picture
      show(picture?.address ?? null)
    })
  return () => {
    gone = true
    shown?.drop()
  }
}

/**
 * The address of the picture of a file that the engine keeps, while it is shown: `null` until it is there, and for a
 * file that is no picture. The one before stays until the next one is there.
 */
export function usePicture(
  file: { id: string; name: string; mediaType: string } | null,
  read?: ((id: string) => Promise<Content>) | undefined,
): string | null {
  const [address, setAddress] = useState<string | null>(null)
  const id = file && kindOfFile(file.mediaType, file.name) === 'picture' ? file.id : null
  const name = file?.name ?? ''
  useEffect(() => {
    if (id === null || !read) return
    return showPicture(
      read(id).then((content) => pictureOfFile(content, name)),
      setAddress,
    )
  }, [id, name, read])
  return id === null ? null : address
}
