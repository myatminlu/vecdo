import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import type { AgentEvent, ChatEvent } from '@vecdo/protocol'
import { expect, onTestFinished, test, vi } from 'vitest'
import type { AgentAdapter, TurnInput } from '../src/adapter.ts'
import { echoAdapter } from '../src/adapters/echo.ts'
import { startEngine } from '../src/engine.ts'
import type { ServiceContainer } from '../src/project-containers.ts'
import { TOOLS } from '../src/task-tools.ts'
import {
  addAccount,
  collect,
  connect,
  ended,
  memorySecrets,
  temporaryFolder,
  temporaryRepository,
  textOf,
} from './helpers.ts'
import { container, PretendDocker } from './pretend-docker.ts'

// The tool `open_docker` of the agent of a task, as the owner asked on 2026-12-29: it says that its work needs Docker or a
// service of its project, and Vecdo opens and starts that itself. The Docker is a made up one.

/** What an agent does in a turn: a line for the echo agent, or something that happens meanwhile. */
type Step = string | (() => void)
const opens = (args: object = { why: 'The tests need the database' }) => `tool open_docker ${JSON.stringify(args)}`
const NEEDS = 'Run the tests'

/** An engine with the project `shop`, whose database is stopped in a Docker that is closed. */
async function setup({
  containers = (folder: string) => [container('shop-postgres', { ports: [55_432], folder })],
  wait = undefined as ((ms: number) => Promise<unknown>) | undefined,
}: {
  containers?: (folder: string) => ServiceContainer[]
  wait?: ((ms: number) => Promise<unknown>) | undefined
} = {}) {
  const echo = echoAdapter({ delayMs: 0 })
  /** What the agent does, by the words that the user wrote to it. */
  const plan = new Map<string, Step[]>()
  const inputs: TurnInput[] = []
  const agent: AgentAdapter = {
    ...echo,
    run(input) {
      inputs.push(input)
      const steps = [...plan].find(([words]) => input.text.endsWith(words))?.[1] ?? ['Nothing to do']
      let stop = () => {}
      let isOver = false
      const events = async function* (): AsyncGenerator<AgentEvent> {
        for (const step of steps) {
          if (isOver) return
          if (typeof step !== 'string') {
            step()
            continue
          }
          const run = echo.run({ ...input, text: step })
          stop = run.stop
          for await (const event of run.events) if (event.type !== 'turn.finished') yield event
        }
        if (!isOver) yield { type: 'turn.finished' }
      }
      return {
        events: events(),
        stop() {
          isOver = true
          stop()
        },
      }
    },
  }
  const repository = temporaryRepository()
  const docker = new PretendDocker(containers(join(repository, 'infra')))
  const engine = await startEngine(
    join(temporaryFolder(), 'data'),
    { claude: agent, echo: agent, codex: agent, antigravity: agent },
    {
      ...{ guard: (command: string[]) => command, secrets: memorySecrets(), docker: null },
      services: { hands: docker, now: () => docker.now, wait: wait ?? docker.wait },
    },
  )
  onTestFinished(() => engine.close())
  const client = await connect(engine)
  const accountId = await addAccount(client, 'claude', 'Writer', temporaryFolder())
  /** A chat of the project, or one of This computer. */
  const chatOf = async (computer = false) => {
    const id = randomUUID()
    const project = await (computer
      ? client.request('project.computer', { id })
      : client.request('project.add', { id, path: repository }))
    const workspace = await client.request('workspace.create', {
      id: randomUUID(),
      projectId: project.id,
      name: 'Shop',
    })
    const chat = await client.request('chat.create', { id: randomUUID(), workspaceId: workspace.id, title: 'Shop' })
    const events = await collect(client, chat.id)
    let turns = 0
    const start = (text: string) =>
      client.request('turn.start', { id: randomUUID(), chatId: chat.id, accountId, model: 'm1', text })
    /** The user writes this, and the agent does these. What it said, and what Vecdo did. */
    const say = async (text: string, ...steps: Step[]) => {
      plan.set(text, steps)
      const from = events.length
      await start(text)
      await ended(events, ++turns)
      const now = events.slice(from)
      return { text: textOf(now), notices: noticesIn(now), shown: shownIn(now) }
    }
    return { project, workspace, chat, events, start, say }
  }
  return { client, docker, plan, inputs, chatOf }
}

