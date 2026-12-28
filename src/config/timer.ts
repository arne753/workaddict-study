const production = 'https://workaddict-study-timer.arne753.workers.dev'

export function timerOrigin(mode: string, value: unknown) {
  return mode === 'production' && value === production ? production : null
}
