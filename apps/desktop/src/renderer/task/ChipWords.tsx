import type { Attachment, SharedFolder, TextChip } from '@vecdo/protocol'
import { type ClipboardEvent, type ReactNode, type RefObject, useEffect, useRef, useState } from 'react'
import iconCopy from '../assets/icon-copy.svg'
import iconFolderOpen from '../assets/icon-folder-open.svg'
import iconHide from '../assets/icon-hide.svg'
import iconShow from '../assets/icon-show.svg'
import chipStyles from '../composer/Chip.module.css'
import { type Chip, CLIP_TYPE, clipOf, keptFile, plainOf } from '../composer/chips.ts'
import { partsOfNode, shortName } from '../composer/editor.ts'
import { bridge } from '../engine.ts'
import { Menu } from '../parts/Menu.tsx'
import { bytesOf, kindOfFile } from '../parts/viewer.ts'
import { Linked } from './Markdown.tsx'
import { REVEAL_LABEL } from './places.tsx'
import { type SecretActions, useSecret } from './Secret.tsx'

// The words of a sent message with its files and folders as chips in their places, like in the composer, as the owner
// chose on 2026-12-10 (1A): they are selected and copied with the words, and pasted as the same files and folders.

/** The chip of a part of the words: of a file of the message, of one of its folders, or of a secret of its task. */
function chipOf(
  chip: TextChip,
  attachments: Attachment[],
  folders: SharedFolder[],
  secrets: SecretActions | null,
): Chip | null {
  // Its file is the engine's, which says where it is when asked.
  if (chip.secret) return { k: 'secret', chatId: secrets?.chatId ?? '', name: chip.secret, path: '' }
  if (chip.attachment) {
    const file = attachments.find(({ id }) => id === chip.attachment)
    return file ? { k: 'file', id: file.id, name: file.name } : null
  }
  const folder = folders.find(({ path }) => path === chip.folder)
  return folder ? { k: 'folder', path: folder.path } : null
}

/** The files and folders that the words name in their places, which the bubble does not show above them again. */
export function named(chips: TextChip[]): { attachments: Set<string>; folders: Set<string> } {
  return {
    attachments: new Set(chips.flatMap(({ attachment }) => (attachment ? [attachment] : []))),
    folders: new Set(chips.flatMap(({ folder }) => (folder ? [folder] : []))),
  }
}

/**
 * Words with chips. A click on a file opens it in the viewer; on a folder, a menu shows it in Finder or copies its path.
 * Copying a selection puts the chips on the clipboard as Vecdo's composers read them, next to plain words.
 */
export function ChipWords({
  text,
  chips,
  attachments,
  folders,
  read,
  onView,
  secrets = null,
}: {
  text: string
  chips: TextChip[]
  attachments: Attachment[]
  folders: SharedFolder[]
  /** For a secret of the task in the words, which shows or copies for a moment. */
  secrets?: SecretActions | null
  read?: ((id: string) => Promise<{ mediaType: string; data: string }>) | undefined
  /** Opens a file of the message in the viewer. */
  onView: (id: string) => void
}) {
  const [menu, setMenu] = useState<{ path: string; element: HTMLElement } | null>(null)
  const [secretMenu, setSecretMenu] = useState<{ name: string; element: HTMLElement } | null>(null)
  const anchor = useRef<HTMLElement | null>(null)
  const nodes: ReactNode[] = []
  let at = 0
  for (const chip of chips) {
    const found = chipOf(chip, attachments, folders, secrets)
    if (!found || chip.at < at) continue
    if (chip.at > at) nodes.push(<Linked key={`w${at}`} text={text.slice(at, chip.at)} />)
    nodes.push(
      <ChipOfWords
        key={`c${chip.at}`}
        chip={found}
        file={found.k === 'file' ? (attachments.find(({ id }) => id === found.id) ?? null) : null}
        detail={found.k === 'folder' ? (folders.find(({ path }) => path === found.path) ?? null) : null}
        read={read}
        onClick={(element) => {
          if (found.k === 'file') return onView(found.id)
          anchor.current = element
          if (found.k === 'secret') return setSecretMenu({ name: found.name, element })
          setMenu({ path: found.path, element })
        }}
      />,
    )
    at = chip.at + chip.length
  }
  if (at < text.length) nodes.push(<Linked key={`w${at}`} text={text.slice(at)} />)

  const copy = (event: ClipboardEvent<HTMLSpanElement>) => {
    const selection = document.getSelection()
    if (!selection || selection.rangeCount === 0 || selection.isCollapsed) return
    const range = selection.getRangeAt(0)
    const parts = partsOfNode(range.cloneContents(), false)
    if (!parts.some((part) => typeof part !== 'string')) return
    event.preventDefault()
    event.clipboardData.setData(
      'text/plain',
      plainOf(parts, (id) => keptFile(id)?.from ?? null, bridge?.home ?? null),
    )
    event.clipboardData.setData(CLIP_TYPE, clipOf(parts))
  }

  return (
    <span onCopy={copy}>
      {nodes}
      {menu && (
        <Menu
          anchor={anchor}
          width={240}
          sections={[
            {
              key: 'folder',
              heading: menu.path,
              searched: false,
              rows: [
                ...(bridge?.reveal
                  ? [
                      {
                        key: 'reveal',
                        icon: iconFolderOpen,
                        name: REVEAL_LABEL,
                        onPick: () => void bridge?.reveal(menu.path),
                      },
                    ]
                  : []),
                {
                  key: 'copy',
                  icon: iconCopy,
                  name: 'Copy path',
                  onPick: () => void navigator.clipboard.writeText(menu.path),
                },
              ].map((row) => ({
                ...row,
                onPick: () => {
                  setMenu(null)
                  row.onPick()
                },
              })),
            },
          ]}
          onClose={() => setMenu(null)}
        />
      )}
      {secretMenu && (
        <SecretMenu anchor={anchor} name={secretMenu.name} actions={secrets} onClose={() => setSecretMenu(null)} />
      )}
    </span>
  )
}

