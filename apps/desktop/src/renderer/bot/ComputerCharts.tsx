import { type ComputerLook, type ComputerMoment, type ComputerNow, memoryText } from '@vecdo/protocol'
import { type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode, useId, useState } from 'react'
import styles from './ComputerCharts.module.css'
import {
  agoText,
  axisOf,
  type Drawn,
  drawn,
  GRAPHICS,
  HEAT_STEPS,
  type Mark,
  MEMORY,
  nearest,
  type Part,
  PROCESSORS,
  processorWords,
  sharesOf,
  spanOf,
  stepBy,
} from './charts.ts'
import { type PartOfComputer, partsOf, swapText } from './computer.ts'

/** A colour of tokens.css for what is drawn in it. */
const inColour = (colour: string, more: CSSProperties = {}) => ({ '--colour': colour, ...more }) as CSSProperties

/** What a chart shows, and where in it the user looks: where the pointer is, or with the arrow keys. */
interface Shown {
  parts: readonly Part[]
  /** `null`: nothing of it was measured. */
  chart: Drawn | null
  /** The number of the moment at which they look, else of the newest one. */
  chosen: number
  /** The moment at which they look. The numbers of the card are of that one then, and it says how long ago that was. */
  at: Mark | null
  /** From 0 at the left to 1 at the right, and `null` for nowhere. */
  lookAt: (x: number | null) => void
}

function useShown(history: readonly ComputerMoment[] | undefined, parts: readonly Part[], most: number): Shown {
  const [x, lookAt] = useState<number | null>(null)
  const chart = drawn(history ?? [], parts, most)
  const chosen = chart ? nearest(chart.marks, x ?? 1) : 0
  return { parts, chart, chosen, at: (x !== null && chart?.marks[chosen]) || null, lookAt }
}

/**
 * How much of something there was in the last minutes, as areas on each other, from the lowest part to the highest.
 * `bright`: the large one of the processors, with a grid and light on it.
 */
