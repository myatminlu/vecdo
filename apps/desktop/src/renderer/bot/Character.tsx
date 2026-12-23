import { type CSSProperties, type PointerEvent, useEffect, useId, useRef, useState } from 'react'
import { lessMotion } from '../appearance/prefs.ts'
import styles from './Character.module.css'
import type { Mood } from './mood.ts'

/** Up to this size only what can be told apart is drawn: no mouth, no mark, no gold leaf. */
const SMALL = 40
/** It rocks this long while it works. After that only the light on the mark runs, so that it can stand there all day. */
const LIVELY_MS = 12_000
/** The blocks of the mark of Vecdo (docs/brand/logo/svg/vecdo-mark-on-dark.svg), in the order the light runs. */
const LIT = [
  [0, 0],
  [0, 30],
  [30, 60],
  [60, 30],
  [60, 0],
] as const
const UNLIT = [
  [30, 0],
  [30, 30],
  [0, 60],
  [60, 60],
] as const
/** The light goes down the left side of the V, up the right, and back. */
const RUN = [0, 1, 2, 3, 4, 3, 2, 1]
const EGG = 'M50 5C71 5 88 33 88 60 88 83 72 95 50 95S12 83 12 60C12 33 29 5 50 5Z'
const FRINGE = [13, 9, 11, 7, 9, 6, 8, 6, 9, 7, 11, 9, 13]

const STILL = { transform: 'none' }
const to = (transform: string, offset?: number): Keyframe =>
  offset === undefined ? { transform } : { transform, offset }

/** What the character does once. Nothing moves for those who asked for less motion. */
function movesOf(svg: SVGSVGElement) {
  const running: Animation[] = []
  const timers: ReturnType<typeof setTimeout>[] = []
  const after = (ms: number, act: () => void) => void timers.push(setTimeout(act, ms))
  const move = (part: string, frames: Keyframe[], duration: number, easing = 'ease-in-out') => {
    if (lessMotion()) return
    for (const one of svg.querySelectorAll(`[data-part="${part}"]`))
      running.push(one.animate(frames, { duration, easing }))
  }
  /** Rocks and comes to rest, like the toy that always stands up again. */
  const swing = (degrees: number, duration = 2600) => {
    const steps = Array.from({ length: 53 }, (_, step) => {
      const seconds = ((step / 52) * duration) / 1000
      const angle = Math.exp(-1.5 * seconds) * (1 - step / 52) * degrees * Math.sin(7.4 * seconds)
      return to(`translateX(${angle * 0.6}px) rotate(${angle}deg)`)
    })
    move('rock', steps, duration, 'linear')
  }
  return {
    after,
    swing,
    blink: () => move('lid', [STILL, to('scaleY(0.08)'), STILL], 190),
    glance: (x: number) =>
      move('gaze', [STILL, to(`translateX(${x}px)`, 0.2), to(`translateX(${x}px)`, 0.8), STILL], 1500),
    hop: () => {
      move(
        'squash',
        [
          STILL,
          to('scale(1.12, 0.84)', 0.18),
          to('translateY(-18px) scale(0.94, 1.08)', 0.48),
          to('scale(1.1, 0.88)', 0.76),
          STILL,
        ],
        760,
      )
      after(700, () => swing(14))
    },
    /** A light leaves the mark, for a task that starts. */
    send: () => {
      move('squash', [STILL, to('scale(1.08, 0.9)', 0.25), to('scale(0.96, 1.05)', 0.5), STILL], 600)
      after(220, () =>
        move(
          'spark',
          [
            { opacity: 1, ...STILL },
            { opacity: 1, ...to('translate(26px, -46px) scale(1.15)', 0.55) },
            { opacity: 0, ...to('translate(58px, -66px) scale(0.5)') },
          ],
          1100,
          'ease-out',
        ),
      )
    },
    stop: () => {
      for (const timer of timers.splice(0)) clearTimeout(timer)
      for (const one of running.splice(0)) one.cancel()
    },
  }
}

/**
 * The character of Vecdo Bot, as the owner chose it on 2026-12-23: the Burmese toy that always stands up again
 * (pyit taing htaung), with a screen for a face and the mark of Vecdo on its plate. It shows what `moodOf` says and is
 * only a picture: what it means is in the words beside it.
 */
