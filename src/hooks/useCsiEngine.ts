import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'
import {
  ACTION_SHORT,
  type Action,
  type CsiPacket,
  type ClassScores,
  type EngineStats,
  type LogEntry,
  type Mode,
  type Scenario,
} from '../types'
import { CLASS_WINDOW, classify, decisionFromBackend } from '../lib/classify'
import { buildLabeledCsv, downloadCsv, frameCap, type RecordedFrame } from '../lib/csv'
import { drawHeatmap, drawWaveform } from '../lib/draw'
import { parseCsiLine } from '../lib/parseCsi'
import { PacketRing } from '../lib/ring'
import { activeSubcarriers, clamp, spatialMean } from '../lib/signal'
import { createSimulator, PACKET_HZ } from '../lib/simulate'
import { formatNairobiStamp } from '../lib/time'

const WAVE_PACKETS = 100
const HEAT_PACKETS = 120
const FLUSH_MS = 125

type EngineOptions = {
  waveformRef: RefObject<HTMLCanvasElement | null>
  heatmapRef: RefObject<HTMLCanvasElement | null>
  mode: Mode
  scenario: Scenario
  threshold: number
  showRaw: boolean
  baudText: string
  wsUrl: string
  recording: boolean
  label: string
  onRecordingCap: () => void
}

type PushInput = {
  amplitudes: Float32Array
  rssi: number | null
  rssiEstimated?: boolean
  remoteAction?: string
  remoteConfidence?: number
  remoteVariance?: number
  remoteScores?: ClassScores
}

const ZERO_SCORES: ClassScores = {
  empty: 0,
  breathing: 0,
  waving: 0,
  walking: 0,
  sitting: 0,
}

function initialStats(): EngineStats {
  return {
    status: 'simulating',
    pps: 0,
    rssi: null,
    rssiEstimated: false,
    subcarriers: 0,
    activeSubcarriers: 0,
    variance: 0,
    ready: false,
    action: 'empty',
    actionText: 'ACQUIRING',
    confidence: 0,
    scores: { ...ZERO_SCORES },
    source: 'heuristic',
    unmappedRemote: false,
    sessionPackets: 0,
    recordedFrames: 0,
    countsByLabel: {},
    notice: null,
  }
}

export function webSerialAvailable(): boolean {
  return typeof navigator !== 'undefined' && 'serial' in navigator && navigator.serial != null
}

export function parseBaud(text: string): number | null {
  if (!/^\d+$/.test(text.trim())) return null
  const value = Number(text.trim())
  if (value < 1200 || value > 2_000_000) return null
  return value
}

