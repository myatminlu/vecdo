// What the app says, in English. `my.ts` says the same in Burmese, and TypeScript finds what is missing there.

const s = (n: number, one: string, more = `${one}s`) => `${n} ${n === 1 ? one : more}`

export const en = {
  tabs: { home: 'Home', board: 'Board', bot: 'Bot', ideas: 'Ideas' },

  /** The names of the states, for the columns, the filter and whoever hears the screen. */
  states: {
    you: 'Your turn',
    bad: 'Problem',
    working: 'Working',
    watching: 'Watching',
    paused: 'Paused',
    done: 'Done',
  },
  /** The five blocks of the V: how far a task is. */
  stages: { think: 'Think', write: 'Write', check: 'Check', pull: 'PR', main: 'main' },
  stageIs: {
    done: 'done',
    now: 'now',
    asks: 'waits for you',
    bad: 'has a problem',
    paused: 'paused',
    watching: 'is watched',
    open: 'not yet',
    skipped: 'not needed',
  },

  cancel: 'Cancel',
  close: 'Close',
  done: 'Done',
  send: 'Send',
  sendNow: 'Send now',
  undo: 'Undo',
  later: 'Later',
  back: 'Back',
  demo: 'Demo',
  nothingHere: 'Nothing here',
  project: 'Project',
  more: (n: number) => `${n} more`,
  /** For who hears the screen: something that was not looked at yet. */
  isNew: 'New',

  /** Before an address opens that an agent wrote. */
  link: { ask: (host: string) => `Open ${host}?`, open: 'Open' },
  broke: { title: 'Something went wrong here', why: 'Nothing on your Mac changed by it.', again: 'Try again' },

  files: {
    add: 'Add a photo or a file',
    photo: 'Photos',
    file: 'Files',
    remove: (name: string) => `Remove ${name}`,
    notAll: 'Not all of it goes along',
    tooLarge: (names: string) => `${names}: a file may have 10 MB at most.`,
    tooMany: (most: number) => `Only ${most} go along at once. The others were left out.`,
    failed: 'Could not add it',
    failedWhy: 'The phone did not give it to Vecdo. If it is only in the cloud, it needs the internet first.',
  },

  home: {
    asks: (n: number) => `${s(n, 'question')} for you`,
    working: (n: number) => (n === 1 ? '1 task is working' : `${n} tasks are working`),
    allDone: 'All done for today',
    quiet: 'Nothing is going on',
    stopped: 'Everything is stopped',
    stoppedWhy: 'It goes on when you say so',
    gone: 'Your Mac does not answer',
    goneWhy: (time: string) => `It may be asleep. What you see is from ${time}`,
    turn: 'your turn',
    now: 'working',
    today: 'done today',
    doneToday: 'Done today',
    add: 'New',
    madeUp: 'Made-up tasks. No Mac is connected yet.',
  },

  stop: {
    button: 'Stop everything',
    ask: (n: number) =>
      n === 0
        ? 'Vecdo Bot stops until you write to it again.'
        : `Vecdo Bot and ${s(n, 'task')} stop. Each goes on when you say so.`,
  },

  mac: {
    title: 'Mac',
    here: 'Connected',
    gone: 'Does not answer',
    demo: 'A pretended Mac',
    demoWhy:
      'Nothing here is real but your ideas, and nothing leaves this phone. Try it until you can connect your own Mac.',
    since: (time: string) => `Last heard: ${time}`,
    sees: 'What this phone may do',
    may: ['See how your tasks stand', 'Write to Vecdo Bot and stop it', 'Answer questions, start tasks and note ideas'],
    mayNot: ['Allow, merge or release', 'Delete tasks or files', 'See passwords, keys or accounts'],
    onlyThere: 'What stays on your Mac',
    sleep: 'Let it sleep',
    sleepWhy: 'So you see what Vecdo does when your Mac is away.',
    leave: 'Leave the demo',
    leaveAsk: 'You can come back to the demo at any time. The ideas that you wrote stay on this phone.',
  },

  board: {
    title: 'Board',
    columns: 'Columns',
    list: 'List',
    search: 'Search tasks',
    filter: 'Filter',
    filtered: (n: number) => `Filter, ${n} on`,
    view: 'View',
    byState: 'By state',
    byProject: 'By project',
    byDay: 'By day',
    state: 'State',
    agent: 'Agent',
    unread: 'Only what is new',
    clear: 'Show all again',
    hidden: (n: number) => `${n} hidden`,
    none: 'Nothing like that here',
    show: (n: number) => (n === 1 ? 'Show 1 task' : `Show ${n} tasks`),
    today: 'Today',
    yesterday: 'Yesterday',
    earlier: 'Earlier',
  },

  ideas: {
    title: 'Ideas',
    empty: 'Write it down before it is gone. No agent sees it until you start it.',
    waits: 'Waits for your Mac',
    away: 'Your Mac does not answer. What you write down waits on this phone and goes there by itself.',
    used: (n: number) => `Used ${n}`,
    from: (time: string) => `Your idea from ${time}`,
    noProject: 'No project',
    start: 'Start it as a task',
    needs: 'Choose a project to start it.',
    remove: 'Delete',
    removeAsk: (n: number) => (n === 1 ? 'Delete this idea?' : `Delete these ${n} ideas?`),
    removeWhy: 'This cannot be undone.',
    lost: 'This phone could not save your idea',
    lostWhy: 'It is gone once you close Vecdo. The phone may be full.',
    filesLost: 'Not all of it could be kept',
    filesLostWhy: (names: string) => `Your words are safe, but not ${names}. Add it once more.`,
    unopened: (n: number) =>
      n === 1
        ? 'One idea came here from another phone. Only that phone can open it.'
        : `${n} ideas came here from another phone. Only that phone can open them.`,
  },

  task: {
    say: 'Tell this task',
    answer: 'Answer in your own words',
    again: 'Ask for more',
    toBot: 'Ask Vecdo Bot about this',
    stop: 'Stop',
    goOn: 'Go on',
    stoppedWhy: 'Nothing of its work is lost',
    quick: ['What is left?', 'Run the tests again', 'Show me a picture'],
    files: (n: number) => s(n, 'file'),
    openMac: 'Code and changes are on your Mac',
    read: 'Read by the agent',
    sent: 'Sent',
    minutes: (n: number) => `${n} min`,
    ended: (time: string) => `Done · ${time}`,
    about: (name: string) => `About the task “${name}”: `,
    gone: 'This task is not here any more',
    way: 'How far it is',
    changed: 'What changed',
  },

  ask: {
    of: (at: number, all: number) => `${at} of ${all}`,
    onMac: 'You allow this only on your Mac.',
    putFirst: 'Put it first on my Mac',
    isFirst: 'It is the first thing on your Mac now',
    dont: 'Don’t merge',
    askBot: 'Ask the Bot',
    goes: (n: number) => `It goes in ${n} seconds`,
    none: 'Nothing left to answer',
    noneWhy: (n: number) =>
      n === 0 ? 'Nothing waits for you' : n === 1 ? '1 task is working' : `${n} tasks are working`,
    checks: (ok: number, all: number) => `${ok} of ${all} checks passed`,
  },

  bot: {
    name: 'Vecdo Bot',
    say: 'Tell the Bot',
    empty: 'Ask what is going on, or say what should be done.',
    quick: ['What is going on?', 'What got done today?', 'Is anything wrong?'],
    /** What it does before it answers: while it does it, and after that. */
    looks: ['Looks at your tasks…', 'Looked at your tasks'],
    starts: ['Starts a task…', 'Started a task'],
    waits: 'Goes when your Mac answers',
    late: 'Not sent. Your Mac was out of reach for a while.',
    drop: 'Don’t send',
    thinks: 'Vecdo Bot is thinking',
    toEnd: 'To the newest',
    works: 'At work',
    idle: 'Nothing to do now',
    stopped: 'Stopped',
  },

  /** Behind the big button in the middle of the tabs. */
  voice: {
    notYet: 'Voice is not ready yet. Write it here for now.',
    hint: 'What should the Bot do?',
    send: 'Send to the Bot',
    keep: 'Keep it as an idea',
    kept: 'Kept in your ideas',
    more: 'Say more',
    chat: 'Open the chat',
  },

  add: {
    title: 'New',
    kinds: { task: 'Task', idea: 'Idea', automation: 'Automation', project: 'Project' },
    /** The same, where it is only about one of them. */
    names: { task: 'New task', idea: 'New idea', automation: 'New automation', project: 'New project' },
    task: 'What should be done?',
    idea: 'What came to your mind?',
    automation: 'What should happen again and again?',
    project: 'Name or GitHub link',
    when: 'When',
    whens: ['Every day at 8:00 AM', 'Every Monday at 9:00 AM', 'For each new GitHub issue'],
    may: 'It may',
    mays: ['Only report', 'Ask first'],
    start: 'Start',
    keep: 'Keep',
    turnOn: 'Turn on',
    addIt: 'Add',
    codeMac: 'You turn on an automation that changes code only on your Mac.',
    folderMac: 'You add a folder of your Mac as a project on your Mac.',
  },

  library: {
    title: 'Library',
    projects: 'Projects',
    automations: 'Automations',
    files: 'Pictures and files',
    settings: 'Settings',
    lastRuns: (ok: number, all: number) => `${ok} of the last ${all} runs went well`,
    startHere: 'New task here',
  },

  settings: {
    title: 'Settings',
    language: 'Language',
    look: 'Appearance',
    looks: { system: 'Like this phone', light: 'Light', dark: 'Dark' },
    lock: 'Lock',
    lockWith: (how: string) => `Open with ${how}`,
    lockWhy:
      'It asks each time you open Vecdo, after 1 minute in the background, and every 10 minutes while you use it.',
    noLock: 'Set a passcode for this phone first. Then you can lock Vecdo.',
    about: 'About',
    version: 'Version',
    private:
      'Your tasks stay on your Mac, and this phone keeps none of them once you close Vecdo. Only an idea that your Mac does not have yet waits here, encrypted.',
    source: 'Vecdo is open source under the AGPL-3.0.',
  },

  lock: {
    title: 'Vecdo is locked',
    open: 'Unlock',
    why: 'Unlock Vecdo',
    turnOn: 'Lock Vecdo from now on',
    turnOff: 'Do not lock Vecdo any more',
    face: 'Face ID',
    touch: 'Touch ID',
    body: 'fingerprint or face',
    code: 'passcode',
  },

  welcome: {
    title: 'Your agents work.\nYou lead them from here.',
    connect: 'Connect my Mac',
    try: 'Try it without a Mac',
    tryWhy: 'With a pretended Mac on this phone',
  },

  connect: {
    title: 'Connect my Mac',
    words: 'Where your words go',
    goes: [
      'What you write goes to your own Mac.',
      'The agents there read it: Claude, ChatGPT or Gemini, with your own accounts.',
      'No server of Vecdo can read it.',
    ],
    how: 'How it works',
    steps: ['Open Vecdo on your Mac', 'Open the code for a new phone', 'Scan it here'],
    notYet:
      'This is not built yet, neither here nor in Vecdo on the Mac. Until then, you can try everything without a Mac.',
  },
}

export type Words = typeof en
