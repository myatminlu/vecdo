import { expect, test } from 'vitest'
import {
  AGAIN_MS,
  appsIn,
  type Key,
  MOVED_PX,
  parentsIn,
  type Started,
  startedByVecdo,
  TYPING_MS,
  takesBack,
  terminalsIn,
  typesNow,
  typingAfter,
} from '../src/shared/keyboard.ts'

const key = (name: string, more: Partial<Key> = {}): Key => ({
  type: 'keyDown',
  key: name,
  meta: false,
  control: false,
  ...more,
})
const at = { x: 400, y: 300 }

test('a key that writes means typing, ⌘ or Ctrl ends it, and Shift alone or a key going up says nothing', () => {
  const typing = typingAfter(null, key('a'), 1_000, () => at)
  expect(typing).toEqual({ at: 1_000, pointer: at })
  expect(typingAfter(typing, key('Backspace'), 2_000, () => at)).toEqual({ at: 2_000, pointer: at })
  expect(typingAfter(typing, key('Enter'), 2_000, () => at)?.at).toBe(2_000)
  // Shift for a capital, Escape, and the key going up leave it as it is.
  expect(typingAfter(typing, key('Shift'), 2_000, () => at)).toBe(typing)
  expect(typingAfter(typing, key('Escape'), 2_000, () => at)).toBe(typing)
  expect(typingAfter(typing, key('a', { type: 'keyUp' }), 2_000, () => at)).toBe(typing)
  // ⌘Tab and Spotlight are seen only as the ⌘: the user leaves by the keyboard.
  expect(typingAfter(typing, key('Meta'), 2_000, () => at)).toBeNull()
  expect(typingAfter(typing, key('v', { meta: true }), 2_000, () => at)).toBeNull()
  expect(typingAfter(typing, key('c', { control: true }), 2_000, () => at)).toBeNull()
})

test('the user types for a while after a key, until the pointer moves', () => {
  const typing = { at: 1_000, pointer: at }
  expect(typesNow(typing, 1_000 + TYPING_MS, at)).toBe(true)
  expect(typesNow(typing, 1_001 + TYPING_MS, at)).toBe(false)
  expect(typesNow(typing, 2_000, { x: at.x + MOVED_PX, y: at.y })).toBe(true)
  // A hand on the mouse: it may have clicked the other app.
  expect(typesNow(typing, 2_000, { x: at.x + MOVED_PX + 1, y: at.y })).toBe(false)
  expect(typesNow(null, 2_000, at)).toBe(false)
  // A clock that went back is no typing.
  expect(typesNow(typing, 500, at)).toBe(false)
})

/** What `lsappinfo list` says, shortened: Chrome, Vecdo with the processes of its coalition, and the emulator of an agent. */
const list = (front: 'Vecdo' | 'qemu-system-aarch64', members = '{ 10009 10012 18769 18770 }') =>
  [
    '79) "Google Chrome" ASN:0x0-0xde0de0: ',
    '    bundleID="com.google.Chrome"',
    '    pid = 65004 token=[sess=100022 pid=65004 uid:501,501,501] type="Foreground" flavor=3',
    '    coalition: 31687',
    `80) "Vecdo" ASN:0x0-0x1e95e94: ${front === 'Vecdo' ? '(in front) ' : ''}`,
    '    bundleID="org.vecdo.desktop"',
    '    pid = 65392 token=[sess=100022 pid=65392 uid:501,501,501] type="Foreground" flavor=3 Version="0.1.5"',
    `    coalition: 58124  ${members}    relatedCoalitionIDs: ( 13988)`,
    '    launch time =  2026/12/18 22:45:05 ( 3 hours ago )',
    `92) "qemu-system-aarch64" ASN:0x0-0x1fd7fd6: ${front === 'Vecdo' ? '' : '(in front) '}`,
    '    bundleID=[ NULL ] ',
    '    pid = 18770 token=[sess=100022 pid=18770 uid:501,501,501] type="Foreground" flavor=2',
    '    checkin time = 2026/12/19 01:02:53 ( 46 minutes ago )',
  ].join('\n')

