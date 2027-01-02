import {
  type Account,
  ago,
  type LimitCheck,
  type LimitWindow,
  saidAt,
  type Usage,
  type UsageAmount,
} from '@vecdo/protocol'
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react'
import iconDisclosure from '../assets/icon-disclosure.svg'
import { budgetRow, clock, limitRow } from '../composer/limits.ts'
import { FilterButton } from '../parts/Filter.tsx'
import { toggled } from '../parts/filtering.ts'
import { AccountTile, AgentLogo, Button, Icon, projectIcon, Segmented, Tile } from '../parts/parts.tsx'
import { type EngineState, useEngineData } from '../state/engine-state.ts'
import page from './page.module.css'
import { secondLine } from './plan.ts'
import { SettingsHeading, SettingsList } from './rows.tsx'
import own from './UsagePage.module.css'
import {
  addedUp,
  amountOf,
  chargedOf,
  columnLabels,
  columnOptions,
  columnTitle,
  costTick,
  dollarsApart,
  dollarsText,
  edgesOf,
  estimateOf,
  GROUP_NAMES,
  GROUPS,
  groupColour,
  groupDollars,
  hasWork,
  hoursText,
  isNow,
  type Line,
  labelShows,
  lineOf,
  lineWindow,
  type Metric,
  nowIndex,
  type Period,
  perDay,
  periodOf,
  periodTitle,
  shifted,
  sinceText,
  sumOf,
  ticksFor,
  timeText,
  timeTick,
  timeTicks,
  tokenCount,
  tokensText,
} from './usage.ts'

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

type By = 'project' | 'account' | 'model'

/**
 * Settings › Usage, design 1 that the owner chose on 2026-12-09, with where the work went on top: the time agents
 * worked and what it would cost by day or month, by project and task, account or model; what each login has left of
 * its limits, with the line of its week; and what API keys were charged against their budgets. Everything comes from
 * the engine, which reads what the CLIs said.
 */
