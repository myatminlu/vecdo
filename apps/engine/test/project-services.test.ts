import { randomUUID } from 'node:crypto'
import { mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { expect, onTestFinished, test } from 'vitest'
import type { ServiceFiles } from '../src/local-look.ts'
import { Unreached } from '../src/missing-service.ts'
import { linkFolder } from '../src/platform.ts'
import type { ProjectFolder } from '../src/project-containers.ts'
import { type Need, ProjectServices, SERVICE_TIMES } from '../src/project-services.ts'
import { Store } from '../src/store.ts'
import { temporaryFolder } from './helpers.ts'
import { container, PretendDocker } from './pretend-docker.ts'

// Docker for the work of tasks, as the owner asked on 2026-12-29: Vecdo opens it when a check or a task needs it, and
// starts the containers of that project alone. Each thing that the owner wanted argued against has its test here, with a
// Docker that is made up and a clock that only its waits move.

const MINUTE = 60_000
const HOUR = 60 * MINUTE

const postgres = () => container('shop-postgres', { ports: [55432], health: 'healthy', needs: [] })
const mail = () => container('shop-mail', { ports: [51025] })
const blog = (more: Parameters<typeof container>[1] = {}) =>
  container('blog-db', { ports: [5433], folder: '/dev/blog', compose: { project: 'blog', service: 'db' }, ...more })

const NO_FILES: ServiceFiles = { ports: [], compose: false, code: [] }

function setup(docker = new PretendDocker([postgres(), mail(), blog()])) {
  const store = new Store(join(temporaryFolder(), 'vecdo.db'))
  onTestFinished(() => store.close())
  const { id: accountId } = store.addAccount({
    ...{ id: randomUUID(), family: 'claude', label: 'Saya', home: '/tmp/saya' },
  } as never)
  const folders: ProjectFolder[] = []
  /** What the files of a project say of its services, by its id. */
  const files = new Map<string, Partial<ServiceFiles>>()
  const task = (name: string, folder = `/dev/${name}`) => {
    const known = store.listProjects().find(({ path }) => path === folder)
    const project = { id: randomUUID(), name, path: folder, git: true, branch: 'main', computer: false }
    const projectId = known?.id ?? store.addProject(project as never).id
    if (!known) folders.push({ project: projectId, task: null, path: folder })
    const id = randomUUID()
    const place = { id, projectId, name, branch: `vecdo/${id}`, path: `/work/${id}`, base: null, copy: false }
    store.addWorkspace({ ...place, leadChatId: null })
    folders.push({ project: projectId, task: id, path: place.path })
    const chatId = store.createChat({ id: randomUUID(), workspaceId: id, title: name }).id
    const begin = () => store.startTurn({ id: randomUUID(), chatId, accountId, model: 'opus', text: 'Do it' } as never)
    const turn = begin()
    const told: string[] = []
    /** The same as a client with icons shows it: how far it is, and a few words. */
    const shown: string[] = []
    const stop = new AbortController()
    const need = (more: Partial<Need> = {}): Need => ({
      ...{ turn, project: projectId, task: id, ports: null, why: `the check test needs the services of ${name}` },
      signal: stop.signal,
      tell({ text, service: { state, line }, needsYou = false }) {
        told.push(needsYou ? `YOU: ${text}` : text)
        shown.push(`${state}: ${line}`)
      },
      ...more,
    })
    const ends = (of = turn) => store.append(of, { type: 'turn.finished', usage: null } as never)
    return { projectId, workspaceId: id, chatId, turn, begin, told, shown, stop, need, ends }
  }
  /** The tasks that work with Docker itself. */
  const inDocker = new Set<string>()
  const make = () => {
    const services = new ProjectServices({
      ...{ hands: docker, store, folders: () => folders },
      files: async (project) => ({ ...NO_FILES, ...files.get(project) }),
      ...{ now: () => docker.now, wait: docker.wait, usesDocker: (id) => inDocker.has(id) },
    })
    onTestFinished(() => services.end())
    return services
  }
  const log = () => store.listPassed({}).passed.toReversed()
  const notices = (chatId: string) =>
    store.readEvents(chatId, 0, 1_000).flatMap(({ event }) => (event.type === 'notice' ? [event] : []))
  const services = make()
  /** Whether it is closed after so many minutes, in each of which Vecdo looks after it once. */
  const isClosedAfter = async (minutes: number, by = services) => {
    for (let n = 0; n < minutes; n++) {
      await docker.wait(MINUTE)
      await by.lookAfter()
    }
    return docker.done.includes('close')
  }
  return { docker, store, task, make, services, log, notices, files, folders, inDocker, isClosedAfter }
}

/** Something that a busy Docker does not finish before `go`. `begun`: somebody waits for it. */
function held() {
  let go = () => {}
  let begin = () => {}
  const until = new Promise<void>((done) => {
    go = done
  })
  const begun = new Promise<void>((done) => {
    begin = done
  })
  const hangs = () => {
    begin()
    return until
  }
  return { go: () => go(), begun, hangs }
}
/** What somebody got within a second, which is far less than anything of Docker may take. */
const atOnce = <T>(work: Promise<T>) =>
  Promise.race([work, new Promise<string>((done) => setTimeout(done, 1_000, 'it still waits').unref())])
const STOPPED = 'The task was stopped while it waited for Docker.'

test('it opens Docker, waits until it is ready, starts the containers of the project, and says so once in the log', async () => {
  const { docker, services, task, log, notices } = setup()
  const { need, told, shown, projectId, workspaceId, chatId, turn } = task('shop')
  const { ok, text, short } = await services.bringUp(need())
  expect([ok, short]).toEqual([true, ''])
  expect(docker.done).toEqual(['open', 'start shop-postgres', 'start shop-mail'])
  expect(text).toBe(
    'Of this project run now: shop-postgres (localhost:55432) and shop-mail (localhost:51025). Vecdo started shop-postgres and shop-mail.',
  )
  // The reason is said once, with the opening, and the end in the same few words everywhere.
  expect(told).toEqual(['Vecdo opened Docker Desktop and started shop-postgres and shop-mail.'])
  expect(shown).toEqual(['ready: Vecdo opened Docker Desktop and started shop-postgres and shop-mail'])
  // When, why, and for which task, in one line.
  expect(log()).toEqual([
    expect.objectContaining({
      ...{ projectId, workspaceId, chatId, turnId: turn.id, category: 'tool', by: 'settings' },
      ...{ title: 'Open Docker Desktop?', at: expect.any(Number) },
      detail: 'Docker Desktop was closed, and the check test needs the services of shop.',
    }),
  ])
  expect(notices(chatId)).toEqual([
    {
      type: 'notice',
      text: 'Vecdo opens Docker Desktop, because the check test needs the services of shop. It waits 5 minutes at most.',
      service: { state: 'runs', line: 'Vecdo opens Docker Desktop' },
    },
  ])
})

test('what runs already is not opened or started again, nor written down again', async () => {
  const { docker, services, task, log, store } = setup()
  docker.opens()
  await docker.wait(HOUR)
  docker.of('shop-postgres').status = 'running'
  const { need } = task('shop')
  await services.bringUp(need({ ports: [55432] }))
  // Its group belongs together.
  expect(docker.done).toEqual(['start shop-mail'])
  expect(log()).toMatchObject([{ title: 'Start shop-mail?' }])
  docker.done.length = 0
  expect((await services.bringUp(need())).ok).toBe(true)
  expect(docker.done).toEqual([])
  expect(log()).toHaveLength(1)
  // It is the Docker of the user, so nothing of it is remembered.
  expect(store.getDockerKept()).toBeNull()
})

test('two tasks that need it at once open it once, and each gets its own containers', async () => {
  const { docker, services, task, log } = setup()
  const [shop, second, other] = [task('shop'), task('shop'), task('blog')]
  const all = await Promise.all([shop, second, other].map(({ need }) => services.bringUp(need())))
  expect(all.map(({ ok }) => ok)).toEqual([true, true, true])
  expect(docker.done.filter((one) => one === 'open')).toEqual(['open'])
  expect(docker.done.toSorted()).toEqual(['open', 'start blog-db', 'start shop-mail', 'start shop-postgres'])
  // One line for each task for which something was done.
  expect(log()).toMatchObject([
    { title: 'Open Docker Desktop?', chatId: shop.chatId },
    { title: 'Start blog-db?', chatId: other.chatId },
  ])
  for (const { told, shown } of [second, other]) {
    expect(told[0]).toMatch(/^Vecdo opens Docker Desktop already, and this task .* It waits 5 minutes at most\.$/)
    expect(shown[0]).toBe('runs: Vecdo opens Docker Desktop')
  }
  // What the second one found started by the first one is there too, and only that is said.
  expect(second.shown.at(-1)).toBe('ready: Vecdo opened Docker Desktop')
  expect(other.shown.at(-1)).toBe('ready: Vecdo opened Docker Desktop and started blog-db')
})

test('containers of another project are neither started, stopped nor changed, also when they have the port', async () => {
  const docker = new PretendDocker([postgres(), mail(), blog({ ports: [55432], status: 'exited' })])
  const { services, task } = setup(docker)
  docker.byItself = ['blog-db']
  const { ok, text, short } = await services.bringUp(task('shop').need({ ports: [55432] }))
  expect(ok).toBe(false)
  expect(short).toBe('Port 55432 is taken by the container blog-db')
  expect(text).toContain(`${short}. That one is not of this project, so shop-postgres was not started.`)
  expect(docker.done).toEqual(['open', 'start shop-mail'])
  expect(docker.of('blog-db').status).toBe('running')
})

test('a container that reaches the whole computer only the user starts, so that no task gets there by its port', async () => {
  const localstack = container('shop-localstack', { ports: [4566], sees: ['/var/run/docker.sock'] })
  const { docker, services, task } = setup(new PretendDocker([postgres(), localstack]))
  const { need, projectId } = task('shop')
  const { ok, text, short } = await services.bringUp(need())
  expect(ok).toBe(false)
  expect(docker.done).toEqual(['open', 'start shop-postgres'])
  expect(short).toBe('Only you start shop-localstack')
  const why = 'Only you start shop-localstack. Vecdo does not, because it is a container with the socket of Docker'
  expect(text).toContain(why)
  // A check that needs it is told so too, and not that the code failed.
  const unreached = new Unreached()
  unreached.add('connect ECONNREFUSED 127.0.0.1:4566')
  const failed = { project: projectId, task: null, unreached, output: '', seconds: 1, closed: true }
  expect((await services.lacking(failed))?.text).toBe('shop-localstack on port 4566, where nobody answers')
  expect((await services.bringUp(need({ ports: [4566] }))).text).toContain(why)
  expect(docker.done).toEqual(['open', 'start shop-postgres'])
  // Also when it is the only one: there is a container, so it does not say that there is none.
  const only = setup(new PretendDocker([localstack]))
  expect((await only.services.bringUp(only.task('shop').need())).text).toBe(
    `${why}, which reaches everything of this computer.`,
  )
})

test('what a container sees is looked at again right before it starts, because a start before it can take a minute', async () => {
  const folder = temporaryFolder()
  const data = join(folder, 'data')
  mkdirSync(data)
  const cache = container('shop-cache', { ports: [56379], folder, sees: [data] })
  const docker = new PretendDocker([container('shop-postgres', { ports: [55432], folder }), cache])
  const start = docker.start.bind(docker)
  docker.start = async (id) => {
    await start(id)
    // What an agent can do in its folder meanwhile.
    rmSync(data, { recursive: true })
    linkFolder(temporaryFolder(), data)
  }
  const { services, task } = setup(docker)
  const { ok, text } = await services.bringUp(task('shop', folder).need())
  expect(ok).toBe(false)
  expect(docker.done).toEqual(['open', 'start shop-postgres'])
  expect(text).toContain('Vecdo started shop-postgres.')
  expect(text).toContain(
    `Only you start shop-cache. Vecdo does not, because it is a container that sees ${data}, from where a link leads to another place.`,
  )
})

test('one that sees a folder that is gone is not started, because Docker would make that anew and empty', async () => {
  const folder = temporaryFolder()
  const data = join(folder, 'pgdata')
  const database = container('shop-postgres', { ports: [55432], folder, sees: ['/etc/localtime', data] })
  const { docker, services, task, log } = setup(new PretendDocker([database]))
  const { need, told } = task('shop', folder)
  const { ok, text, short } = await services.bringUp(need({ ports: [55432] }))
  expect([ok, short]).toEqual([false, 'Only you start shop-postgres'])
  expect(text).toBe(
    `Only you start shop-postgres. Vecdo does not, because it is a container that sees ${data}, which is not there any more, so Docker would make it anew and empty.`,
  )
  expect(docker.done).toEqual(['open'])
  // The others start without it, and only these are in the log.
  docker.containersNow.push(container('shop-mail', { ports: [51025], folder }))
  await services.bringUp(need())
  expect(docker.done).toEqual(['open', 'start shop-mail'])
  expect(log().map(({ title }) => title)).toEqual(['Open Docker Desktop?', 'Start shop-mail?'])
  expect(told.slice(-2)).toEqual([
    'Vecdo starts shop-mail of this project, because the check test needs the services of shop. It waits 2 minutes at most.',
    'Vecdo started shop-mail.',
  ])
  mkdirSync(data)
  expect((await services.bringUp(need({ ports: [55432] }))).ok).toBe(true)
  expect(docker.done).toEqual(['open', 'start shop-mail', 'start shop-postgres'])
})

test('the code of the project itself is not started with its services, because a check would test that one', async () => {
  const web = container('shop-web', { ports: [3000], built: true })
  const api = container('shop-api', { ports: [4000] })
  const { docker, services, task, files } = setup(new PretendDocker([postgres(), web, api]))
  const { need, told, projectId } = task('shop')
  files.set(projectId, { code: ['shop-api'] })
  // A check hears nothing of them: they are none of what it needs.
  const check = await services.bringUp(need({ ports: [55432] }))
  expect(check).toEqual({
    ...{ ok: true, up: [55432], short: '' },
    text: 'Of this project run now: shop-postgres (localhost:55432). Vecdo started shop-postgres.',
  })
  expect(docker.done).toEqual(['open', 'start shop-postgres'])
  expect(told.at(-1)).toBe('Vecdo opened Docker Desktop and started shop-postgres.')
  // Who asks for all of the project is told why they are missing, and that is nothing wrong.
  const { ok, text } = await services.bringUp(need())
  expect(docker.done).toHaveLength(2)
  expect(ok).toBe(true)
  expect(text).toBe(
    'Of this project run now: shop-postgres (localhost:55432). shop-web and shop-api were not started. Vecdo starts no container that runs the code of the project itself, because a check would then test that one instead of the work of its task.',
  )
  // One that the user started stays, and is told as what it is: there.
  docker.of('shop-web').status = 'running'
  await docker.wait(MINUTE)
  expect((await services.bringUp(need())).text).toMatch(
    /^Of this project run now: shop-postgres \(localhost:55432\) and shop-web \(localhost:3000\)\. shop-api was not started\. /,
  )
})

test('a project that has nothing but its own code in Docker is told that, and gets nothing started', async () => {
  const { docker, services, task } = setup(new PretendDocker([container('shop-web', { ports: [3000], built: true })]))
  expect(await services.bringUp(task('shop').need())).toEqual({
    ...{ ok: false, up: [], short: 'shop-web was not started' },
    text: 'shop-web was not started. Vecdo starts no container that runs the code of the project itself, because a check would then test that one instead of the work of its task.',
  })
  expect(docker.done).toEqual(['open'])
})

test('while Docker also answers on a port of this computer nothing is started, because a container reaches that', async () => {
  const { docker, services, task, log } = setup(new PretendDocker([postgres(), mail()]))
  docker.openOn = 2375
  docker.opens()
  docker.now += MINUTE
  const { ok, text, short } = await services.bringUp(task('shop').need())
  expect(ok).toBe(false)
  expect(docker.done).toEqual([])
  expect(short).toBe('Docker also answers on the port 2375 of this computer')
  expect(text.match(/also answers on the port 2375 of this computer/g)).toHaveLength(1)
  expect(log()).toEqual([])
})

test('what is started in a Docker that runs already has its own line in the log, before it is done', async () => {
  const { docker, services, task, log } = setup()
  docker.opens()
  docker.now += MINUTE
  const start = docker.start.bind(docker)
  const seen: number[] = []
  docker.start = async (id) => {
    seen.push(log().length)
    await start(id)
  }
  const { need, chatId, told, shown } = task('shop')
  await services.bringUp(need())
  // The chat hears of it before it is done too, because it can take minutes until all of it answers.
  expect(told).toEqual([
    'Vecdo starts shop-postgres and shop-mail of this project, because the check test needs the services of shop. It waits 2 minutes at most.',
    'Vecdo started shop-postgres and shop-mail.',
  ])
  expect(shown).toEqual([
    'runs: Vecdo starts shop-postgres and shop-mail',
    'ready: Vecdo started shop-postgres and shop-mail',
  ])
  expect(seen).toEqual([1, 1])
  expect(log()).toMatchObject([{ title: 'Start shop-postgres and shop-mail?', by: 'settings', chatId }])
  expect(log()[0]?.detail).toBe('They were stopped, and the check test needs the services of shop.')
})

test('a program outside Docker that has the port is left alone too', async () => {
  const { docker, services, task } = setup(new PretendDocker([postgres()]))
  docker.outside.add(55432)
  const shop = task('shop')
  const { ok, text, short } = await services.bringUp(shop.need())
  expect(ok).toBe(false)
  // Docker is open now, and nothing says that the database is there.
  expect(shop.shown).toEqual(['ready: Vecdo opened Docker Desktop'])
  expect(short).toBe('shop-postgres did not start')
  expect(text).toContain(`${short}. Docker says: Bind for 0.0.0.0:55432 failed: port is already allocated.`)
})

test('a project without containers gets none made, and is told so', async () => {
  const { docker, services, task } = setup(new PretendDocker([blog()]))
  const { ok, text, short } = await services.bringUp(task('shop').need())
  expect(ok).toBe(false)
  expect(short).toBe('This project has no container')
  expect(text).toBe(`${short}. Docker is ready, but Vecdo starts only those that are there already, and makes none.`)
  expect(docker.done).toEqual(['open'])
})

test('with the switch off nothing is opened and nothing is started', async () => {
  const { docker, services, task, store, log } = setup()
  store.changeSettings({ docker: { opens: false } } as never)
  const { need } = task('shop')
  expect(await services.bringUp(need())).toEqual({
    ...{ ok: false, up: null, short: 'Docker is closed' },
    text: 'Docker is closed. You turned off in Settings that Vecdo opens Docker and starts the containers of a project.',
  })
  // Nor does anybody wait for one that the user opens.
  docker.opens()
  const from = docker.now
  const { ok, text } = await services.bringUp(need())
  expect(ok).toBe(false)
  expect(text).toMatch(/^Docker is not ready yet\. You turned off in Settings/)
  expect(docker.now).toBe(from)
  await docker.wait(MINUTE)
  expect((await services.bringUp(need())).text).toContain('shop-postgres is stopped. You turned off in Settings')
  expect(docker.done).toEqual([])
  expect(log()).toEqual([])
})

test('turned off while it waits, it does not open either', async () => {
  const { docker, services, task, store } = setup()
  docker.short = 'memory'
  docker.after(MINUTE, () => {
    store.changeSettings({ docker: { opens: false } } as never)
    docker.short = 'free'
  })
  expect((await services.bringUp(task('shop').need())).ok).toBe(false)
  expect(docker.done).toEqual([])
})

test('an app that the user closed while work went on stays closed, until they open it or hours have passed', async () => {
  const { docker, services, task, log } = setup()
  const { need, ends, begin } = task('shop')
  await services.bringUp(need())
  docker.done.length = 0
  // The task still works, and the user closes the app.
  docker.closes()
  for (let n = 0; n < 3; n++) {
    const { ok, text, short } = await services.bringUp(need())
    expect(ok).toBe(false)
    expect(short).toMatch(/^Docker Desktop stays closed until \d\d?:\d\d [AP]M$/)
    expect(text).toBe(
      `${short}. It was closed after Vecdo had opened it. Open it yourself, or write "open Docker", to have it before that.`,
    )
    await docker.wait(MINUTE)
  }
  // Nor for the next turn, or another task.
  ends()
  expect((await services.bringUp(need({ turn: begin() }))).ok).toBe(false)
  expect((await services.bringUp(task('blog').need())).ok).toBe(false)
  expect(docker.done).toEqual([])
  expect(log()).toHaveLength(1)
  // The user opened it themselves, and closed it again hours later: then it counts as any closed one.
  docker.opens()
  await docker.wait(MINUTE)
  expect((await services.bringUp(need())).ok).toBe(true)
  docker.closes()
  expect((await services.bringUp(need())).ok).toBe(true)
  expect(docker.done).toContain('open')
})

test('it opens again by itself once those hours are over', async () => {
  const { docker, services, task } = setup()
  const { need } = task('shop')
  await services.bringUp(need())
  docker.closes()
  expect((await services.bringUp(need())).ok).toBe(false)
  await docker.wait(SERVICE_TIMES.leftMs + MINUTE)
  expect((await services.bringUp(need())).ok).toBe(true)
  expect(docker.done.filter((one) => one === 'open')).toHaveLength(2)
})

test('one that was closed after the work opens once more, and then no more when it is closed again', async () => {
  const { docker, services, task } = setup()
  const { need, ends, begin } = task('shop')
  await services.bringUp(need())
  ends()
  docker.closes()
  await services.lookAfter()
  await docker.wait(20 * MINUTE)
  const second = begin()
  expect((await services.bringUp(need({ turn: second }))).ok).toBe(true)
  ends(second)
  docker.closes()
  await services.lookAfter()
  expect((await services.bringUp(need({ turn: begin() }))).ok).toBe(false)
  expect(docker.done.filter((one) => one === 'open')).toHaveLength(2)
})

test('the user can ask for it themselves right after they closed it', async () => {
  const { docker, services, task } = setup()
  const { need } = task('shop')
  await services.bringUp(need())
  docker.closes()
  expect((await services.bringUp(need())).ok).toBe(false)
  expect((await services.bringUp(need({ asked: true }))).ok).toBe(true)
})

test('one that ended with the computer nobody closed', async () => {
  const { docker, services, task } = setup()
  const { need } = task('shop')
  await services.bringUp(need())
  docker.closes()
  await docker.wait(MINUTE)
  docker.startedUp = docker.now
  await docker.wait(MINUTE)
  expect((await services.bringUp(need())).ok).toBe(true)
})

test('terms, a sign-in or a password stop it after a while, and the user is told once', async () => {
  const { docker, services, task, make } = setup()
  docker.readyAfterMs = Number.POSITIVE_INFINITY
  const { need, told, shown } = task('shop')
  const from = docker.now
  const { ok, text } = await services.bringUp(need())
  expect(ok).toBe(false)
  expect(text).toBe('Docker was not ready in Docker Desktop after 5 minutes. It may wait for you.')
  expect(shown).toEqual(['waits: Docker Desktop may wait for you'])
  expect(docker.now - from).toBeLessThan(6 * MINUTE)
  const you = () => told.filter((one) => one.startsWith('YOU: '))
  expect(you()).toEqual([expect.stringContaining('its terms, a sign-in or a password, which only you give')])
  // Not once more for the next ones, also after a restart, which do not wait as long either.
  const second = task('blog')
  for (const each of [services, make()]) {
    const began = docker.now
    expect((await each.bringUp(second.need())).text).toContain('It may still wait for you')
    expect((await each.bringUp(need())).ok).toBe(false)
    expect(docker.now - began).toBeLessThan(3 * MINUTE)
  }
  expect([...you(), ...second.told.filter((one) => one.startsWith('YOU: '))]).toHaveLength(1)
  expect(docker.done).toEqual(['open'])
  // Once the user has done it, it goes on, and says it anew when it happens again.
  docker.readyAfterMs = 0
  expect((await services.bringUp(need())).ok).toBe(true)
})

test('too little memory or a low battery waits, and goes on once there is room', async () => {
  for (const [short, words, waits] of [
    ['memory', 'this computer has too little free memory', 'free memory'],
    ['battery', 'this computer runs on a battery that is low', 'power'],
  ] as const) {
    const { docker, services, task } = setup()
    docker.short = short
    docker.after(3 * MINUTE, () => {
      expect(docker.done).toEqual([])
      docker.short = 'free'
    })
    const { need, told, shown } = task('shop')
    expect((await services.bringUp(need())).ok).toBe(true)
    expect(told[0]).toBe(`Vecdo waits before it opens Docker Desktop, because ${words}. It waits 10 minutes at most.`)
    expect(told.filter((one) => one.includes('waits before'))).toHaveLength(1)
    expect(shown[0]).toBe(`waits: Docker Desktop waits for ${waits}`)
  }
})

test('every chat that waited for room hears when the app opens, and not only the one of the log', async () => {
  const { docker, services, task, notices } = setup()
  docker.short = 'memory'
  docker.after(3 * MINUTE, () => {
    docker.short = 'free'
  })
  const [first, second] = [task('shop'), task('blog')]
  await Promise.all([services.bringUp(first.need()), services.bringUp(second.need())])
  expect(first.shown).toEqual([
    'waits: Docker Desktop waits for free memory',
    'ready: Vecdo opened Docker Desktop and started shop-postgres and shop-mail',
  ])
  // That one has the line of the log between these.
  expect(notices(first.chatId).map(({ service }) => service?.state)).toEqual(['runs'])
  expect(second.shown).toEqual([
    'runs: Vecdo opens Docker Desktop',
    'waits: Docker Desktop waits for free memory',
    'runs: Vecdo opens Docker Desktop',
    'ready: Vecdo opened Docker Desktop and started blog-db',
  ])
})

test('without room it gives up after a while and opens nothing', async () => {
  const { docker, services, task, log } = setup()
  docker.short = 'memory'
  const from = docker.now
  const { ok, text, short } = await services.bringUp(task('shop').need())
  expect({ ok, text, short }).toEqual({
    ...{ ok: false, short: 'This computer has too little free memory' },
    text: 'This computer has too little free memory. Vecdo waited 10 minutes, and did not open Docker Desktop.',
  })
  expect(docker.now - from).toBeLessThan(11 * MINUTE)
  expect(docker.done).toEqual([])
  expect(log()).toEqual([])
})

test('a task that is stopped waits no longer, and nothing opens when nobody else needs it', async () => {
  const { docker, services, task, log } = setup()
  docker.short = 'memory'
  const { need, stop } = task('shop')
  docker.after(MINUTE, () => stop.abort())
  docker.after(2 * MINUTE, () => {
    docker.short = 'free'
  })
  expect((await services.bringUp(need())).text).toBe(STOPPED)
  let looked = 0
  docker.room = async () => {
    looked++
    return docker.short
  }
  await docker.wait(30_000)
  await docker.wait(5 * MINUTE)
  expect(looked).toBeLessThan(2)
  expect(docker.done).toEqual([])
  expect(log()).toEqual([])
})

test('what nobody needs any more by then is neither opened nor started, though no signal has said so yet', async () => {
  const { docker, services, task, log } = setup()
  let isOver = false
  const over = () => isOver
  const { need } = task('shop')
  docker.short = 'memory'
  docker.after(MINUTE, () => {
    docker.short = 'free'
    isOver = true
  })
  expect((await services.bringUp(need({ over }))).text).toBe('Nothing needs Docker any more.')
  expect(docker.done).toEqual([])
  expect(log()).toEqual([])
  // It ends while Docker gets ready.
  isOver = false
  docker.after(5_000, () => {
    isOver = true
  })
  const { ok, text } = await services.bringUp(need({ over }))
  expect(ok).toBe(false)
  expect(text).toBe(STOPPED)
  expect(docker.done).toEqual(['open'])
})

test('a stop of one task leaves the other one what it waits for, and the log names that one', async () => {
  const { docker, services, task, log } = setup()
  docker.short = 'memory'
  const [first, second] = [task('shop'), task('blog')]
  docker.after(MINUTE, () => first.stop.abort())
  docker.after(2 * MINUTE, () => {
    docker.short = 'free'
  })
  const [one, two] = await Promise.all([services.bringUp(first.need()), services.bringUp(second.need())])
  expect([one.ok, two.ok]).toEqual([false, true])
  expect(docker.done).toEqual(['open', 'start blog-db'])
  expect(log()).toEqual([expect.objectContaining({ workspaceId: second.workspaceId })])
})

test('a stop ends the wait at once where Docker itself hangs, and nothing is done for that task any more', async () => {
  for (const what of ['look', 'containers', 'start'] as const) {
    const { docker, services, task, store, log, isClosedAfter } = setup()
    store.changeSettings({ docker: { closes: true } } as never)
    // Vecdo has opened it for a task before.
    const first = task('shop')
    await services.bringUp(first.need({ onlyDocker: true }))
    first.ends()
    const { need, stop, told, ends } = task('shop')
    const { go, begun, hangs } = held()
    const does = docker[what].bind(docker) as (id: string) => Promise<never>
    docker[what] = (async (id: string) => {
      await hangs()
      return does(id)
    }) as never
    const brought = services.bringUp(need({ tellsMissing: true }))
    await begun
    const heard = [...told]
    stop.abort()
    ends()
    expect(await atOnce(brought), what).toEqual({ ok: false, up: null, text: STOPPED, short: STOPPED.slice(0, -1) })
    // What Docker is at goes on to its end, so nothing is closed under that.
    if (what === 'start') expect(await isClosedAfter(15)).toBe(false)
    go()
    for (let n = 0; n < 20; n++) await docker.wait(1)
    expect(docker.done, what).toEqual(what === 'start' ? ['open', 'start shop-postgres'] : ['open'])
    expect(told, what).toEqual(heard)
    expect(log(), what).toHaveLength(what === 'start' ? 2 : 1)
    // From then on it is closed again as ever.
    expect(await isClosedAfter(15), what).toBe(true)
  }
})

test('a stop does not wait for the containers of another task, whose start takes long', async () => {
  const { docker, services, task, log } = setup()
  docker.opens()
  await docker.wait(MINUTE)
  const [first, second] = [task('shop'), task('blog')]
  const { go, begun, hangs } = held()
  const start = docker.start.bind(docker)
  docker.start = async (id) => {
    await hangs()
    await start(id)
  }
  const one = services.bringUp(first.need())
  await begun
  const two = services.bringUp(second.need())
  await docker.wait(1)
  second.stop.abort()
  expect(await atOnce(two)).toMatchObject({ ok: false, text: STOPPED })
  go()
  expect((await one).ok).toBe(true)
  for (let n = 0; n < 20; n++) await docker.wait(1)
  // The other one gets all of its own, and the task that was stopped nothing.
  expect(docker.done).toEqual(['start shop-postgres', 'start shop-mail'])
  expect(second.told).toEqual([])
  expect(log()).toEqual([expect.objectContaining({ workspaceId: first.workspaceId })])
})

test('after a restart of Vecdo it goes on waiting for the app that it had opened, and opens it no second time', async () => {
  const { docker, services, task, make, log } = setup()
  docker.readyAfterMs = 2 * MINUTE
  const { need } = task('shop')
  docker.after(MINUTE, () => services.end())
  expect((await services.bringUp(need())).text).toBe('Vecdo stopped while it waited for Docker.')
  const { ok } = await make().bringUp(need())
  expect(ok).toBe(true)
  expect(docker.done).toEqual(['open', 'start shop-postgres', 'start shop-mail'])
  expect(log().map(({ title }) => title)).toEqual(['Open Docker Desktop?', 'Start shop-postgres and shop-mail?'])
})

test('an app that does not open is not tried again at once', async () => {
  const { docker, services, task, make } = setup()
  docker.refuses = 'The system says: Its executable is missing. Open it yourself'
  const { need } = task('shop')
  expect(await services.bringUp(need())).toEqual({
    ...{ ok: false, up: null, short: 'Docker Desktop did not open' },
    text: `Docker Desktop did not open. ${docker.refuses}. Once Docker is ready, Vecdo goes on with the next check or task that needs it.`,
  })
  for (const each of [services, make()]) {
    expect((await each.bringUp(need())).text).toMatch(
      /^Docker Desktop did not open a moment ago\. Vecdo does not try it again before \d\d?:\d\d [AP]M, or until you open it yourself/,
    )
  }
  expect(docker.done).toEqual(['open'])
  docker.refuses = null
  await docker.wait(SERVICE_TIMES.againMs + MINUTE)
  expect((await services.bringUp(need())).ok).toBe(true)
})

test('an app that closes again before Docker is ready, like when nobody accepts its terms, stays closed', async () => {
  const { docker, services, task } = setup()
  docker.readyAfterMs = Number.POSITIVE_INFINITY
  docker.after(30_000, () => docker.closes())
  const { need } = task('shop')
  expect((await services.bringUp(need())).text).toMatch(
    /^Docker Desktop closed again before Docker was ready\. It stays closed until \d\d?:\d\d [AP]M, or until you open it/,
  )
  expect((await services.bringUp(need())).ok).toBe(false)
  expect(docker.done).toEqual(['open'])
})

test('an app whose program never shows did not open, is not waited for long, and nobody has closed it', async () => {
  const { docker, services, task } = setup()
  docker.opens = () => {}
  const { need } = task('shop')
  const from = docker.now
  expect(await services.bringUp(need())).toMatchObject({
    ...{ ok: false, short: 'Docker Desktop did not open' },
    text: 'Docker Desktop did not open. Nothing of it runs after 1 minute. Open it yourself. Once Docker is ready, Vecdo goes on with the next check or task that needs it.',
  })
  expect(docker.now - from).toBeLessThan(2 * MINUTE)
  // It is tried again after a while, and not only after the hours that one gets which the user closed.
  expect((await services.bringUp(need())).text).toContain('did not open a moment ago')
  await docker.wait(SERVICE_TIMES.againMs + MINUTE)
  await services.bringUp(need())
  expect(docker.done).toEqual(['open', 'open'])
})

test('on a busy computer the program of an app may take its time to show', async () => {
  const { docker, services, task } = setup()
  const opens = docker.opens.bind(docker)
  docker.opens = () => docker.after(45_000, opens)
  expect((await services.bringUp(task('shop').need())).ok).toBe(true)
  expect(docker.done).toEqual(['open', 'start shop-postgres', 'start shop-mail'])
})

test('one that opens although the system did not say so in time is waited for, and never closed again', async () => {
  const { docker, store, services, task, isClosedAfter } = setup()
  store.changeSettings({ docker: { closes: true } } as never)
  docker.open = async () => {
    docker.done.push('open')
    docker.opens()
    throw new Error('The system did not say why. Open it yourself')
  }
  const { need, ends, told } = task('shop')
  expect((await services.bringUp(need())).ok).toBe(true)
  expect(told).toEqual(['Vecdo started shop-postgres and shop-mail.'])
  ends()
  // Nobody can tell whether it was Vecdo that opened it.
  expect(await isClosedAfter(30)).toBe(false)
})

test('it opens no Docker that is not installed or not on its list', async () => {
  const { docker, services, task } = setup()
  const { need } = task('shop')
  docker.app = 'none'
  expect((await services.bringUp(need())).text).toBe('Docker is not installed on this computer. Only you install it.')
  docker.app = 'other'
  expect((await services.bringUp(need())).text).toContain('never a Docker of another computer')
  expect(docker.done).toEqual([])
})

test('a container that ends again or does not answer is said, after a while at most', async () => {
  const { docker, services, task } = setup()
  docker.breaks['shop-postgres'] = 3
  docker.answersAfterMs['shop-mail'] = Number.POSITIVE_INFINITY
  const from = docker.now
  const { ok, text } = await services.bringUp(task('shop').need())
  expect(ok).toBe(false)
  expect(text).toContain('shop-postgres ended again with the code 3.')
  expect(text).toContain('shop-mail runs and does not answer yet.')
  expect(docker.now - from).toBeLessThan(4 * MINUTE)
  // Each was started once.
  expect(docker.done).toEqual(['open', 'start shop-postgres', 'start shop-mail'])
})

test('for the port that a check needs it does not matter that another container is not well', async () => {
  const { docker, services, task } = setup()
  docker.answersAfterMs['shop-mail'] = Number.POSITIVE_INFINITY
  expect((await services.bringUp(task('shop').need({ ports: [55432] }))).ok).toBe(true)
})

test('of several ports it says which ones are there, and why the others are not', async () => {
  const redis = container('shop-redis', { ports: [56379] })
  const docker = new PretendDocker([postgres(), redis, blog({ ports: [56379] })])
  docker.byItself = ['blog-db']
  const { services, task } = setup(docker)
  const { need } = task('shop')
  expect(await services.bringUp(need({ ports: [55432, 56379] }))).toEqual({
    ...{ ok: false, up: [55432], short: 'Port 56379 is taken by the container blog-db' },
    text: 'Of this project run now: shop-postgres (localhost:55432). Vecdo started shop-postgres. Port 56379 is taken by the container blog-db. That one is not of this project, so shop-redis was not started.',
  })
  // One that has no container yet is said by its port, which nothing else tells then.
  const alone = setup(new PretendDocker([postgres()]))
  expect(await alone.services.bringUp(alone.task('shop').need({ ports: [55432, 9000, 9001] }))).toEqual({
    ...{ ok: false, up: [55432], short: 'This project has no container with port 9000 and 9001' },
    text: 'Of this project run now: shop-postgres (localhost:55432). Vecdo started shop-postgres. This project has no container with port 9000 and 9001. Vecdo starts only those that are there already, and makes none.',
  })
})

test('a service with a second port that somebody else has is there, and none that is missing', async () => {
  const minio = container('shop-minio', { ports: [9000, 9001] })
  const { docker, services, task } = setup(new PretendDocker([postgres(), minio, blog({ ports: [9001] })]))
  docker.byItself = ['blog-db']
  docker.opens()
  await docker.wait(MINUTE)
  const shop = task('shop')
  // No file names its port, and the check that looks for it does not fail by the code.
  expect(await services.lacking(failed(shop, 'connect ECONNREFUSED 127.0.0.1:9000'))).toEqual({
    text: 'shop-minio on port 9000, where nobody answers',
    ...{ ports: [9000], helps: true, back: false },
  })
  const { ok, text } = await services.bringUp(shop.need({ ports: [9000] }))
  expect(ok).toBe(false)
  expect(text).toContain('Port 9001 is taken by the container blog-db')
  expect(text).not.toContain('no container')
})

test('a port behind which nobody ever answers holds up neither the wait nor the other ports of its container', async () => {
  // Like the one for monitoring of a NATS that has it turned off.
  const nats = container('shop-nats', { ports: [54222, 58222] })
  const { docker, services, task } = setup(new PretendDocker([nats]))
  docker.unused.add(58222)
  docker.opens()
  await docker.wait(MINUTE)
  const { need } = task('shop')
  const from = docker.now
  const again = (more: Partial<Need> = {}) => {
    docker.of('shop-nats').status = 'exited'
    return services.bringUp(need(more))
  }
  expect(await again({ ports: [54222] })).toMatchObject({ ok: true, up: [54222] })
  // Also where a check only may need them, and where all of the project is asked for.
  expect(await again({ ports: [54222, 58222], guessed: [54222, 58222] })).toMatchObject({ up: [54222] })
  expect(await again()).toMatchObject({ ok: true })
  expect(docker.now - from).toBeLessThan(MINUTE)
  // Where one check names it, that one is waited for, and the other port is there all the same.
  expect(await again({ ports: [54222, 58222], guessed: [54222] })).toEqual({
    ...{ ok: false, up: [54222], short: 'shop-nats runs and does not answer on port 58222 yet' },
    text: 'Vecdo started shop-nats. shop-nats runs and does not answer on port 58222 yet.',
  })
  expect(docker.now - from).toBeLessThan(4 * MINUTE)
})

test('a healthy container on whose port nobody answers does not count as there for that port', async () => {
  const nats = container('shop-nats', { ports: [54222, 58222], health: 'healthy' })
  const { docker, services, task } = setup(new PretendDocker([nats]))
  docker.unused.add(58222)
  const { up, text } = await services.bringUp(task('shop').need({ ports: [58222] }))
  expect(up).toEqual([])
  expect(text).toContain('shop-nats runs and does not answer on port 58222 yet.')
})

/** Docker, which is ready, does not say its containers so many times, like on a computer that is very busy. */
const silent = (docker: PretendDocker, times: number) => {
  const containers = docker.containers.bind(docker)
  let left = times
  docker.containers = async () => (left-- > 0 ? null : containers())
}

test('when Docker does not say its containers for a moment, Vecdo looks once more before it judges', async () => {
  const { docker, services, task } = setup()
  docker.opens()
  await docker.wait(MINUTE)
  const shop = task('shop')
  silent(docker, 1)
  // No file of the project names the port, so only the container tells that the code is right.
  expect(await services.lacking(failed(shop, REFUSED))).toMatchObject({ ports: [55432], helps: true })
  silent(docker, 1)
  expect(await services.bringUp(shop.need({ ports: [55432] }))).toMatchObject({ ok: true, up: [55432] })
  expect(docker.done).toEqual(['start shop-postgres', 'start shop-mail'])
})

test('when Docker never says its containers, nothing starts and nobody waits for ever', async () => {
  const { docker, services, task } = setup()
  docker.opens()
  await docker.wait(MINUTE)
  silent(docker, Number.POSITIVE_INFINITY)
  const from = docker.now
  expect(await services.bringUp(task('shop').need({ ports: [55432] }))).toEqual({
    ...{ ok: false, up: [], short: 'Docker did not say which containers there are' },
    text: 'Docker did not say which containers there are.',
  })
  expect(docker.now - from).toBeLessThan(MINUTE)
  expect(docker.done).toEqual([])
})

test('one that says nothing of its health gets a moment after its port answers', async () => {
  const { docker, services, task } = setup()
  docker.opens()
  await docker.wait(MINUTE)
  const from = docker.now
  await services.bringUp(task('shop').need())
  expect(docker.now - from).toBeGreaterThan(SERVICE_TIMES.settleMs)
  // One that says it waits only for that.
  const second = setup(new PretendDocker([postgres()]))
  second.docker.opens()
  await second.docker.wait(MINUTE)
  const began = second.docker.now
  await second.services.bringUp(second.task('shop').need())
  expect(second.docker.now - began).toBeLessThan(SERVICE_TIMES.settleMs)
})

test('where only Docker is needed, no container starts', async () => {
  const { docker, services, task } = setup()
  expect(await services.bringUp(task('shop').need({ onlyDocker: true }))).toEqual({
    ...{ ok: true, up: [], short: '' },
    text: 'Docker is ready.',
  })
  expect(docker.done).toEqual(['open'])
})

test.each<[what: string, before: (docker: PretendDocker) => unknown]>([
  [
    'free memory',
    (docker) => {
      docker.short = 'memory'
      docker.after(8 * HOUR + MINUTE, () => {
        docker.short = 'free'
      })
    },
  ],
  ['Docker', (docker) => (docker.readyAfterMs = 8 * HOUR + MINUTE)],
  [
    'a container',
    async (docker) => {
      docker.opens()
      await docker.wait(MINUTE)
      docker.answersAfterMs['shop-postgres'] = 8 * HOUR + MINUTE
    },
  ],
])('a computer that sleeps for hours takes nothing from the time in which Vecdo waits for %s', async (_, before) => {
  const { docker, services, task } = setup()
  await before(docker)
  // The lid is closed right after it began, and the rest takes a minute once it is open again.
  docker.after(5_000, () => {
    docker.now += 8 * HOUR
  })
  const { need, told } = task('shop')
  expect(await services.bringUp(need())).toMatchObject({ ok: true })
  expect(told.filter((one) => one.startsWith('YOU'))).toEqual([])
})

test('what Vecdo opened stays open unless the user wants it closed again', async () => {
  const { services, task, isClosedAfter } = setup()
  const { need, ends } = task('shop')
  await services.bringUp(need())
  ends()
  expect(await isClosedAfter(5 * 60)).toBe(false)
})

test('it closes what it opened once the work is over and nobody uses it, and writes that down', async () => {
  const { docker, services, task, store, log, make, isClosedAfter } = setup()
  store.changeSettings({ docker: { closes: true } } as never)
  // Docker itself starts some with it, which nobody asked for.
  docker.byItself = ['blog-db']
  const { need, ends, workspaceId } = task('shop')
  await services.bringUp(need())
  // A turn that used it still works.
  expect(await isClosedAfter(60)).toBe(false)
  ends()
  await services.bringUp(need())
  expect(await isClosedAfter(10)).toBe(false)
  // Also a Vecdo that started again meanwhile knows that it was not the user, and looks for as long itself first.
  const again = make()
  expect(await isClosedAfter(10, again)).toBe(false)
  expect(await isClosedAfter(1, again)).toBe(true)
  expect(log().at(-1)).toMatchObject({ title: 'Close Docker Desktop?', by: 'settings', workspaceId })
  // That was Vecdo, not the user: the next work opens it.
  expect((await services.bringUp(need())).ok).toBe(true)
  expect(docker.done.filter((one) => one === 'open')).toHaveLength(2)
})

test('it never closes what somebody uses, nor what the user opened', async () => {
  const closing = async (before: (docker: PretendDocker) => unknown, byUser = false) => {
    const { docker, services, task, store, isClosedAfter } = setup()
    store.changeSettings({ docker: { closes: true } } as never)
    if (byUser) {
      docker.opens()
      await docker.wait(MINUTE)
    }
    const { need, ends } = task('shop')
    await services.bringUp(need())
    ends()
    await before(docker)
    return isClosedAfter(60)
  }
  expect(await closing(() => {})).toBe(true)
  expect(await closing(() => {}, true)).toBe(false)
  // Somebody started another container in it.
  expect(await closing((docker) => (docker.of('blog-db').status = 'running'))).toBe(false)
  // A program is connected to the database, or nobody can tell whether one is.
  expect(await closing((docker) => docker.connected.add(55432))).toBe(false)
  expect(await closing((docker) => (docker.used = async () => null))).toBe(false)
  expect(await closing((docker) => (docker.containers = async () => null))).toBe(false)
  // The user closed it and opened it again, so it is theirs.
  expect(
    await closing(async (docker) => {
      docker.closes()
      docker.opens()
      await docker.wait(MINUTE)
    }),
  ).toBe(false)
})

test('what somebody used a moment ago stays open for the whole time again, not only while they are connected', async () => {
  const { docker, services, task, store, isClosedAfter } = setup()
  store.changeSettings({ docker: { closes: true } } as never)
  const { need, ends } = task('shop')
  await services.bringUp(need())
  ends()
  expect(await isClosedAfter(8)).toBe(false)
  // The user looks into the database for a moment, a few minutes after the work.
  docker.connected.add(55432)
  expect(await isClosedAfter(1)).toBe(false)
  docker.connected.clear()
  expect(await isClosedAfter(8)).toBe(false)
  // Then they run something else in it, which ends by itself.
  docker.of('blog-db').status = 'running'
  expect(await isClosedAfter(1)).toBe(false)
  docker.of('blog-db').status = 'exited'
  expect(await isClosedAfter(10)).toBe(false)
  expect(await isClosedAfter(1)).toBe(true)
})

test('what Vecdo did not see itself counts for nothing, like while this was turned off or the computer slept', async () => {
  const { docker, services, task, store, isClosedAfter } = setup()
  const turns = (closes: boolean) => store.changeSettings({ docker: { closes } } as never)
  turns(true)
  const { need, ends } = task('shop')
  await services.bringUp(need())
  ends()
  expect(await isClosedAfter(9)).toBe(false)
  // The user turns it off, works with the database, and turns it on again right after that.
  turns(false)
  docker.connected.add(55432)
  expect(await isClosedAfter(2)).toBe(false)
  docker.connected.clear()
  turns(true)
  expect(await isClosedAfter(10)).toBe(false)
  // The computer sleeps, and whoever wakes it may have come back to it.
  await docker.wait(8 * HOUR)
  expect(await isClosedAfter(10)).toBe(false)
  // Its clock is put right, back or forward.
  docker.now -= HOUR
  expect(await isClosedAfter(10)).toBe(false)
  docker.now += HOUR
  expect(await isClosedAfter(10)).toBe(false)
  // For a while nobody can tell what its program is.
  const { program } = docker
  docker.program = async () => null
  expect(await isClosedAfter(5)).toBe(false)
  docker.program = program
  expect(await isClosedAfter(10)).toBe(false)
  // A look that comes later than usual, like on a busy computer, is none of these.
  await docker.wait(MINUTE)
  expect(await isClosedAfter(1)).toBe(true)
})

test('after a restart of the computer the app is not the one that Vecdo opened, also when it has the same number', async () => {
  const { docker, services, task, store, isClosedAfter } = setup()
  store.changeSettings({ docker: { closes: true } } as never)
  const { need, ends } = task('shop')
  await services.bringUp(need())
  ends()
  // Like one that the system starts at each sign-in, which often gets the number that it had before.
  const program = await docker.program()
  docker.closes()
  docker.startedUp = docker.now + MINUTE
  await docker.wait(2 * MINUTE)
  docker.opens()
  docker.program = async () => program
  expect(await isClosedAfter(60)).toBe(false)
})

test('it stays open for every task that works with what runs in it, also for one that never had to ask', async () => {
  const { docker, services, task, store, inDocker, isClosedAfter } = setup()
  store.changeSettings({ docker: { closes: true } } as never)
  docker.byItself = ['blog-db']
  const { need, ends } = task('shop')
  await services.bringUp(need())
  ends()
  // The database runs already, so this one found it there.
  const second = task('shop')
  expect(await isClosedAfter(60)).toBe(false)
  second.ends()
  const blog = task('blog')
  expect(await isClosedAfter(60)).toBe(false)
  blog.ends()
  const builds = task('site')
  inDocker.add(builds.workspaceId)
  expect(await isClosedAfter(60)).toBe(false)
  // One that has nothing in it and does not use it is not asked for it.
  inDocker.clear()
  expect(await isClosedAfter(10)).toBe(false)
  expect(await isClosedAfter(1)).toBe(true)
})

test('a container that the user started stays theirs when Docker starts again in the same app', async () => {
  const { docker, services, task, store, isClosedAfter } = setup()
  store.changeSettings({ docker: { closes: true } } as never)
  const { need, ends } = task('shop')
  await services.bringUp(need())
  docker.of('blog-db').status = 'running'
  // Like with new settings of the app: for a minute more it is not ready.
  docker.readyAfterMs = 2 * MINUTE
  expect((await docker.look()).is).toBe('starting')
  expect((await services.bringUp(need())).ok).toBe(true)
  ends()
  expect(await isClosedAfter(60)).toBe(false)
})

test('whoever needs it while it closes waits for that and gets it opened again', async () => {
  const { docker, services, task, store, isClosedAfter } = setup()
  store.changeSettings({ docker: { closes: true } } as never)
  const { need, ends } = task('shop')
  await services.bringUp(need())
  ends()
  expect(await isClosedAfter(10)).toBe(false)
  await docker.wait(MINUTE)
  let closed = () => {}
  docker.close = async () => {
    docker.done.push('close')
    await new Promise<void>((done) => {
      closed = done
    })
    docker.closes()
  }
  const closing = services.lookAfter()
  while (!docker.done.includes('close')) await docker.wait(1)
  const again = services.bringUp(need())
  // A stop ends that wait at once, and nothing opens for it later.
  const stopped = task('blog')
  const never = services.bringUp(stopped.need())
  await docker.wait(1)
  stopped.stop.abort()
  expect(await atOnce(never)).toMatchObject({ ok: false, text: STOPPED })
  closed()
  await closing
  expect((await again).ok).toBe(true)
  for (let n = 0; n < 20; n++) await docker.wait(1)
  expect(docker.done.filter((one) => one === 'open')).toHaveLength(2)
  expect(docker.done).not.toContain('start blog-db')
  expect(stopped.told).toEqual([])
})

test('nothing opens for a task that was stopped while Vecdo closed Docker', async () => {
  const { docker, services, task, store, isClosedAfter } = setup()
  store.changeSettings({ docker: { closes: true } } as never)
  const { need, ends } = task('shop')
  await services.bringUp(need())
  ends()
  expect(await isClosedAfter(10)).toBe(false)
  await docker.wait(MINUTE)
  const { go, begun, hangs } = held()
  const close = docker.close.bind(docker)
  docker.close = async () => {
    await hangs()
    await close()
  }
  const closing = services.lookAfter()
  await begun
  const { need: other, stop } = task('blog')
  const never = services.bringUp(other())
  await docker.wait(1)
  stop.abort()
  expect(await atOnce(never)).toMatchObject({ ok: false, text: STOPPED })
  go()
  await closing
  for (let n = 0; n < 20; n++) await docker.wait(1)
  expect(docker.done).toEqual(['open', 'start shop-postgres', 'start shop-mail', 'close'])
})

/** What a check printed, for `lacking`. */
const failed = (of: { projectId: string; workspaceId: string }, output: string, closed = false) => {
  const unreached = new Unreached()
  unreached.add(output)
  return { project: of.projectId, task: of.workspaceId, unreached, output, seconds: 10, closed }
}
const REFUSED = 'Error: connect ECONNREFUSED 127.0.0.1:55432'

test('a check that could not reach a service of the project lacks that service, open or closed', async () => {
  const { docker, services, task, files } = setup()
  const shop = task('shop')
  // With Docker closed only the files say which ports the project gives to its services.
  expect(await services.lacking(failed(shop, REFUSED))).toBeNull()
  files.set(shop.projectId, { ports: [55432], compose: true })
  expect(await services.lacking(failed(shop, REFUSED))).toEqual({
    text: 'a service of the project on port 55432, where nobody answers, and Docker is closed',
    ...{ ports: [55432], helps: true, back: false },
  })
  files.clear()
  docker.opens()
  await docker.wait(MINUTE)
  expect(await services.lacking(failed(shop, REFUSED))).toMatchObject({
    text: 'shop-postgres on port 55432, where nobody answers',
    ports: [55432],
  })
})

test('a stop also ends the look for what a check lacks at once, with a Docker that hangs', async () => {
  const { docker, services, task, files } = setup()
  const shop = task('shop')
  files.set(shop.projectId, { ports: [55432], compose: true })
  const { go, begun, hangs } = held()
  const look = docker.look.bind(docker)
  docker.look = async () => {
    await hangs()
    return look()
  }
  const lack = services.lacking(failed(shop, REFUSED), shop.stop.signal)
  await begun
  shop.stop.abort()
  expect(await atOnce(lack)).toBeNull()
  expect(await atOnce(services.lacking(failed(shop, REFUSED), shop.stop.signal))).toBeNull()
  go()
})

test('what a check lacks says how Docker is, and calls none closed that is not', async () => {
  const { docker, services, task, files } = setup()
  const shop = task('shop')
  files.set(shop.projectId, { ports: [55432], compose: true })
  const lacks = async (output: string) => (await services.lacking(failed(shop, output)))?.text
  const [port, itself] = [REFUSED, 'Cannot connect to the Docker daemon']
  expect(await lacks(port)).toMatch(/, where nobody answers, and Docker is closed$/)
  expect(await lacks(itself)).toBe('Docker, which is closed')
  docker.app = 'other'
  expect(await lacks(port)).toMatch(/, where nobody answers, and Docker does not answer$/)
  expect(await lacks(itself)).toBe('Docker, which does not answer')
  docker.app = 'none'
  expect(await lacks(port)).toMatch(/, where nobody answers, and Docker is not installed$/)
  expect(await lacks(itself)).toBe('Docker, which is not installed')
  docker.opens()
  expect(await lacks(port)).toMatch(/, where nobody answers, and Docker is not ready yet$/)
  expect(await lacks(itself)).toBe('Docker, which is not ready yet')
})

test('for a database that runs without Docker, by the files of the project, none is opened', async () => {
  const { docker, services, task, files, inDocker } = setup()
  const shop = task('shop')
  files.set(shop.projectId, { ports: [55432], compose: false })
  const missing = { text: 'a service of the project on port 55432, where nobody answers', ports: [55432], back: false }
  expect(await services.lacking(failed(shop, REFUSED))).toEqual({ ...missing, helps: false })
  // But where the task made something in Docker itself, that may be what is missing.
  inDocker.add(shop.workspaceId)
  expect(await services.lacking(failed(shop, REFUSED))).toMatchObject({ helps: true })
  inDocker.clear()
  // Or where Docker, which is open, has a container for it.
  docker.opens()
  await docker.wait(MINUTE)
  expect(await services.lacking(failed(shop, REFUSED))).toMatchObject({ helps: true })
})

test('words of a check never make a failure of the code a missing service', async () => {
  const { docker, services, task, files } = setup()
  const shop = task('shop')
  files.set(shop.projectId, { ports: [55432], compose: true })
  docker.opens()
  await docker.wait(MINUTE)
  const lacks = (text: string) => services.lacking(failed(shop, text))
  expect(await lacks('AssertionError: expected 1 to be 2')).toBeNull()
  // A server of the code that did not start, and the port of another project.
  expect(await lacks('connect ECONNREFUSED 127.0.0.1:3000')).toBeNull()
  expect(await lacks('connect ECONNREFUSED 127.0.0.1:5433')).toBeNull()
  // Something that is no container of this project answers there: the code talks to it in a wrong way.
  docker.outside.add(55432)
  expect(await lacks(REFUSED)).toBeNull()
})

test('the server of the code that did not start is no missing service, also where the project has it in Docker', async () => {
  const web = container('shop-web', { ports: [3000] })
  const { docker, services, task, files } = setup(new PretendDocker([postgres(), web]))
  const shop = task('shop')
  const ofWeb = failed(shop, 'connect ECONNREFUSED 127.0.0.1:3000')
  files.set(shop.projectId, { ports: [55432], compose: true, code: ['shop-web'] })
  expect(await services.lacking(ofWeb)).toBeNull()
  docker.opens()
  await docker.wait(MINUTE)
  expect(await services.lacking(ofWeb)).toBeNull()
  // Not even where the old one runs by now, which would let the check pass with whatever the task wrote.
  docker.of('shop-web').status = 'running'
  await docker.wait(MINUTE)
  expect(await services.lacking(ofWeb)).toBeNull()
  // The database beside it is missing as ever.
  const both = failed(shop, `connect ECONNREFUSED 127.0.0.1:3000\n${REFUSED}`)
  expect(await services.lacking(both)).toMatchObject({ ports: [55432], helps: true })
})

test('a service that came back meanwhile only needs the check to run once more', async () => {
  const { docker, services, task } = setup()
  docker.opens()
  docker.of('shop-postgres').status = 'running'
  await docker.wait(MINUTE)
  expect(await services.lacking(failed(task('shop'), REFUSED))).toEqual({
    text: 'shop-postgres on port 55432',
    ...{ ports: [55432], helps: true, back: true },
  })
})

test('a service that answers and says itself that it still starts is waited for before the check runs again', async () => {
  const { docker, services, task } = setup()
  docker.opens()
  await docker.wait(MINUTE)
  docker.healthyAfterMs['shop-postgres'] = 30_000
  const shop = task('shop')
  // Like the one of another task that began a moment before.
  await docker.start('shop-postgres')
  await docker.wait(5_000)
  const lack = await services.lacking(failed(shop, REFUSED))
  expect(lack).toEqual({
    text: 'shop-postgres on port 55432, which is still starting',
    ...{ ports: [55432], helps: true, back: false },
  })
  expect(await services.bringUp(shop.need({ ports: [55432] }))).toMatchObject({ ok: true, up: [55432] })
  expect(docker.of('shop-postgres').health).toBe('healthy')
  expect(await services.lacking(failed(shop, REFUSED))).toMatchObject({ back: true })
  // One that never says that it is ready is not there, though its port answers.
  docker.of('shop-postgres').status = 'exited'
  docker.healthyAfterMs['shop-postgres'] = Number.POSITIVE_INFINITY
  const { ok, up, text } = await services.bringUp(shop.need({ ports: [55432] }))
  expect({ ok, up }).toEqual({ ok: false, up: [] })
  expect(text).toContain('shop-postgres runs and is not ready yet.')
})

test('what has no port that answers is there once it runs, or once it says itself that it is healthy', async () => {
  // Like what a service needs behind it, and one with a port only for looking into it.
  const [keeper, tool] = [container('shop-keeper'), container('shop-tool', { ports: [59229], health: 'healthy' })]
  const kafka = container('shop-kafka', { ports: [59092], needs: ['shop-keeper'] })
  const { docker, services, task } = setup(new PretendDocker([keeper, kafka, tool]))
  docker.unused.add(59229)
  docker.opens()
  await docker.wait(MINUTE)
  const from = docker.now
  const { need } = task('shop')
  expect((await services.bringUp(need())).ok).toBe(true)
  expect(docker.done).toEqual(['start shop-keeper', 'start shop-kafka', 'start shop-tool'])
  expect(docker.now - from).toBeLessThan(MINUTE)
  // And one without a port that has a check of its own once that says so.
  Object.assign(docker.of('shop-keeper'), { status: 'exited', health: 'unhealthy' })
  docker.of('shop-kafka').status = 'exited'
  docker.healthyAfterMs['shop-keeper'] = 30_000
  expect((await services.bringUp(need())).ok).toBe(true)
  expect(docker.of('shop-keeper').health).toBe('healthy')
})

/** What Jest 29 shows of a database at `localhost` that is not there: neither that it was refused nor where. */
const VAGUE = '  ● the orders › are listed\n\n    AggregateError:\n'

test('a check that does not say what it could not reach may lack what is stopped of its project', async () => {
  const { docker, services, task, files, store } = setup()
  const shop = task('shop')
  const lacks = (more = '') => services.lacking(failed(shop, VAGUE + more))
  const guess = { helps: true, back: false, guessed: true }
  // Nothing says that the project has a service.
  expect(await lacks()).toBeNull()
  files.set(shop.projectId, { ports: [55432, 51025], compose: true })
  expect(await lacks()).toEqual({
    text: 'one of the services of the project, of which none answers, and Docker is closed',
    ...{ ports: [55432, 51025], ...guess },
  })
  // Its guard closes only Docker, not the port of the service.
  expect(await services.lacking(failed(shop, VAGUE, true))).toMatchObject(guess)
  // What it says itself comes first.
  expect((await lacks('Cannot connect to the Docker daemon'))?.text).toBe('Docker, which is closed')
  // One that names a port was refused there, like by a server of the code that did not start.
  expect(await lacks('connect ECONNREFUSED 127.0.0.1:3000')).toBeNull()
  // One of them answers, so they run without Docker.
  docker.outside.add(55432)
  expect(await lacks()).toBeNull()
  docker.outside.clear()
  docker.opens()
  expect((await lacks())?.text).toMatch(/, and Docker is not ready yet$/)
  // Once Docker is ready, it says what is stopped, and then nothing is missing any more.
  await docker.wait(MINUTE)
  docker.of('shop-mail').status = 'running'
  expect(await lacks()).toEqual({
    text: 'shop-postgres, where nobody answers',
    ...{ ports: [55432], ...guess },
  })
  // Another program has its place.
  docker.outside.add(55432)
  expect(await lacks()).toBeNull()
  docker.outside.clear()
  store.changeSettings({ docker: { opens: false } } as never)
  expect(await lacks()).toBeNull()
  store.changeSettings({ docker: { opens: true } } as never)
  docker.of('shop-postgres').status = 'running'
  expect(await lacks()).toBeNull()
})

test('where Vecdo cannot bring up what such a check may lack, it fails by the code', async () => {
  const { docker, services, task, files, store } = setup()
  const shop = task('shop')
  const lacks = () => services.lacking(failed(shop, VAGUE))
  files.set(shop.projectId, { ports: [55432], compose: true })
  for (const app of ['none', 'other'] as const) {
    docker.app = app
    expect(await lacks()).toBeNull()
  }
  docker.app = 'closed'
  store.changeSettings({ docker: { opens: false } } as never)
  expect(await lacks()).toBeNull()
  store.changeSettings({ docker: { opens: true } } as never)
  // Its database runs without Docker, by its env file.
  files.set(shop.projectId, { ports: [55432], compose: false })
  expect(await lacks()).toBeNull()
})

test('what is not there and Vecdo may not start, or does not answer, such a check may lack too', async () => {
  const stack = container('shop-localstack', { ports: [54566], rights: 'a privileged container' })
  const rabbit = container('shop-rabbit', { ports: [55672, 55673] })
  const search = container('shop-search', { ports: [59200, 59300] })
  const others = blog({ ports: [55673] })
  const { docker, services, task } = setup(new PretendDocker([stack, rabbit, search, others]))
  docker.byItself = ['blog-db', 'shop-search']
  docker.answersAfterMs['shop-search'] = 2 * MINUTE
  docker.opens()
  await docker.wait(MINUTE)
  const shop = task('shop')
  const lacks = () => services.lacking(failed(shop, VAGUE))
  const guess = { helps: true, back: false, guessed: true }
  // Of the second only the port counts on which nobody answers: another project has the other one.
  expect(await lacks()).toEqual({
    text: 'shop-rabbit or shop-localstack or shop-search, where nobody answers',
    ...{ ports: [55672, 54566, 59200, 59300], ...guess },
  })
  const ports = [55672, 54566, 59200, 59300]
  const { up, text } = await services.bringUp(shop.need({ ports, guessed: ports }))
  expect(up).toEqual([59200, 59300])
  expect(text).toContain('Only you start shop-localstack. Vecdo does not, because it is a privileged container.')
  expect(text).toContain('Port 55673 is taken by the container blog-db')
  expect(docker.done).toEqual([])
  // What answers on one of its ports is there.
  docker.unused.add(59300)
  expect(await lacks()).toMatchObject({ ports: [55672, 54566] })
})

test('what had only just started may not have been ready while such a check ran', async () => {
  const { docker, services, task } = setup()
  docker.byItself = ['shop-postgres', 'shop-mail']
  docker.opens()
  await docker.wait(3 * MINUTE)
  const shop = task('shop')
  const lacks = (seconds: number) => services.lacking({ ...failed(shop, VAGUE), seconds })
  const late = {
    text: 'shop-postgres and shop-mail, which may not have been ready while it ran',
    ...{ ports: [55432, 51025], helps: true, back: true, guessed: true },
  }
  // It began before Docker was there, like when another task had it opened, or soon after.
  expect(await lacks(200)).toEqual(late)
  expect(await lacks(90)).toEqual(late)
  expect(await lacks(30)).toBeNull()
  // However long Docker takes to say it, on a computer that is busy.
  const containers = docker.containers.bind(docker)
  docker.containers = async () => {
    docker.now += 40_000
    return containers()
  }
  expect(await lacks(90)).toEqual(late)
  docker.containers = containers
  // But one that says it itself found a database that had only begun to start.
  await docker.wait(HOUR)
  const starting = 'FATAL:  the database system is starting up'
  expect(await services.lacking(failed(shop, starting))).toMatchObject({ ports: [55432, 51025], back: true })
  expect(await lacks(90)).toBeNull()
  // One that says itself that it is not ready is waited for.
  docker.of('shop-postgres').status = 'exited'
  docker.healthyAfterMs['shop-postgres'] = 30_000
  await docker.start('shop-postgres')
  await docker.wait(5_000)
  expect(await lacks(10)).toEqual({
    ...late,
    text: 'shop-postgres, which may not have been ready while it ran',
    ports: [55432],
    back: false,
  })
})

test('a check that needs Docker itself gets it opened, but not where its guard keeps it closed', async () => {
  const { docker, services, task } = setup()
  const shop = task('shop')
  const gone = 'Cannot connect to the Docker daemon at unix:///x/docker.sock. Is the docker daemon running?'
  expect(await services.lacking(failed(shop, gone))).toMatchObject({ text: 'Docker, which is closed', helps: true })
  const itself = { text: 'Docker itself, which stays closed for the checks of this task', helps: false }
  expect(await services.lacking(failed(shop, gone, true))).toMatchObject(itself)
  docker.opens()
  await docker.wait(MINUTE)
  // Somebody opened it while the check ran, like for another task: it only has to run once more.
  expect(await services.lacking(failed(shop, gone))).toEqual({
    text: 'Docker, which was not ready while it ran',
    ...{ ports: [], helps: true, back: true },
  })
  const refused = 'permission denied while trying to connect to the docker API at unix:///x/docker.sock'
  expect(await services.lacking(failed(shop, refused))).toBeNull()
  expect(await services.lacking(failed(shop, refused, true))).toMatchObject(itself)
  // Said in passing, long before what failed: then the failure is something else.
  const { unreached, ...rest } = failed(shop, refused, true)
  expect(await services.lacking({ ...rest, unreached, output: 'AssertionError: expected 1 to be 2' })).toBeNull()
})
