import { useState } from 'react'

// The first message is the hardest one for who never worked with an agent. So right after the setup the message box has
// three examples under it, which only fill it, and shows of its choices only the folder. Both go with the first message.

export interface FirstWords {
  /** What the button says. */
  name: string
  /** What it puts into the message box. */
  text: string
}

const WHAT = {
  name: 'What can you do here?',
  text: 'Tell me in simple words three things that you could do for me here. Change nothing yet.',
}

/** Examples that do no harm and are of use at once, for an empty folder and for one with something in it. */
export const wordsFor = ({ empty, git }: { empty: boolean; git: boolean }): FirstWords[] =>
  empty
    ? [
        {
          name: 'Make a web page',
          text: 'Make a small web page that says hello and shows today’s date. Show it to me.',
        },
        {
          name: 'Find an idea with me',
          text: 'Ask me three short questions, then suggest something small that we could make here.',
        },
        WHAT,
      ]
    : [
        {
          name: git ? 'Explain this project' : 'Explain this folder',
          text: 'Explain in simple words what is in this folder and what it is for. Change nothing.',
        },
        {
          name: 'Find something to improve',
          text: 'Find one small thing here that is worth improving and tell me why. Change nothing yet.',
        },
        WHAT,
      ]

const KEY = 'vecdo.first-words'

/** Right after the setup, until the first message. `empty`: the project whose folder was made with it. */
export function keepFirstWords(empty: string | null): void {
  try {
    localStorage.setItem(KEY, JSON.stringify({ empty }))
  } catch {
    // Then there are no examples.
  }
}

function read(): { empty: string | null } | null {
  try {
    const kept: unknown = JSON.parse(localStorage.getItem(KEY) ?? 'null')
    if (typeof kept !== 'object' || kept === null) return null
    const { empty } = kept as Record<string, unknown>
    return { empty: typeof empty === 'string' ? empty : null }
  } catch {
    return null
  }
}

/** Whether the first message is still to come, and what ends that. */
export function useFirstWords(): { first: { empty: string | null } | null; over: () => void } {
  const [first, setFirst] = useState(read)
  return {
    first,
    over: () => {
      if (!first) return
      setFirst(null)
      try {
        localStorage.removeItem(KEY)
      } catch {
        // They come once more, and do no harm.
      }
    },
  }
}