export function UsagePage({ state }: { state: EngineState }) {
  const { client } = state
  const data = useEngineData(state)
  const [period, setPeriod] = useState<Period>(() => periodOf('days'))
  const [metric, setMetric] = useState<Metric>('time')
  const [by, setBy] = useState<By>('project')
  /** The columns that the lists below are filtered to, by their places, in the order of time. None: the whole period. */
  const [picked, setPicked] = useState<number[]>([])
  const [usage, setUsage] = useState<Usage | null>(null)
  const [detail, setDetail] = useState<Usage | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [checking, setChecking] = useState(false)
  const [opened, setOpened] = useState<Set<string>>(() => new Set())
  const [login, setLogin] = useState<string | null>(null)
  const edges = useMemo(() => edgesOf(period), [period])
  // A turn that starts or ends, and a decision, change what was done.
  const activity = data.chats.map(({ id, status, lastTurn }) => `${id}:${status}:${lastTurn?.id ?? ''}`).join()

  // biome-ignore lint/correctness/useExhaustiveDependencies: what agents do now is the reason to ask again
  useEffect(() => {
    let gone = false
    client.request('usage.get', { edges }).then(
      (answer) => !gone && setUsage(answer),
      (error: unknown) => !gone && setProblem(messageOf(error)),
    )
    return () => {
      gone = true
    }
  }, [client, edges, activity])

  // biome-ignore lint/correctness/useExhaustiveDependencies: what agents do now is the reason to ask again
  useEffect(() => {
    if (picked.length === 0) {
      setDetail(null)
      return
    }
    let gone = false
    client.request('usage.get', { edges, columns: picked }).then(
      (answer) => !gone && setDetail(answer),
      (error: unknown) => !gone && setProblem(messageOf(error)),
    )
    return () => {
      gone = true
    }
  }, [client, edges, picked, activity])

  const logins = data.accounts.filter((account) => account.kind === 'login')
  const keys = data.accounts.filter((account) => account.kind === 'key')
  // Of the last answer with limits: a check without the internet says none.
  const checkedAt = Math.max(0, ...logins.map(({ info, checkedAt }) => info?.limitsAt ?? checkedAt ?? 0))
  const checkAgain = () => {
    setChecking(true)
    setProblem(null)
    void state.checkLogins().finally(() => setChecking(false))
  }
  const choose = (next: Period) => {
    setPeriod(next)
    setPicked([])
  }
  const pick = (columns: number[]) => setPicked(columns.toSorted((a, b) => a - b))
  const shown = picked.length === 0 ? usage : detail
  const spent = keys.reduce((sum, key) => sum + key.spent, 0)
  const budgets = keys.reduce((sum, key) => sum + (key.budget ?? 0), 0)
  // All of them together say nothing where one has none.
  const ofBudgets = keys.every(({ budget }) => budget !== null) ? ` of ${dollarsText(budgets)}` : ''
  // The column of what keys were charged, when there are keys or they were charged then.
  const keysShown = keys.length > 0 || (usage !== null && chargedOf(usage.total) > 0)

  return (
    <div className={page.page}>
      <div className={page.content}>
        <div className={own.top}>
          <h1 className={page.title}>Usage</h1>
          <span className={own.space} />
          <Button look="ghost" disabled={checking || logins.length === 0} onClick={checkAgain}>
            {checking ? 'Checking…' : 'Check again'}
          </Button>
        </div>
        <p className={page.intro}>
          Where the work of agents went, what the work of subscriptions would cost at API prices, what API keys were
          charged, and what each account has left.
          {checkedAt > 0 ? ` Limits come from the CLIs, checked ${ago(checkedAt)} ago.` : ''}
        </p>
        {problem && <p className={page.problem}>{problem}</p>}

        <SettingsHeading
          title="Where the work went"
          note={
            metric === 'time'
              ? 'Time agents worked, without waiting for you'
              : 'Subscriptions estimated at API prices, API keys as charged'
          }
          action={
            <span className={own.controls}>
              <Segmented
                label="Days or months"
                value={period.view}
                choices={[
                  { value: 'days', label: 'Days' },
                  { value: 'months', label: 'Months' },
                ]}
                onChange={(view) => choose(periodOf(view))}
              />
              <span className={own.period}>
                <button
                  type="button"
                  className={own.arrow}
                  aria-label="Before"
                  onClick={() => choose(shifted(period, -1))}
                >
                  ‹
                </button>
                <span className={own.periodName}>{periodTitle(period)}</span>
                <button
                  type="button"
                  className={own.arrow}
                  aria-label="After"
                  disabled={isNow(period)}
                  onClick={() => choose(shifted(period, 1))}
                >
                  ›
                </button>
              </span>
            </span>
          }
        />
        {usage ? (
          <WorkCard
            usage={usage}
            period={period}
            metric={metric}
            picked={picked}
            keysShown={keysShown}
            onMetric={setMetric}
            onPick={(index) => pick(toggled(picked, index))}
          />
        ) : (
          <div className={own.card}>
            <p className={own.quiet}>Counting…</p>
          </div>
        )}

        <SettingsHeading
          title={by === 'project' ? 'By project' : by === 'account' ? 'By account' : 'By model'}
          note={picked.length === 0 ? periodTitle(period) : ''}
          action={
            <span className={own.controls}>
              <FilterButton
                align="right"
                filter={{
                  ...(period.view === 'days' ? { one: 'day', many: 'days' } : { one: 'month', many: 'months' }),
                  options: columnOptions(period, usage?.columns ?? []),
                  chosen: picked.map(String),
                  onChoose: (columns) => pick(columns.map(Number)),
                  none: 'Nothing ran then.',
                }}
              />
              <Segmented
                label="Group by"
                value={by}
                choices={[
                  { value: 'project', label: 'Project' },
                  { value: 'account', label: 'Account' },
                  { value: 'model', label: 'Model' },
                ]}
                onChange={setBy}
              />
            </span>
          }
        />
        <SettingsList label="Where it went">
          {!shown ? (
            <p className={own.empty}>Counting…</p>
          ) : by === 'project' ? (
            <Projects
              usage={shown}
              metric={metric}
              keys={keysShown}
              accounts={data.allAccounts}
              opened={opened}
              onToggle={(id) => {
                const next = new Set(opened)
                if (!next.delete(id)) next.add(id)
                setOpened(next)
              }}
            />
          ) : by === 'account' ? (
            <Accounts usage={shown} metric={metric} keys={keysShown} accounts={data.allAccounts} />
          ) : (
            <Models usage={shown} metric={metric} keys={keysShown} accounts={data.allAccounts} />
          )}
        </SettingsList>

        <SettingsHeading
          title="Limits now"
          note={`${logins.length} ${logins.length === 1 ? 'account' : 'accounts'} · a click shows the week of one`}
        />
        <SettingsList label="Limits now">
          {logins.length === 0 && <p className={own.empty}>No accounts yet.</p>}
          {logins.map((account) => (
            <LoginRow
              key={account.id}
              state={state}
              account={account}
              open={login === account.id}
              onToggle={() => setLogin(login === account.id ? null : account.id)}
            />
          ))}
        </SettingsList>

        {keys.length > 0 && (
          <>
            <SettingsHeading title="API keys" note={`This month · ${dollarsText(spent)}${ofBudgets} spent`} />
            <SettingsList label="API keys">
              {keys.map((key) => (
                <KeyRow key={key.id} account={key} />
              ))}
            </SettingsList>
          </>
        )}
      </div>
    </div>
  )
}

