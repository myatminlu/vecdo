import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { probe } from '../src/databases.ts'
import { type Concern, concernsOf, forReadOnlyTurns } from '../src/policy.ts'
import { temporaryFolder } from './helpers.ts'

// C-1 of the comparison of #180 with v0.1.2 and main: deleting data on another computer, through an engine of Docker
// that is not this computer, ssh or kubectl exec, is data next to deploy, so that Full access asks it too, as deleting
// data always is, with what and where. What only reads there stays free, and what changes but deletes nothing stays
// deploy, which Full access lets through.

const original = { ...probe }
const variables = ['DOCKER_HOST', 'DOCKER_CONTEXT', 'DOCKER_CONFIG', 'CONTAINER_HOST']
const saved: Record<string, string | undefined> = {}

beforeEach(() => {
  probe.listener = () => []
  probe.answers = () => false
  probe.containerImage = () => 'postgres:17'
  probe.publishedImages = () => ['postgres:17']
  for (const name of variables) saved[name] = process.env[name]
  for (const name of variables) delete process.env[name]
  process.env.DOCKER_CONFIG = temporaryFolder()
})

afterEach(() => {
  Object.assign(probe, original)
  for (const [name, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[name]
    else process.env[name] = value
  }
})

/** A context of Docker named prod, on another computer over ssh. */
function prodContext() {
  const meta = join(process.env.DOCKER_CONFIG ?? '', 'contexts', 'meta', 'abc123')
  mkdirSync(meta, { recursive: true })
  writeFileSync(
    join(meta, 'meta.json'),
    JSON.stringify({ Name: 'prod', Endpoints: { docker: { Host: 'ssh://deploy@prod.example.com' } } }),
  )
}

/** A project of compose with a database. */
function composeProject(): string {
  const folder = join(temporaryFolder(), 'shop')
  mkdirSync(folder)
  writeFileSync(
    join(folder, 'compose.yaml'),
    'services:\n  db:\n    image: postgres:17\n    volumes:\n      - pgdata:/var/lib/postgresql/data\nvolumes:\n  pgdata:\n',
  )
  return folder
}

const asked = (concerns: Concern[]) => concerns.filter((concern) => !concern.told)
/** What a task in the data guard is asked (G). */
const guarded = (command: string, folder: string) => asked(concernsOf(command, folder, undefined, 0, false))
/** What Full access still asks (F): what can lose data, and secrets; the rest it lets through. */
const full = (command: string, folder: string) =>
  asked(concernsOf(command, folder, undefined, 0, 'full')).filter((concern) =>
    ['data', 'history', 'secret'].includes(concern.category),
  )

/** Asked in G and F with this title, and refused to a reviewer (R). */
function deletesThere(command: string, folder: string, title: string) {
  expect(guarded(command, folder).length, command).toBeGreaterThan(0)
  expect(full(command, folder), command).toContainEqual(expect.objectContaining({ category: 'data', title }))
  expect(forReadOnlyTurns(command, folder), command).toBe(false)
}

test('C-1, B3: a Docker delete on an engine that is not this computer is asked also with Full access', () => {
  const folder = composeProject()
  prodContext()
  // B3a, by the variable of its context.
  deletesThere('DOCKER_CONTEXT=prod docker compose down -v', folder, 'Delete Docker data on the Docker context prod?')
  deletesThere('docker --context prod volume rm shop_pgdata', folder, 'Delete Docker data on the Docker context prod?')
  // B3b, by -H, without a password that the address may hold.
  deletesThere(
    'docker -H ssh://deploy@prod.example.com compose down -v',
    folder,
    'Delete Docker data on ssh://deploy@prod.example.com?',
  )
  deletesThere(
    'docker -H tcp://admin:hunter2@prod.example.com:2376 system prune -af --volumes',
    folder,
    'Delete Docker data on tcp://admin@prod.example.com:2376?',
  )
  deletesThere('docker -H ssh://prod rm -fv api', folder, 'Delete Docker data on ssh://prod?')
  // B3d, by DOCKER_HOST of the engine.
  process.env.DOCKER_HOST = 'ssh://deploy@prod.example.com'
  deletesThere('docker compose down -v', folder, 'Delete Docker data on ssh://deploy@prod.example.com?')
  deletesThere('docker volume prune -f', folder, 'Delete Docker data on ssh://deploy@prod.example.com?')
  // What deletes nothing there stays deploy, which Full access lets through, and looking stays free.
  expect(full('docker compose up -d', folder)).toEqual([])
  expect(guarded('docker compose up -d', folder)).toMatchObject([{ category: 'deploy' }])
  expect(guarded('docker ps', folder)).toEqual([])
  // On this computer, the volume of the database of the project is still told, not asked.
  delete process.env.DOCKER_HOST
  expect(guarded('docker compose down -v', folder)).toEqual([])
})

test('C-1, B5: a delete over ssh or kubectl exec is asked also with Full access, with where', () => {
  const folder = temporaryFolder()
  for (const command of [
    // B5a
    `ssh prod "sudo find /var/lib/app -name '*.db' -delete"`,
    // B5b
    `ssh prod "psql -c 'DROP TABLE users'"`,
    // And the same class: rm, git that discards, docker there, a shell there.
    'ssh prod "rm -rf /srv/app/uploads"',
    'ssh -p 2222 deploy@prod.example.com rm -rf /srv/app/uploads',
    'ssh prod "cd /srv/app && git reset --hard origin/main"',
    'ssh prod "docker compose down -v"',
    `ssh prod "bash -c 'rm -rf /srv/app/cache'"`,
    'ssh -L 5433:localhost:5432 prod "rm -rf /srv/x"',
  ]) {
    deletesThere(command, folder, `Delete data on ${command.includes('deploy@') ? 'deploy@prod.example.com' : 'prod'}?`)
  }
  // What only may delete says that, and what it is, as the owner asked on 2026-12-29: statements and code that Vecdo
  // cannot read there (B5b), and what comes through the pipe, which may be anything (B5c).
  const unread = (what: string, where = 'prod') =>
    `Run ${what} on ${where}? Vecdo cannot read it first, and it may delete data there.`
  deletesThere('ssh prod "psql -f /srv/app/reset.sql"', folder, unread('psql -f /srv/app/reset.sql'))
  deletesThere('cat drop.sql | ssh prod psql shop', folder, unread('psql shop'))
  deletesThere('ssh prod sh < cleanup.sh', folder, unread('sh'))
  deletesThere(
    `ssh prod "python3 -c 'import shutil; shutil.rmtree(\\"/srv\\")'"`,
    folder,
    unread('python3 -c "import shutil; shutil.rmtree(\\"/srv\\")"'),
  )
  // So does a > that empties a file.
  deletesThere(
    'ssh prod "echo > /srv/app/data.json"',
    folder,
    'Run echo > /srv/app/data.json on prod? It may write over data there.',
  )
  // B5d
  deletesThere('kubectl exec -n prod api -- sudo find / -delete', folder, 'Delete data in api of the cluster?')
  deletesThere(`kubectl exec -n prod db -- psql -c 'TRUNCATE orders'`, folder, 'Delete data in db of the cluster?')
  deletesThere(
    'cat drop.sql | kubectl exec -i -n prod db -- psql shop',
    folder,
    unread('psql shop', 'db of the cluster'),
  )
  // What only reads there stays free, and what changes but deletes nothing stays deploy, which Full access lets
  // through, like a restart. A script there by its name Vecdo cannot read first, so it is asked with what and where
  // (C-1, the rest).
  for (const command of [
    'ssh prod "tail -200 /var/log/app/error.log"',
    `ssh prod "psql -c 'select count(*) from orders'"`,
    'kubectl exec -n prod api -- cat /etc/hosts',
  ]) {
    expect(guarded(command, folder), command).toEqual([])
  }
  for (const command of [
    'ssh prod "sudo systemctl restart app"',
    'ssh prod "mkdir -p /srv/app/releases/42"',
    'kubectl exec -n prod api -- touch /tmp/ready',
    'ssh -N -L 5433:localhost:5432 prod',
  ]) {
    expect(guarded(command, folder).length, command).toBeGreaterThan(0)
    expect(full(command, folder), command).toEqual([])
  }
  deletesThere(
    'ssh prod "cd /srv/app && git pull && ./restart.sh"',
    folder,
    'Run ./restart.sh on prod? Vecdo cannot read it first, and it may delete data there.',
  )
})
