import { expect, test } from 'vitest'
import { monthDates, nextMonth, getWorkdays } from '../src/domain/calendar'
import { slotsFor, validateSchedule } from '../src/domain/validate'
import type { ScheduleInput } from '../src/domain/types'

const input: ScheduleInput = {
  month: '2026-12', people: [{ id:'a', name:'甲', group:'hkz' }], previous: [], leave: [], locked: []
}

test('calendar covers leap days, year rollover and overrides', () => {
  expect(monthDates('2028-02')).toHaveLength(29)
  expect(nextMonth('2026-12')).toBe('2027-01')
  expect(getWorkdays('2026-12', { '2026-12-01':false, '2026-12-05':true })).toBe(23)
})
test('day coverage has two separate group slots and weekday night coverage', () => {
  expect(slotsFor('2026-12-01').filter(slot => slot.shift === 'execute').map(slot => slot.group)).toEqual(['hkz','lsw'])
  expect(slotsFor('2026-12-06').some(slot => slot.shift === 'night')).toBe(false)
})
test('past Saturday night still prevents day shifts on Tuesday', () => {
  const issues = validateSchedule({ ...input, previous: [{person:'a',date:'2026-11-28',shift:'night'}] },
    [{person:'a',date:'2026-12-01',shift:'execute'}])
  expect(issues.some(issue => issue.code === 'night-rest' && issue.date === '2026-12-01')).toBe(true)
})
test('final two days may be an unfinished work block', () => {
  const issues = validateSchedule(input, [
    {person:'a',date:'2026-12-30',shift:'execute'}, {person:'a',date:'2026-12-31',shift:'execute'}
  ])
  expect(issues.some(issue => issue.code === 'short-work')).toBe(false)
})

test('known holiday and weekend makeup have different default workday flags', async () => {
  const {officialCalendar} = await import('../src/domain/official-calendar')
  expect(officialCalendar['2026-01-02']).toBe(false)
  expect(officialCalendar['2026-01-04']).toBe(true)
  expect(getWorkdays('2026-01',officialCalendar)).toBe(21)
  expect(getWorkdays('2026-01',{...officialCalendar,'2026-01-04':false})).toBe(20)
})

test('a manual lock overrides the incoming transition but preserves post-night rest', () => {
  const previous = [{person:'a',date:'2026-11-30',shift:'middle' as const}]
  const first = {person:'a',date:'2026-12-01',shift:'night' as const,locked:true}
  const second = {person:'a',date:'2026-12-02',shift:'night' as const,locked:true}
  const later = {person:'a',date:'2026-12-04',shift:'execute' as const}
  const issues = validateSchedule({...input,previous,locked:[first,second]},[first,second,later])
  expect(issues.some(issue => issue.code === 'switch' && issue.date === first.date)).toBe(false)
  expect(issues.some(issue => issue.code === 'night-rest' && issue.date === later.date)).toBe(true)
})

test('a short historical Saturday night quietly starts a three-day rest on Sunday', () => {
  const schedule = {...input,month:'2026-11',previous:[{person:'a',date:'2026-10-31',shift:'night' as const}]}
  const issues = validateSchedule(schedule,[{person:'a',date:'2026-11-03',shift:'execute'}])
  expect(issues.some(issue => issue.date === '2026-11-01' && issue.code === 'short-work')).toBe(false)
  expect(issues.some(issue => issue.date === '2026-11-03' && issue.code === 'night-rest')).toBe(true)
})

test('a past night segment anchored to a departed worker cannot block the new roster', async () => {
  const {nightPatterns} = await import('../src/domain/validate')
  const schedule = {...input,month:'2026-07',previous:[{person:'former',date:'2026-06-30',shift:'night' as const}]}
  expect(nightPatterns(['2026-06-30','2026-07-01','2026-07-02','2026-07-03','2026-07-04'],schedule)).toEqual([])
})