/** The totals of the period or of the columns picked, which of them the chart shows, and the chart. */
function WorkCard({
  usage,
  period,
  metric,
  picked,
  keysShown,
  onMetric,
  onPick,
}: {
  usage: Usage
  period: Period
  metric: Metric
  picked: readonly number[]
  keysShown: boolean
  onMetric: (metric: Metric) => void
  onPick: (index: number) => void
}) {
  const amount = picked.length === 0 ? usage.total : addedUp(usage.columns.filter((_, index) => picked.includes(index)))
  const seconds = sumOf(amount.seconds)
  const priceless = GROUPS.filter(
    (group) => group !== 'key' && (amount.seconds[group] ?? 0) > 0 && !(amount.dollars[group] ?? 0),
  )
  const besides = picked.length === 0 && (usage.reviews.count > 0 || usage.decider.count > 0)
  return (
    <div className={own.card}>
      <div className={own.stats}>
        <button
          type="button"
          className={metric === 'time' ? own.statOn : own.stat}
          aria-pressed={metric === 'time'}
          title="Show the time in the chart"
          onClick={() => onMetric('time')}
        >
          <b className={own.statValue}>{hoursText(seconds)}</b>
          <span className={own.statName}>agent work</span>
        </button>
        <span className={own.statFixed}>
          <b className={own.statValue}>{amount.turns}</b>
          <span className={own.statName}>{amount.turns === 1 ? 'turn' : 'turns'}</span>
        </span>
        <span className={own.statFixed}>
          <b className={own.statValue}>{tokensText(amount.tokens)}</b>
          <span className={own.statName} title="Where the CLIs say them">
            tokens
          </span>
        </span>
        <button
          type="button"
          className={metric === 'cost' ? own.statOn : own.stat}
          aria-pressed={metric === 'cost'}
          title="Show the dollars in the chart"
          onClick={() => onMetric('cost')}
        >
          <span className={own.statPair}>
            <span className={own.statPart}>
              <b className={own.statValue}>{`≈ ${dollarsText(estimateOf(amount))}`}</b>
              <span className={own.statName}>subscriptions, an estimate at API prices</span>
            </span>
            {keysShown && (
              <span className={own.statPart}>
                <b className={own.statValue}>{dollarsText(chargedOf(amount))}</b>
                <span className={own.statName}>API keys, charged</span>
              </span>
            )}
          </span>
        </button>
      </div>
      <div className={own.legend}>
        {GROUPS.filter((group) => amountOf(amount, metric, group) > 0).map((group) => (
          <span key={group} className={own.legendItem}>
            <i className={own.swatch} style={{ background: groupColour(group) }} />
            {metric === 'time'
              ? `${GROUP_NAMES[group]} ${hoursText(amountOf(amount, metric, group))}`
              : `${GROUP_NAMES[group]} ${groupDollars(group, amountOf(amount, metric, group))}${group === 'key' ? ' charged' : ''}`}
          </span>
        ))}
        <span className={own.space} />
        {metric === 'time' && besides && (
          <span className={own.quiet}>
            {[
              usage.reviews.count > 0 &&
                `${usage.reviews.count} ${usage.reviews.count === 1 ? 'review' : 'reviews'} ${hoursText(usage.reviews.seconds)}`,
              usage.decider.count > 0 && `Decider ${hoursText(usage.decider.seconds)}`,
            ]
              .filter(Boolean)
              .join(' · ')}
          </span>
        )}
      </div>
      {metric === 'cost' && priceless.length > 0 && (
        <p className={own.note}>
          {`${priceless.map((group) => GROUP_NAMES[group]).join(' and ')} ${priceless.length === 1 ? 'says' : 'say'} no price, so ${priceless.length === 1 ? 'its' : 'their'} work is not in the dollars.`}
        </p>
      )}
      <Chart usage={usage} period={period} metric={metric} picked={picked} onPick={onPick} />
    </div>
  )
}

const CHART_WIDTH = 826
const CHART_HEIGHT = 184
const PAD_LEFT = 46
const PAD_TOP = 8
const PAD_BOTTOM = 24

