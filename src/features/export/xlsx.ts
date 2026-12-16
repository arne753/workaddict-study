import { wallClock } from '../../domain/zoned'
import { isIssueRef, issueUrl } from '../../domain/issueRef'
import type { Worksheet } from 'exceljs'
import { downloadBlob } from './download'
import { cellKind, cellValue, reportFileName, reportSheets, shortDateParts, type CellKind, type DatePart, type Report } from './report'

/**
 * exceljs writes Date cells as UTC. Shift the wall-clock time of the effective time zone into
 * UTC so Excel shows the same date and time the user sees in the app.
 */
export function excelDate(d: Date, zone?: string): Date {
  const w = wallClock(d, zone)
  return new Date(Date.UTC(w.year, w.month, w.day, w.hours, w.minutes, w.seconds))
}

/** Excel number format for the locale's short date: `dd.mm.yyyy`, `mm/dd/yyyy`. */
export function xlsxDateFormat(parts: DatePart[]): string {
  return parts
    .map((p) => {
      switch (p.kind) {
        case 'day':
          return p.long ? 'dd' : 'd'
        case 'month':
          return p.long ? 'mm' : 'm'
        case 'year':
          return 'yyyy'
        case 'text':
          // Escaped, so Excel keeps the character instead of swapping in its own separator.
          return [...p.text].map((c) => `\\${c}`).join('')
      }
    })
    .join('')
}

export function xlsxTimeFormat(f: Report['timeFormat']): string {
  return f === '12h' ? 'h:mm AM/PM' : 'hh:mm'
}

function styleHeader(ws: Worksheet, columnCount: number) {
  const row = ws.getRow(1)
  row.font = { bold: true, color: { argb: 'FFFFFFFF' } }
  row.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF4F46E5' } }
  row.alignment = { vertical: 'middle', wrapText: true }
  row.height = 30
  ws.views = [{ state: 'frozen', ySplit: 1 }]
  ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: columnCount } }
}

export async function xlsxWorkbook(r: Report) {
  const mod = (await import('exceljs')) as typeof import('exceljs') & { default?: typeof import('exceljs') }
  const Excel = mod.default ?? mod
  const dateFmt = xlsxDateFormat(shortDateParts(r.locale))
  const timeFmt = xlsxTimeFormat(r.timeFormat)
  const wb = new Excel.Workbook()
  wb.creator = 'Workaddict'
  wb.created = new Date()
  const formats: Partial<Record<CellKind, string>> = { date: dateFmt, time: timeFmt, datetime: `${dateFmt} ${timeFmt}`,
    hours: r.studySheets ? '0.00##" h"' : '0.00', percent: '0.0%' }
  const usedNames = new Set<string>()
  for (const sheet of reportSheets(r)) {
    const baseName = sheet.name.replace(/[[\]*?:/\\]/g, ' ').replace(/^'+|'+$/g, '').trim() || 'Sheet'
    let name = baseName.slice(0, 31)
    for (let suffix = 2; usedNames.has(name.toLowerCase()) || name.toLowerCase() === 'history'; suffix++) {
      const ending = ` ${suffix}`
      name = `${baseName.slice(0, 31 - ending.length)}${ending}`
    }
    usedNames.add(name.toLowerCase())
    const ws = wb.addWorksheet(name)
    ws.columns = sheet.columns.map((col) => ({ key: col.key, width: col.width }))
    if (sheet.title) {
      ws.addRow([sheet.title]).font = { bold: true, size: 14 }
      if (r.studySheets) ws.mergeCells(1, 1, 1, sheet.columns.length)
    }
    if (sheet.header !== false) {
      ws.addRow(sheet.columns.map(({ header }) => header))
      styleHeader(ws, sheet.columns.length)
    }
    sheet.rows.forEach((values, index) => {
      const row = ws.addRow([])
      let lines = 1
      values.forEach((value, position) => {
        const col = sheet.columns[position]!
        const kind = cellKind(value, col)
        const raw = cellValue(value)
        const cell = row.getCell(position + 1)
        cell.value = raw instanceof Date ? excelDate(raw, r.zone) :
          kind === 'issue' && isIssueRef(raw) ? { text: raw, hyperlink: issueUrl(raw) } : raw
        const numFmt = formats[kind]
        if (numFmt) cell.numFmt = numFmt
        cell.alignment = { vertical: 'top', wrapText: col.wrap, horizontal: col.alignStart ? 'left' : undefined }
        if (col.wrap && typeof raw === 'string') {
          lines = Math.max(lines, raw.split(/\r?\n/).reduce((sum, line) => sum + Math.max(1, Math.ceil(line.length / (col.width - 2))), 0))
        }
        if (r.studySheets && index % 2 === 0) cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF1F5F9' } }
      })
      if (r.studySheets) row.height = Math.min(205, 16 * lines + 3)
    })
  }
  return wb
}

export async function exportXlsx(r: Report) {
  const buffer = await (await xlsxWorkbook(r)).xlsx.writeBuffer()
  downloadBlob(
    new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }),
    reportFileName(r, 'xlsx'),
  )
}
