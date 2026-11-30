import loadHighs from 'highs'
import type { Assignment, Issue, ScheduleInput } from '../domain/types'
import { cellKey } from '../domain/types'
import { prefersSchedule, scoreSchedule } from '../domain/score'
import { monthDates } from '../domain/calendar'
import { isHardScheduleIssue, validateSchedule } from '../domain/validate'
import { balanceHours } from './balance'
import { makeModel } from './model'

export interface SolveOptions { seconds?: number; wasmUrl?: string; relaxationSeconds?: number }
export interface SolveResult {
  status: 'valid' | 'infeasible' | 'timed-out'
  assignments: Assignment[]
  issues: Issue[]
  optimal?: boolean
  relaxed?: boolean
}

export async function solveSchedule(input: ScheduleInput, options: SolveOptions = {}): Promise<SolveResult> {
  const seconds = options.relaxationSeconds ?? (options.seconds === undefined ? 24 : 0)
  const strict = await solveRules({...input,relaxed:false},options,seconds <= 0)
  if (strict.status === 'valid' || seconds <= 0) return strict
  const relaxed = await solveRules({...input,relaxed:true},{...options,seconds})
  if (relaxed.status === 'valid' ||
    (relaxed.assignments.length > 0 && strict.assignments.length === 0) ||
    (relaxed.issues.length < strict.issues.length &&
      (relaxed.assignments.length > 0 || strict.assignments.length === 0)))
    return {...relaxed,relaxed:true}
  return {...strict,status:relaxed.status}
}

async function solveRules(input: ScheduleInput, options: SolveOptions, allowDraft = true): Promise<SolveResult> {
  const highs = await loadHighs(options.wasmUrl ? { locateFile: () => options.wasmUrl! } : undefined)
  const seconds = Math.max(0.05, options.seconds ?? 30)
  const deadline = performance.now() + seconds * 1000
  const optimizationDeadline = deadline - Math.min(1500, seconds * 100)
  const remaining = () => Math.max(0,(optimizationDeadline - performance.now()) / 1000)
  const model = makeModel(input,false)
  const run = (lp: string, time: number, exact = false) => highs.solve(lp,{
    time_limit:Math.max(0.01,time),output_flag:false,
    ...(exact && {mip_rel_gap:0,mip_abs_gap:0}),
  })
  type Result = ReturnType<typeof run>
  const read = (result: Result, source: typeof model, locks = input.locked): Assignment[] => {
    const assignments: Assignment[] = [...locks.map(item => ({...item,locked:true}))]
    const occupied = new Set(assignments.map(cellKey))
    for (const item of [...source.leaderAssignments,...source.variables.filter(({name}) => {
      const column = result.Columns?.[name]
      return !!column && 'Primal' in column && column.Primal > 0.99
    }).map(({item}) => item)]) {
      if (!occupied.has(cellKey(item))) assignments.push(item)
      occupied.add(cellKey(item))
    }
    return assignments
  }

  // Solve successive horizons to find an incumbent quickly. A failed horizon
  // only rejects its provisional locks, never the full monthly model.
  const dates = monthDates(input.month)
  let seed: Assignment[] = []
  let provisional: Assignment[] = []
  const prefixDeadline = performance.now() + remaining() * 350
  for (let length = 8; length < dates.length + 6 && performance.now() < prefixDeadline; length += 6) {
    const end = Math.min(length,dates.length)
    const freeze = dates[end - 4]
    const locks = [...input.locked,...provisional.filter(item => !item.locked).map(item => ({...item,locked:false}))]
    const horizon = makeModel({...input,locked:locks},false,end)
    const result = run(horizon.lp('feasible'),Math.max(0.01,(prefixDeadline-performance.now())/1000))
    if (result.Status !== 'Optimal') break
    const candidate = read(result,horizon,[]).map(item => ({...item,locked:input.locked.some(lock => cellKey(lock) === cellKey(item))}))
    if (end === dates.length) { seed = candidate; break }
    provisional = candidate.filter(item => item.date <= freeze)
  }
  if (seed.length && !validateSchedule(input,seed,{ignoreHoursSpread:true}).length) {
    const seedBalanceDeadline = Math.min(optimizationDeadline,performance.now() + 3000)
    seed = balanceHours(input,seed,() => performance.now() >= seedBalanceDeadline,true)
  }
  let issues = validateSchedule(input,seed)
  if (issues.length === 1 && issues[0].code === 'hours-spread' && remaining() > 1) {
    // Repair the complete incumbent with a smaller model before restarting the whole month.
    const frozenThrough = dates[Math.floor(dates.length / 2) - 1]
    const locks = [...input.locked,...seed.filter(item => !item.locked && item.date <= frozenThrough)]
    const repair = makeModel({...input,locked:locks},false)
    const result = run(repair.lp('feasible'),Math.min(4,remaining() * 0.25))
    const candidate = read(result,repair).map(item => ({
      ...item,locked:input.locked.some(lock => cellKey(lock) === cellKey(item)),
    }))
    if (!validateSchedule(input,candidate).length) {
      seed = candidate
      issues = []
    }
  }
  const initial = issues.length && remaining() > 0.01 ? run(model.lp('feasible'),remaining() * 0.8) : undefined
  let assignments = seed.length ? seed : [...input.locked]
  issues = validateSchedule(input,assignments)
  if (initial) {
    const candidate = read(initial,model)
    const problems = validateSchedule(input,candidate)
    if (problems.length < issues.length) {
      assignments = candidate
      issues = problems
    }
  }
  if (!issues.length) {
    let optimal = false
    if (remaining() > 0.08) {
      const improved = run(model.lp('score'),remaining() * 0.85)
      const candidate = read(improved,model)
      const incumbent = scoreSchedule(input,assignments)
      const better = scoreSchedule(input,candidate)
      if (!validateSchedule(input,candidate).length &&
        prefersSchedule(better,incumbent)) assignments = candidate
      const score = scoreSchedule(input,assignments)
      optimal = improved.Status === 'Optimal' && Math.abs((improved.ObjectiveValue ?? Infinity) - score.cost) < 0.01
      if (remaining() > 0.08) {
        const tie = run(model.lp('switch',score.cost),remaining(),true)
        const tied = read(tie,model)
        const tiedScore = scoreSchedule(input,tied)
        if (!validateSchedule(input,tied).length &&
          prefersSchedule(tiedScore,score)) assignments = tied
        optimal = optimal && tie.Status === 'Optimal'
      } else optimal = false
    }
    const balanced = balanceHours(input,assignments,() => performance.now() >= deadline)
    return {status:'valid',assignments:balanced,issues:[],optimal:optimal && balanced === assignments}
  }
  const status = initial?.Status === 'Infeasible' ? 'infeasible' : 'timed-out'
  if (allowDraft && remaining() > 0.08) {
    const partial = makeModel(input,true)
    const attempt = run(partial.lp('draft'),remaining())
    const candidate = read(attempt,partial)
    const problems = validateSchedule(input,candidate)
    if (!problems.some(isHardScheduleIssue) && (issues.some(isHardScheduleIssue) || problems.length < issues.length)) {
      assignments = candidate
      issues = problems
    }
  }
  if (issues.some(isHardScheduleIssue)) return {status,assignments:[],issues}
  return {status:issues.length ? status : 'valid',assignments,issues}
}
