# AP Scheduler 第一版 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Track steps with checkboxes.

**Goal:** 通过公开网页，在浏览器内导入、生成、编辑、保存和导出下月排班。

**Architecture:** 排班领域与独立校验共享规则，Web Worker 负责约束求解。IndexedDB 保存工作区，Excel 模块负责双向转换。静态部署只发布应用及其资源。

**Tech Stack:** TypeScript、React、Vite、HiGHS WebAssembly、ExcelJS、IndexedDB、Vitest、Playwright。

**Spec:** [第一版设计](../specs/2026-11-30-ap-scheduler-design.md)

## Global Constraints

- 本地处理真实 Excel、姓名、排班和请假。公开页面无需登录，第一版无云数据库及完整备份恢复。
- 目标月以前一月实际记录接续。只输出目标月，允许月末开放轮次。
- 按设计保留锁定班次与请假。工时均衡和上 4 天休 3 天各占 50%，换班次数仅用于同分时择优。
- 附件只用于本地验证，测试数据使用合成名单，构建产物与源码均无真实人员资料。
- GitHub Pages 作为首选静态发布目标。发布前检查该仓库的 Pages 可用性和权限。

## Review Focus

- A、B 列年份不同，使用 B 列并提示差异；跨年时按自然月接续（任务 3）。
- 上月历史使跨月晚班无法分为 2+3，仍能安排下月晚班和既有休息义务（任务 1、2）。
- 无解及限时未找到合规班表可编辑、导出，状态和冲突可区分（任务 2、4）。
- 导出后再次导入，跨月人员身份、请假颜色和月底日期对应（任务 3、4）。
- 月底更正实际记录后，重新生成读取新记录，更新之前生成的草稿需要明确操作（任务 4）。

### 任务 1 · 月模型与校验

**文件** `src/domain/types.ts`、`src/domain/calendar.ts`、`src/domain/validate.ts`、`tests/domain.test.ts`。

**接口** `validateSchedule(input: ScheduleInput, assignments: Assignment[]): Issue[]`；`getWorkdays(month: string, overrides: CalendarOverrides): number`。月份为 YYYY-MM，日期为 YYYY-MM-DD，人员分组为 leader、hkz、lsw。每条班次记录含日期、人员 ID、班种与是否锁定。输入含上月实际记录、当月请假及锁定班次。问题带日期和可选人员 ID。

- [ ] 初始化项目和测试命令，编写测试并运行到预期失败。覆盖日班两组各一人、每人每天至多一班、晚班 2+3 与 3+2、晚班后第 1–3 天休息、第 4 天复班、休息段含请假和月末开放轮次。
- [ ] 实现校验及日历。合成测试覆盖上月已结束违规静默忽略、仍有义务的休息跨月、历史前缀使当周 2+3 无法完成的豁免，以及 8 小时乘调休后工作日。
- [ ] 运行 `npm test -- tests/domain.test.ts`，确认各规则断言通过。

### 任务 2 · 浏览器内求解

**文件** `src/solver/model.ts`、`src/solver/solve.ts`、`src/solver/worker.ts`、`tests/solver.test.ts`。

**接口** `solveSchedule(input: ScheduleInput, options: SolveOptions): Promise<SolveResult>`。结果含班次、校验问题及状态 `valid | infeasible | timed-out`。worker 接收任务 ID 和输入，返回同一 ID 的结果。取消通过终止 worker 实现。

- [ ] 先写小规模模型测试，覆盖最小工休轮次、跨月晚班周、请假与锁定。合成 11 人整月场景校验已返回的合规结果。以受控时限与固定冲突分别断言限时和无解状态。
- [ ] 验证 HiGHS 的 WASM 文件可从 Vite 产物的子路径加载，再实现模型。使用每日人员班种变量和轮次状态转移编码排班规则。固定 Team Leader。晚班周模式覆盖两种交接顺序。历史前缀按任务 1 的规则处理。
- [ ] 以工时最大差距除以该月单人最大可排工时、轮次偏差除以可比较轮次的偏差上界，使两个代价落在 0–1，再等权合成。轮次归一化使用与解无关的上界，避免人为增加轮次改善分母。用第二阶段最小化换班，锁定第一阶段得到的最佳综合分。只有已证明最优时才能标为最优。用合成对照测试两个代价的权重和同分择优。
- [ ] 完整模型无可用合规解时，在剩余时限尝试放宽岗位覆盖以尽量填班，保留输入和冲突。限时且没有草稿解时至少返回锁定班次与缺岗清单。正常结果再经过独立校验。
- [ ] 运行 `npm test -- tests/solver.test.ts`，并用附件验证生成状态及可操作性，记录整月求解耗时。

### 任务 3 · Excel 往返与官方日历

**文件** `src/excel/import.ts`、`src/excel/export.ts`、`src/domain/official-calendar.ts`、`tests/excel.test.ts`。

**接口** `importWorkbook(file: ArrayBuffer): Promise<ImportPreview>`；`exportWorkbook(month: MonthRecord): Promise<ArrayBuffer>`。预览含上月实际记录、可选待排月输入以及日期冲突等提示。

- [ ] 为单表、双表、日期列冲突、浅绿色请假、预排锁定和十二月至次年一月写测试。实现按工作表顺序和列角色导入，正确处理 Excel 日期值。无法识别的班种、重复或缺失日期列入预览问题，避免静默丢失。
- [ ] 按设计实现导出。合成 28、29、30、31 天表，检查公式最后一天、原列特殊公式、手填留空、请假标记和草稿清单。重新导入导出文件，对照人员、日期和实际班次。
- [ ] 从国务院办公厅公布的安排录入目标年份的放假和补班日期，并保存来源。测试节假日扣除、周末补班增加、手工覆盖优先以及未收录年份待确认。
- [ ] 运行 `npm test -- tests/excel.test.ts`，用原附件核对 B 列日期与预填及请假识别结果。

### 任务 4 · 中文工作区、本地存储与发布验证

**文件** `src/storage.ts`、`src/App.tsx`、`src/styles.css`、`tests/e2e/scheduling.spec.ts`、`README.md`。

**接口** `loadMonth(month: string): Promise<MonthRecord | undefined>`；`saveMonth(record: MonthRecord): Promise<void>`。同月分别存放草稿及实际记录。覆盖导入在确认后事务保存，安装应用更新时保留存储。

- [ ] 先写浏览器测试，覆盖导入预览、覆盖确认、生成、请假、主动锁定、手改、校验、标记实际记录、重新打开和导出。用合成数据重现更新上月后次月采用新实际班次。
- [ ] 实现工作区，将月份、导入／导出、生成进度、班表和冲突放在同一工作流。支持键盘编辑，宽班表可横向滚动，日期及人员标题保持可辨认。颜色之外用文字或图标区分请假、锁定和冲突。
- [ ] 运行 `npm test`、`npm run build` 和端到端测试。在静态服务器验证站点从子路径加载及 Worker 运行，检查真实附件和班表未进入发布产物。
- [ ] 检查部署权限并发布到公开 URL。在发布后的 URL 通过合成数据验证打开页面、本地求解与 Excel 下载。若权限阻塞，记录具体操作和缺失的权限，保留可部署静态产物。