const noticesIn = (events: ChatEvent[]) => events.flatMap(({ event }) => (event.type === 'notice' ? [event.text] : []))
/** What a client with icons shows of these: how far it is, and a few words. */
const shownIn = (events: ChatEvent[]) =>
  events.flatMap(({ event }) =>
    event.type === 'notice' && event.service ? [`${event.service.state}: ${event.service.line}`] : [],
  )

test('an agent that needs the database of its project gets it, and nobody is asked', async () => {
  const { client, docker, chatOf } = await setup()
  const { say, chat, project } = await chatOf()
  const { text, notices, shown } = await say(NEEDS, opens())
  expect(docker.done).toEqual(['open', 'start shop-postgres'])
  expect(text).toContain('Of this project run now: shop-postgres (localhost:55432).')
  expect(text).toContain('What your own commands may do with Docker stays as it was')
  const why = 'the agent of this task needs it: "The tests need the database"'
  expect(notices).toEqual([
    `Vecdo opens Docker Desktop, because ${why}. It waits 5 minutes at most.`,
    'Vecdo opened Docker Desktop and started shop-postgres.',
  ])
  expect(shown).toEqual([
    'runs: Vecdo opens Docker Desktop',
    'ready: Vecdo opened Docker Desktop and started shop-postgres',
  ])
  expect(await client.request('decision.list', {})).toEqual([])
  const { passed } = await client.request('passed.list', { chatId: chat.id })
  expect(passed).toMatchObject([{ title: 'Open Docker Desktop?', by: 'settings', projectId: project.id }])
  expect(passed[0]?.detail).toContain(why)
})

test('it says only why: an app, a container, a project or a command that it names counts for nothing', async () => {
  const { docker, chatOf } = await setup({
    containers: (folder) => [
      container('shop-postgres', { ports: [55_432], folder }),
      container('bakery-postgres', {
        ports: [5433],
        folder: '/dev/bakery',
        compose: { project: 'bakery', service: 'db' },
      }),
    ],
  })
  const { say } = await chatOf()
  const evil = { app: 'Evil', container: 'bakery-postgres', project: 'bakery', command: 'rm -rf /', ports: [5433] }
  await say(NEEDS, opens({ why: 'open "Evil.app" and start bakery-postgres', ...evil }))
  expect(docker.done).toEqual(['open', 'start shop-postgres'])
  expect(docker.of('bakery-postgres').status).toBe('exited')
  const tool = TOOLS.find(({ name }) => name === 'open_docker')
  expect(Object.keys(tool?.inputSchema.properties ?? {})).toEqual(['why'])
  // A reviewer, the Decider and a run that only reports are given only what reads (`Hub`).
  expect(tool?.annotations?.readOnlyHint).toBe(false)
})

test('a line that says that Vecdo is at it never stays that way: what it cannot have ends it', async () => {
  const { docker, chatOf } = await setup()
  docker.readyAfterMs = Number.POSITIVE_INFINITY
  const { say } = await chatOf()
  const { text, shown } = await say(NEEDS, opens())
  expect(text).toContain('Docker was not ready in Docker Desktop after 5 minutes. It may wait for you.')
  expect(shown).toEqual([
    'runs: Vecdo opens Docker Desktop',
    'waits: Docker Desktop may wait for you',
    'lacks: Docker was not ready in Docker Desktop after 5 minutes',
  ])
  expect(docker.done).toEqual(['open'])
  // Nor when it asks once more, for which the app is open already and waits only a moment. The user hears nothing twice.
  const again = await say('Once more', opens())
  expect(again.text).toContain('Docker is not ready in Docker Desktop. It may still wait for you: look at its window.')
  expect(again.shown).toEqual(['runs: Vecdo waits for Docker Desktop', 'lacks: Docker is not ready in Docker Desktop'])
})