/** One bar a day or a month, stacked by agent and the API keys. A click picks one more for the lists below, or lets it go. */
function Chart({
  usage,
  period,
  metric,
  picked,
  onPick,
}: {
  usage: Usage
  period: Period
  metric: Metric
  picked: readonly number[]
  onPick: (index: number) => void
}) {
  const box = useRef<HTMLDivElement>(null)
  const [hover, setHover] = useState<{ index: number; x: number; y: number } | null>(null)
  const labels = columnLabels(period)
  const now = nowIndex(period)
  const count = usage.columns.length
  const plotWidth = CHART_WIDTH - PAD_LEFT
  const plotHeight = CHART_HEIGHT - PAD_TOP - PAD_BOTTOM
  const highest = Math.max(0, ...usage.columns.map((column) => amountOf(column, metric)))
  const ticks = metric === 'time' ? timeTicks(highest) : ticksFor(highest)
  const top = ticks.at(-1) ?? 1
  const slot = plotWidth / Math.max(1, count)
  const barWidth = Math.min(count > 12 ? 14 : 28, slot * 0.58)
  const y = (value: number) => PAD_TOP + plotHeight - (value / top) * plotHeight
  const future = (index: number) => isNow(period) && now >= 0 && index > now

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: the tooltip goes when the pointer leaves, the lists below say the same
    <div ref={box} className={own.chart} onMouseLeave={() => setHover(null)}>
      <svg width={CHART_WIDTH} height={CHART_HEIGHT} viewBox={`0 0 ${CHART_WIDTH} ${CHART_HEIGHT}`} role="img">
        <title>{`${metric === 'time' ? 'Time' : 'Cost'} by ${period.view === 'days' ? 'day' : 'month'}`}</title>
        {ticks.map((tick) => (
          <g key={tick}>
            <line
              x1={PAD_LEFT}
              x2={CHART_WIDTH}
              y1={y(tick)}
              y2={y(tick)}
              className={tick === 0 ? own.base : own.grid}
            />
            <text x={PAD_LEFT - 10} y={y(tick) + 4} textAnchor="end" className={own.axis}>
              {metric === 'time' ? timeTick(tick) : costTick(tick)}
            </text>
          </g>
        ))}
        {usage.columns.map((column, index) => {
          const x = PAD_LEFT + slot * index + (slot - barWidth) / 2
          const dim = picked.length > 0 && !picked.includes(index)
          let bottom = y(0)
          const parts: ReactNode[] = []
          for (const group of GROUPS) {
            const value = amountOf(column, metric, group)
            if (value <= 0) continue
            const height = (value / top) * plotHeight
            bottom -= height
            parts.push(
              <rect
                key={group}
                x={x}
                y={bottom}
                width={barWidth}
                height={Math.max(1, height - 1)}
                rx={1.5}
                fill={groupColour(group)}
                opacity={dim ? 0.28 : 1}
              />,
            )
          }
          const label = labels[index] ?? ''
          return (
            // biome-ignore lint/suspicious/noArrayIndexKey: the columns of a period are its places
            <g key={index}>
              {parts.length === 0 && (
                <rect x={x} y={y(0) - 1} width={barWidth} height={1} className={own.zero} opacity={dim ? 0.4 : 1} />
              )}
              {parts}
              {labelShows(period, index) && (
                <text
                  x={x + barWidth / 2}
                  y={CHART_HEIGHT - 6}
                  textAnchor="middle"
                  className={index === now ? own.axisNow : own.axis}
                >
                  {label}
                </text>
              )}
              {/* biome-ignore lint/a11y/noStaticElementInteractions: the bars are read in the lists below */}
              <rect
                x={PAD_LEFT + slot * index}
                y={PAD_TOP}
                width={slot}
                height={plotHeight}
                className={picked.includes(index) || hover?.index === index ? own.hitOn : own.hit}
                onMouseMove={(event) => {
                  const bounds = box.current?.getBoundingClientRect()
                  if (bounds) setHover({ index, x: event.clientX - bounds.left, y: event.clientY - bounds.top })
                }}
                onClick={() => {
                  if (!future(index) && hasWork(column)) onPick(index)
                }}
              />
            </g>
          )
        })}
      </svg>
      {hover && (
        <Tip
          title={columnTitle(period, hover.index)}
          amount={usage.columns[hover.index] ?? null}
          future={future(hover.index)}
          metric={metric}
          x={hover.x}
          y={hover.y}
        />
      )}
    </div>
  )
}

const TIP_WIDTH = 220

