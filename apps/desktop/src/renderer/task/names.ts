import type { Account } from '@vecdo/protocol'
import { useCallback, useMemo, useRef } from 'react'
import { keepSame, sameDeep } from '../state/same.ts'
import type { NameOf } from './Conversation.tsx'

/** Whether a chat shows two versions of an account the same way. What it has left and has spent, a chat does not show. */
const isShownSame = (a: Account, b: Account) =>
  a.label === b.label && a.family === b.family && sameDeep(a.info?.models, b.info?.models)

/** How a chat calls its accounts, the same until a chat would call one otherwise, so that it is not drawn again. */
export function useNames(accounts: Account[]): NameOf {
  const last = useRef(accounts)
  last.current = useMemo(() => keepSame(last.current, accounts, isShownSame), [accounts])
  const known = last.current
  return useCallback(
    (id) => {
      const account = known.find((one) => one.id === id) ?? null
      return { account, name: account?.label ?? 'An account that was removed' }
    },
    [known],
  )
}
