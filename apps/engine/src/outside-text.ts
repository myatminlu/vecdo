import type { ToolKind } from '@vecdo/protocol'

// Which steps of an agent read text from outside: a page of the web, an issue, what a server of others says. Somebody
// else wrote that text, and it may want something of the agent, so a task that read it is marked (authority.ts), and
// Vecdo Bot lets less of it go on by itself. A page of this computer is the user's own work. Rather once too often: what
// a mark costs is a question to the user. It does not see all of it: a program that reads a page by itself, or a
// package that is installed, says nothing of what it read.

/** An address that is not of this computer. */
const ELSEWHERE =
  /\b(?:https?|ftp|wss?):\/\/(?!(?:[^/\s@]*@)?(?:localhost|127\.\d+\.\d+\.\d+|0\.0\.0\.0|\[::1?\]|[\w-]+\.localhost)(?=[:/?#\s"'`)]|$))/i
/** Programs that show a page. */
const SHOWS = /(?:^|[\s;&|(`"'/])(?:curl|wget|xh|xhs|https?|lynx|w3m|links|aria2c)(?:\.exe)?\s/i
const POWERSHELL = /\b(?:invoke-webrequest|invoke-restmethod|iwr|irm)\b/i
/** What of GitHub has words of others: issues, comments, reviews and what a search finds. */
const GITHUB =
  /(?:^|[\s;&|(`"'/])(?:gh|glab)\s+(?:(issue|pr|mr|gist|release|discussion)\s+(view|list|status|diff)|search\s|api\s)/i
const JSON_FIELDS = /--json[\s=]+["']?([\w,]+)/i
const WORDS_OF_OTHERS = /body|comments|reviews|title|text|author/i

/**
 * What of outside a step reads, in a word for the user, `null` when it reads nothing from there. `title`: as the
 * adapter shows it: the command, or the server and the tool. `hub`: the name of Vecdo's own server, whose tools say it
 * themselves when they read a page.
 */
export function readsOutside(kind: ToolKind, title: string, hub: string): string | null {
  if (kind === 'web') return 'the web'
  if (kind === 'other') {
    const server = /^([^:\n]{1,60}): \S/.exec(title)?.[1]
    return server && server !== hub ? server : null
  }
  if (kind !== 'command') return null
  const github = GITHUB.exec(title)
  if (github) {
    // Only its state, its branch or its checks, like `gh pr view --json state`.
    const fields = JSON_FIELDS.exec(title)?.[1]
    if (!fields || WORDS_OF_OTHERS.test(fields)) return 'GitHub'
  }
  if (!SHOWS.test(title) && !POWERSHELL.test(title)) return null
  // Without an address in clear words, nobody can tell which page it is.
  return ELSEWHERE.test(title) || !/\b(?:https?:\/\/)?(?:localhost|127\.\d|0\.0\.0\.0|\[::1?\])/i.test(title)
    ? 'the web'
    : null
}
