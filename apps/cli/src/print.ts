import { styleText } from 'node:util'
import type { EngineClient } from '@vecdo/client'
import { type Account, type ChatEvent, type LimitWindow, percentLeft, type TurnEvent } from '@vecdo/protocol'

export const dim = (text: string) => styleText('dim', text)
export const bold = (text: string) => styleText('bold', text)
const warn = (text: string) => styleText('yellow', text)

const PERIODS: Record<LimitWindow['period'], string> = {
  session: 'now',
  week: 'this week',
  month: 'this month',
  other: '',
}

/** Like "resets 09:00", "resets Fri 05:00" or "resets 3 Jan". */
export function resets(at: number | null): string {
  if (at === null) return ''
  const minute = Math.round(at / 60_000) * 60_000 // the CLIs report 08:59:59.9 for 09:00
  const days = (minute - Date.now()) / 86_400_000
  const time: Intl.DateTimeFormatOptions = { hour: '2-digit', minute: '2-digit', hour12: false }
  const options =
    days < 1
      ? time
      : days < 7
        ? { weekday: 'short' as const, ...time }
        : { day: 'numeric' as const, month: 'short' as const }
  return `resets ${new Intl.DateTimeFormat('en-GB', options).format(minute)}`
}

export function printAccounts(accounts: Account[], notes: Map<string, string>): void {
  const width = Math.max(...accounts.map((a) => a.label.length))
  for (const account of accounts) {
    const { id, family, label, info } = account
    const name = `${family.padEnd(7)} ${bold(label.padEnd(width))}`
    const note = notes.get(id)
    if (note) console.log(`${name}  ${warn(note)}`)
    else if (!info?.signedIn) console.log(`${name}  ${warn('not signed in')}`)
    else {
      const limits = info.limits.map((window) => {
        const left = Math.round(percentLeft([{ ...window, model: null }], null))
        const what = [`${left}% left`, PERIODS[window.period], window.model && `for ${window.model}`]
          .filter(Boolean)
          .join(' ')
        return `${left <= 10 ? warn(what) : what} ${dim(resets(window.resetsAt))}`
      })
      console.log(`${name}  ${dim((info.plan ?? '').padEnd(6))} ${limits.join(dim(', ')) || 'no limits reported'}`)
    }
  }
}

const VERBS = { command: 'Run', read: 'Read', edit: 'Edit', search: 'Search', web: 'Open', other: 'Use' }

/** Shows what an agent does, as it happens. */
export class Transcript {
  readonly #accounts: Map<string, Account>
  #midLine = false
  readonly #titles = new Map<string, string>()

  constructor(accounts: Account[]) {
    this.#accounts = new Map(accounts.map((account) => [account.id, account]))
  }

  show({ event }: ChatEvent): void {
    switch (event.type) {
      case 'turn.started':
        this.#line(`\n${bold(`> ${event.text}`)}\n${dim(`${this.#name(event.accountId)}, ${event.model}`)}\n`)
        break
      case 'text.delta':
        process.stdout.write(event.text)
        this.#midLine = !event.text.endsWith('\n')
        break
      case 'tool.started': {
        const title = `${VERBS[event.kind]} ${event.title.split('\n')[0]}`.slice(0, 150)
        this.#titles.set(event.id, title)
        this.#line(dim(`  ${title}`))
        break
      }
      case 'tool.finished':
        if (!event.ok) this.#line(dim(`  ${warn('failed')} ${this.#titles.get(event.id) ?? ''}`))
        break
      case 'account.switched':
        this.#line(warn(`${this.#name(event.from)} reached its limit. ${this.#name(event.to)} goes on.\n`))
        break
      case 'turn.finished':
      case 'turn.failed':
      case 'turn.stopped':
        this.#line(`\n${describeEnd(event)}`)
    }
  }

  #name(accountId: string): string {
    const account = this.#accounts.get(accountId)
    return account ? `${account.family} ${account.label}` : 'An account'
  }

  #line(text: string): void {
    if (this.#midLine) process.stdout.write('\n')
    this.#midLine = false
    console.log(text)
  }
}

function describeEnd(event: Extract<TurnEvent, { type: 'turn.finished' | 'turn.failed' | 'turn.stopped' }>): string {
  if (event.type === 'turn.finished') return styleText('green', 'Done.')
  if (event.type === 'turn.failed') {
    const hint = dim('\nGo on with another account (-a), or let Vecdo do that by itself: vecdo auto-switch on')
    return styleText('red', `Failed: ${event.message}`) + (event.reason === 'limit' ? hint : '')
  }
  return warn(event.by === 'user' ? 'Stopped.' : 'Cut off, because the engine was stopped.')
}

/** Prints a chat from `afterSeq` on until the turn that is running ends. Returns whether it finished well. */
export async function follow(
  client: EngineClient,
  chatId: string,
  afterSeq: number,
  accounts: Account[],
): Promise<boolean> {
  const transcript = new Transcript(accounts)
  let running = false
  let good = true
  let finish = () => {}
  const finished = new Promise<void>((resolve) => (finish = resolve))
  let caughtUp = false
  await client.watch(chatId, afterSeq, (event) => {
    transcript.show(event)
    const { type } = event.event
    if (type === 'turn.started') running = true
    if (type === 'turn.finished' || type === 'turn.failed' || type === 'turn.stopped') {
      running = false
      good = type === 'turn.finished'
      if (caughtUp) finish()
    }
  })
  caughtUp = true
  if (running) {
    const lost = client.closed.then(() => Promise.reject(new Error('The engine was stopped')))
    await Promise.race([finished, lost])
  }
  return good
}
