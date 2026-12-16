import { addWrappedAwards, lifetimeTrophyCounts } from './lifetimeTrophies'
import { WRAPPED_AWARDS } from './weeklyWrapped'

it('unions current and confirmed awards by login, ISO week and category without counting newer weeks', () => {
  const original = { '2026-W50': { alex: ['grinder', 'grinder', 'unrecognized'] }, '2026-W51': { alex: [...WRAPPED_AWARDS] },
    '2026-W52': { alex: ['grinder'] } }
  const current = [{ id: 'babbelaar', winner: { login: 'Alex', score: 9 } }, { id: 'grinder', winner: { login: 'BOB', score: 2 } }] as const
  const ledger = addWrappedAwards(original, '2026-W51', current)
  expect(addWrappedAwards(ledger, '2026-W51', current)).toBe(ledger)
  const counts = lifetimeTrophyCounts(ledger, '2026-W51')
  expect([...counts.keys()]).toEqual(['alex', 'bob'])
  expect(counts.get('alex')?.size).toBe(WRAPPED_AWARDS.length)
  expect(counts.get('alex')?.get('grinder')).toBe(2)
  expect(counts.get('alex')?.get('babbelaar')).toBe(1)
  expect(counts.get('bob')?.get('grinder')).toBe(1)
  expect(counts.has('other')).toBe(false)
})
