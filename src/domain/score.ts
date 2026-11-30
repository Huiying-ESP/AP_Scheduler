import { getWorkdays, monthDates } from './calendar'
import { officialCalendar } from './official-calendar'
import { activityMap, advanceRun, initialRun, isOff } from './runs'
import { cellKey, shifts } from './types'
import type { Assignment, ScheduleInput } from './types'

export const workCostUpper = (days: number) => days * 12
export const rhythmCostUpper = (days: number, people: number) => Math.max(1,people * days * 4)

export function hoursSpreadLimit(input: Pick<ScheduleInput, 'month' | 'calendar'>): number {
  return getWorkdays(input.month, {...officialCalendar,...input.calendar}) * 8 * 15 / 100
}

export function monthlyHoursDifference(hours: number[]): number {
  return hours.reduce((total, value, index) =>
    total + hours.slice(index + 1).reduce((sum, other) => sum + Math.abs(value - other), 0), 0)
}

type ScheduleRank = Pick<ReturnType<typeof scoreSchedule>, 'cost' | 'switches' | 'low' | 'high' | 'hoursDifference'>

export function prefersSchedule(candidate: ScheduleRank, current: ScheduleRank): boolean {
  const order = candidate.cost - current.cost || candidate.switches - current.switches ||
    (candidate.high - candidate.low) - (current.high - current.low) || candidate.hoursDifference - current.hoursDifference
  return order < 0
}

export function scoreSchedule(input: ScheduleInput, assignments: Assignment[]) {
  const dates = monthDates(input.month)
  const people = input.people.filter(person => person.group !== 'leader')
  const entries = activityMap(assignments,input.leave)
  let rhythm = 0
  let switches = 0
  const hours = people.map(person => {
    let run = initialRun(input,person.id)
    let total = 0
    for (const date of dates) {
      const activity = entries.get(cellKey({date,person:person.id})) ?? 'rest'
      if (run && isOff(run.activity) !== isOff(activity) && run.activity !== 'night') {
        rhythm += Math.abs(run.length - (isOff(run.activity) ? 3 : 4))
      }
      if (run && !isOff(run.activity) && !isOff(activity) && run.activity !== activity) switches++
      if (activity !== 'leave' && activity !== 'rest') total += shifts[activity].hours
      run = advanceRun(run,activity)
    }
    return total
  })
  const low = hours.length ? Math.min(...hours) : 0
  const high = hours.length ? Math.max(...hours) : 0
  const hoursUpper = workCostUpper(dates.length)
  const rhythmUpper = rhythmCostUpper(dates.length,people.length)
  const balanceScore = 100 * (1 - (high-low) / hoursUpper)
  const rhythmScore = 100 * (1 - rhythm / rhythmUpper)
  return {
    low, high, balanceScore, rhythmScore, switches, hoursDifference:monthlyHoursDifference(hours),
    cost: (high-low)*rhythmUpper + rhythm*hoursUpper,
    score: (balanceScore+rhythmScore)/2,
  }
}
