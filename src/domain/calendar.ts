import type { CalendarOverrides } from './types'

export function addDays(date: string, days: number): string {
  const value = new Date(`${date}T00:00:00Z`)
  value.setUTCDate(value.getUTCDate() + days)
  return value.toISOString().slice(0, 10)
}

export function nextMonth(month: string, offset = 1): string {
  const value = new Date(`${month}-01T00:00:00Z`)
  value.setUTCMonth(value.getUTCMonth() + offset)
  return value.toISOString().slice(0, 7)
}

export function monthDates(month: string): string[] {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new Error('月份格式无效')
  const size = Number(addDays(`${nextMonth(month)}-01`, -1).slice(-2))
  return Array.from({ length: size }, (_, i) => `${month}-${String(i + 1).padStart(2, '0')}`)
}

export const weekday = (date: string) => new Date(`${date}T00:00:00Z`).getUTCDay()
export const isWeekday = (date: string) => weekday(date) >= 1 && weekday(date) <= 5
export const needsNight = (date: string) => weekday(date) >= 2

export function getWorkdays(month: string, overrides: CalendarOverrides = {}): number {
  return monthDates(month).filter(date => overrides[date] ?? isWeekday(date)).length
}