function Chart({
  shown: { parts, chart, chosen, at, lookAt },
  label,
  bright = false,
}: {
  shown: Shown
  label: string
  bright?: boolean
}) {
  const id = useId()
  const look = bright ? 'bright' : undefined
  if (!chart) return <div className={styles.plot} data-look={look} />
  const { marks, shapes } = chart
  const { ago, values } = marks[chosen] as Mark
  // The highest first, as they stand in the chart. What is lower is drawn over it.
  const layers = parts.map((part, n) => ({ ...part, ...(shapes[n] as (typeof shapes)[number]), n })).toReversed()
  const said = layers.map(({ name, says, n }) => `${name} ${says(values[n] ?? 0)}`)
  const point = ({ currentTarget, clientX }: PointerEvent) => {
    const { left, width } = currentTarget.getBoundingClientRect()
    if (width > 0) lookAt((clientX - left) / width)
  }
  const press = (event: KeyboardEvent) => {
    if (event.key === 'Escape' && at) event.stopPropagation()
    if (event.key === 'Escape') return lookAt(null)
    const to = stepBy(event.key, chosen, marks.length)
    if (to === null) return
    event.preventDefault()
    lookAt(marks[to]?.x ?? null)
  }
  return (
    <div
      className={styles.plot}
      data-look={look}
      role="slider"
      tabIndex={0}
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={marks.length - 1}
      aria-valuenow={chosen}
      aria-valuetext={`${agoText(ago)}: ${said.join(', ')}`}
      onPointerMove={point}
      onPointerLeave={() => lookAt(null)}
      onFocus={() => lookAt(at?.x ?? 1)}
      onBlur={() => lookAt(null)}
      onKeyDown={press}
    >
      {bright && (
        <svg className={styles.glow} viewBox="0 0 1000 100" preserveAspectRatio="none" aria-hidden="true">
          {layers.map(({ name, colour, line }) => (
            <path key={name} style={inColour(colour)} d={line} />
          ))}
        </svg>
      )}
      <svg className={styles.drawing} viewBox="0 0 1000 100" preserveAspectRatio="none" aria-hidden="true">
        {layers.map(({ name, colour, line, area, n }) => (
          <g key={name} style={inColour(colour)}>
            <linearGradient id={`${id}${n}`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" className={styles.top} />
              <stop offset="1" className={styles.bottom} />
            </linearGradient>
            <path className={styles.area} d={area} fill={`url(#${id}${n})`} />
            <path className={styles.line} d={line} />
          </g>
        ))}
      </svg>
      {bright &&
        layers.map(({ name, colour, end }) => (
          <span key={name} className={styles.end} style={inColour(colour, { top: `${end}%` })} aria-hidden="true" />
        ))}
      {at && <span className={styles.cross} style={{ left: `${at.x * 100}%` }} aria-hidden="true" />}
    </div>
  )
}

/** The card of the processors: their chart, and beside it what is left of them, now or where the user looks. */
function Processors({ now: { cpu, history }, note }: { now: ComputerNow; note: string }) {
  const shown = useShown(history, PROCESSORS, 100)
  const { at } = shown
  const [system = 0, user = 0] = at?.values ?? []
  return (
    <section className={styles.processors} aria-label="Processors">
      <div className={styles.head}>
        <h3 className={styles.name}>{cpu.name ?? 'Processors'}</h3>
        {at ? <b className={styles.ago}>{agoText(at.ago)}</b> : <span className={styles.about}>{note}</span>}
      </div>
      <div className={styles.body} data-alone={history ? undefined : true}>
        {history && (
          <div>
            <Chart shown={shown} label="How busy the processors were" bright />
            <div className={styles.axis} aria-hidden="true">
              {axisOf(spanOf(history)).map((words) => (
                <span key={words}>{words}</span>
              ))}
            </div>
          </div>
        )}
        <dl className={styles.legend}>
          {processorWords(at ? { ...cpu, busy: system + user, user } : cpu).map(({ name, colour, value }) => (
            <div key={name} style={inColour(colour)}>
              <dt>{name}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
      </div>
    </section>
  )
}

/** A card with a small chart over the same minutes: how much it is now, or how much it was where the user looks. */
function Card({
  name,
  note = null,
  value,
  about,
  history,
  part,
  most,
  label,
  children,
}: {
  name: string
  /** What else there is to know of it. */
  note?: string | null
  value: string
  about?: string | undefined
  history: readonly ComputerMoment[] | undefined
  part: readonly Part[]
  most: number
  label: string
  /** What stands beside the chart. */
  children?: ReactNode
}) {
  const shown = useShown(history, part, most)
  const { at } = shown
  const [much, more] = at ? [part[0]?.says(at.values[0] ?? 0), agoText(at.ago)] : [value, about]
  return (
    <section className={styles.card} aria-label={name}>
      <div className={styles.head}>
        <h3 className={styles.title}>{name}</h3>
        {note && !at && <span className={styles.about}>{note}</span>}
        <p className={styles.now}>
          <b>{much}</b>
          {more && ` ${more}`}
        </p>
      </div>
      {history && (
        <div className={styles.beside}>
          <Chart shown={shown} label={label} />
          {children}
        </div>
      )}
    </section>
  )
}

/** Who holds the memory that is used: one bar as high as the chart, with what is free at its top, and each in words. */
function Holders({ look }: { look: ComputerLook | null }) {
  const shares = look && sharesOf(look)
  // Its place is there before the look came, so that the chart keeps its size.
  if (!shares) return look ? null : <div className={styles.holders} />
  const { used, total } = look.memory
  return (
    <div className={styles.holders}>
      <div className={styles.bar} aria-hidden="true">
        <span title="Free" style={{ flexGrow: 1 - (used ?? 0) / total }} />
        {shares.map(({ name, colour, bytes }) => (
          <span key={name} title={name} style={inColour(colour, { flexGrow: bytes / total })} />
        ))}
      </div>
      <ul className={styles.keys}>
        {shares.map(({ name, colour, bytes }) => (
          <li key={name} style={inColour(colour)}>
            {name} <span className={styles.amount}>{memoryText(bytes)}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}

/** What hardly changes: a sign that shows it, how it is, and of what that is. */
function Small({
  name,
  part: { value, note, tone },
  children,
}: {
  name: string
  part: Pick<PartOfComputer, 'value' | 'note' | 'tone'>
  children: ReactNode
}) {
  return (
    <section className={styles.small} aria-label={name} data-tone={tone ?? undefined}>
      <span className={styles.sign} aria-hidden="true">
        {children}
      </span>
      <p className={styles.words}>
        <b className={styles.value}>{value}</b>
        <span className={styles.about}>
          <span className={styles.of}>
            {name}
            {note && ' · '}
          </span>
          {note}
        </span>
      </p>
    </section>
  )
}

/** How full the disk is, as a ring. */
function Ring({ percent }: { percent: number }) {
  return (
    <svg className={styles.ring} viewBox="0 0 48 48" aria-hidden="true">
      <circle cx="24" cy="24" r="19" />
      <circle cx="24" cy="24" r="19" pathLength="100" strokeDasharray={`${percent} 100`} />
    </svg>
  )
}

/**
 * How this computer is, as charts and cards: the processors as the largest, as the owner chose on 2027-01-02, then memory
 * and graphics over the same minutes, then what hardly changes. All of it is small, as they asked on that day, so that
 * what uses the computer stands on the same screen. What a system does not say has no card. `look`: what takes a look at
 * all programs, `null` until that came, and then the places of it are there already.
 */
export function ComputerCharts({ now, look }: { now: ComputerNow; look: ComputerLook | null }) {
  const { memory, history } = now
  // An older engine says it only with the look.
  const graphics = now.graphics === undefined ? look?.graphics : now.graphics
  const parts = new Map(partsOf(now).map((part) => [part.key, part]))
  const [full, disk, heat] = [parts.get('memory'), parts.get('disk'), parts.get('heat')]
  const level = heat && now.heat ? HEAT_STEPS.indexOf(now.heat.level) : -1
  const battery = look?.battery
  return (
    <div className={styles.all}>
      <Processors now={now} note={parts.get('cpu')?.note ?? ''} />
      <div className={styles.cards}>
        <Card
          name="Memory"
          note={swapText(memory)}
          value={full?.value ?? ''}
          about={full?.note}
          history={memory.used === null ? undefined : history}
          part={MEMORY}
          most={memory.total}
          label="How much memory was used"
        >
          <Holders look={look} />
        </Card>
        {graphics !== null && (
          <Card
            name="Graphics"
            value={graphics === undefined ? '…' : `${Math.round(graphics)}%`}
            history={history}
            part={GRAPHICS}
            most={100}
            label="How busy the graphics processor was"
          />
        )}
      </div>
      <div className={styles.smalls}>
        {disk && (
          <Small name="Disk" part={disk}>
            <Ring percent={disk.percent ?? 0} />
          </Small>
        )}
        {heat && (
          <Small name="Heat" part={heat}>
            <span className={styles.steps}>
              {HEAT_STEPS.map((step, n) => (
                <span key={step} data-on={n <= level || undefined} />
              ))}
            </span>
          </Small>
        )}
        {(!look || battery) && (
          <Small
            name="Battery"
            part={{
              value: battery ? `${Math.round(battery.percent)}%` : '…',
              note: battery ? (battery.plugged ? 'plugged in' : 'unplugged') : '',
              tone: battery && isLow(battery) ? 'warn' : null,
            }}
          >
            <span className={styles.battery}>
              <span style={{ width: `${battery?.percent ?? 0}%` }} />
            </span>
          </Small>
        )}
      </div>
    </div>
  )
}

const isLow = ({ percent, plugged }: NonNullable<ComputerLook['battery']>) => percent <= 20 && !plugged
