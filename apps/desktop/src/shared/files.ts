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

/** Whether a file of this name may open in the app of the system. */
export function opensSafely(name: string): boolean {
  const extension = /\.([a-z0-9]+)$/i.exec(fileNameOf(name))?.[1]?.toLowerCase()
  return extension !== undefined && OPENS.has(extension)
}