function Tip({
  title,
  amount,
  future,
  metric,
  x,
  y,
}: {
  title: string
  amount: UsageAmount | null
  future: boolean
  metric: Metric
  x: number
  y: number
}) {
  const left = x + 14 + TIP_WIDTH > CHART_WIDTH ? x - TIP_WIDTH - 14 : x + 14
  const rows = amount ? GROUPS.filter((group) => amountOf(amount, metric, group) > 0) : []
  return (
    <div className={own.tip} style={{ left, top: Math.max(0, y - 70), width: TIP_WIDTH }}>
      <p className={own.tipTitle}>{title}</p>
      {future || !amount ? (
        <p className={own.tipRow}>Not yet</p>
      ) : rows.length === 0 ? (
        <p className={own.tipRow}>Nothing ran</p>
      ) : (
        <>
          {rows.map((group) => (
            <p key={group} className={own.tipRow}>
              <i className={own.swatch} style={{ background: groupColour(group) }} />
              <span>{group === 'key' && metric === 'cost' ? 'API keys, charged' : GROUP_NAMES[group]}</span>
              <span className={own.tipValue}>
                {metric === 'time'
                  ? hoursText(amountOf(amount, metric, group))
                  : groupDollars(group, amountOf(amount, metric, group))}
              </span>
            </p>
          ))}
          <p className={own.tipFoot}>
            {[timeText(amount), tokenCount(amount.tokens) > 0 ? `${tokensText(amount.tokens)} tokens` : '']
              .filter(Boolean)
              .join(' · ')}
            {dollarsApart(amount) && <span className={own.tipDollars}>{dollarsApart(amount)}</span>}
          </p>
        </>
      )}
    </div>
  )
}

/** The headings of the columns of a list. */
function Head({ keys }: { keys: boolean }) {
  return (
    <div className={own.head} aria-hidden>
      <span className={own.space} />
      <span className={own.headValue}>Time</span>
      <span
        className={own.headMoney}
        title="What the work of subscriptions would cost at API prices, as the CLIs estimate it"
      >
        ≈ Subscriptions
      </span>
      {keys && (
        <span className={own.headMoney} title="What API keys were charged">
          API keys
        </span>
      )}
    </div>
  )
}

/** The numbers of a row: time and turns, what it would cost with subscriptions, what keys were charged. */
function Figures({ amount, keys, small = false }: { amount: UsageAmount; keys: boolean; small?: boolean }) {
  const estimate = estimateOf(amount)
  const charged = chargedOf(amount)
  return (
    <>
      <span className={small ? own.taskValue : own.value}>{timeText(amount)}</span>
      <span className={estimate >= 0.005 ? own.money : own.moneyNone}>
        {estimate >= 0.005 ? `≈ ${dollarsText(estimate)}` : '—'}
      </span>
      {keys && (
        <span className={charged >= 0.005 ? own.money : own.moneyNone}>
          {charged >= 0.005 ? dollarsText(charged) : '—'}
        </span>
      )}
    </>
  )
}

/** A thin bar stacked by agent, as long as the row's share of the largest. */
function Stack({ amount, metric, largest }: { amount: UsageAmount; metric: Metric; largest: number }) {
  return (
    <span className={own.track}>
      {GROUPS.map((group) => {
        const value = amountOf(amount, metric, group)
        return value > 0 ? (
          <i
            key={group}
            className={own.fill}
            style={{ width: `${(value / Math.max(largest, 1e-9)) * 100}%`, background: groupColour(group) }}
          />
        ) : null
      })}
    </span>
  )
}

function Projects({
  usage,
  metric,
  keys,
  accounts,
  opened,
  onToggle,
}: {
  usage: Usage
  metric: Metric
  keys: boolean
  accounts: Account[]
  opened: Set<string>
  onToggle: (id: string) => void
}) {
  if (usage.projects.length === 0) return <p className={own.empty}>Nothing ran then.</p>
  const largest = Math.max(...usage.projects.map(({ amount }) => amountOf(amount, metric)))
  return (
    <>
      <Head keys={keys} />
      {usage.projects.map((project) => {
        const open = opened.has(project.projectId)
        return (
          <div key={project.projectId} className={own.project}>
            <button type="button" className={own.row} aria-expanded={open} onClick={() => onToggle(project.projectId)}>
              <span className={open ? own.unfolded : own.folded}>
                <Icon src={iconDisclosure} size={12} />
              </span>
              <Icon src={projectIcon(project)} />
              <span className={own.name}>{project.name}</span>
              <Stack amount={project.amount} metric={metric} largest={largest} />
              <Figures amount={project.amount} keys={keys} />
            </button>
            {open && (
              <div className={own.tasks}>
                {project.tasks.map((task) => (
                  <div key={task.workspaceId} className={own.task}>
                    <span className={own.taskName}>{task.title}</span>
                    <span className={own.tiles}>
                      {task.accountIds.slice(0, 4).map((id) => {
                        const account = accounts.find((each) => each.id === id)
                        return account ? (
                          <span key={id} title={account.label}>
                            <AccountTile account={account} />
                          </span>
                        ) : null
                      })}
                    </span>
                    <Figures amount={task.amount} keys={keys} small />
                  </div>
                ))}
              </div>
            )}
          </div>
        )
      })}
    </>
  )
}

