import { addDays, isWeekday, monthDates, needsNight, weekday } from './calendar'
import { activityMap, advanceRun, initialRun, ruleViolation } from './runs'
import { hoursSpreadLimit } from './score'
import { cellKey, monthlyNightQuota, shifts } from './types'
import type { Assignment, Group, Issue, ScheduleInput, Shift } from './types'

export interface Slot { shift: Shift; group?: Group }
export function slotsFor(date: string): Slot[] {
  const slots: Slot[] = [
    { shift:'execute', group:'hkz' }, { shift:'execute', group:'lsw' },
    { shift:'early' }, { shift:'middle', group:'hkz' }, { shift:'middle', group:'lsw' },
  ]
  if (needsNight(date)) slots.push({ shift:'night' })
  if (isWeekday(date)) slots.push({ shift:'leader', group:'leader' })
  return slots
}
export const groupNames = { leader:'Team Leader', hkz:'沪昆浙', lsw:'鲁苏皖' }

export function nightWeeks(month: string): string[][] {
  const dates = monthDates(month).filter(needsNight)
  const weeks = new Map<string, string[]>()
  for (const date of dates) {
    const start = addDays(date, 2 - weekday(date))
    if (!weeks.has(start)) weeks.set(start, Array.from({length:5}, (_, i) => addDays(start, i)))
  }
  return [...weeks.values()]
}

export function nightPatterns(week: string[], input: ScheduleInput): number[] {
  if (input.relaxed) return []
  const hasHistory = !!(input.previousPeople || input.previous.length || input.previousLeave?.length)
  const observations = week.map(date => date < `${input.month}-01`
    ? input.previous.filter(item => item.date === date && item.shift === 'night')
    : input.locked.filter(item => item.date === date && item.shift === 'night'))
  if (hasHistory && week.some((date,index) => date < `${input.month}-01` && observations[index].length !== 1)) return []
  const roster = new Set(input.people.filter(person => person.group !== 'leader').map(person => person.id))
  return [2, 3].filter(split => {
    if (observations.some(entries => entries.length > 1)) return false
    const first = observations.slice(0,split).flat().map(item => item.person)
    const second = observations.slice(split).flat().map(item => item.person)
    if ((week.slice(0,split).some(date => date.startsWith(input.month)) && first.some(person => !roster.has(person))) ||
      (week.slice(split).some(date => date.startsWith(input.month)) && second.some(person => !roster.has(person)))) return false
    return new Set(first).size <= 1 && new Set(second).size <= 1 &&
      !(first.length && second.length && first[0] === second[0])
  })
}

const ruleMessages: Record<string,string> = {
  'night-rest':'晚班结束后需要连续休息 3 天',
  'long-rest':'普通休息轮次超过上限', 'short-rest':'普通休息轮次少于 2 天',
  'long-work':'连续上班超出上限', 'short-work':'连续上班少于该班种要求',
  'switch-limit':'连续上班轮次最多换班一次',
  switch:'连续上班期间只能在早班执行与中班辅助之间切换',
}
export function isHardScheduleIssue(issue: Issue): boolean {
  return issue.code === 'hours-spread' || issue.code === 'night-quota' || issue.code === 'switch-limit'
}

