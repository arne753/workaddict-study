import { memo } from 'react'
import { Icon, type IconName } from '../../components/Icon'
import { useTip } from '../../components/InfoTip'
import type { LifetimeTrophyCounts } from '../../domain/lifetimeTrophies'
import type { WrappedTrophyAward } from '../../domain/weeklyWrapped'
import { WRAPPED_AWARDS, type WrappedAwardId } from '../../domain/wrappedAwardIds'
import { useI18n } from '../../i18n'
import { awardCopyForWeek, doorzetterIcon, wrappedAwardCopy } from './wrappedCopy'
import { formattedAward } from './wrappedFormatting'
import './wrappedTrophies.css'

const appearances: Record<WrappedAwardId, readonly [IconName, string]> = {
  grinder: ['bolt', 'study'], comeback: ['restore', 'growth'], peakDay: ['sun', 'rhythm'],
  earlyBird: ['sparkle', 'rhythm'], nightOwl: ['moon', 'study'], recordBreaker: ['chart', 'growth'],
  weekendWarrior: ['calendar', 'rhythm'], marathon: ['clock', 'focus'], focusser: ['search', 'focus'],
  podiumKing: ['star', 'rhythm'], runnerUp: ['users', 'study'], specialist: ['tag', 'focus'], babbelaar: ['message', 'study'],
  nineToFive: ['routineClock', 'rhythm'], doorzetter: [doorzetterIcon, 'growth'],
}
type Project = (id: string) => { name: string } | undefined

function Trophy({ award, weekId, zone, project, nameOfWinner, compact }: {
  award: WrappedTrophyAward; weekId: string | undefined; zone: string; project: Project; nameOfWinner: string; compact: boolean
}) {
  const { name, stat, rule } = awardCopyForWeek(award.id, weekId)
  const winner = award.winner
  const result = winner.score === undefined ? undefined
    : formattedAward({ id: award.id, winner: { ...winner, score: winner.score } }, zone, (id) => project(id)?.name)
  const [icon, tone] = appearances[award.id]
  const { setTrigger, props, onTriggerClick, tip } = useTip<HTMLButtonElement>(<span lang="nl">{compact && <><strong>{name}</strong><br /></>}<strong>{nameOfWinner}{result && ` · ${result.score}`}</strong>{result && ` ${stat}`}{result?.detail && ` · ${result.detail}`}<br />{rule}</span>,
    { touch: 'tap', interactive: true })
  return <>
    <button type="button" className="wrapped-trophy" data-tone={tone} data-compact={compact || undefined} ref={setTrigger} {...props} onClick={onTriggerClick}>
      <Icon name={icon} size={13} /><span className={compact ? 'visually-hidden' : undefined}>{name}</span>
    </button>
    {tip}
  </>
}

export const WrappedTrophies = memo(function WrappedTrophies({ awards, weekId, zone, project, nameOfWinner }: {
  awards: readonly WrappedTrophyAward[]; weekId: string | undefined; zone: string; project: Project; nameOfWinner: string
}) {
  return <div className="wrapped-trophies" lang="nl">
    {awards.map((award, index) => <Trophy key={award.id} award={award} weekId={weekId} zone={zone} project={project}
      nameOfWinner={nameOfWinner} compact={awards.length > 4 && index >= 2} />)}
  </div>
})

export const LifetimeTrophies = memo(function LifetimeTrophies({ counts, name }: { counts: LifetimeTrophyCounts; name: string }) {
  const { t } = useI18n()
  const total = [...counts.values()].reduce((sum, count) => sum + count, 0)
  const breakdown = <div className="lifetime-trophy-breakdown">
    <strong>{t('study.lifetimeTrophies')}</strong>
    <ul lang="nl">
      {WRAPPED_AWARDS.filter((id) => counts.has(id)).map((id) => <li key={id}>
        <Icon name={appearances[id][0]} size={13} /><span>{wrappedAwardCopy[id].name}</span><span className="num">{counts.get(id)}</span>
      </li>)}
    </ul>
  </div>
  const { setTrigger, props, onTriggerClick, tip } = useTip<HTMLButtonElement>(breakdown, { touch: 'tap', interactive: true })
  return <>
    <button type="button" className="lifetime-trophies" aria-label={`${t('study.lifetimeTrophies')} · ${name}: ${total}`}
      ref={setTrigger} {...props} onClick={onTriggerClick}>
      <Icon name="trophy" size={13} /><span className="num">{total}</span>
    </button>
    {tip}
  </>
})
