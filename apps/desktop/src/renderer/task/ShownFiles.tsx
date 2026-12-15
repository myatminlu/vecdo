import { useEffect, useReducer, useRef, useState } from 'react'
import iconFile from '../assets/icon-file-14.svg'
import { sizeOf } from '../composer/attachments.ts'
import { bridge } from '../engine.ts'
import { Icon } from '../parts/parts.tsx'
import { type Origin, type ViewedFile, Viewer } from '../parts/Viewer.tsx'
import { kindOfFile, pictureType } from '../parts/viewer.ts'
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
      aria-label={`View ${caption}`}
      disabled={!onView}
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
  const badge =
    kind === 'pdf'
      ? 'PDF'
      : /^text\/html$|\.html?$/i.test(file.mediaType) || /\.html?$/i.test(file.name)
        ? 'HTML'
        : null
  return (
    <button
      type="button"
      className={styles.card}
      data-copy-text={file.name}
      title={shown.title ? `${shown.title}\n${file.name}` : file.name}
      disabled={!onView}
      onClick={onView}
    >
      <span className={styles.badge}>{badge ?? <Icon src={iconFile} size={14} />}</span>
      <span className={styles.name}>{file.name}</span>
      <span className={styles.size}>{sizeOf(file.size)}</span>
      {onView && <span className={styles.open}>Open</span>}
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
  const [near, setNear] = useState(false)
  const [picture, setPicture] = useState<string | null>(() => pictures.get(file.id)?.ready ?? null)
  useEffect(() => {
    const element = box.current
    if (!element || near || picture) return
    const watcher = new IntersectionObserver((seen) => seen.some((one) => one.isIntersecting) && setNear(true), {
      rootMargin: '240px',
    })
    watcher.observe(element)
    return () => watcher.disconnect()
  }, [near, picture])
  useEffect(() => {
    if (!near || picture || !read) return
    let gone = false
    pictureOf(file.id, read, undefined, file.name).then(
      (url) => !gone && setPicture(url),
      () => {}, // it stays empty, its name says what it is
    )
    return () => {
      gone = true
    }
  }, [near, picture, read, file.id, file.name])
  return (
    <span ref={box} className={className}>
      {picture && <img src={picture} alt="" draggable={false} />}
    </span>
  )
}

/**
 * The pictures read last, so that the same one is not read again for every place that shows it: the most recently used
 * first to stay, up to about 48 MB of pictures in all (64 million letters of base64), however many that are. The
 * newest one stays even when it is larger than that.
 */
const pictures = new Map<string, { promise: Promise<string>; ready: string | null; letters: number }>()
const MOST_LETTERS = 64 * 1024 * 1024
let cachedLetters = 0

/** How much the pictures that are kept take, in letters of base64: for tests. */
export const keptLetters = () => cachedLetters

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

/** Reads a picture once, or gives the one that was read already. `most`: how much may be kept, for tests. */
export function pictureOf(id: string, read: Read, most = MOST_LETTERS, name = ''): Promise<string> {
  const known = pictures.get(id)
  if (known) {
    // Used again: the last to go.
    pictures.delete(id)
    pictures.set(id, known)
    return known.promise
  }
  const entry: { promise: Promise<string>; ready: string | null; letters: number } = {
    promise: inTurn(() => read(id)).then(({ mediaType, data }) => {
      entry.ready = `data:${pictureType(mediaType, name)};base64,${data}`
      // Only while it is still kept: a picture that went in the meantime counts no more.
      if (pictures.get(id) === entry) {
        entry.letters = entry.ready.length
        cachedLetters += entry.letters
        for (const [oldest, kept] of pictures) {
          if (cachedLetters <= most || oldest === id) break
          pictures.delete(oldest)
          cachedLetters -= kept.letters
        }
      }
      return entry.ready
    }),
    ready: null,
    letters: 0,
  }
  entry.promise.catch(() => {
    if (pictures.get(id) === entry) pictures.delete(id)
  })
  pictures.set(id, entry)
  return entry.promise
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
