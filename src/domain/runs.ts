import { addDays, needsNight } from './calendar'
import { cellKey } from './types'
import type { Assignment, Leave, ScheduleInput, Shift } from './types'

export type Activity = Shift | 'rest' | 'leave'
export interface Run {
  activity: Activity
  length: number
  leave: boolean
  startedAfterLeave: boolean
  nightRest: number
  switches: number
}
export const isOff = (activity: Activity) => activity === 'rest' || activity === 'leave'

export function initialRun(input: ScheduleInput, person: string): Run | undefined {
  if (input.previousPeople ? !input.previousPeople.includes(person) : !input.previous.length && !input.previousLeave?.length) return undefined
  const entries = activityMap(input.previous, input.previousLeave ?? [])
  let run: Run | undefined
  for (let offset = -10; offset < 0; offset++) {
    const date = addDays(`${input.month}-01`, offset)
    run = advanceRun(run, entries.get(cellKey({ date, person })) ?? 'rest')
  }
  return run
}

export function activityMap(assignments: Assignment[], leave: Leave[]): Map<string, Activity> {
  const result = new Map<string, Activity>(assignments.map(item => [cellKey(item), item.shift]))
  for (const item of leave) if (!result.has(cellKey(item))) result.set(cellKey(item), 'leave')
  return result
}

export function ruleViolation(run: Run | undefined, next: Activity, firstDay?: string, relaxed = false): string | undefined {
  if (!run) return
  const off = isOff(run.activity)
  const nextOff = isOff(next)
  if (!nextOff && ((off && run.nightRest > 0) || (run.activity === 'night' && next !== 'night'))) return 'night-rest'
  if (off && nextOff && !run.leave && next !== 'leave' && run.length >= (relaxed ? 5 : 4)) return 'long-rest'
  if (!relaxed && off && !nextOff && !run.leave && run.length < 2) return 'short-rest'
  if (nextOff && !off && !run.startedAfterLeave && next !== 'leave' && run.length < (run.activity === 'night' ? (relaxed ? 1 : 2) : (relaxed ? 2 : 3))
    && !(run.activity === 'night' && firstDay && !needsNight(firstDay))) return 'short-work'
  if (!off && !nextOff) {
    if (run.activity !== next && [run.activity, next].every(shift => shift === 'execute' || shift === 'middle') &&
      run.switches >= 1) return 'switch-limit'
    if (run.length >= (run.activity === 'night' ? 3 : (relaxed ? 6 : 5))) return 'long-work'
    if (run.activity !== next && ![run.activity, next].every(shift => shift === 'execute' || shift === 'middle')) return 'switch'
  }
}

export function advanceRun(run: Run | undefined, next: Activity): Run {
  const nextOff = isOff(next)
  const continuation = run !== undefined && isOff(run.activity) === nextOff
  const continuing = continuation && (nextOff || run.activity === next || [run.activity,next].every(shift => shift === 'execute' || shift === 'middle'))
  return {
    activity: next,
    switches: continuing && !nextOff ? Math.min(1, run.switches + Number(run.activity !== next)) : 0,
    length: continuing ? Math.min(run.length + 1, 6) : 1,
    leave: nextOff && (next === 'leave' || !!(continuing && run.leave)),
    startedAfterLeave: !nextOff && (continuing ? run.startedAfterLeave : run?.activity === 'leave'),
    nightRest: nextOff ? (run?.activity === 'night' ? 2 : Math.max(0, (run?.nightRest ?? 0) - 1)) : 0,
  }
}
