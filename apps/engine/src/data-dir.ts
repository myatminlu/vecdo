import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { APP } from '@vecdo/protocol'

/** Not a hidden folder: it holds the workspaces, and many tools skip files below a name that starts with a dot. */
export const dataDir = resolve(process.env.VECDO_HOME ?? join(homedir(), APP.id))
