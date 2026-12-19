import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { probe } from '../src/databases.ts'
import { type Concern, concernsOf } from '../src/policy.ts'
import { temporaryFolder } from './helpers.ts'

// The rows of hyderabad's #176 that freedom fixes 3 takes, since they are in the same functions: what a line passes on
// to the scripts that it runs, tools that a package manager runs by their names, what may change where a database is,
// and the engine of docker-compose. The tests are those of #176, with what must stay as it was.

// The same on every computer: nothing listens, Docker is the one of this computer, and no variable of the engine says
// where a database or Docker is.
const original = { ...probe }
const variables = ['APP_DATABASE', 'DATABASE_URL', 'PGHOST', 'PGPORT', 'DOCKER_HOST', 'DOCKER_CONTEXT', 'DOCKER_CONFIG']
const saved: Record<string, string | undefined> = {}
beforeEach(() => {
  probe.listener = () => []
  probe.answers = () => false
  probe.containerImage = () => 'postgres:17'
  probe.publishedImages = () => ['postgres:17']
  for (const name of variables) {
    saved[name] = process.env[name]
    delete process.env[name]
  }
  process.env.DOCKER_CONFIG = temporaryFolder()
})
afterEach(() => {
  Object.assign(probe, original)
  for (const [name, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[name]
    else process.env[name] = value
  }
})

const PROD = 'postgresql://me:x@db.example.com/prod'
const LOCAL = 'postgresql://me:x@localhost/dev'

/** A project of prisma whose address is in .env. */
function withPrisma(address: string): string {
  const project = temporaryFolder()
  mkdirSync(join(project, 'prisma'))
  writeFileSync(
    join(project, 'prisma/schema.prisma'),
    'datasource db {\n  provider = "postgresql"\n  url      = env("APP_DATABASE")\n}\n',
  )
  writeFileSync(join(project, '.env'), `APP_DATABASE="${address}"\n`)
  return project
}

const all = (command: string, folder: string): Concern[] => concernsOf(command, folder)
/** Asked: a question about data, never only a notice. */
const asked = (command: string, folder: string) => {
  const concern = all(command, folder).find(({ category, told }) => category === 'data' && !told)
  expect(concern, command).toMatchObject({ category: 'data' })
}
/** Told, as the owner decided for data of this computer: a notice and no question. */
const told = (command: string, folder: string) => {
  const found = all(command, folder)
  expect(found.length, command).toBeGreaterThan(0)
  expect(
    found.every((concern) => concern.told !== undefined),
    command,
  ).toBe(true)
  expect(found[0]?.told, command).toMatch(/without asking/)
}

test('the variables in front of a script reach what it runs, also through sh -c and a file', () => {
  const project = withPrisma(LOCAL)
  mkdirSync(join(project, 'scripts'))
  writeFileSync(join(project, 'scripts/reset.sh'), 'npx prisma migrate reset --force\n')
  writeFileSync(
    join(project, 'package.json'),
    JSON.stringify({
      scripts: {
        'db:reset': 'prisma migrate reset --force',
        'db:reset:sh': 'sh -c "prisma migrate reset --force"',
        'db:reset:file': './scripts/reset.sh',
        'db:reset:root': 'sudo prisma migrate reset --force',
        'db:reset:own': `APP_DATABASE=${LOCAL} prisma migrate reset --force`,
      },
    }),
  )
  // The database of the line is elsewhere, or not of this computer: asked, not told as of .env.
  asked(`APP_DATABASE=${PROD} pnpm db:reset`, project)
  asked(`APP_DATABASE=${PROD} pnpm db:reset:sh`, project)
  asked(`APP_DATABASE=${PROD} pnpm db:reset:file`, project)
  asked(`APP_DATABASE=${PROD} npm run db:reset`, project)
  asked(`env APP_DATABASE=${PROD} yarn db:reset`, project)
  asked('NODE_ENV=production pnpm db:reset:file', project)
  asked('RAILS_ENV=staging pnpm db:reset', project)
  // As before: of this computer, by .env or by the line, a notice.
  told('pnpm db:reset', project)
  told('pnpm db:reset:file', project)
  told('NODE_ENV=test pnpm db:reset', project)
  told(`APP_DATABASE=${LOCAL} pnpm db:reset:sh`, project)
  // What a script sets itself wins.
  told(`APP_DATABASE=${PROD} pnpm db:reset:own`, project)
  // A line that sets the database of this computer, while .env names one elsewhere.
  const away = withPrisma(PROD)
  writeFileSync(
    join(away, 'package.json'),
    JSON.stringify({
      scripts: {
        'db:reset': 'prisma migrate reset --force',
        'db:reset:root': 'sudo prisma migrate reset --force',
        'db:reset:clean': 'env -i prisma migrate reset --force',
      },
    }),
  )
  told(`APP_DATABASE=${LOCAL} pnpm db:reset`, away)
  asked('pnpm db:reset', away)
  // sudo and env -i pass nothing on: prisma reads .env, with the database elsewhere.
  asked(`APP_DATABASE=${LOCAL} pnpm db:reset:root`, away)
  asked(`APP_DATABASE=${LOCAL} pnpm db:reset:clean`, away)
})

test('a job that a line schedules gets none of the variables of the line', () => {
  const away = withPrisma(PROD)
  writeFileSync(join(away, 'jobs.txt'), `0 3 * * * cd ${away} && npx prisma migrate reset --force\n`)
  asked(`APP_DATABASE=${LOCAL} crontab jobs.txt`, away)
})

test('the engine of docker and the server of psql reach the scripts of a line too', () => {
  const project = temporaryFolder()
  writeFileSync(
    join(project, 'package.json'),
    JSON.stringify({
      scripts: {
        'db:down': 'docker compose down -v',
        'db:down:there': 'export DOCKER_HOST=$REMOTE && docker compose down -v',
        'db:down:each': 'for DOCKER_HOST in ssh://a ssh://b; do docker compose down -v; done',
        'db:drop': "psql -c 'DROP TABLE users'",
      },
    }),
  )
  writeFileSync(join(project, 'compose.yaml'), 'services:\n  db:\n    image: postgres:17\n')
  expect(
    all('DOCKER_HOST=ssh://server pnpm db:down', project).map(({ title }) => title),
    'DOCKER_HOST',
  ).toContain('Delete Docker data on ssh://server?')
  // What the script sets itself wins over what the line passes on: an engine elsewhere, not this computer.
  const there = (command: string) =>
    expect(
      all(command, project).some(({ title }) => title.startsWith('Delete Docker data on ')),
      command,
    ).toBe(true)
  there('DOCKER_HOST=unix:///var/run/docker.sock pnpm db:down:there')
  there('DOCKER_HOST=unix:///var/run/docker.sock pnpm db:down:each')
  asked('PGHOST=db.example.com pnpm db:drop', project)
})

test('a tool that yarn or bun runs after run, or that cross-env and env-cmd run, is judged like the tool itself', () => {
  const prod = withPrisma(PROD)
  for (const command of [
    'yarn run prisma migrate reset --force',
    'bun run prisma migrate reset --force',
    'yarn prisma migrate reset --force',
    'pnpm prisma migrate reset --force',
  ])
    asked(command, prod)
  const local = withPrisma(LOCAL)
  writeFileSync(join(local, '.env.production'), `APP_DATABASE="${PROD}" # the live one\n`)
  writeFileSync(join(local, 'package.json'), JSON.stringify({ scripts: { build: 'tsc' } }))
  for (const command of [
    'pnpm cross-env NODE_ENV=production prisma migrate reset --force',
    'yarn cross-env NODE_ENV=production prisma migrate reset --force',
    'npx cross-env NODE_ENV=production prisma migrate reset --force',
    'cross-env NODE_ENV=production npx prisma migrate reset --force',
    'pnpm env-cmd -f .env.production prisma migrate reset --force',
    'env-cmd -f .env.production npx prisma migrate reset --force',
    'env-cmd --file .env.production -- npx prisma migrate reset --force',
    'env-cmd -e production npx prisma migrate reset --force',
    'env-cmd --use-shell "npx prisma migrate reset --force && echo done"',
    'cross-env-shell NODE_ENV=production "prisma migrate reset --force"',
  ])
    asked(command, local)
  // Of this computer, as before.
  told('yarn run prisma migrate reset --force', local)
  told('cross-env NODE_ENV=test npx prisma migrate reset --force', local)
  // What pnpm and npm run after run are only scripts, and a script wins over the program.
  expect(all('pnpm run prisma migrate reset --force', local)).toEqual([])
  expect(all('npm run prisma migrate reset --force', local)).toEqual([])
  expect(all('yarn run build', local)).toEqual([])
})

test('what may change where a database is never lets a change of one elsewhere through', () => {
  const project = withPrisma(PROD)
  writeFileSync(join(project, '.env.test'), `APP_DATABASE=${LOCAL}\n`)
  // .env.test sets a variable of the shell only, which prisma does not get: it changes the database of .env.
  asked('. ./.env.test && npx prisma db push', project)
  asked('source .env.test && npx prisma db push', project)
  asked('export LOG_LEVEL=debug && npx prisma db push', project)
  asked('npx prisma db push', project)
  // With the database of this computer, nothing to ask, as before.
  const here = withPrisma(LOCAL)
  for (const command of ['npx prisma db push', 'export LOG_LEVEL=debug && npx prisma db push'])
    expect(all(command, here), command).toEqual([])
})

test('docker-compose takes the engine in its own options, like -H ssh://server', () => {
  const titles = (command: string) => all(command, '/').map(({ title }) => title)
  expect(titles('docker-compose -H ssh://server down -v')).toEqual([
    'Run this on another computer?',
    'Delete Docker data on ssh://server?',
  ])
  expect(titles('docker-compose --host=ssh://server down -v')).toContain('Delete Docker data on ssh://server?')
  expect(titles('docker-compose -H ssh://server up -d')).toEqual(['Run this on another computer?'])
  expect(titles('docker-compose -H ssh://server ps')).toEqual([])
  // As before, here.
  expect(titles('docker-compose down -v')).toEqual(['Delete Docker data?'])
  expect(titles('docker-compose -f compose.yaml up -d')).toEqual([])
})
