import { nlBE } from 'date-fns/locale'
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type TouchEvent } from 'react'
import { memberName } from '../../domain/displayName'
import type { MembershipHistory } from '../../domain/comeback'
import { useSessionData } from '../auth/AuthContext'
import { useMembers } from '../data/hooks'
import { formatHM } from '../../domain/time'
import type { RunningTimer, TimeEntry, Workspace } from '../../domain/types'
import { weeklyWrapped, type WeeklyWrapped } from '../../domain/weeklyWrapped'
import { publishedStudyWeek, usesCompletedWrappedSessions, WRAPPED_RECOVERY_WEEK_ID, wrappedOpeningProof, wrappedWeekId, type WrappedOpeningProof, type WrappedWeek } from '../../domain/wrappedWeek'
import { differenceInCalendarDays, format, startOfWeek } from '../../domain/zoned'
import { WrappedScenes, type ProjectLookUp } from './WrappedScenes'
import { wrappedAwardCopy, wrappedCopy as copy } from './wrappedCopy'
import { formattedChange } from './wrappedFormatting'
import type { WrappedPosterData } from './wrappedPoster'
import { storySlides, type WrappedSlide } from './wrappedSlides'
import './wrappedStory.css'

const EMPTY_TIMERS: readonly RunningTimer[] = []
const locale = { locale: nlBE }

interface WrappedStoryProps {
  login: string
  workspace: Workspace
  entries: readonly TimeEntry[] | undefined
  timers: readonly RunningTimer[] | undefined
  now: number
  zone: string
  verifiedFor: (week: WrappedWeek) => boolean
  waiting: boolean
  eligibleMembers?: ReadonlySet<string>
  memberships?: MembershipHistory
  onClose: () => void
  onOpen: (week: WrappedWeek, proof: WrappedOpeningProof) => void
}

