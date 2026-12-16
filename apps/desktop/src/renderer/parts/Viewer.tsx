import { type ReactNode, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { opensSafely, revealLabel } from '../../shared/files.ts'
import iconClose from '../assets/icon-close.svg'
import iconFile from '../assets/icon-file-14.svg'
import iconFolderOpen from '../assets/icon-folder-open.svg'
import iconNext from '../assets/icon-next.svg'
import iconPrevious from '../assets/icon-previous.svg'
import { sizeOf } from '../composer/attachments.ts'
import { bridge } from '../engine.ts'
import { DocumentPreview } from './DocumentPreview.tsx'
import { Icon } from './parts.tsx'
import styles from './Viewer.module.css'
import { bytesOf, fullTextOf, kindOfFile, pictureType, playedType, previewFormat, zoomed } from './viewer.ts'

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

type Loaded = { mediaType: string; data: string; path?: string | undefined } | 'failed'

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
  const [code, setCode] = useState(false)
  const [at, setAt] = useState(start)
  const [zoom, setZoom] = useState<number | 'fit'>('fit')
  const [loaded, setLoaded] = useState<ReadonlyMap<string, Loaded>>(new Map())
  const [said, setSaid] = useState<string | null>(null)
  const picture = useRef<HTMLImageElement>(null)
  const file = files[at] ?? files[0]
  const fileId = file?.id ?? null
  const content = file ? loaded.get(file.id) : undefined
  const kind = file ? kindOfFile(file.mediaType, file.name) : 'other'
  const ready0 = content !== undefined && content !== 'failed' ? content : null
  const played = usePlayed(kind === 'video' || kind === 'audio' ? ready0 : null, file?.name ?? '')
  const pdf = usePdf(kind === 'pdf' ? ready0 : null)
  const opener = useOpener(file?.name ?? null)

  useEffect(() => {
    setAt(start)
  }, [start])

  // Reset Raw/Code toggle and status banner when switching files.
  // biome-ignore lint/correctness/useExhaustiveDependencies: reset whenever the active file changes
  useEffect(() => {
    setCode(false)
    setSaid(null)
  }, [fileId])

  const go = (step: 1 | -1) => {
    const next = (at + step + files.length) % files.length
    if (onNavigate) return onNavigate(next)
    setCode(false)
    setAt(next)
    setZoom('fit')
    setSaid(null)
  }
  /** The zoom now, also while the picture fits the window. */
  const percent = () => {
    if (zoom !== 'fit') return zoom
    const shown = picture.current
    return shown?.naturalWidth ? (shown.clientWidth / shown.naturalWidth) * 100 : 100
  }
  const zoomBy = (step: 1 | -1) => setZoom(zoomed(percent(), step))

  useEffect(() => {
    if (!file || loaded.has(file.id)) return
    let gone = false
    read(file.id).then(
      ({ mediaType, data, path }) =>
        !gone && setLoaded((now) => new Map(now).set(file.id, { mediaType, data, ...(path ? { path } : {}) })),
      () => !gone && setLoaded((now) => new Map(now).set(file.id, 'failed')),
    )
    return () => {
      gone = true
    }
  }, [file, loaded, read])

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
      pictureBlob(ready, file.name).then((blob) =>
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
        src={`data:${pictureType(content.mediaType, file.name)};base64,${content.data}`}
        alt={file.name}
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
      {/* biome-ignore lint/a11y: a click beside the file closes it, and so does Esc */}
      <div
        key={file.id}
        data-group={files.length > 1 || undefined}
        className={zoom === 'fit' ? styles.stage : styles.stageScrolls}
        onClick={inline ? undefined : (event) => event.target === event.currentTarget && onClose()}
      >
        {shown}
      </div>
      {files.length > 1 && (
        <>
          <button type="button" className={styles.previous} aria-label="The file before" onClick={() => go(-1)}>
            <Icon src={iconPrevious} size={18} colour="var(--text-main)" />
          </button>
          <button type="button" className={styles.next} aria-label="The next file" onClick={() => go(1)}>
            <Icon src={iconNext} size={18} colour="var(--text-main)" />
          </button>
          <span className={styles.dots} aria-hidden>
            {files.map((each, index) => (
              <span key={each.id} className={index === at ? styles.dotOn : styles.dot} />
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
  const [opener, setOpener] = useState<string | null>(null)
  useEffect(() => {
    setOpener(null)
    if (!name || !bridge?.opener || !opensSafely(name)) return
    let gone = false
    bridge.opener(name).then(
      (found) => !gone && setOpener(found),
      () => {}, // no app is named then
    )
    return () => {
      gone = true
    }
  }, [name])
  return opener
}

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
async function pictureBlob({ mediaType, data }: { mediaType: string; data: string }, name: string): Promise<Blob> {
  const image = new Image()
  image.src = `data:${pictureType(mediaType, name)};base64,${data}`
  await image.decode()
  const canvas = document.createElement('canvas')
  canvas.width = image.naturalWidth
  canvas.height = image.naturalHeight
  canvas.getContext('2d')?.drawImage(image, 0, 0)
  return new Promise((resolve, reject) =>
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('The picture could not be copied'))), 'image/png'),
  )
}
