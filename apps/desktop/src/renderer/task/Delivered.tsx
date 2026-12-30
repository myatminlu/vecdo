import { type ArtifactKind, type Attachment, type Delivered, deliveredLine } from '@vecdo/protocol'
import { useEffect, useReducer, useRef, useState } from 'react'
import iconFile from '../assets/icon-file-14.svg'
import iconFolder from '../assets/icon-folder-14.svg'
import iconFolderOpen from '../assets/icon-folder-open.svg'
import iconHandedOver from '../assets/icon-handed-over.svg'
import iconLink from '../assets/icon-link-14.svg'
import iconProblem from '../assets/icon-problem-12.svg'
import { bridge } from '../engine.ts'
import { PullMark } from '../parts/Pull.tsx'
import { Icon } from '../parts/parts.tsx'
import { type Origin, type ViewedFile, Viewer } from '../parts/Viewer.tsx'
import { kindOfFile, pictureType, textBadge } from '../parts/viewer.ts'
import { pullTip, pullWords, useAsked, useLinkedPull } from '../state/pulls.ts'
import styles from './Delivered.module.css'
import { factsOf, type HandedOver, keptFiles, keyOf, nameOf, pathsOf, titleOf } from './delivered.ts'
import { useFileViewer } from './file-preview.ts'
import type { Locator } from './paths.ts'
import { REVEAL_LABEL, useWhereOf } from './places.tsx'
import type { PlaceInTask } from './steps.ts'

/** Reads a file that a chat keeps, like with `attachment.read`. */
type Read = (id: string) => Promise<{ mediaType: string; data: string }>

/** What the things of a list do when they are opened, in the chat that shows them. */
export interface Opens {
  /** Reads a file that the chat keeps, for the viewer. */
  read?: Read | undefined
  /** Where the originals of the files are, for Show in Finder: of the task that handed them over. */
  locator?: Locator | null | undefined
  /** Opens a page that the agent showed beside the chat. */
  onArtifact?: ((artifact: { name: string; title: string; kind: ArtifactKind }) => void) | undefined
  /** Shows a folder of the task among its files. */
  onShowFolder?: ((place: PlaceInTask) => void) | undefined
}

/**
 * What the agent handed over with an answer, as the owner asked on 2026-12-10: a row for each file, address and page,
 * with what opens it, so that nobody looks for them further up in the chat. A file opens in the viewer, where it also
 * opens in its app; Show in Finder shows its original, once the engine has found it. `inCard`: as the last group of the
 * card of a status, without a frame of its own.
 */
export function DeliveredList({
  handedOver,
  inCard = false,
  read,
  locator = null,
  onArtifact,
  onShowFolder,
}: { handedOver: HandedOver; inCard?: boolean } & Opens) {
  const { items } = handedOver
  const [viewing, setViewing] = useFileViewer(
    items.flatMap((item) => (item.kind === 'file' ? [{ file: item.file, from: item.from ?? null, title: null }] : [])),
    locator,
  )
  const [gone, setGone] = useState<ReadonlySet<string>>(new Set())
  const [, heard] = useReducer((count: number) => count + 1, 0)
  const whereOf = useWhereOf()
  const files = keptFiles(items)

  /** Asks the engine where a file or folder is now, and gives it once it is known. */
  const located = (path: string, then: (found: NonNullable<ReturnType<Locator['known']>>) => void) => {
    const say = () => {
      const found = locator?.known(path)
      if (found) then(found)
      else setGone((now) => new Set(now).add(path))
    }
    if (!locator || locator.known(path) !== undefined) say()
    else locator.want(path, say)
  }
  const reveal = (path: string) => located(path, ({ disk }) => void bridge?.reveal(disk))
  const canReveal = Boolean(bridge?.reveal && locator)

  // What was not where Vecdo could show it may be there again, once the task may have changed its files.
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new locator is what says so
  useEffect(() => setGone(new Set()), [locator])

  // The viewer goes from file to file with the arrows, and shows the original of each: the engine is asked about all
  // of them once it opens.
  const open = viewing !== null
  const paths = pathsOf(items).join('\n')
  useEffect(() => {
    if (!locator || !open) return
    const unknown = paths.split('\n').filter((path) => path && locator.known(path) === undefined)
    const stops = unknown.map((path) => locator.want(path, heard))
    return () => {
      for (const stop of stops) stop()
    }
  }, [locator, open, paths])
  const originOf = (file: ViewedFile): Origin | null => {
    const from = items.find((item) => item.kind === 'file' && item.file.id === file.id)
    const path = from?.kind === 'file' ? from.from : null
    const original = locator && path ? locator.known(path) : null
    return original?.kind === 'file' && bridge?.reveal
      ? { where: whereOf(original.disk), label: REVEAL_LABEL, reveal: () => void bridge?.reveal(original.disk) }
      : null
  }

  /** What a click on the row of a thing does, `null` for one that opens nothing. */
  const opens = (item: Delivered): { label: string; act: () => void } | null => {
    switch (item.kind) {
      case 'file': {
        const kind = kindOfFile(item.file.mediaType, item.file.name)
        if (!read) return null
        return {
          label: kind === 'audio' || kind === 'video' ? 'Play' : 'Preview',
          act: () => setViewing(files.indexOf(item.file)),
        }
      }
      case 'link':
        return {
          label: 'Open',
          act: () => (bridge ? void bridge.open(item.url) : void window.open(item.url, '_blank', 'noopener')),
        }
      case 'page':
        return onArtifact
          ? { label: 'Preview', act: () => onArtifact({ name: item.name, title: item.title, kind: item.artifactKind }) }
          : null
      case 'folder':
        // Among the files of the task when it is one of its folders, else in Finder.
        return canReveal
          ? {
              label: 'Open',
              act: () =>
                located(item.from, ({ task, disk }) =>
                  task && onShowFolder ? onShowFolder({ ...task }) : void bridge?.reveal(disk),
                ),
            }
          : null
      default:
        return null
    }
  }

  return (
    <section className={inCard ? styles.group : styles.card} aria-label={titleOf(handedOver)}>
      <p className={styles.head}>
        <span className={styles.headIcon}>
          <Icon src={iconHandedOver} size={16} colour="var(--text-main)" />
        </span>
        <span className={styles.title}>{titleOf(handedOver)}</span>
        <span className={styles.count} data-copy="skip">
          {items.length}
        </span>
      </p>
      <ul className={styles.rows}>
        {items.map((item) => {
          const open = opens(item)
          const from = item.kind === 'file' || item.kind === 'large' || item.kind === 'folder' ? item.from : null
          const isGone = from !== null && gone.has(from)
          const facts = factsOf(item, whereOf)
          const words = (
            <>
              <Badge item={item} read={read} />
              <span className={styles.words}>
                <span className={styles.name}>{nameOf(item)}</span>
                {(facts || isGone) && (
                  <span className={styles.facts}>
                    {facts}
                    {isGone && <span className={styles.gone}>{facts ? ' · ' : ''}not where Vecdo can show it</span>}
                  </span>
                )}
              </span>
            </>
          )
          // A copy gives a thing in one line, with its whole path or its address, ready for any app, and not the short
          // words of its row.
          const copied = deliveredLine(item)
          return (
            <li key={keyOf(item)} className={item.kind === 'missing' ? styles.missing : styles.row}>
              {open ? (
                <button
                  type="button"
                  className={styles.main}
                  title={item.kind === 'link' ? item.url : (from ?? undefined)}
                  data-copy-text={copied}
                  onClick={open.act}
                >
                  {words}
                  <span className={styles.open} data-copy="skip">
                    {open.label}
                  </span>
                </button>
              ) : (
                <span className={styles.still} title={from ?? undefined} data-copy-text={copied}>
                  {words}
                </span>
              )}
              {from !== null && canReveal && (
                <button type="button" className={styles.reveal} data-copy="skip" onClick={() => reveal(from)}>
                  <Icon src={iconFolderOpen} size={14} colour="var(--text-main)" />
                  {REVEAL_LABEL}
                </button>
              )}
            </li>
          )
        })}
      </ul>
      {viewing !== null && read && (
        <Viewer files={files} start={viewing} read={read} originOf={originOf} onClose={() => setViewing(null)} />
      )}
    </section>
  )
}

