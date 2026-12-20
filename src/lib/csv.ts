import { formatNairobiStamp } from './time'

export type RecordedFrame = {
  wall: number
  label: string
  rssi: number | null
  variance: number
  meanAmp: number
  amplitudes: Float32Array
}

const FRAME_CAP = 50_000

export function frameCap(): number {
  return FRAME_CAP
}

export function buildLabeledCsv(frames: RecordedFrame[]): string {
  let width = 0
  for (const frame of frames) width = Math.max(width, frame.amplitudes.length)

  const columns = [
    'timestamp_utc',
    'timestamp_nairobi',
    'label',
    'rssi_dbm',
    'motion_variance',
    'mean_amplitude',
    'n_subcarriers',
  ]
  for (let i = 0; i < width; i++) columns.push(`sc_${i}`)

  const lines = [columns.join(',')]
  for (const frame of frames) {
    const cells = [
      new Date(frame.wall).toISOString(),
      formatNairobiStamp(frame.wall),
      csvEscape(frame.label),
      frame.rssi === null ? '' : String(frame.rssi),
      num(frame.variance),
      num(frame.meanAmp),
      String(frame.amplitudes.length),
    ]
    for (let i = 0; i < width; i++) {
      cells.push(i < frame.amplitudes.length ? num(frame.amplitudes[i]) : '')
    }
    lines.push(cells.join(','))
  }
  return lines.join('\n') + '\n'
}

export function downloadCsv(filename: string, csv: string) {
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.appendChild(link)
  link.click()
  link.remove()
  URL.revokeObjectURL(url)
}

function num(value: number): string {
  if (!Number.isFinite(value)) return ''
  return String(Math.round(value * 10000) / 10000)
}

function csvEscape(value: string): string {
  let safe = value.replaceAll('\r', ' ').replaceAll('\n', ' ')
  if (/^[=+\-@]/.test(safe)) safe = `'${safe}`
  if (/[",]/.test(safe)) return `"${safe.replaceAll('"', '""')}"`
  return safe
}
