// What the page asks of the pretended computer (`scripts/world.ts`): what the user does in the app there. The phone
// itself uses none of it but the address, which it learns from a code on the screen of the computer later.

export interface Computer {
  /** Where the phone calls. */
  url: string
  /** It sleeps: no phone reaches it. */
  asleep: boolean
  /** The user stopped Vecdo Bot. */
  stopped: boolean
  /** How many questions wait in the app. */
  waiting: number
  phones: { id: string; name: string; seenAt: number | null }[]
}

export type Deed =
  /** The user adds a phone, with the public half of its key. */
  | { do: 'add'; id: string; name: string; publicKey: string }
  | { do: 'remove'; id: string }
  /** A task of theirs asks something. */
  | { do: 'ask' }
  /** They answer the question that waits longest. */
  | { do: 'answer' }
  /** "Go on" of Vecdo Bot after a stop. */
  | { do: 'goOn' }
  | { do: 'sleep'; on: boolean }

const from = async (response: Response): Promise<Computer> => {
  if (!response.ok) throw new Error((await response.text()) || `The computer said ${response.status}`)
  return response.json()
}

export const look = (): Promise<Computer> => fetch('/computer').then(from)

export const act = (deed: Deed): Promise<Computer> =>
  fetch('/computer', {
    ...{ method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(deed) },
  }).then(from)
