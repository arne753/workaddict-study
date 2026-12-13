import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type TouchEvent } from 'react'
import { formatHM } from '../../domain/time'
import type { RunningTimer, TimeEntry, Workspace } from '../../domain/types'
import { weeklyWrapped, type WeeklyWrapped } from '../../domain/weeklyWrapped'
import { completedStudyWeek } from '../../domain/wrappedWeek'
import { differenceInCalendarDays, format, startOfWeek } from '../../domain/zoned'
import { useI18n } from '../../i18n'
import { WrappedScenes, type ProjectLookUp, type WrappedSlide } from './WrappedScenes'
import { formattedChange } from './wrappedFormatting'
import type { WrappedPosterData } from './wrappedPoster'
import './wrappedStory.css'

const EMPTY_TIMERS: readonly RunningTimer[] = []

function storySlides(recap: WeeklyWrapped | null): WrappedSlide[] {
  if (!recap || recap.availability === 'empty' || recap.availability === 'unavailable') return ['welcome']
  if (!recap.personal.ms) return ['welcome', 'team', 'awards', 'summary']
  return ['welcome', 'total', 'comparison', 'subjects', 'rhythm', 'personality', 'records', 'ranking',
    ...(recap.personal.rivals.length ? ['rival' as const] : []), 'awards', 'team', 'summary']
}

interface WrappedStoryProps {
  login: string
  workspace: Workspace
  entries: readonly TimeEntry[] | undefined
  timers: readonly RunningTimer[] | undefined
  now: number
  zone: string
  verified: boolean
  waiting: boolean
  onClose: () => void
  onOpen: (week: string) => void
}

