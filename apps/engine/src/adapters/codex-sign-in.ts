import { stripVTControlCharacters } from 'node:util'
import { AGENT_NAMES, type DeviceCode, RequestError, type SignInState } from '@vecdo/protocol'
import {
  type AgentProcess,
  finishedLogin,
  type LoginEnd,
  type LoginWay,
  lastWords,
  minutes,
  noneWaits,
  originOf,
  runLogin,
} from '../agent-process.ts'
import { execFile } from '../processes.ts'

// The sign-in of Codex. The browser comes back to a port of this computer, and where it cannot, like when something
// closes localhost for it, Codex goes on waiting without a word. Then the user can go on with a device code, as OpenAI
// calls it (`codex login --device-auth`): the other way round than with Claude Code, it is Codex that gives a code, and
// the user enters it on a page of OpenAI, in any browser, also that of a phone. Nothing has to reach this computer.
//
// Whoever has that code can sign this Codex in with an account of their own, which would then get all that the user
// writes. So it is only what the program of this one sign-in just said, it is in the memory of the engine until that
// program ends, and only an app of the user gets it.

/** The one page on which a code of Codex is entered (0.180.0). Vecdo opens and shows no other, whatever Codex says. */
export const DEVICE_PAGE = 'https://auth.openai.com/codex/device'
/** How long a code counts, where Codex does not say it. */
const CODE_MINUTES = 15
/** How long Codex may take to get a code from OpenAI. It takes less than a second mostly. */
const CODE_WITHIN_MS = 60_000
/** Codex asks OpenAI every few seconds whether the code was entered: who did it in its last moment is signed in too. */
const GRACE_MS = 20_000
const HELP_TIMEOUT_MS = 15_000
/** How much of what Codex says is looked at for the code. */
const SAID_KEPT = 16_000

const NAME = AGENT_NAMES.codex
const CODE = /^[A-Z0-9]{3,8}(?:-[A-Z0-9]{3,8}){1,3}$/

/**
 * The code in what `codex login --device-auth` has said, once all of it is there: its page and the code stand each in a
 * line of their own, in colours that are none of it. `elsewhere`: where the page leads that Codex names instead of the
 * one that Vecdo knows.
 */
export function deviceCodeIn(said: string): { code: string; minutes: number } | { elsewhere: string } | null {
  const plain = stripVTControlCharacters(said.slice(0, said.lastIndexOf('\n') + 1))
  const lines = plain.split('\n').map((line) => line.trim())
  const at = lines.findIndex((line) => /^[a-z][a-z0-9+.-]*:\S+$/i.test(line))
  const page = lines[at]
  if (page === undefined) return null
  if (page !== DEVICE_PAGE) return { elsewhere: originOf(page) }
  const code = lines.slice(at + 1).find((line) => CODE.test(line))
  if (!code) return null
  const counts = Number(/expires in (\d{1,2}) minutes?\b/i.exec(plain)?.[1] ?? CODE_MINUTES)
  return { code, minutes: Math.max(1, counts) }
}

/** The code of one run of `codex login --device-auth`, and how long it counts. */
class ShownCode implements LoginWay {
  code: string | null = null
  failure: Error | null = null
  /** By the clock, from before Codex asked for the code, so that Vecdo never says that it counts longer than it does. */
  #until = Date.now()
  #clock: NodeJS.Timeout | undefined
  readonly #shown: () => void

  constructor(shown: () => void) {
    this.#shown = shown
  }

  begin(login: AgentProcess, { stop, wait }: { stop: () => void; wait: (ms?: number) => void }): void {
    let said = ''
    login.hear((text, from) => {
      if (from !== 'stdout' || this.code || this.failure) return
      said = (said + text).slice(-SAID_KEPT)
      const found = deviceCodeIn(said)
      if (!found) return
      if ('elsewhere' in found) {
        const why = `Codex gave a page for its code that Vecdo does not open: ${found.elsewhere}`
        this.failure = new RequestError('invalid', `${why}. Try again to sign in with the browser.`)
        return stop()
      }
      const counts = found.minutes * 60_000
      this.code = found.code
      this.#until += counts
      wait(counts + 2 * GRACE_MS)
      // While the computer sleeps no timer goes on, nor that of Codex: only the clock says that the code has run out.
      this.#clock = setInterval(() => this.left < -GRACE_MS && stop(), 1_000)
      this.#shown()
    })
  }

  end(): void {
    clearInterval(this.#clock)
  }

  /** How long the code still counts. */
  get left(): number {
    return this.#until - Date.now()
  }

  hide(said: string): string {
    return this.code ? said.replaceAll(this.code, '…').replaceAll(this.code.replaceAll('-', ''), '…') : said
  }
}

interface Parts {
  command: string[]
  env: Record<string, string | undefined>
  /** Opens a page in the browser of the user. The page that comes back Codex opens itself. */
  open: (page: string) => Promise<void>
  /** The user asked for a code before and is not signed in yet: this one begins with it. */
  asked: boolean
  /** How long it waits for the browser, for tests: five minutes by default. */
  loginTimeoutMs?: number | undefined
}

/**
 * One sign-in of Codex, which the user can turn from the browser to a code and back while it waits. Only one program of
 * it runs at a time: the next one begins when the one before has ended.
 */
export class CodexSignIn {
  /** Whether the next sign-in of this account begins with a code too. */
  wantsCode: boolean
  readonly #parts: Parts
  #way: 'browser' | 'code'
  /** Whether this Codex can give a code. Until that is known, and for an older one, there is only the browser. */
  #canGiveCode: boolean
  /** Ends the program that runs now, for the other way. */
  #turn = new AbortController()
  #shown: ShownCode | null = null
  /** Until the user has the code that they asked for, or gets none. */
  #given = Promise.withResolvers<void>()
  #ended = false