export function useCsiEngine(options: EngineOptions) {
  const optionsRef = useRef(options)
  optionsRef.current = options

  const ringRef = useRef(new PacketRing<CsiPacket>(240))
  const waveScratch = useRef<CsiPacket[]>([])
  const heatScratch = useRef<CsiPacket[]>([])
  const classScratch = useRef<CsiPacket[]>([])
  const simRef = useRef(createSimulator())
  const emaRef = useRef<Float32Array | null>(null)
  const peakRef = useRef(1)
  const viewRef = useRef({ min: 0, max: 1, ready: false })
  const timesRef = useRef<number[]>([])
  const sessionRef = useRef(0)
  const recordedRef = useRef<RecordedFrame[]>([])
  const countsRef = useRef<Record<string, number>>({})
  const varianceRef = useRef(0)
  const rssiEstRef = useRef(-62)
  const linkOpenRef = useRef(false)
  const portRef = useRef<SerialPort | null>(null)
  const readerRef = useRef<ReadableStreamDefaultReader<Uint8Array> | null>(null)
  const wsRef = useRef<WebSocket | null>(null)
  const stopSerialRef = useRef(false)
  const linkGenRef = useRef(0)
  const sceneRef = useRef(0)
  const heldRef = useRef<{
    variance: number
    action: Action
    actionText: string
    confidence: number
    scores: ClassScores
    source: EngineStats['source']
    unmappedRemote: boolean
  } | null>(null)
  const logIdRef = useRef(1)
  const logActionRef = useRef<string | null>(null)
  const pendingLogRef = useRef({ text: '', count: 0 })
  const noticeRef = useRef<string | null>(null)
  const cappedRef = useRef(false)

  const [stats, setStats] = useState<EngineStats>(initialStats)
  const [log, setLog] = useState<LogEntry[]>([])
  const [serialSupported] = useState(webSerialAvailable)

  const resetStream = useCallback(() => {
    ringRef.current.clear()
    emaRef.current = null
    peakRef.current = 1
    viewRef.current.ready = false
    timesRef.current = []
    pendingLogRef.current = { text: '', count: 0 }
  }, [])

  const pushPacket = useCallback((input: PushInput) => {
    const now = performance.now()
    const { deltas, meanAmp } = decorate(input.amplitudes, emaRef, peakRef)
    let rssi = input.rssi
    let rssiEstimated = input.rssiEstimated ?? rssi === null
    if (rssi === null) {
      rssiEstRef.current = clamp(rssiEstRef.current + (Math.random() - 0.5) * 1.4, -90, -40)
      rssi = Math.round(rssiEstRef.current)
      rssiEstimated = true
    }

    const packet: CsiPacket = {
      t: now,
      wall: Date.now(),
      scene: sceneRef.current,
      amplitudes: input.amplitudes,
      deltas,
      meanAmp,
      rssi,
      rssiEstimated,
      remoteAction: input.remoteAction,
      remoteConfidence: input.remoteConfidence,
      remoteVariance: input.remoteVariance,
      remoteScores: input.remoteScores,
    }
    ringRef.current.push(packet)
    sessionRef.current += 1
    timesRef.current.push(now)

    if (!optionsRef.current.recording) {
      cappedRef.current = false
      return
    }
    if (recordedRef.current.length >= frameCap()) {
      if (!cappedRef.current) {
        cappedRef.current = true
        noticeRef.current = `Recording stopped at ${frameCap().toLocaleString()} frames.`
        optionsRef.current.onRecordingCap()
      }
      return
    }
    const label = optionsRef.current.label.trim() || 'Custom'
    recordedRef.current.push({
      wall: packet.wall,
      label,
      rssi,
      variance: varianceRef.current,
      meanAmp,
      amplitudes: new Float32Array(input.amplitudes),
    })
    countsRef.current[label] = (countsRef.current[label] ?? 0) + 1
  }, [])

  const closeSerial = useCallback(async () => {
    linkGenRef.current += 1
    stopSerialRef.current = true
    const reader = readerRef.current
    readerRef.current = null
    if (reader) {
      try {
        await reader.cancel()
      } catch {
        /* reader already cancelled */
      }
    }
    const port = portRef.current
    portRef.current = null
    if (port) {
      try {
        await port.close()
      } catch {
        /* port already closed */
      }
    }
    linkOpenRef.current = false
  }, [])

  const closeWs = useCallback(() => {
    const socket = wsRef.current
    wsRef.current = null
    if (!socket) {
      linkOpenRef.current = false
      return
    }
    socket.onopen = null
    socket.onmessage = null
    socket.onerror = null
    socket.onclose = null
    try {
      socket.close()
    } catch {
      /* socket already closing */
    }
    linkOpenRef.current = false
  }, [])

  const connectSerial = useCallback(async () => {
    if (!webSerialAvailable() || !navigator.serial) {
      noticeRef.current =
        'Web Serial is not available in this browser. Use Chrome or Edge on desktop. Safari and Firefox do not expose navigator.serial.'
      setStats((current) => ({ ...current, notice: noticeRef.current }))
      return
    }
    const baud = parseBaud(optionsRef.current.baudText)
    if (baud === null) {
      noticeRef.current = 'Baud must be an integer from 1200 to 2000000.'
      setStats((current) => ({ ...current, notice: noticeRef.current }))
      return
    }
    await closeSerial()
    stopSerialRef.current = false
    const generation = ++linkGenRef.current
    try {
      const port = await navigator.serial.requestPort()
      await port.open({ baudRate: baud })
      if (generation !== linkGenRef.current) {
        try {
          await port.close()
        } catch {
          /* superseded */
        }
        return
      }
      const reader = port.readable?.getReader()
      if (!reader) throw new Error('This serial port has no readable stream.')
      portRef.current = port
      readerRef.current = reader
      linkOpenRef.current = true
      noticeRef.current = null
      setStats((current) => ({ ...current, status: 'connected', notice: null }))
      void readSerial(reader, generation)
    } catch (error) {
      if (generation !== linkGenRef.current) return
      if (error instanceof DOMException && (error.name === 'NotFoundError' || error.name === 'AbortError')) {
        return
      }
      linkOpenRef.current = false
      noticeRef.current = error instanceof Error ? error.message : 'Could not open the serial port.'
      setStats((current) => ({ ...current, status: 'disconnected', notice: noticeRef.current }))
    }
  }, [closeSerial])

  const connectWs = useCallback(() => {
    const url = optionsRef.current.wsUrl.trim()
    if (!/^wss?:\/\//i.test(url)) {
      noticeRef.current = 'Enter a WebSocket URL starting with ws:// or wss://.'
      setStats((current) => ({ ...current, notice: noticeRef.current }))
      return
    }
    closeWs()
    let socket: WebSocket
    try {
      socket = new WebSocket(url)
    } catch (error) {
      noticeRef.current = error instanceof Error ? error.message : 'Invalid WebSocket URL.'
      setStats((current) => ({ ...current, notice: noticeRef.current }))
      return
    }
    wsRef.current = socket
    socket.onopen = () => {
      if (wsRef.current !== socket) return
      linkOpenRef.current = true
      noticeRef.current = null
      setStats((current) => ({ ...current, status: 'connected', notice: null }))
    }
    socket.onmessage = (event) => {
      if (wsRef.current !== socket || typeof event.data !== 'string') return
      const packet = parseSocketPacket(event.data)
      if (packet) pushPacket(packet)
    }
    socket.onerror = () => {
      if (wsRef.current !== socket) return
      noticeRef.current = 'WebSocket error. Check the URL and that the server is running.'
      setStats((current) => ({ ...current, notice: noticeRef.current }))
    }
    socket.onclose = () => {
      if (wsRef.current !== socket) return
      wsRef.current = null
      linkOpenRef.current = false
      setStats((current) => ({
        ...current,
        status: optionsRef.current.mode === 'sim' ? 'simulating' : 'disconnected',
        notice: noticeRef.current,
      }))
    }
  }, [closeWs, pushPacket])

  const exportCsv = useCallback(() => {
    const frames = recordedRef.current
    if (frames.length === 0) return
    const stamp = formatNairobiStamp(Date.now()).replace(/[\s:]/g, '-')
    downloadCsv(`csi-vision-${stamp}.csv`, buildLabeledCsv(frames))
  }, [])

  const clearRecording = useCallback(() => {
    recordedRef.current = []
    countsRef.current = {}
    cappedRef.current = false
    setStats((current) => ({ ...current, recordedFrames: 0, countsByLabel: {} }))
  }, [])

  useEffect(() => {
    let frame = 0
    let last = performance.now()
    let accumulator = 0
    let lastFlush = 0

    const flush = (now: number) => {
      const mode = optionsRef.current.mode
      const open = linkOpenRef.current
      const status = mode === 'sim' ? 'simulating' : open ? 'connected' : 'disconnected'
      ringRef.current.copyLast(CLASS_WINDOW, classScratch.current)
      const recent = classScratch.current

      let variance = 0
      let ready = false
      let action: Action = 'empty'
      let actionText = 'ACQUIRING'
      let confidence = 0
      let scores: ClassScores = { ...ZERO_SCORES }
      let source: EngineStats['source'] = 'heuristic'
      let unmappedRemote = false

      const scenePackets = recent.filter((packet) => packet.scene === sceneRef.current)
      const backendPacket = mode === 'ws' ? latestBackendPacket(scenePackets) : undefined
      const haveWindow = scenePackets.length >= CLASS_WINDOW
      let classified = false
      if (backendPacket) {
        const backendVariance =
          backendPacket.remoteVariance !== undefined && Number.isFinite(backendPacket.remoteVariance)
            ? backendPacket.remoteVariance
            : 0
        const remote = decisionFromBackend(
          backendPacket.remoteAction,
          backendPacket.remoteConfidence,
          backendPacket.remoteScores,
          backendVariance,
        )
        if (remote) {
          variance = backendVariance
          action = remote.result.action
          confidence = remote.result.confidence
          scores = remote.result.scores
          source = 'backend'
          if (remote.text) {
            actionText = remote.text.toUpperCase()
            unmappedRemote = true
          } else {
            actionText = ACTION_SHORT[action]
          }
          classified = true
        }
      } else if (haveWindow) {
        const local = classify(scenePackets, optionsRef.current.threshold, estimateHz(scenePackets))
        variance = local.variance
        action = local.action
        confidence = local.confidence
        scores = local.scores
        actionText = ACTION_SHORT[action]
        classified = true
      }
      if (classified) {
        varianceRef.current = variance
        ready = true
        heldRef.current = { variance, action, actionText, confidence, scores, source, unmappedRemote }

        const pending = pendingLogRef.current
        if (pending.text === actionText) pending.count += 1
        else {
          pending.text = actionText
          pending.count = 1
        }
        if (pending.count === 3 && logActionRef.current !== actionText) {
          const entry: LogEntry = {
            id: logIdRef.current++,
            wall: Date.now(),
            from: logActionRef.current ?? '—',
            to: actionText,
            confidence,
          }
          logActionRef.current = actionText
          setLog((previous) => {
            const next = previous.length >= 200 ? previous.slice(previous.length - 199) : previous.slice()
            next.push(entry)
            return next
          })
        }
      }

      if (!ready && heldRef.current && ringRef.current.count > 0) {
        const held = heldRef.current
        variance = held.variance
        action = held.action
        actionText = held.actionText
        confidence = held.confidence
        scores = held.scores
        source = held.source
        unmappedRemote = held.unmappedRemote
        ready = true
      }

      const times = timesRef.current
      const cutoff = now - 1000
      let drop = 0
      while (drop < times.length && times[drop] < cutoff) drop += 1
      if (drop > 0) times.splice(0, drop)

      const latest = recent.length ? recent[recent.length - 1] : undefined
      setStats({
        status,
        pps: times.length,
        rssi: latest?.rssi ?? null,
        rssiEstimated: latest?.rssiEstimated ?? false,
        subcarriers: latest?.amplitudes.length ?? 0,
        activeSubcarriers: latest ? activeSubcarriers(latest.amplitudes) : 0,
        variance,
        ready,
        action,
        actionText,
        confidence,
        scores,
        source,
        unmappedRemote,
        sessionPackets: sessionRef.current,
        recordedFrames: recordedRef.current.length,
        countsByLabel: { ...countsRef.current },
        notice: noticeRef.current,
      })
    }

    const loop = (now: number) => {
      const dt = Math.min(80, now - last)
      last = now
      if (optionsRef.current.mode === 'sim') {
        accumulator += dt
        const interval = 1000 / PACKET_HZ
        let spun = 0
        while (accumulator >= interval && spun < 3) {
          accumulator -= interval
          spun += 1
          const sample = simRef.current.next(optionsRef.current.scenario)
          pushPacket({ amplitudes: sample.amplitudes, rssi: sample.rssi, rssiEstimated: false })
        }
        if (accumulator > interval) accumulator = 0
      }

      ringRef.current.copyLast(WAVE_PACKETS, waveScratch.current)
      ringRef.current.copyLast(HEAT_PACKETS, heatScratch.current)
      const waveform = optionsRef.current.waveformRef.current
      const heatmap = optionsRef.current.heatmapRef.current
      if (waveform) drawWaveform(waveform, waveScratch.current, optionsRef.current.showRaw, viewRef.current)
      if (heatmap) drawHeatmap(heatmap, heatScratch.current, peakRef.current)

      if (now - lastFlush >= FLUSH_MS) {
        lastFlush = now
        flush(now)
      }
      frame = requestAnimationFrame(loop)
    }

    frame = requestAnimationFrame(loop)
    return () => cancelAnimationFrame(frame)
  }, [pushPacket])

  useEffect(() => {
    void closeSerial()
    closeWs()
    resetStream()
    heldRef.current = null
    noticeRef.current = null
    setStats((current) => ({
      ...current,
      status: options.mode === 'sim' ? 'simulating' : 'disconnected',
      notice: null,
      ready: false,
      actionText: 'ACQUIRING',
      confidence: 0,
      variance: 0,
      pps: 0,
      scores: { ...ZERO_SCORES },
      unmappedRemote: false,
    }))
    return () => {
      void closeSerial()
      closeWs()
    }
  }, [options.mode, closeSerial, closeWs, resetStream])

  useEffect(() => {
    sceneRef.current += 1
    pendingLogRef.current = { text: '', count: 0 }
  }, [options.scenario])

  async function readSerial(reader: ReadableStreamDefaultReader<Uint8Array>, generation: number) {
    const decoder = new TextDecoder()
    let buffer = ''
    try {
      while (!stopSerialRef.current && generation === linkGenRef.current) {
        const { value, done } = await reader.read()
        if (done) break
        buffer += decoder.decode(value, { stream: true })
        if (buffer.length > 1_000_000) buffer = buffer.slice(-200_000)
        let newline = buffer.indexOf('\n')
        while (newline >= 0) {
          const line = buffer.slice(0, newline).replace(/\r$/, '')
          buffer = buffer.slice(newline + 1)
          const parsed = parseCsiLine(line)
          if (parsed) {
            pushPacket({
              amplitudes: parsed.amplitudes,
              rssi: parsed.rssi,
              rssiEstimated: parsed.rssi === null,
            })
          }
          newline = buffer.indexOf('\n')
        }
      }
    } catch (error) {
      if (generation === linkGenRef.current && !stopSerialRef.current) {
        noticeRef.current = error instanceof Error ? error.message : 'Serial read failed.'
      }
    } finally {
      try {
        reader.releaseLock()
      } catch {
        /* lock already released */
      }
      if (generation !== linkGenRef.current) return
      linkOpenRef.current = false
      readerRef.current = null
      const port = portRef.current
      portRef.current = null
      if (port) {
        try {
          await port.close()
        } catch {
          /* port already closed */
        }
      }
      setStats((current) => ({
        ...current,
        status: optionsRef.current.mode === 'sim' ? 'simulating' : 'disconnected',
        notice: noticeRef.current,
      }))
    }
  }

  return {
    stats,
    log,
    serialSupported,
    connectSerial,
    disconnectSerial: closeSerial,
    connectWs,
    disconnectWs: closeWs,
    exportCsv,
    clearRecording,
  }
}

