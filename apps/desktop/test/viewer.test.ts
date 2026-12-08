import { expect, test } from 'vitest'
import { kindOfFile, textOf, ZOOMS, zoomed } from '../src/renderer/parts/viewer.ts'
import { fileNameOf, opensSafely } from '../src/shared/files.ts'

test('the viewer shows pictures and texts itself, and leaves other files to their apps', () => {
  expect(kindOfFile('image/png', 'Screenshot.png')).toBe('picture')
  expect(kindOfFile('image/svg+xml', 'logo.svg')).toBe('picture')
  expect(kindOfFile('text/csv', 'orders.csv')).toBe('text')
  expect(kindOfFile('application/json', 'data.json')).toBe('text')
  expect(kindOfFile('application/octet-stream', 'notes.md')).toBe('text')
  expect(kindOfFile('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'orders.xlsx')).toBe('other')
  expect(kindOfFile('application/pdf', 'brief.pdf')).toBe('other')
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