  constructor(parts: Parts) {
    this.#parts = parts
    this.wantsCode = parts.asked
    this.#canGiveCode = parts.asked
    this.#way = parts.asked ? 'code' : 'browser'
  }

  async run(signal?: AbortSignal): Promise<void> {
    const over = new AbortController()
    const looked = this.#canGiveCode ? null : this.#look(over.signal)
    try {
      while (!(await this.#oneRun(signal))) signal?.throwIfAborted()
    } finally {
      this.#ended = true
      this.#shown = null
      this.#given.resolve()
      over.abort()
      await looked
    }
  }

  /** Whether that was the end of it, and not only that of one way, because the user chose the other one. */
  async #oneRun(signal: AbortSignal | undefined): Promise<boolean> {
    const way = this.#way
    const { command, env, loginTimeoutMs } = this.#parts
    this.#turn = new AbortController()
    const turned = this.#turn.signal
    const stop = signal ? AbortSignal.any([signal, turned]) : turned
    const shown = way === 'code' ? new ShownCode(() => this.#given.resolve()) : null
    this.#shown = shown
    let end: LoginEnd
    try {
      end = shown
        ? await runLogin([...command, 'login', '--device-auth'], env, stop, CODE_WITHIN_MS, shown)
        : await runLogin([...command, 'login'], env, stop, loginTimeoutMs)
    } catch (error) {
      this.wantsCode = false // a page that Vecdo does not open would be the same again
      throw error
    }
    if (signal?.aborted) return true
    // Signed in, also when the user turned to the other way in that moment: that one would sign them out again first.
    if (end.code === 0) {
      this.wantsCode = false
      return true
    }
    if (turned.aborted) return false
    if (!shown) finishedLogin(NAME, end)
    else if (shown.code) throw new RequestError('unauthorized', withoutResult(end, shown.left))
    else {
      this.wantsCode = false // else Try again would never come to the browser
      throw new RequestError('unauthorized', withoutCode(end))
    }
    return true
  }

  /** How it gets its answer. `null` while only the browser can give it, and when it does not wait any more. */
  get state(): SignInState | null {
    if (this.#ended) return null
    if (this.#way === 'code') return { by: 'device', why: 'asked' }
    return this.#canGiveCode ? { by: 'browser', why: null } : null
  }

  /** The code that the user enters, while it counts. */
  get deviceCode(): DeviceCode | null {
    const { code, left } = this.#shown ?? { code: null, left: 0 }
    return code && left > 0 ? { code, page: DEVICE_PAGE, left } : null
  }

  /** Goes on with a code. Ends when it is there, or when there will be none, which the end of the sign-in then says. */
  async useCode(): Promise<void> {
    if (this.#ended || !this.#canGiveCode) throw noneWaits(NAME)
    if (this.#way === 'browser') {
      this.#given = Promise.withResolvers()
      this.#turnTo('code')
    }
    await this.#given.promise
  }

  /** Goes on with the browser that comes back by itself, like for who may not use a code. The code is gone at once. */
  useBrowser(): void {
    if (this.#ended) throw noneWaits(NAME)
    if (this.#way === 'code') this.#turnTo('browser')
  }

  /** Opens the page on which the user enters the code. */
  async openPage(): Promise<void> {
    if (!this.deviceCode) throw noneWaits(NAME)
    await this.#parts.open(DEVICE_PAGE)
  }

  #turnTo(way: 'browser' | 'code'): void {
    this.#way = way
    this.wantsCode = way === 'code'
    this.#shown = null
    if (way === 'browser') this.#given.resolve()
    this.#turn.abort()
  }

  /** Whether this Codex knows the way with a code, which is the older one's own to say. The browser never waits for it. */
  #look(signal: AbortSignal): Promise<void> {
    const { command, env } = this.#parts
    const [file = '', ...args] = [...command, 'login', '--help']
    return new Promise((resolve) => {
      execFile(file, args, { env, signal, timeout: HELP_TIMEOUT_MS }, (error, stdout) => {
        this.#canGiveCode ||= !error && /(?:^|\s)--device-auth\b/.test(String(stdout))
        resolve()
      })
    })
  }
}

/** What Codex said went wrong, in its own words, and nothing else of what it said. */
function wordsOf({ said }: LoginEnd): string {
  const line = said.split('\n').findLast((each) => /^error\b/i.test(each)) ?? ''
  return lastWords(line.replace(/^error(?: logging in)?:\s*/i, '')).replace(/\.$/, '')
}

function withoutCode(end: LoginEnd): string {
  const words = wordsOf(end)
  const why = end.waited !== null ? ` within ${minutes(end.waited)}` : words ? `: ${words}` : ''
  return `${NAME} got no code from OpenAI${why}. Try again to sign in with the browser.`
}

function withoutResult(end: LoginEnd, left: number): string {
  const words = wordsOf(end)
  if (left <= 0 || end.waited !== null || /timed out/i.test(words))
    return `The code for ${NAME} ran out before it was entered. Try again for a new one.`
  return `The sign-in of ${NAME} did not finish${words ? `: ${words}` : ''}. Try again for a new code.`
}
