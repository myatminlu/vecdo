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

export function kindOfFile(mediaType: string, name: string): FileKind {
  if (/^image\/(png|jpeg|gif|webp|svg\+xml)$/.test(mediaType)) return 'picture'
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
  const bytes = Uint8Array.from(atob(data), (char) => char.charCodeAt(0))
  return new TextDecoder().decode(bytes.subarray(0, TEXT_SHOWN * 4)).slice(0, TEXT_SHOWN)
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

/** The bytes of a file given as base64. */
export function bytesOf(data: string): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(atob(data), (char) => char.charCodeAt(0))
}
