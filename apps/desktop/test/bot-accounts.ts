import type { Account, LimitWindow, Model } from '@vecdo/protocol'

// Accounts as the engine says them, for the setup of Vecdo Bot: each stands otherwise at this moment.

const HOUR = 3_600_000
export type Info = NonNullable<Account['info']>

const model = (id: string, name: string, more: Partial<Model> = {}): Model =>
  ({ id, name, isDefault: false, efforts: ['low', 'high'], defaultEffort: null, ...more }) as Model
export const OPUS = model('opus', 'Opus 5.6')
export const OLD_OPUS = model('claude-opus-4-9', 'Opus 4.9', { older: true })
export const SONNET = model('sonnet', 'Sonnet 5.6', { isDefault: true })
const GPT = model('gpt', 'GPT 5.6', { isDefault: true })

/** `now`: the moment that they are of. A limit of theirs resets four hours later, when nothing else is said. */
export function accountsAt(now: number) {
  const week = (usedPercent: number, more: Partial<LimitWindow> = {}): LimitWindow => ({
    ...{ period: 'week', model: null, usedPercent, resetsAt: now + 4 * HOUR, minutes: 10_080 },
    ...more,
  })
  /** An account of a plan with this much used, or `null` when its agent has not said it. */
  const account = (
    label: string,
    used: number | null = 0,
    { info, ...more }: Partial<Omit<Account, 'info'>> & { info?: Partial<Info> } = {},
  ): Account => ({
    ...{ id: label, family: 'claude', label, home: null, kind: 'login', budget: null, spent: 0, keyHint: null },
    ...{ email: `${label}@example.com`, createdAt: 0, checkedAt: 0, removedAt: null },
    info: {
      ...{ signedIn: true, email: `${label}@example.com`, plan: 'Max', limitsAt: used === null ? null : now },
      ...{ models: [SONNET, OPUS], limits: used === null ? [] : [week(used)] },
      ...info,
    },
    ...more,
  })
  return {
    week,
    account,
    codex: (label: string, used = 0) => account(label, used, { family: 'codex', info: { models: [GPT] } }),
    /** An API key with $12.40 left of its $20 for this month. */
    key: (label: string, more: Partial<Account> = {}) =>
      account(label, 0, { kind: 'key', budget: 20, spent: 7.6, ...more } as never),
    paused: (label: string) => account(label, 10, { pause: { from: 1, until: null } }),
    signedOut: (label: string) => account(label, 10, { info: { signedIn: false } }),
  }
}
