import { useEffect, useMemo, useRef, useState } from 'react'
import type { ChangeEvent, FormEvent, ReactNode } from 'react'
import { getWorkdays, isWeekday, monthDates, nextMonth, weekday } from './domain/calendar'
import { officialCalendar, officialSources } from './domain/official-calendar'
import { cellKey, shifts } from './domain/types'
import type { Assignment, MonthRecord, PersonDay, ScheduleInput, Shift } from './domain/types'
import { hoursSpreadLimit, scoreSchedule } from './domain/score'
import { groupNames, isHardScheduleIssue, slotsFor, validateSchedule } from './domain/validate'
import type { ImportPreview } from './excel/import'
import type { SolveResult } from './solver/solve'
import { listMonths, loadMonth, saveMonth, saveMonths } from './storage'

const weekdayNames = ['日','一','二','三','四','五','六']
const monthTitle = (month: string) => `${month.slice(0,4)} 年 ${Number(month.slice(5))} 月`
type IconName = 'upload'|'download'|'grid'|'spark'|'calendar'|'lock'|'chevron'|'close'|'check'|'folder'|'info'
const paths: Record<IconName,ReactNode> = {
  upload:<><path d="M12 16V4m-5 5 5-5 5 5"/><path d="M4 16v4h16v-4"/></>,
  download:<><path d="M12 4v12m-5-5 5 5 5-5"/><path d="M4 16v4h16v-4"/></>,
  grid:<><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18M9 9v11m6-11v11"/></>,
  spark:<path d="M12 2l2.7 7.3L22 12l-7.3 2.7L12 22l-2.7-7.3L2 12l7.3-2.7L12 2z"/>,
  calendar:<><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M7 3v5m10-5v5M3 10h18"/></>,
  lock:<><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 1 1 8 0v4"/></>,
  chevron:<path d="m9 18 6-6-6-6"/>, close:<path d="m6 6 12 12M6 18 18 6"/>,
  check:<path d="m4 12 5 5L20 6"/>,
  folder:<path d="M3 7V5h7l2 2h9v13H3z"/>,
  info:<><circle cx="12" cy="12" r="9"/><path d="M12 11v6m0-10v1"/></>,
}
function Icon({name,size=18}:{name:IconName;size?:number}) {
  return <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{paths[name]}</svg>
}

function Dialog({title,onClose,children}:{title:string;onClose:()=>void;children:ReactNode}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => { ref.current?.showModal() },[])
  return <dialog ref={ref} onCancel={onClose} aria-label={title}>
    <div className="dialog-head"><h2>{title}</h2><button className="icon-button" onClick={onClose} aria-label="关闭"><Icon name="close"/></button></div>
    {children}
  </dialog>
}
function blankNext(actual: MonthRecord): MonthRecord {
  return {month:nextMonth(actual.month),people:actual.people,assignments:[],leave:[],calendar:{},status:'draft'}
}
function asInput(record: MonthRecord, nightQuotaPeople: string[], previous?: MonthRecord): ScheduleInput {
  const previousIds = new Set(previous?.people.map(person => person.id))
  return {month:record.month,relaxed:record.relaxed,nightQuotaPeople,calendar:record.calendar,people:record.people,previous:previous?.assignments ?? [],previousLeave:previous?.leave,
    previousPeople:[...previousIds], leave:record.leave,locked:record.assignments.filter(item => item.locked)}
}

const quotaStorageKey = 'ap-scheduler-night-quota-people'
const requiredQuotaKey = 'ap-scheduler-required-night-quota'
function readQuotaPeople(key: string): string[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(key) ?? '[]')
    return Array.isArray(saved) ? saved.filter((id): id is string => typeof id === 'string') : []
  } catch {
    return []
  }
}

