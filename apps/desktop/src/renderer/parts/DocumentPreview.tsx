import { useMemo } from 'react'
import { copySelection } from '../task/copying.ts'
import { Markdown } from '../task/Markdown.tsx'
import { usePageFrame } from '../task/PagePreview.tsx'
import styles from './Viewer.module.css'
import { bytesOf, type previewFormat, TEXT_SHOWN, tableOf } from './viewer.ts'

/** Render HTML only in Vecdo's isolated page frame. Never inject the document into the app. */
export function DocumentPreview({
  format,
  data,
  name,
}: {
  format: ReturnType<typeof previewFormat>
  data: string
  name: string
}) {
  const source = useMemo(() => new TextDecoder().decode(bytesOf(data)), [data])
  const frame = usePageFrame(format === 'html' ? source : null)
  if (format === 'html')
    return frame ? (
      <iframe className={styles.documentFrame} title={name} sandbox="allow-scripts" {...frame} />
    ) : (
      <p className={styles.quiet}>Opening the page…</p>
    )
  const text = source.slice(0, TEXT_SHOWN)
  const cut = source.length > text.length
  if (format === 'markdown')
    return (
      <div
        className={styles.document}
        data-copy-area
        onCopy={(event) => copySelection(event.nativeEvent, event.currentTarget)}
      >
        <Markdown text={text} />
        {cut && <p>Preview truncated.</p>}
      </div>
    )
  if (format === 'csv' || format === 'tsv') {
    const table = tableOf(text, format === 'csv' ? ',' : '\t')
    return (
      <div className={styles.document}>
        <table>
          <tbody>
            {table.rows.map((row, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: static rows in file order
              <tr key={i}>
                {row.map((cell, j) => (
                  // biome-ignore lint/suspicious/noArrayIndexKey: static columns in file order
                  <td key={j}>{cell}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
        {(cut || table.cut) && <p>Preview truncated. Switch to code to see more.</p>}
      </div>
    )
  }
  let shown = text
  if (format === 'json' && !cut) {
    try {
      shown = JSON.stringify(JSON.parse(text), null, 2)
    } catch {
      /* Keep malformed documents readable. */
    }
  }
  return (
    <pre className={styles.text}>
      {shown}
      {cut ? '\n… Preview truncated.' : ''}
    </pre>
  )
}
