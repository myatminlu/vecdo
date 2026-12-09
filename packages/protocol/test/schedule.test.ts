import { describe, expect, it } from 'vitest'
import { daysWords, latestDue, nextDue, scheduleWords, timeWords } from '../src/schedule.ts'

// Wednesday, December 9, 2026, in the time of the computer that runs the tests.
const at = (day: number, hours: number, minutes = 0) => new Date(2026, 11, day, hours, minutes).getTime()
const weekdays = { days: [1, 2, 3, 4, 5], times: ['09:00'] }

describe('the times of an automation', () => {
  it('runs next at the first of its times after now, on one of its days', () => {
    expect(nextDue(weekdays, at(9, 8, 30))).toBe(at(9, 9))
    expect(nextDue(weekdays, at(9, 9))).toBe(at(10, 9))
    // Friday after nine goes over the weekend to Monday.
    expect(nextDue(weekdays, at(11, 10))).toBe(at(14, 9))
    expect(nextDue({ days: [0, 1, 2, 3, 4, 5, 6], times: ['18:00', '08:30'] }, at(9, 12))).toBe(at(9, 18))
    // Every Monday, from a Monday after its time: a week later.
    expect(nextDue({ days: [1], times: ['08:00'] }, at(14, 9))).toBe(at(21, 8))
  })

  it('runs once for all the times that passed while the computer slept, the newest of them', () => {
    // Slept from Monday evening to Wednesday 10:42: Tuesday and Wednesday 9:00 passed, Wednesday is run.
    expect(latestDue(weekdays, at(7, 18), at(9, 10, 42))).toBe(at(9, 9))
    // Nothing passed since the last run.
    expect(latestDue(weekdays, at(9, 9), at(9, 10, 42))).toBeNull()
    // Before the first time of today, yesterday's is the newest.
    expect(latestDue(weekdays, at(1, 0), at(9, 8))).toBe(at(8, 9))
    // The weekend has no times: on Sunday the newest is Friday's.
    expect(latestDue(weekdays, at(1, 0), at(13, 12))).toBe(at(11, 9))
    // Exactly at its time.
    expect(latestDue(weekdays, at(9, 8), at(9, 9))).toBe(at(9, 9))
  })

  it('says its times the way the app shows times', () => {
    expect(timeWords('09:00')).toBe('9:00 am')
    expect(timeWords('00:15')).toBe('12:15 am')
    expect(timeWords('12:00')).toBe('12:00 pm')
    expect(timeWords('18:30')).toBe('6:30 pm')
    expect(daysWords([0, 1, 2, 3, 4, 5, 6])).toBe('Every day')
    expect(daysWords([5, 4, 3, 2, 1])).toBe('Every weekday')
    expect(daysWords([1])).toBe('Every Monday')
    expect(daysWords([0, 6])).toBe('Every Saturday and Sunday')
    expect(daysWords([0, 1, 4])).toBe('Mondays, Thursdays and Sundays')
    expect(scheduleWords(weekdays)).toBe('Every weekday at 9:00 am')
    expect(scheduleWords({ days: [1], times: ['17:00', '08:00'] })).toBe('Every Monday at 8:00 am and 5:00 pm')
  })
})
