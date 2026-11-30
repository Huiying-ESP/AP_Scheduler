import { monthDates } from '../domain/calendar'
import { hoursSpreadLimit, scoreSchedule } from '../domain/score'
import { cellKey, shifts } from '../domain/types'
import type { Assignment, ScheduleInput, Shift } from '../domain/types'
import { validateSchedule } from '../domain/validate'

const groupSlot = (shift?: Shift) => shift === 'execute' || shift === 'middle'
const hours = (assignment?: Assignment) => assignment ? shifts[assignment.shift].hours : 0

interface Exchange {
  first: string
  second: string
  start: string
  end: string
  spread: number
  differenceChange: number
}

function promisingExchanges(input: ScheduleInput, assignments: Assignment[], expired: () => boolean): Exchange[] {
  const dates = monthDates(input.month)
  const workers = input.people.filter(person => person.group !== 'leader')
  const occupied = new Map(assignments.map(item => [cellKey(item), item]))
  const unavailable = new Set(input.leave.map(cellKey))
  const fixed = new Set(input.locked.map(cellKey))
  const schedule = workers.map(person => dates.map(date => occupied.get(cellKey({date,person:person.id}))))
  const totals = schedule.map(days => days.reduce((total, day) => total + hours(day), 0))
  const spread = Math.max(...totals) - Math.min(...totals)
  const candidates: Exchange[] = []

  for (const [i, first] of workers.entries()) {
    for (let j = i + 1; j < workers.length && !expired(); j++) {
      const second = workers[j]
      const dayChanges = dates.map((date, day) => {
        const a = schedule[i][day]
        const b = schedule[j][day]
        if (a?.shift === b?.shift) return 0
        const aKey = cellKey({date,person:first.id})
        const bKey = cellKey({date,person:second.id})
        if (fixed.has(aKey) || fixed.has(bKey) || a?.locked || b?.locked ||
          (a && unavailable.has(bKey)) || (b && unavailable.has(aKey)) ||
          (first.group !== second.group && (groupSlot(a?.shift) || groupSlot(b?.shift)))) return null
        return hours(b) - hours(a)
      })
      const others = totals.filter((_, person) => person !== i && person !== j)
      const otherMin = Math.min(...others)
      const otherMax = Math.max(...others)
      const firstTotal = totals[i]
      const secondTotal = totals[j]
      for (let start = 0; start < dates.length; start++) {
        if (schedule[i][start]?.shift === schedule[j][start]?.shift) continue
        let delta = 0
        for (let end = start; end < dates.length; end++) {
          const change = dayChanges[end]
          if (change === null) break
          delta += change
          if (!delta || schedule[i][end]?.shift === schedule[j][end]?.shift) continue
          const a = firstTotal + delta
          const b = secondTotal - delta
          const nextSpread = Math.max(a,b,otherMax) - Math.min(a,b,otherMin)
          const differenceChange = others.reduce((change, other) =>
            change + Math.abs(a-other) + Math.abs(b-other) - Math.abs(firstTotal-other) - Math.abs(secondTotal-other),
            Math.abs(a-b) - Math.abs(firstTotal-secondTotal))
          if (nextSpread < spread || (nextSpread === spread && differenceChange < 0)) {
            candidates.push({first:first.id,second:second.id,start:dates[start],end:dates[end],spread:nextSpread,differenceChange})
          }
        }
      }
    }
  }
  return candidates.sort((a,b) => a.spread - b.spread || a.differenceChange - b.differenceChange)
}

export function balanceHours(input: ScheduleInput, initial: Assignment[], expired: () => boolean, repairHours = false): Assignment[] {
  if (input.people.filter(person => person.group !== 'leader').length < 2) return initial
  let assignments = initial
  let current = scoreSchedule(input, assignments)
  while (!expired()) {
    const needsHoursRepair = repairHours && current.high-current.low > hoursSpreadLimit(input)
    const occupied = new Map(assignments.map(item => [cellKey(item),item.shift]))
    let improved = false
    for (const {first,second,start,end} of promisingExchanges(input,assignments,expired)) {
      if (expired()) break
      const candidate = assignments.map(item => {
        if (item.date < start || item.date > end || (item.person !== first && item.person !== second)) return item
        const partner = item.person === first ? second : first
        return occupied.get(cellKey({date:item.date,person:partner})) === item.shift ? item : {...item,person:partner}
      })
      const score = scoreSchedule(input,candidate)
      if ((!needsHoursRepair && (score.switches > current.switches || score.rhythmScore < current.rhythmScore)) || validateSchedule(input,candidate,{ignoreHoursSpread:true}).length) continue
      assignments = candidate
      current = score
      improved = true
      break
    }
    if (!improved) break
  }
  return assignments
}
