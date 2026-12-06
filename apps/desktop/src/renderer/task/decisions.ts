import { type Decision, PERMISSION } from '@vecdo/protocol'

// How a decision of the engine is drawn, without React, so that tests can check it.

/** How long an allowed command stays allowed: the scopes of the engine, as the design names them. */
export const SCOPES = [
  { label: 'Just once', answer: PERMISSION.once },
  { label: 'For this task', answer: PERMISSION.forTask },
  { label: 'Always in this project', answer: PERMISSION.always },
] as const

/** What the footer of a permission says, before anything has happened. */
export const NOTHING_YET: Partial<Record<Decision['category'], string>> = {
  push: 'Nothing has been pushed yet.',
  publish: 'Nothing has been published yet.',
  deploy: 'Nothing has been deployed yet.',
  secret: 'Nothing has been read yet.',
  tool: 'The tool has not been used yet.',
}

/**
 * Which look of the design a decision has. A permission that may last longer has "How long it lasts". One that can lose
 * data is asked every time, so it never offers more than once, also when the engine would.
 */
export function lookOf(decision: Decision): 'question' | 'spend' | 'scoped' | 'once' {
  if (decision.category === 'question') return 'question'
  if (decision.category === 'spend') return 'spend'
  return decision.options.some((option) => option.label === PERMISSION.always) ? 'scoped' : 'once'
}
