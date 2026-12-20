export function clamp(n: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, n))
}

export function spatialMean(amps: ArrayLike<number>): number {
  let sum = 0
  let count = 0
  for (let i = 0; i < amps.length; i++) {
    const value = amps[i]
    if (value > 0.5) {
      sum += value
      count++
    }
  }
  if (count > 0) return sum / count
  if (amps.length === 0) return 0
  for (let i = 0; i < amps.length; i++) sum += amps[i]
  return sum / amps.length
}

export function activeSubcarriers(amps: ArrayLike<number>): number {
  let count = 0
  for (let i = 0; i < amps.length; i++) {
    if (amps[i] > 0.5) count++
  }
  return count
}