export function validateSchedule(input: ScheduleInput, assignments: Assignment[], {ignoreHoursSpread = false} = {}): Issue[] {
  const issues: Issue[] = []
  const say = (date: string, code: string, message: string, person?: string) => issues.push({date, code, message, person})
  const locks = new Map(input.locked.map(item => [cellKey(item),item.shift]))
  const isLocked = (item: Assignment) => locks.get(cellKey(item)) === item.shift
  const leaves = new Set(input.leave.map(cellKey))
  const people = new Map(input.people.map(person => [person.id, person]))
  const dates = monthDates(input.month)
  const byDate = new Map<string, Assignment[]>()
  const used = new Set<string>()
  for (const item of assignments) {
    const key = cellKey(item)
    const person = people.get(item.person)
    if (!dates.includes(item.date) || !person || (person.group === 'leader') !== (item.shift === 'leader')) {
      say(item.date, 'eligibility', '人员、日期或岗位不匹配', item.person)
    }
    if (used.has(key)) say(item.date, 'duplicate', '同一人同一天有多个班次', item.person)
    used.add(key)
    if (leaves.has(key) && !isLocked(item)) say(item.date, 'leave', '请假当天存在班次', item.person)
    const day = byDate.get(item.date) ?? []
    day.push(item)
    byDate.set(item.date, day)
  }
  for (const lock of input.locked) {
    if (!assignments.some(item => cellKey(item) === cellKey(lock) && item.shift === lock.shift))
      say(lock.date, 'lock', '锁定班次缺失', lock.person)
  }
  for (const date of dates) {
    const slots = slotsFor(date)
    const remaining = [...(byDate.get(date) ?? [])].sort((a,b) => Number(isLocked(b))-Number(isLocked(a)))
    for (const slot of slots) {
      const index = remaining.findIndex(item => item.shift === slot.shift && (!slot.group || slot.group === people.get(item.person)?.group))
      if (index < 0) say(date, 'coverage', `缺少${slot.group && slot.group !== 'leader' ? groupNames[slot.group] + ' ' : ''}${shifts[slot.shift].label}`)
      else remaining.splice(index, 1)
    }
    for (const item of remaining.filter(item => !isLocked(item))) say(date, 'extra', `超出配额：${shifts[item.shift].label}`, item.person)
  }
  const activities = activityMap(assignments, input.leave)
  for (const person of input.people.filter(person => person.group !== 'leader')) {
    let run = initialRun(input, person.id)
    for (const date of dates) {
      const activity = activities.get(cellKey({date,person:person.id})) ?? 'rest'
      const violation = ruleViolation(run, activity,date === dates[0] ? date : undefined,input.relaxed)
      if (violation && (violation === 'switch-limit' || !locks.has(cellKey({date,person:person.id})))) {
        say(date, violation, ruleMessages[violation], person.id)
      }
      run = advanceRun(run, activity)
    }
  }
  for (const week of nightWeeks(input.month)) {
    const patterns = nightPatterns(week, input)
    if (!patterns.length) continue
    const nights = week.map(date => (date.startsWith(input.month) ? byDate.get(date) : input.previous.filter(item => item.date === date))
      ?.find(item => item.shift === 'night')?.person)
    if (!patterns.some(split => {
      const first = new Set(nights.slice(0, split).filter(Boolean))
      const second = new Set(nights.slice(split).filter(Boolean))
      return first.size <= 1 && second.size <= 1 && [...first].every(person => !second.has(person))
    })) say(week.find(date => date.startsWith(input.month))!, 'night-week', '当周晚班须由两人分担连续 2 晚和 3 晚')
  }
  for (const person of input.people.filter(person => person.group !== 'leader' && input.nightQuotaPeople?.includes(person.id))) {
    const nights = assignments.filter(item => item.person === person.id && item.shift === 'night' && dates.includes(item.date)).length
    if (nights < monthlyNightQuota.min || nights > monthlyNightQuota.max) {
      say(dates[0], 'night-quota', `全月晚班 ${nights} 次，要求 ${monthlyNightQuota.min}–${monthlyNightQuota.max} 次`, person.id)
    }
  }
  if (!ignoreHoursSpread) {
    const hours = new Map(input.people.filter(person => person.group !== 'leader').map(person => [person.id,0]))
    for (const item of assignments) {
      const total = hours.get(item.person)
      if (total !== undefined && dates.includes(item.date)) hours.set(item.person,total + shifts[item.shift].hours)
    }
    const totals = [...hours.values()]
    const difference = Math.max(...totals) - Math.min(...totals)
    const limit = hoursSpreadLimit(input)
    if (totals.length > 1 && difference > limit) {
      say(dates[0], 'hours-spread', `全月工时差为 ${difference} 小时，不得超过 ${limit} 小时（月标准工时的 15%）`)
    }
  }
  return issues
}
