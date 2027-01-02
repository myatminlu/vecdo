import type { Agent } from '@vecdo/protocol'
import { expect, test } from 'vitest'
import { describeTelemetry } from '../src/print.ts'

// biome-ignore lint/suspicious/noControlCharactersInRegex: the colours of a terminal
const plain = (text: string) => text.replace(/\x1b\[[0-9;]*m/g, '')
const agents = (telemetryOff?: Agent['telemetryOff']): Agent[] =>
  (['claude', 'codex'] as const).map((family) => ({
    ...{ family, path: `/bin/${family}`, version: '1.0.0', defaultLogin: null },
    ...(family === 'claude' && telemetryOff ? { telemetryOff } : {}),
  }))
const says = (...given: Parameters<typeof describeTelemetry>) =>
  describeTelemetry(...given)
    .map(plain)
    .join('\n')

test('the terminal says whether Claude Code sends its telemetry, and what goes with it, as it really is', () => {
  // An older engine turns nothing off, and says nothing of it.
  expect(says(undefined, agents())).toBe('')
  const on = says(true, agents())
  expect(on).toMatch(/^Claude Code sends Anthropic usage metrics and error reports\. Off, it also loses older models/)
  expect(on).toContain('vecdo agents telemetry off')
  const off = says(false, agents())
  expect(off).toMatch(/^Claude Code sends Anthropic no usage metrics and no error reports\./)
  expect(off).toContain('from its next turn')
  expect(off).toContain('vecdo agents telemetry on')

  const some = says(true, agents({ metrics: 'DO_NOT_TRACK', errors: null }))
  expect(some).toContain(
    'sends Anthropic error reports, but no usage metrics, because Vecdo was started with DO_NOT_TRACK.',
  )
  // What goes with the metrics is gone already, so it does not say that turning it off takes it.
  expect(some).toContain('So it has no older models and fewer commands already.')
  expect(some).not.toContain('Off, it')
  const none = says(true, agents({ metrics: 'DISABLE_TELEMETRY', errors: 'DISABLE_ERROR_REPORTING' }))
  expect(none).toContain(
    'no usage metrics and error reports, because Vecdo was started with DISABLE_TELEMETRY and DISABLE_ERROR_REPORTING.',
  )
  expect(none).not.toContain('Change it')
})