function Accounts({
  usage,
  metric,
  keys,
  accounts,
}: {
  usage: Usage
  metric: Metric
  keys: boolean
  accounts: Account[]
}) {
  if (usage.accounts.length === 0) return <p className={own.empty}>Nothing ran then.</p>
  const largest = Math.max(...usage.accounts.map(({ amount }) => amountOf(amount, metric)))
  return (
    <>
      <Head keys={keys} />
      {usage.accounts.map(({ accountId, label, family, kind, amount }) => {
        const account = accounts.find(({ id }) => id === accountId)
        const detail =
          account && kind === 'key'
            ? secondLine(account)
            : `${GROUP_NAMES[family]}${account?.info?.plan ? ` · ${account.info.plan} plan` : ''}`
        return (
          <div key={accountId} className={own.row}>
            <Tile name={label} family={kind === 'key' ? 'echo' : family} size="medium" />
            <span className={own.who}>
              <span className={own.whoName}>{label}</span>
              <span className={own.whoDetail}>{detail}</span>
            </span>
            <Stack amount={amount} metric={metric} largest={largest} />
            <Figures amount={amount} keys={keys} />
          </div>
        )
      })}
    </>
  )
}

function Models({
  usage,
  metric,
  keys,
  accounts,
}: {
  usage: Usage
  metric: Metric
  keys: boolean
  accounts: Account[]
}) {
  if (usage.models.length === 0) return <p className={own.empty}>Nothing ran then.</p>
  const largest = Math.max(...usage.models.map(({ amount }) => amountOf(amount, metric)))
  const nameOf = (model: string) =>
    accounts.flatMap((account) => account.info?.models ?? []).find(({ id }) => id === model)?.name ?? model
  return (
    <>
      <Head keys={keys} />
      {usage.models.map(({ family, model, amount }) => (
        <div key={`${family}:${model}`} className={own.row}>
          <span className={own.logo}>
            <AgentLogo family={family} />
          </span>
          <span className={own.who}>
            <span className={own.whoName}>{nameOf(model)}</span>
            <span className={own.whoDetail}>{GROUP_NAMES[family]}</span>
          </span>
          <Stack amount={amount} metric={metric} largest={largest} />
          <Figures amount={amount} keys={keys} />
        </div>
      ))}
    </>
  )
}

/** Like "This week" of Settings › Accounts: 20 ticks, each 5%. */
function Meter({ left, low }: { left: number; low: boolean }) {
  const on = Math.round(left / 5)
  return (
    <span className={own.meter} aria-hidden>
      {Array.from({ length: 20 }, (_, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: the ticks of a meter are its places
        <span key={index} className={index < on ? (low ? own.tickLow : own.tick) : own.tickGone} />
      ))}
    </span>
  )
}

/** One limit of a login: its name and what is left, the meter, and when it resets or runs out. */
function Limit({ window, at }: { window: LimitWindow; at: number | null }) {
  const row = limitRow(window, Date.now(), at)
  const unsure = row.word === ''
  return (
    <span className={own.limit}>
      <span className={own.limitTop}>
        <span className={own.cut}>{row.name}</span>
        <b className={row.low ? own.limitLow : own.limitLeft}>{row.left}</b>
        {!unsure && <span>left</span>}
      </span>
      <Meter left={unsure ? 0 : Math.max(0, 100 - window.usedPercent)} low={row.low} />
      <span className={row.low ? own.limitWhenLow : own.limitWhen}>
        {row.low ? row.happens : row.when || row.happens}
      </span>
    </span>
  )
}