export default function WrappedStory({ login, workspace, entries, timers, now, zone, verified, waiting, onClose, onOpen }: WrappedStoryProps) {
  const { t, lang, locale } = useI18n()
  const heading = useId()
  const dialog = useRef<HTMLDialogElement>(null)
  const touch = useRef<{ across: number; down: number } | null>(null)
  const [offset, setOffset] = useState(0)
  const [requestedSlide, setSlide] = useState<WrappedSlide>('welcome')
  const [archiveOpen, setArchiveOpen] = useState(false)
  const [poster, setPoster] = useState<{ source: WrappedPosterData; file: File | null }>()
  const [analysis, setAnalysis] = useState<{ input: Parameters<typeof weeklyWrapped>[0]; result: WeeklyWrapped; ms: number }>()
  const latest = useMemo(() => completedStudyWeek(now, zone), [now, zone])
  const week = useMemo(() => completedStudyWeek(now, zone, offset), [now, zone, offset])
  const input = useMemo(() => entries ? { entries, timers: timers ?? EMPTY_TIMERS,
    groups: workspace.study?.groups ?? [], login, now, zone, week, verified } : null,
  [entries, timers, workspace, login, now, zone, week, verified])
  useEffect(() => {
    if (!input) return
    const frame = requestAnimationFrame(() => {
      const started = performance.now()
      const result = weeklyWrapped(input)
      setAnalysis({ input, result, ms: Math.round(performance.now() - started) })
    })
    return () => cancelAnimationFrame(frame)
  }, [input])
  const applied = input === analysis?.input ? analysis : undefined
  const recap = applied?.result ?? null
  const slides = storySlides(recap)
  const index = Math.max(0, slides.indexOf(requestedSlide))
  const slide = slides[index] ?? 'welcome'
  const dates = `${format(week.start, 'PP', { locale }, zone)} – ${format(week.end - 1, 'PP', { locale }, zone)}`
  const projects = useMemo(() => new Map(workspace.projects.map((project) => [project.id, project])), [workspace.projects])
  const project: ProjectLookUp = (id) => projects.get(id) ?? { name: t('advancedStats.historicalProject', { id }), color: '#b5a6de' }
  const oldest = (analysis?.input.entries === entries ? analysis?.result.oldest : null) ?? null
  const archiveLimit = oldest === null ? 0 : Math.round(differenceInCalendarDays(latest.start, startOfWeek(oldest, zone), zone) / 7)
  const availableOffsets = useMemo(() => archiveOpen ? Array.from({ length: Math.max(0, archiveLimit) + 1 }, (_unused, position) =>
    completedStudyWeek(now, zone, position)) : [], [archiveOpen, archiveLimit, now, zone])

  useEffect(() => {
    const element = dialog.current
    if (!element) return
    const opener = document.activeElement as HTMLElement | null
    element.showModal()
    onOpen(latest.key)
    return () => { element.close(); opener?.focus() }
  }, [latest.key, onOpen])

  const chooseWeek = (position: number) => {
    if (position < 0 || position > archiveLimit) return
    setOffset(position)
    setSlide('welcome')
  }
  const move = (delta: number) => { const next = slides[index + delta]; if (next) setSlide(next) }
  const keyboard = (event: KeyboardEvent<HTMLDialogElement>) => {
    if ((event.target as HTMLElement).closest('input, select, textarea')) return
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault()
      move(event.key === 'ArrowLeft' ? -1 : 1)
    }
  }
  const startSwipe = (event: TouchEvent<HTMLElement>) => {
    const first = event.touches[0]
    touch.current = first && !(event.target as HTMLElement).closest('button, a, input, select')
      ? { across: first.clientX, down: first.clientY } : null
  }
  const completeSwipe = (event: TouchEvent<HTMLElement>) => {
    const first = touch.current
    const last = event.changedTouches[0]
    touch.current = null
    if (!first || !last) return
    const across = last.clientX - first.across
    if (Math.abs(across) > 60 && Math.abs(last.clientY - first.down) < Math.abs(across) * .55) move(across > 0 ? -1 : 1)
  }
  const weekLabel = t('wrapped.week', { week: week.number, year: week.year })
  const posterData = useMemo<WrappedPosterData | null>(() => {
    if (!recap || recap.availability !== 'ready') return null
    const info = recap.personal
    const subject = info.projects[0]
    const subjectName = subject ? projects.get(subject.id)?.name ?? t('advancedStats.historicalProject', { id: subject.id }) : '—'
    const groupRank = info.groups.filter(({ rank }) => rank !== null).map(({ rank, name }) => `#${rank} ${name}`).join(' · ')
    return { brand: t('wrapped.name'), name: login, week: weekLabel, dates, duration: formatHM(info.ms),
      durationLabel: t('wrapped.trackedTime'), personality: info.personality ? t(`wrapped.personalities.${info.personality.id}.name`) : null,
      awards: info.awards.map((id) => t(`wrapped.awards.${id}.name`)), awardsLabel: t('wrapped.awardsTitle'),
      stats: [{ label: t('advancedStats.sessions'), value: String(info.sessions) }, { label: t('advancedStats.studyDays'), value: String(info.activeDays) },
        { label: t('wrapped.teamRank'), value: info.rank ? `#${info.rank.rank}` : '—' }, { label: t('wrapped.groupRank'), value: groupRank || '—' },
        { label: t('wrapped.priorWeek'), value: formattedChange(info.ms, info.previous, t, lang) },
        { label: t('advancedStats.topProject'), value: subjectName }],
    }
  }, [recap, login, weekLabel, dates, projects, t, lang])
  useEffect(() => {
    if (slide !== 'summary' || !posterData) return
    let active = true
    void import('./wrappedPoster').then((module) => module.makeWrappedPoster(posterData)).then((file) => {
      if (active) setPoster({ source: posterData, file })
    }).catch(() => { if (active) setPoster({ source: posterData, file: null }) })
    return () => { active = false }
  }, [slide, posterData])
  const readyPoster = poster?.source === posterData ? poster : undefined
  const download = () => {
    if (readyPoster?.file) void import('./wrappedPoster').then((module) => { if (readyPoster.file) module.downloadWrappedPoster(readyPoster.file) })
  }
  const share = () => {
    const file = readyPoster?.file
    if (!file) return
    if (navigator.share && navigator.canShare?.({ files: [file] })) {
      void navigator.share({ title: t('wrapped.name'), files: [file] })
        .catch((error: unknown) => { if (!(error instanceof DOMException && error.name === 'AbortError')) download() })
    } else download()
  }

  const unavailable = recap?.availability === 'unavailable' || (!input && !waiting)
  const empty = recap?.availability === 'empty'
  return <dialog ref={dialog} className="wrapped-dialog" aria-labelledby={heading} onKeyDown={keyboard}
    onCancel={(event) => { event.preventDefault(); onClose() }} data-scene={slide} data-recap-ready={recap ? 'true' : 'false'}
    data-recap-availability={recap?.availability} data-calculation-ms={applied?.ms} data-week-start={week.start} data-week-end={week.end}>
    <header className="wrapped-header">
      <div className="wrapped-brand" id={heading}><span aria-hidden="true">✷</span> {t('wrapped.name')}</div>
      <div className="wrapped-actions">
        <button type="button" className="wrapped-button" aria-expanded={archiveOpen}
          onClick={() => setArchiveOpen((open) => !open)}>{t('wrapped.archive')}</button>
        <button type="button" className="wrapped-button wrapped-close" aria-label={t('wrapped.close')} onClick={onClose}>×</button>
      </div>
    </header>
    <div className="wrapped-progress" role="progressbar" aria-label={t('wrapped.progress')}
      aria-valuemin={1} aria-valuemax={slides.length} aria-valuenow={index + 1}>
      {slides.map((step, position) => <span className={position <= index ? 'wrapped-progress-on' : undefined} key={step} />)}
    </div>
    {archiveOpen && <section className="wrapped-archive" aria-label={t('wrapped.archive')}>
      <button className="wrapped-button" type="button" disabled={offset >= archiveLimit} onClick={() => chooseWeek(offset + 1)}>{t('wrapped.older')}</button>
      <label>{t('wrapped.chooseWeek')}<select className="wrapped-select" value={offset} onChange={(event) => chooseWeek(Number(event.target.value))}>
        {availableOffsets.map((option, position) => <option value={position} key={option.key}>
          {format(option.start, 'PP', { locale }, zone)} – {format(option.end - 1, 'PP', { locale }, zone)}
          {oldest !== null && option.start < oldest ? ` · ${t('wrapped.coverageLimited')}` : ''}
        </option>)}
      </select></label>
      <button className="wrapped-button" type="button" disabled={!offset} onClick={() => chooseWeek(Math.min(archiveLimit, offset - 1))}>{t('wrapped.newer')}</button>
    </section>}
    {recap?.availability === 'provisional' && <p className="wrapped-notice" role="status">{t('wrapped.provisional')}</p>}
    <section className="wrapped-stage" key={`${week.key}/${slide}`} tabIndex={0} onTouchStart={startSwipe} onTouchEnd={completeSwipe}>
      {slide === 'welcome' ? <div className="wrapped-welcome">
        <p className="wrapped-eyebrow">{weekLabel} · {dates}</p>
        <span className="wrapped-emblem" aria-hidden="true">✷</span>
        <h2>{t('wrapped.welcomeTitle', { name: login })}</h2>
        <p>{t(unavailable ? 'wrapped.unavailable' : empty ? 'wrapped.empty' : !recap ? 'wrapped.waiting' :
          recap.personal.ms ? 'wrapped.welcomeActivity' : 'wrapped.personalEmpty', { count: recap?.personal.activeDays ?? 0 })}</p>
      </div> : slide === 'summary' && recap ? <div className="wrapped-summary">
        <div className="wrapped-poster-preview">
          <p className="wrapped-eyebrow">✷ {t('wrapped.name')}</p><h2>{login}</h2><p>{weekLabel} · {dates}</p>
          <strong>{formatHM(recap.personal.ms)}</strong><p>{t('wrapped.trackedTime')}</p>
          {posterData && <><dl>{posterData.stats.map(({ label, value }) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
            {posterData.personality && <p className="wrapped-poster-personality">✷ {posterData.personality}</p>}
            {posterData.awards.length > 0 && <p>{posterData.awards.join(' · ')}</p>}</>}
        </div>
        <div className="wrapped-summary-actions">
          <button type="button" className="wrapped-button" onClick={() => setSlide('welcome')}>{t('wrapped.replay')}</button>
          <button type="button" className="wrapped-button" disabled={!readyPoster?.file} onClick={download}>{t('wrapped.download')}</button>
          <button type="button" className="wrapped-button" disabled={!readyPoster?.file} onClick={share}>{t('wrapped.share')}</button>
          <button type="button" className="wrapped-button wrapped-primary" onClick={onClose}>{t('wrapped.dashboard')}</button>
          {!posterData && <p>{t('wrapped.shareNotVerified')}</p>}
          {readyPoster?.file === null && <p role="status">{t('wrapped.posterFailed')}</p>}
        </div>
      </div> : recap && slide !== 'summary' ? <WrappedScenes slide={slide} recap={recap} login={login} zone={zone} dates={dates} project={project} /> : null}
    </section>
    <footer className="wrapped-navigation">
      <button className="wrapped-button" type="button" disabled={!index} onClick={() => move(-1)}>{t('wrapped.back')}</button>
      <span aria-live="polite">{t('wrapped.position', { index: index + 1, total: slides.length })}</span>
      {index + 1 < slides.length ? <button className="wrapped-button wrapped-primary" type="button" onClick={() => move(1)}>{t('wrapped.next')}</button>
        : <button className="wrapped-button wrapped-primary" type="button" onClick={onClose}>{t('wrapped.done')}</button>}
    </footer>
  </dialog>
}