export function Character({
  mood,
  size,
  sign = true,
  listening = false,
  starts = 0,
  playful = false,
}: {
  mood: Mood
  /** In pixels. */
  size: number
  /** The sign beside it, like the question mark. Not where a dot says the same already. */
  sign?: boolean
  /** The user writes to it: it looks down at the box. */
  listening?: boolean
  /** How many tasks it has started. One more sends a light off. */
  starts?: number
  /** It looks at the pointer and laughs when it is clicked. */
  playful?: boolean
}) {
  const id = useId()
  const svg = useRef<SVGSVGElement>(null)
  const moves = useRef<ReturnType<typeof movesOf>>(null)
  const before = useRef(mood)
  const started = useRef(starts)
  const [seen, setSeen] = useState(false)
  const [calm, setCalm] = useState(false)
  const [laughs, setLaughs] = useState(false)
  const small = size <= SMALL

  useEffect(() => {
    if (!svg.current) return
    const watcher = new IntersectionObserver((entries) => setSeen(entries.at(-1)?.isIntersecting ?? false))
    watcher.observe(svg.current)
    return () => watcher.disconnect()
  }, [])

  // What it does once, when its mood changes.
  useEffect(() => {
    if (!svg.current) return
    const now = movesOf(svg.current)
    moves.current = now
    const was = before.current
    before.current = mood
    if (was !== mood && mood === 'done') now.hop()
    // It stands up again, which is what the toy is for.
    if (was === 'down' && mood !== 'down' && mood !== 'serious') now.after(350, () => now.swing(-22, 3000))
    if (mood === 'working') now.after(LIVELY_MS, () => setCalm(true))
    return () => {
      now.stop()
      setCalm(false)
      setLaughs(false)
    }
  }, [mood])

  useEffect(() => {
    if (starts > started.current && mood !== 'serious' && mood !== 'down') moves.current?.send()
    started.current = starts
  }, [starts, mood])

  // While it has nothing to show it blinks or looks around, once every 4 to 9 seconds, and is still in between.
  useEffect(() => {
    if (!seen || !(mood === 'quiet' || (mood === 'working' && calm))) return
    let timer: ReturnType<typeof setTimeout>
    const next = () => {
      timer = setTimeout(
        () => {
          const chance = Math.random()
          const side = Math.random() < 0.5 ? -1 : 1
          if (!document.hidden) {
            if (small || chance < 0.45) moves.current?.blink()
            else if (chance < 0.7) moves.current?.glance(4 * side)
            else moves.current?.swing(6 * side, 2200)
          }
          next()
        },
        4000 + Math.random() * 5000,
      )
    }
    next()
    return () => clearTimeout(timer)
  }, [seen, mood, calm, small])

  // The light on the mark steps by a timer and not by an animation, so that nothing is drawn between two steps.
  useEffect(() => {
    const drawn = svg.current
    if (!drawn || !seen || small || mood !== 'working') return
    let step = 0
    const timer = setInterval(
      () => {
        if (lessMotion()) delete drawn.dataset.light
        else if (!document.hidden) drawn.dataset.light = String(RUN[step++ % RUN.length])
      },
      calm ? 360 : 140,
    )
    return () => {
      clearInterval(timer)
      delete drawn.dataset.light
    }
  }, [seen, mood, calm, small])

  const touch = () => {
    const now = moves.current
    if (!now) return
    // It does not play while it is down, asleep, or while something serious is asked.
    if (mood === 'serious' || mood === 'down' || mood === 'asleep') return now.blink()
    now.swing(36, 3200)
    setLaughs(true)
    now.after(1300, () => setLaughs(false))
  }
  const follow = ({ clientX, clientY, currentTarget }: PointerEvent) => {
    if (lessMotion() || mood === 'serious') return leave()
    const box = currentTarget.getBoundingClientRect()
    const reach = (at: number) => Math.max(-1, Math.min(1, at * 1.6)) * 3
    svg.current?.style.setProperty('--look-x', `${reach((clientX - box.left) / box.width - 0.5)}px`)
    svg.current?.style.setProperty('--look-y', `${reach((clientY - box.top) / box.height - 0.5) * 0.7}px`)
  }
  const leave = () => {
    svg.current?.style.removeProperty('--look-x')
    svg.current?.style.removeProperty('--look-y')
  }

  const url = (part: string) => `url(#${id}${part})`
  const picture = (
    <svg
      ref={svg}
      className={styles.doll}
      data-mood={mood}
      data-calm={calm || undefined}
      data-laughs={laughs || undefined}
      data-listening={(listening && mood === 'quiet') || undefined}
      data-small={small || undefined}
      data-away={!seen || undefined}
      viewBox="0 0 100 100"
      width={size}
      height={size}
      aria-hidden
    >
      <defs>
        <Shade id={`${id}gold`} from={52} to={98} />
        <Shade id={`${id}hood`} from={5} to={78} />
        <linearGradient id={`${id}ember`} gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="0" y2="83">
          <stop offset="0" stopColor="#ffb25e" />
          <stop offset="0.5" stopColor="#ff6a2b" />
          <stop offset="1" stopColor="#e2391a" />
        </linearGradient>
        <clipPath id={`${id}egg`}>
          <path d={EGG} />
        </clipPath>
        <clipPath id={`${id}screen`}>
          <rect x="22.5" y="17" width="55" height="46" rx="22.5" />
        </clipPath>
      </defs>
      <ellipse className={styles.ground} cx="50" cy="96" rx="28" ry="3.5" />
      <g className={styles.pose}>
        <g className={styles.rock} data-part="rock">
          <g className={styles.squash} data-part="squash">
            <path d={EGG} fill={url('gold')} />
            <g clipPath={url('egg')}>
              {!small && (
                <>
                  <path className={styles.leaf} d="M14 72 28 80 20 92zM60 84 74 78 70 96zM38 88 50 90 44 97z" />
                  <path className={styles.fold} d="M28 80 38 88 26 97zM74 78 90 66 84 88zM50 90 60 84 62 97z" />
                </>
              )}
              <path d="M0 0H100V57Q78 77 50 77T0 57Z" fill={url('hood')} />
              <path className={styles.trim} d="M0 57Q22 77 50 77T100 57" />
              {!small && <path className={styles.shine} d="M19 34Q24 18 37 11.5" />}
            </g>
            <rect className={styles.gold} x="21" y="15.5" width="58" height="49" rx="24" />
            <rect className={styles.screen} x="22.5" y="17" width="55" height="46" rx="22.5" />
            <g className={styles.fringe} clipPath={url('screen')}>
              {FRINGE.map((length, at) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: The fringe never changes.
                <rect key={at} x={20.8 + at * 4.5} y="14" width="4" height={length + 3} rx="1" />
              ))}
            </g>
            {!small && (
              <path className={`${styles.line} ${styles.brow}`} d="M32.5 33Q38 28 44 31.5M56 31.5Q62 28 67.5 33" />
            )}
            <g className={styles.look}>
              <Eye x={38.5} />
              <Eye x={61.5} />
            </g>
            {!small && (
              <>
                <path className={`${styles.line} ${styles.flat}`} d="M47 55.5H53" />
                <path className={`${styles.line} ${styles.smile}`} d="M45.5 54Q50 60 54.5 54" />
                <circle className={`${styles.line} ${styles.oh}`} cx="50" cy="55.5" r="2.3" />
                <path className={`${styles.line} ${styles.dots}`} d="M44 55.5h0.1M50 55.5h0.1M56 55.5h0.1" />
              </>
            )}
            <Cheek x={30.5} />
            <Cheek x={69.5} />
            {!small &&
              [19.5, 32, 68, 80.5].map((x) => (
                <circle key={x} className={styles.bead} cx={x} cy={x > 25 && x < 75 ? 71.5 : 64} r="2.5" />
              ))}
            <circle className={styles.plate} cx="50" cy="77.5" r="11.5" />
            {!small && (
              <>
                <circle className={styles.dark} cx="50" cy="77.5" r="9.8" />
                <svg x="43.6" y="71.1" width="12.8" height="12.8" viewBox="0 0 83 83" aria-hidden>
                  {UNLIT.map(([x, y]) => (
                    <rect key={`${x}-${y}`} className={styles.unlit} x={x} y={y} width="23" height="23" rx="4.5" />
                  ))}
                  <g className={styles.mark} fill={url('ember')}>
                    {LIT.map(([x, y]) => (
                      <rect key={`${x}-${y}`} x={x} y={y} width="23" height="23" rx="4.5" />
                    ))}
                  </g>
                </svg>
              </>
            )}
          </g>
        </g>
      </g>
      <circle className={styles.spark} data-part="spark" cx="50" cy="77" r="5" />
      {mood === 'asleep' && !small && (
        <g className={styles.sleep}>
          <text x="84" y="22">
            z
          </text>
          <text x="93" y="10">
            z
          </text>
        </g>
      )}
      {sign && <Sign mood={mood} />}
    </svg>
  )
  if (!playful) return picture
  // Only a toy, so the keyboard and screen readers pass it by.
  return (
    <button
      type="button"
      className={styles.toy}
      tabIndex={-1}
      aria-hidden
      onClick={touch}
      onPointerMove={follow}
      onPointerLeave={leave}
    >
      {picture}
    </button>
  )
}

