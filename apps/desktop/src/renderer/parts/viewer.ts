// How the viewer of the files of a message shows them, without React, so that tests can check it.

/**
 * A picture the window can draw, a recording it can play, a PDF that Chromium shows, a text it can show, or another
 * file, which opens in its own app.
 */
export type FileKind = 'picture' | 'video' | 'audio' | 'pdf' | 'text' | 'other'

const TEXT_NAMES =
  /\.(txt|md|markdown|csv|tsv|json|jsonl|xml|ya?ml|toml|ini|log|env\.example|sql|html?|css|[cm]?[jt]sx?|py|rb|go|rs|java|kt|swift|sh|diff|patch)$/i

const VIDEO_NAMES = /\.(mp4|m4v|mov|webm)$/i
const AUDIO_NAMES = /\.(mp3|m4a|wav|ogg|aac|flac)$/i
const PREVIEWABLE =
  /\.(html?|md|markdown|csv|tsv|json|txt|log|pdf|png|jpe?g|gif|webp|avif|bmp|ico|svg|mp4|m4v|mov|webm|mp3|m4a|wav|ogg|aac|flac)$/i

/** Whether a workspace file opens in the side-panel preview instead of DiffView when clicked. */
export function isPreviewableFile(path: string): boolean {
  return PREVIEWABLE.test(path)
}

export function kindOfFile(mediaType: string, name: string): FileKind {
  if (/\.(png|jpe?g|gif|webp|avif|bmp|ico|svg)$/i.test(name) && mediaType === 'application/octet-stream')
    return 'picture'
  if (/^image\/(png|jpeg|gif|webp|avif|bmp|x-icon|svg\+xml)$/.test(mediaType)) return 'picture'
  if (/^video\//.test(mediaType) || VIDEO_NAMES.test(name)) return 'video'
  if (/^audio\//.test(mediaType) || AUDIO_NAMES.test(name)) return 'audio'
  if (mediaType === 'application/pdf' || /\.pdf$/i.test(name)) return 'pdf'
  if (/^text\//.test(mediaType) || /^application\/(json|xml|x-yaml|yaml|csv)/.test(mediaType)) return 'text'
  return TEXT_NAMES.test(name) ? 'text' : 'other'
}

/** The steps of the zoom of a picture, in percent. */
export const ZOOMS = [25, 50, 75, 100, 150, 200, 300, 400] as const

/** The next step in or out from `now`, which may lie between two steps. */
export function zoomed(now: number, step: 1 | -1): number {
  if (step === 1) return ZOOMS.find((zoom) => zoom > now + 0.5) ?? 400
  return ZOOMS.findLast((zoom) => zoom < now - 0.5) ?? 25
}

/** At most this much of a text is shown; the whole file opens in its app. */
export const TEXT_SHOWN = 200_000

/** The words of a file given as base64, as UTF-8. */
export function textOf(data: string): string {
  return new TextDecoder().decode(bytesOf(data).subarray(0, TEXT_SHOWN * 4)).slice(0, TEXT_SHOWN)
}

/** The full UTF-8 text of a file given as base64, for copying without preview truncation. */
export function fullTextOf(data: string): string {
  return new TextDecoder().decode(bytesOf(data))
}

/** The type to play a recording with, also when the file did not say it, like a .mov dropped as octet-stream. */
export function playedType(mediaType: string, name: string): string {
  if (/^(video|audio)\//.test(mediaType)) return mediaType
  const extension = /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase() ?? ''
  const types: Record<string, string> = {
    mp4: 'video/mp4',
    m4v: 'video/mp4',
    mov: 'video/quicktime',
    webm: 'video/webm',
    mp3: 'audio/mpeg',
    m4a: 'audio/mp4',
    wav: 'audio/wav',
    ogg: 'audio/ogg',
    aac: 'audio/aac',
    flac: 'audio/flac',
  }
  return types[extension] ?? mediaType
}

/** The type to draw a picture with, also when the file came as octet-stream, like an .svg or .avif. */
export function pictureType(mediaType: string, name: string): string {
  if (/^image\//.test(mediaType)) return mediaType
  const extension = /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase() ?? ''
  const types: Record<string, string> = {
    png: 'image/png',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    gif: 'image/gif',
    webp: 'image/webp',
    avif: 'image/avif',
    bmp: 'image/bmp',
    ico: 'image/x-icon',
    svg: 'image/svg+xml',
  }
  return types[extension] ?? mediaType
}

/**
 * The bytes of a file given as base64. One by one, because a function for each letter, as `Uint8Array.from` takes it,
 * held the window up for 50 ms for a screenshot of 2 MB, and this takes 2 ms.
 */
export function bytesOf(data: string): Uint8Array<ArrayBuffer> {
  const letters = atob(data)
  const bytes = new Uint8Array(letters.length)
  for (let at = 0; at < letters.length; at++) bytes[at] = letters.charCodeAt(at)
  return bytes
}

export function previewFormat(mediaType: string, name: string) {
  if (mediaType === 'text/html' || /\.html?$/i.test(name)) return 'html'
  if (mediaType === 'text/markdown' || /\.(md|markdown)$/i.test(name)) return 'markdown'
  if (mediaType === 'application/json' || /\.json$/i.test(name)) return 'json'
  if (/\.tsv$/i.test(name)) return 'tsv'
  if (mediaType === 'text/csv' || /\.csv$/i.test(name)) return 'csv'
  return null
}

/** Short label badge for document/text files shown as chat cards. */
export function textBadge(mediaType: string, name: string): 'HTML' | 'MD' | 'TXT' | null {
  const format = previewFormat(mediaType, name)
  if (format === 'html') return 'HTML'
  if (format === 'markdown') return 'MD'
  if (mediaType === 'text/plain' || /\.(txt|log)$/i.test(name)) return 'TXT'
  return null
}

/** Keep quoted line breaks and escaped quotes. Bound the DOM even for a very wide spreadsheet. */
export function tableOf(text: string, separator: string) {
  const rows: string[][] = []
  let row: string[] = []
  let value = ''
  let quoted = false
  let cells = 0
  for (let i = 0; i <= text.length; i++) {
    const ch = text[i]
    if (ch === '"' && (quoted || value === '')) {
      if (quoted && text[i + 1] === '"') {
        value += '"'
        i++
      } else quoted = !quoted
    } else if (ch === undefined || (!quoted && (ch === separator || ch === '\n' || ch === '\r'))) {
      if (ch === undefined && !value && !row.length) break
      row.push(value)
      value = ''
      if (++cells >= 5000 || ch !== separator) {
        rows.push(row)
        row = []
        if (ch === '\r' && text[i + 1] === '\n') i++
        if (cells >= 5000 || rows.length >= 500) return { rows, cut: i < text.length - 1 }
      }
    } else value += ch
  }
  return { rows, cut: false }
}