/** What a thing is, in front of its name: its picture, the kind of its file, or an icon. */
function Badge({ item, read }: { item: Delivered; read?: Read | undefined }) {
  if (item.kind === 'link') return <LinkBadge url={item.url} />
  if (item.kind === 'file') {
    const kind = kindOfFile(item.file.mediaType, item.file.name)
    if (kind === 'picture') return <Thumb file={item.file} read={read} />
    const badge = textBadge(item.file.mediaType, item.file.name)
    const letters = badge === 'MD' || badge === 'TXT' ? badge : { pdf: 'PDF', audio: '♪', video: '▶' }[kind as string]
    if (letters) return <span className={styles.badge}>{letters}</span>
  }
  const icon = { folder: iconFolder, missing: iconProblem }[item.kind as string] ?? iconFile
  return (
    <span className={styles.badge}>
      <Icon src={icon} size={item.kind === 'missing' ? 12 : 14} colour="var(--text-soft)" />
    </span>
  )
}

/** Where a link leads: for a pull request the mark of how that stands now, as in the words of a chat. */
function LinkBadge({ url }: { url: string }) {
  const pull = useLinkedPull(url)
  const [at, asked] = useAsked()
  return (
    <span
      className={styles.badge}
      title={pull ? pullTip(pull, url, at) : undefined}
      onPointerEnter={pull ? asked : undefined}
    >
      {pull ? (
        <PullMark pull={pull.now} size={15} label={pullWords(pull, at)} />
      ) : (
        <Icon src={iconLink} size={14} colour="var(--text-soft)" />
      )}
    </span>
  )
}

/** A small picture of a file that is one, read only once it comes near the screen, so that a long chat stays light. */
function Thumb({ file, read }: { file: Attachment; read?: Read | undefined }) {
  const box = useRef<HTMLSpanElement>(null)
  const [near, setNear] = useState(false)
  const [picture, setPicture] = useState<string | null>(null)
  useEffect(() => {
    const element = box.current
    if (!element || near) return
    const watcher = new IntersectionObserver((seen) => seen.some((one) => one.isIntersecting) && setNear(true), {
      rootMargin: '240px',
    })
    watcher.observe(element)
    return () => watcher.disconnect()
  }, [near])
  useEffect(() => {
    if (!near || !read) return
    let gone = false
    read(file.id).then(
      ({ mediaType, data }) => !gone && setPicture(`data:${pictureType(mediaType, file.name)};base64,${data}`),
      () => {}, // its icon then
    )
    return () => {
      gone = true
    }
  }, [near, read, file.id, file.name])
  return (
    <span ref={box} className={styles.badge}>
      {picture ? (
        <img className={styles.thumb} src={picture} alt="" draggable={false} />
      ) : (
        <Icon src={iconFile} size={14} colour="var(--text-soft)" />
      )}
    </span>
  )
}
