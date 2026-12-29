import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import type { AgentEvent, ChatEvent } from '@vecdo/protocol'
import { expect, onTestFinished, test, vi } from 'vitest'
import type { AgentAdapter, TurnInput } from '../src/adapter.ts'
import { echoAdapter } from '../src/adapters/echo.ts'
import { startEngine } from '../src/engine.ts'
import { asksForDocker } from '../src/open-docker.ts'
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
      return { text: textOf(events.slice(from)), notices: noticesIn(events.slice(from)) }
    }
    return { project, workspace, chat, events, start, say }
  }
  return { client, docker, plan, inputs, chatOf }
}

const noticesIn = (events: ChatEvent[]) => events.flatMap(({ event }) => (event.type === 'notice' ? [event.text] : []))

test('an agent that needs the database of its project gets it, and nobody is asked', async () => {
  const { client, docker, chatOf } = await setup()
  const { say, chat, project } = await chatOf()
  const { text, notices } = await say(NEEDS, opens())
  expect(docker.done).toEqual(['open', 'start shop-postgres'])
  expect(text).toContain('Of this project run now: shop-postgres (localhost:55432).')
  expect(text).toContain('What your own commands may do with Docker stays as it was')
  const why = 'the agent of this task needs it: "The tests need the database"'
  expect(notices).toEqual([
    `Vecdo opens Docker Desktop, because ${why}.`,
    `Vecdo started shop-postgres of this project, because ${why}.`,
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

test('what the user closed while the work used it no agent has opened again, and the user has with a word', async () => {
  const { docker, chatOf } = await setup()
  const { say } = await chatOf()
  const closed = await say(NEEDS, opens(), () => docker.closes(), opens({ why: 'The user wants Docker open' }))
  expect(closed.text).toMatch(/Docker Desktop was closed after Vecdo had opened it, so Vecdo leaves it closed until/)
  expect(closed.text).toContain('Go on with what does not need it')
  expect((await say('Go on', opens({ why: 'open docker' }))).text).toContain('leaves it closed until')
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
  expect(text).toContain('this project has no container that is there already')
  // It may make one itself where its guard lets it.
  expect(text).toContain('Vecdo starts only those, and makes none')
  expect(text).toContain('make what is missing the way the project does')
  expect(docker.done).toEqual(['open'])
})

test('in a chat of This computer it opens only Docker itself, and only when the user asks for it', async () => {
  const { docker, chatOf, inputs } = await setup()
  const { say } = await chatOf(true)
  expect((await say('Why is my disk full?', opens({ why: 'docker system df' }))).text).toContain(
    'Failed: In a chat of This computer',
  )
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

test.each([
  ['Open Docker and run the tests', true],
  ['docker ဖွင့်ပေးပါ', true],
  ['ဒေါ့ကာ ပိတ်နေရင် ဖွင့်လိုက်', true],
  ['Start the containers again', true],
  ['orbstack ကို စတင်ပေး', true],
  ['Fix the tests. They need Docker.', false],
  ['Do not open Docker', false],
  ["Don't start docker, use the other database", false],
  ['Never open docker again', false],
  ['docker ကို မဖွင့်ပါနဲ့', false],
  ['docker မလိုဘူး၊ test ကိုပဲ run', false],
  ['Docker is closed. Open the pull request.', false],
  ['', false],
])('whether the user asks for Docker themselves: %s', (words, asks) => {
  expect(asksForDocker(words)).toBe(asks)
})
