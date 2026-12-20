import { ACTIONS, type Action, type ClassScores } from '../types'
import { clamp } from './signal'

export const DEFAULT_THRESHOLD = 3
export const CLASS_WINDOW = 20

export type AmpFrame = {
  amplitudes: ArrayLike<number>
}

export type ClassFeatures = {
  motionVar: number
  frameStd: number
  coherence: number
  smooth: number
  rough: number
  spatialFocus: number
  periodicity: number
  zeroCrossHz: number
}

export type ClassResult = {
  action: Action
  confidence: number
  scores: ClassScores
  variance: number
  source: 'heuristic' | 'backend'
}

const EMPTY_SCORES = (): ClassScores => ({
  empty: 0,
  breathing: 0,
  waving: 0,
  walking: 0,
  sitting: 0,
})

export function classify(frames: AmpFrame[], threshold: number, sampleHz: number): ClassResult {
  const features = extractFeatures(frames, sampleHz)
  if (features.motionVar < 0.02 && features.frameStd < 0.08) {
    return certain('empty', features.motionVar)
  }

  const raw = scoreFeatures(features, Math.max(threshold, 0.05))
  const scores = softmax(raw, 0.18)
  let action: Action = 'empty'
  let confidence = -1
  for (const name of ACTIONS) {
    if (scores[name] > confidence) {
      confidence = scores[name]
      action = name
    }
  }

  return {
    action,
    confidence,
    scores,
    variance: features.motionVar,
    source: 'heuristic',
  }
}

/** Backend label only. Scores come from `probabilities`, never from the local heuristic. */
export function decisionFromBackend(
  remoteAction: string | undefined,
  remoteConfidence: number | undefined,
  remoteScores: ClassScores | undefined,
  variance: number,
): { result: ClassResult; text: string | null } | null {
  if (!remoteAction && !remoteScores) return null

  const scores = remoteScores ? { ...remoteScores } : EMPTY_SCORES()
  const mapped = remoteAction ? mapAction(remoteAction) : null
  let action: Action = mapped ?? 'empty'
  if (!mapped && remoteScores) {
    let best = -1
    for (const name of ACTIONS) {
      if (scores[name] > best) {
        best = scores[name]
        action = name
      }
    }
  }

  let confidence = 0
  if (remoteConfidence !== undefined && Number.isFinite(remoteConfidence)) {
    confidence = clamp(remoteConfidence > 1 ? remoteConfidence / 100 : remoteConfidence, 0, 1)
  } else if (mapped) {
    confidence = scores[mapped]
  } else {
    confidence = Math.max(...ACTIONS.map((name) => scores[name]))
  }

  if (!remoteScores && mapped) scores[mapped] = confidence

  return {
    result: { action, confidence, scores, variance, source: 'backend' },
    text: remoteAction && !mapped ? remoteAction : null,
  }
}

export function mapAction(raw: string): Action | null {
  const key = raw
    .trim()
    .toLowerCase()
    .replace(/[()]/g, '')
    .replace(/[\s/\\-]+/g, '_')
    .replace(/_+/g, '_')
  const table: Record<string, Action> = {
    empty: 'empty',
    empty_room: 'empty',
    emptyroom: 'empty',
    none: 'empty',
    no_motion: 'empty',
    nomotion: 'empty',
    still: 'empty',
    breathing: 'breathing',
    breath: 'breathing',
    breathing_still: 'breathing',
    waving: 'waving',
    wave: 'waving',
    walking: 'walking',
    walk: 'walking',
    sitting: 'sitting',
    standing: 'sitting',
    sit: 'sitting',
    sit_stand: 'sitting',
    sitting_standing: 'sitting',
    'sitting/standing': 'sitting',
  }
  return table[key] ?? null
}

