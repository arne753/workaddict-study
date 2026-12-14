import { nlBE } from 'date-fns/locale'
import { useEffect, useState, type CSSProperties } from 'react'
import { HOUR_MS } from '../../domain/studyAnalytics'
import { formatHM } from '../../domain/time'
import { format } from '../../domain/zoned'
import type { WeeklyWrapped, WrappedAward, WrappedWinner } from '../../domain/weeklyWrapped'
import { wrappedAwardCopy, wrappedCopy as copy } from './wrappedCopy'
import { formattedChange, wrappedPercent } from './wrappedFormatting'
import { awardScene, type WrappedSlide } from './wrappedSlides'

export type ProjectLookUp = (id: string) => { name: string; color: string }
const locale = { locale: nlBE }
const names = new Intl.ListFormat('nl-BE')

function CountUp({ ms }: { ms: number }) {
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
  const [shown, setShown] = useState(0)
  useEffect(() => {
    if (reduced || !ms) return
    let frame = 0
    const start = performance.now()
    const update = (now: number) => {
      const progress = Math.min(1, (now - start) / 650)
      setShown(ms * (1 - (1 - progress) ** 3))
      if (progress < 1) frame = requestAnimationFrame(update)
    }
    frame = requestAnimationFrame(update)
    return () => cancelAnimationFrame(frame)
  }, [ms, reduced])
  return <span aria-label={formatHM(ms)}><span aria-hidden="true">{formatHM(reduced ? ms : shown)}</span></span>
}

function Bars({ rows }: { rows: { label: string; value: string; share: number; color?: string }[] }) {
  return <ul className="wrapped-bars">{rows.map((row, index) => <li key={`${row.label}/${index}`}>
    <div><span>{row.label}</span><b>{row.value}</b></div>
    <span className="wrapped-bar" aria-hidden="true"><i style={{ width: `${row.share * 100}%`, background: row.color }} /></span>
  </li>)}</ul>
}

function awardScore(award: WrappedAward, winner: WrappedWinner) {
  switch (award.id) {
    case 'allRounder': return copy.subjectCount(winner.score)
    case 'specialist': return wrappedPercent(winner.score)
    case 'comeback':
    case 'recordBreaker': return `+${formatHM(winner.score)}`
    default: return formatHM(winner.score)
  }
}

function awardDetail(award: WrappedAward, winner: WrappedWinner, zone: string, project: ProjectLookUp) {
  if (award.id === 'peakDay' && winner.dayStart !== undefined) return format(winner.dayStart, 'EEEE d MMMM', locale, zone)
  if (award.id === 'specialist' && winner.projectId) return `${formatHM(winner.actual ?? 0)} · ${project(winner.projectId).name}`
  if (award.id === 'comeback' || award.id === 'recordBreaker') return `${formatHM(winner.previous ?? 0)} → ${formatHM(winner.actual ?? 0)}`
  return null
}

function AwardScene({ award, login, zone, project }: { award: WrappedAward; login: string; zone: string; project: ProjectLookUp }) {
  const winner = award.winners.find((entry) => entry.login === login) ?? award.winners[0]
  if (!winner) return null
  const own = winner.login === login
  const others = award.winners.filter((entry) => entry.login !== winner.login)
  const tied = others.slice(0, 3).map((entry) => entry.login)
  if (others.length > tied.length) tied.push(copy.otherWinners(others.length - tied.length))
  const { name, rule, stat } = wrappedAwardCopy[award.id]
  const detail = awardDetail(award, winner, zone, project)
  return <div className="wrapped-award" data-award={award.id}>
    {own && <div className="wrapped-confetti" aria-hidden="true">
      {Array.from({ length: 18 }, (_unused, index) => <i key={index} style={{ '--piece': index } as CSSProperties} />)}
    </div>}
    <p className="wrapped-eyebrow">{copy.awardKicker}</p>
    <h2>{name}</h2>
    <div className="wrapped-award-result">
      <span className="wrapped-award-medal" aria-hidden="true">✷</span>
      <p className="wrapped-award-winner">{winner.login}{own && <small>{copy.you}</small>}</p>
      <p className="wrapped-award-stat">{awardScore(award, winner)}</p>
      <p>{stat}{detail && <> · {detail}</>}</p>
    </div>
    {tied.length > 0 && <p className="wrapped-award-tie"><strong>{copy.sharedFirst}</strong> · {copy.tiedWith(names.format(tied))}</p>}
    <p className="wrapped-muted">{rule}</p>
  </div>
}