export default function App() {
  const [customQuotaPeople,setNightQuotaPeople] = useState(() => readQuotaPeople(quotaStorageKey))
  const [defaultQuotaPeople,setDefaultQuotaPeople] = useState(() => readQuotaPeople(requiredQuotaKey))
  const [nightQuotaDraft,setNightQuotaDraft] = useState<string[]>()
  const [records,setRecords] = useState<MonthRecord[]>([])
  const [selection,setSelection] = useState<{month:string;status:MonthRecord['status']}>()
  const [preview,setPreview] = useState<ImportPreview>()
  const [edit,setEdit] = useState<PersonDay>()
  const [value,setValue] = useState('')
  const [locked,setLocked] = useState(false)
  const [calendar,setCalendar] = useState(false)
  const [panel,setPanel] = useState<'schedule'|'issues'>('schedule')
  const [message,setMessage] = useState('')
  const [failure,setFailure] = useState('')
  const [busy,setBusy] = useState(false)
  const [reading,setReading] = useState(false)
  const worker = useRef<Worker | null>(null)
  const upload = useRef<HTMLInputElement>(null)

  useEffect(() => {
    let active = true
    listMonths().then(saved => {
      if (!active) return
      setRecords(saved)
      const latest = saved.at(-1)
      if (latest) setSelection({month:latest.month,status:latest.status})
    }).catch(error => { if(active) setFailure(String(error)) })
    return () => { active = false; worker.current?.terminate() }
  },[])

  const record = records.find(item => item.month === selection?.month && item.status === selection.status)
  const previous = records.find(item => record && item.month === nextMonth(record.month,-1) && item.status === 'actual')
  const templateQuotaPeople = (previous?.people ?? record?.people ?? [])
    .filter(person => person.excelColumn === 7 || person.excelColumn === 8).map(person => person.id)
  const requiredQuotaPeople = defaultQuotaPeople.length ? defaultQuotaPeople : templateQuotaPeople
  const nightQuotaPeople = useMemo(() => [...new Set([...requiredQuotaPeople,...customQuotaPeople])],
    [requiredQuotaPeople,customQuotaPeople])
  useEffect(() => {
    if (defaultQuotaPeople.length || templateQuotaPeople.length !== 2) return
    try {
      localStorage.setItem(requiredQuotaKey,JSON.stringify(templateQuotaPeople))
      setDefaultQuotaPeople(templateQuotaPeople)
    } catch {
      // The template can still supply defaults when browser storage is unavailable.
    }
  },[defaultQuotaPeople,templateQuotaPeople])
  const dates = useMemo(() => record ? monthDates(record.month) : [],[record])
  const issues = useMemo(() => record ? validateSchedule(asInput(record,nightQuotaPeople,previous),record.assignments) : [],[record,previous,nightQuotaPeople])
  const assignments = new Map(record?.assignments.map(item => [cellKey(item),item]))
  const leave = new Map(record?.leave.map(item => [cellKey(item),item]))
  const hours = new Map(record?.people.map(person => [person.id,0]))
  for (const item of record?.assignments ?? []) hours.set(item.person,(hours.get(item.person) ?? 0)+shifts[item.shift].hours)
  const score = record && record.assignments.length > 0 && record.status === 'draft' ? scoreSchedule(asInput(record,nightQuotaPeople,previous),record.assignments) : undefined
  const hardIssues = issues.filter(isHardScheduleIssue)
  const blocksExport = record?.status === 'draft' && hardIssues.length > 0
  const missing = issues.filter(problem => problem.code === 'coverage').length
  const weekdayCount = record ? getWorkdays(record.month,{...officialCalendar,...record.calendar}) : 0

  async function persist(item: MonthRecord) {
    await saveMonth(item)
    setRecords(old => [...old.filter(row => row.month !== item.month || row.status !== item.status),item])
  }
  function report(error: unknown) { setFailure(error instanceof Error ? error.message : String(error)) }
  async function readFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    setReading(true)
    setFailure('')
    try {
      const {importWorkbook} = await import('./excel/import')
      setPreview(await importWorkbook(await file.arrayBuffer()))
    } catch (error) { report(error) }
    finally { setReading(false) }
  }
  async function confirmImport() {
    if (!preview) return
    const {actual,target} = preview
    const existing = await loadMonth(nextMonth(actual.month))
    const draft = target ?? existing.draft ?? blankNext(actual)
    const writeDraft = !!target || !existing.draft
    await saveMonths(actual,...(writeDraft ? [draft] : []))
    setRecords(await listMonths())
    setSelection({month:draft.month,status:'draft'})
    setPreview(undefined)
    setMessage('已导入，并保存到当前浏览器。')
    setPanel('schedule')
  }
  function openCell(day: PersonDay) {
    const key = cellKey(day)
    const assignment = assignments.get(key)
    setValue(assignment?.shift ?? (leave.has(key) ? 'leave' : ''))
    setLocked(!!assignment?.locked)
    setEdit(day)
  }
  async function saveCell(event: FormEvent) {
    event.preventDefault()
    if (!record || !edit) return
    const key = cellKey(edit)
    const updated = record.assignments.filter(item => cellKey(item) !== key)
    const leaves = record.leave.filter(item => cellKey(item) !== key)
    if (value === 'leave') leaves.push({...edit,label:leave.get(key)?.label})
    else if (value) updated.push({...edit,shift:value as Shift,locked})
    await persist({...record,assignments:updated,leave:leaves})
    setEdit(undefined)
    setMessage(record.status === 'actual' ? '已更新实际班表，次月生成会使用此版本。' : '已保存修改。')
  }
  async function createNext() {
    if (!record || record.status !== 'actual') return
    const existing = await loadMonth(nextMonth(record.month))
    const draft = existing.draft ?? blankNext(record)
    if (!existing.draft) await persist(draft)
    setSelection({month:draft.month,status:'draft'})
    setPanel('schedule')
  }
  function generate() {
    if (!record || record.status !== 'draft' || !previous) return
    setFailure('')
    setMessage('')
    setBusy(true)
    const instance = new Worker(new URL('./solver/worker.ts',import.meta.url),{type:'module'})
    worker.current = instance
    const finish = () => {
      instance.terminate()
      worker.current = null
      setBusy(false)
    }
    instance.onerror = () => { finish(); report('排班计算未能启动，请刷新后重试。') }
    instance.onmessage = async ({data}: MessageEvent<{result?:SolveResult;error?:string}>) => {
      try {
        if (!data.result) throw new Error(data.error ?? '计算没有返回结果')
        const {result} = data
        const problem = result.status === 'infeasible' ? '当前条件下没有合规方案' : '限时内未找到合规方案'
        const checked = validateSchedule({...asInput(record,nightQuotaPeople,previous),relaxed:result.relaxed},result.assignments)
        if (!result.assignments.length || checked.some(isHardScheduleIssue) || (result.status === 'valid' && checked.length)) {
          const reasons = result.issues.filter(isHardScheduleIssue).map(issue => issue.message)
          setFailure(`生成结束 · ${problem}，原草稿已保留。工时差上限为 ${hoursSpreadLimit(record)} 小时。${reasons.length ? '求解检查：' + [...new Set(reasons)].slice(0,3).join('；') : ''}`)
          setPanel('issues')
          return
        }
        await persist({...record,assignments:result.assignments,issues:checked,relaxed:result.relaxed})
        setMessage(result.status === 'valid'
          ? `生成结束 · 班表通过校验${result.relaxed ? '（次要轮休条件已放宽）' : ''}${result.optimal ? '，已找到最优方案' : ''}。`
          : `生成结束 · ${problem}，已保存满足硬约束的待补班草稿。`)
      } catch(error) { report(error) }
      finally { finish() }
    }
    instance.postMessage({id:1,input:asInput(record,nightQuotaPeople,previous)})
  }
  async function exportFile() {
    if (!record || blocksExport) return
    const {exportWorkbook} = await import('./excel/export')
    const bytes = await exportWorkbook({...record,issues})
    const url = URL.createObjectURL(new Blob([bytes],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}))
    const link = document.createElement('a')
    link.href = url
    link.download = `${record.month} 排班${record.status === 'draft' ? ' 待处理草稿' : ''}.xlsx`
    link.click()
    setTimeout(() => URL.revokeObjectURL(url),1000)
  }
  async function confirmSchedule() {
    if (!record || issues.length) return
    const actual = {...record,status:'actual' as const,issues:[]}
    await persist(actual)
    setSelection({month:record.month,status:'actual'})
    setMessage('已确认班表。后续可更新实际调班记录。')
  }

  return <>
    <header className="site-header">
      <div className="brand"><span className="brand-icon"><Icon name="grid" size={22}/></span><div><strong>调度排班</strong><span>AP SCHEDULER</span></div></div>
      <span className="storage-tag"><span/> 浏览器本地保存</span>
    </header>
    <main>
      <input type="file" accept=".xlsx" ref={upload} onChange={readFile} hidden />
      {record ? <>
        <div className="topline"><span><Icon name="folder" size={15}/> 排班工作区</span><Icon name="chevron" size={13}/><span>{record.month}</span></div>
        <section className="workspace-head">
          <div><div className="title-line"><h1>{monthTitle(record.month)}排班</h1><span className={`status ${record.status}`}>{record.status === 'draft' ? '草稿' : '实际班表'}</span></div>
          <div className="month-line">
            <label>月份版本 <select aria-label="月份版本" disabled={busy} value={`${record.month}:${record.status}`} onChange={event => {
              const [month,status] = event.target.value.split(':') as [string,MonthRecord['status']]
              setSelection({month,status})
              setMessage('')
              setPanel('schedule')
            }}>
              {[...records].sort((a,b) => b.month.localeCompare(a.month) || a.status.localeCompare(b.status)).map(item =>
                <option key={item.month+item.status} value={item.month+':'+item.status}>{item.month} · {item.status === 'draft' ? '草稿' : '实际班表'}</option>)}
            </select></label>
            {previous && <span>接续 {previous.month} 实际班表</span>}
          </div></div>
          <div className="actions">
            <button className="button" onClick={() => upload.current?.click()} disabled={busy || reading}><Icon name="upload"/>导入 Excel</button>
            <button className="button" onClick={() => exportFile().catch(report)} disabled={busy || blocksExport}><Icon name="download"/>导出 Excel</button>
            {record.status === 'draft'
              ? busy ? <button className="button primary" onClick={() => {worker.current?.terminate();worker.current=null;setBusy(false);setMessage('已取消生成。')}}>取消生成</button>
                : <button className="button primary" disabled={!previous} onClick={generate}><Icon name="spark"/>生成排班</button>
              : <button className="button primary" onClick={() => createNext().catch(report)}><Icon name="calendar"/>准备下月</button>}
          </div>
        </section>
        {(message || busy || failure) && <div className={`notice ${failure ? 'error' : ''}`} role="status"><Icon name="info"/>{failure || (busy ? '正在计算排班，必要时会继续尝试放宽次要轮休条件。' : message)}</div>}
        {record.status === 'draft' && record.assignments.length > 0 && hardIssues.length > 0 &&
          <div className="notice error" role="alert"><Icon name="info"/>当前草稿违反硬约束，无法确认或导出。{hardIssues.find(issue => issue.code === 'hours-spread')?.message ?? '请查看排班校验。'}</div>}
        {record.relaxed && <p className="notice">本班表采用放宽的轮休：日班 2–6 天、休息 1–5 天，晚班可分成 1–3 晚一段。三项硬约束和晚班后休息要求继续生效。</p>}
        <section className="metrics"  aria-label="排班摘要">
          <div><span>排班人员</span><strong>{record.people.length}<small> 人</small></strong><p>含 Team Leader</p></div>
          <div><span>已安排班次</span><strong>{record.assignments.length}<small> / {dates.reduce((sum,date) => sum+slotsFor(date).length,0)}</small></strong><p>包含锁定班次</p></div>
          <div><span>月标准工时</span><strong>{weekdayCount*8}<small> 小时</small></strong><p>{weekdayCount} 个工作日</p></div>
          <div><span>待补岗位</span><strong className={missing ? 'attention' : ''}>{missing}<small> 个</small></strong><p>{issues.length-missing} 项其他规则问题</p></div>
        </section>
        {record && score && <div className="score-strip">{!issues.length && <><strong>排班评分 {score.score.toFixed(1)}</strong><span>工时均衡 {score.balanceScore.toFixed(1)}</span><span>轮休规律 {score.rhythmScore.toFixed(1)}</span></>}<span>个人工时 {score.low}–{score.high} 小时</span><span className={hardIssues.some(issue => issue.code === 'hours-spread') ? 'attention' : undefined}>工时差 {score.high-score.low} 小时 · 上限 {hoursSpreadLimit(record)} 小时</span><span>连续跨班 {score.switches} 次</span></div>}
        <section className="board">
          <div className="board-head">
            <div className="tabs">
              <button className={panel === 'schedule' ? 'active' : ''} onClick={() => setPanel('schedule')}>月度班表</button>
              <button className={panel === 'issues' ? 'active' : ''} onClick={() => setPanel('issues')}>排班校验 <span>{issues.length}</span></button>
            </div>
            <div className="actions"><button className="button compact" disabled={busy} onClick={() => setCalendar(true)}><Icon name="calendar" size={15}/>工作日历</button><button className="button compact" disabled={busy} onClick={() => setNightQuotaDraft(nightQuotaPeople)}>晚班配额</button>
              {record.status === 'draft' && <button className="button compact" disabled={busy || issues.length > 0} onClick={() => confirmSchedule().catch(report)}><Icon name="check" size={15}/>确认班表</button>}</div>
          </div>
          {panel === 'schedule' ? <>
            <div className="legend"><span className="muted">班次</span>{Object.entries(shifts).map(([shift,item]) => <span key={shift} className={`chip ${shift}`}>{item.label}</span>)}<span className="chip leave">请假</span><span className="legend-lock"><Icon name="lock" size={13}/>已锁定</span></div>
            <div className="table-wrap" tabIndex={0} aria-label="月度班表">
              <table>
                <thead><tr><th className="date-column" rowSpan={2}>日期</th>{['leader','hkz','lsw'].map(group => {
                  const count = record.people.filter(person => person.group === group).length
                  return count ? <th key={group} className={`group ${group}`} colSpan={count}>{groupNames[group as keyof typeof groupNames]}</th> : null
                })}<th className="total-column" rowSpan={2}>在岗</th></tr>
                  <tr>{record.people.map(person => <th key={person.id} className="person"><span>{person.name}</span><small>{hours.get(person.id)} 小时</small></th>)}</tr></thead>
                <tbody>{dates.map(date => {
                  const staffing = record.assignments.filter(item => item.date === date && item.shift !== 'leader').length
                  const required = slotsFor(date).filter(slot => slot.shift !== 'leader').length
                  return <tr key={date} className={!isWeekday(date) ? 'weekend' : ''}>
                    <th scope="row" className="date-cell"><strong>{date.slice(5).replace('-','/')}</strong><span>周{weekdayNames[weekday(date)]}</span></th>
                    {record.people.map(person => {
                      const day = {date,person:person.id}
                      const key = cellKey(day)
                      const item = assignments.get(key)
                      const off = leave.get(key)
                      return <td key={person.id}><button disabled={busy} aria-label={`${date} ${person.name}`} className="cell-button" onClick={() => openCell(day)}>
                        {item ? <span className={`chip ${item.shift}`}>{shifts[item.shift].label}{item.locked && <Icon name="lock" size={11}/>}</span>
                          : off ? <span className="chip leave">{off.label || '请假'}</span> : <span className="empty-cell">·</span>}
                        {item && off && !item.locked && <span className="cell-warning" title="请假与班次冲突">!</span>}
                      </button></td>
                    })}
                    <td className={`daily-total ${staffing !== required ? 'attention' : ''}`}>{staffing}<span> / {required}</span></td>
                  </tr>
                })}</tbody>
              </table>
            </div>
          </> : <div className="issue-panel">
            {!issues.length ? <p className="notice"><Icon name="check"/> 班表通过校验。</p> :
              <ul>{issues.map((issue,index) => <li key={index}><strong>{issue.date}</strong><span>{record.people.find(person => person.id === issue.person)?.name}</span>{issue.message}</li>)}</ul>}
          </div>}
        </section>
      </> : <section className="welcome">
        <div className="welcome-copy"><span className="welcome-mark"><Icon name="calendar" size={24}/></span><h1>生成下个月的排班表</h1>
          <p>导入上月 Excel，接续轮班和休息记录。核对请假和锁定班次后，即可生成、调整并导出新班表。</p>
          <button className="button primary" disabled={reading} onClick={() => upload.current?.click()}><Icon name="upload"/>{reading ? '正在读取…' : '导入 Excel'}</button>
          {failure && <div className="notice error" role="alert">{failure}</div>}
        </div>
        <div className="welcome-guide"><h2>Excel 工作表顺序</h2><div><span>1 张工作表</span><strong>上月实际班表</strong></div><div><span>2 张工作表</span><strong>上月实际班表 → 待排月</strong></div><p><Icon name="lock" size={15}/> 待排月已有班次自动锁定，浅绿色空白格视为请假。</p></div>
      </section>}
      <footer><Icon name="lock" size={13}/> 排班数据保存在当前设备的浏览器中</footer>
    </main>

    {preview && <Dialog title="导入预览" onClose={() => setPreview(undefined)}>
      <div className="dialog-content">
        <dl><div><dt>上月实际班表</dt><dd>{preview.actual.month} · {preview.actual.people.length} 人</dd></div>
          <div><dt>待排月</dt><dd>{preview.target?.month ?? nextMonth(preview.actual.month)}</dd></div>
          {preview.target && <div><dt>从待排月读取</dt><dd>{preview.target.assignments.length} 个锁定班次 · {preview.target.leave.length} 天请假</dd></div>}</dl>
        {records.some(item => (item.month === preview.actual.month && item.status === 'actual') || (item.month === preview.target?.month && item.status === 'draft')) &&
          <p className="notice">确认导入会覆盖同月份、同类型的本地记录。</p>}
        {[preview.actual,preview.target].filter((item): item is MonthRecord => !!item).map(item =>
          <details className="preview-details" key={item.month}>
            <summary>{item.month} 人员及分组</summary>
            {(['leader','hkz','lsw'] as const).map(group => <p key={group}><strong>{groupNames[group]} </strong>{item.people.filter(person => person.group === group).map(person => person.name).join('、')}</p>)}
          </details>)}
        {preview.target && <details className="preview-details">
          <summary>核对锁定班次和请假</summary>
          <ul>{[...preview.target.assignments.map(item => ({...item,label:shifts[item.shift].label})),
            ...preview.target.leave.map(item => ({...item,label:item.label ?? '请假'}))]
            .sort((a,b) => a.date.localeCompare(b.date) || a.person.localeCompare(b.person))
            .map(item => <li key={cellKey(item)}>{item.date} · {item.person} · {item.label}</li>)}</ul>
        </details>}
        {preview.warnings.length > 0 && <ul className="warnings">{preview.warnings.map((warning,i) => <li key={i}>{warning}</li>)}</ul>}
      </div>
      <div className="dialog-actions"><button className="button" onClick={() => setPreview(undefined)}>取消</button><button className="button primary" onClick={() => confirmImport().catch(report)}>确认导入</button></div>
    </Dialog>}
    {edit && record && <Dialog title="编辑班次" onClose={() => setEdit(undefined)}>
      <form onSubmit={event => saveCell(event).catch(report)}>
        <div className="dialog-content">
          <p className="edit-person">{edit.date} · {record.people.find(person => person.id === edit.person)?.name}</p>
          <label className="field">班次<select aria-label="班次" value={value} onChange={event => {setValue(event.target.value);setLocked(false)}}>
            <option value="">空白</option><option value="leave">请假</option>
            {Object.entries(shifts).filter(([shift]) => (shift === 'leader') === (record.people.find(person => person.id === edit.person)?.group === 'leader'))
              .map(([shift,item]) => <option key={shift} value={shift}>{item.label} · {item.time}</option>)}
          </select></label>
          {record.status === 'draft' && <label className="check-field"><input type="checkbox" checked={locked} disabled={!value || value === 'leave'} onChange={event => setLocked(event.target.checked)}/>锁定这个班次</label>}
        </div>
        <div className="dialog-actions"><button type="button" className="button" onClick={() => setEdit(undefined)}>取消</button><button className="button primary">保存此格</button></div>
      </form>
    </Dialog>}
    {nightQuotaDraft && record && <Dialog title="晚班配额" onClose={() => setNightQuotaDraft(undefined)}>
      <div className="dialog-content">
        <p>默认人员取首次识别到的原模板 G、H 列。所选人员每月各排 5–7 次晚班，设置保存在当前浏览器。</p>
        {record.people.filter(person => person.group !== 'leader').map(person =>
          <label className="check-field" key={person.id}><input type="checkbox" checked={nightQuotaDraft.includes(person.id)} disabled={requiredQuotaPeople.includes(person.id)}
            onChange={event => setNightQuotaDraft(event.target.checked ? [...nightQuotaDraft,person.id] : nightQuotaDraft.filter(id => id !== person.id))}/>{person.name}</label>
        )}
      </div>
      <div className="dialog-actions"><button className="button" onClick={() => setNightQuotaDraft(undefined)}>取消</button>
        <button className="button primary" onClick={() => {
          try {
            localStorage.setItem(quotaStorageKey,JSON.stringify(nightQuotaDraft))
            setNightQuotaPeople(nightQuotaDraft)
            setNightQuotaDraft(undefined)
          } catch (error) { report(error) }
        }}>保存配额</button></div>
    </Dialog>}
    {calendar && record && <Dialog title="工作日历" onClose={() => setCalendar(false)}>
      <div className="dialog-content"><p>当月标准工时 {weekdayCount*8} 小时。点击日期切换是否为工作日。</p>
        {officialSources[record.month.slice(0,4)] ? <p><a href={officialSources[record.month.slice(0,4)]} target="_blank" rel="noreferrer">国务院办公厅放假安排</a></p> : <p className="notice">本年暂无预置放假安排，请手动核对。</p>}
        <div className="calendar-grid">{dates.map(date => {
          const workday = record.calendar[date] ?? officialCalendar[date] ?? isWeekday(date)
          return <button key={date} className={`button ${workday ? '' : 'off'}`} aria-label={`${date} ${workday ? '工作日' : '休息日'}`} onClick={() =>
            persist({...record,calendar:{...record.calendar,[date]:!workday}}).catch(report)}>{Number(date.slice(-2))}<small>{workday ? '工作' : '休息'}</small></button>
        })}</div>
      </div>
      <div className="dialog-actions"><button className="button primary" onClick={() => setCalendar(false)}>完成</button></div>
    </Dialog>}
  </>
}