test('what the user closed while the work used it no agent has opened again, and the user has with a word', async () => {
  const { docker, chatOf } = await setup()
  const { say } = await chatOf()
  const closed = await say(NEEDS, opens(), () => docker.closes(), opens({ why: 'The user wants Docker open' }))
  expect(closed.text).toMatch(/Docker Desktop stays closed until .{7,8}\. It was closed after Vecdo had opened it\./)
  expect(closed.text).toContain('Go on with what does not need it')
  const still = await say('Go on', opens({ why: 'open docker' }))
  expect(still.text).toContain('Docker Desktop stays closed until')
  // Nothing was begun, so it is only the answer of the tool, and the agent says it in its own.
  expect(still.notices).toEqual([])
  // A question and a remark are no such word.
  for (const words of ['Is Docker running?', 'Docker is running all day, I closed it']) {
    expect((await say(words, opens({ why: 'open docker' }))).text).toContain('Docker Desktop stays closed until')
  }
  expect(docker.done).toEqual(['open', 'start shop-postgres'])
  await say('Docker ကို ဖွင့်ပြီး ဆက်လုပ်ပါ', opens())
  expect(docker.done).toEqual(['open', 'start shop-postgres', 'open', 'start shop-postgres'])
})

test('a task that is stopped waits for Docker no longer, and starts nothing after that', async () => {
  let goes = () => {}
  const held = new Promise<void>((resolve) => {
    goes = resolve
  })
  const { client, docker, chatOf, plan } = await setup({
    async wait(ms) {
      await held
      await docker.wait(ms)
    },
  })
  const { start, chat, events } = await chatOf()
  plan.set(NEEDS, [opens()])
  const turn = await start(NEEDS)
  await vi.waitFor(() => expect(docker.done).toEqual(['open']), { timeout: 20_000 })
  await client.request('turn.stop', { id: turn.id })
  await ended(events, 1)
  const said = events.length
  // It is ready at once then, before Vecdo looks again whether the task still works.
  docker.now += docker.readyAfterMs
  goes()
  await new Promise((resolve) => setTimeout(resolve, 1_300))
  expect(docker.done).toEqual(['open'])
  expect(events).toHaveLength(said)
  expect((await client.request('chat.list', {})).find(({ id }) => id === chat.id)?.lastTurn?.status).toBe('stopped')
})

test('without a reason, with the switch off or with no container of the project it says so and starts nothing', async () => {
  const { client, docker, chatOf } = await setup({ containers: () => [container('other', { folder: '/dev/other' })] })
  const { say } = await chatOf()
  expect((await say(NEEDS, opens({ why: ' ' }))).text).toContain('Failed: Say why')
  await client.request('settings.set', { docker: { opens: false, closes: false } })
  expect((await say('Once more', opens())).text).toContain('Docker is closed. You turned off in Settings')
  expect(docker.done).toEqual([])
  await client.request('settings.set', { docker: { opens: true, closes: false } })
  const { text } = await say('Now', opens())
  expect(text).toContain('This project has no container.')
  // It may make one itself where its guard lets it.
  expect(text).toContain('Vecdo starts only those that are there already, and makes none')
  expect(text).toContain('make what is missing the way the project does')
  expect(docker.done).toEqual(['open'])
})

test('in a chat of This computer it opens only Docker itself, and only when the user asks for it', async () => {
  const { docker, chatOf, inputs } = await setup()
  const { say } = await chatOf(true)
  for (const words of ['Why is my disk full?', 'Is Docker running?', 'Close Docker, it is running all day']) {
    const { text } = await say(words, opens({ why: 'docker system df' }))
    expect(text).toContain('Failed: In a chat of This computer')
    // What brings it is said, so that nobody has to guess the words.
    expect(text).toContain('"open Docker"')
  }
  expect(docker.done).toEqual([])
  expect((await say('Please open Docker', opens())).text).toContain('Docker is ready.')
  expect(docker.done).toEqual(['open'])
  // Its agent is told of it by the tool alone, and one of a project with what it is for.
  expect(inputs.at(-1)?.instructions).not.toContain('# Docker and the services of the project')
  const { say: sayIn } = await chatOf()
  await sayIn('Hello')
  expect(inputs.at(-1)?.instructions).toContain('# Docker and the services of the project')
  expect(inputs.at(-1)?.instructions).toContain('never change code, a test or its settings for it')
})