export function WrappedScenes({ slide, recap, login, zone, dates, project }: {
  slide: Exclude<WrappedSlide, 'welcome' | 'summary'>; recap: WeeklyWrapped; login: string; zone: string; dates: string; project: ProjectLookUp
}) {
  const { personal, team } = recap
  const prior = personal.previous
  const verified = recap.availability === 'ready'
  switch (slide) {
    case 'total': return <div className="wrapped-reveal">
      <p className="wrapped-eyebrow">{copy.titleTotal}</p>
      <h2 className="wrapped-huge"><CountUp ms={personal.ms} /></h2>
      <p>{copy.trackedTime}</p>
      <dl className="wrapped-facts">
        <div><dt>{copy.sessions}</dt><dd>{personal.sessions}</dd></div>
        <div><dt>{copy.studyDays}</dt><dd>{personal.activeDays} / 7</dd></div>
        <div><dt>{copy.averageDay}</dt><dd>{formatHM(personal.ms / 7)}</dd></div>
        <div><dt>{copy.averageActiveDay}</dt><dd>{personal.activeDays ? formatHM(personal.ms / personal.activeDays) : '—'}</dd></div>
      </dl>
    </div>
    case 'comparison': return <div className="wrapped-copy">
      <p className="wrapped-eyebrow">{copy.comparisonKicker}</p>
      <h2>{copy.comparisonTitle}</h2>
      <p className="wrapped-callout">{formattedChange(personal.ms, prior)}</p>
      <Bars rows={[
        { label: copy.recapWeek, value: formatHM(personal.ms), share: personal.ms / (Math.max(personal.ms, prior ?? 0) || 1) },
        ...(prior !== null ? [{ label: copy.priorWeek, value: formatHM(prior), share: prior / (Math.max(personal.ms, prior) || 1), color: '#b2a1ee' }] : []),
      ]} />
      <p className="wrapped-muted">{copy.timeNotProductivity}</p>
    </div>
    case 'subjects': return <div className="wrapped-copy">
      <p className="wrapped-eyebrow">{copy.subjectCount(personal.projects.length)}</p>
      <h2>{copy.subjectsTitle}</h2>
      {personal.projects.length ? <>
        <p className="wrapped-callout">{project(personal.projects[0]!.id).name}</p>
        <Bars rows={personal.projects.slice(0, 5).map(({ id, ms }) => ({ label: project(id).name,
          value: `${formatHM(ms)} · ${wrappedPercent(ms / personal.ms)}`, share: ms / personal.ms, color: project(id).color }))} />
      </> : <p>{copy.noProjects}</p>}
    </div>
    case 'rhythm': {
      const peak = personal.rhythm.peakHour
      return <div className="wrapped-copy">
        <p className="wrapped-eyebrow">{copy.rhythmKicker}</p>
        <h2>{copy.rhythmTitle}</h2>
        {peak !== null && <p className="wrapped-callout">{format(peak * HOUR_MS, 'HH:mm', locale, 'UTC')}</p>}
        {personal.rhythm.busiest && <p>{copy.busiest(format(personal.rhythm.busiest.day.start, 'EEEE', locale, zone),
          formatHM(personal.rhythm.busiest.ms))}</p>}
        <ul className="wrapped-rhythm" aria-label={copy.dailyTime}>{personal.rhythm.daily.map(({ day, ms }) => <li key={day.key}>
          <b>{formatHM(ms)}</b><span aria-hidden="true"><i style={{ height: `${ms / (personal.rhythm.busiest?.ms || 1) * 100}%` }} /></span>
          <span>{format(day.start, 'EEE', locale, zone)}</span>
        </li>)}</ul>
        <div className="wrapped-dayparts">{Object.entries(copy.parts).map(([part, label]) => <span key={part}>
          {label} · <b>{formatHM(personal.rhythm.parts[part as keyof typeof copy.parts])}</b></span>)}</div>
        <p className="wrapped-muted">{copy.weekendShare(formatHM(personal.rhythm.weekdays), formatHM(personal.rhythm.weekend))}</p>
      </div>
    }
    case 'records': return <div className="wrapped-copy">
      <p className="wrapped-eyebrow">{copy.recordsKicker}</p>
      <h2>{copy.recordsTitle}</h2>
      {personal.records.length ? <ul className="wrapped-records">{personal.records.map((record) => <li key={record.id}>
        <div><b>{record.projectId ? project(record.projectId).name : copy.records[record.id]}</b>
          <span>{copy.records[record.status]}</span></div>
        <strong>{record.id === 'days' ? copy.dayCount(record.current) : formatHM(record.current)}</strong>
        <span>{copy.recordBaseline(record.id === 'days' ? copy.dayCount(record.previous) : formatHM(record.previous))}</span>
      </li>)}</ul> : <p>{copy.noRecords}</p>}
    </div>
    case 'ranking': {
      const rank = personal.rank?.rank
      const previous = personal.priorRank?.rank
      return <div className="wrapped-copy">
        <p className="wrapped-eyebrow">{copy.rankingKicker}</p>
        <h2>{copy.rankingTitle}</h2>
        {verified && rank !== undefined ? <>
          <p className="wrapped-position">#{rank}</p>
          <p>{copy.rankParticipants(team.members)}</p>
          {previous !== undefined && <p>{copy.previousRank(previous, rank)} · {copy.rankChange(previous - rank)}</p>}
          {personal.progression.length > 0 &&
            <ol className="wrapped-progression" aria-label={copy.rankTimeline}>
              {[...personal.progression, { start: recap.week.start, rank, participants: team.members }].map((point) => <li key={point.start}>
                <span>{format(point.start, 'd MMM', locale, zone)}</span><b>#{point.rank}</b><span>{copy.rankParticipants(point.participants)}</span>
              </li>)}
            </ol>}
        </> : <p>{verified ? copy.notRanked : copy.notVerified}</p>}
        <p className="wrapped-muted">{copy.rankingRules}</p>
      </div>
    }
    case 'rival': return <div className="wrapped-copy">
      <p className="wrapped-eyebrow">{copy.rivalKicker}</p>
      <h2>{copy.rivalTitle}</h2>
      {personal.gap !== null && <>
        <p className="wrapped-position">{formatHM(personal.gap)}</p>
        <p>{personal.gap ? copy.rivalGap : copy.rivalTie}</p>
        <ul className="wrapped-leaderboard"><li><span>{login} · {copy.you}</span><b>{formatHM(personal.ms)}</b></li>
          {personal.rivals.map((person) => <li key={person.login}><span>{person.login}</span><b>{formatHM(person.ms)}</b></li>)}
        </ul>
      </>}
    </div>
    case 'team': {
      const leaders = verified ? team.ranking.filter(({ rank }) => rank <= 3) : []
      return <div className="wrapped-copy">
        <p className="wrapped-eyebrow">{dates}</p>
        <h2>{copy.teamTitle}</h2>
        <p className="wrapped-position">{formatHM(team.ms)}</p>
        <p>{copy.personHours} · {formattedChange(team.ms, team.previous)}</p>
        <dl className="wrapped-facts">
          <div><dt>{copy.participants}</dt><dd>{team.members}</dd></div>
          <div><dt>{copy.sessions}</dt><dd>{team.sessions}</dd></div>
          <div><dt>{copy.projects}</dt><dd>{team.projects.length}</dd></div>
          {team.previous !== null && <div><dt>{copy.priorWeek}</dt><dd>{formatHM(team.previous)}</dd></div>}
          {team.projects[0] && <div><dt>{copy.topProject}</dt><dd>{project(team.projects[0].id).name}</dd></div>}
        </dl>
        {leaders.length > 0 && <ol className="wrapped-leaderboard" aria-label={copy.leaderboard}>
          {leaders.slice(0, 6).map((person) => <li key={person.login}><span>#{person.rank} · {person.login}</span><b>{formatHM(person.ms)}</b></li>)}
          {leaders.length > 6 && <li>{copy.moreLeaders(leaders.length - 6)}</li>}
        </ol>}
      </div>
    }
    default: {
      const award = recap.awards.find(({ id }) => awardScene(id) === slide)
      return verified && award ? <AwardScene award={award} login={login} zone={zone} project={project} /> : null
    }
  }
}
