import { expect, test } from 'vitest'
import { rowTime, timeInWords } from '../src/renderer/parts/row-time.ts'

// When something was, as a line of a list says it: by the clock and the calendar of this computer, with AM and PM.

const at = (month: number, day: number, hour = 0, minute = 0, year = 2027) =>
  new Date(year, month - 1, day, hour, minute).getTime()
const NOW = at(1, 2, 16, 5)

test('it says the day as people do, and the time with AM and PM', () => {
  expect(rowTime(NOW - 20_000, NOW)).toBe('Just now')
  expect(rowTime(at(1, 2, 16, 2), NOW)).toBe('Today, 4:02 PM')
  expect(rowTime(at(1, 2, 0, 0), NOW)).toBe('Today, 12:00 AM')
  expect(rowTime(at(1, 1, 23, 59), NOW)).toBe('Yesterday, 11:59 PM')
  expect(rowTime(at(12, 28, 9, 5, 2026), NOW)).toBe('Dec 28, 9:05 AM')
})

test('a day by the calendar counts and not 24 hours, also right after midnight', () => {
  const night = at(1, 2, 0, 10)
  expect(rowTime(at(1, 1, 23, 50), night)).toBe('Yesterday, 11:50 PM')
  expect(rowTime(at(12, 31, 23, 50, 2026), night)).toBe('Dec 31, 11:50 PM')
  // Another clock may be a little ahead of this one.
  expect(rowTime(at(1, 3, 0, 1), at(1, 2, 23, 59))).toBe('Jan 3, 12:01 AM')
})

test('what is long ago says its year, because the same day comes every year', () => {
  expect(rowTime(at(6, 1, 10, 0, 2026), NOW)).toBe('Jun 1, 10:00 AM')
  expect(rowTime(at(1, 2, 10, 0, 2026), NOW)).toBe('Jan 2, 2026, 10:00 AM')
})

test('of a day without a time only the day is said', () => {
  expect(rowTime(at(1, 2), NOW, true)).toBe('Today')
  expect(rowTime(at(1, 1), NOW, true)).toBe('Yesterday')
  expect(rowTime(at(12, 25, 0, 0, 2026), NOW, true)).toBe('Dec 25')
  // Also right at midnight, when that day has just begun.
  expect(rowTime(at(1, 2), at(1, 2, 0, 0), true)).toBe('Today')
})

test('within a sentence it begins with a small letter, and a month keeps its large one', () => {
  expect(timeInWords(NOW, NOW)).toBe('just now')
  expect(timeInWords(at(1, 2, 16, 2), NOW)).toBe('today, 4:02 PM')
  expect(timeInWords(at(1, 1, 18, 20), NOW)).toBe('yesterday, 6:20 PM')
  expect(timeInWords(at(12, 28, 16, 5, 2026), NOW)).toBe('Dec 28, 4:05 PM')
})
