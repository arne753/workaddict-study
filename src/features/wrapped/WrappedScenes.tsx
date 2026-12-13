import { useEffect, useState, type CSSProperties } from 'react'
import { HOUR_MS } from '../../domain/studyAnalytics'
import { formatHM } from '../../domain/time'
import { format } from '../../domain/zoned'
import type { WeeklyWrapped, WrappedAward, WrappedWinner } from '../../domain/weeklyWrapped'
import { useI18n } from '../../i18n'
import { formattedChange } from './wrappedFormatting'

export type WrappedSlide = 'welcome' | 'total' | 'comparison' | 'subjects' | 'rhythm' | 'personality' |
  'records' | 'ranking' | 'rival' | 'awards' | 'team' | 'summary'

export type ProjectLookUp = (id: string) => { name: string; color: string }
type Translate = ReturnType<typeof useI18n>['t']

function CountUp({ ms }: { ms: number }) {
  const [shown, setShown] = useState(() => window.matchMedia('(prefers-reduced-motion: reduce)').matches ? ms : 0)
  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches || !ms) return
    let frame = 0
    const start = performance.now()
    const update = (now: number) => {
      const progress = Math.min(1, (now - start) / 650)
      setShown(ms * (1 - (1 - progress) ** 3))
      if (progress < 1) frame = requestAnimationFrame(update)
    }
    frame = requestAnimationFrame(update)
    return () => cancelAnimationFrame(frame)
  }, [ms])
  return <span aria-label={formatHM(ms)}><span aria-hidden="true">{formatHM(shown)}</span></span>
}

function Bars({ rows }: { rows: { label: string; value: string; share: number; color?: string }[] }) {
  return <ul className="wrapped-bars">{rows.map((row, index) => <li key={`${row.label}/${index}`}>
    <div><span>{row.label}</span><b>{row.value}</b></div>
    <span className="wrapped-bar" aria-hidden="true"><i style={{ width: `${row.share * 100}%`, background: row.color }} /></span>
  </li>)}</ul>
}

function awardScore(award: WrappedAward, winner: WrappedWinner, t: Translate, lang: string, project: ProjectLookUp) {
  switch (award.id) {
    case 'consistent': return t('advancedStats.dayCount', { count: winner.score })
    case 'allRounder': return t('wrapped.awards.meaningfulCount', { count: winner.score })
    case 'specialist': return `${new Intl.NumberFormat(lang, { style: 'percent', maximumFractionDigits: 1 }).format(winner.score)} · ${
      formatHM(winner.actual ?? 0)} · ${winner.projectId ? project(winner.projectId).name : ''}`
    case 'comeback': return `+${formatHM(winner.score)} · ${formatHM(winner.previous ?? 0)} → ${formatHM(winner.actual ?? 0)}${
      winner.previous === 0 ? ` · ${t('advancedStats.newActivity')}` : ''}`
    case 'recordBreaker': return `+${formatHM(winner.score)} · ${formatHM(winner.previous ?? 0)} → ${formatHM(winner.actual ?? 0)}`
    default: return formatHM(winner.score)
  }
}