test('what lsappinfo and ps say is read, and anything else is nothing', () => {
  expect(appsIn(list('qemu-system-aarch64'), 65392)).toEqual({
    front: 18770,
    coalition: new Set([10009, 10012, 18769, 18770]),
  })
  expect(appsIn(list('Vecdo'), 65392).front).toBe(65392)
  // An app that leads no coalition, like one started from a terminal, lists none; and so does another app.
  expect(appsIn(list('Vecdo', ''), 65392).coalition.size).toBe(0)
  expect(appsIn(list('Vecdo'), 65004).coalition.size).toBe(0)
  expect(appsIn(list('Vecdo'), 1).coalition.size).toBe(0)
  expect(appsIn('', 65392)).toEqual({ front: null, coalition: new Set() })
  expect(appsIn('words that are no list', 65392)).toEqual({ front: null, coalition: new Set() })
  expect([...parentsIn('    1     0\n65392     1\n 65412 65392\nwords\n\n')]).toEqual([
    [1, 0],
    [65392, 1],
    [65412, 65392],
  ])
  // With the terminals, as Vecdo asks ps: the parents are the same, and `??` is no terminal.
  const ps = '    1     0 ??     \n65412 65392 ??\n 70001 65412 ttys003\n70002 70001 ttys003 \n70003 1 -\nwords\n'
  expect([...parentsIn(ps)]).toEqual([
    [1, 0],
    [65412, 65392],
    [70001, 65412],
    [70002, 70001],
    [70003, 1],
  ])
  expect([...terminalsIn(ps)]).toEqual([
    [70001, 'ttys003'],
    [70002, 'ttys003'],
  ])
  expect(terminalsIn('65392 1\n').size).toBe(0)
})

/** Vecdo 65392 with its engine 65412, an agent 89814 with its shell 18769 and the emulator 18770 that it started. */
const started = (more: Partial<Started> = {}): Started => ({
  roots: [65392, 65412],
  parents: parentsIn(
    '1 0\n65392 1\n65412 65392\n89814 65412\n18769 89814\n18770 18769\n65004 1\n34069 1\n500 1\n501 500\n',
  ),
  terminals: new Map(),
  coalition: new Set(),
  ...more,
})

test('only what the agents of Vecdo started was started by Vecdo', () => {
  expect(startedByVecdo(18770, started())).toBe(true)
  expect(startedByVecdo(89814, started())).toBe(true)
  // Chrome and Device Hub, which macOS started for the user or for a tool, and a process below another app.
  expect(startedByVecdo(65004, started())).toBe(false)
  expect(startedByVecdo(34069, started())).toBe(false)
  expect(startedByVecdo(501, started())).toBe(false)
  // Never Vecdo or its engine themselves, and nothing that is not in the list.
  expect(startedByVecdo(65392, started({ coalition: new Set([65392, 65412]) }))).toBe(false)
  expect(startedByVecdo(65412, started())).toBe(false)
  expect(startedByVecdo(77777, started())).toBe(false)
  // An emulator whose shell has ended belongs to launchd, but still to the coalition of Vecdo.
  const left = started({ parents: parentsIn('65392 1\n65412 65392\n18770 1\n'), coalition: new Set([65412, 18770]) })
  expect(startedByVecdo(18770, left)).toBe(true)
  expect(startedByVecdo(18770, { ...left, coalition: new Set() })).toBe(false)
  // A list that turns in a circle ends.
  expect(
    startedByVecdo(
      3,
      started({
        parents: new Map([
          [3, 4],
          [4, 3],
        ]),
      }),
    ),
  ).toBe(false)
})

