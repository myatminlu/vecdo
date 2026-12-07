import { expect, test } from 'vitest'
import { lidAwakeScript, sleepDisabledIn } from '../src/shared/power.ts'

test('the Mac stays awake with its lid closed when pmset says that sleep is off, and it asks for the password', () => {
  const settings = (more: string) => `System-wide power settings:\nCurrently in use:\n standby 1\n${more} sleep 1\n`
  expect(sleepDisabledIn(settings(' SleepDisabled\t\t1\n'))).toBe(true)
  expect(sleepDisabledIn(settings(' SleepDisabled\t\t0\n'))).toBe(false)
  expect(sleepDisabledIn(settings(''))).toBe(false)
  expect(sleepDisabledIn(' disksleep 10\n sleep 1 (sleep prevented by caffeinate)\n')).toBe(false)
  expect(lidAwakeScript(true)).toBe('do shell script "/usr/bin/pmset -a disablesleep 1" with administrator privileges')
  expect(lidAwakeScript(false)).toContain('disablesleep 0')
})
