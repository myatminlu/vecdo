import { type CSSProperties, type MouseEvent, memo, useEffect, useId, useRef, useState } from 'react'
import { lessMotion } from '../appearance/prefs.ts'
import styles from './Character.module.css'
import { gazeTo, type Point } from './gaze.ts'
import { CALMS, type Mood, type Play, playOf } from './mood.ts'

/** Up to this size only what can be told apart is drawn: no mouth, no mark, no gold leaf. */
const SMALL = 40
/** How far down its eyes are. */
const EYES = 0.43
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

/** What it lets off when it is angry, and the mark of anger that comics draw at the head. */
const STEAM = 'M0 0a4 4 0 0 1 3.4-5.2 5.4 5.4 0 0 1 9.8-1.2A4.6 4.6 0 0 1 14 2.4H2.6A2.6 2.6 0 0 1 0 0z'
const VEIN = 'M-7-2.6Q-2.6-2.6-2.6-7M2.6-7Q2.6-2.6 7-2.6M7 2.6Q2.6 2.6 2.6 7M-2.6 7Q-2.6 2.6-7 2.6'
/** When it cries they run down its screen, and drops fly off. */
const TEARS = 'M38.5 43V70M61.5 43V70'
const DROP = 'M7-8.5C9.2-4.7 11.5-2.3 11.5.6a4.5 4.5 0 0 1-9 0C2.5-2.3 4.8-4.7 7-8.5z'

const STILL = { transform: 'none' }
const to = (transform: string, offset?: number): Keyframe =>
  offset === undefined ? { transform } : { transform, offset }