export default function WrappedStory({ login, workspace, entries, timers, now, zone, verifiedFor, waiting, eligibleMembers, memberships, onClose, onOpen }: WrappedStoryProps) {
  const workspaceId = useSessionData().adapter.wrappedWorkspaceId
  const { data: members } = useMembers()
  const display = (person: string) => memberName(members?.find((member) => member.login.toLowerCase() === person.toLowerCase()) ?? { login: person })
  const ownName = display(login)
  const heading = useId()
  const dialog = useRef<HTMLDialogElement>(null)
  const stage = useRef<HTMLElement>(null)
  const touch = useRef<{ across: number; down: number } | null>(null)
  const [offset, setOffset] = useState(0)
  const [requestedSlide, setSlide] = useState<WrappedSlide>('welcome')
  const [archiveOpen, setArchiveOpen] = useState(false)
  const [poster, setPoster] = useState<{ source: WrappedPosterData; file: File | null }>()
  const [analysis, setAnalysis] = useState<{ input: Parameters<typeof weeklyWrapped>[0]; result: WeeklyWrapped; ms: number }>()
  const latest = useMemo(() => publishedStudyWeek(now, zone), [now, zone])
  const week = useMemo(() => publishedStudyWeek(now, zone, offset), [now, zone, offset])
  const verified = verifiedFor(week)
  const recapTimers = usesCompletedWrappedSessions(wrappedWeekId(week)) ? EMPTY_TIMERS : timers ?? EMPTY_TIMERS
  const input = useMemo(() => entries ? { workspaceId, entries, timers: recapTimers, login, now, zone, week, verified, eligibleMembers, memberships } : null,
    [workspaceId, entries, recapTimers, login, now, zone, week, verified, eligibleMembers, memberships])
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
  const recalculating = !recap && analysis !== undefined
  const provisional = recap?.availability === 'provisional'
  const verifying = provisional && (!verified || week.key === latest.key || wrappedWeekId(week) === WRAPPED_RECOVERY_WEEK_ID)
  const navigationPending = recalculating || verifying
  const slides = storySlides(verifying ? null : recap)
  const index = Math.max(0, slides.indexOf(requestedSlide))
  const slide = slides[index] ?? 'welcome'
  const dates = `${format(week.start, 'PP', locale, zone)} – ${format(week.end - 1, 'PP', locale, zone)}`
  const projects = useMemo(() => new Map(workspace.projects.map((project) => [project.id, project])), [workspace.projects])
  const project: ProjectLookUp = (id) => projects.get(id) ?? { name: copy.historicalProject(id), color: '#b5a6de' }
  const oldest = (analysis?.input.entries === entries ? analysis?.result.oldest : null) ?? null
  const archiveLimit = oldest === null ? 0 : Math.round(differenceInCalendarDays(latest.start, startOfWeek(oldest, zone), zone) / 7)
  const availableOffsets = useMemo(() => archiveOpen ? Array.from({ length: Math.max(0, archiveLimit) + 1 }, (_unused, position) =>
    publishedStudyWeek(now, zone, position)) : [], [archiveOpen, archiveLimit, now, zone])

  useEffect(() => {
    const element = dialog.current
    if (!element) return
    const opener = document.activeElement as HTMLElement | null
    element.showModal()
    return () => { element.close(); opener?.focus() }
  }, [])

  useEffect(() => {
    if (!dialog.current?.open || !recap || (recap.availability !== 'ready' && recap.availability !== 'empty')) return
    onOpen(week, wrappedOpeningProof(week, recap.personal.awards))
  }, [onOpen, recap, week])

  useEffect(() => { if (stage.current) stage.current.scrollTop = 0 }, [week.key, slide])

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
  const weekLabel = copy.week(week.number, week.year)
  const posterData = useMemo<WrappedPosterData | null>(() => {
    if (!recap || recap.availability !== 'ready') return null
    const info = recap.personal
    const subject = info.projects[0]
    const subjectName = subject ? projects.get(subject.id)?.name ?? copy.historicalProject(subject.id) : '—'
    return { brand: copy.title, name: ownName, week: weekLabel, dates, duration: formatHM(info.ms),
      durationLabel: copy.trackedTime,
      awards: info.awards.map((id) => wrappedAwardCopy[id].name), awardsLabel: copy.awardsTitle,
      stats: [{ label: copy.sessions, value: String(info.sessions) }, { label: copy.studyDays, value: String(info.activeDays) },
        { label: copy.rankingKicker, value: info.rank ? `#${info.rank.rank}` : '—' },
        { label: copy.averageActiveDay, value: info.activeDays ? formatHM(info.ms / info.activeDays) : '—' },
        { label: copy.priorWeek, value: formattedChange(info.ms, info.previous) },
        { label: copy.topProject, value: subjectName }],
    }
  }, [recap, ownName, weekLabel, dates, projects])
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
      void navigator.share({ title: copy.title, files: [file] })
        .catch((error: unknown) => { if (!(error instanceof DOMException && error.name === 'AbortError')) download() })
    } else download()
  }

  const unavailable = recap?.availability === 'unavailable' || (!input && !waiting)
  const empty = recap?.availability === 'empty'
  const position = copy.position(index + 1, slides.length)
  return <dialog ref={dialog} className="wrapped-dialog" lang="nl" aria-labelledby={heading} onKeyDown={keyboard}
    onCancel={(event) => { event.preventDefault(); onClose() }} data-scene={slide} data-recap-ready={recap ? 'true' : 'false'}
    data-recap-availability={recap?.availability} data-calculation-ms={applied?.ms} data-week-start={week.start} data-week-end={week.end}>
    <header className="wrapped-header">
      <div className="wrapped-brand" id={heading}><span aria-hidden="true">✷</span> {copy.title}</div>
      <div className="wrapped-actions">
        <button type="button" className="wrapped-button" aria-expanded={archiveOpen}
          onClick={() => setArchiveOpen((open) => !open)}>{copy.archive}</button>
        <button type="button" className="wrapped-button wrapped-close" aria-label={copy.close} onClick={onClose}>×</button>
      </div>
    </header>
    <div className="wrapped-progress" role="progressbar" aria-label={copy.progress}
      aria-valuemin={1} aria-valuemax={slides.length} aria-valuenow={index + 1} aria-valuetext={position}>
      {slides.map((step, position) => <span className={position <= index ? 'wrapped-progress-on' : undefined} key={step} />)}
    </div>
    {archiveOpen && <section className="wrapped-archive" aria-label={copy.archive}>
      <button className="wrapped-button" type="button" disabled={offset >= archiveLimit} onClick={() => chooseWeek(offset + 1)}>{copy.older}</button>
      <label>{copy.chooseWeek}<select className="wrapped-select" value={offset} onChange={(event) => chooseWeek(Number(event.target.value))}>
        {availableOffsets.map((option, position) => <option value={position} key={option.key}>
          {format(option.start, 'PP', locale, zone)} – {format(option.end - 1, 'PP', locale, zone)}
          {oldest !== null && option.start < oldest ? ` · ${copy.coverageLimited}` : ''}
        </option>)}
      </select></label>
      <button className="wrapped-button" type="button" disabled={!offset} onClick={() => chooseWeek(Math.min(archiveLimit, offset - 1))}>{copy.newer}</button>
    </section>}
    {provisional && <p className="wrapped-notice" role="status">{verifying ? copy.verifying : copy.provisional}</p>}
    <section ref={stage} className="wrapped-stage" tabIndex={0} onTouchStart={startSwipe} onTouchEnd={completeSwipe}>
      <div key={`${week.key}/${slide}`}>
        {slide === 'welcome' ? <div className="wrapped-welcome">
          <p className="wrapped-eyebrow">{weekLabel} · {dates}</p>
          <span className="wrapped-emblem" aria-hidden="true">✷</span>
          <h2>{copy.welcome(login)}</h2>
          <p>{unavailable ? copy.unavailable : empty ? copy.empty : !recap || verifying ? copy.waiting :
            recap.personal.ms ? copy.welcomeActivity(recap.personal.activeDays) :
            recap.availability === 'ready' && !recap.team.ms ? copy.completionOnly : copy.personalEmpty}</p>
        </div> : slide === 'summary' && recap ? <div className="wrapped-summary">
          <div className="wrapped-poster-preview">
            <p className="wrapped-eyebrow">✷ {copy.title}</p><h2 title={`@${login}`}>{ownName}</h2><p>{weekLabel} · {dates}</p>
            <strong>{formatHM(recap.personal.ms)}</strong><p>{copy.trackedTime}</p>
            {posterData && <><dl>{posterData.stats.map(({ label, value }) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
              {posterData.awards.length > 0 && <p>{posterData.awards.join(' · ')}</p>}</>}
          </div>
          <div className="wrapped-summary-actions">
            <button type="button" className="wrapped-button" onClick={() => setSlide('welcome')}>{copy.replay}</button>
            <button type="button" className="wrapped-button" disabled={!readyPoster?.file} onClick={download}>{copy.download}</button>
            <button type="button" className="wrapped-button" disabled={!readyPoster?.file} onClick={share}>{copy.share}</button>
            <button type="button" className="wrapped-button wrapped-primary" onClick={onClose}>{copy.dashboard}</button>
            {!posterData && <p>{copy.shareNotVerified}</p>}
            {readyPoster?.file === null && <p role="status">{copy.posterFailed}</p>}
          </div>
          </div> : recap && slide !== 'summary' ? <WrappedScenes slide={slide} recap={recap} login={login} zone={zone} dates={dates} project={project} display={display} /> : null}
      </div>
    </section>
    <footer className="wrapped-navigation">
      <button className="wrapped-button" type="button" disabled={!index} onClick={() => move(-1)}>{copy.back}</button>
      <span aria-live="polite">{position}</span>
      {navigationPending || index + 1 < slides.length ? <button className="wrapped-button wrapped-primary" type="button"
        disabled={navigationPending} onClick={() => move(1)}>{copy.next}</button>
        : <button className="wrapped-button wrapped-primary" type="button" onClick={onClose}>{copy.done}</button>}
    </footer>
  </dialog>
}