function LoginRow({
  state,
  account,
  open,
  onToggle,
}: {
  state: EngineState
  account: Account
  open: boolean
  onToggle: () => void
}) {
  const windows = account.info?.signedIn ? account.info.limits.slice(0, 3) : []
  const plan = account.info?.plan ? ` · ${account.info.plan} plan` : ''
  return (
    <div className={own.login}>
      <button type="button" className={own.loginHead} aria-expanded={open} onClick={onToggle}>
        <Tile name={account.label} family={account.family} size="medium" />
        <span className={own.who}>
          <span className={own.whoName}>{account.label}</span>
          <span className={own.whoDetail}>{`${GROUP_NAMES[account.family]}${plan}`}</span>
        </span>
        <span className={own.limits}>
          {!account.info ? (
            <span className={own.quiet}>Not checked yet</span>
          ) : !account.info.signedIn ? (
            <span className={own.quiet}>Not signed in</span>
          ) : windows.length === 0 ? (
            <span className={own.quiet}>
              {account.info.limitsAt === null ? 'Its limits could not be read yet.' : 'It has no limits.'}
            </span>
          ) : (
            windows.map((window) => (
              <Limit
                key={`${window.period}:${window.model ?? ''}`}
                window={window}
                at={saidAt(window, account.info?.limitsAt)}
              />
            ))
          )}
        </span>
        <span className={open ? own.unfolded : own.folded}>
          <Icon src={iconDisclosure} size={12} />
        </span>
      </button>
      {open && <Week state={state} account={account} />}
    </div>
  )
}

const LINE_WIDTH = 520
const LINE_HEIGHT = 124

/** The line of the week of a login, how fast it goes, and what it worked on since the week began. */
function Week({ state, account }: { state: EngineState; account: Account }) {
  const { client } = state
  const [checks, setChecks] = useState<LimitCheck[] | null>(null)
  const [since, setSince] = useState<Usage | null>(null)
  const window = lineWindow(account)
  const start = window?.resetsAt && window.minutes ? window.resetsAt - window.minutes * 60_000 : null

  useEffect(() => {
    let gone = false
    client.request('limits.history', { accountId: account.id }).then(
      (found) => !gone && setChecks(found),
      () => !gone && setChecks([]),
    )
    if (start !== null) {
      client.request('usage.get', { edges: [start, Date.now() + 1], accountId: account.id }).then(
        (found) => !gone && setSince(found),
        () => {},
      )
    }
    return () => {
      gone = true
    }
  }, [client, account.id, start])

  if (!window) return <p className={own.weekEmpty}>It has no limit of a week or a month now.</p>
  const line = checks && lineOf(window, checks)
  const pace = perDay(window)
  const name = window.period === 'month' ? 'This month' : 'This week'
  const mostly = (since?.projects ?? []).slice(0, 2)
  return (
    <div className={own.week}>
      {line ? <WeekLine line={line} low={line.runsOut !== null || window.usedPercent >= 100} /> : <span />}
      <div className={own.weekNotes}>
        <p
          className={own.weekText}
        >{`${name}${window.model ? ` · ${window.model}` : ''}, since ${start ? sinceText(start) : '…'}`}</p>
        <p className={own.weekQuiet}>
          {window.usedPercent >= 100
            ? `Used up. Back ${window.resetsAt ? clock(window.resetsAt) : 'when it resets'}.`
            : line?.runsOut
              ? `${pace !== null ? `About ${Math.round(pace)}% a day: ` : ''}it runs out ${clock(line.runsOut)}, before it resets.`
              : `${pace !== null ? `About ${Math.round(pace)}% a day: ` : ''}it lasts until it resets.`}
        </p>
        {mostly.length > 0 && (
          <p className={own.weekText}>
            {'Mostly on '}
            {mostly.map(({ projectId, name: project, amount }, index) => (
              <span key={projectId}>
                {index > 0 && ', '}
                <b className={own.strong}>{`${project} ${hoursText(sumOf(amount.seconds))}`}</b>
              </span>
            ))}
          </p>
        )}
        <p className={own.weekQuiet}>
          {checks && checks.length > 0
            ? 'The line is what the CLI said at each check, every 10 minutes while Vecdo runs.'
            : 'The line fills in from the next checks of the CLI.'}
        </p>
      </div>
    </div>
  )
}

