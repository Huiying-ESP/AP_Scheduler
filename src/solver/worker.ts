import wasmUrl from 'highs/runtime?url'
import type { ScheduleInput } from '../domain/types'
import { solveSchedule } from './solve'

self.onmessage = async ({data}: MessageEvent<{id:number; input:ScheduleInput}>) => {
  try {
    const result = await solveSchedule(data.input,{wasmUrl})
    self.postMessage({id:data.id,result})
  } catch (error) {
    self.postMessage({id:data.id,error:error instanceof Error ? error.message : String(error)})
  }
}
