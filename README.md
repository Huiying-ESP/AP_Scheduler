# 调度排班 · AP Scheduler

导入上月班表，接续轮班和休息记录，在浏览器内生成下月排班。可编辑、锁定、校验并导出附带原结算公式的 Excel。

- 上传一张工作表时读取上月实际班表。上传两张时，第二张读取为待排月。
- 导入以 B 列日期为准。待排月预填班次自动锁定，浅绿色空白格视为请假。浅绿色格已有班次时，以班次为准。
- 生成后可编辑草稿。主动锁定的班次会在重新生成时保留。有冲突的草稿可以导出，确认后的班表作为次月实际记录。
- 姓名、请假和班表保存在当前浏览器，可从 Excel 重新导入上月。部署只需上传 `dist/`。

## 开发

Node.js 24。复用当前任务的检出目录，云任务已隔离。

```sh
npm ci
npm run dev
npm test
npm run build
```

生产端到端测试使用 Chromium 和本地静态服务器。已安装系统 Chromium 时可指定它。

```sh
AP_CHROMIUM=/usr/bin/chromium npm exec playwright test
```

## 发布

在 GitHub 仓库的 Settings → Pages 中选择 GitHub Actions 作为发布来源。`Publish AP Scheduler` 工作流通过 `main` 更新或手动触发，只有构建输出进入 Pages。

## 日历

预置 2026、2027 年的国务院办公厅放假安排。按月修改工作日历时，修改只保存在当前浏览器。官方来源记录在 [日历数据](src/domain/official-calendar.ts)。
