import ExcelJS from 'exceljs'
import type { CellValue, Worksheet } from 'exceljs'
import { monthDates, nextMonth } from '../domain/calendar'
import { shifts } from '../domain/types'
import type { MonthRecord, Person, Shift } from '../domain/types'

export interface ImportPreview {
  actual: MonthRecord
  target?: MonthRecord
  warnings: string[]
}
const shiftLabels = new Map(Object.entries(shifts).map(([shift, {label}]) => [label, shift as Shift]))

function scalar(value: CellValue): string | number | Date {
  if (typeof value === 'string' || typeof value === 'number' || value instanceof Date) return value
  if (value && typeof value === 'object' && 'result' in value) return scalar(value.result)
  if (value && typeof value === 'object' && 'richText' in value) return value.richText.map(part => part.text).join('')
  if (value && typeof value === 'object' && 'text' in value) return value.text
  return ''
}

function asDate(value: CellValue, date1904: boolean): string | undefined {
  const raw = scalar(value)
  if (raw instanceof Date) return raw.toISOString().slice(0,10)
  if (typeof raw === 'number' && raw >= 1 && raw <= 2958465) {
    return new Date(Date.UTC(1899,11,30) + (Math.floor(raw) + (date1904 ? 1462 : 0)) * 86400000).toISOString().slice(0,10)
  }
  const match = String(raw).trim().match(/^(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})日?$/)
  if (!match) return
  const date = `${match[1]}-${match[2].padStart(2,'0')}-${match[3].padStart(2,'0')}`
  if (monthDates(date.slice(0,7)).includes(date)) return date
}

function readSheet(sheet: Worksheet, status: MonthRecord['status'], date1904: boolean, warnings: string[]): MonthRecord {
  const people: Person[] = []
  for (let col = 3; col <= 13; col++) {
    const name = String(scalar(sheet.getCell(1,col).value)).trim()
    if (!name) continue
    if (people.some(person => person.id === name)) throw new Error(`${sheet.name} 有重名人员，请先在 Excel 中区分姓名`)
    people.push({id:name,name,group:col === 3 ? 'leader' : col <= 9 ? 'hkz' : 'lsw',excelColumn:col})
  }
  if (!people.some(person => person.group === 'leader') || !people.some(person => person.group === 'hkz') || !people.some(person => person.group === 'lsw')) {
    throw new Error(`${sheet.name} 缺少领班或调度分组`)
  }
  const dates = new Set<string>()
  const assignments: MonthRecord['assignments'] = []
  const leave: MonthRecord['leave'] = []
  let dateDifferences = 0
  let month = ''
  sheet.eachRow((row, index) => {
    if (index === 1) return
    const date = asDate(row.getCell(2).value,date1904)
    if (!date) return
    if (dates.has(date)) throw new Error(`${sheet.name} B 列日期重复：${date}`)
    dates.add(date)
    month ||= date.slice(0,7)
    if (!date.startsWith(month)) throw new Error(`${sheet.name} 的 B 列包含不同月份`)
    const dateA = asDate(row.getCell(1).value,date1904)
    if (dateA && dateA !== date) dateDifferences++
    for (let col = 3; col <= 13; col++) {
      const name = String(scalar(sheet.getCell(1,col).value)).trim()
      if (!name) continue
      const cell = row.getCell(col)
      const value = String(scalar(cell.value)).trim()
      const color = cell.fill?.type === 'pattern' && cell.fill.pattern === 'solid' ? cell.fill.fgColor : undefined
      const green = (color?.theme === 9 && Math.abs((('tint' in color ? Number(color.tint) : 0)) - 0.8) < 0.025) ||
        ['E2EFDA','DFEED5','E2F0D9','E0EED6'].includes(color?.argb?.slice(-6).toUpperCase() ?? '')
      const leaveText = ['年假','病假','请假'].includes(value)
      const shift = shiftLabels.get(value)
      if (!shift && (green || leaveText)) leave.push({date,person:name,...(leaveText && {label:value})})
      if (shift) {
        assignments.push({date,person:name,shift,...(status === 'draft' && {locked:true})})
      } else if (value && !leaveText) warnings.push(`${sheet.name} ${cell.address} 班次无法识别：${value}`)
    }
  })
  if (!month) throw new Error(`${sheet.name} B 列没有有效日期`)
  const missing = monthDates(month).filter(date => !dates.has(date))
  if (missing.length) throw new Error(`${sheet.name} B 列缺少日期：${missing.join('、')}`)
  if (dateDifferences) warnings.unshift(`${sheet.name} 有 ${dateDifferences} 天的 A、B 列日期不一致，使用 B 列的 ${month}`)
  return {month,people,assignments,leave,calendar:{},status}
}

export async function importWorkbook(file: ArrayBuffer): Promise<ImportPreview> {
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.load(file)
  const sheets = workbook.worksheets.filter(sheet => sheet.name !== '冲突清单')
  if (sheets.length < 1 || sheets.length > 2) throw new Error('Excel 应包含一张上月班表，或上月班表与待排月各一张')
  const warnings: string[] = []
  const actual = readSheet(sheets[0],'actual',!!workbook.properties.date1904,warnings)
  const target = sheets[1] && readSheet(sheets[1],'draft',!!workbook.properties.date1904,warnings)
  if (target && target.month !== nextMonth(actual.month)) throw new Error('第二张工作表必须是第一张工作表的下一个自然月')
  return {actual,target,warnings}
}
