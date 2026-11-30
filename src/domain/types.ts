export type Group = 'leader' | 'hkz' | 'lsw'
export type Shift = 'leader' | 'execute' | 'early' | 'middle' | 'night'
export const shifts: Record<Shift, { label: string; hours: number; time: string }> = {
  leader: { label: 'Team Leader', hours: 8, time: '08:30–17:30' },
  execute: { label: '早班执行', hours: 12, time: '08:00–20:00' },
  early: { label: '早班辅助', hours: 8, time: '09:00–18:00' },
  middle: { label: '中班辅助', hours: 8, time: '13:00–22:00' },
  night: { label: '晚班', hours: 12, time: '20:00–次日 08:00' },
}
export interface Person { id: string; name: string; group: Group; excelColumn?: number }
export interface PersonDay { date: string; person: string }
export interface Assignment extends PersonDay { shift: Shift; locked?: boolean }
export interface Leave extends PersonDay { label?: string }
export interface ScheduleInput {
  month: string
  calendar?: CalendarOverrides
  nightQuotaPeople?: string[]
  relaxed?: boolean
  people: Person[]
  previous: Assignment[]
  previousLeave?: Leave[]
  previousPeople?: string[]
  leave: Leave[]
  locked: Assignment[]
}
export interface Issue { date: string; person?: string; code: string; message: string }
export type CalendarOverrides = Record<string, boolean>
export interface MonthRecord {
  month: string
  people: Person[]
  assignments: Assignment[]
  leave: Leave[]
  calendar: CalendarOverrides
  status: 'draft' | 'actual'
  relaxed?: boolean
  issues?: Issue[]
}
export const monthlyNightQuota = { min: 5, max: 7 }

export const cellKey = ({ date, person }: PersonDay) => `${date}:${person}`
