import type { ArtifactKind } from '@vecdo/protocol'
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import iconClose from '../assets/icon-close.svg'
import iconExpand from '../assets/icon-expand.svg'
import iconFile from '../assets/icon-file-14.svg'
import { bridge } from '../engine.ts'
import { Icon } from '../parts/parts.tsx'
import { aspectOf, framed } from './artifact.ts'
import styles from './PagePreview.module.css'

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

/**
 * How a frame shows a page: at its own address in the app, where its scripts run with the policy of a page. Without the
 * app, like in a test, in `srcdoc`.
 */
export function usePageFrame(html: string | null): { src: string } | { srcDoc: string } | null {
  const [src, setSrc] = useState<{ html: string; url: string } | null>(null)
  useEffect(() => {
    if (html === null || !bridge) return
    let gone = false
    bridge.page(html).then(
      (url) => !gone && setSrc({ html, url }),
      () => {}, // it stays as it is
    )
    return () => {
      gone = true
    }
  }, [html])
  if (html === null) return null
  if (!bridge) return { srcDoc: framed(html) }
  return src?.html === html ? { src: src.url } : null
}

/**
 * A page that an agent showed, live in the chat like in Conductor, as the owner chose on 2026-12-08: it can be tried where
 * it is, opened beside the chat in the tool panel, or over the whole window. It starts only when it comes into view, so
 * that a long chat does not run all its pages at once. While the panel shows it, it stays here, quieter.
 */
export function PagePreview({
  name,
  title,
  read,
  beside = false,
  onOpen,
}: {
  name: string
  title: string
  read: (name: string) => Promise<{ kind: ArtifactKind; text: string }>
  /** The panel beside the chat shows it now. */
  beside?: boolean
  /** Opens it beside the chat, as a tab of the tool panel. */
  onOpen: () => void
}) {
  const box = useRef<HTMLElement>(null)
  const [seen, setSeen] = useState(false)
  const [page, setPage] = useState<string | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [whole, setWhole] = useState(false)
  const frame = usePageFrame(page)

  useEffect(() => {
    const element = box.current
    if (!element || seen) return
    const watching = new IntersectionObserver(([entry]) => entry?.isIntersecting && setSeen(true), {
      rootMargin: '200px',
    })
    watching.observe(element)
    return () => watching.disconnect()
  }, [seen])

  useEffect(() => {
    if (!seen) return
    let gone = false
    read(name).then(
      (found) => !gone && setPage(found.text),
      (error: unknown) => !gone && setProblem(messageOf(error)),
    )
    return () => {
      gone = true
    }
  }, [seen, read, name])

  return (
    <section ref={box} className={beside ? styles.beside : styles.preview} aria-label={title} data-copy="skip">
      <div className={styles.head}>
        <Icon src={iconFile} size={14} />
        <span className={styles.title}>{title}</span>
        <span className={styles.kind}>Page</span>
        <span className={styles.space} />
        <button type="button" className={styles.action} onClick={onOpen}>
          Preview beside
        </button>
        <button
          type="button"
          className={styles.icon}
          aria-label="Over the whole window"
          title="Over the whole window"
          disabled={!page}
          onClick={() => setWhole(true)}
        >
          <Icon src={iconExpand} size={14} />
        </button>
      </div>
      <div className={styles.body} style={{ aspectRatio: page ? aspectOf(page) : 16 / 9 }}>
        {frame ? (
          <iframe className={styles.frame} title={title} sandbox="allow-scripts" {...frame} />
        ) : (
          <p className={styles.note}>{problem ?? 'Opening the page…'}</p>
        )}
      </div>
      {whole && frame && (
        <WholePage
          title={title}
          frame={frame}
          onOpen={() => {
            setWhole(false)
            onOpen()
          }}
          onClose={() => setWhole(false)}
        />
      )}
    </section>
  )
}

/** The page over the whole window. Esc closes it. */
export function WholePage({
  title,
  frame,
  opens = 'Preview beside',
  onOpen,
  onClose,
}: {
  title: string
  frame: { src: string } | { srcDoc: string }
  /** What the button does that leaves it, `onOpen`: beside the chat here, and elsewhere the chat itself. */
  opens?: string
  onOpen: () => void
  onClose: () => void
}) {
  const close = useRef(onClose)
  close.current = onClose
  useEffect(() => {
    const press = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      close.current()
    }
    document.addEventListener('keydown', press, true)
    return () => document.removeEventListener('keydown', press, true)
  }, [])
  return createPortal(
    <div className={styles.whole} role="dialog" aria-modal="true" aria-label={title}>
      <div className={styles.wholeHead}>
        {(bridge?.platform ?? 'darwin') === 'darwin' && <span className={styles.windowButtons} />}
        <span className={styles.title}>{title}</span>
        <span className={styles.kind}>Page</span>
        <span className={styles.space} />
        <button type="button" className={styles.action} onClick={onOpen}>
          {opens}
        </button>
        <button type="button" className={styles.icon} aria-label="Close" onClick={onClose}>
          <Icon src={iconClose} size={16} />
        </button>
      </div>
      <iframe className={styles.wholeFrame} title={title} sandbox="allow-scripts" {...frame} />
    </div>,
    document.body,
  )
}
