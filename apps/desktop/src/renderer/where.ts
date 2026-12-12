import { bridge } from './engine.ts'

// Which computer the app runs on, for the words that the user reads: "this Mac" only on a Mac.

/** Whether the app runs on a Mac, also where there is no app to say it, like in the tests. */
export const onMac = (bridge?.platform ?? 'darwin') === 'darwin'

/** "this Mac" on a Mac, and "this computer" elsewhere, like on Windows. */
export const thisComputer = (mac = onMac) => (mac ? 'this Mac' : 'this computer')
