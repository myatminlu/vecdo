import { expect, test } from 'vitest'
import {
  kindOfFile,
  pictureType,
  playedType,
  previewFormat,
  tableOf,
  textOf,
  ZOOMS,
  zoomed,
} from '../src/renderer/parts/viewer.ts'
import { fileNameOf, opensSafely } from '../src/shared/files.ts'

test('the viewer shows pictures, recordings, PDFs and texts itself, and leaves other files to their apps', () => {
  expect(kindOfFile('image/png', 'Screenshot.png')).toBe('picture')
  expect(kindOfFile('image/svg+xml', 'logo.svg')).toBe('picture')
  expect(kindOfFile('text/csv', 'orders.csv')).toBe('text')
  expect(kindOfFile('application/json', 'data.json')).toBe('text')
  expect(kindOfFile('application/octet-stream', 'notes.md')).toBe('text')
  expect(kindOfFile('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'orders.xlsx')).toBe('other')
  expect(kindOfFile('application/pdf', 'brief.pdf')).toBe('pdf')
  expect(kindOfFile('video/mp4', 'login.mp4')).toBe('video')
  expect(kindOfFile('application/octet-stream', 'Screen Recording.mov')).toBe('video')
  expect(kindOfFile('audio/mpeg', 'voice note.mp3')).toBe('audio')
  expect(kindOfFile('application/octet-stream', 'call.m4a')).toBe('audio')
  // A recording that did not say its type plays with the type of its name.
  expect(playedType('application/octet-stream', 'Screen Recording.mov')).toBe('video/quicktime')
  expect(playedType('audio/mpeg', 'x.mp3')).toBe('audio/mpeg')
  // An image that arrived as octet-stream uses the MIME type inferred from its name.
  expect(pictureType('application/octet-stream', 'logo.svg')).toBe('image/svg+xml')
  expect(pictureType('application/octet-stream', 'LOGO.SVG')).toBe('image/svg+xml')
  expect(pictureType('application/octet-stream', 'photo.avif')).toBe('image/avif')
  expect(pictureType('application/octet-stream', 'favicon.ico')).toBe('image/x-icon')
  expect(pictureType('application/octet-stream', 'icon.bmp')).toBe('image/bmp')
  expect(pictureType('application/octet-stream', 'pic.jpg')).toBe('image/jpeg')
  expect(pictureType('image/png', 'pic.png')).toBe('image/png')
  expect(textOf(btoa(String.fromCharCode(...new TextEncoder().encode('ဆရာ, hello'))))).toBe('ဆရာ, hello')
})

test('the zoom goes from step to step, also from a size between two steps, and stays within them', () => {
  expect(zoomed(100, 1)).toBe(150)
  expect(zoomed(100, -1)).toBe(75)
  expect(zoomed(62, 1)).toBe(75)
  expect(zoomed(62, -1)).toBe(50)
  expect(zoomed(400, 1)).toBe(400)
  expect(zoomed(25, -1)).toBe(25)
  expect(ZOOMS).toContain(100)
})

test('a file opens in its app only when it cannot run anything, from a name without folders', () => {
  for (const name of ['orders.xlsx', 'brief.PDF', 'photo.heic', 'notes.md', 'slides.key'])
    expect(opensSafely(name)).toBe(true)
  for (const name of ['setup.command', 'run.sh', 'Installer.pkg', 'app.exe', 'tool.app', 'script.scpt', 'README']) {
    expect(opensSafely(name)).toBe(false)
  }
  expect(fileNameOf('../../etc/passwd')).toBe('passwd')
  expect(fileNameOf('C:\\Users\\me\\report.pdf')).toBe('report.pdf')
  expect(fileNameOf('..')).toBe('file')
  expect(fileNameOf('a\u0000b:c.txt')).toBe('abc.txt')
})

test('document previews recognize file types and parse quoted cells without unbounded tables', () => {
  expect(previewFormat('application/octet-stream', 'Report.HTML')).toBe('html')
  expect(previewFormat('text/html', 'page')).toBe('html')
  expect(previewFormat('text/plain', 'notes.md')).toBe('markdown')
  expect(previewFormat('text/plain', 'index.js')).toBeNull()
  expect(tableOf('a,b\r\n"c,d","e""f\ng"\n', ',')).toEqual({
    rows: [
      ['a', 'b'],
      ['c,d', 'e"f\ng'],
    ],
    cut: false,
  })
  expect(tableOf('a\tb\t', '\t').rows).toEqual([['a', 'b', '']])
  expect(tableOf('a,b\n'.repeat(501), ',').cut).toBe(true)
})