function decorate(
  amplitudes: Float32Array,
  emaRef: { current: Float32Array | null },
  peakRef: { current: number },
): { deltas: Float32Array; meanAmp: number } {
  const count = amplitudes.length
  const deltas = new Float32Array(count)
  const ema = emaRef.current
  if (!ema || ema.length !== count) {
    emaRef.current = new Float32Array(amplitudes)
  } else {
    let frameMax = 0
    for (let i = 0; i < count; i++) {
      const delta = Math.abs(amplitudes[i] - ema[i])
      deltas[i] = delta
      if (delta > frameMax) frameMax = delta
      ema[i] = ema[i] * 0.9 + amplitudes[i] * 0.1
    }
    peakRef.current = Math.max(frameMax, peakRef.current * 0.996)
  }
  return { deltas, meanAmp: spatialMean(amplitudes) }
}

function estimateHz(packets: CsiPacket[]): number {
  if (packets.length < 2) return PACKET_HZ
  const dt = (packets[packets.length - 1].t - packets[0].t) / (packets.length - 1)
  if (dt <= 0.5) return PACKET_HZ
  return clamp(1000 / dt, 5, 80)
}

function latestBackendPacket(packets: CsiPacket[]): CsiPacket | undefined {
  for (let index = packets.length - 1; index >= 0; index -= 1) {
    const packet = packets[index]
    if (packet.remoteAction || packet.remoteScores) return packet
  }
  return undefined
}

