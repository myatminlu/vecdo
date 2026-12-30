import { createHash } from 'node:crypto'
import { readFileSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { resolve } from 'node:path'
import { withDrive } from './platform.ts'

/** So many words of a line are looked at, and so many folders that it names: more than one has that anybody reads. */
const WORDS = 200
const FOLDERS = 10
/** Of a longer file, which is no script that anybody reads, its size and its time tell enough. */
const READ = 1_000_000

/**
 * The files that a line names, from the folder of its task or from another folder that it names, each with what is in it
 * now. Two of these are the same only while none of the files was written over: a script in which nothing is to be asked
 * about gives no concern (policy.ts) by which that could be told.
 */
export function filesNamed(line: string, folder: string): string {
  const words = [...new Set(line.split(/[\s'"`;&|<>()=]+/).filter(Boolean))].slice(0, WORDS)
  const from = (base: string) => words.map((word) => resolve(base, withDrive(word.replace(/^~(?=\/|$)/, homedir()))))
  const folders = from(folder).filter((path) => statOf(path)?.isDirectory())
  const paths = new Set([folder, ...folders].slice(0, FOLDERS).flatMap((base) => from(base)))
  return [...paths].flatMap((path) => contentOf(path) ?? []).join('\n')
}

function statOf(path: string) {
  try {
    return statSync(path)
  } catch {
    return undefined
  }
}

function contentOf(path: string): string | null {
  const file = statOf(path)
  if (!file?.isFile()) return null
  if (file.size > READ) return `${path} ${file.size} ${file.mtimeMs}`
  try {
    return `${path} ${createHash('sha256').update(readFileSync(path)).digest('hex')}`
  } catch {
    return `${path} cannot be read`
  }
}
