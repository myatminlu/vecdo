import { type CSSProperties, type ReactNode, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { opensSafely, revealLabel } from '../../shared/files.ts'
import iconClose from '../assets/icon-close.svg'
import iconFile from '../assets/icon-file-14.svg'
import iconFolderOpen from '../assets/icon-folder-open.svg'
import iconNext from '../assets/icon-next.svg'
import iconPrevious from '../assets/icon-previous.svg'
import { sizeOf } from '../composer/attachments.ts'
import { useKeysBack } from '../composer/cursor.ts'
import { bridge } from '../engine.ts'
import { DocumentPreview } from './DocumentPreview.tsx'
import { Icon } from './parts.tsx'
import { type Picture, pictureOfFile } from './picture.ts'
import styles from './Viewer.module.css'
import { bytesOf, fullTextOf, kindOfFile, playedType, previewFormat, zoomed } from './viewer.ts'

/** A file of a message, as the engine keeps it. */
export interface ViewedFile {
  id: string
  name: string
  mediaType: string
  size: number
}

/**
 * Where the original of a file is, when Vecdo knows it and may show it, like a file that an agent showed from its task:
 * the folder for the card, like "vecdo › docs › brand", and what shows it in Finder.
 */
export interface Origin {
  where: string
  reveal: () => void
  /** What the button says, "Show in Finder" or "Show in folder". */
  label: string
}

/** A file that was read. */
interface Whole {
  mediaType: string
  data: string
  path?: string | undefined
  /** What is drawn of a picture, which the viewer gives back. */
  picture?: Picture
}

type Loaded = Whole | 'failed'

function shortParentOf(filePath: string, home: string | null): string {
  const normalized = filePath.replace(/[/\\]+$/, '')
  const match = /^(.+)[/\\][^/\\]+$/.exec(normalized)
  const folder = match?.[1] ?? normalized
  const own = home?.replace(/[/\\]$/, '')
  const short =
    own && (folder === own || folder.startsWith(`${own}/`) || folder.startsWith(`${own}\\`))
      ? `~${folder.slice(own.length)}`
      : folder
  return short.split(/[/\\]/).filter(Boolean).join(' › ')
}

/**
 * The viewer of the files of a message, over the whole window, as the owner chose on 2026-12-08: a picture with its
 * zoom, a text to read, or another file. Esc closes it, the arrows go to the other files. A file whose original Vecdo
 * knows shows it in Finder, and one of a kind that cannot run anything opens in its app, as the owner chose on
 * 2026-12-09: the button names the app, and is not there for a kind that Vecdo does not open.
 */
export function Viewer({
  files,
  inline = false,
  onNavigate,
  start,
  read,
  originOf,
  onClose,
}: {
  inline?: boolean
  onNavigate?: (index: number) => void
  files: ViewedFile[]
  start: number
  read: (id: string) => Promise<{ mediaType: string; data: string; path?: string | undefined }>
  /** Where the original of a file is, `null` when Vecdo does not know it, like for a file the user attached. */
  originOf?: (file: ViewedFile) => Origin | null
  onClose: () => void
}) {
  useKeysBack({ on: !inline, over: true })
  const [code, setCode] = useState(false)
  const [at, setAt] = useState(start)
  const [zoom, setZoom] = useState<number | 'fit'>('fit')
  const [loaded, setLoaded] = useState<ReadonlyMap<string, Loaded>>(new Map())
  const [said, setSaid] = useState<string | null>(null)
  const picture = useRef<HTMLImageElement>(null)
  // While the next file is read, the one before it stays, so that nothing blinks or jumps on the way.
  const wanted = files[at] ?? files[0]
  const lastShown = useRef<string | null>(null)
  if (wanted && loaded.has(wanted.id)) lastShown.current = wanted.id
  const file = wanted && !loaded.has(wanted.id) ? (files.find(({ id }) => id === lastShown.current) ?? wanted) : wanted
  /** What slides out while `id` slides in, and from which side: 1 from the right, -1 from the left, 0 not at all. */
  const way = useRef<1 | -1>(1)
  const [slide, setSlide] = useState<{ id: string | null; from: string | null; way: 1 | 0 | -1 }>({
    ...{ id: file?.id ?? null, from: null, way: 0 },
  })
  if (file && slide.id !== file.id) setSlide({ id: file.id, from: slide.id, way: slide.id ? way.current : 0 })
  const fileId = file?.id ?? null
  const content = file ? loaded.get(file.id) : undefined
  const kind = file ? kindOfFile(file.mediaType, file.name) : 'other'
  const ready0 = content !== undefined && content !== 'failed' ? content : null
  const played = usePlayed(kind === 'video' || kind === 'audio' ? ready0 : null, file?.name ?? '')
  const pdf = usePdf(kind === 'pdf' ? ready0 : null)
  const opener = useOpener(file?.name ?? null)

  const atNow = useRef(at)
  atNow.current = at
  useEffect(() => {
    // Another one of the same files was opened, like with a click on its small picture in the chat.
    if (start !== atNow.current) way.current = start > atNow.current ? 1 : -1
    setAt(start)
  }, [start])

  // Reset Raw/Code toggle, zoom and status banner when switching files.
  // biome-ignore lint/correctness/useExhaustiveDependencies: reset whenever the active file changes
  useEffect(() => {
    setCode(false)
    setZoom('fit')
    setSaid(null)
  }, [fileId])

  const goTo = (next: number, step: 1 | -1) => {
    way.current = step
    setAt(next)
    onNavigate?.(next)
  }
  const go = (step: 1 | -1) => goTo((at + step + files.length) % files.length, step)
  /** The zoom now, also while the picture fits the window. */
  const percent = () => {
    if (zoom !== 'fit') return zoom
    const shown = picture.current
    return shown?.naturalWidth ? (shown.clientWidth / shown.naturalWidth) * 100 : 100
  }
  const zoomBy = (step: 1 | -1) => setZoom(zoomed(percent(), step))

  /** The files that it has now, by their ids, and none once it is closed. What was read of others is not kept. */
  const here = useRef<ReadonlySet<string>>(new Set())
  /** The pictures among those that were read. */
  const drawn = useRef(new Map<string, Picture>())
  const has = useRef((now: ReadonlySet<string>) => {
    here.current = now
    for (const [id, one] of drawn.current) {
      if (now.has(id)) continue
      drawn.current.delete(id)
      one.drop()
    }
  }).current
  const ids = files.map(({ id }) => id).join('\n')
  // Beside the chat, one place shows what is opened, one file after the other.
  useEffect(() => {
    const now = new Set(ids.split('\n'))
    has(now)
    setLoaded((all) =>
      [...all.keys()].every((id) => now.has(id)) ? all : new Map([...all].filter(([id]) => now.has(id))),
    )
  }, [ids, has])
  useEffect(() => () => has(new Set()), [has])
  /** The files that are being read now, each once. */
  const reading = useRef(new Set<string>())
  useEffect(() => {
    const load = ({ id, name, mediaType: type }: ViewedFile) => {
      if (loaded.has(id) || reading.current.has(id)) return
      reading.current.add(id)
      const whole = async (): Promise<Whole> => {
        const { mediaType, data, path } = await read(id)
        const content = { mediaType, data, ...(path ? { path } : {}) }
        return kindOfFile(type, name) === 'picture'
          ? { ...content, picture: await pictureOfFile(content, name) }
          : content
      }
      whole()
        .catch(() => 'failed' as const)
        .then((what: Loaded) => {
          reading.current.delete(id)
          const one = what === 'failed' ? undefined : what.picture
          if (!here.current.has(id)) return one?.drop()
          if (one) drawn.current.set(id, one)
          setLoaded((now) => new Map(now).set(id, what))
        })
    }
    if (!wanted) return
    load(wanted)
    // Then the pictures on both sides, so that the next one is there when the user goes to it.
    if (!loaded.has(wanted.id)) return
    for (const step of [1, -1]) {
      const beside = files[(at + step + files.length) % files.length]
      if (beside && kindOfFile(beside.mediaType, beside.name) === 'picture') load(beside)
    }
  }, [wanted, loaded, read, files, at])

  const keys = useRef({ onClose, go, zoomBy, setZoom })
  keys.current = { onClose, go, zoomBy, setZoom }
  useEffect(() => {
    if (inline) return
    const press = (event: KeyboardEvent) => {
      const { onClose: close, go: move, zoomBy: by, setZoom: set } = keys.current
      const action =
        event.key === 'Escape'
          ? close
          : event.key === 'ArrowRight' && files.length > 1
            ? () => move(1)
            : event.key === 'ArrowLeft' && files.length > 1
              ? () => move(-1)
              : event.key === '+' || event.key === '='
                ? () => by(1)
                : event.key === '-'
                  ? () => by(-1)
                  : event.key === '0'
                    ? () => set('fit')
                    : null
      if (!action) return
      // Before the window's own keys, like Esc that closes a panel.
      event.preventDefault()
      event.stopPropagation()
      action()
    }
    document.addEventListener('keydown', press, true)
    return () => document.removeEventListener('keydown', press, true)
  }, [files.length, inline])

  if (!file) return null
  const ready = content !== undefined && content !== 'failed' ? content : null
  const readyPath = ready?.path
  const origin: Origin | null =
    originOf?.(file) ??
    (readyPath && bridge?.reveal
      ? {
          where: shortParentOf(readyPath, bridge.home),
          label: revealLabel(bridge.platform),
          reveal: () => void bridge?.reveal(readyPath),
        }
      : null)
  const format = kind === 'text' ? previewFormat(file.mediaType, file.name) : null
  const run = (work: Promise<unknown>) => work.catch((error: unknown) => setSaid(String(error)))
  const copy = () => {
    if (!ready) return
    if (kind === 'text')
      return run(navigator.clipboard.writeText(fullTextOf(ready.data)).then(() => setSaid('Copied.')))
    run(
      pictureBlob(ready.picture?.address ?? '').then((blob) =>
        navigator.clipboard.write([new ClipboardItem({ [blob.type]: blob })]),
      ),
    ).then(() => setSaid('Copied.'))
  }
  const openInApp = () =>
    ready && bridge && run(bridge.openFile(file.name, ready.data).then((problem) => setSaid(problem)))
  const save = () =>
    ready && bridge && run(bridge.saveFile(file.name, ready.data).then((saved) => setSaid(saved ? 'Saved.' : null)))

  let shown: ReactNode
  if (content === undefined) shown = <p className={styles.quiet}>Loading…</p>
  else if (content === 'failed') shown = <p className={styles.quiet}>This file could not be read.</p>
  else if (kind === 'picture')
    shown = (
      <img
        ref={picture}
        className={zoom === 'fit' ? styles.fit : styles.zoomed}
        style={zoom === 'fit' ? undefined : { width: `${((picture.current?.naturalWidth ?? 0) * zoom) / 100}px` }}
        src={content.picture?.address}
        alt={file.name}
        // Drawn with the frame that shows it, so that it does not slide in empty.
        decoding="sync"
      />
    )
  else if (kind === 'video')
    shown = played ? (
      // biome-ignore lint/a11y/useMediaCaption: a recording of the user or an agent has no captions
      <video className={styles.media} src={played} controls autoPlay />
    ) : (
      <p className={styles.quiet}>Loading…</p>
    )
  else if (kind === 'audio')
    shown = (
      <div className={styles.other}>
        <Icon src={iconFile} size={28} colour="var(--text-soft)" />
        <p className={styles.otherName}>{file.name}</p>
        {/* biome-ignore lint/a11y/useMediaCaption: a recording of the user or an agent has no captions */}
        {played && <audio className={styles.audio} src={played} controls autoPlay />}
      </div>
    )
  else if (kind === 'pdf')
    shown = pdf ? (
      <iframe className={styles.pdf} src={pdf} title={file.name} />
    ) : (
      <p className={styles.quiet}>Opening the PDF…</p>
    )
  else if (kind === 'text')
    shown = <DocumentPreview format={code ? null : format} data={content.data} name={file.name} />
  else {
    // One main action, as the design draws it: open it in its app, else show the original, else save a copy. One more
    // beside it: the original after its app, else a copy. The bar at the top has Show in Finder as well.
    const buttons = [
      ...(opener !== null && ready ? [{ name: opener ? `Open in ${opener}` : 'Open', act: openInApp }] : []),
      ...(origin ? [{ name: origin.label, act: origin.reveal }] : []),
      ...(ready ? [{ name: 'Save a copy', act: save }] : []),
    ].slice(0, 2)
    shown = (
      <div className={styles.other}>
        <Icon src={iconFile} size={26} colour="var(--text-soft)" className={styles.otherIcon} />
        <p className={styles.otherName}>{file.name}</p>
        {origin && <p className={styles.where}>{origin.where}</p>}
        <p className={styles.otherSaid}>
          {!opensSafely(file.name)
            ? 'Vecdo does not open this kind of file, because it could run something.'
            : opener
              ? `Vecdo cannot show this kind of file. It opens in ${opener}.`
              : 'Vecdo cannot show this kind of file.'}
        </p>
        {bridge && buttons.length > 0 && (
          <span className={styles.otherButtons}>
            {buttons.map(({ name, act }, index) => (
              <button key={name} type="button" className={index === 0 ? styles.primary : styles.tool} onClick={act}>
                {name}
              </button>
            ))}
          </span>
        )}
      </div>
    )
  }

  const left = slide.from ? files.find(({ id }) => id === slide.from) : undefined
  const leftContent = left && kindOfFile(left.mediaType, left.name) === 'picture' ? loaded.get(left.id) : undefined

  const viewer = (
    // biome-ignore lint/a11y: a click beside the file closes it, and so does Esc
    <div
      className={inline ? styles.inline : styles.viewer}
      // Inline preview follows the window theme; modal lightbox stays dark like a photo viewer.
      data-theme={inline ? undefined : 'dark'}
      role={inline ? 'region' : 'dialog'}
      aria-modal={inline ? undefined : true}
      aria-label={file.name}
      onClick={inline ? undefined : (event) => event.target === event.currentTarget && onClose()}
      // Beside the chat, the arrows go through the files while the keys are in it, like after a click on an arrow.
      onKeyDown={
        inline && files.length > 1
          ? (event) => {
              const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0
              if (!step || event.metaKey || event.altKey || event.ctrlKey || event.defaultPrevented) return
              if (!(event.target instanceof HTMLButtonElement)) return
              event.preventDefault()
              go(step)
            }
          : undefined
      }
    >
      <div className={styles.top}>
        {!inline && (bridge?.platform ?? 'darwin') === 'darwin' && <span className={styles.windowButtons} />}
        <span className={styles.name}>{file.name}</span>
        <span className={styles.facts}>
          {files.length > 1 ? `${at + 1} of ${files.length} · ` : ''}
          {sizeOf(file.size)}
        </span>
        {said && <span className={styles.said}>{said}</span>}
        <span className={styles.tools}>
          {format && (
            <fieldset className={styles.modeToggle} aria-label="View mode">
              <button
                type="button"
                className={!code ? styles.modeActive : styles.modeButton}
                aria-pressed={!code}
                onClick={() => setCode(false)}
              >
                Preview
              </button>
              <button
                type="button"
                className={code ? styles.modeActive : styles.modeButton}
                aria-pressed={code}
                onClick={() => setCode(true)}
              >
                {format === 'markdown' ? 'Raw' : 'Code'}
              </button>
            </fieldset>
          )}
          {kind === 'picture' && ready && (
            <span className={styles.zoom}>
              <button type="button" className={styles.zoomButton} aria-label="Smaller" onClick={() => zoomBy(-1)}>
                −
              </button>
              <span className={styles.percent}>{zoom === 'fit' ? 'Fit' : `${zoom}%`}</span>
              <button type="button" className={styles.zoomButton} aria-label="Bigger" onClick={() => zoomBy(1)}>
                +
              </button>
            </span>
          )}
          {kind === 'picture' && ready && zoom !== 'fit' && (
            <button type="button" className={styles.tool} onClick={() => setZoom('fit')}>
              Fit
            </button>
          )}
          {(kind === 'picture' || kind === 'text') && ready && (
            <button type="button" className={styles.tool} onClick={copy}>
              Copy
            </button>
          )}
          {kind !== 'other' && ready && opener !== null && (
            <button type="button" className={styles.tool} onClick={openInApp}>
              {opener ? `Open in ${opener}` : 'Open'}
            </button>
          )}
          {origin && (
            <button type="button" className={styles.reveal} title={origin.where} onClick={origin.reveal}>
              <Icon src={iconFolderOpen} size={14} colour="var(--text-main)" />
              {origin.label}
            </button>
          )}
          <button type="button" className={styles.close} aria-label="Close" onClick={onClose}>
            <Icon src={iconClose} size={16} colour="var(--text-main)" />
          </button>
        </span>
      </div>
      <div className={styles.slides} style={{ '--way': slide.way } as CSSProperties}>
        {left && leftContent && leftContent !== 'failed' && (
          <div
            key={`left ${left.id}`}
            className={`${styles.stage} ${styles.leaving}`}
            data-group
            aria-hidden
            onAnimationEnd={() => setSlide((now) => ({ ...now, from: null }))}
          >
            <img className={styles.fit} src={leftContent.picture?.address} alt="" decoding="sync" />
          </div>
        )}
        {/* biome-ignore lint/a11y: a click beside the file closes it, and so does Esc */}
        <div
          key={file.id}
          data-group={files.length > 1 || undefined}
          data-slides={slide.way !== 0 || undefined}
          className={zoom === 'fit' ? styles.stage : styles.stageScrolls}
          onClick={inline ? undefined : (event) => event.target === event.currentTarget && onClose()}
        >
          {shown}
        </div>
      </div>
      {files.length > 1 && (
        <>
          <button type="button" className={styles.previous} aria-label="The file before" onClick={() => go(-1)}>
            <Icon src={iconPrevious} size={18} colour="var(--text-main)" />
          </button>
          <button type="button" className={styles.next} aria-label="The next file" onClick={() => go(1)}>
            <Icon src={iconNext} size={18} colour="var(--text-main)" />
          </button>
          <span className={styles.dots}>
            {files.map((each, index) => (
              <button
                key={each.id}
                type="button"
                // The arrows and the keys go through them one by one.
                tabIndex={-1}
                className={index === at ? styles.dotOn : styles.dot}
                title={each.name}
                aria-label={`${index + 1} of ${files.length}, ${each.name}`}
                aria-current={index === at ? 'true' : undefined}
                onClick={() => index !== at && goTo(index, index > at ? 1 : -1)}
              />
            ))}
          </span>
        </>
      )}
    </div>
  )
  return inline ? viewer : createPortal(viewer, document.body)
}

/**
 * The name of the app that opens a file of this name, like Pages, for "Open in Pages", `''` where the system does not
 * name it. `null` for a kind that Vecdo does not open, because it could run something, for one that no app opens, and
 * while it is asked.
 */
function useOpener(name: string | null): string | null {
  const [, heard] = useState(0)
  const ending = name?.includes('.') ? name.slice(name.lastIndexOf('.')).toLowerCase() : null
  useEffect(() => {
    if (!name || !bridge?.opener || !opensSafely(name)) return
    let gone = false
    bridge.opener(name).then(
      (found) => {
        if (ending) openers.set(ending, found)
        if (!gone) heard((count) => count + 1)
      },
      () => {}, // no app is named then
    )
    return () => {
      gone = true
    }
  }, [name, ending])
  return name && ending && opensSafely(name) ? (openers.get(ending) ?? null) : null
}

/** The apps heard of, by the ending of a name, so that the button stays where it is from one picture to the next. */
const openers = new Map<string, string | null>()

/** A recording to play, as an address of the window that ends with the viewer. */
function usePlayed(content: { mediaType: string; data: string } | null, name: string): string | null {
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => {
    if (!content) return setUrl(null)
    const made = URL.createObjectURL(new Blob([bytesOf(content.data)], { type: playedType(content.mediaType, name) }))
    setUrl(made)
    return () => URL.revokeObjectURL(made)
  }, [content, name])
  return url
}

/** A PDF for the viewer of Chromium, at an address of the app. */
function usePdf(content: { mediaType: string; data: string } | null): string | null {
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => {
    setUrl(null)
    if (!content || !bridge) return
    let gone = false
    bridge.file('application/pdf', content.data).then(
      (made) => !gone && setUrl(made),
      () => {}, // it says that it opens
    )
    return () => {
      gone = true
    }
  }, [content])
  return url
}

/** A picture as PNG, which the clipboard takes from every kind. */
async function pictureBlob(address: string): Promise<Blob> {
  const image = new Image()
  image.src = address
  await image.decode()
  const canvas = document.createElement('canvas')
  canvas.width = image.naturalWidth
  canvas.height = image.naturalHeight
  canvas.getContext('2d')?.drawImage(image, 0, 0)
  return new Promise((resolve, reject) =>
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('The picture could not be copied'))), 'image/png'),
  )
}