/**
 * What a secret in the words offers: its value for 10 seconds in the menu, Copy, which leaves the clipboard after a
 * minute, and Show in Finder.
 */
function SecretMenu({
  anchor,
  name,
  actions,
  onClose,
}: {
  anchor: RefObject<HTMLElement | null>
  name: string
  actions: SecretActions | null
  onClose: () => void
}) {
  const secret = useSecret(name, actions)
  const heading =
    secret.value !== null
      ? `${secret.value} · hides in ${secret.left} s`
      : secret.copied
        ? 'Copied · it leaves the clipboard in 60 s'
        : (secret.problem ?? `🔑 ${name} · only the agent of this task reads it`)
  return (
    <Menu
      anchor={anchor}
      width={300}
      sections={[
        {
          key: 'secret',
          heading,
          searched: false,
          rows: [
            {
              key: 'show',
              icon: secret.value === null ? iconShow : iconHide,
              name: secret.value === null ? 'Show for 10 seconds' : 'Hide',
              onPick: () => void (secret.value === null ? secret.show() : secret.hide()),
            },
            { key: 'copy', icon: iconCopy, name: 'Copy', onPick: () => void secret.copy() },
            ...(bridge?.reveal
              ? [{ key: 'reveal', icon: iconFolderOpen, name: REVEAL_LABEL, onPick: () => void secret.reveal() }]
              : []),
          ],
        },
      ]}
      onClose={onClose}
    />
  )
}

/** A chip in the words of a sent message: like one of the composer, without ✕. */
function ChipOfWords({
  chip,
  file,
  detail,
  read,
  onClick,
}: {
  chip: Chip
  file: Attachment | null
  detail: SharedFolder | null
  read?: ((id: string) => Promise<{ mediaType: string; data: string }>) | undefined
  onClick: (element: HTMLElement) => void
}) {
  const picture = usePicture(file, read)
  const name =
    chip.k === 'file' || chip.k === 'secret' ? chip.name : (chip.path.split('/').filter(Boolean).at(-1) ?? chip.path)
  const title =
    chip.k === 'file'
      ? chip.name
      : chip.k === 'secret'
        ? `${chip.name}\nA secret of this task: only its agent reads it, never the chat.`
        : `${chip.path}${detail ? `\n${detail.files} files · read where it is` : ''}`
  return (
    // biome-ignore lint/a11y/useSemanticElements: a chip that sits in the words like one of them, which a button cannot
    <span
      className={`${chipStyles.chip} ${chipStyles.onBubble} ${chip.k === 'file' ? chipStyles.chipFile : chip.k === 'secret' ? chipStyles.chipSecret : chipStyles.chipFolder}`}
      data-chip={JSON.stringify(chip)}
      role="button"
      tabIndex={0}
      title={title}
      onClick={(event) => onClick(event.currentTarget)}
      onKeyDown={(event) => {
        if (event.key !== 'Enter' && event.key !== ' ') return
        event.preventDefault()
        onClick(event.currentTarget)
      }}
    >
      {picture ? (
        <img className={chipStyles.chipPicture} src={picture} alt="" aria-hidden />
      ) : (
        <span className={chipStyles.chipIcon} aria-hidden />
      )}
      <span className={chipStyles.chipName}>{shortName(name)}</span>
    </span>
  )
}

/** A short address of the picture of a file, while it is shown; `null` for other files. */
function usePicture(
  file: Attachment | null,
  read?: ((id: string) => Promise<{ mediaType: string; data: string }>) | undefined,
): string | null {
  const [url, setUrl] = useState<string | null>(null)
  const isPicture = file !== null && kindOfFile(file.mediaType, file.name) === 'picture'
  useEffect(() => {
    if (!isPicture || !file || !read) return
    let gone = false
    let made: string | null = null
    read(file.id).then(
      ({ mediaType, data }) => {
        if (gone) return
        made = URL.createObjectURL(new Blob([bytesOf(data)], { type: mediaType }))
        setUrl(made)
      },
      () => {}, // its icon then
    )
    return () => {
      gone = true
      if (made) URL.revokeObjectURL(made)
    }
  }, [file, isPicture, read])
  return url
}
