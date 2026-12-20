import { classify, decisionFromBackend, extractFeatures, mapAction, DEFAULT_THRESHOLD } from '../src/lib/classify'
import { parseCsiLine } from '../src/lib/parseCsi'
import { createSimulator, PACKET_HZ, type SimFrame } from '../src/lib/simulate'
import type { Scenario } from '../src/types'

function mulberry32(seed: number) {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) | 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function assert(condition: unknown, message: string) {
  if (!condition) throw new Error(message)
}

function approx(value: number, expected: number, tol: number) {
  assert(Math.abs(value - expected) <= tol, `expected ${expected} ± ${tol}, got ${value}`)
}

function parserChecks() {
  const iq = [67, 48, 4, 0, 0, 0]
  const classic = `CSI_DATA,0,94:d9:b3:80:8c:81,-30,11,1,6,1,0,1,0,1,0,0,-93,0,13,2,2751923,0,67,0,${iq.length},1,"[${iq.join(',')}]"`
  const parsed = parseCsiLine(classic)
  assert(parsed, 'classic line parsed')
  assert(parsed!.rssi === -30, `rssi ${parsed!.rssi}`)
  assert(parsed!.amplitudes.length === 3, '3 subcarriers')
  approx(parsed!.amplitudes[0], Math.hypot(48, 67), 1e-4)
  approx(parsed!.amplitudes[1], 4, 1e-6)
  approx(parsed!.amplitudes[2], 0, 1e-6)

  const c6 = `CSI_DATA,7,1a:00:00:00:00:00,-23,11,-96,32,4,11,372852,47,0,${iq.length},0,"[${iq.join(',')}]"`
  const parsedC6 = parseCsiLine(c6)
  assert(parsedC6?.rssi === -23, `c6 rssi ${parsedC6?.rssi}`)

  assert(parseCsiLine('type,id,mac,rssi,rate') === null, 'header ignored')
  assert(parseCsiLine('CSI_DATA,0,aa,-40,11') === null, 'missing brackets')
  const torn = `CSI_DATA,0,94:d9:b3:80:8c:81,-30,11,1,6,1,0,1,0,1,0,0,-93,0,13,2,2751923,0,67,0,128,1,"[1,2,3,4]"`
  assert(parseCsiLine(torn) === null, 'length mismatch rejected')
  assert(mapAction('Sitting / Standing') === 'sitting', 'alias')
  assert(mapAction('WALKING') === 'walking', 'walk alias')
  const backend = decisionFromBackend(
    'Walking',
    0.92,
    { empty: 0.01, breathing: 0.02, waving: 0.03, walking: 0.9, sitting: 0.04 },
    14,
  )
  assert(backend?.result.source === 'backend', 'backend source')
  assert(backend?.result.action === 'walking', 'backend action')
  assert(backend?.result.confidence === 0.92, 'backend confidence')
  assert(backend?.result.scores.walking === 0.9, 'backend probabilities kept')
  assert(backend?.text === null, 'mapped action has no raw text')
  console.log('parser ok')
}

function scenarioChecks() {
  const scenarios: Scenario[] = ['empty', 'breathing', 'sitting', 'waving', 'walking']
  let failed = false
  for (const scenario of scenarios) {
    const sim = createSimulator(mulberry32(1000 + scenario.length * 17))
    const frames: SimFrame[] = []
    for (let i = 0; i < PACKET_HZ * 8; i++) frames.push(sim.next(scenario))
    let correct = 0
    let total = 0
    let last = ''
    for (let end = 40; end <= frames.length; end += 5) {
      const window = frames.slice(end - 20, end)
      const result = classify(window, DEFAULT_THRESHOLD, PACKET_HZ)
      const features = extractFeatures(window, PACKET_HZ)
      last = `${scenario} var=${features.motionVar.toFixed(2)} std=${features.frameStd.toFixed(2)} coh=${features.coherence.toFixed(2)} sm=${features.smooth.toFixed(2)} rough=${features.rough.toFixed(2)} foc=${features.spatialFocus.toFixed(2)} per=${features.periodicity.toFixed(2)} zc=${features.zeroCrossHz.toFixed(2)} -> ${result.action} ${(result.confidence * 100).toFixed(0)}%`
      total += 1
      if (result.action === scenario) correct += 1
    }
    const accuracy = correct / total
    console.log(`${last}  acc=${(accuracy * 100).toFixed(0)}% (${correct}/${total})`)
    if (accuracy < 0.8) failed = true
  }
  if (failed) throw new Error('classifier missed a scenario')
}

parserChecks()
scenarioChecks()
console.log('selftest ok')
