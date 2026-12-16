import { de, enUS } from 'date-fns/locale'
import type { TFunction } from 'i18next'
import type { Locale } from 'date-fns'
import { presetRange } from '../../domain/studyRange'
import type { TimeFormat } from '../../domain/time'
import type { TimeEntry, Workspace } from '../../domain/types'
import { clipEntries, runningEntries } from '../../domain/intervals'
import { finishedStats, withLiveStats } from '../stats/stats'
import { csvDialect, reportCsv } from './csv'
import { odsFiles, xml } from './ods'
import { studyPdf } from './pdf'
import { buildReport, cellValue, reportFileName, reportSheets, shortDateParts, type Report } from './report'
import { buildStudyReport } from './studyReport'
import { setDeviceZone, setTeamZone } from '../../timeZone'
import { excelDate, xlsxDateFormat, xlsxTimeFormat, xlsxWorkbook } from './xlsx'

const H = 3_600_000
const ws: Workspace = {
  projects: [{ id: 'web', name: 'Website', color: '#00f', archived: false }],
  tags: [{ id: 'meet', name: 'meeting', archived: false }],
}

let n = 0
function entry(
  day: number,
  hours: number,
  description = '',
  startHour = 9,
  startMinute = 30,
): TimeEntry {
  const start = new Date(2026, 8, day, startHour, startMinute)
  return {
    id: String(++n),
    login: 'müller',
    start: start.toISOString(),
    end: new Date(start.getTime() + hours * H).toISOString(),
    description,
    projectId: 'web',
    tagIds: ['meet'],
    createdAt: '',
    updatedAt: '',
  }
}

const t = ((key: string) => key) as unknown as TFunction