export function extractFeatures(frames: AmpFrame[], sampleHz: number): ClassFeatures {
  const blank: ClassFeatures = {
    motionVar: 0,
    frameStd: 0,
    coherence: 0,
    smooth: 0,
    rough: 1,
    spatialFocus: 0,
    periodicity: 0,
    zeroCrossHz: 0,
  }
  if (frames.length < 4) return blank

  const subcarriers = frames.reduce((min, frame) => Math.min(min, frame.amplitudes.length), Infinity)
  if (!Number.isFinite(subcarriers) || subcarriers <= 0) return blank

  const count = frames.length
  const profile = new Float64Array(subcarriers)
  for (const frame of frames) {
    for (let k = 0; k < subcarriers; k++) profile[k] += frame.amplitudes[k]
  }
  for (let k = 0; k < subcarriers; k++) profile[k] /= count

  const active: number[] = []
  for (let k = 0; k < subcarriers; k++) {
    if (profile[k] > 0.5) active.push(k)
  }
  if (active.length === 0) return blank

  const means = new Float64Array(count)
  for (let i = 0; i < count; i++) {
    let sum = 0
    const amps = frames[i].amplitudes
    for (const k of active) sum += amps[k]
    means[i] = sum / active.length
  }

  const vars: number[] = []
  for (const k of active) {
    let mean = 0
    for (let i = 0; i < count; i++) mean += frames[i].amplitudes[k]
    mean /= count
    let variance = 0
    for (let i = 0; i < count; i++) {
      const delta = frames[i].amplitudes[k] - mean
      variance += delta * delta
    }
    vars.push(variance / count)
  }

  const motionVar = vars.reduce((sum, value) => sum + value, 0) / vars.length
  const frameStd = stdev(means)
  const coherence =
    motionVar < 1e-8 ? 0 : clamp(frameStd / (Math.sqrt(motionVar) + 1e-9), 0, 1)
  const structured = frameStd >= 0.1
  const smooth = structured ? clamp(autocorr(means, 1), 0, 1) : 0
  const rough = structured ? roughness(means) : 1.4
  const spatialFocus = focusRatio(vars)
  const periodicity = structured ? periodStrength(means, sampleHz) : 0
  const zeroCrossHz = structured ? crossingsPerSecond(means, sampleHz) : 0

  return { motionVar, frameStd, coherence, smooth, rough, spatialFocus, periodicity, zeroCrossHz }
}

function scoreFeatures(features: ClassFeatures, threshold: number): ClassScores {
  const ratio = features.motionVar / threshold
  const calm = Math.exp(-((ratio / 0.45) ** 2))
  const mid = Math.exp(-(((ratio - 0.7) / 0.4) ** 2))
  const hot = 1 - Math.exp(-Math.max(0, ratio - 0.55) / 0.7)
  const waveBand = band(features.zeroCrossHz, 1.05, 2.35)
  const breathShape =
    features.coherence * clamp(features.smooth, 0, 1) * clamp(1 - features.rough / 2.1, 0, 1)
  const breathGate = Math.exp(-(((ratio - 0.55) / 1.15) ** 2))

  return {
    empty:
      calm * (1 - features.coherence) * (0.55 + 0.45 * (1 - features.smooth)) +
      (ratio < 0.1 && features.coherence < 0.4 ? 0.5 : 0),
    breathing:
      breathShape *
      (0.35 + 0.65 * breathGate) *
      (features.coherence > 0.72 && features.rough < 0.9 ? 1.45 : 1),
    sitting:
      (1 - features.coherence) *
        (1 - 0.75 * features.smooth) *
        mid *
        (features.rough > 0.85 ? 1 : 0.15) +
      (ratio > 0.35 && ratio < 1.45 && features.coherence < 0.45 ? 0.28 : 0),
    waving:
      hot *
      (0.15 + 0.85 * features.spatialFocus) *
      (0.2 + 0.8 * Math.max(features.periodicity, waveBand * 0.85)),
    walking:
      hot *
      (1 - 0.82 * features.spatialFocus) *
      (1 - 0.7 * waveBand * features.spatialFocus) *
      (0.65 + 0.35 * (1 - features.coherence)),
  }
}

