import { memo } from 'react'
import { Icon, type IconName } from '../../components/Icon'
import { useTip } from '../../components/InfoTip'
import type { WrappedAward, WrappedAwardId } from '../../domain/weeklyWrapped'
import { wrappedAwardCopy } from './wrappedCopy'
import { formattedAward } from './wrappedFormatting'
import './wrappedTrophies.css'

const appearances: Record<WrappedAwardId, readonly [IconName, string]> = {
  grinder: ['bolt', 'study'], comeback: ['restore', 'growth'], peakDay: ['sun', 'rhythm'],
  earlyBird: ['sparkle', 'rhythm'], nightOwl: ['moon', 'study'], recordBreaker: ['chart', 'growth'],
  weekendWarrior: ['calendar', 'rhythm'], marathon: ['clock', 'focus'], focusser: ['search', 'focus'],
  podiumKing: ['star', 'rhythm'], runnerUp: ['users', 'study'], specialist: ['tag', 'focus'], babbelaar: ['message', 'study'],
}
type Project = (id: string) => { name: string } | undefined

function Trophy({ award, zone, project, nameOfWinner }: { award: WrappedAward; zone: string; project: Project; nameOfWinner: string }) {
  const { name, stat, rule } = wrappedAwardCopy[award.id]
  const { score, detail } = formattedAward(award, zone, (id) => project(id)?.name)
  const [icon, tone] = appearances[award.id]
  const { setTrigger, props, onTriggerClick, tip } = useTip<HTMLButtonElement>(<span lang="nl"><strong>{nameOfWinner} · {score}</strong> {stat}{detail && ` · ${detail}`}<br />{rule}</span>,
    { touch: 'tap', interactive: true })
  return <>
    <button type="button" className="wrapped-trophy" data-tone={tone} ref={setTrigger} {...props} onClick={onTriggerClick}>
      <Icon name={icon} size={12} />{name}
    </button>
    {tip}
  </>
}

export const WrappedTrophies = memo(function WrappedTrophies({ awards, zone, project, nameOfWinner }: {
  awards: readonly WrappedAward[]; zone: string; project: Project; nameOfWinner: string
}) {
  return <div className="wrapped-trophies" lang="nl">
    {awards.map((award) => <Trophy key={award.id} award={award} zone={zone} project={project} nameOfWinner={nameOfWinner} />)}
  </div>
})
