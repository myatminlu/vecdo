import { bridge } from './engine.ts'

// Which computer the app runs on, for the words that the user reads: "this Mac" only on a Mac.

/** Whether the app runs on a Mac, also where there is no app to say it, like in the tests. */
export const onMac = (bridge?.platform ?? 'darwin') === 'darwin'

/** "this Mac" on a Mac, and "this computer" elsewhere, like on Windows. */
export const thisComputer = (mac = onMac) => (mac ? 'this Mac' : 'this computer')

/** Where this computer keeps passwords and keys, as people know it there: "the keychain", but on Windows. */
export const theKeychain = (platform = bridge?.platform) =>
  platform === 'win32' ? 'the Credential Manager of Windows' : 'the keychain'

/** What people call the place that deleted files go to on this computer, and who puts them back from there. */
export const theTrash = (platform: string = bridge?.platform ?? 'darwin') =>
  platform === 'win32'
    ? { trash: 'Recycle Bin', back: 'Windows' }
    : { trash: 'Trash', back: platform === 'darwin' ? 'the Finder' : 'the file manager' }
