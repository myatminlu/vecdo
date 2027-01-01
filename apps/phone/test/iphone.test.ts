import { describe, expect, test } from 'vitest'
import { hear, processOf, type Said } from '../e2e/said.mts'

// The lines are those of an iPhone in the CI, of a run in which its Mac held a start of Vecdo back for 99 seconds.
const LOCAL = '(LocalAuthenticationCore) [com.apple.LocalAuthentication:UI]'
const SHOWN = `2027-01-01 16:50:42.052381+0000  localhost coreauthd[47494]: ${LOCAL} Did show UI with error: (null)`
const GONE = `2027-01-01 16:49:01.777650+0000  localhost coreauthd[47494]: ${LOCAL} <LACUserInterfaceRemoteUIAdapter: 0x10241f270> UI dismissed with error: (null)`
const TRACE = '(UIKitCore) [com.apple.UIKit.tracing:UITraceManager]'
const FIRST = `2027-01-01 16:59:14.540672+0000  localhost Vecdo[69412]: ${TRACE} UITraceInitialize: registering notify listener`
const SECOND = `2027-01-01 16:59:14.541271+0000  localhost Vecdo[69412]: ${TRACE} handle_trace_notification: received notify (state=0)`

// And this one of a run in which its Mac gave what was out of sight no time for a minute.
const ENDED = `2027-01-01 18:20:44.133349+0000  localhost runningboardd[25981]: (RunningBoard) [com.apple.runningboard:process] [app<dev.vecdo.phone((null))>:48377] Terminating with context: <RBSTerminateContext| code:0x2182BAD2 explanation:Timed-out waiting for process [app<dev.vecdo.phone((null))>:48377] to invalidate assertion with identifier 25981-48377-4673 and explanation 'Shared Background Assertion 1 for dev.vecdo.phone'. Direct this report to owners of that process reportType:None maxTerminationResistance:Interactive>`

const nothing = (): Said => ({ began: new Map(), ended: new Set(), asks: false })

describe('what the iPhone of the flows says itself', () => {
  test('a start counts from the first line that Vecdo writes', () => {
    const said = nothing()
    expect(hear(said, FIRST, 1000)).toBe('Vecdo runs, as process 69412')
    expect(hear(said, SECOND, 2000)).toBeNull()
    expect(said.began).toEqual(new Map([[69412, 1000]]))
    expect(hear(said, FIRST.replace('69412', '70001'), 3000)).toBe('Vecdo runs, as process 70001')
    expect(said.began.get(70001)).toBe(3000)
  })

  test('the question of the system counts only while it is really shown', () => {
    const said = nothing()
    hear(said, SHOWN.replace('(null)', 'Error Domain=com.apple.LocalAuthentication Code=-4'), 1)
    expect(said.asks).toBe(false)
    hear(said, SHOWN, 2)
    expect(said.asks).toBe(true)
    hear(said, GONE, 3)
    expect(said.asks).toBe(false)
  })

  test('that the phone ended Vecdo counts for that process and that reason alone', () => {
    const said = nothing()
    expect(hear(said, ENDED, 1)).toBe(
      'The phone ended Vecdo, as process 48377, which was not done in time out of sight',
    )
    expect(said).toEqual({ ...nothing(), ended: new Set([48377]) })
    const others = [
      // A main thread that stood still, a fault in Vecdo, another app, and one who only tells of it.
      ENDED.replace('0x2182BAD2', '0x8BADF00D'),
      ENDED.replace(
        /Terminating with context.*/,
        'Process exited: <RBSProcessExitStatus| domain:signal(2) code:SIGSEGV(11)>',
      ),
      ENDED.replaceAll('dev.vecdo.phone', 'dev.vecdo.phone.other'),
      ENDED.replace('runningboardd[25981]', 'SpringBoard[25978]'),
    ]
    for (const line of others) {
      const heard = nothing()
      expect(hear(heard, line, 1), line).toBeNull()
      expect(heard).toEqual(nothing())
    }
  })

  test('nobody else speaks for Vecdo or for the system', () => {
    const said = nothing()
    const others = [
      SHOWN.replace('coreauthd[47494]', 'Vecdo2[47494]'),
      `2027-01-01 16:57:35.000000+0000  localhost SpringBoard[4000]: Vecdo[69412]: ${LOCAL} Did show UI with error: (null)`,
      'Filtering the log data using "process == "Vecdo""',
      '',
    ]
    for (const line of others) expect(hear(said, line, 1), line).toBeNull()
    expect(said).toEqual(nothing())
  })

  test('the process is the one of the Vecdo that is open', () => {
    const list = [
      'PID\tStatus\tLabel',
      '-\t0\tUIKitApplication:dev.vecdo.phone[11aa][rb-legacy]',
      '812\t0\tUIKitApplication:dev.vecdo.phone.other[22bb][rb-legacy]',
      '69412\t0\tUIKitApplication:dev.vecdo.phone[42e7][rb-legacy]',
      '47494\t0\tcom.apple.coreauthd',
    ]
    expect(processOf(list.join('\n'))).toBe(69412)
    expect(processOf(list.slice(0, 3).join('\n'))).toBeNull()
  })
})
