import { monthDates } from '../domain/calendar'
import { advanceRun, initialRun, isOff, ruleViolation } from '../domain/runs'
import type { Activity, Run } from '../domain/runs'
import { hoursSpreadLimit, rhythmCostUpper, workCostUpper } from '../domain/score'
import { cellKey, monthlyNightQuota, shifts } from '../domain/types'
import type { Assignment, ScheduleInput, Shift } from '../domain/types'
import { nightPatterns, nightWeeks, slotsFor } from '../domain/validate'

type Terms = string[]
export const expression = (terms: Terms) => terms.length ? terms.map(term => /^[+-]/.test(term) ? term : '+ ' + term).join(' ') : '1 zero'
const minus = (names: string[]) => names.map(name => `- ${name}`)
const weight = (number: number, name: string) => `+ ${number} ${name}`
const stateKey = (run?: Run) => run ? [run.activity, run.length, +run.leave, +run.startedAfterLeave, run.nightRest, run.switches].join('_') : 'initial'

export function makeModel(input: ScheduleInput, partial: boolean, dayLimit?: number) {
  const month = monthDates(input.month)
  const days = month.slice(0,dayLimit)
  const rows: string[] = []
  const binaries: string[] = []
  const secondary: Terms = []
  const monthlyHours: Terms[] = []
  const rhythm: Terms = []
  const staffing: Terms = []
  const variables: {name:string; item:Assignment}[] = []
  const work = new Map<string, string>()
  const fixed = new Map(input.locked.map(item => [cellKey(item),item]))
  const leaves = new Set(input.leave.map(cellKey))
  const people = input.people.filter(person => person.group !== 'leader')
  const supported: Shift[] = ['execute','early','middle','night']
  let arcNumber = 0

  const constraint = (terms: Terms, sign: '=' | '<=' | '>=', right: number) => {
    rows.push(`r${rows.length}: ${expression(terms)} ${sign} ${right}`)
  }
  for (const [personIndex, person] of people.entries()) {
    const hours: Terms = []
    const nights: Terms = []
    const beginning = initialRun(input, person.id)
    let layer = new Map<string, {run?: Run; incoming: Terms}>([[stateKey(beginning), {run:beginning,incoming:[]}]])
    for (const [dayIndex, date] of days.entries()) {
      const key = cellKey({ date, person:person.id })
      const lock = fixed.get(key)
      const activities: Activity[] = leaves.has(key) ? ['leave'] : [
        'rest', ...supported.filter(shift => shift !== 'night' || slotsFor(date).some(slot => slot.shift === 'night')),
      ]
      const allowed: Activity[] = lock ? [lock.shift] : activities
      const nextLayer = new Map<string, {run:Run; incoming:Terms}>()
      const byActivity = new Map<Activity, Terms>()
      for (const {run, incoming} of layer.values()) {
        const outgoing: Terms = []
        for (const activity of allowed) {
          const violation = ruleViolation(run,activity,dayIndex === 0 ? date : undefined,input.relaxed)
          if (violation && (!lock || (violation === 'switch-limit' && !partial))) continue
          const next = advanceRun(run, activity)
          const nextKey = stateKey(next)
          const arc = `a${arcNumber++}`
          outgoing.push(arc)
          const node = nextLayer.get(nextKey) ?? {run:next,incoming:[]}
          node.incoming.push(arc)
          nextLayer.set(nextKey,node)
          const onActivity = byActivity.get(activity) ?? []
          onActivity.push(arc)
          byActivity.set(activity,onActivity)
          if (run && isOff(run.activity) !== isOff(activity) && run.activity !== 'night') {
            const cost = Math.abs(run.length - (isOff(run.activity) ? 3 : 4))
            if (cost) rhythm.push(weight(cost,arc))
          }
          if (run && !isOff(run.activity) && !isOff(activity) && run.activity !== activity) secondary.push(arc)
        }
        constraint([...outgoing, ...minus(incoming)],'=',dayIndex === 0 ? 1 : 0)
      }
      // A binary activity selects a unique arc from the previous deterministic state.
      for (const [activity, arcs] of byActivity) {
        const name = `x${personIndex}_${dayIndex}_${activity}`
        binaries.push(name)
        constraint([...arcs, ...minus([name])],'=',0)
        if (isOff(activity)) continue
        const shift = activity as Shift
        const item = {date, person:person.id, shift, ...(lock && {locked:true})}
        variables.push({name,item})
        work.set(`${key}:${shift}`,name)
        hours.push(weight(shifts[shift].hours,name))
        staffing.push(name)
        if (shift === 'night') nights.push(name)
      }
      layer = nextLayer
    }
    if (input.nightQuotaPeople?.includes(person.id)) {
      const fixedNights = input.locked.filter(item => item.person === person.id &&
        item.shift === 'night' && days.includes(item.date)).length
      constraint(nights,'<=',partial ? Math.max(monthlyNightQuota.max,fixedNights) : monthlyNightQuota.max)
      // Give rolling prefixes a quota target so irrevocable early weeks do not leave too few nights.
      // A failed prefix is only a heuristic failure; the complete solve independently enforces the exact minimum.
      const minimum = Math.floor(monthlyNightQuota.min * days.length / month.length)
      if (!partial && minimum > 0) constraint(nights,'>=',minimum)
    }
    monthlyHours.push(hours)
    if (people.length > 1) {
      constraint([...hours,'- high'],'<=',0)
      constraint([...hours,'- low'],'>=',0)
    }
  }

  const leader = input.people.find(person => person.group === 'leader')
  const leaderAssignments: Assignment[] = []
  for (const date of days) {
    for (const slot of slotsFor(date)) {
      if (slot.shift === 'leader') {
        const key = leader && cellKey({date,person:leader.id})
        if (leader && key && (fixed.has(key) || !leaves.has(key))) leaderAssignments.push({date,person:leader.id,shift:'leader',...(fixed.has(key) && {locked:true})})
        else if (!partial) constraint([], '=', 1)
        continue
      }
      const matches = people.filter(person => !slot.group || slot.group === person.group)
        .flatMap(person => work.get(`${cellKey({date,person:person.id})}:${slot.shift}`) ?? [])
      const fixedCount = people.filter(person => (!slot.group || slot.group === person.group) &&
        fixed.get(cellKey({date,person:person.id}))?.shift === slot.shift).length
      constraint(matches,partial ? '<=' : '=',Math.max(1,fixedCount))
    }
  }

  for (const [weekIndex, week] of nightWeeks(input.month).entries()) {
    const patterns = nightPatterns(week,input)
    if (!patterns.length) continue
    const selectors: string[] = []
    for (const split of patterns) {
      const selector = `w${weekIndex}_${split}`
      selectors.push(selector)
      binaries.push(selector)
      const segments = [week.slice(0,split),week.slice(split)]
      const choices = segments.map((segment,index) => {
        const past = [...input.previous,...input.locked].find(item => segment.includes(item.date) && item.shift === 'night')
        if (past && !people.some(person => person.id === past.person)) return []
        return people.map((person,personIndex) => {
          const choose = `n${weekIndex}_${split}_${index}_${personIndex}`
          binaries.push(choose)
          if (past && past.person !== person.id) constraint([choose],'=',0)
          for (const date of segment.filter(date => date.startsWith(input.month))) {
            const night = work.get(`${cellKey({date,person:person.id})}:night`)
            if (night) constraint([night,'- '+choose,selector],'<=',1)
          }
          return choose
        })
      })
      choices.filter(segment => segment.length).forEach(segment => constraint([...segment,'- '+selector],partial ? '<=' : '=',0))
      if (choices.every(segment => segment.length)) people.forEach((_,i) => constraint([choices[0][i],choices[1][i]],'<=',1))
    }
    constraint(selectors,'=',1)
  }

  if (!partial && dayLimit === undefined && people.length > 1) {
    constraint(['high','- low'],'<=',Math.floor(hoursSpreadLimit(input)))
  }

  // Integer coefficients preserve exact equality for the tie-break solve.
  const hoursUpper = workCostUpper(days.length)
  const rhythmUpper = rhythmCostUpper(days.length,people.length)
  const fullCost = [
    ...(people.length > 1 ? [weight(rhythmUpper,'high'),`- ${rhythmUpper} low`] : []),
    ...rhythm.map(term => {
      const [,cost,name] = term.split(' ')
      return weight(Number(cost) * hoursUpper,name)
    }),
  ]
  function lp(stage: 'feasible' | 'score' | 'switch' | 'draft', scoreLimit?: number): string {
    const tieRows: string[] = []
    const tieCost: Terms = []
    if (stage === 'switch') {
      monthlyHours.forEach((hours,index) => {
        tieRows.push(`monthly_${index}: ${expression([...hours,`- person_hours_${index}`])} = 0`)
        for (let other = 0; other < index; other++) {
          const gap = `gap_${index}_${other}`
          tieCost.push(gap)
          tieRows.push(`gap_a_${gap}: person_hours_${index} - person_hours_${other} - ${gap} <= 0`)
          tieRows.push(`gap_b_${gap}: person_hours_${other} - person_hours_${index} - ${gap} <= 0`)
        }
      })
      const gapWeight = tieCost.length * hoursUpper + 1
      const switchWeight = hoursUpper * gapWeight + gapWeight
      if (people.length > 1) tieCost.push(weight(gapWeight,'high'),`- ${gapWeight} low`)
      tieCost.push(...secondary.map(name => weight(switchWeight,name)))
    }
    const objective = stage === 'score' ? fullCost : stage === 'switch' ? tieCost : stage === 'draft' ? minus(staffing) : []
    const scoreRow = scoreLimit === undefined || !fullCost.length ? '' : `\nscore_bound: ${expression(fullCost)} <= ${scoreLimit}`
    return `Minimize\nobj: ${expression(objective)}\nSubject To\n${[...rows,...tieRows].join('\n')}${scoreRow}\nBounds\nzero = 0\n0 <= high <= ${hoursUpper}\n0 <= low <= ${hoursUpper}\n${binaries.length ? 'Binary\n'+binaries.join('\n')+'\n' : ''}End\n`
  }
  return { lp, variables, leaderAssignments }
}