describe('Statistics snapshot export', () => {
  it('uses the displayed range, member/project scope, live durations and elapsed analytics in every writer', async () => {
    const zone = 'Europe/Brussels'
    const clock = Date.parse('2026-10-25T09:00:05Z')
    const range = { from: new Date('2026-10-24T22:00:00Z'), to: new Date('2026-10-25T22:59:59.999Z') }
    const included = { ...entry(25, 2), start: '2026-10-24T21:59:59Z', end: '2026-10-25T01:00:01Z', description: '=study notes',
      issueRef: 'owner/repo#42' }
    const excluded = [{ ...included, id: 'outside-group', login: 'other', description: 'Excluded member' },
      { ...included, id: 'other-project', projectId: 'other-project', description: 'Excluded project' }]
    const timers = [{ id: 'timer', login: included.login, start: '2026-10-25T08:30:00Z', projectId: 'web', description: 'Current notes', tagIds: [] }]
    const historical = clipEntries([included], range)
    const live = clipEntries(runningEntries(timers, new Set(), clock), range)
    const workspace = { ...ws, timeZone: zone }
    const baseline = finishedStats(historical, range, workspace, 'day', 'No project')
    const { summary, memberRows, projectRows, buckets } = withLiveStats(baseline, live, range, workspace, 'day', 'No project')
    const reportTranslation = ((key: string) => key === 'exports.runningSession' ? 'Running' : key) as TFunction
    const input = { t: reportTranslation, locale: enUS, timeFormat: '24h', filtersText: 'Group: synthetic group', charts: {}, summary,
      analytics: { entries: [included, ...excluded], timers, range, zone, clock, projects: ws.projects,
        scope: { members: new Set([included.login]), projects: new Set(['web']) } },
      historical, live, period: 'custom', resolution: 'day', buckets, projects: projectRows, members: memberRows,
      selectedMembers: [included.login], personName: () => 'Synthetic student', incomplete: false, includeInsights: true } satisfies Parameters<typeof buildStudyReport>[0]
    const exported = buildStudyReport(input)
    const sheets = reportSheets(exported)
    const sheet = (name: string) => sheets.find((item) => item.name === name)!
    const total = (columnIndex: number, name: string) => sheet(name).rows.reduce((sum, row) => sum + Number(cellValue(row[columnIndex]!)), 0)
    expect(total(7, 'exports.entries')).toBeCloseTo(summary.totalMs / H, 12)
    expect(total(1, 'stats.byProject')).toBeCloseTo(summary.totalMs / H, 12)
    expect(total(2, 'stats.byMember')).toBeCloseTo(summary.totalMs / H, 12)
    expect(total(1, 'exports.trend')).toBeCloseTo(summary.totalMs / H, 12)
    expect(sheet('exports.histogram').rows.reduce((sum, row) => sum + Number(row[1]), 0)).toBe(1)
    const csv = reportCsv(exported)
    expect(csv).toContain(`'=study notes,${(3 * H + 1000) / H},`)
    expect(csv).toContain('Running')
    expect(csv).not.toMatch(/Excluded|owner\/repo#42|meeting/)
    const workbook = await xlsxWorkbook(exported)
    expect(workbook.getWorksheet('exports.entries')?.getCell('H2').value).toBe((3 * H + 1000) / H)
    expect(workbook.getWorksheet('exports.entries')?.views[0]).toMatchObject({ state: 'frozen', ySplit: 1 })
    expect(odsFiles(exported).find(({ name }) => name === 'content.xml')?.data).toContain(`office:value="${(3 * H + 1000) / H}"`)
    expect(studyPdf(exported).output()).toContain('(Running) Tj')
    const partial = buildStudyReport({ ...input, incomplete: true })
    expect(reportSheets(partial).find(({ name }) => name === 'exports.comparison')?.rows[0]?.slice(4)).toEqual(['', ''])
    expect(reportCsv(buildStudyReport({ ...input, incomplete: true, includeInsights: false }))).toContain('advancedStats.incomplete')
  })
})

function report(
  entries: TimeEntry[],
  locale: Locale = enUS,
  timeFormat: TimeFormat = '24h',
): Report {
  return buildReport({
    entries,
    ws,
    range: { from: new Date(2026, 8, 1), to: new Date(2026, 8, 30, 23, 59) },
    filtersText: 'all',
    charts: {},
    t,
    locale,
    timeFormat,
  })
}

describe('reportSheets', () => {
  it('lays out summary, entries and breakdowns with hours that sum to the total', () => {
    const r = report([entry(1, 1 / 3), entry(2, 2 / 3), entry(3, 1.25)])
    const sheets = reportSheets(r)
    expect(sheets.map((s) => s.name)).toEqual([
      'exports.summary',
      'exports.entries',
      'stats.byProject',
      'stats.byMember',
    ])
    const entries = sheets[1]!
    expect(entries.rows).toHaveLength(3)
    const sum = entries.rows.reduce((acc, row) => acc + (cellValue(row[8]!) as number), 0)
    expect(sum).toBeCloseTo(r.summary.totalMs / H, 10)
  })

  it('gives the summary a title row instead of a header row, with values next to their labels', () => {
    const summary = reportSheets(report([entry(1, 1)], de))[0]!
    expect(summary.title).toBe('exports.reportTitle 01.09.2026 – 30.09.2026')
    expect(summary.header).toBe(false)
    expect(summary.rows[0]).toEqual(['exports.filtersLabel', 'all'])
    expect(summary.columns[1]).toMatchObject({ width: 20, alignStart: true })
  })
})

describe('shortDateParts', () => {
  it('follows the locale’s short date pattern', () => {
    expect(shortDateParts(de)).toEqual([
      { kind: 'day', long: true },
      { kind: 'text', text: '.' },
      { kind: 'month', long: true },
      { kind: 'text', text: '.' },
      { kind: 'year' },
    ])
    expect(shortDateParts(enUS)).toEqual([
      { kind: 'month', long: true },
      { kind: 'text', text: '/' },
      { kind: 'day', long: true },
      { kind: 'text', text: '/' },
      { kind: 'year' },
    ])
  })
})

describe('CSV export', () => {
  const lines = (csv: string) => csv.replace(/^\uFEFF/, '').split('\r\n')

  it('picks the dialect from the locale', () => {
    expect(csvDialect(de)).toEqual({ delimiter: ';', decimal: ',' })
    expect(csvDialect(enUS)).toEqual({ delimiter: ',', decimal: '.' })
  })

  it('writes German CSV with ; and decimal comma, BOM and one row per entry', () => {
    const csv = reportCsv(report([entry(1, 1.5), entry(2, 0.25)], de))
    expect(csv.startsWith('\uFEFF')).toBe(true)
    const l = lines(csv)
    expect(l).toHaveLength(4) // header, 2 rows, trailing empty after final CRLF
    expect(l[0]).toBe(
      'stats.date;exports.start;exports.end;stats.member;stats.project;stats.tagsCol;stats.description;issue.label;exports.hours',
    )
    expect(l[1]).toBe('2026-09-01;09:30;11:00;müller;Website;meeting;;;1,50')
    expect(l[3]).toBe('')
  })

  it('writes English CSV with , and decimal point', () => {
    const l = lines(reportCsv(report([entry(1, 1.5)])))
    expect(l[1]).toBe('2026-09-01,09:30,11:00,müller,Website,meeting,,,1.50')
  })

  it('writes the issue link after the description, and nothing for a malformed one', () => {
    const linked = { ...entry(1, 1, 'Bug'), issueRef: 'acme/web#42' }
    const bad = { ...entry(2, 1, 'Bad'), issueRef: '=HYPERLINK("x")' }
    const l = lines(reportCsv(report([linked, bad])))
    expect(l[1]).toBe('2026-09-01,09:30,10:30,müller,Website,meeting,Bug,acme/web#42,1.00')
    expect(l[2]).toBe('2026-09-02,09:30,10:30,müller,Website,meeting,Bad,,1.00')
  })

  it('quotes delimiters, quotes and line breaks', () => {
    const csv = reportCsv(report([entry(1, 1, 'a, "b"\nc')]))
    expect(csv).toContain(',"a, ""b""\nc",,1.00')
  })

  it('does not quote the other dialect’s delimiter', () => {
    const l = lines(reportCsv(report([entry(1, 1, 'a, b')], de)))
    expect(l[1]).toContain(';a, b;')
  })

  it('neutralizes formula-like text', () => {
    const l = lines(
      reportCsv(report([entry(1, 1, '=SUM(A1:A9)'), entry(2, 1, '-x'), entry(3, 1, '@y')])),
    )
    expect(l[1]).toContain(",'=SUM(A1:A9),")
    expect(l[2]).toContain(",'-x,")
    expect(l[3]).toContain(",'@y,")
  })
})

describe('ODS export', () => {
  const content = (r: Report) => odsFiles(r).find((f) => f.name === 'content.xml')!.data as string

  it('packages mimetype first, then manifest and XML parts', () => {
    const files = odsFiles(report([entry(1, 1)]))
    expect(files.map((f) => f.name)).toEqual([
      'mimetype',
      'META-INF/manifest.xml',
      'content.xml',
      'styles.xml',
      'meta.xml',
    ])
    expect(files[0]!.data).toBe('application/vnd.oasis.opendocument.spreadsheet')
  })

  it('writes four sheets with typed, wall-clock cells', () => {
    const xmlText = content(report([entry(1, 1.5)]))
    expect(xmlText.match(/<table:table /g)).toHaveLength(4)
    expect(xmlText).toContain('table:name="exports.entries"')
    expect(xmlText).toContain('office:value-type="date" office:date-value="2026-09-01"')
    expect(xmlText).toContain('office:value-type="time" office:time-value="PT09H30M00S"')
    expect(xmlText).toContain('office:value-type="time" office:time-value="PT11H00M00S"')
    expect(xmlText).toContain(
      'table:style-name="ce_hours" office:value-type="float" office:value="1.5"',
    )
    expect(xmlText).toContain('office:value-type="percentage" office:value="1"')
  })

  it('localizes date and time styles', () => {
    const deXml = content(report([entry(1, 1)], de))
    expect(deXml).toContain(
      '<number:date-style style:name="N_date"><number:day number:style="long"/><number:text>.</number:text>' +
        '<number:month number:style="long"/><number:text>.</number:text><number:year number:style="long"/></number:date-style>',
    )
    expect(deXml).not.toContain('<number:am-pm/>')
    const enXml = content(report([entry(1, 1)], enUS, '12h'))
    expect(enXml).toMatch(
      /style:name="N_date"><number:month number:style="long"\/><number:text>\/<\/number:text><number:day/,
    )
    expect(enXml).toMatch(/style:name="N_time">[^]*<number:am-pm\/><\/number:time-style>/)
  })

  it('starts the summary with a title row and no header row, values left-aligned', () => {
    const xmlText = content(report([entry(1, 1.5)], de))
    const summary = xmlText.match(
      /<table:table table:name="exports.summary">[^]*?<\/table:table>/,
    )![0]
    expect(summary).not.toContain('table:table-header-rows')
    expect(summary).not.toContain('ce_head')
    expect(summary).toMatch(
      /^<table:table [^>]*>(<table:table-column [^>]*\/>)+<table:table-row><table:table-cell table:style-name="ce_title" office:value-type="string"><text:p>exports.reportTitle 01.09.2026 – 30.09.2026<\/text:p><\/table:table-cell><\/table:table-row>/,
    )
    expect(summary).toContain(
      'table:style-name="ce_hours_start" office:value-type="float" office:value="1.5"',
    )
    expect(summary).toContain(
      'table:style-name="ce_number_start" office:value-type="float" office:value="1"',
    )
    // The entries sheet keeps its header row
    expect(xmlText).toMatch(
      /table:name="exports.entries">(<table:table-column [^>]*\/>)+<table:table-header-rows>/,
    )
  })

  it('writes the issue link as a hyperlink', () => {
    const xmlText = content(report([{ ...entry(1, 1), issueRef: 'acme/web#42' }]))
    expect(xmlText).toContain(
      '<text:a xlink:type="simple" xlink:href="https://github.com/acme/web/issues/42">acme/web#42</text:a>',
    )
    expect(xmlText).toContain('xmlns:xlink="http://www.w3.org/1999/xlink"')
  })

  it('is well-formed XML with special characters escaped', () => {
    const xmlText = content(report([entry(1, 1, 'a < b & "c"\nline\u0007two')]))
    expect(xmlText).toContain(
      '<text:p>a &lt; b &amp; &quot;c&quot;</text:p><text:p>linetwo</text:p>',
    )
    const doc = new DOMParser().parseFromString(xmlText, 'application/xml')
    expect(doc.getElementsByTagName('parsererror')).toHaveLength(0)
  })

  it('escapes all XML specials', () => {
    expect(xml(`<&>"'`)).toBe('&lt;&amp;&gt;&quot;&apos;')
  })
})

describe('Excel export', () => {
  it('builds number formats from the date parts and the clock format', () => {
    expect(xlsxDateFormat(shortDateParts(de))).toBe('dd\\.mm\\.yyyy')
    expect(xlsxDateFormat(shortDateParts(enUS))).toBe('mm\\/dd\\/yyyy')
    expect(xlsxTimeFormat('24h')).toBe('hh:mm')
    expect(xlsxTimeFormat('12h')).toBe('h:mm AM/PM')
  })

  it('starts the summary with the title and no header row; entries use localized formats', async () => {
    const wb = await xlsxWorkbook(report([entry(1, 1.5)], de))
    const summary = wb.getWorksheet('exports.summary')!
    expect(summary.getCell('A1').value).toBe('exports.reportTitle 01.09.2026 – 30.09.2026')
    expect(summary.getCell('A1').font?.bold).toBe(true)
    expect(summary.getCell('B1').value).toBeNull()
    expect(summary.getCell('A2').value).toBe('exports.filtersLabel')
    expect(summary.getCell('B3').value).toBe(1.5)
    expect(summary.getColumn(2).width).toBe(20)
    expect(summary.getCell('B3').alignment?.horizontal).toBe('left')
    const entries = wb.getWorksheet('exports.entries')!
    expect(entries.getCell('A1').value).toBe('stats.date')
    expect(entries.getCell('A2').numFmt).toBe('dd\\.mm\\.yyyy')
    expect(entries.getCell('B2').numFmt).toBe('hh:mm')
  })

  it('links the issue cell to the issue', async () => {
    const wb = await xlsxWorkbook(report([{ ...entry(1, 1), issueRef: 'acme/web#42' }, entry(2, 1)]))
    const entries = wb.getWorksheet('exports.entries')!
    expect(entries.getCell('H1').value).toBe('issue.label')
    expect(entries.getCell('H2').value).toEqual({
      text: 'acme/web#42',
      hyperlink: 'https://github.com/acme/web/issues/42',
    })
    expect(entries.getCell('H3').value).toBe('')
    expect(entries.getCell('I2').value).toBe(1)
  })

  it('uses 12-hour times when the app does', async () => {
    const wb = await xlsxWorkbook(report([entry(1, 1)], enUS, '12h'))
    expect(wb.getWorksheet('exports.entries')!.getCell('B2').numFmt).toBe('h:mm AM/PM')
  })
})

describe('exports in the team time zone', () => {
  afterEach(() => {
    setDeviceZone(null)
    setTeamZone(null)
  })

  // 06:00 UTC is 08:00 in Vienna; the process runs on UTC like a privacy browser.
  const vienna = (): TimeEntry => ({
    ...entry(21, 1),
    start: '2026-09-21T06:00:00.000Z',
    end: '2026-09-21T07:00:00.000Z',
  })

  it('writes CSV and ODS times on the zone clock', () => {
    setTeamZone('Europe/Vienna')
    expect(reportCsv(report([vienna()], de)).split('\r\n')[1]).toMatch(/^2026-09-21;08:00;09:00;/)
    const ods = odsFiles(report([vienna()])).find((f) => f.name === 'content.xml')!.data as string
    expect(ods).toContain('office:time-value="PT08H00M00S"')
  })

  it('shifts Excel cells so Excel shows the zone clock', () => {
    setTeamZone('Europe/Vienna')
    expect(excelDate(new Date('2026-09-21T06:00:00Z')).toISOString()).toBe(
      '2026-09-21T08:00:00.000Z',
    )
    setTeamZone(null)
    expect(excelDate(new Date('2026-09-21T06:00:00Z')).toISOString()).toBe(
      '2026-09-21T06:00:00.000Z',
    )
  })

  it('uses the same workspace day for cross-midnight statistics and all export dates', async () => {
    setDeviceZone('UTC')
    const timeZone = 'Europe/Brussels'
    const range = presetRange('today', new Date('2026-09-20T23:10:00Z'), timeZone)
    const reports = buildReport({
      entries: [
        { ...entry(20, 1), start: '2026-09-20T22:30:00Z', end: '2026-09-20T23:30:00Z', projectId: 'removed' },
        { ...entry(21, 1), start: '2026-09-21T09:00:00Z', end: '2026-09-21T10:00:00Z' },
      ],
      ws: { ...ws, timeZone }, range, filtersText: 'all', charts: {}, t, locale: enUS,
    })
    expect(reports.summary).toEqual({ totalMs: 2 * H, count: 2, trackedDays: 1, avgPerDayMs: 2 * H })
    expect(reports.projects).toContainEqual(expect.objectContaining({ key: 'removed', label: 'advancedStats.historicalProject' }))
    expect(reportFileName(reports, 'pdf')).toBe('time-report_2026-09-21_2026-09-21.pdf')
    expect(reportSheets(reports)[0]!.title).toBe('exports.reportTitle 09/21/2026 – 09/21/2026')
    expect(reportCsv(reports).split('\r\n')[1]).toMatch(/^2026-09-21,00:30,01:30,/)
    const ods = odsFiles(reports).find(({ name }) => name === 'content.xml')!.data as string
    expect(ods).toContain('office:date-value="2026-09-21"')
    expect(ods).toContain('office:time-value="PT00H30M00S"')
    const xlsx = await xlsxWorkbook(reports)
    const row = xlsx.getWorksheet('exports.entries')!.getRow(2)
    expect(row.getCell('date').value).toEqual(new Date('2026-09-21T00:30:00Z'))
    expect(row.getCell('end').value).toEqual(new Date('2026-09-21T01:30:00Z'))
  })
})
