import type { LocalSetup, LocalThing } from '@vecdo/protocol'
import { dayOf } from './kept.ts'
import { formatBytes } from './storage.ts'

// The words of the local setup of a project, as the owner chose them on 2026-12-19: one line for each database and
// container, and one for the servers, the env files and the test accounts. A password is never in what the engine tells.

const DAY = 24 * 60 * 60_000

/** A line with a name of its own: what it is, its name in the font of code, and what follows it. */
export interface LocalLine {
  thing: LocalThing
  what: string
  name: string | null
  /** Like "on localhost:5432". */
  rest: string
  /** What stands quiet behind it, like "(container shop-db-1)". */
  aside: string
  detail: string
  mark: { words: string; look: 'used' | 'unused' | 'plain' }
}

/** The images whose names a user knows in another way than Docker writes them. */
const IMAGES: Record<string, string> = {
  ...{ postgres: 'Postgres', pgvector: 'Postgres', postgis: 'Postgres', mysql: 'MySQL', mariadb: 'MariaDB' },
  ...{ redis: 'Redis', valkey: 'Valkey', mongo: 'MongoDB', rabbitmq: 'RabbitMQ', minio: 'MinIO', nginx: 'nginx' },
}

/** "postgres:18-alpine" and "docker.io/library/redis" as the programs that they are. */
export function imageName(image: string): string {
  const own = (image.split('/').at(-1) ?? image).replace(/[:@].*$/, '')
  return IMAGES[own] ?? own.charAt(0).toUpperCase() + own.slice(1)
}

const counted = (n: number, one: string, more = `${one}s`) => `${n} ${n === 1 ? one : more}`

/** When it was last used, in words: by how many tasks today, or for how long by none. */
function use({ usedToday, usedAt, madeAt, seenAt }: LocalThing, now: number): string {
  if (usedToday.length > 0) return `used today by ${counted(usedToday.length, 'task')}`
  const days = Math.floor((now - Math.max(usedAt ?? 0, madeAt ?? 0, seenAt)) / DAY)
  return days < 1 ? 'not used today' : `not used for ${counted(days, 'day')}`
}

function made({ madeAt, madeBy, container, seenAt }: LocalThing): string {
  const by = madeBy ? ` by “${madeBy.name}”` : ''
  if (madeAt !== null) return `made ${dayOf(madeAt)}${by}`
  if (container?.madeAt) {
    return `its container made ${dayOf(container.madeAt)}${container.madeBy ? ` by “${container.madeBy.name}”` : ''}`
  }
  return `first seen ${dayOf(seenAt)}`
}

const REMOVERS = { user: 'by you', bot: 'by Vecdo Bot', task: 'with its task' }

function mark(thing: LocalThing): LocalLine['mark'] {
  if (thing.status === 'removed') return { words: 'removed', look: 'plain' }
  if (thing.status === 'stopped') return { words: 'not running', look: 'plain' }
  if (thing.status === 'unknown') return { words: 'cannot be looked at', look: 'plain' }
  return thing.inUse ? { words: 'in use', look: 'used' } : { words: 'not used', look: 'unused' }
}

/** The databases and containers of a project, each in its line, those that were removed last. */
export function localLines({ things, remake }: LocalSetup, now: number): LocalLine[] {
  // How its data is made again belongs to the one that tasks share.
  const shared = things.find(({ kind, copyOf, status }) => kind === 'database' && !copyOf && status !== 'removed')
  const removedLast = things.toSorted((a, b) => Number(a.status === 'removed') - Number(b.status === 'removed'))
  return removedLast.flatMap((thing): LocalLine[] => {
    const { kind, name, what, where, copyOf, status, removed } = thing
    if (kind !== 'database' && kind !== 'container') return []
    const file = what === 'SQLite'
    const details =
      status === 'removed' && removed
        ? [`removed ${dayOf(removed.at)} ${REMOVERS[removed.by]}`, size(thing)]
        : [
            made(thing),
            thing.reason && `“${thing.reason}”`,
            thing === shared && remake && `seed: ${remake}`,
            use(thing, now),
            copyOf && 'removed when that task is archived',
            !copyOf && !thing.inUse && thing.madeBy && thing.taskEnded && 'that task is finished',
            size(thing),
          ]
    return [
      {
        thing,
        what: kind === 'container' ? imageName(what) : file ? what : what.replace(/^PostgreSQL/, 'Postgres'),
        name: kind === 'container' ? null : name,
        rest: where === '' ? '' : `${file ? 'in' : 'on'} ${where}`,
        aside: copyOf
          ? `(copy of ${copyOf} for a task that changes the schema)`
          : kind === 'container'
            ? `(container ${name})`
            : thing.container
              ? `(container ${thing.container.name})`
              : '',
        detail: details.filter(Boolean).join(' · '),
        mark: mark(thing),
      },
    ]
  })
}

/** With its unit on the same line. */
const size = ({ bytes }: LocalThing) => (bytes === null ? '' : formatBytes(bytes).replace(' ', '\u00a0'))

/** What else a task needs to know: the ports of the servers, the env files and where the test accounts are written. */
export function localRest({ things }: LocalSetup): {
  ports: { port: string; of: string }[]
  env: string[]
  accounts: { name: string; where: string }[]
} | null {
  const of = (kind: LocalThing['kind']) => things.filter((thing) => thing.kind === kind)
  const ports = of('port').map(({ name, where }) => ({ port: name, of: where }))
  const env = of('env').map(({ name }) => name)
  const accounts = of('account').map(({ name, where }) => ({ name, where }))
  return ports.length + env.length + accounts.length > 0 ? { ports, env, accounts } : null
}
