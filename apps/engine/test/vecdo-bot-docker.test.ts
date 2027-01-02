import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import type { ChatEvent } from '@vecdo/protocol'
import { expect, test } from 'vitest'
import { textOf } from './helpers.ts'
import { DOOR, withPhone } from './phone-setup.ts'
import { container, PretendDocker } from './pretend-docker.ts'
import { setup, takesIn, tool, uses } from './vecdo-bot-setup.ts'

// Vecdo Bot and Docker, as the owner asked on 2026-12-29: it can have Vecdo open it and start the containers of a project
// for a task that needs them (open-docker.ts). The Docker is a made up one.

const WHY = 'The tests need the database'
const opens = (args: object = {}) => tool('open_docker', { why: WHY, ...args })
const noticesIn = (events: ChatEvent[]) => events.flatMap(({ event }) => (event.type === 'notice' ? [event.text] : []))

/** A bot in a project whose database is stopped, in a Docker that is closed, beside the one of another project. */
async function withDocker() {
  const docker = new PretendDocker()
  const world = await setup({ ...DOOR, services: { hands: docker, now: () => docker.now, wait: docker.wait } })
  docker.containersNow = [
    container('shop-postgres', { ports: [55_432], folder: join(world.project.path, 'infra') }),
    container('bakery-postgres', {
      ports: [5433],
      folder: '/dev/bakery',
      compose: { project: 'bakery', service: 'db' },
    }),
  ]
  return { ...world, docker }
}

test('for a task that it leads it has Docker opened and the database of its project started, also when nobody wrote', async () => {
  const { led, start, plan, woken, docker, chat, client, log, project } = await withDocker()
  const task = await led('The API')
  await woken(1)
  plan.bot = [opens({ task: 'The API' })]
  await start(task.id, 'Hello')
  await woken(2)
  expect(docker.done).toEqual(['open', 'start shop-postgres'])
  const why = `Vecdo Bot needs it for the task "The API": "${WHY}"`
  expect(noticesIn(chat.events)).toEqual([
    `Vecdo opens Docker Desktop, because ${why}. It waits 5 minutes at most.`,
    `Vecdo opened Docker Desktop and started shop-postgres of the project "${project.name}".`,
  ])
  // One line in the log of what went on without a question, and one of what the bot did.
  const { passed } = await client().request('passed.list', { chatId: chat.id })
  expect(passed).toMatchObject([{ title: 'Open Docker Desktop?', by: 'settings' }])
  expect(passed[0]?.detail).toContain(why)
  expect(await log('docker')).toMatchObject([
    { text: `Asked for Docker for the task "The API": "${WHY}"`, chatId: task.id },
  ])
})

test('for a task of the owner, a project or Docker alone it needs a word of theirs in that turn', async () => {
  const { task, led, start, tell, plan, woken, docker, project, botInputs } = await withDocker()
  await task('Their own', 'Hello')
  const api = await led('The API')
  await woken(1)
  // Woken by a task of its own, it wants it for others.
  plan.bot = [uses(opens({ task: 'Their own' }), opens({ project: project.name }), opens())]
  await start(api.id, 'Hello')
  await woken(2)
  expect(docker.done).toEqual([])
  expect(await tell('Which project?', opens({ project: 'No such one' }))).toContain('There is no project "No such one"')
  expect(await tell('What about it?', opens({ why: '' }))).toContain('Failed: Say why')
  expect(docker.done).toEqual([])
  // They wrote, so it may, and what starts is only of the project that is meant.
  const said = await tell('Open Docker for the shop', opens({ project: project.name }))
  expect(said).toContain(`Of the project "${project.name}" run now: shop-postgres (localhost:55432).`)
  expect(docker.done).toEqual(['open', 'start shop-postgres'])
  docker.closes()
  expect(await tell('Docker ကို ဖွင့်ပေးပါ', opens())).toContain('Docker is ready.')
  expect(docker.done).toEqual(['open', 'start shop-postgres', 'open'])
  expect(docker.of('bakery-postgres').status).toBe('exited')
  expect(botInputs().at(-1)?.instructions).toContain('no fault of the code: call open_docker')
})

test('what they write on a phone opens no app on their computer, but for a task that the bot leads', async () => {
  const { comes, led, tell, docker, project, ...world } = await withPhone(await withDocker())
  await led('The API')
  const line = await comes()
  const text = 'Open Docker for the shop'
  const onPhone = async (...does: string[]) => {
    const id = randomUUID()
    return textOf(await takesIn(world, id, () => line.ask('phone.say', { id, text }), uses(...does)))
  }
  const any = [opens({ project: project.name }), opens()]
  expect((await onPhone(...any)).match(/wrote nothing in an app in this turn/g)).toHaveLength(2)
  expect(docker.done).toEqual([])
  // For a task that it leads it needs nobody, as ever. What they closed twice stays closed then, for hours.
  const opened = ['open', 'start shop-postgres']
  for (const times of [1, 2]) {
    expect(await onPhone(opens({ task: 'The API' }))).toContain('shop-postgres')
    expect(docker.done).toEqual(Array(times).fill(opened).flat())
    docker.closes()
  }
  await onPhone(opens({ task: 'The API' }))
  expect(docker.done).toHaveLength(4)
  // Only the same words in the app open it once more.
  expect(await tell(text, opens({ project: project.name }))).toContain('shop-postgres')
  expect(docker.done).toHaveLength(6)
})

test('while the owner has stopped it, it opens nothing', async () => {
  const { tell, client, docker } = await withDocker()
  await client().request('bot.stop', { id: randomUUID() })
  expect(await tell('Open Docker', opens())).toContain('The owner has stopped you and all your tasks')
  expect(docker.done).toEqual([])
})
