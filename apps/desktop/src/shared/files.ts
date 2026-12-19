// The files of messages that the app opens outside its window, without Node.js, so that tests can check it.

/**
 * Kinds of files that open in the app of the system for them: documents, pictures and media. Never something that runs,
 * like a program, a script or an installer, which a click must not start.
 */
const OPENS = new Set([
  ...['pdf', 'txt', 'md', 'markdown', 'rtf', 'csv', 'tsv', 'json', 'xml', 'yaml', 'yml', 'log'],
  ...['doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'odt', 'ods', 'odp', 'pages', 'numbers', 'key'],
  ...['png', 'jpg', 'jpeg', 'gif', 'webp', 'heic', 'heif', 'tif', 'tiff', 'bmp', 'svg'],
  ...['mp3', 'm4a', 'wav', 'aac', 'mp4', 'mov', 'm4v', 'webm'],
])

/** The name of a file without any folder, so that a copy stays where the app puts it. */
export function fileNameOf(name: string): string {
  const last = name.split(/[\\/]/).at(-1) ?? ''
  // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters have no place in a name
  const clean = last.replace(/[\u0000-\u001f\u007f:]/g, '').trim()
  return clean === '' || clean === '.' || clean === '..' ? 'file' : clean
}

/** The end of the name of a file, like "docx", in small letters. `null` without one. */
export function extensionOf(name: string): string | null {
  return /\.([a-z0-9]+)$/i.exec(fileNameOf(name))?.[1]?.toLowerCase() ?? null
}

/** Whether a file of this name may open in the app of the system. */
export function opensSafely(name: string): boolean {
  const extension = extensionOf(name)
  return extension !== null && OPENS.has(extension)
}

/** Label for revealing a file or folder in the platform's file manager. */
export function revealLabel(platform?: string): string {
  return { darwin: 'Show in Finder', win32: 'Show in Explorer' }[platform ?? 'darwin'] ?? 'Show in folder'
}

/**
 * Asks macOS for the app that opens a file, like Finder would, and prints its name as Finder shows it. Needs a file that
 * is there; an empty one of the same kind is enough.
 */
export const OPENER_SCRIPT = `function run(argv) {
  ObjC.import('AppKit')
  const app = $.NSWorkspace.sharedWorkspace.URLForApplicationToOpenURL($.NSURL.fileURLWithPath(argv[0]))
  return app.isNil() ? '' : ObjC.unwrap($.NSFileManager.defaultManager.displayNameAtPath(app.path))
}`

/** The name of an app as the viewer says it, like "Pages" for "Pages.app". `null` for none. */
export function appName(said: string): string | null {
  const name = said.trim().replace(/\.app$/i, '')
  return name === '' ? null : name
}

/**
 * What is shown in Finder for a path of a task: the path itself, or for one that is gone, like a file the task deleted,
 * the nearest folder above it that is there. `null` for a path that is not whole, or when nothing of it is there.
 */
export function shownPath(path: string, isThere: (path: string) => boolean): string | null {
  if (!path.startsWith('/') && !/^[A-Za-z]:[\\/]/.test(path)) return null
  const parts = path.split(/[\\/]+/)
  for (let end = parts.length; end > 1; end--) {
    const candidate = parts.slice(0, end).join(path.includes('\\') ? '\\' : '/')
    if (candidate && isThere(candidate)) return candidate
  }
  return null
}
