import type { CsiPacket } from '../types'

const LUT = buildLut()
const SCALE_FLOOR = 4

type Plot = {
  ctx: CanvasRenderingContext2D
  cssW: number
  cssH: number
  dpr: number
}

export function drawWaveform(
  canvas: HTMLCanvasElement,
  packets: CsiPacket[],
  showRaw: boolean,
  view: { min: number; max: number; ready: boolean },
) {
  const plot = fit(canvas)
  if (!plot) return
  const { ctx, cssW, cssH } = plot
  ctx.clearRect(0, 0, cssW, cssH)
  ctx.fillStyle = '#0b0e14'
  ctx.fillRect(0, 0, cssW, cssH)

  const padL = 42
  const padR = 10
  const padT = 12
  const padB = 18
  const plotW = Math.max(1, cssW - padL - padR)
  const plotH = Math.max(1, cssH - padT - padB)

  if (packets.length < 2) {
    drawWaiting(ctx, cssW, cssH, 'Waiting for CSI packets')
    return
  }

  const raw = packets.map((packet) => packet.meanAmp)
  const filtered = movingAverage(raw, 5)
  let lo = Infinity
  let hi = -Infinity
  const series = showRaw ? raw.concat(filtered) : filtered
  for (const value of series) {
    lo = Math.min(lo, value)
    hi = Math.max(hi, value)
  }
  const pad = Math.max(1.2, (hi - lo) * 0.22)
  const targetMin = lo - pad
  const targetMax = hi + pad
  if (!view.ready) {
    view.min = targetMin
    view.max = targetMax
    view.ready = true
  } else {
    view.min += (targetMin - view.min) * 0.12
    view.max += (targetMax - view.max) * 0.12
  }
  const yMin = view.min
  const yMax = view.max === view.min ? view.min + 1 : view.max

  ctx.save()
  ctx.beginPath()
  ctx.rect(padL, padT, plotW, plotH)
  ctx.clip()
  ctx.strokeStyle = '#1a2230'
  ctx.lineWidth = 1
  ctx.font = '11px "IBM Plex Mono", ui-monospace, monospace'
  for (let i = 0; i <= 3; i++) {
    const y = padT + (plotH * i) / 3
    ctx.beginPath()
    ctx.moveTo(padL, y)
    ctx.lineTo(padL + plotW, y)
    ctx.stroke()
  }
  ctx.restore()

  ctx.fillStyle = '#8b97a8'
  ctx.font = '10px "IBM Plex Mono", ui-monospace, monospace'
  ctx.textAlign = 'right'
  ctx.textBaseline = 'middle'
  for (let i = 0; i <= 3; i++) {
    const value = yMax - ((yMax - yMin) * i) / 3
    const y = padT + (plotH * i) / 3
    ctx.fillText(value.toFixed(1), padL - 6, y)
  }
  ctx.textAlign = 'left'
  ctx.textBaseline = 'alphabetic'
  ctx.fillText('−100 pkts', padL, cssH - 4)
  ctx.textAlign = 'right'
  ctx.fillText('now', padL + plotW, cssH - 4)

  const yOf = (value: number) => padT + ((yMax - value) / (yMax - yMin)) * plotH
  const xOf = (index: number) => padL + (index / Math.max(1, filtered.length - 1)) * plotW

  if (showRaw) strokeSeries(ctx, raw, xOf, yOf, 'rgba(251, 191, 36, 0.8)', 1.25)
  fillSeries(ctx, filtered, xOf, yOf, padT + plotH)
  strokeSeries(ctx, filtered, xOf, yOf, '#67e8f9', 1.75)
}

export function drawHeatmap(
  canvas: HTMLCanvasElement,
  packets: CsiPacket[],
  peak: number,
) {
  const plot = fit(canvas)
  if (!plot) return
  const { ctx, cssW, cssH, dpr } = plot
  ctx.clearRect(0, 0, cssW, cssH)
  ctx.fillStyle = '#0b0e14'
  ctx.fillRect(0, 0, cssW, cssH)

  const padL = 36
  const padR = 8
  const padT = 8
  const padB = 18
  const plotW = Math.max(1, cssW - padL - padR)
  const plotH = Math.max(1, cssH - padT - padB)

  if (packets.length === 0) {
    drawWaiting(ctx, cssW, cssH, 'Waiting for CSI packets')
    return
  }

  const rows = packets[packets.length - 1].deltas.length || 1
  const cols = packets.length
  const scale = Math.max(SCALE_FLOOR, peak)
  const imageW = Math.max(1, Math.round(plotW * dpr))
  const imageH = Math.max(1, Math.round(plotH * dpr))
  const image = ctx.createImageData(imageW, imageH)
  const data = image.data

  for (let y = 0; y < imageH; y++) {
    const carrier = rows - 1 - Math.min(rows - 1, Math.floor((y / imageH) * rows))
    for (let x = 0; x < imageW; x++) {
      const column = Math.min(cols - 1, Math.floor((x / imageW) * cols))
      const packet = packets[column]
      const delta = packet && carrier < packet.deltas.length ? packet.deltas[carrier] : 0
      const lutIndex = Math.max(0, Math.min(255, Math.round((delta / scale) * 255)))
      const offset = (y * imageW + x) * 4
      data[offset] = LUT[lutIndex * 3]
      data[offset + 1] = LUT[lutIndex * 3 + 1]
      data[offset + 2] = LUT[lutIndex * 3 + 2]
      data[offset + 3] = 255
    }
  }

  ctx.save()
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  ctx.putImageData(image, Math.round(padL * dpr), Math.round(padT * dpr))
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  ctx.restore()

  ctx.fillStyle = '#8b97a8'
  ctx.font = '10px "IBM Plex Mono", ui-monospace, monospace'
  ctx.textAlign = 'right'
  ctx.textBaseline = 'middle'
  const tick = rows > 24 ? 16 : 8
  for (let carrier = 0; carrier < rows; carrier += tick) {
    const y = padT + ((rows - 1 - carrier + 0.5) / rows) * plotH
    ctx.fillText(String(carrier), padL - 6, y)
  }
  ctx.textAlign = 'left'
  ctx.textBaseline = 'alphabetic'
  ctx.fillText('time →', padL, cssH - 4)
  ctx.textAlign = 'right'
  ctx.fillText('subcarrier', cssW - 6, cssH - 4)
}

