import ExcelJS from 'exceljs'
import { getWorkdays, monthDates } from '../domain/calendar'
import { officialCalendar } from '../domain/official-calendar'
import { cellKey, shifts } from '../domain/types'
import type { MonthRecord } from '../domain/types'

const summary = ['月标准工时','出勤总工时','年病假天数','出勤天数','晚班/手机值班','辅助','结算OT扣除三倍','国定节假日',
  'OT结算','截止上月OT','OT统计','年假','年假剩余','年假使用']
const layout = [3,4,5,6,7,8,9,10,11,12,13]
const fill = (argb: string): ExcelJS.Fill => ({type:'pattern',pattern:'solid',fgColor:{argb}})

function peopleColumns(record: MonthRecord) {
  const result: (MonthRecord['people'][number] | undefined)[] = Array.from({length:layout.length})
  const groupForColumn = (col: number) => col === 3 ? 'leader' : col <= 9 ? 'hkz' : 'lsw'
  for (const person of record.people) {
    const index = layout.indexOf(person.excelColumn ?? 0)
    if (index >= 0 && groupForColumn(layout[index]) === person.group && !result[index]) result[index] = person
  }
  for (const person of record.people.filter(person => !result.includes(person))) {
    const index = layout.findIndex((col,index) => !result[index] && groupForColumn(col) === person.group)
    if (index >= 0) result[index] = person
  }
  return result
}

export async function exportWorkbook(record: MonthRecord): Promise<ArrayBuffer> {
  const book = new ExcelJS.Workbook()
  book.calcProperties.fullCalcOnLoad = true
  const sheet = book.addWorksheet(record.status === 'draft' ? `${record.month} 待处理草稿` : record.month)
  sheet.views = [{state:'frozen',xSplit:2,ySplit:1}]
  sheet.getCell('A1').value = record.status === 'draft' ? `${record.month} 待处理草稿` : record.month
  sheet.getCell('B1').value = '星期'
  const people = peopleColumns(record)
  people.forEach((person,i) => { if (person) sheet.getCell(1,layout[i]).value = person.name })
  ;['在岗人次','早班调度','中班调度','晚班'].forEach((label,i) => { sheet.getCell(1,14+i).value = label })
  sheet.getRow(1).eachCell(cell => {cell.fill = fill('FF123E38');cell.font = {color:{argb:'FFFFFFFF'},bold:true}})
  sheet.getColumn(1).width = 24
  sheet.getColumn(2).width = 11
  for (let col = 3; col <= 17; col++) sheet.getColumn(col).width = 14
  sheet.getColumn(19).width = 17
  sheet.getColumn(21).width = 24

  const dates = monthDates(record.month)
  const assignments = new Map(record.assignments.map(item => [cellKey(item),item]))
  const leaves = new Map(record.leave.map(item => [cellKey(item),item]))
  const counts = (range: string, labels: string[]) => labels.map(label => `COUNTIF(${range},"${label}")`).join('+')
  dates.forEach((date,i) => {
    const row = i+2
    sheet.getCell(row,1).value = new Date(date)
    sheet.getCell(row,1).numFmt = 'yyyy-mm-dd'
    sheet.getCell(row,2).value = new Date(date)
    sheet.getCell(row,2).numFmt = 'ddd'
    people.forEach((person,index) => {
      if (!person) return
      const key = cellKey({date,person:person.id})
      const cell = sheet.getCell(row,layout[index])
      const shift = assignments.get(key)?.shift
      const leave = leaves.get(key)
      if (shift) cell.value = shifts[shift].label
      else if (leave?.label) cell.value = leave.label
      if (leave) cell.fill = fill('FFE2EFDA')
      else if (person.group === 'lsw') cell.fill = fill('FFE8F2FB')
    })
    const range = `C${row}:M${row}`
    const coverage = [
      ['早班执行','早班辅助','中班计划','中班辅助','晚班','白班辅助'],
      ['早班执行','早班辅助','学习'],['中班计划','中班辅助'],['晚班'],
    ]
    coverage.forEach((labels,index) => {sheet.getCell(row,14+index).value = {formula:counts(range,labels)}})
  })
  Object.values(shifts).forEach((shift,index) => {
    sheet.getCell(index+1,19).value = shift.label
    sheet.getCell(index+1,20).value = shift.hours + '小时'
    sheet.getCell(index+1,21).value = shift.time
  })

  const start = dates.length + 2
  summary.forEach((label,i) => {sheet.getCell(start+i,i < 8 ? 1 : 3).value = label})
  people.forEach((person,i) => {
    if (!person) return
    const col = layout[i]
    const letter = String.fromCharCode(64+col)
    const ref = (offset: number) => letter+(start+offset)
    const range = `${letter}2:${letter}${start-1}`
    const write = (offset: number, formula: string) => {sheet.getCell(start+offset,col).value = {formula}}
    sheet.getCell(start,col).value = getWorkdays(record.month,{...officialCalendar,...record.calendar}) * 8
    write(1,`${ref(3)}*12+${ref(2)}*${letter === 'H' ? 8 : 12}-${ref(5)}*4`)
    write(2,counts(range,['年假']))
    write(3,`COUNTA(${range})-${ref(2)}`)
    write(4,counts(range,['晚班']))
    write(5,counts(range,['Team Leader','早班辅助','中班辅助','学习','白班辅助']))
    const ot = `${ref(1)}-${ref(7)}-${ref(0)}`
    write(6,`IF((${ot})>=36,36,${ot})`)
    if (col !== 3) {
      write(10,`${ref(6)}-${ref(8)}+${ref(9)}`)
      write(13,`${ref(2)}*12`)
    }
  })
  if (record.status === 'draft') {
    const issues = book.addWorksheet('冲突清单')
    issues.addRow(['日期','人员','冲突'])
    for (const issue of record.issues ?? []) {
      issues.addRow([issue.date,record.people.find(person => person.id === issue.person)?.name ?? '',issue.message])
    }
    issues.getColumn(1).width = 16
    issues.getColumn(2).width = 19
    issues.getColumn(3).width = 65
  }
  return await book.xlsx.writeBuffer() as unknown as ArrayBuffer
}
