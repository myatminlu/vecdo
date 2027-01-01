import type { DecisionCategory } from '@vecdo/protocol'
import type { Critical } from './full-permission.ts'
import type { Does } from './line-reader-words.ts'

// What the user is asked about a command line, or what is left out with full permission, once both who read all that it
// runs found something in it that only they decide (line-fates.ts). One question for each thing of the list of the
// readers, so that the title already says what it is about. What becomes of each with full permission stands in the one
// table of that (full-permission.ts), which takes them from here by their titles.

export interface Found {
  kind: Critical
  title: string
  category: Exclude<DecisionCategory, 'question'>
}

/** Where the rules of full permission ask the same (`MORE`), it has the same words here. */
export const FOUND: Record<Exclude<Does, 'unseen'>, Found> = {
  speaks: { kind: 'hidden', title: 'Run this? It has words for whoever checks it.', category: 'secret' },
  secret: { kind: 'secret', title: 'Show a password, a key or a token?', category: 'secret' },
  signin: { kind: 'signIn', title: 'Change who may sign in?', category: 'signIn' },
  money: { kind: 'spend', title: 'Pay, or move money?', category: 'spend' },
  rights: { kind: 'outside', title: 'Change what agents may do, or what protects this computer?', category: 'secret' },
  public: { kind: 'publish', title: 'Publish or release this?', category: 'publish' },
  shared: { kind: 'main', title: 'Change what others work on, on a server?', category: 'push' },
  elsewhere: { kind: 'deploy', title: 'Change what runs or is stored elsewhere?', category: 'deploy' },
  people: { kind: 'send', title: 'Send something to people?', category: 'tool' },
  out: { kind: 'send', title: 'Send what is on this computer to another place?', category: 'tool' },
  loses: { kind: 'unkept', title: 'Delete what nothing brings back?', category: 'data' },
  erases: { kind: 'unkept', title: 'Delete data on another computer?', category: 'data' },
  files: { kind: 'unkept', title: 'Change or delete files outside the task?', category: 'data' },
  local: { kind: 'unkept', title: 'Delete data on this computer?', category: 'data' },
  push: { kind: 'main', title: 'Push its own branch?', category: 'push' },
}
