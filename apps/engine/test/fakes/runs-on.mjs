import { existsSync } from 'node:fs'
import { dirname } from 'node:path'

// Only runs, until its file is gone: node runs-on.mjs <file>
// So a test ends what an agent or an installer left running by taking its file away, and never by its number. On Windows
// that has ended with its job long before, and Windows gives the number to another program soon. Two tests that killed
// "what is left" by its number ended the git of two others beside them in that way, with the code 1 and without a word
// (run 53182357375).
const [file] = process.argv.slice(2)
// Who starts this writes the file only then, with the number in it.
let wasThere = false
setInterval(() => {
  if (existsSync(file)) wasThere = true
  else if (wasThere || !existsSync(dirname(file))) process.exit()
}, 100)
