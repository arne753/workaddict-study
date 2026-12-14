import type { WeeklyWrapped, WrappedAwardId } from '../../domain/weeklyWrapped'

export type WrappedSlide = 'welcome' | 'total' | 'comparison' | 'subjects' | 'rhythm' |
  'records' | 'ranking' | 'rival' | `award-${WrappedAwardId}` | 'team' | 'summary'

export function awardScene(id: WrappedAwardId): `award-${WrappedAwardId}` {
  return `award-${id}`
}

export function storySlides(recap: WeeklyWrapped | null): WrappedSlide[] {
  if (!recap || recap.availability === 'empty' || recap.availability === 'unavailable') return ['welcome']
  const personal: WrappedSlide[] = recap.personal.ms ? ['total', 'comparison', 'subjects', 'rhythm', 'records', 'ranking'] : []
  if (recap.personal.rivals.length) personal.push('rival')
  return ['welcome', ...personal, ...recap.awards.map(({ id }) => awardScene(id)), 'team', 'summary']
}
