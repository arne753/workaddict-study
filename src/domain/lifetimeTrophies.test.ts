import { addWrappedAwards, confirmedWrappedAwards, lifetimeTrophyCounts } from './lifetimeTrophies'
import { WRAPPED_AWARDS } from './weeklyWrapped'

it('unions current and confirmed awards by login, ISO week and category without counting newer weeks', () => {
  const original = { '2026-W50': { alex: ['grinder', 'grinder', 'unrecognized'] }, '2026-W51': { alex: [...WRAPPED_AWARDS] },
    '2026-W52': { alex: ['grinder'] } }
  const current = [{ id: 'babbelaar', winner: { login: 'Alex', score: 9 } }, { id: 'grinder', winner: { login: 'BOB', score: 2 } }] as const
  const ledger = addWrappedAwards(original, '2026-W51', current)
  expect(addWrappedAwards(ledger, '2026-W51', current)).toBe(ledger)
  const counts = lifetimeTrophyCounts(ledger, '2026-W51')
  expect([...counts.keys()]).toEqual(['alex', 'bob'])
  expect(counts.get('alex')?.size).toBe(14)
  expect(counts.get('alex')?.has('nineToFive')).toBe(false)
  expect(counts.get('alex')?.get('grinder')).toBe(2)
  expect(counts.get('alex')?.get('babbelaar')).toBe(1)
  expect(counts.get('bob')?.get('grinder')).toBe(1)
  expect(counts.has('other')).toBe(false)
})

it('preserves the historical Babbelaar and counts only confirmed word results from the rollout', () => {
  const legacy = { '2026-W50': { alex: ['babbelaar'] }, '2026-W51': { alex: ['babbelaar', 'grinder'] } }
  const stored = addWrappedAwards(legacy, '2026-W51', [{ id: 'doorzetter', winner: { login: 'BOB', score: 60 } }])
  const confirmed = confirmedWrappedAwards(stored, { '2026-W51': ['bob'] })
  expect(stored['2026-W51']?.alex).toEqual(['babbelaar', 'grinder'])
  const counts = lifetimeTrophyCounts(confirmed, '2027-W01')
  expect(counts.get('alex')).toEqual(new Map([['babbelaar', 1], ['grinder', 1]]))
  expect(counts.get('bob')).toEqual(new Map([['babbelaar', 1], ['doorzetter', 1]]))
})

it('projects a word-only trophy for a login matching a property of Object.prototype', () => {
  const confirmed = confirmedWrappedAwards({}, { '2026-W51': ['constructor'] })
  expect(lifetimeTrophyCounts(confirmed, '2026-W51').get('constructor')?.get('babbelaar')).toBe(1)
})

it('counts only one routine trophy per member per eligible week', () => {
  const counts = lifetimeTrophyCounts({
    '2026-W52': { alex: ['nineToFive'] }, '2026-W53': { alex: ['nineToFive', 'nineToFive'] },
    '2027-W01': { alex: ['nineToFive'] },
  }, '2027-W01')
  expect(counts.get('alex')?.get('nineToFive')).toBe(2)
})
