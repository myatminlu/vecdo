import type { Attachment } from '@vecdo/protocol'
import { createContext, useContext, useState } from 'react'
import type { Origin, ViewedFile } from '../parts/Viewer.tsx'
import type { Locator } from './paths.ts'
import type { Shown } from './shown.ts'

export interface ChatPreview {
  files: readonly Shown[]
  start: number
  locator: Locator | null
  read?: ((id: string) => Promise<{ mediaType: string; data: string; path?: string | undefined }>) | undefined
  originOf?: ((file: ViewedFile) => Origin | null) | undefined
}

export const OpenPreview = createContext<((preview: ChatPreview) => void) | null>(null)

/** A task opens the file next to its chat. Outside a task, keep the full-window viewer. */
export function useFileViewer(files: readonly Shown[] | readonly Attachment[], locator?: Locator | null) {
  const open = useContext(OpenPreview)
  const [viewing, setViewing] = useState<number | null>(null)
  const view = (start: number | null) => {
    if (start === null || !open) return setViewing(start)
    open({
      files: files.map((item) => ('file' in item ? item : { file: item, from: null, title: null })),
      start,
      locator: locator ?? null,
    })
  }
  return [viewing, view] as const
}
