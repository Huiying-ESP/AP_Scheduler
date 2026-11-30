import {readFileSync} from 'node:fs'
import {expect,test} from 'vitest'
import {importWorkbook} from '../src/excel/import'
import {solveSchedule} from '../src/solver/solve'
test.skipIf(!process.env.AP_WORKBOOK)('validate privately supplied workbook',async () => {
  const file = readFileSync(process.env.AP_WORKBOOK!)
  const {actual,target,warnings} = await importWorkbook(Uint8Array.from(file).buffer)
  expect(actual.month).toBe('2026-11')
  expect(target?.month).toBe('2026-12')
  expect(target?.assignments.filter(a=>a.shift==='night')).toHaveLength(3)
  expect(target?.leave.length).toBe(40)
  expect(target?.leave.filter(l=>target.assignments.some(a=>a.person===l.person&&a.date===l.date))).toHaveLength(0)
  expect(warnings[0]).toContain('30')
  const result = await solveSchedule({month:target!.month,people:target!.people,previous:actual.assignments,previousLeave:actual.leave,
    previousPeople:actual.people.map(p=>p.id),leave:target!.leave,locked:target!.assignments},{seconds:30})
  expect(result.assignments.length).toBeGreaterThan(target!.assignments.length)
  expect(result.issues.some(issue => issue.code === 'switch' && issue.date === '2026-12-01')).toBe(false)
  expect(result.assignments.filter(a=>a.locked)).toHaveLength(target!.assignments.length)
},40000)
