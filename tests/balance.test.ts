import { expect, test } from 'vitest'
import { balanceHours } from '../src/solver/balance'
import { scoreSchedule } from '../src/domain/score'
import { validateSchedule } from '../src/domain/validate'
import { isWeekday, monthDates } from '../src/domain/calendar'
import type { Assignment, ScheduleInput, Shift } from '../src/domain/types'
import baseline from './fixtures/balance-baseline.json'

test('improves monthly hours without adding switches or worsening rest rhythm', () => {
  const { input: fixtureInput, rows } = baseline as { input: ScheduleInput; rows: Record<string, string> }
  const dates = monthDates(fixtureInput.month)
  const shiftFor: Record<string, Shift> = { e: 'execute', a: 'early', m: 'middle', n: 'night' }
  const assignments: Assignment[] = Object.entries(rows).flatMap(([person, pattern]) =>
    [...pattern].flatMap((symbol, day) => symbol === '-' ? [] : [{ person, date: dates[day], shift: shiftFor[symbol] }]),
  )
  for (const date of dates.filter(isWeekday)) assignments.push({ person: 'lead', date, shift: 'leader' })
  const preserved = { ...assignments[0], locked: true }
  assignments[0] = preserved
  const input = { ...fixtureInput, locked: [preserved] }
  expect(validateSchedule(input, assignments).map(issue => issue.code)).toEqual(['hours-spread'])
  const before = scoreSchedule(input, assignments)
  const result = balanceHours(input, assignments, () => false)
  const after = scoreSchedule(input, result)
  expect(after.high - after.low).toBeLessThan(before.high - before.low)
  expect(after.switches).toBeLessThanOrEqual(before.switches)
  expect(after.rhythmScore).toBeGreaterThanOrEqual(before.rhythmScore)
  expect(validateSchedule(input, result)).toEqual([])
  expect(result).toContainEqual(preserved)
})
