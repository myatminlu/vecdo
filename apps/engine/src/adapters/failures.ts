import type { FailureReason } from '@vecdo/protocol'

/** The kinds of errors that their words can tell, when a CLI names none. */
export type Told = Extract<FailureReason, 'network' | 'overloaded' | 'rate' | 'invalid'>

/** The status of HTTP that an error names, like "API Error: 529 …" or "status code 503". */
const STATUS = /\b(?:API Error|HTTP(?:\/\d(?:\.\d)?)?|status(?: code)?|error(?: code)?)[\s:(]{1,3}(\d{3})\b/i
const OVERLOADED =
  /overloaded|internal server error|bad gateway|service (?:is )?(?:temporarily )?unavailable|gateway time-?out|server[_ ]error|\bapi_error\b/i
const RATE = /rate[_ -]?limit|too many requests|exhausted your capacity/i
const INVALID =
  /prompt is too long|context[_ ](?:length|window)|maximum context|too many tokens|invalid[_ ]request|request (?:is )?too large|bad request|input is too long/i
const NETWORK =
  /\bE(?:CONN\w+|NOTFOUND|AI_AGAIN|TIMEDOUT|NETUNREACH|HOSTUNREACH|NETDOWN|PIPE)\b|socket hang up|connection (?:error|reset|closed|refused|lost|timed out|failed|aborted)|network|fetch failed|stream (?:closed|ended|disconnected|error|was cut)|time[d ]?-?out|disconnected|unexpected (?:EOF|end of)|premature close|error sending request|\bdns\b|offline|no internet/i

/**
 * What the words of an error say about its kind, for every CLI, when it names none itself: an error of the provider
 * (`overloaded`), a short limit of requests (`rate`), a request that trying again cannot fix (`invalid`), or a connection
 * that failed (`network`). `null` when they say nothing: then nobody knows whether trying again helps.
 */
export function kindOf(text: string): Told | null {
  const status = Number(STATUS.exec(text)?.[1])
  if (status === 429) return 'rate'
  if (status >= 500 && status <= 599) return 'overloaded'
  if (status === 400 || status === 413 || status === 422) return 'invalid'
  if (status === 408) return 'network'
  if (INVALID.test(text)) return 'invalid'
  if (OVERLOADED.test(text)) return 'overloaded'
  if (RATE.test(text)) return 'rate'
  return NETWORK.test(text) ? 'network' : null
}

/**
 * The usage limit of a plan in the words of any CLI, like "Individual quota reached", "5-hour usage limit reached" or
 * "You've reached your weekly limit". Not a short limit of requests, nor one of the length of an answer or a prompt.
 */
const USAGE_LIMIT =
  /\bquota\b|\b(?:usage|session|hourly|5-hour|five-hour|daily|weekly|monthly|plan) limit\b|(?:reached|hit|exceeded) your (?:[\w-]+ ){0,4}limit\b/i

/** Whether the words of an error clearly say that the usage limit of the plan is reached. */
export const saysUsageLimit = (text: string): boolean => USAGE_LIMIT.test(text)

const RESETS_IN = /\bresets? (?:in|after)\s+((?:\d+(?:\.\d+)?\s*[dhms]\w*[\s,]*)+)/i
const UNITS: Record<string, number> = { d: 24 * 60 * 60_000, h: 60 * 60_000, m: 60_000, s: 1_000 }

/** When the limit resets by the words of an error, like "Resets in 126h59m49s." `undefined` when they do not say it. */
export function resetsIn(text: string, now = Date.now()): number | undefined {
  const parts = [...(RESETS_IN.exec(text)?.[1] ?? '').matchAll(/(\d+(?:\.\d+)?)\s*([dhms])/gi)]
  if (parts.length === 0) return undefined
  return (
    now + Math.round(parts.reduce((ms, [, n, unit]) => ms + Number(n) * (UNITS[unit?.toLowerCase() ?? ''] ?? 0), 0))
  )
}

/** The kind of an answer of HTTP that failed, by its status. `null` for one that says nothing, like 404. */
export function kindOfStatus(status: unknown): Told | 'auth' | null {
  if (status === 401) return 'auth'
  if (status === 429) return 'rate'
  if (typeof status === 'number' && status >= 500 && status <= 599) return 'overloaded'
  if (status === 400 || status === 413 || status === 422) return 'invalid'
  return status === 408 ? 'network' : null
}
