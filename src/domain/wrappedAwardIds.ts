export const WRAPPED_AWARDS = ['grinder', 'comeback', 'peakDay', 'earlyBird', 'nightOwl', 'recordBreaker',
  'weekendWarrior', 'marathon', 'focusser', 'podiumKing', 'runnerUp', 'specialist', 'babbelaar'] as const
export type WrappedAwardId = typeof WRAPPED_AWARDS[number]