/** From light to dark, in the three shades that the CSS gives its class. */
function Shade({ id, from, to: end }: { id: string; from: number; to: number }) {
  const shades = id.endsWith('gold')
    ? [styles.gold1, styles.gold2, styles.gold3]
    : [styles.hood1, styles.hood2, styles.hood3]
  return (
    <linearGradient id={id} gradientUnits="userSpaceOnUse" x1="0" y1={from} x2="0" y2={end}>
      {shades.map((shade, at) => (
        <stop key={shade} className={shade} offset={at / 2} />
      ))}
    </linearGradient>
  )
}

function Eye({ x }: { x: number }) {
  return (
    <g className={styles.eye}>
      <g className={styles.open} data-part="gaze">
        <g className={styles.lid} data-part="lid">
          <rect className={styles.glow} x={x - 6.5} y="34" width="13" height="19" rx="6.5" />
          <rect className={styles.light} x={x - 4.6} y="36" width="9.2" height="15" rx="4.6" />
          <circle className={styles.glint} cx={x + 1.4} cy="40" r="1.8" />
        </g>
      </g>
      <path className={`${styles.line} ${styles.happy}`} d={`M${x - 4.8} 46Q${x} 36.5 ${x + 4.8} 46`} />
      <path className={`${styles.line} ${styles.shut}`} d={`M${x - 4.8} 44Q${x} 47.5 ${x + 4.8} 44`} />
    </g>
  )
}

