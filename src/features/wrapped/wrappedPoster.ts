export interface WrappedPosterData {
  brand: string
  name: string
  week: string
  dates: string
  duration: string
  durationLabel: string
  stats: readonly { label: string; value: string }[]
  personality: string | null
  awards: readonly string[]
  awardsLabel: string
}

const WIDTH = 1080
const HEIGHT = 1920
const FONT = 'system-ui, -apple-system, sans-serif'

function fit(context: CanvasRenderingContext2D, value: string, width: number, size: number, weight: number) {
  context.font = `${weight} ${size}px ${FONT}`
  const measured = context.measureText(value).width
  if (measured > width) context.font = `${weight} ${Math.max(14, Math.floor(size * width / measured))}px ${FONT}`
}

export async function makeWrappedPoster(data: WrappedPosterData) {
  const canvas = document.createElement('canvas')
  canvas.width = WIDTH
  canvas.height = HEIGHT
  const context = canvas.getContext('2d')
  if (!context) throw Error('Canvas unavailable')
  const gradient = context.createLinearGradient(0, 0, WIDTH, HEIGHT)
  gradient.addColorStop(0, '#24154f')
  gradient.addColorStop(.51, '#3c2579')
  gradient.addColorStop(1, '#16142c')
  context.fillStyle = gradient
  context.fillRect(0, 0, WIDTH, HEIGHT)
  const flare = context.createRadialGradient(985, 325, 10, 985, 325, 690)
  flare.addColorStop(0, '#b16f9366')
  flare.addColorStop(1, '#7147d200')
  context.fillStyle = flare
  context.fillRect(0, 0, WIDTH, HEIGHT)
  for (let ring = 0; ring < 10; ring += 1) {
    context.beginPath()
    context.strokeStyle = ring < 3 ? '#f5cb8766' : '#e5ccff36'
    context.lineWidth = ring < 3 ? 5 : 2
    context.ellipse(1110, 410, 158 + ring * 37, 220 + ring * 44, -0.55, 0, 2 * Math.PI)
    context.stroke()
  }
  context.fillStyle = '#ffdf8a'
  context.font = `750 42px ${FONT}`
  context.fillText('✷', 72, 131)
  context.fillStyle = '#f4eaff'
  fit(context, data.brand, 800, 44, 750)
  context.fillText(data.brand, 129, 131)
  context.fillStyle = '#ffdf8a'
  fit(context, data.week.toLocaleUpperCase(), 936, 29, 800)
  context.fillText(data.week.toLocaleUpperCase(), 74, 226)
  context.fillStyle = '#f4eaff'
  fit(context, data.dates, 936, 40, 550)
  context.fillText(data.dates, 74, 285)
  fit(context, data.name, 936, 76, 780)
  context.fillText(data.name, 72, 432)
  context.fillStyle = '#ffdf8a'
  fit(context, data.duration, 936, 224, 850)
  context.fillText(data.duration, 61, 674)
  context.fillStyle = '#f4eaff'
  fit(context, data.durationLabel, 936, 43, 620)
  context.fillText(data.durationLabel, 75, 747)

  context.strokeStyle = '#eedfff62'
  context.lineWidth = 2
  context.beginPath()
  context.moveTo(74, 817)
  context.lineTo(1006, 817)
  context.stroke()

  data.stats.slice(0, 6).forEach(({ label, value }, index) => {
    const across = 74 + index % 2 * 475
    const top = 897 + Math.floor(index / 2) * 150
    context.fillStyle = '#e3d4ff'
    fit(context, label, 446, 29, 620)
    context.fillText(label, across, top)
    context.fillStyle = '#fff'
    fit(context, value, 446, 54, 780)
    context.fillText(value, across, top + 65)
  })

  if (data.personality) {
    context.fillStyle = '#ffdf8a'
    fit(context, `✷  ${data.personality}`, 936, 60, 810)
    context.fillText(`✷  ${data.personality}`, 72, 1427)
  }
  if (data.awards.length) {
    context.fillStyle = '#e3d4ff'
    fit(context, data.awardsLabel, 936, 30, 650)
    context.fillText(data.awardsLabel, 74, 1510)
    const list = data.awards.slice(0, 8).map((award, index) => `${index % 2 === 0 ? '' : ' · '}${award}`)
    for (let index = 0; index < list.length; index += 2) {
      const line = `${list[index]}${list[index + 1] ?? ''}`
      context.fillStyle = '#fff'
      fit(context, line, 936, 40, 700)
      context.fillText(line, 74, 1575 + index / 2 * 68)
    }
  }
  context.fillStyle = '#ffdf8a'
  context.fillRect(74, 1853, 110, 7)
  const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob((result) =>
    result ? resolve(result) : reject(Error('Poster unavailable')), 'image/png'))
  return new File([blob], 'workaddict-wrapped.png', { type: 'image/png' })
}

export function downloadWrappedPoster(file: File) {
  const url = URL.createObjectURL(file)
  const link = document.createElement('a')
  link.href = url
  link.download = file.name
  document.body.append(link)
  link.click()
  link.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 30_000)
}