function parseProbabilities(raw: unknown): ClassScores | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined
  const scores: ClassScores = { empty: 0, breathing: 0, waving: 0, walking: 0, sitting: 0 }
  let saw = false
  let percent = false
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    const action = mapProbabilityKey(key)
    const number = typeof value === 'number' ? value : Number(value)
    if (!action || !Number.isFinite(number)) continue
    if (number > 1) percent = true
    scores[action] += number
    saw = true
  }
  if (!saw) return undefined
  if (percent) {
    for (const name of Object.keys(scores) as (keyof ClassScores)[]) scores[name] /= 100
  }
  for (const name of Object.keys(scores) as (keyof ClassScores)[]) {
    scores[name] = clamp(scores[name], 0, 1)
  }
  return scores
}

function mapProbabilityKey(key: string): keyof ClassScores | null {
  const normalized = key
    .trim()
    .toLowerCase()
    .replace(/[()]/g, '')
    .replace(/[\s/\\-]+/g, '_')
    .replace(/_+/g, '_')
  const table: Record<string, keyof ClassScores> = {
    empty: 'empty',
    empty_room: 'empty',
    breathing: 'breathing',
    breath: 'breathing',
    waving: 'waving',
    walking: 'walking',
    walk: 'walking',
    sitting: 'sitting',
    standing: 'sitting',
    sitting_standing: 'sitting',
    sit_stand: 'sitting',
  }
  return table[normalized] ?? null
}

