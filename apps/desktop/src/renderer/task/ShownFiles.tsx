import { useEffect, useReducer, useRef, useState } from 'react'
import iconFile from '../assets/icon-file-14.svg'
import { sizeOf } from '../composer/attachments.ts'
import { bridge } from '../engine.ts'
import { Icon } from '../parts/parts.tsx'
import { type Picture, pictureOfFile, showPicture } from '../parts/picture.ts'
import { type Origin, type ViewedFile, Viewer } from '../parts/Viewer.tsx'
import { kindOfFile, textBadge } from '../parts/viewer.ts'
import { useFileViewer } from './file-preview.ts'
import type { Locator } from './paths.ts'
import { REVEAL_LABEL, useWhereOf } from './places.tsx'
import styles from './ShownFiles.module.css'
import { isPicture, type Shown } from './shown.ts'

/** Reads a file that a chat keeps, like with `attachment.read`. */
export type Read = (id: string) => Promise<{ mediaType: string; data: string }>

/**
 * Pictures and files that an agent showed, as the owner chose on 2026-12-10: the pictures in a row, each with what it
 * shows in two lines at most, and any other file as a card with its name. A click opens them in the viewer, where the
 * original shows in Finder. A picture is only read when it comes near the screen, so that a long main chat stays light.
 */
export function ShownFiles({
  files,
  read,
  locator = null,
  label,
}: {
  files: readonly Shown[]
  read?: Read | undefined
  /** Where their originals are: of the task that showed them. */
  locator?: Locator | null
  /** Words before them, like "Shown before it asked". */
  label?: string
}) {
  const [viewing, setViewing] = useFileViewer(files, locator)
  const originOf = useOrigins(viewing === null ? null : locator, files)
  if (files.length === 0) return null
  const view = read ? (shown: Shown) => setViewing(files.indexOf(shown)) : undefined
  const pictures = files.filter(isPicture)
  const others = files.filter((one) => !isPicture(one))
  return (
    <div className={styles.shown}>
      {label && (
        <p className={styles.label} data-copy="skip">
          {label}
        </p>
      )}
      {pictures.length > 0 && (
        <div className={styles.row}>
          {pictures.map((shown) => (
            <Thumb key={shown.file.id} shown={shown} read={read} onView={view && (() => view(shown))} />
          ))}
        </div>
      )}
      {others.length > 0 && (
        <div className={styles.cards}>
          {others.map((shown) => (
            <FileCard key={shown.file.id} shown={shown} onView={view && (() => view(shown))} />
          ))}
        </div>
      )}
      {viewing !== null && read && (
        <Viewer
          files={files.map(({ file }) => file)}
          start={viewing}
          read={read}
          originOf={originOf}
          onClose={() => setViewing(null)}
        />
      )}
    </div>
  )
}

/** A picture in a row, with what it shows under it. */
function Thumb({ shown, read, onView }: { shown: Shown; read?: Read | undefined; onView?: (() => void) | undefined }) {
  const caption = shown.title || shown.file.name
  return (
    <button
      type="button"
      className={styles.thumb}
      data-copy-text={caption}
      title={shown.file.name}
      aria-label={`Preview ${caption}`}
      disabled={!onView}
      data-shows
      onClick={onView}
    >
      <LazyPicture file={shown.file} read={read} className={styles.frame} />
      <span className={styles.caption}>{caption}</span>
    </button>
  )
}

/** A file that is no picture, like a PDF or a page, as a card with what it is, its name and its size. */
function FileCard({ shown, onView }: { shown: Shown; onView?: (() => void) | undefined }) {
  const { file } = shown
  const kind = kindOfFile(file.mediaType, file.name)
  const badge = kind === 'pdf' ? 'PDF' : textBadge(file.mediaType, file.name)
  return (
    <button
      type="button"
      className={styles.card}
      data-copy-text={file.name}
      title={shown.title ? `${shown.title}\n${file.name}` : file.name}
      disabled={!onView}
      data-shows
      onClick={onView}
    >
      <span className={styles.badge}>{badge ?? <Icon src={iconFile} size={14} />}</span>
      <span className={styles.name}>{file.name}</span>
      <span className={styles.size}>{sizeOf(file.size)}</span>
      {onView && <span className={styles.open}>Preview</span>}
    </button>
  )
}

/**
 * A picture that is read only once it comes near the screen, and kept for the other places that show it, like the card
 * of a question below its line in the main chat.
 */
