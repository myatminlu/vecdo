import { type ComputerLook, type ComputerMoment, type ComputerNow, memoryText } from '@vecdo/protocol'
import { type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode, useId, useState } from 'react'
import styles from './ComputerCharts.module.css'
import {
  agoText,
  axisOf,
  drawn,
  GRAPHICS,
  HEAT_STEPS,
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

/**
 * How much of something there was in the last minutes, as areas on each other. Where the pointer is, or with the arrow
 * keys, it says how much it was at that moment. `bright`: the large one of the processors, with a grid and light on it.
 */
function Chart({
  history,
  parts,
  most,
  label,
  bright = false,
}: {
  history: readonly ComputerMoment[]
  /** From the lowest to the highest. */
  parts: readonly Part[]
  most: number
  label: string
  bright?: boolean
}) {
  const id = useId()
  /** Where the user looks, from 0 at the left to 1 at the right. */
  const [at, setAt] = useState<number | null>(null)
  const chart = drawn(history, parts, most)
  const look = bright ? 'bright' : undefined
  if (!chart) return <div className={styles.plot} data-look={look} />
  const { marks, shapes } = chart
  const chosen = nearest(marks, at ?? 1)
  const { x, ago, values } = marks[chosen] as (typeof marks)[number]
  // The highest first, as they stand in the chart. What is lower is drawn over it.
  const layers = parts
    .map((part, n) => ({ ...part, ...(shapes[n] as (typeof shapes)[number]), said: part.says(values[n] ?? 0), n }))
    .toReversed()
  const point = ({ currentTarget, clientX }: PointerEvent) => {
    const { left, width } = currentTarget.getBoundingClientRect()
    if (width > 0) setAt((clientX - left) / width)
  }
  const press = (event: KeyboardEvent) => {
    if (event.key === 'Escape' && at !== null) event.stopPropagation()
    if (event.key === 'Escape') return setAt(null)
    const to = stepBy(event.key, chosen, marks.length)
    if (to === null) return
    event.preventDefault()
    setAt(marks[to]?.x ?? null)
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
      aria-valuetext={`${agoText(ago)}: ${layers.map(({ name, said }) => `${name} ${said}`).join(', ')}`}
      onPointerMove={point}
      onPointerLeave={() => setAt(null)}
      onFocus={() => setAt((now) => now ?? 1)}
      onBlur={() => setAt(null)}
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
      {at !== null && (
        <>
          <span className={styles.cross} style={{ left: `${x * 100}%` }} aria-hidden="true" />
          <span
            className={styles.tip}
            style={x > 0.5 ? { right: `calc(${(1 - x) * 100}% + 10px)` } : { left: `calc(${x * 100}% + 10px)` }}
            aria-hidden="true"
          >
            <span>{agoText(ago)}</span>
            {layers.map(({ name, colour, said }) => (
              <span key={name} className={styles.entry} style={inColour(colour)}>
                <b>{said}</b> {name}
              </span>
            ))}
          </span>
        </>
      )}
    </div>
  )
}

function Axis({ history }: { history: readonly ComputerMoment[] }) {
  return (
    <div className={styles.axis} aria-hidden="true">
      {axisOf(spanOf(history)).map((words) => (
        <span key={words}>{words}</span>
      ))}
    </div>
  )
}

/** The large card of the processors: their chart, and what is left of them. */
function Processors({ now: { cpu, history }, note }: { now: ComputerNow; note: string }) {
  return (
    <section className={styles.processors} aria-label="Processors">
      <h3 className={styles.name}>{cpu.name ?? 'Processors'}</h3>
      <p className={styles.about}>{note}</p>
      <div className={styles.body} data-alone={history ? undefined : true}>
        {history && (
          <div>
            <Chart history={history} parts={PROCESSORS} most={100} label="How busy the processors were" bright />
            <Axis history={history} />
          </div>
        )}
        <dl className={styles.legend}>
          {processorWords(cpu).map(({ name, colour, value }) => (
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

/** A card with what it is of, and at the right of that what else there is to know. */
function Card({ name, note, children }: { name: string; note?: string | null; children: ReactNode }) {
  return (
    <section className={styles.card} aria-label={name}>
      <h3 className={styles.title}>
        {name}
        {note && <span className={styles.note}>{note}</span>}
      </h3>
      {children}
    </section>
  )
}

/** Who holds the memory that is used, in one bar, and each in words below it. */
function Holders({ look }: { look: ComputerLook }) {
  const shares = sharesOf(look)
  if (!shares) return null
  const { used, total } = look.memory
  return (
    <>
      <div className={styles.bar} aria-hidden="true">
        {shares.map(({ name, colour, bytes }) => (
          <span key={name} title={name} style={inColour(colour, { flexGrow: bytes / total })} />
        ))}
        <span title="Free" style={{ flexGrow: 1 - (used ?? 0) / total }} />
      </div>
      <ul className={styles.keys}>
        {shares.map(({ name, colour, bytes }) => (
          <li key={name} style={inColour(colour)}>
            {name} {memoryText(bytes)}
          </li>
        ))}
      </ul>
    </>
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

/** What a part is called, and below it what else there is to know of it. */
function Words({ part: { value, note, tone } }: { part: Pick<PartOfComputer, 'value' | 'note' | 'tone'> }) {
  return (
    <>
      <span className={styles.value} data-tone={tone ?? undefined}>
        {value}
      </span>
      <span className={styles.about}>{note}</span>
    </>
  )
}

/**
 * How this computer is, as charts and cards: the processors as the largest, as the owner chose on 2027-01-02, then memory
 * and graphics over the same minutes, then what hardly changes. What a system does not say has no card. `look`: what
 * takes a look at all programs, `null` until that came, and then the places of it are there already.
 */
export function ComputerCharts({ now, look }: { now: ComputerNow; look: ComputerLook | null }) {
  const { memory, history } = now
  // An older engine says it only with the look.
  const graphics = now.graphics === undefined ? look?.graphics : now.graphics
  const parts = new Map(partsOf(now).map((part) => [part.key, part]))
  const [disk, heat] = [parts.get('disk'), parts.get('heat')]
  const level = heat && now.heat ? HEAT_STEPS.indexOf(now.heat.level) : -1
  const battery = look?.battery
  return (
    <div className={styles.all}>
      <Processors now={now} note={parts.get('cpu')?.note ?? ''} />
      <div className={styles.cards}>
        <Card name="Memory" note={swapText(memory)}>
          <p className={styles.large}>
            {parts.get('memory')?.value} <span className={styles.ofAll}>{parts.get('memory')?.note}</span>
          </p>
          {history && memory.used !== null && (
            <Chart history={history} parts={MEMORY} most={memory.total} label="How much memory was used" />
          )}
          {look && <Holders look={look} />}
        </Card>
        {graphics !== null && (
          <Card name="Graphics">
            <p className={styles.large}>{graphics === undefined ? '…' : `${Math.round(graphics)}%`}</p>
            {history && (
              <>
                <Chart history={history} parts={GRAPHICS} most={100} label="How busy the graphics processor was" />
                <Axis history={history} />
              </>
            )}
          </Card>
        )}
      </div>
      <div className={styles.small}>
        {disk && (
          <Card name="Disk">
            <div className={styles.beside} data-tone={disk.tone ?? undefined}>
              <Ring percent={disk.percent ?? 0} />
              <span>
                <Words part={disk} />
              </span>
            </div>
          </Card>
        )}
        {heat && (
          <Card name="Heat">
            <div className={styles.steps} data-tone={heat.tone ?? undefined} aria-hidden="true">
              {HEAT_STEPS.map((step, n) => (
                <span key={step} data-on={n <= level || undefined} />
              ))}
            </div>
            <Words part={heat} />
          </Card>
        )}
        {(!look || battery) && (
          <Card name="Battery">
            <div
              className={styles.battery}
              data-tone={battery && isLow(battery) ? 'warn' : undefined}
              aria-hidden="true"
            >
              <span style={{ width: `${battery?.percent ?? 0}%` }} />
            </div>
            <Words
              part={{
                value: battery ? `${Math.round(battery.percent)}%` : '…',
                note: battery ? (battery.plugged ? 'plugged in' : 'on battery') : '',
                tone: battery && isLow(battery) ? 'warn' : null,
              }}
            />
          </Card>
        )}
      </div>
    </div>
  )
}

const isLow = ({ percent, plugged }: NonNullable<ComputerLook['battery']>) => percent <= 20 && !plugged
