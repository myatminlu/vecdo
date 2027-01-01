// What the iPhone of the flows says itself about Vecdo. Maestro knows only what it sees, and on the Mac of GitHub that
// was too little three times: when the Mac held a start of Vecdo back, when the question of the system stood on the
// screen and Maestro was told nothing of it, and when the phone ended Vecdo out of sight, because the Mac had given it no
// time to go to rest. The log of the phone tells each of them from a fault of Vecdo.

export interface Said {
  /** When each start of Vecdo, by the number of its process, wrote its first line. */
  began: Map<number, number>
  /** Each Vecdo that the phone ended because it was not done in time out of sight, by the number of its process. */
  ended: Set<number>
  /** Whether the question of the system, who holds the phone, stands on the screen. */
  asks: boolean
}

/** This code alone says that an app out of sight was given time and did not say by then that it was done. */
const NOT_DONE = /\[app<dev\.vecdo\.phone(?:\(.*?\))?>:(\d+)\] Terminating with context: \S+ code:0x2182BAD2 /

/** Takes in one line of the log, as `log stream --style syslog` writes it, and tells in words what is new with it. */
export function hear(said: Said, line: string, now: number): string | null {
  const [, program, pid, words = ''] = /\slocalhost (\w+)\[(\d+)\]: (.*)$/.exec(line) ?? []
  if (program === 'Vecdo' && !said.began.has(Number(pid))) {
    said.began.set(Number(pid), now)
    return `Vecdo runs, as process ${pid}`
  }
  if (program === 'coreauthd' && words.includes('Did show UI with error: (null)')) {
    said.asks = true
    return 'The system asks who holds the phone'
  }
  if (program === 'coreauthd' && words.includes('UI dismissed with error')) {
    said.asks = false
    return 'The question of the system is gone'
  }
  const [, ended] = (program === 'runningboardd' && NOT_DONE.exec(words)) || []
  if (ended) {
    said.ended.add(Number(ended))
    return `The phone ended Vecdo, as process ${ended}, which was not done in time out of sight`
  }
  return null
}

/** The process of the Vecdo that is open now, by what `launchctl list` says. */
export function processOf(list: string): number | null {
  for (const line of list.split('\n')) {
    const [pid, , label] = line.trim().split(/\s+/)
    if (label?.startsWith('UIKitApplication:dev.vecdo.phone[') && Number(pid) > 0) return Number(pid)
  }
  return null
}