export function WrappedScenes({ slide, recap, login, zone, dates, project }: {
  slide: Exclude<WrappedSlide, 'welcome' | 'summary'>; recap: WeeklyWrapped; login: string; zone: string; dates: string; project: ProjectLookUp
}) {
  const { t, lang, locale, timeFormat } = useI18n()
  const [groupId, setGroupId] = useState('')
  const { personal, team } = recap
  const prior = personal.previous
  const percent = new Intl.NumberFormat(lang, { style: 'percent', maximumFractionDigits: 1 })
  const verified = recap.availability === 'ready'
  const group = personal.groups.find(({ id }) => id === groupId)
  const peak = personal.rhythm.peakHour
  const personality = personal.personality
  const position = group ? group.rank : personal.rank?.rank ?? null
  const previousPosition = group ? group.priorRank : personal.priorRank?.rank ?? null
  const rankedParticipants = group?.participants ?? team.members
  const progression = group?.progression ?? personal.progression
  const movement = position !== null && previousPosition !== null ? previousPosition - position : null

  switch (slide) {
    case 'total': return <div className="wrapped-reveal">
      <p className="wrapped-eyebrow">{t('wrapped.totalTitle')}</p>
      <h2 className="wrapped-huge"><CountUp ms={personal.ms} /></h2>
      <p>{t('wrapped.trackedTime')}</p>
      <dl className="wrapped-facts">
        <div><dt>{t('advancedStats.sessions')}</dt><dd>{personal.sessions}</dd></div>
        <div><dt>{t('advancedStats.studyDays')}</dt><dd>{personal.activeDays} / 7</dd></div>
        <div><dt>{t('wrapped.averageDay')}</dt><dd>{formatHM(personal.ms / 7)}</dd></div>
        <div><dt>{t('advancedStats.averageActiveDay')}</dt><dd>{personal.activeDays ? formatHM(personal.ms / personal.activeDays) : '—'}</dd></div>
      </dl>
    </div>
    case 'comparison': return <div className="wrapped-copy">
      <p className="wrapped-eyebrow">{t('wrapped.comparisonKicker')}</p>
      <h2>{t('wrapped.comparisonTitle')}</h2>
      <p className="wrapped-callout">{formattedChange(personal.ms, prior, t, lang)}</p>
      <Bars rows={[
        { label: t('wrapped.recapWeek'), value: formatHM(personal.ms), share: personal.ms / (Math.max(personal.ms, prior ?? 0) || 1) },
        ...(prior !== null ? [{ label: t('wrapped.priorWeek'), value: formatHM(prior), share: prior / (Math.max(personal.ms, prior) || 1), color: '#b2a1ee' }] : []),
      ]} />
      <p className="wrapped-muted">{t('wrapped.timeNotProductivity')}</p>
    </div>
    case 'subjects': return <div className="wrapped-copy">
      <p className="wrapped-eyebrow">{t('wrapped.subjectsKicker', { count: personal.projects.length })}</p>
      <h2>{t('wrapped.subjectsTitle')}</h2>
      {personal.projects.length ? <>
        <p className="wrapped-callout">{project(personal.projects[0]!.id).name}</p>
        <Bars rows={personal.projects.slice(0, 5).map(({ id, ms }) => ({ label: project(id).name,
          value: `${formatHM(ms)} · ${percent.format(ms / personal.ms)}`, share: ms / personal.ms, color: project(id).color }))} />
      </> : <p>{t('wrapped.noProjects')}</p>}
    </div>
    case 'rhythm': return <div className="wrapped-copy">
      <p className="wrapped-eyebrow">{t('wrapped.rhythmKicker')}</p>
      <h2>{t('wrapped.rhythmTitle')}</h2>
      {peak !== null && <p className="wrapped-callout">{format(peak * HOUR_MS, timeFormat === '12h' ? 'h:mm a' : 'HH:mm', { locale }, 'UTC')}</p>}
      {personal.rhythm.busiest && <p>{t('wrapped.busiest', { day: format(personal.rhythm.busiest.day.start, 'EEEE', { locale }, zone),
        duration: formatHM(personal.rhythm.busiest.ms) })}</p>}
      <ul className="wrapped-rhythm" aria-label={t('wrapped.dailyTime')}>{personal.rhythm.daily.map(({ day, ms }) => <li key={day.key}>
        <b>{formatHM(ms)}</b><span aria-hidden="true"><i style={{ height: `${ms / (personal.rhythm.busiest?.ms || 1) * 100}%` }} /></span>
        <span>{format(day.start, 'EEE', { locale }, zone)}</span>
      </li>)}</ul>
      <div className="wrapped-dayparts">{Object.entries(personal.rhythm.parts).map(([part, ms]) => <span key={part}>
        {t(`wrapped.parts.${part}`)} · <b>{formatHM(ms)}</b></span>)}</div>
      <p className="wrapped-muted">{t('wrapped.weekendShare', { weekday: formatHM(personal.rhythm.weekdays), weekend: formatHM(personal.rhythm.weekend) })}</p>
    </div>
    case 'personality': return <div className="wrapped-personality">
      <div className="wrapped-orbit" aria-hidden="true"><span>✶</span></div>
      <div className="wrapped-copy">
        <p className="wrapped-eyebrow">{t('wrapped.personalityKicker')}</p>
        <h2>{personality ? t(`wrapped.personalities.${personality.id}.name`) : t('wrapped.patternEmerging')}</h2>
        <p>{personality ? t(`wrapped.personalities.${personality.id}.reason`, { count: personality.metric,
          share: percent.format(personality.metric) }) : t('wrapped.patternEmergingNote')}</p>
        <p className="wrapped-muted">{t('wrapped.personalityNote')}</p>
      </div>
    </div>
    case 'records': return <div className="wrapped-copy">
      <p className="wrapped-eyebrow">{t('wrapped.recordsKicker')}</p>
      <h2>{t('wrapped.recordsTitle')}</h2>
      {personal.records.length ? <ul className="wrapped-records">{personal.records.map((record) => <li key={record.id}>
        <div><b>{record.projectId ? project(record.projectId).name : t(`wrapped.records.${record.id}`)}</b>
          <span>{t(`wrapped.records.${record.status}`)}</span></div>
        <strong>{record.id === 'days' ? t('advancedStats.dayCount', { count: record.current }) : formatHM(record.current)}</strong>
        <span>{t('wrapped.recordBaseline', { value: record.id === 'days' ? t('advancedStats.dayCount', { count: record.previous }) : formatHM(record.previous) })}</span>
      </li>)}</ul> : <p>{t('wrapped.noRecords')}</p>}
    </div>
    case 'ranking': return <div className="wrapped-copy">
      <p className="wrapped-eyebrow">{t('wrapped.rankingKicker')}</p>
      <h2>{t('wrapped.rankingTitle')}</h2>
      {verified && personal.rank ? <>
        {personal.groups.length > 0 && <select className="wrapped-select" aria-label={t('wrapped.rankingScope')}
          value={group?.id ?? ''} onChange={(event) => setGroupId(event.target.value)}>
          <option value="">{t('wrapped.teamRank')}</option>
          {personal.groups.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
        </select>}
        <p className="wrapped-position">{position === null ? '—' : `#${position}`}</p>
        <p>{t('wrapped.rankParticipants', { count: rankedParticipants })}</p>
        {movement !== null && <p>
          {t('wrapped.previousRank', { rank: previousPosition, current: position })} · {t(
            movement > 0 ? 'wrapped.rankUp' : movement < 0 ? 'wrapped.rankDown' : 'wrapped.rankUnchanged', { count: Math.abs(movement) })}
        </p>}
        {group && <p className="wrapped-muted">{t('wrapped.currentRoster')}</p>}
        {position !== null && progression.length > 0 &&
          <ol className="wrapped-progression" aria-label={t('wrapped.rankTimeline')}>
            {[...progression, { start: recap.week.start, rank: position, participants: rankedParticipants }].map((point) => <li key={point.start}>
              <span>{format(point.start, 'd MMM', { locale }, zone)}</span><b>#{point.rank}</b><span>{t('wrapped.rankParticipants', { count: point.participants })}</span>
            </li>)}
          </ol>}
      </> : <p>{t(verified ? 'wrapped.notRanked' : 'wrapped.notVerified')}</p>}
      <p className="wrapped-muted">{t('wrapped.rankingRules')}</p>
    </div>
    case 'rival': return <div className="wrapped-copy">
      <p className="wrapped-eyebrow">{t('wrapped.rivalKicker')}</p>
      <h2>{t('wrapped.rivalTitle')}</h2>
      {personal.gap !== null && <>
        <p className="wrapped-position">{formatHM(personal.gap)}</p>
        <p>{t(personal.gap ? 'wrapped.rivalGap' : 'wrapped.rivalTie')}</p>
        <ul className="wrapped-leaderboard"><li><span>{login} · {t('wrapped.you')}</span><b>{formatHM(personal.ms)}</b></li>
          {personal.rivals.map((person) => <li key={person.login}><span>{person.login}</span><b>{formatHM(person.ms)}</b></li>)}
        </ul>
      </>}
    </div>
    case 'awards': return <div className="wrapped-copy">
      {personal.awards.length > 0 && <div className="wrapped-confetti" aria-hidden="true">
        {Array.from({ length: 18 }, (_unused, index) => <i key={index} style={{ '--piece': index } as CSSProperties} />)}
      </div>}
      <p className="wrapped-eyebrow">{t('wrapped.awardsKicker')}</p>
      <h2>{t('wrapped.awardsTitle')}</h2>
      <p>{t(personal.awards.length ? 'wrapped.awardsCelebration' : verified ? 'wrapped.awardsNote' : 'wrapped.notVerified')}</p>
      {recap.awards.length > 0 && <ul className="wrapped-awards">{recap.awards.map((award) => <li key={award.id}
        className={personal.awards.includes(award.id) ? 'wrapped-award-own' : undefined}>
        <b>{t(`wrapped.awards.${award.id}.name`)}</b><p>{t(`wrapped.awards.${award.id}.rule`)}</p>
        <ul>{award.winners.map((winner) => <li key={winner.login}><span>{winner.login}{winner.login === login ? ` · ${t('wrapped.you')}` : ''}</span>
          <b>{awardScore(award, winner, t, lang, project)}</b></li>)}</ul>
      </li>)}</ul>}
    </div>
    case 'team': {
      const leaders = verified ? team.ranking.filter(({ rank }) => rank <= 3) : []
      return <div className="wrapped-copy">
        <p className="wrapped-eyebrow">{dates}</p>
        <h2>{t('wrapped.teamTitle')}</h2>
        <p className="wrapped-position">{formatHM(team.ms)}</p>
        <p>{t('advancedStats.personHours')} · {formattedChange(team.ms, team.previous, t, lang)}</p>
        <dl className="wrapped-facts">
          <div><dt>{t('wrapped.participants')}</dt><dd>{team.members}</dd></div>
          <div><dt>{t('advancedStats.sessions')}</dt><dd>{team.sessions}</dd></div>
          <div><dt>{t('stats.projects')}</dt><dd>{team.projects.length}</dd></div>
          {team.previous !== null && <div><dt>{t('wrapped.priorWeek')}</dt><dd>{formatHM(team.previous)}</dd></div>}
          {team.projects[0] && <div><dt>{t('advancedStats.topProject')}</dt><dd>{project(team.projects[0].id).name}</dd></div>}
        </dl>
        {leaders.length > 0 && <ol className="wrapped-leaderboard" aria-label={t('wrapped.leaderboard')}>
          {leaders.slice(0, 6).map((person) => <li key={person.login}><span>#{person.rank} · {person.login}</span><b>{formatHM(person.ms)}</b></li>)}
          {leaders.length > 6 && <li>{t('wrapped.moreLeaders', { count: leaders.length - 6 })}</li>}
        </ol>}
      </div>
    }
  }
}
