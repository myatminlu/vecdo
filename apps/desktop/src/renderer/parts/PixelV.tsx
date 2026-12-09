import type { CSSProperties } from 'react'
import styles from './PixelV.module.css'

/** The blocks of the V on the 3×3 grid, column and row, in the order the light runs: down the left side, up the right. */
const V = [
  [0, 0],
  [0, 1],
  [1, 2],
  [2, 1],
  [2, 0],
] as const

/** The class of each place of the V, by its order along it. */
const PLACES = [styles.v0, styles.v1, styles.v2, styles.v3, styles.v4]

/**
 * Pixel V, the mark of Vecdo at work, chosen by the user from designs of a light on the V of Vecdo, a relay and blocks:
 * a V on a grid of blocks, with a light that runs along it and back with a short tail and flashes at each end. It is
 * drawn in the colour of the agent that works. While the turn waits for the user, the whole V is lit in the colour of
 * waiting and breathes.
 */
export function PixelV({ colour, waiting = false, size = 14 }: { colour: string; waiting?: boolean; size?: number }) {
  return (
    <svg
      className={`${styles.mark} ${waiting ? styles.waiting : ''}`}
      style={{ '--mark': waiting ? 'var(--status-waiting)' : colour } as CSSProperties}
      width={size}
      height={size}
      viewBox="0 0 14 14"
      aria-hidden
    >
      {[0, 1, 2].flatMap((row) =>
        [0, 1, 2].map((column) => {
          const place = V.findIndex(([c, r]) => c === column && r === row)
          return (
            <rect
              key={`${column}-${row}`}
              className={place === -1 ? styles.off : PLACES[place]}
              x={0.8 + column * 4.5}
              y={0.8 + row * 4.5}
              width={3.4}
              height={3.4}
              rx={0.7}
            />
          )
        }),
      )}
    </svg>
  )
}

/**
 * The V of Pixel V standing still in grey, in front of a note from Vecdo in the chat, as the owner chose on 2026-12-09
 * instead of the icon of agents: quiet, and the mark of Vecdo.
 */
export function StillV({ size = 10 }: { size?: number }) {
  return (
    <svg className={styles.still} width={size} height={size} viewBox="0 0 14 14" aria-hidden>
      {V.map(([column, row]) => (
        <rect key={`${column}-${row}`} x={0.8 + column * 4.5} y={0.8 + row * 4.5} width={3.4} height={3.4} rx={0.7} />
      ))}
    </svg>
  )
}
