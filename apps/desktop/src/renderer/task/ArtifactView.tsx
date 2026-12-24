import type { ArtifactKind } from '@vecdo/protocol'
import { useEffect, useState } from 'react'
import type { EngineState } from '../state/engine-state.ts'
import styles from './ArtifactView.module.css'
import { copySelection } from './copying.ts'
import { Markdown } from './Markdown.tsx'
import { usePageFrame } from './PagePreview.tsx'

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

/**
 * Artifact: a page that an agent showed, beside the chat. HTML in a frame of its own that reaches nothing outside of
 * it, Markdown like an answer. It is read from the notes of the project, where every agent of it can read it too.
 */
export function ArtifactView({
  state,
  projectId,
  chatId,
  name,
  title,
  kind,
  opened,
}: {
  state: EngineState
  projectId: string
  /** The chat that showed it, which may have brought it from another project. */
  chatId?: string | undefined
  name: string
  title: string
  kind: ArtifactKind
  /**
   * What opened it, like its tab, another one each time it is opened: a page that is open already is read again then,
   * because an agent shows a new version of it under the same name.
   */
  opened?: object
}) {
  const [page, setPage] = useState<{ kind: ArtifactKind; text: string } | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const [raw, setRaw] = useState(false)
  const frame = usePageFrame(page?.kind === 'html' ? page.text : null)

  // biome-ignore lint/correctness/useExhaustiveDependencies: a page shown again under the same name is read again
  useEffect(() => {
    let gone = false
    setProblem(null)
    setRaw(false)
    state.client.request('artifact.read', { projectId, name, ...(chatId ? { chatId } : {}) }).then(
      (found) => !gone && setPage(found),
      (error: unknown) => !gone && setProblem(messageOf(error)),
    )
    return () => {
      gone = true
    }
  }, [state, projectId, chatId, name, kind, title, opened])

  const copy = () => {
    if (!page) return
    void navigator.clipboard.writeText(page.text).then(() => {
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    })
  }

  return (
    <div className={styles.view}>
      <div className={styles.bar}>
        <span className={styles.title}>{title}</span>
        <span className={styles.kind}>{kind === 'html' ? 'Page' : 'Document'}</span>
        <span className={styles.space} />
        {kind === 'markdown' && (
          <fieldset className={styles.modeToggle} aria-label="View mode">
            <button
              type="button"
              className={!raw ? styles.modeActive : styles.modeButton}
              aria-pressed={!raw}
              onClick={() => setRaw(false)}
            >
              Preview
            </button>
            <button
              type="button"
              className={raw ? styles.modeActive : styles.modeButton}
              aria-pressed={raw}
              onClick={() => setRaw(true)}
            >
              Raw
            </button>
          </fieldset>
        )}
        <button type="button" className={styles.action} disabled={!page} onClick={copy}>
          {copied ? 'Copied' : kind === 'html' ? 'Copy the HTML' : 'Copy the Markdown'}
        </button>
      </div>
      {problem && <p className={styles.problem}>{problem}</p>}
      {page?.kind === 'html' && frame && (
        <iframe className={styles.frame} title={title} sandbox="allow-scripts" {...frame} />
      )}
      {page?.kind === 'markdown' &&
        (raw ? (
          <pre className={styles.raw}>{page.text}</pre>
        ) : (
          <div
            className={styles.document}
            data-copy-area
            onCopy={(event) => copySelection(event.nativeEvent, event.currentTarget)}
          >
            <Markdown text={page.text} />
          </div>
        ))}
      {!page && !problem && <p className={styles.note}>Opening the page…</p>}
    </div>
  )
}
