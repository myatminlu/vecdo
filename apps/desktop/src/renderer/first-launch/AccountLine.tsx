import type { EngineClient } from '@vecdo/client'
import { dropConnect, useConnect } from '../accounts/connecting.ts'
import { Since } from '../accounts/SigningIn.tsx'
import { useSignIns } from '../accounts/sign-ins.ts'
import { Line, Press } from '../parts/Line.tsx'
import { ACCOUNTS } from './AccountStep.tsx'

/**
 * The account that is being connected while the user is at another question, in one line: nobody waits for an install, and
 * nobody wonders either what became of it. `connected`: there is one already, so a missing one needs no word.
 */
export function AccountLine({
  client,
  connected,
  onShow,
}: {
  client: EngineClient
  connected: boolean
  onShow: () => void
}) {
  const connect = useConnect(client)
  const signIn = useSignIns(client).findLast(({ id }) => id === connect?.id)
  if (!connect)
    return connected ? null : (
      <Line mark="asks" buttons={<Press onPress={onShow}>Connect an account</Press>}>
        No account is connected yet.
      </Line>
    )
  if (connect.step === 'done') return null
  const { name } = ACCOUNTS[connect.family]
  if (connect.step === 'failed')
    return (
      <Line mark="failed" buttons={<Press onPress={onShow}>See why</Press>}>
        {name} is not connected.
      </Line>
    )
  const cancel = <Press onPress={() => dropConnect(client)}>Cancel</Press>
  if (connect.step !== 'waits' || !signIn)
    return (
      <Line mark="works" buttons={cancel}>
        {connect.step === 'installs' ? (
          <>
            Installing what {name} needs, <Since at={connect.since} />.
          </>
        ) : (
          `Looking at what ${name} needs.`
        )}{' '}
        Then your browser opens by itself.
      </Line>
    )
  const needsCode = signIn.answer != null && signIn.answer.by !== 'browser'
  return (
    <Line
      mark="asks"
      buttons={
        <>
          <Press onPress={onShow}>{needsCode ? 'Show the code' : 'It shows something else'}</Press>
          {cancel}
        </>
      }
    >
      {needsCode ? (
        `${name} asks for a code.`
      ) : (
        <>
          Your browser is open. Sign in to {name} there, <Since at={signIn.since} />.
        </>
      )}
    </Line>
  )
}
