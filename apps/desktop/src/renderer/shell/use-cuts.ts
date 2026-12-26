import type { EngineClient } from '@vecdo/client'
import { useInstalls } from '../accounts/installs.ts'
import { useSignIns } from '../accounts/sign-ins.ts'
import { cutsOff } from './update-plan.ts'

/** What a restart of Vecdo would cut off now, wherever in this window it began, for the question before every restart. */
export const useCuts = (client: EngineClient): string | null =>
  cutsOff({ signIns: useSignIns(client).length, installs: useInstalls(client) })