/** What the character does once. Nothing moves for those who asked for less motion. */
function movesOf(svg: SVGSVGElement) {
  const running = new Map<string, Animation[]>()
  const timers: ReturnType<typeof setTimeout>[] = []
  const after = (ms: number, act: () => void) => void timers.push(setTimeout(act, ms))
  const rest = (part: string) => {
    for (const one of running.get(part) ?? []) one.cancel()
    running.delete(part)
  }
  /** Only the last one of a part goes on, so that many clicks do not pile up. */
  const move = (part: string, frames: Keyframe[], duration: number, easing = 'ease-in-out') => {
    rest(part)
    // jsdom, in which the tests draw whole pages, has no animations.
    if (lessMotion() || !svg.animate) return
    const parts = [...svg.querySelectorAll(`[data-part="${part}"]`)]
    running.set(
      part,
      parts.map((one) => one.animate(frames, { duration, easing })),
    )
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
  const shake = (px: number, degrees: number, times: number, duration: number) => {
    const sides = Array.from({ length: times }, (_, at) => (at % 2 ? -1 : 1))
    const steps = sides.map((side) => to(`translateX(${side * px}px) rotate(${side * degrees}deg)`))
    move('rock', [STILL, ...steps, STILL], duration, 'linear')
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
    /** What a click does. `again`: it did so already. */
    play: (play: Play, again: boolean) => {
      if (play === 'laughs') swing(36, 3200)
      else if (play === 'angry') shake(2.6, 1.8, 13, 760)
      // It wants to be left alone.
      else if (again) shake(3, 4, 3, 420)
      else {
        rest('rock')
        move('squash', [STILL, to('scale(1.08, 0.91)', 0.3), to('scale(0.96, 1.05)', 0.65), STILL], 520)
      }
    },
    stop: () => {
      for (const timer of timers.splice(0)) clearTimeout(timer)
      for (const part of [...running.keys()]) rest(part)
    },
  }
}

/** It looks straight ahead again. */
function forward(svg: SVGSVGElement) {
  for (const what of ['--look-x', '--look-y', '--lean']) svg.style.removeProperty(what)
}

/**
 * The character of Vecdo Bot, as the owner chose it on 2026-12-23: the Burmese toy that always stands up again
 * (pyit taing htaung), with a screen for a face and the mark of Vecdo on its plate. It shows what `moodOf` says and is
 * only a picture: what it means is in the words beside it.
 */
export const Character = memo(function Character({
  mood,
  size,
  sign = true,
  looksAt = null,
  starts = 0,
  playful = false,
}: {
  mood: Mood
  /** In pixels. */
  size: number
  /** The sign beside it, like the question mark. Not where a dot says the same already. */
  sign?: boolean
  /** Where the user writes to it: it bends and looks there. */
  looksAt?: Point | null
  /** How many tasks it has started. One more sends a light off. */
  starts?: number
  /** It looks at the pointer in the whole window, laughs when it is clicked, and sulks when that is too often. */
  playful?: boolean
}) {
  const id = useId()
  const svg = useRef<SVGSVGElement>(null)
  const moves = useRef<ReturnType<typeof movesOf>>(null)
  const before = useRef(mood)
  const started = useRef(starts)
  const [calm, setCalm] = useState(false)
  /** What the clicks did, after how many in a row, and whether it turns its face to the left. */
  const [played, setPlayed] = useState<{ play: Play; clicks: number; left: boolean } | null>(null)
  const play = played?.play
  const small = size <= SMALL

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
      setPlayed(null)
    }
  }, [mood])

  // Left alone it calms down step by step. Every click begins that anew.
  useEffect(() => {
    if (!played) return
    const { to: next, ms } = CALMS[played.play]
    const timer = setTimeout(() => setPlayed(next && { ...played, play: next }), ms)
    return () => clearTimeout(timer)
  }, [played])

  useEffect(() => {
    if (starts > started.current && mood !== 'serious' && mood !== 'down') moves.current?.send()
    started.current = starts
  }, [starts, mood])

  // While it has nothing to show it blinks or looks around, once every 4 to 9 seconds, and is still in between.
  const plays = play !== undefined
  useEffect(() => {
    if (plays || !(mood === 'quiet' || (mood === 'working' && calm))) return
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
  }, [mood, calm, small, plays])

  // The light on the mark steps by a timer and not by an animation, so that nothing is drawn between two steps.
  useEffect(() => {
    const drawn = svg.current
    if (!drawn || small || mood !== 'working') return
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
  }, [mood, calm, small])

  // It looks where the user is, with open eyes: at the pointer, and at what they write. Not at a permission, over which
  // nothing of it moves.
  const looks = playful && (mood === 'quiet' || mood === 'working' || mood === 'asking' || mood === 'done')
  useEffect(() => {
    const drawn = svg.current
    if (!drawn) return
    // What comes over it, like a permission, ends that at once.
    if (!looks) return forward(drawn)
    const look = (at: Point | null) => {
      if (!at || lessMotion()) return forward(drawn)
      const box = drawn.getBoundingClientRect()
      const { x, y } = gazeTo(at.x - box.left - box.width / 2, at.y - box.top - box.height * EYES)
      drawn.style.setProperty('--look-x', `${x}px`)
      drawn.style.setProperty('--look-y', `${y}px`)
      drawn.style.setProperty('--lean', `${x}deg`)
    }
    look(looksAt)
    const follow = ({ clientX, clientY }: PointerEvent) => look({ x: clientX, y: clientY })
    const leave = () => look(null)
    const page = document.documentElement
    window.addEventListener('pointermove', follow)
    page.addEventListener('pointerleave', leave)
    return () => {
      window.removeEventListener('pointermove', follow)
      page.removeEventListener('pointerleave', leave)
    }
  }, [looks, looksAt])

  const touch = ({ clientX, currentTarget }: MouseEvent) => {
    // It does not play while it is down or while something serious is asked.
    if (mood === 'serious' || mood === 'down') return moves.current?.blink()
    const clicks = (played?.clicks ?? 0) + 1
    const next = playOf(clicks, mood)
    moves.current?.play(next, played?.play === next)
    const box = currentTarget.getBoundingClientRect()
    // Away from the pointer, and it stays so while it sulks.
    const left = played?.play === 'sulks' ? played.left : clientX > box.left + box.width / 2
    setPlayed({ play: next, clicks, left })
  }

  const url = (part: string) => `url(#${id}${part})`
  const picture = (
    <svg
      ref={svg}
      className={styles.doll}
      data-mood={mood}
      data-calm={calm || undefined}
      data-play={play}
      data-turn={played ? (played.left ? 'left' : 'right') : undefined}
      data-listening={(looksAt && mood === 'quiet') || undefined}
      data-small={small || undefined}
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
            {/* All that is on its front turns with its face, and ends where the toy does. */}
            <g clipPath={playful ? url('egg') : undefined}>
              <g className={styles.front}>
                <rect className={styles.gold} x="21" y="15.5" width="58" height="49" rx="24" />
                <rect className={styles.screen} x="22.5" y="17" width="55" height="46" rx="22.5" />
                <g className={styles.fringe} clipPath={url('screen')}>
                  {FRINGE.map((length, at) => (
                    // biome-ignore lint/suspicious/noArrayIndexKey: The fringe never changes.
                    <rect key={at} x={20.8 + at * 4.5} y="14" width="4" height={length + 3} rx="1" />
                  ))}
                </g>
                {play === 'cries' && (
                  <g clipPath={url('screen')}>
                    <g className={styles.look}>
                      <path className={styles.tears} d={TEARS} />
                      <path className={styles.runs} d={TEARS} />
                    </g>
                  </g>
                )}
                <g className={styles.look}>
                  <Eye x={38.5} />
                  <Eye x={61.5} />
                  {!small && (
                    <path
                      className={`${styles.line} ${styles.brow}`}
                      d="M32.5 33Q38 28 44 31.5M56 31.5Q62 28 67.5 33"
                    />
                  )}
                  {(play === 'sulks' || play === 'angry') && (
                    <path className={`${styles.line} ${styles.scowl}`} d="M30.5 31.5 44.5 37M69.5 31.5 55.5 37" />
                  )}
                  {play === 'cries' && (
                    <>
                      <path className={`${styles.line} ${styles.woe}`} d="M31.8 33.2 43 29M68.2 33.2 57 29" />
                      <path className={styles.line} d="M33.2 42.5H43.8M56.2 42.5H66.8" />
                    </>
                  )}
                </g>
                {!small && (
                  <g className={styles.mouth}>
                    <path className={`${styles.line} ${styles.flat}`} d="M47 55.5H53" />
                    <path className={`${styles.line} ${styles.smile}`} d="M45.5 54Q50 60 54.5 54" />
                    <circle className={`${styles.line} ${styles.oh}`} cx="50" cy="55.5" r="2.3" />
                    <path className={`${styles.line} ${styles.dots}`} d="M44 55.5h0.1M50 55.5h0.1M56 55.5h0.1" />
                    {(play === 'sulks' || play === 'peeks') && (
                      <path className={styles.line} d="M45.5 58Q50 52.5 54.5 58" />
                    )}
                    {play === 'angry' && (
                      <path
                        className={`${styles.line} ${styles.grit}`}
                        d="M42.5 57.6l3.75-3.8 3.75 3.8 3.75-3.8 3.75 3.8"
                      />
                    )}
                    {play === 'cries' && (
                      <path className={`${styles.line} ${styles.grit}`} d="M45 58.6Q50 50.6 55 58.6Z" />
                    )}
                  </g>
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
        </g>
      </g>
      {(play === 'angry' || play === 'cries') &&
        ['translate(86 29)', 'translate(14 29) scale(-1 1)'].map((side) => (
          <g key={side} transform={side}>
            <path className={styles.puff} d={play === 'angry' ? STEAM : DROP} />
          </g>
        ))}
      {play === 'angry' && <path className={styles.vein} transform="translate(18 5)" d={VEIN} />}
      <circle className={styles.spark} data-part="spark" cx="50" cy="77" r="5" />
      {mood === 'asleep' && !small && !play && (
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
      // The keys stay in the message.
      onMouseDown={(event) => event.preventDefault()}
      onClick={touch}
    >
      {picture}
    </button>
  )
})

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