function fit(canvas: HTMLCanvasElement): Plot | null {
  const ctx = canvas.getContext('2d', { alpha: false })
  if (!ctx) return null
  const dpr = Math.min(window.devicePixelRatio || 1, 2)
  const rect = canvas.getBoundingClientRect()
  const cssW = Math.max(1, rect.width)
  const cssH = Math.max(1, rect.height)
  const width = Math.max(1, Math.round(cssW * dpr))
  const height = Math.max(1, Math.round(cssH * dpr))
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width
    canvas.height = height
  }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  return { ctx, cssW, cssH, dpr }
}

function drawWaiting(ctx: CanvasRenderingContext2D, width: number, height: number, text: string) {
  ctx.fillStyle = '#8b97a8'
  ctx.font = '12px "IBM Plex Sans", ui-sans-serif, sans-serif'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(text, width / 2, height / 2)
}

function movingAverage(values: number[], window: number): number[] {
  const out = new Array<number>(values.length)
  const half = Math.floor(window / 2)
  for (let i = 0; i < values.length; i++) {
    let sum = 0
    let count = 0
    const start = Math.max(0, i - half)
    const end = Math.min(values.length - 1, i + half)
    for (let j = start; j <= end; j++) {
      sum += values[j]
      count++
    }
    out[i] = sum / count
  }
  return out
}

function strokeSeries(
  ctx: CanvasRenderingContext2D,
  values: number[],
  xOf: (index: number) => number,
  yOf: (value: number) => number,
  color: string,
  width: number,
) {
  ctx.beginPath()
  for (let i = 0; i < values.length; i++) {
    const x = xOf(i)
    const y = yOf(values[i])
    if (i === 0) ctx.moveTo(x, y)
    else ctx.lineTo(x, y)
  }
  ctx.strokeStyle = color
  ctx.lineWidth = width
  ctx.lineJoin = 'round'
  ctx.lineCap = 'round'
  ctx.stroke()
}

function fillSeries(
  ctx: CanvasRenderingContext2D,
  values: number[],
  xOf: (index: number) => number,
  yOf: (value: number) => number,
  baseline: number,
) {
  ctx.beginPath()
  ctx.moveTo(xOf(0), baseline)
  for (let i = 0; i < values.length; i++) ctx.lineTo(xOf(i), yOf(values[i]))
  ctx.lineTo(xOf(values.length - 1), baseline)
  ctx.closePath()
  const gradient = ctx.createLinearGradient(0, yOf(Math.max(...values)), 0, baseline)
  gradient.addColorStop(0, 'rgba(34, 211, 238, 0.28)')
  gradient.addColorStop(1, 'rgba(34, 211, 238, 0.02)')
  ctx.fillStyle = gradient
  ctx.fill()
}

function buildLut(): Uint8ClampedArray {
  const stops: { t: number; c: [number, number, number] }[] = [
    { t: 0, c: [8, 14, 32] },
    { t: 0.22, c: [12, 42, 96] },
    { t: 0.46, c: [8, 180, 210] },
    { t: 0.7, c: [250, 204, 21] },
    { t: 1, c: [239, 68, 68] },
  ]
  const lut = new Uint8ClampedArray(256 * 3)
  for (let i = 0; i < 256; i++) {
    const t = i / 255
    let index = 0
    while (index < stops.length - 2 && t > stops[index + 1].t) index++
    const a = stops[index]
    const b = stops[index + 1]
    const u = Math.min(1, Math.max(0, (t - a.t) / (b.t - a.t)))
    lut[i * 3] = a.c[0] + (b.c[0] - a.c[0]) * u
    lut[i * 3 + 1] = a.c[1] + (b.c[1] - a.c[1]) * u
    lut[i * 3 + 2] = a.c[2] + (b.c[2] - a.c[2]) * u
  }
  return lut
}