test('what the user started themselves in a terminal of Vecdo was not started by its agents', () => {
  // The shell 70001 of a terminal of Vecdo, which the engine started on ttys003, with `pnpm dev` 70002 and its app
  // 70003; beside it the agent 89814, whose own terminal ttys009 holds a shell 18769 and the emulator 18770.
  const ps = [
    ...['1 0 ??', '65392 1 ??', '65412 65392 ??'],
    ...['70001 65412 ttys003', '70002 70001 ttys003', '70003 70002 ttys003'],
    ...['89814 65412 ??', '18769 89814 ttys009', '18770 18769 ttys009'],
  ]
  const all = [65412, 70001, 70002, 70003, 89814, 18769, 18770]
  const of = (lines: string[], coalition = all): Started => ({
    roots: [65392, 65412],
    parents: parentsIn(lines.join('\n')),
    terminals: terminalsIn(lines.join('\n')),
    coalition: new Set(coalition),
  })
  expect(startedByVecdo(70003, of(ps))).toBe(false)
  expect(startedByVecdo(70002, of(ps))).toBe(false)
  expect(startedByVecdo(70001, of(ps))).toBe(false)
  // What an agent started stays the agent's, also on a terminal that its CLI opened for it.
  expect(startedByVecdo(18770, of(ps))).toBe(true)
  expect(startedByVecdo(89814, of(ps))).toBe(true)
  // The app after `pnpm dev &` and the end of what started it: launchd is its parent, the terminal still its own.
  const left = ps.map((line) => (line.startsWith('70003 ') ? '70003 1 ttys003' : line))
  expect(startedByVecdo(70003, of(left))).toBe(false)
  // One that left its terminal, like a daemon, but not its parents.
  const without = ps.map((line) => (line.startsWith('70003 ') ? '70003 70002 ??' : line))
  expect(startedByVecdo(70003, of(without))).toBe(false)
  // The emulator of the agent whose shell has ended is still the agent's, with or without a terminal.
  const gone = ps.filter((line) => !line.startsWith('18769 '))
  expect(startedByVecdo(18770, of([...gone.slice(0, -1), '18770 1 ttys009']))).toBe(true)
  expect(startedByVecdo(18770, of([...gone.slice(0, -1), '18770 1 ??']))).toBe(true)
  // Vecdo started from a terminal itself, like `pnpm dev` of its own code: that terminal is shared by all it starts,
  // and is not one that it opened for the user.
  const dev = ['65392 600 ttys000', '65412 65392 ttys000', '89814 65412 ttys000', '18770 89814 ttys000']
  expect(startedByVecdo(18770, of(dev, []))).toBe(true)
  expect(startedByVecdo(70003, of([...dev, '70001 65412 ttys003', '70003 70001 ttys003'], []))).toBe(false)
  // And Vecdo stays behind the app that the user just started with Enter.
  const the = { on: true, typing: { at: 10_000, pointer: at }, now: 12_000, pointer: at, taken: new Map() }
  expect(takesBack({ ...the, front: 70003, started: of(ps) })).toBe(false)
  expect(takesBack({ ...the, front: 18770, started: of(ps) })).toBe(true)
})

test('Vecdo comes in front again only while the user types, when it is on, and not twice at once', () => {
  const the = {
    on: true,
    typing: { at: 10_000, pointer: at },
    now: 12_000,
    pointer: at,
    front: 18770 as number | null,
    started: started(),
    taken: new Map<number, number>(),
  }
  expect(takesBack(the)).toBe(true)
  expect(takesBack({ ...the, on: false })).toBe(false)
  expect(takesBack({ ...the, typing: null })).toBe(false)
  expect(takesBack({ ...the, now: 10_001 + TYPING_MS })).toBe(false)
  // The user moved to the emulator with the mouse, or opened Chrome themselves.
  expect(takesBack({ ...the, pointer: { x: 900, y: 80 } })).toBe(false)
  expect(takesBack({ ...the, front: 65004 })).toBe(false)
  expect(takesBack({ ...the, front: null })).toBe(false)
  // An app that comes back at once is left in front, and so is one that comes back with no key since: the user clicked
  // it. After more keys it is taken back again, like an emulator that comes in front every time it draws.
  const typedSince = { ...the, typing: { at: 11_900, pointer: at } }
  expect(takesBack({ ...typedSince, taken: new Map([[18770, 12_000 - AGAIN_MS + 1]]) })).toBe(false)
  expect(takesBack({ ...the, taken: new Map([[18770, 10_000]]) })).toBe(false)
  expect(takesBack({ ...the, now: 15_000, taken: new Map([[18770, 10_500]]) })).toBe(false)
  expect(takesBack({ ...typedSince, now: 13_000, taken: new Map([[18770, 11_000]]) })).toBe(true)
  expect(takesBack({ ...the, taken: new Map([[99, 11_999]]) })).toBe(true)
})
