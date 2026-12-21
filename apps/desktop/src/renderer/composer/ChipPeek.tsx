import { type ReactNode, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { usePlacement } from '../parts/placement.ts'
import styles from './Chip.module.css'
import { nameOf } from './chips.ts'
import { chipAt } from './editor.ts'

/** How long the pointer rests on a chip before its large picture comes, so that passing over the words shows nothing. */
const REST_MS = 120

/** The large picture of a chip, with its whole name. */
interface Peek {
  element: HTMLElement
  picture: string
  name: string
}

/** What the chip under an element shows large, `null` without a picture. */
function peekOf(target: EventTarget | null): Peek | null {
  const found = target instanceof Element ? chipAt(target) : null
  const picture = found?.element.querySelector('img')?.getAttribute('src')
  if (!found || !picture) return null
  const detail = found.element.dataset.detail
  return { element: found.element, picture, name: [nameOf(found.chip), detail].filter(Boolean).join(' · ') }
}

/**
 * The words of a message with chips, in the composer or sent: the picture of a chip comes large while the pointer is on
 * it, or the focus, as the owner chose on 2026-12-17 (B1), so that it is clear which of many screenshots one is.
 * `hidden`: not now, like while the menu of a chip is open.
 */
export function ChipPeek({
  hidden,
  inline = false,
  className,
  children,
}: {
  hidden: boolean
  /** Among words, as a `span`. */
  inline?: boolean
  className?: string | undefined
  children: ReactNode
}) {
  const [peek, setPeek] = useState<Peek | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const over = useRef<HTMLElement | null>(null)

  const leave = () => {
    clearTimeout(timer.current)
    over.current = null
    setPeek(null)
  }
  const enter = (target: EventTarget | null) => {
    const next = peekOf(target)
    if (!next) return leave()
    if (next.element === over.current) return
    over.current = next.element
    clearTimeout(timer.current)
    // From one chip to the next it changes at once.
    if (peek) setPeek(next)
    else timer.current = setTimeout(() => setPeek(next), REST_MS)
  }
  useEffect(() => () => clearTimeout(timer.current), [])

  const Box = inline ? 'span' : 'div'
  return (
    <Box
      className={className}
      onMouseOver={(event) => enter(event.target)}
      onMouseLeave={leave}
      onFocus={(event) => {
        if (event.target.matches(':focus-visible')) enter(event.target)
      }}
      onBlur={leave}
      onKeyDown={leave}
      onMouseDown={leave}
      onDragStart={leave}
      onWheel={leave}
    >
      {children}
      {peek && !hidden && peek.element.isConnected && <Large key={peek.picture} peek={peek} />}
    </Box>
  )
}

function Large({ peek }: { peek: Peek }) {
  const anchor = useRef<HTMLElement | null>(peek.element)
  const popup = useRef<HTMLDivElement>(null)
  /** The height of the picture is known once it is there, and then its place is measured again. */
  const [loaded, setLoaded] = useState(0)
  const place = usePlacement(anchor, popup, { content: loaded })
  return createPortal(
    <div
      ref={popup}
      className={styles.peek}
      {...place}
      style={{ ...place.style, ...(loaded ? {} : { opacity: 0 }) }}
      data-chip-peek
      aria-hidden
    >
      <img className={styles.peekPicture} src={peek.picture} alt="" onLoad={() => setLoaded(1)} />
      <span className={styles.peekName}>{peek.name}</span>
    </div>,
    document.body,
  )
}
