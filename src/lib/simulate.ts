import type { Scenario } from '../types'

export const SUBCARRIERS = 64
export const PACKET_HZ = 25

/** 20 MHz guard + DC bins. 64 total, 52 carry energy. */
const NULL_BINS = new Set([0, 1, 2, 3, 4, 5, 32, 59, 60, 61, 62, 63])

const RSSI_BASE: Record<Scenario, number> = {
  empty: -64,
  breathing: -62,
  sitting: -58,
  waving: -53,
  walking: -48,
}

function makeBaseProfile(n: number): Float64Array {
  const amps = new Float64Array(n)
  const paths = [
    { amp: 1, delay: 0.2 },
    { amp: 0.58, delay: 1.7 },
    { amp: 0.33, delay: 3.3 },
    { amp: 0.16, delay: 5.4 },
  ]
  for (let k = 0; k < n; k++) {
    if (NULL_BINS.has(k)) continue
    let re = 0
    let im = 0
    const freq = (k - n / 2) / n
    for (const path of paths) {
      const phase = -2 * Math.PI * freq * path.delay * 9
      re += path.amp * Math.cos(phase)
      im += path.amp * Math.sin(phase)
    }
    amps[k] = Math.hypot(re, im) * 14 + 8
  }
  return amps
}

function gaussian(rand: () => number): number {
  let u = 0
  let v = 0
  while (u === 0) u = rand()
  while (v === 0) v = rand()
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v)
}

export type SimFrame = {
  amplitudes: Float32Array
  rssi: number
}

export type Simulator = {
  next: (scenario: Scenario) => SimFrame
}

export function createSimulator(rand: () => number = Math.random): Simulator {
  const base = makeBaseProfile(SUBCARRIERS)
  const phase = Array.from({ length: SUBCARRIERS }, () => rand() * Math.PI * 2)
  let t = 0
  let walkEnv = 0

  function next(scenario: Scenario): SimFrame {
    t += 1 / PACKET_HZ
    const amps = new Float32Array(SUBCARRIERS)

    if (scenario === 'walking') {
      walkEnv = walkEnv * 0.9 + gaussian(rand) * 0.38
      walkEnv = Math.max(-0.85, Math.min(0.85, walkEnv))
    }

    for (let k = 0; k < SUBCARRIERS; k++) {
      if (NULL_BINS.has(k)) {
        amps[k] = Math.abs(gaussian(rand) * 0.04)
        continue
      }

      const carrier = base[k]
      let value = carrier

      if (scenario === 'empty') {
        value = carrier + gaussian(rand) * 0.26
      } else if (scenario === 'breathing') {
        const breath = Math.sin(2 * Math.PI * 0.33 * t + 0.4)
        value = carrier * (1 + 0.14 * breath) + gaussian(rand) * 0.22
      } else if (scenario === 'sitting') {
        value = carrier * 1.05 + gaussian(rand) * 1.25
      } else if (scenario === 'waving') {
        const wave = Math.sin(2 * Math.PI * 1.65 * t)
        const spatial = 0.1 + 0.9 * Math.exp(-((k - 22) ** 2) / 30)
        value = carrier * (1 + 0.9 * wave * spatial) + gaussian(rand) * 0.4
      } else {
        const dopplerHz = 0.9 + (k % 11) * 0.28
        const doppler = Math.sin(2 * Math.PI * dopplerHz * t + phase[k])
        value = carrier * (1 + 0.5 * walkEnv) * (1 + 0.82 * doppler) + gaussian(rand) * 1.5
      }

      amps[k] = Math.max(0, value)
    }

    const flutter =
      scenario === 'walking'
        ? 4.5 * Math.sin(2 * Math.PI * 1.3 * t)
        : scenario === 'waving'
          ? 2.2 * Math.sin(2 * Math.PI * 1.65 * t)
          : 0.35 * Math.sin(2 * Math.PI * 0.15 * t)

    const rssi = Math.round(RSSI_BASE[scenario] + flutter + gaussian(rand) * 0.45)
    return { amplitudes: amps, rssi }
  }

  return { next }
}
