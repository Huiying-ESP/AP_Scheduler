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

test('both complete and draft models enforce the inclusive 15% bound', () => {
  const calendar = Object.fromEntries(monthDates(input.month).map((date,index) => [date,index < 20]))
  const schedule = {...input,calendar}
  expect(makeModel(schedule,false).lp('feasible')).toMatch(/: \+ high - low <= 24\n/)
  expect(makeModel(schedule,true).lp('draft')).toMatch(/: \+ high - low <= 24\n/)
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

test('infeasible inputs never return a generated draft that exceeds the hours cap', async () => {
  const people = [input.people[1],input.people[2]]
  const dates = monthDates(input.month)
  const locked = dates.slice(0,10).map(date => ({person:people[0].id,date,shift:'execute' as const,locked:true}))
  const leave = dates.map(date => ({person:people[1].id,date}))
  const result = await solveSchedule({...input,people,locked,leave},{seconds:2,relaxationSeconds:2})
  expect(result.status).toBe('infeasible')
  expect(result.issues.some(issue => issue.code === 'hours-spread')).toBe(true)
  expect(result.assignments).toEqual([])
})
