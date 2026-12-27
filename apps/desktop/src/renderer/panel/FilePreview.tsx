import { useContext, useEffect, useState } from 'react'
import { lastName } from '../../shared/paths.ts'
import { type ViewedFile, Viewer } from '../parts/Viewer.tsx'
import type { EngineState } from '../state/engine-state.ts'
import { OpenPreview } from '../task/file-preview.ts'
import { diskPathOf, REVEAL_LABEL, TaskPlaces, useOnDisk, useWhereOf } from '../task/places.tsx'
import { useOrigins } from '../task/ShownFiles.tsx'
import type { FileTab } from './pages.ts'

export function FilePreview({
  state,
  workspaceId,
  page,
  version,
  onClose,
}: {
  state: EngineState
  workspaceId: string
  page: FileTab
  version: number
  onClose: () => void
}) {
  const open = useContext(OpenPreview)
  const chat = page.kind === 'attachment' ? page.preview : null
  const task = page.kind === 'workspace' ? page.file : null
  const originOf = useOrigins(chat?.locator ?? null, chat?.files ?? [])
  const onDisk = useOnDisk()
  const places = useContext(TaskPlaces)
  const whereOf = useWhereOf()
  const fileKey = `${workspaceId}:${page.name}`
  const [loaded, setLoaded] = useState<
    { key: string; error: string } | { key: string; file: ViewedFile; data: string; version: number } | null
  >(null)
  useEffect(() => {
    if (!task) return
    let gone = false
    setLoaded((now) => (now && now.key === fileKey ? now : null))
    const { repository, path } = task
    state.client
      .request('workspace.read', { id: workspaceId, path, ...(repository ? { repository } : {}), preview: true })
      .then(
        ({ preview }) => {
          if (gone) return
          if (!preview) return setLoaded({ key: fileKey, error: 'This file cannot be previewed.' })
          const { mediaType, size, data } = preview
          setLoaded({ key: fileKey, file: { id: page.name, name: lastName(path), mediaType, size }, data, version })
        },
        (error: unknown) =>
          !gone && setLoaded({ key: fileKey, error: error instanceof Error ? error.message : String(error) }),
      )
    return () => {
      gone = true
    }
  }, [state, workspaceId, task, page.name, version, fileKey])
  if (chat)
    return (
      <Viewer
        key={chat.read ? 'draft' : 'sent'}
        inline
        files={chat.files.map(({ file }) => file)}
        start={chat.start}
        onNavigate={(start) => open?.({ ...chat, start })}
        read={chat.read ?? ((id) => state.client.request('attachment.read', { id }))}
        originOf={chat.originOf ?? originOf}
        onClose={onClose}
      />
    )
  if (!task || !loaded || loaded.key !== fileKey) return <p role="status">Loading…</p>
  if ('error' in loaded) return <p role="status">{loaded.error}</p>
  const { repository, path } = task
  const disk = diskPathOf(places, repository, path)
  return (
    <Viewer
      key={`${loaded.key}:${loaded.version}`}
      inline
      files={[loaded.file]}
      start={0}
      read={async () => ({ mediaType: loaded.file.mediaType, data: loaded.data })}
      originOf={() =>
        disk && onDisk
          ? { where: whereOf(disk), label: REVEAL_LABEL, reveal: () => onDisk.reveal(repository, path) }
          : null
      }
      onClose={onClose}
    />
  )
}
