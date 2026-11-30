import { expect, test } from 'vitest'
import { monthDates } from '../src/domain/calendar'
import { makeModel } from '../src/solver/model'
import { solveSchedule } from '../src/solver/solve'
import { validateSchedule } from '../src/domain/validate'
import type { ScheduleInput } from '../src/domain/types'

export const input: ScheduleInput = {
  month:'2026-02', previous:[], leave:[], locked:[],
  people:[
    {id:'lead',name:'领班',group:'leader'},
    ...Array.from({length:6}, (_,i) => ({id:`h${i}`,name:`沪 ${i}`,group:'hkz' as const})),
    ...Array.from({length:4}, (_,i) => ({id:`l${i}`,name:`鲁 ${i}`,group:'lsw' as const})),
  ],
}
test('keeps a lock and reports impossible coverage without claiming success', async () => {
  const locked = [{date:'2026-02-03',person:'h0',shift:'night' as const,locked:true}]
  const result = await solveSchedule({...input,people:[input.people[1]],locked},{seconds:2})
  expect(result.status).toBe('infeasible')
  expect(result.assignments).toContainEqual(locked[0])
  expect(result.issues.some(issue => issue.code === 'coverage')).toBe(true)
})
test('month solver returns an independently valid schedule', async () => {
  const result = await solveSchedule(input,{seconds:25})
  expect(result.status).toBe('valid')
  expect(validateSchedule(input,result.assignments)).toEqual([])
}, 30000)

test('the complete solver model enforces the inclusive 15% bound', () => {
  const calendar = Object.fromEntries(monthDates(input.month).map((date,index) => [date,index < 20]))
  const schedule = {...input,calendar}
  expect(makeModel(schedule,false).lp('feasible')).toMatch(/: \+ high - low <= 24\n/)
  expect(makeModel(schedule,true).lp('draft')).not.toMatch(/: \+ high - low <= /)
})

test('monthly solver applies both personal night quotas', async () => {
  const schedule = {...input,month:'2026-12',nightQuotaPeople:['h4','h5']}
  const result = await solveSchedule(schedule,{seconds:35})
  expect(result.status).toBe('valid')
  expect(validateSchedule(schedule,result.assignments)).toEqual([])
  for (const person of schedule.nightQuotaPeople) {
    const count = result.assignments.filter(item => item.person === person && item.shift === 'night').length
    expect(count).toBeGreaterThanOrEqual(5)
    expect(count).toBeLessThanOrEqual(7)
  }
},40000)
