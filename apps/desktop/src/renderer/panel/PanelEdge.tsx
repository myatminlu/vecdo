import { type RefObject, useState } from 'react'
import styles from './PanelEdge.module.css'
import { PANEL_LEAST, PANEL_STEP } from './tools.ts'

/**
 * The line between the chat and the tool panel, which the user drags to make the panel narrower or wider, like in the
 * app the owner showed on 2026-12-09. The pointer shows that it can be dragged, a thin line lights up under it and while
 * it is dragged, and the panel follows at once. A double click gives the panel its first width back, and ← and → move
 * the line too. The chat that comes in from the right has the same line.
 */
export function PanelEdge({
  row,
  width,
  most,
  least = PANEL_LEAST,
  name = '--panel-width',
  label = 'Width of the panel',
  onResizing,
  onWidth,
  onReset,
}: {
  /** The row of the chat and the panel, whose `name` the panel follows while the line is dragged. */
  row: RefObject<HTMLElement | null>
  width: number
  most: number
  least?: number
  name?: `--${string}`
  /** What the line is, for who hears the screen. */
  label?: string
  /** While the line is dragged, so that the panel does not glide behind the pointer. */
  onResizing: (resizing: boolean) => void
  onWidth: (width: number) => void
  onReset: () => void
}) {
  const [dragging, setDragging] = useState(false)
  const clamp = (wanted: number) => Math.round(Math.max(least, Math.min(most, wanted)))
  return (
    <div className={styles.edge}>
      <hr
        aria-orientation="vertical"
        aria-label={label}
        aria-valuenow={width}
        aria-valuemin={least}
        aria-valuemax={most}
        tabIndex={0}
        title="Drag to make the panel narrower or wider. A double click gives it its first width."
        className={styles.handle}
        data-dragging={dragging || undefined}
        onPointerDown={(event) => {
          if (event.button !== 0) return
          // No text is selected meanwhile and the composer keeps the keys, and the line keeps the pointer, also over a
          // page in the panel.
          event.preventDefault()
          const handle = event.currentTarget
          handle.setPointerCapture(event.pointerId)
          const from = event.clientX
          let next = width
          setDragging(true)
          onResizing(true)
          document.body.dataset.resizing = ''
          const move = (moving: PointerEvent) => {
            next = clamp(width + from - moving.clientX)
            // Straight to the styles, so that the panel follows every move without drawing the chat again.
            row.current?.style.setProperty(name, `${next}px`)
          }
          const end = () => {
            handle.removeEventListener('pointermove', move)
            handle.removeEventListener('pointerup', end)
            handle.removeEventListener('pointercancel', end)
            delete document.body.dataset.resizing
            setDragging(false)
            onResizing(false)
            if (next !== width) onWidth(next)
          }
          handle.addEventListener('pointermove', move)
          handle.addEventListener('pointerup', end)
          handle.addEventListener('pointercancel', end)
        }}
        onDoubleClick={onReset}
        onKeyDown={(event) => {
          const step = event.shiftKey ? PANEL_STEP * 4 : PANEL_STEP
          if (event.key === 'ArrowLeft') onWidth(clamp(width + step))
          else if (event.key === 'ArrowRight') onWidth(clamp(width - step))
          else return
          event.preventDefault()
        }}
      />
    </div>
  )
}
