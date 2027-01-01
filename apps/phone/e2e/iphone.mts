import { execFile, spawn } from 'node:child_process'
import { createServer } from 'node:http'
import { createInterface } from 'node:readline'
import { setTimeout as rest } from 'node:timers/promises'
import { promisify } from 'node:util'
import { hear, processOf, type Said } from './said.mts'

// What the flows ask the iPhone beside what Maestro does there, over http. iphone.sh starts it: node iphone.mts <phone>

const [phone = ''] = process.argv.slice(2)
/** So long a start that the Mac holds back is waited for. Maestro waits five minutes for an answer. */
const HELD = 180_000
/** So long Vecdo may take for its question, from its own first line. */
const OWN = 60_000

const run = promisify(execFile)
const inPhone = (...words: string[]) => run('xcrun', ['simctl', 'spawn', phone, ...words])

const said: Said = { began: new Map(), ended: new Set(), asks: false }
const which = [
  'process == "Vecdo"',
  '(process == "coreauthd" AND eventMessage CONTAINS "UI")',
  '(process == "runningboardd" AND eventMessage CONTAINS "Terminating with context")',
].join(' OR ')
const log = spawn('xcrun', ['simctl', 'spawn', phone, 'log', 'stream', '--style', 'syslog', '--predicate', which], {
  stdio: ['ignore', 'pipe', 'inherit'],
})
log.on('error', (error) => console.error('The log of the phone cannot be read', error))
createInterface({ input: log.stdout }).on('line', (line) => {
  const news = hear(said, line, Date.now())
  if (news) console.error(`${new Date().toISOString()} ${news}`)
})
process.on('SIGTERM', () => {
  log.kill()
  process.exit()
})

/** The phone sees a face for some seconds: theirs, or the one of somebody else. */
async function shows(face: 'match' | 'nomatch', times: number): Promise<string> {
  for (let n = 0; n < times; n += 1) {
    await rest(1000)
    await inPhone('notifyutil', '-p', `com.apple.BiometricKit_Sim.pearl.${face}`)
  }
  return ''
}

/** When the Vecdo that is open now wrote its first line. One that the Mac still holds back is waited for. */
async function began(): Promise<number | null> {
  for (const end = Date.now() + HELD; Date.now() < end; await rest(1000)) {
    const at = said.began.get(processOf((await inPhone('launchctl', 'list')).stdout) ?? 0)
    if (at) return at
  }
  return null
}

/** The Vecdo that was out of sight in the last minute of rest, by the number of its process. */
let away = 0

const answers: Record<string, () => Promise<string>> = {
  '/them': () => shows('match', 4),
  // Only twice, because after five in a row the phone looks at none any more.
  '/somebody-else': () => shows('nomatch', 2),
  /** For how many seconds Vecdo runs, from its own first line and not from when it was opened. */
  '/runs': async () => {
    const at = await began()
    return at ? String(Math.round((Date.now() - at) / 1000)) : 'never'
  },
  /** Whether the system asks who holds the phone. */
  '/asks': async () => {
    const at = await began()
    while (at && !said.asks && Date.now() < at + OWN) await rest(500)
    return at && said.asks ? 'yes' : 'no'
  },
  /**
   * A minute, and nobody asks the phone for anything meanwhile. Maestro reads the whole screen again and again while it
   * waits for something, and what is out of sight gets little of a Mac that is busy with that.
   */
  '/rest': async () => {
    // The last one that began is the one that was open until then.
    away = [...said.began.keys()].at(-1) ?? 0
    await rest(62_000)
    return ''
  },
  /** Whether the phone ended the Vecdo of that minute since, and for that reason. */
  '/ended': async () => (said.ended.has(away) ? 'yes' : 'no'),
}

createServer(async ({ url = '' }, answer) => {
  try {
    const words = await answers[url]?.()
    console.error(`${new Date().toISOString()} ${url} ${words}`)
    answer.statusCode = words === undefined ? 404 : 200
    answer.end(words)
  } catch (error) {
    console.error(url, error)
    answer.statusCode = 500
    answer.end()
  }
}).listen(8931, 'localhost')