/** What was left from the start of the period until now, as steps at the checks, and on at its pace until it resets. */
function WeekLine({ line, low }: { line: Line; low: boolean }) {
  const now = Date.now()
  const padLeft = 40
  const padBottom = 20
  const padTop = 8
  const plotWidth = LINE_WIDTH - padLeft - 4
  const plotHeight = LINE_HEIGHT - padTop - padBottom
  const x = (at: number) => padLeft + ((at - line.start) / Math.max(1, line.end - line.start)) * plotWidth
  const y = (left: number) => padTop + plotHeight - (left / 100) * plotHeight
  const colour = low ? 'var(--status-waiting)' : 'var(--text-main)'
  // Steps when the checks say how it went, else straight from the start, at the pace of the whole period.
  const stepped = line.steps.length > 2
  let path = ''
  line.steps.forEach(([at, left], index) => {
    const previous = line.steps[index - 1]
    if (index === 0) path += `M${x(at)},${y(left)}`
    else if (stepped && previous) path += ` L${x(at)},${y(previous[1])} L${x(at)},${y(left)}`
    else path += ` L${x(at)},${y(left)}`
  })
  const [, leftNow] = line.steps.at(-1) ?? [now, 0]
  const days: number[] = []
  for (let day = new Date(line.start); day.getTime() < line.end; day.setDate(day.getDate() + 1)) {
    const midnight = new Date(day.getFullYear(), day.getMonth(), day.getDate() + 1).getTime()
    if (midnight < line.end) days.push(midnight)
  }
  const every = days.length > 10 ? 7 : 1
  return (
    <svg width={LINE_WIDTH} height={LINE_HEIGHT} viewBox={`0 0 ${LINE_WIDTH} ${LINE_HEIGHT}`} role="img">
      <title>What was left over time</title>
      {[0, 50, 100].map((left) => (
        <g key={left}>
          <line x1={padLeft} x2={LINE_WIDTH} y1={y(left)} y2={y(left)} className={left === 0 ? own.base : own.grid} />
          <text x={padLeft - 8} y={y(left) + 4} textAnchor="end" className={own.axis}>{`${left}%`}</text>
        </g>
      ))}
      {days.map((midnight, index) =>
        index % every === 0 ? (
          <text key={midnight} x={x(midnight)} y={LINE_HEIGHT - 4} textAnchor="middle" className={own.axis}>
            {new Date(midnight).toLocaleDateString('en-US', { weekday: 'short' })}
          </text>
        ) : null,
      )}
      <path d={`${path} L${x(now)},${y(0)} L${x(line.start)},${y(0)} Z`} fill={colour} opacity={0.06} />
      <path d={path} fill="none" stroke={colour} strokeWidth={1.5} strokeLinejoin="round" />
      {line.runsOut !== null ? (
        <>
          <line
            x1={x(now)}
            y1={y(leftNow)}
            x2={x(line.runsOut)}
            y2={y(0)}
            stroke={colour}
            strokeWidth={1.5}
            strokeDasharray="3 3"
            opacity={0.6}
          />
          <line
            x1={x(line.runsOut)}
            y1={y(0)}
            x2={x(line.end)}
            y2={y(0)}
            stroke="var(--status-waiting)"
            strokeWidth={2}
          />
        </>
      ) : (
        <line
          x1={x(now)}
          y1={y(leftNow)}
          x2={x(line.end)}
          y2={y(line.leftAtEnd)}
          stroke={colour}
          strokeWidth={1.5}
          strokeDasharray="3 3"
          opacity={0.6}
        />
      )}
      <line x1={x(now)} x2={x(now)} y1={padTop} y2={y(0)} stroke="var(--line-focus)" strokeDasharray="2 3" />
      <circle cx={x(now)} cy={y(leftNow)} r={3} fill={colour} />
      <text x={x(now) + 6} y={padTop + 10} className={own.axis}>
        now
      </text>
    </svg>
  )
}

/** An API key: what is left of its budget this month, and what is spent of it. One without a budget asks first. */
function KeyRow({ account }: { account: Account }) {
  const { left, word = 'left', low, when } = budgetRow(account)
  const { budget, spent } = account
  const percent = budget ? (Math.max(0, budget - spent) / budget) * 100 : null
  // Both amounts stand in the column that is never cut, however narrow the window is.
  const ofBudget = budget === null ? '' : ` of ${dollarsText(budget)}`
  return (
    <div className={own.keyRow}>
      <Tile name={account.label} family="echo" size="medium" />
      <span className={own.who}>
        <span className={own.whoName}>{account.label}</span>
        <span className={own.whoDetail}>{secondLine(account)}</span>
      </span>
      <span className={own.keyLimit}>
        <span className={own.limitTop}>
          <span>This month</span>
          <b className={low ? own.limitLow : own.limitLeft}>{left}</b>
          {word && <span>{word}</span>}
        </span>
        {percent !== null && <Meter left={percent} low={low} />}
        <span className={low ? own.limitWhenLow : own.limitWhen}>
          {`${dollarsText(spent)}${ofBudget} spent · ${when.replace(/^./, (first) => first.toLowerCase())}`}
        </span>
      </span>
    </div>
  )
}
