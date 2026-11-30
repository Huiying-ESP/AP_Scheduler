import { expect, test } from '@playwright/test'
import ExcelJS from 'exceljs'
import { monthDates } from '../../src/domain/calendar'

test('import, edit and lock, persist and export a draft that meets the hard constraints', async ({page}) => {
  test.setTimeout(65_000)
  const book = new ExcelJS.Workbook()
  const sheet = book.addWorksheet('11月')
  sheet.getCell('C1').value = '领班'
  sheet.getCell('D1').value = '甲'
  sheet.getCell('G1').value = '默一'
  sheet.getCell('H1').value = '默二'
  sheet.getCell('J1').value = '乙'
  monthDates('2026-11').forEach((date,i) => {sheet.getCell(i+2,2).value = new Date(date)})
  await page.goto('./')
  await page.locator('input[type=file]').setInputFiles({
    name:'上月班表.xlsx', mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer:Buffer.from(await book.xlsx.writeBuffer() as ArrayBuffer),
  })
  await expect(page.getByRole('heading',{name:'导入预览'})).toBeVisible()
  await page.getByRole('button',{name:'确认导入'}).click()
  await expect(page.getByRole('heading',{name:'2026 年 12 月排班'})).toBeVisible()
  await page.getByRole('button',{name:'晚班配额'}).click()
  await expect(page.getByRole('checkbox',{name:'默一',exact:true})).toBeChecked()
  await expect(page.getByRole('checkbox',{name:'默二',exact:true})).toBeDisabled()
  await page.getByRole('checkbox',{name:'甲',exact:true}).check()
  await page.getByRole('button',{name:'保存配额'}).click()
  await page.getByRole('button',{name:'2026-12-01 甲',exact:true}).click()
  await page.getByRole('combobox',{name:'班次',exact:true}).selectOption('execute')
  await page.getByLabel('锁定这个班次').check()
  await page.getByRole('button',{name:'保存此格'}).click()
  await expect(page.getByRole('button',{name:'2026-12-01 甲',exact:true})).toContainText('早班执行')
  await page.reload()
  await expect(page.getByRole('button',{name:'2026-12-01 甲',exact:true})).toContainText('早班执行')
  await page.getByRole('button',{name:'晚班配额'}).click()
  await expect(page.getByRole('checkbox',{name:'甲',exact:true})).toBeChecked()
  await page.getByRole('button',{name:'取消',exact:true}).click()
  await page.getByRole('button',{name:'生成排班'}).click()
  await expect(page.getByText(/生成结束/)).toBeVisible({timeout:55000})
  await page.getByRole('button',{name:'月度班表'}).click()
  await expect(page.getByRole('button',{name:'2026-12-01 甲',exact:true})).toContainText('早班执行')
  await expect(page.getByText(/已保存满足硬约束的待补班草稿/)).toBeVisible()
  await expect(page.getByRole('button',{name:'确认班表'})).toBeDisabled()
  const download = page.waitForEvent('download')
  await page.getByRole('button',{name:'导出 Excel'}).click()
  expect((await download).suggestedFilename()).toMatch(/待处理草稿\.xlsx$/)
})

test('an existing 120-hour spread is flagged and cannot be confirmed or exported', async ({page}) => {
  const book = new ExcelJS.Workbook()
  for (const month of ['2026-11','2026-12']) {
    const sheet = book.addWorksheet(month)
    sheet.getCell('C1').value = '领班'
    sheet.getCell('D1').value = '甲'
    sheet.getCell('J1').value = '乙'
    monthDates(month).forEach((date,index) => {
      sheet.getCell(index+2,2).value = new Date(date)
      if (month === '2026-12') {
        if (index < 10) sheet.getCell(index+2,4).value = '早班执行'
        sheet.getCell(index+2,10).value = '请假'
      }
    })
  }
  await page.goto('./')
  await page.locator('input[type=file]').setInputFiles({
    name:'工时超限.xlsx',
    mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer:Buffer.from(await book.xlsx.writeBuffer() as ArrayBuffer),
  })
  await page.getByRole('button',{name:'确认导入'}).click()
  await expect(page.getByRole('alert')).toContainText('全月工时差为 120 小时，不得超过 27.6 小时')
  await expect(page.getByRole('button',{name:'确认班表'})).toBeDisabled()
  await expect(page.getByRole('button',{name:'导出 Excel'})).toBeDisabled()
  await page.getByRole('button',{name:'生成排班'}).click()
  await expect(page.getByText(/原草稿已保留/)).toBeVisible({timeout:55000})
  await expect(page.getByRole('alert')).toContainText('全月工时差为 120 小时')
  await expect(page.getByRole('button',{name:'导出 Excel'})).toBeDisabled()
})
