import type { EngineClient } from '@vecdo/client'
import { useEffect, useState } from 'react'
import { EngineState } from './engine-state.ts'

/**
 * What the window shows of the engine, also while it connects again, like after the engine was started anew: a new
 * connection takes the place of the one before it only once it has told what there is. Until then all stays as it is,
 * because an empty window in between would take the message box away from somebody who writes.
 */
export function useSteadyState(newest: EngineClient): EngineState {
  const [state, setState] = useState(() => new EngineState(newest))
  useEffect(() => {
    if (state.client === newest) return
    const next = new EngineState(newest)
    let shown = false
    let gone = false
    void newest.closed.then(() => {
      gone = true
    })
    const show = () => {
      // One that was lost meanwhile has nothing to show: the app connects once more.
      if (gone) return
      shown = true
      setState(next)
    }
    // What it could not tell, the window says once it shows it.
    next.start().then(show, show)
    return () => {
      gone = true
      if (!shown) next.stop()
    }
  }, [state, newest])
  return state
}
