import { Directory, File, Paths } from 'expo-file-system'
import type { Safe } from '@/data/drawer'
import { forgetRights, sealFile, sealText, unsealFile, unsealText } from '.'

// Where the ideas wait that no computer has yet. Each is a file of the app, closed with a key that the phone made and
// that never leaves it. So nothing of them can be read in a backup, in a copy of these files, or on another phone.

const kept = new Directory(Paths.document, 'ideas')
/** What was opened to be looked at. No backup has it. The system may clear it at any time, and Vecdo does when it starts. */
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
}

const isInbox = ({ name }: Directory | File) => name.endsWith('-Inbox')
/**
 * Of each photo and file that the user takes, the system puts a copy into folders of the app and never removes it, or
 * lets the app read it for good. None is needed any more once the app was closed: what is to be kept is in the safe.
 */
function forgetTaken(): void {
  // On the iPhone the files come into a folder for what is temporary, beside the one of the cache.
  const temporary = new Directory(Paths.cache, '..', '..', 'tmp')
  const inboxes = process.env.EXPO_OS === 'ios' && temporary.exists ? temporary.list() : []
  const copies = [opened, new Directory(Paths.cache, 'ImagePicker'), ...inboxes.filter(isInbox)]
  for (const copy of copies) {
    try {
      if (copy.exists) copy.delete()
    } catch {
      // The next start tries it again.
    }
  }
  forgetRights()
}
// Before anybody can open or take something new.
forgetTaken()
