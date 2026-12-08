// How the viewer of the files of a message shows them, without React, so that tests can check it.

/** A picture the window can draw, a text it can show, or another file, which opens in its own app. */
export type FileKind = 'picture' | 'text' | 'other'

const TEXT_NAMES =
  /\.(txt|md|markdown|csv|tsv|json|jsonl|xml|ya?ml|toml|ini|log|env\.example|sql|html?|css|[cm]?[jt]sx?|py|rb|go|rs|java|kt|swift|sh|diff|patch)$/i

export function kindOfFile(mediaType: string, name: string): FileKind {
  if (/^image\/(png|jpeg|gif|webp|svg\+xml)$/.test(mediaType)) return 'picture'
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
