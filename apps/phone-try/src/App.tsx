import { PhoneLink } from '@vecdo/client'
import { useEffect, useState, useSyncExternalStore } from 'react'
import { act, type Computer, type Deed, look } from './computer.ts'
import { keepKey, keptKey, makeKey, signerOf } from './key.ts'
import { Phone } from './Phone.tsx'
import { whenWords } from './words.ts'

const NAME = 'Pretended phone'

/** How the computer beside the phone is, and what the user does there. */
function useComputer() {
  const [computer, setComputer] = useState<Computer | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  useEffect(() => {
    const ask = () =>
      look().then(
        (now) => {
          setComputer(now)
          setProblem(null)
        },
        () => setProblem('It does not run. Start it again with: pnpm phone:try'),
      )
    void ask()
    const timer = setInterval(ask, 1_000)
    return () => clearInterval(timer)
  }, [])
  /** Whether it was done. */
  const does = (deed: Deed) =>
    act(deed).then(
      (now) => {
        setComputer(now)
        setProblem(null)
        return true
      },
      (error: Error) => {
        setProblem(error.message)
        return false
      },
    )
  return { computer, problem, does }
}

/** The line of this phone. It calls again at once when the user looks at the phone, or when there is a network again. */
function useLink(): [PhoneLink | null, (key: Parameters<typeof signerOf>[0]) => void, boolean] {
  const [key, setKey] = useState<Parameters<typeof signerOf>[0] | null>(null)
  const [looked, setLooked] = useState(false)
  const [link, setLink] = useState<PhoneLink | null>(null)
  useEffect(() => {
    void keptKey()
      .then((kept) => kept && setKey(kept))
      .finally(() => setLooked(true))
  }, [])
  useEffect(() => {
    if (!key) return
    const made = new PhoneLink({ url: async () => (await look()).url, signer: signerOf(key) })
    setLink(made)
    const wake = () => document.visibilityState === 'visible' && made.wake()
    window.addEventListener('online', wake)
    document.addEventListener('visibilitychange', wake)
    return () => {
      window.removeEventListener('online', wake)
      document.removeEventListener('visibilitychange', wake)
      made.close()
      setLink(null)
    }
  }, [key])
  return [link, setKey, looked]
}

const never = () => () => {}

export function App() {
  const { computer, problem, does } = useComputer()
  const [link, setKey, looked] = useLink()
  const now = useSyncExternalStore(link ? (listener) => link.subscribe(listener) : never, () => link?.now ?? null)
  const [adds, setAdds] = useState(false)
  const known = now !== null && now.state !== 'unknown' && now.state !== 'outdated'
  // What a real phone does with the code that it reads from the screen of the computer. Always with a new key.
  const add = async () => {
    setAdds(true)
    const key = await makeKey()
    if (await does({ do: 'add', id: key.id, name: NAME, publicKey: key.publicKey })) {
      setKey(key)
      // Without it, this phone is not known any more once the page is loaded again.
      await keepKey(key).catch(() => {})
    }
    setAdds(false)
  }
  return (
    <main>
      <div className="phone">
        {known && link ? (
          <Phone link={link} />
        ) : (
          looked && (
            <div className="middle">
              <i className="mark big" />
              <h1>Vecdo on your phone</h1>
              <p>
                {now?.problem ?? 'Write to Vecdo Bot, see what waits for you, and stop everything, wherever you are.'}
              </p>
              {now?.state !== 'outdated' && (
                <button type="button" className="button main" disabled={adds || !computer} onClick={() => void add()}>
                  Add this phone
                </button>
              )}
            </div>
          )
        )}
      </div>
      <aside>
        <h1>Your computer</h1>
        <p>
          What you do here you do in the Vecdo app. All of it is pretended: the agents, the tasks and what they ask.
        </p>
        {problem && (
          <p className="problem" role="alert">
            {problem}
          </p>
        )}
        <h2>Phones</h2>
        {computer?.phones.length === 0 && <p>None yet. Add the one beside this.</p>}
        {computer?.phones.map(({ id, name, seenAt }) => (
          <p key={id} className="row">
            <span className="grow">
              {name}
              <small className="below">{seenAt === null ? 'Not used yet' : `Used ${whenWords(seenAt)}`}</small>
            </span>
            <button type="button" className="small" onClick={() => void does({ do: 'remove', id })}>
              Remove
            </button>
          </p>
        ))}
        <h2>What happens there</h2>
        <button type="button" className="button left" onClick={() => void does({ do: 'ask' })}>
          A task asks something
        </button>
        <button
          type="button"
          className="button left"
          disabled={!computer?.waiting}
          onClick={() => void does({ do: 'answer' })}
        >
          Answer what waits longest{computer?.waiting ? ` (${computer.waiting})` : ''}
        </button>
        <button
          type="button"
          className="button left"
          disabled={!computer?.stopped}
          onClick={() => void does({ do: 'goOn' })}
        >
          Let Vecdo Bot go on
        </button>
        <button
          type="button"
          className="button left"
          disabled={!computer}
          onClick={() => void does({ do: 'sleep', on: !computer?.asleep })}
        >
          {computer?.asleep ? 'Wake the computer' : 'Let the computer sleep'}
        </button>
        <h2>To try</h2>
        <ul>
          <li>Write to the bot, also in Burmese, and again while it answers. “long” gives a long answer.</li>
          <li>Let it start a task, and stop everything on the phone.</li>
          <li>Let the computer sleep, write something, and wake it.</li>
          <li>Remove the phone while it is open.</li>
        </ul>
      </aside>
    </main>
  )
}
