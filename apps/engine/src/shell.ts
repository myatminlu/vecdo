/** One program call inside a shell command, with the text that a heredoc feeds to it. */
export interface Call {
  words: string[]
  stdin: string
}

/**
 * Finds the program calls in a shell command. Quoted text and the content of files that are written stay what they
 * are, so `git commit -m "explain git push"` is one call of `git commit`. Not a complete shell: it only has to be good
 * enough to see what an agent is about to do.
 */
export function callsIn(text: string): Call[] {
  const calls: Call[] = []
  let call: Call = { words: [], stdin: '' }
  let word: string | null = null
  let heredocs: { end: string; tabs: boolean; call: Call }[] = []

  const endWord = () => {
    if (word !== null) call.words.push(word)
    word = null
  }
  const endCall = () => {
    endWord()
    if (call.words.length) calls.push(call)
    call = { words: [], stdin: '' }
  }
  const add = (more: string) => {
    word = (word ?? '') + more
  }

  for (let i = 0; i < text.length; i++) {
    const c = text.charAt(i)
    const next = text.charAt(i + 1)
    if (c === '\\') {
      if (next !== '\n') add(next)
      i++
    } else if (c === "'") {
      const end = indexOrEnd(text, "'", i + 1)
      add(text.slice(i + 1, end))
      i = end
    } else if (c === '"') {
      const end = endOfDoubleQuotes(text, i)
      const inside = text.slice(i + 1, end)
      for (const inner of substitutionsIn(inside)) calls.push(...callsIn(inner))
      add(inside.replace(/\\(["\\$`])/g, '$1'))
      i = end
    } else if (c === '$' && next === '(') {
      const end = endOfParentheses(text, i + 1)
      calls.push(...callsIn(text.slice(i + 2, end)))
      add('$()')
      i = end
    } else if (c === '`') {
      const end = indexOrEnd(text, '`', i + 1)
      calls.push(...callsIn(text.slice(i + 1, end)))
      add('$()')
      i = end
    } else if (c === '#' && word === null) {
      i = indexOrEnd(text, '\n', i) - 1
    } else if (c === '<' && next === '<' && text.charAt(i + 2) !== '<') {
      const match = /^<<(-?)\s*(['"]?)([\w.-]+)\2/.exec(text.slice(i))
      endWord()
      if (match) heredocs.push({ end: match[3] ?? '', tabs: match[1] === '-', call })
      i += (match?.[0].length ?? 2) - 1
    } else if (c === '\n') {
      endCall()
      for (const { end, tabs, call: reader } of heredocs) {
        const lines = text.slice(i + 1).split('\n')
        const last = lines.findIndex((line) => (tabs ? line.trimStart() : line) === end)
        const body = lines.slice(0, last === -1 ? undefined : last)
        reader.stdin += body.join('\n')
        i += [...body, end].join('\n').length + 1
      }
      heredocs = []
    } else if (c === '>' || c === '<') {
      if (word !== null && /^\d+$/.test(word)) word = null
      endWord()
      i += /^&[\d-]*/.exec(text.slice(i + 1))?.[0].length ?? 0 // like 2>&1
    } else if (c === '&' && next === '>') {
      endWord()
    } else if (';&|()'.includes(c)) {
      endCall()
    } else if (/\s/.test(c)) {
      endWord()
    } else {
      add(c)
    }
  }
  endCall()
  return calls
}

function indexOrEnd(text: string, what: string, from: number): number {
  const index = text.indexOf(what, from)
  return index === -1 ? text.length : index
}

function endOfDoubleQuotes(text: string, start: number): number {
  for (let i = start + 1; i < text.length; i++) {
    if (text[i] === '\\') i++
    else if (text[i] === '"') return i
    else if (text[i] === '$' && text[i + 1] === '(') i = endOfParentheses(text, i + 1)
  }
  return text.length
}

function endOfParentheses(text: string, start: number): number {
  let depth = 0
  for (let i = start; i < text.length; i++) {
    if (text[i] === '\\') i++
    else if (text[i] === "'") i = indexOrEnd(text, "'", i + 1)
    else if (text[i] === '"') i = endOfDoubleQuotes(text, i)
    else if (text[i] === '(') depth++
    else if (text[i] === ')' && --depth === 0) return i
  }
  return text.length
}

function substitutionsIn(text: string): string[] {
  const found: string[] = []
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '\\') i++
    else if (text[i] === '$' && text[i + 1] === '(') {
      const end = endOfParentheses(text, i + 1)
      found.push(text.slice(i + 2, end))
      i = end
    } else if (text[i] === '`') {
      const end = indexOrEnd(text, '`', i + 1)
      found.push(text.slice(i + 1, end))
      i = end
    }
  }
  return found
}

/** Codex wraps every command in a shell. The user wants to see the command. */
export function withoutShell(command: string): string {
  const [call, ...others] = callsIn(command)
  const [shell = '', option = '', inner] = call?.words ?? []
  return others.length === 0 && /\/(ba|z)?sh$/.test(shell) && /^-l?c$/.test(option) && inner ? inner : command
}

/** The command without the way to the workspace, where it starts anyway. */
export function withoutWay(command: string, workspace: string): string {
  const start = [`cd ${workspace}`, `cd "${workspace}"`, `cd '${workspace}'`].find((way) => command.startsWith(way))
  const rest = start && /^\s*(?:&&|;|\n)\s*(.+)$/s.exec(command.slice(start.length))
  return rest ? (rest[1] ?? command) : command
}
