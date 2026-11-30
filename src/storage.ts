import type { MonthRecord } from './domain/types'

export interface Workspace { draft?: MonthRecord; actual?: MonthRecord; month: string }
const open = new Promise<IDBDatabase>((resolve,reject) => {
  const request = indexedDB.open('ap-scheduler',1)
  request.onupgradeneeded = () => request.result.createObjectStore('months',{keyPath:['month','status']})
  request.onsuccess = () => resolve(request.result)
  request.onerror = () => reject(request.error)
})

export async function listMonths(): Promise<MonthRecord[]> {
  const database = await open
  return new Promise((resolve,reject) => {
    const request = database.transaction('months').objectStore('months').getAll()
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

export async function loadMonth(month: string): Promise<Workspace> {
  const records = (await listMonths()).filter(record => record.month === month)
  return {month,draft:records.find(record => record.status === 'draft'),actual:records.find(record => record.status === 'actual')}
}

export async function saveMonths(...records: MonthRecord[]): Promise<void> {
  const database = await open
  return new Promise((resolve,reject) => {
    const transaction = database.transaction('months','readwrite')
    transaction.oncomplete = () => resolve()
    transaction.onabort = () => reject(transaction.error)
    const store = transaction.objectStore('months')
    records.forEach(record => store.put(record))
  })
}
export const saveMonth = (record: MonthRecord) => saveMonths(record)
