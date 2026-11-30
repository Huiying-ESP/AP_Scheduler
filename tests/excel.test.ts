import ExcelJS from 'exceljs'
import { expect, test } from 'vitest'
import { importWorkbook } from '../src/excel/import'
import { exportWorkbook } from '../src/excel/export'
import { monthDates } from '../src/domain/calendar'
import type { MonthRecord } from '../src/domain/types'

const record: MonthRecord = {
  month:'2026-12',status:'draft',calendar:{},
  people:[{id:'leader',name:'领班',group:'leader'}, ...Array.from({length:10},(_,i) => ({
    id:`调度员 ${i}`,name:`调度员 ${i}`,group:i<6 ? 'hkz' as const : 'lsw' as const,
  }))],
  assignments:[{person:'调度员 0',date:'2026-12-31',shift:'night'}],
  leave:[{person:'调度员 1',date:'2026-12-30'}],
}

test('round trips the last day, green leave, and original settlement formulas', async () => {
  const buffer = await exportWorkbook(record)
  const book = new ExcelJS.Workbook()
  await book.xlsx.load(buffer)
  const sheet = book.worksheets[0]
  expect(sheet.getCell('D35').formula).toBe('COUNTIF(D2:D32,"年假")')
  expect(sheet.getCell('H34').formula).toBe('H36*12+H35*8-H38*4')
  expect(sheet.getCell('D42').value).toBe(null)
  const preview = await importWorkbook(buffer)
  expect(preview.actual.assignments).toContainEqual(record.assignments[0])
  expect(preview.actual.leave).toContainEqual(record.leave[0])
})
test('B controls the month and a green lock takes precedence over leave', async () => {
  const book = new ExcelJS.Workbook()
  for (const month of ['2026-12','2027-01']) {
    const sheet = book.addWorksheet(month)
    record.people.forEach((person,i) => { sheet.getCell(1,i+3).value = person.name })
    monthDates(month).forEach((date,i) => {
      sheet.getCell(i+2,1).value = new Date(date.replace('2026','2025'))
      sheet.getCell(i+2,2).value = new Date(date)
    })
    sheet.getCell('D2').value = '晚班'
    sheet.getCell('D2').fill = {type:'pattern',pattern:'solid',fgColor:{theme:9,tint:0.8} as Partial<ExcelJS.Color>}
  }
  const preview = await importWorkbook(await book.xlsx.writeBuffer() as ArrayBuffer)
  expect(preview.actual.month).toBe('2026-12')
  expect(preview.target?.month).toBe('2027-01')
  expect(preview.target?.assignments[0].locked).toBe(true)
  expect(preview.target?.leave).toHaveLength(0)
  expect(preview.warnings.some(message => message.includes('A、B'))).toBe(true)
})

test.each(['2026-02','2028-02','2026-04','2026-12'])('settlement formula covers the final day of %s', async month => {
  const book = new ExcelJS.Workbook()
  await book.xlsx.load(await exportWorkbook({...record,month,assignments:[],leave:[]}))
  const lastDay = monthDates(month).length+1
  expect(book.worksheets[0].getCell(lastDay+3,4).formula).toBe(`COUNTIF(D2:D${lastDay},"年假")`)
})

test('a sparse roster preserves the H settlement formula on export', async () => {
  const book = new ExcelJS.Workbook()
  const sheet = book.addWorksheet('2月')
  sheet.getCell('C1').value = '领班'
  sheet.getCell('H1').value = '调度甲'
  sheet.getCell('J1').value = '调度乙'
  monthDates('2026-02').forEach((date,i) => {sheet.getCell(i+2,2).value = new Date(date)})
  const preview = await importWorkbook(await book.xlsx.writeBuffer() as ArrayBuffer)
  const output = new ExcelJS.Workbook()
  await output.xlsx.load(await exportWorkbook(preview.actual))
  expect(output.worksheets[0].getCell('H1').value).toBe('调度甲')
  expect(output.worksheets[0].getCell('H31').formula).toBe('H33*12+H32*8-H35*4')
})
