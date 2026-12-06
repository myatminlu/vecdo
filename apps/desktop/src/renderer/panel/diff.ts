import type { FileChange } from '@vecdo/protocol'

// The changes of a task as the tool panel and a diff tab show them, without React, so that tests can check them.

/** One line of a diff: the same in both versions, added, or removed, with its numbers in the old and the new file. */
export interface DiffLine {
  kind: 'same' | 'added' | 'removed'
  old: number | null
  new: number | null
  text: string
}

/** The lines of a patch of one file, from `git diff`. The lines of `@@` start the numbers again; the rest is left out. */
export function diffLines(patch: string): DiffLine[] {
  const lines: DiffLine[] = []
  let oldNumber = 0
  let newNumber = 0
  let inHunk = false
  for (const line of patch.split('\n')) {
    const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line)
    if (hunk) {
      oldNumber = Number(hunk[1])
      newNumber = Number(hunk[2])
      inHunk = true
      continue
    }
    if (!inHunk || line.startsWith('\\')) continue // "\ No newline at end of file"
    if (line.startsWith('diff --git')) {
      inHunk = false
      continue
    }
    // An empty line of the file is a space in a patch; an empty line is only the end of the patch.
    if (line.startsWith('+')) lines.push({ kind: 'added', old: null, new: newNumber++, text: line.slice(1) })
    else if (line.startsWith('-')) lines.push({ kind: 'removed', old: oldNumber++, new: null, text: line.slice(1) })
    else if (line.startsWith(' ')) lines.push({ kind: 'same', old: oldNumber++, new: newNumber++, text: line.slice(1) })
  }
  return lines
}

/** The lines of a file that the task has not changed, numbered as they are. The end of its last line adds no line. */
export function fileLines(text: string): DiffLine[] {
  const lines = text.split('\n')
  if (lines.length > 1 && lines.at(-1) === '') lines.pop()
  return lines.map((line, index) => ({ kind: 'same', old: null, new: index + 1, text: line }))
}

/** The name and the folder of a changed file, like "page.tsx" in "app/product/[slug]", or "Top folder". */
export function nameAndFolder(path: string): { name: string; folder: string } {
  const parts = path.split('/')
  const name = parts.pop() ?? path
  return { name, folder: parts.length > 0 ? parts.join('/') : 'Top folder' }
}

/** Like "+11" and "−8" for all the files together. Files that are not text count no lines. */
export function totals(files: FileChange[]): { added: number; removed: number } {
  return files.reduce(
    (sum, file) => ({ added: sum.added + (file.added ?? 0), removed: sum.removed + (file.removed ?? 0) }),
    { added: 0, removed: 0 },
  )
}

/**
 * The lines of the new file that a selection of diff lines is about, for "Ask about these lines". Removed lines have no
 * number in the new file, so they count as the line after them. `null` when nothing of the new file is selected.
 */
export function aboutLines(lines: DiffLine[], from: number, to: number): { from: number; to: number } | null {
  const [start, end] = from <= to ? [from, to] : [to, from]
  const numbers = lines.slice(start, end + 1).flatMap((line, index) => {
    if (line.new !== null) return [line.new]
    // The next line that the new file has.
    const next = lines.slice(start + index + 1).find((later) => later.new !== null)
    return next?.new ? [next.new] : []
  })
  if (numbers.length === 0) return null
  return { from: Math.min(...numbers), to: Math.max(...numbers) }
}