function parseSocketPacket(data: string): PushInput | null {
  try {
    const message = JSON.parse(data) as {
      amplitudes?: unknown
      variance?: unknown
      action?: unknown
      confidence?: unknown
      rssi?: unknown
      probabilities?: unknown
    }
    if (!message || !Array.isArray(message.amplitudes) || message.amplitudes.length === 0) return null
    if (message.amplitudes.length > 1024) return null
    const amplitudes = new Float32Array(message.amplitudes.length)
    for (let i = 0; i < message.amplitudes.length; i++) {
      const value = Number(message.amplitudes[i])
      if (!Number.isFinite(value)) return null
      amplitudes[i] = value
    }
    const rssi = typeof message.rssi === 'number' && Number.isFinite(message.rssi) ? message.rssi : null
    return {
      amplitudes,
      rssi,
      rssiEstimated: rssi === null,
      remoteAction: typeof message.action === 'string' ? message.action : undefined,
      remoteConfidence:
        typeof message.confidence === 'number' && Number.isFinite(message.confidence)
          ? message.confidence
          : undefined,
      remoteVariance:
        typeof message.variance === 'number' && Number.isFinite(message.variance) ? message.variance : undefined,
      remoteScores: parseProbabilities(message.probabilities),
    }
  } catch {
    return null
  }
}
