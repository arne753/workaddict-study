import { useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useState } from 'react'
import { APP_VERSION } from '../../app/about'
import type { Access, Member, RunningTimer, Workspace } from '../../domain/types'
import { useI18n } from '../../i18n'
import {
  getCachedWorkspaceMeasurement, getGitHubTransportMetrics, refreshRepositoryMeasurements,
} from '../../storage/github/githubAdapter'
import type { RepositoryMeasurement } from '../../storage/github/repositoryMetrics'
import { useSessionData } from '../auth/AuthContext'
import { keys, useAllEntries, useLastTimerSync } from '../data/hooks'
import { useCachedQueryData } from '../data/useCachedQueryData'
import { useNow } from '../tracker/useNow'
import { diagnosticStorageKey, displaySize, queryFailure, readSizeSamples, recordSizeSample, STALE_METADATA_MS, STORAGE_ADVISORY_KB } from './diagnosticData'
import type { SyncFailure } from './syncDiagnostics'
import type { DashboardSample } from './useDashboardDiagnostics'
import { weeklyWrappedEnabled } from '../wrapped/visibility'
import { WrappedAnalytics } from './WrappedAnalytics'

export function WorkspaceDiagnostics() {
  const { t, lang, dateTime } = useI18n()
  const { adapter, session, user } = useSessionData()
  const cache = useQueryClient()
  const history = useAllEntries({ enabled: false })
  const workspace = useCachedQueryData<Workspace>(keys.workspace)
  const members = useCachedQueryData<Member[]>(keys.members)
  const timers = useCachedQueryData<RunningTimer[]>(keys.timers)
  const lastSync = useLastTimerSync()
  const failures = useCachedQueryData<readonly SyncFailure[]>(keys.syncDiagnostics)
  const initial = getCachedWorkspaceMeasurement(adapter)
  const key = diagnosticStorageKey(session, user.login)
  const [samples, setSamples] = useState(() => readSizeSamples(key))
  const [refresh, setRefresh] = useState<{ workspace: RepositoryMeasurement | null; source: RepositoryMeasurement | null }>()
  const [pending, setPending] = useState(false)
  const [failure, setFailure] = useState(false)
  const [hidden, setHidden] = useState(false)
  const [analyticsOpen, setAnalyticsOpen] = useState(false)
  const manual = refresh?.workspace ?? null
  const data = initial && (!manual || initial.observedAt > manual.observedAt) ? initial : manual
  const source = refresh?.source ?? null
  const transport = getGitHubTransportMetrics(adapter)
  const now = useNow(true, 60_000)
  const commit = /-study\.([\da-f]{8})$/i.exec(APP_VERSION)?.[1]
  const dashboard = cache.getQueryData<DashboardSample[]>(keys.dashboardDiagnostics)?.[0]
  const availability = t('technical.unavailable')
  const oldest = samples[0]
  const growth = oldest && samples.length > 1 ? (samples.at(-1)?.sizeKb ?? oldest.sizeKb) - oldest.sizeKb : null
  const checkedAt = data?.observedAt
  const sizeKb = data?.sizeKb
  const visibility = data?.visibility

  useEffect(() => {
    if (checkedAt === undefined || sizeKb == null || !visibility) return
    const frame = requestAnimationFrame(() => { setSamples(recordSizeSample(key, { observedAt: checkedAt, sizeKb, visibility })) })
    return () => cancelAnimationFrame(frame)
  }, [key, checkedAt, sizeKb, visibility])

  const loseAccess = useCallback(async () => {
    setHidden(true)
    await cache.cancelQueries({ queryKey: keys.access })
    cache.setQueryData<Access>(keys.access, { login: user.login, role: 'worker', owner: false })
    void cache.invalidateQueries({ queryKey: keys.access })
  }, [cache, user.login])
  const check = async () => {
    setPending(true)
    setFailure(false)
    try {
      const current = await refreshRepositoryMeasurements(adapter)
      setRefresh(current)
    }
    catch (error) {
      if (queryFailure(error) === 'access') await loseAccess()
      else setFailure(true)
    } finally { setPending(false) }
  }
  if (hidden) return null
  const projects = workspace?.projects
  const timerState = cache.getQueryState(keys.timers)
  const workspaceState = cache.getQueryState(keys.workspace)
  const memberState = cache.getQueryState(keys.members)
  const date = (timestamp: number | undefined) => timestamp ? dateTime(timestamp) : availability
  const number = new Intl.NumberFormat(lang)
  const amount = (value: number | undefined) => value === undefined ? availability : number.format(value)
  const repositorySize = (value: RepositoryMeasurement | null) => value?.sizeKb === null || !value ? availability : displaySize(value.sizeKb, lang)
  const commitValue = commit ? <a href={`https://github.com/arne753/workaddict-study/commit/${commit}`}>{commit}</a> : availability
  const diagnostics = [
    ['storedEntries', amount(history.data?.length), history.data === undefined || history.isError],
    ['members', amount(members?.length), memberState?.status === 'error'],
    ['projects', amount(projects?.length), workspaceState?.status === 'error'],
    ['activeProjects', amount(projects?.filter((project) => !project.archived).length), workspaceState?.status === 'error'],
    ['archivedProjects', amount(projects?.filter((project) => project.archived).length), workspaceState?.status === 'error'],
    ['groups', amount(workspace ? workspace.study?.groups.length ?? 0 : undefined), workspaceState?.status === 'error'],
    ['timers', amount(timers?.length), timerState?.status === 'error'],
    ['lastSync', date(lastSync), timerState?.status === 'error'],
    ['historyRefresh', date(history.dataUpdatedAt), history.isError],
    ['version', APP_VERSION, false], ['commit', commitValue, false],
    ['requests', amount(transport?.requests), false],
    ['dashboard', dashboard ? t('technical.dashboardSample', { duration: amount(dashboard.durationMs), requests: amount(dashboard.requests) }) : availability, false],
    ['cache', transport?.cache ? t(`technical.cacheMode.${transport.cache.mode}`) : availability, false],
    ['cacheSize', transport?.cache ? displaySize(transport.cache.bytes / 1000, lang) : availability, false],
    ['cacheHits', transport?.cache ? t('technical.cacheCounts', { hits: amount(transport.cache.hits), misses: amount(transport.cache.misses) }) : availability, false],
    ['diskCacheHits', transport?.cache?.diskHits !== undefined ? t('technical.cacheCounts',
      { hits: amount(transport.cache.diskHits), misses: amount(transport.cache.diskMisses) }) : availability, false],
  ] as const
  const stale = data && now - data.observedAt >= STALE_METADATA_MS

  return <section className="section" aria-labelledby="workspace-diagnostics">
    <h2 id="workspace-diagnostics">{t('technical.title')}</h2>
    <div className="card technical-card">
      <div className="row wrap technical-heading"><h3>{t('technical.storage')}</h3>
        <button type="button" className="btn btn-sm" disabled={pending} onClick={() => void check()}>{t('technical.refresh')}</button>
      </div>
      <dl className="technical-grid">
        <div><dt>{t('technical.workspaceSize')}</dt><dd>{repositorySize(data)}</dd></div>
        <div><dt>{t('technical.sourceSize')}</dt><dd>{repositorySize(source)}</dd></div>
        <div><dt>{t('technical.visibility')}</dt><dd>{t(`technical.visibilityValue.${data?.visibility ?? 'unknown'}`)}</dd></div>
        <div><dt>{t('technical.lastSizeCheck')}</dt><dd>{date(data?.observedAt)}{stale && ` · ${t('technical.stale')}`}</dd></div>
        <div><dt>{t('technical.reference')}</dt><dd>{data?.sizeKb != null ? new Intl.NumberFormat(lang, { style: 'percent', maximumFractionDigits: 2 }).format(data.sizeKb / STORAGE_ADVISORY_KB) : availability}</dd></div>
        <div><dt>{t('technical.growth')}</dt><dd>{growth === null ? t('technical.collecting') : `${growth > 0 ? '+' : ''}${displaySize(growth, lang)} · ${oldest?.day}`}</dd></div>
      </dl>
      <p className="small muted">{t('technical.referenceNote')}</p>
      <p className="small muted">{t('technical.observations', { count: samples.length })}</p>
      {samples.length > 0 && <details className="small technical-history">
        <summary>{t('technical.sizeHistory')}</summary>
        <ol>{[...samples].reverse().map(({ day, sizeKb }) => <li key={day}><time dateTime={day}>{day}</time> · {displaySize(sizeKb, lang)}</li>)}</ol>
      </details>}
      {failure && <p role="status" className="small">{t('technical.refreshFailed')}</p>}
      <h3>{t('technical.workspace')}</h3>
      <dl className="technical-grid">{diagnostics.map(([name, value, warning]) => <div key={name}>
        <dt>{t(`technical.${name}`)}</dt><dd>{value}{warning && <span className="muted small"> · {t('technical.unverified')}</span>}</dd>
      </div>)}</dl>
      <p className="small muted">{t('technical.loadedNote')}</p>
      {!!failures?.length && <details className="small technical-history">
        <summary>{t('technical.recentFailures', { count: failures.length })}</summary>
        <ol>{failures.map(({ source, kind, at }) => <li key={`${source}/${kind}/${at}`}>
          <time dateTime={new Date(at).toISOString()}>{dateTime(at)}</time> · {t(`technical.syncSource.${source}`)} · {t(`technical.failure.${kind}`)}
        </li>)}</ol>
      </details>}
      {weeklyWrappedEnabled && <details className="wrapped-analytics" lang="en"
        onToggle={(event) => setAnalyticsOpen(event.currentTarget.open)}>
        <summary>Weekly Wrapped Analytics</summary>
        {analyticsOpen && <WrappedAnalytics onAccessLost={loseAccess} />}
      </details>}
    </div>
  </section>
}
