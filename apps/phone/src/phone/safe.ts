import { Directory, File, Paths } from 'expo-file-system'
import type { Safe } from '@/data/drawer'
import { forgetRights, nameOf, sealFile, sealText, unsealFile, unsealText } from '.'
import { isPicking } from './pick'

// Where the ideas wait that no computer has yet. Each is a file of the app, closed with a key that the phone made and
// that never leaves it. So nothing of them can be read in a backup, in a copy of these files, or on another phone.

const kept = new Directory(Paths.document, 'ideas')
/** What was opened to be looked at. No backup has it, and it goes once nobody looks at it any more. */
const opened = new Directory(Paths.cache, 'ideas')

const placeOf = (name: string) => {
  kept.create({ intermediates: true, idempotent: true })
  return new File(kept, name).uri
}

export const safe: Safe = {
  names() {
    if (!kept.exists) return []
    // One that ends in `~` was not written to its end.
    return kept
      .list()
      .map(({ name }) => name)
      .filter((name) => !name.endsWith('~'))
  },
  read: (name) => unsealText(placeOf(name)),
  write: async (name, text) => sealText(text, placeOf(name)),
  take: async (name, uri) => sealFile(uri, placeOf(name)),
  async give(name) {
    opened.create({ intermediates: true, idempotent: true })
    const { uri } = new File(opened, name)
    await unsealFile(placeOf(name), uri)
    return uri
  },
  remove(name) {
    const file = new File(kept, name)
    if (file.exists) file.delete()
  },
  tidy(shown) {
    if (!isPicking()) tidy(shown)
  },
}

const isInbox = (one: Directory | File): one is Directory => one instanceof Directory && one.name.endsWith('-Inbox')
/** What is in a folder. This runs before the app begins, so one that cannot be looked into must not end it. */
function inside(folder: Directory): (Directory | File)[] {
  try {
    return folder.exists ? folder.list() : []
  } catch {
    return []
  }
}
/**
 * Of each photo and file that the user takes, the system puts a copy into folders of the app and never removes it. Those
 * that nothing shows any more go: what is to be kept is in the safe.
 */
function tidy(shown: readonly string[]): void {
  // The same letters, however the system wrote them: some of Burmese it keeps in two ways.
  const names = new Set(shown.map((uri) => nameOf(uri).normalize()))
  // On the iPhone the files come into a folder for what is temporary, beside the one of the cache.
  const temporary = new Directory(Paths.cache, '..', '..', 'tmp')
  const inboxes = process.env.EXPO_OS === 'ios' ? inside(temporary).filter(isInbox) : []
  for (const folder of [opened, new Directory(Paths.cache, 'ImagePicker'), ...inboxes]) {
    for (const copy of inside(folder)) {
      try {
        if (!names.has(copy.name.normalize())) copy.delete()
      } catch {
        // The next time tries it again.
      }
    }
  }
}
// Before anybody can open or take something new, nothing is shown.
tidy([])
forgetRights()
