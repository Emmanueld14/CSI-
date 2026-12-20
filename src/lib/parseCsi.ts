import { spatialMean } from './signal'

export type ParsedCsi = {
  amplitudes: Float32Array
  rssi: number | null
  meanAmp: number
}

const MAX_IQ_VALUES = 4096

/**
 * Parse one ESP-IDF esp-csi serial line.
 *
 * Both the classic ESP32 header and the ESP32-C5/C6 header put RSSI in the
 * fourth CSV field (type, id/seq, mac, rssi, ...). The bracketed payload is
 * interleaved imag, real int8 pairs. Amplitude is hypot(real, imag).
 */
export function parseCsiLine(line: string): ParsedCsi | null {
  const marker = line.indexOf('CSI_DATA')
  if (marker < 0) return null

  const body = line.slice(marker)
  const open = body.indexOf('[')
  const close = body.indexOf(']', open + 1)
  if (open < 0 || close < 0) return null

  const inside = body.slice(open + 1, close).trim()
  if (!inside) return null

  const tokens = inside.split(',')
  if (tokens.length < 2 || tokens.length > MAX_IQ_VALUES) return null

  const values: number[] = []
  for (const token of tokens) {
    const value = Number(token.trim())
    if (!Number.isFinite(value)) return null
    values.push(value)
  }

  const header = body.slice(0, open)
  const fields = header
    .split(',')
    .map((field) => field.trim().replace(/^"+|"+$/g, ''))
    .filter((field, index, all) => field !== '' || index !== all.length - 1)

  const declared = declaredLength(fields)
  if (declared !== null && declared !== values.length) return null

  const pairCount = Math.floor(values.length / 2)
  if (pairCount < 1) return null

  const amplitudes = new Float32Array(pairCount)
  for (let i = 0; i < pairCount; i++) {
    const imag = values[i * 2]
    const real = values[i * 2 + 1]
    amplitudes[i] = Math.hypot(real, imag)
  }

  return {
    amplitudes,
    rssi: readRssi(fields),
    meanAmp: spatialMean(amplitudes),
  }
}

function declaredLength(fields: string[]): number | null {
  if (fields.length < 6) return null
  const meaningful = fields.filter((field) => field !== '')
  if (meaningful.length < 6) return null
  const lenField = meaningful[meaningful.length - 2]
  if (!/^-?\d+$/.test(lenField)) return null
  const len = Number(lenField)
  if (!Number.isInteger(len) || len < 2 || len > MAX_IQ_VALUES) return null
  return len
}

function readRssi(fields: string[]): number | null {
  const typeIdx = fields.findIndex((field) => field === 'CSI_DATA')
  if (typeIdx >= 0) {
    const rssi = Number(fields[typeIdx + 3])
    if (Number.isFinite(rssi) && rssi <= 0 && rssi >= -120) return Math.round(rssi)
  }
  for (const field of fields) {
    if (!/^-?\d+$/.test(field)) continue
    const value = Number(field)
    if (value < 0 && value >= -120) return value
  }
  return null
}