function Cheek({ x }: { x: number }) {
  return (
    <g className={styles.cheek}>
      {[0, 3.6].flatMap((right) =>
        [0, 3.6].map((down) => (
          <rect key={`${right}-${down}`} x={x - 3.3 + right} y={49.7 + down} width="3" height="3" rx="0.9" />
        )),
      )}
    </g>
  )
}

const SIGNS: Partial<Record<Mood, { colour: string; behind: string; shape: string; line: string }>> = {
  asking: {
    colour: 'var(--status-waiting)',
    behind: 'M-15-15h30v30H0l-15 7z',
    shape: 'M-6-12H6a6 6 0 0 1 6 6V5a6 6 0 0 1-6 6H-1l-8 6V10a6 6 0 0 1-3-5V-6a6 6 0 0 1 6-6z',
    line: 'M-3.6-4a3.7 3.7 0 1 1 5.4 3.2C.4 0 0 .8 0 2M0 6.4v.1',
  },
  done: {
    colour: 'var(--status-done)',
    behind: 'M-15.5 0a15.5 15.5 0 1 0 31 0a15.5 15.5 0 1 0-31 0z',
    shape: 'M-12.5 0a12.5 12.5 0 1 0 25 0a12.5 12.5 0 1 0-25 0z',
    line: 'M-5.5.5-1.5 4.5 5.5-4',
  },
  down: {
    colour: 'var(--status-danger)',
    behind: 'M0-18 18 13H-18z',
    shape: 'M0-13 14 11H-14z',
    line: 'M0-5V2.5M0 7.4v.1',
  },
  working: {
    colour: 'var(--status-running)',
    behind: 'M-7-10H7a10 10 0 0 1 0 20H-7a10 10 0 0 1 0-20z',
    shape: 'M-7-7H7a7 7 0 0 1 0 14H-7a7 7 0 0 1 0-14z',
    line: 'M-7 0h.1M0 0h.1M7 0h.1',
  },
}

/** A state is told by the shape of its sign and not by its colour alone. */
function Sign({ mood }: { mood: Mood }) {
  const sign = SIGNS[mood === 'serious' ? 'asking' : mood]
  if (!sign) return null
  return (
    <g className={styles.sign} style={{ '--sign': sign.colour } as CSSProperties}>
      <path className={styles.behind} d={sign.behind} />
      <path className={styles.shape} d={sign.shape} />
      <path className={styles.words} d={sign.line} />
    </g>
  )
}