export function LazyPicture({
  file,
  read,
  className,
}: {
  file: ViewedFile
  read?: Read | undefined
  className?: string | undefined
}) {
  const box = useRef<HTMLSpanElement>(null)
  const [picture, setPicture] = useState<string | null>(() => pictures.get(file.id)?.ready?.address ?? null)
  // One that is kept shows at once.
  const [near, setNear] = useState(picture !== null)
  useEffect(() => {
    const element = box.current
    if (!element || near) return
    const watcher = new IntersectionObserver((seen) => seen.some((one) => one.isIntersecting) && setNear(true), {
      rootMargin: '240px',
    })
    watcher.observe(element)
    return () => watcher.disconnect()
  }, [near])
  useEffect(() => {
    if (!near || !read) return
    return showPicture(takePicture(file.id, read, file.name), setPicture)
  }, [near, read, file.id, file.name])
  return (
    <span ref={box} className={className}>
      {picture && <img src={picture} alt="" draggable={false} />}
    </span>
  )
}

/** A picture that is kept: while it is read, and then for the places that show it, and for a while after that. */
interface Kept {
  reading: Promise<Picture>
  /** Once it is there. */
  ready: Picture | null
  /** How many places show it now. */
  places: number
}

/**
 * The pictures read last, so that the same one is not read again for every place that shows it: the most recently used
 * first to stay, up to 32 MB of them, however many that are. Chromium has each twice, as the file and as what is drawn.
 * One that is shown somewhere stays in any case: to forget it would free nothing, and its next place would read it again.
 */
const pictures = new Map<string, Kept>()
const MOST_BYTES = 32 * 1024 * 1024

/** How many bytes the pictures have that are kept: for tests. */
export const keptBytes = () => [...pictures.values()].reduce((sum, { ready }) => sum + (ready?.size ?? 0), 0)

/** Gives back the pictures that nobody used for the longest time, until the others fit. */
function tidy(most: number): void {
  let bytes = keptBytes()
  for (const [id, { ready, places }] of pictures) {
    if (bytes <= most) return
    if (!ready || places > 0) continue
    pictures.delete(id)
    bytes -= ready.size
    ready.drop()
  }
}

/**
 * At most this many pictures are read at once. A question card shows all of its pictures together, and so many large
 * ones read at the same time could make the engine cut the window off, which would then read them all again.
 */
const AT_ONCE = 2
let reading = 0
const waiting: (() => void)[] = []

/** Reads when fewer than `AT_ONCE` other reads are going on, in the order they were asked for. */
function inTurn<T>(read: () => Promise<T>): Promise<T> {
  const place = new Promise<void>((go) => {
    if (reading < AT_ONCE) {
      reading++
      go()
    } else waiting.push(go)
  })
  return place.then(read).finally(() => {
    // The place goes to the next read, or is free again.
    const next = waiting.shift()
    if (next) next()
    else reading--
  })
}

/** Reads a picture, which is kept from then on. One that cannot be read is asked for again the next time. */
function readPicture(id: string, read: Read, name: string, most: number): Kept {
  const kept: Kept = {
    reading: inTurn(() => read(id)).then((content) => pictureOfFile(content, name)),
    ready: null,
    places: 0,
  }
  kept.reading.then(
    (picture) => {
      kept.ready = picture
      tidy(most)
    },
    () => pictures.delete(id),
  )
  return kept
}

/**
 * Reads a picture once, or gives the one that was read already, to a place that shows it until it calls `drop` of what
 * it got. `most`: how much may be kept, for tests.
 */
export async function takePicture(id: string, read: Read, name = '', most = MOST_BYTES): Promise<Picture> {
  const kept = pictures.get(id) ?? readPicture(id, read, name, most)
  // Used again: the last to go.
  pictures.delete(id)
  pictures.set(id, kept)
  kept.places++
  const { address, size } = await kept.reading
  return {
    address,
    size,
    drop: () => {
      kept.places--
      tidy(most)
    },
  }
}

/** Where the originals of the files are, once the viewer is open: for its Show in Finder. */
export function useOrigins(locator: Locator | null, files: readonly Shown[]): (file: ViewedFile) => Origin | null {
  const [, heard] = useReducer((count: number) => count + 1, 0)
  const whereOf = useWhereOf()
  const paths = files.flatMap(({ from }) => (from ? [from] : []))
  const key = paths.join('\n')
  // biome-ignore lint/correctness/useExhaustiveDependencies: the paths are in their key
  useEffect(() => {
    if (!locator) return
    const stops = paths.filter((path) => locator.known(path) === undefined).map((path) => locator.want(path, heard))
    return () => {
      for (const stop of stops) stop()
    }
  }, [locator, key])
  return (file) => {
    const from = files.find((one) => one.file.id === file.id)?.from
    const original = locator && from ? locator.known(from) : null
    return original?.kind === 'file' && bridge?.reveal
      ? { where: whereOf(original.disk), label: REVEAL_LABEL, reveal: () => void bridge?.reveal(original.disk) }
      : null
  }
}