function certain(action: Action, variance: number): ClassResult {
  const scores = EMPTY_SCORES()
  scores[action] = 1
  return { action, confidence: 1, scores, variance, source: 'heuristic' }
}

function softmax(scores: ClassScores, temperature: number): ClassScores {
  let max = -Infinity
  for (const name of ACTIONS) max = Math.max(max, scores[name])
  const out = EMPTY_SCORES()
  let sum = 0
  for (const name of ACTIONS) {
    const value = Math.exp((scores[name] - max) / temperature)
    out[name] = value
    sum += value
  }
  if (sum <= 0) {
    const share = 1 / ACTIONS.length
    for (const name of ACTIONS) out[name] = share
    return out
  }
  for (const name of ACTIONS) out[name] /= sum
  return out
}

function band(hz: number, lo: number, hi: number): number {
  if (hz >= lo && hz <= hi) return 1
  const distance = hz < lo ? lo - hz : hz - hi
  return Math.exp(-(distance * distance) / 0.28)
}

function focusRatio(vars: number[]): number {
  if (vars.length === 0) return 0
  const sorted = [...vars].sort((a, b) => b - a)
  const total = sorted.reduce((sum, value) => sum + value, 0)
  if (total <= 1e-8) return 0
  const top = Math.max(1, Math.round(sorted.length * 0.15))
  let partial = 0
  for (let i = 0; i < top; i++) partial += sorted[i]
  return partial / total
}

function mean(series: ArrayLike<number>): number {
  let sum = 0
  for (let i = 0; i < series.length; i++) sum += series[i]
  return series.length ? sum / series.length : 0
}

function stdev(series: ArrayLike<number>): number {
  const center = mean(series)
  let acc = 0
  for (let i = 0; i < series.length; i++) {
    const delta = series[i] - center
    acc += delta * delta
  }
  return Math.sqrt(acc / series.length)
}

function autocorr(series: ArrayLike<number>, lag: number): number {
  const n = series.length
  if (lag <= 0 || lag >= n) return 0
  const center = mean(series)
  let den = 0
  for (let i = 0; i < n; i++) {
    const delta = series[i] - center
    den += delta * delta
  }
  if (den < 1e-8) return 0
  let num = 0
  for (let i = lag; i < n; i++) num += (series[i] - center) * (series[i - lag] - center)
  return num / den
}

function roughness(series: ArrayLike<number>): number {
  if (series.length < 3) return 1
  let first = 0
  let second = 0
  for (let i = 1; i < series.length; i++) {
    const delta = series[i] - series[i - 1]
    first += delta * delta
  }
  for (let i = 2; i < series.length; i++) {
    const delta = series[i] - 2 * series[i - 1] + series[i - 2]
    second += delta * delta
  }
  const firstStd = Math.sqrt(first / (series.length - 1))
  const secondStd = Math.sqrt(second / (series.length - 2))
  return secondStd / (firstStd + 1e-6)
}

function periodStrength(series: ArrayLike<number>, sampleHz: number): number {
  const n = series.length
  const minLag = Math.max(2, Math.round(sampleHz / 3.6))
  const maxLag = Math.min(n - 4, Math.round(sampleHz / 0.8))
  if (maxLag <= minLag) return 0
  let best = 0
  for (let lag = minLag; lag <= maxLag; lag++) {
    best = Math.max(best, autocorr(series, lag))
  }
  return clamp(best, 0, 1)
}

function crossingsPerSecond(series: ArrayLike<number>, sampleHz: number): number {
  const center = mean(series)
  const spread = stdev(series)
  if (spread < 0.2) return 0
  const hysteresis = spread * 0.28
  let state = 0
  let crossings = 0
  for (let i = 0; i < series.length; i++) {
    const value = series[i] - center
    if (state >= 0 && value < -hysteresis) {
      if (state !== 0) crossings++
      state = -1
    } else if (state <= 0 && value > hysteresis) {
      if (state !== 0) crossings++
      state = 1
    }
  }
  const seconds = (series.length - 1) / sampleHz
  if (seconds <= 0) return 0
  return crossings / 2 / seconds
}
