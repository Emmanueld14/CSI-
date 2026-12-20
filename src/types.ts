export type Mode = 'sim' | 'serial' | 'ws'

export type Scenario = 'empty' | 'walking' | 'waving' | 'sitting' | 'breathing'

export type Action = 'empty' | 'breathing' | 'waving' | 'walking' | 'sitting'

export const ACTIONS: Action[] = ['empty', 'breathing', 'waving', 'walking', 'sitting']

export const ACTION_LABEL: Record<Action, string> = {
  empty: 'Empty Room',
  breathing: 'Breathing',
  waving: 'Waving',
  walking: 'Walking',
  sitting: 'Sitting / Standing',
}

export const ACTION_SHORT: Record<Action, string> = {
  empty: 'EMPTY',
  breathing: 'BREATHING',
  waving: 'WAVING',
  walking: 'WALKING',
  sitting: 'SITTING',
}

export const ACTION_COLOR: Record<Action, string> = {
  empty: '#7dd3fc',
  breathing: '#34d399',
  waving: '#fbbf24',
  walking: '#22d3ee',
  sitting: '#a5b4fc',
}

export const SCENARIOS: { id: Scenario; label: string }[] = [
  { id: 'empty', label: 'Empty Room' },
  { id: 'walking', label: 'Walking' },
  { id: 'waving', label: 'Waving' },
  { id: 'sitting', label: 'Sitting / Standing' },
  { id: 'breathing', label: 'Breathing (Still)' },
]

export const RECORD_LABELS = ['Empty', 'Walking', 'Waving', 'Sitting', 'Custom'] as const
export type RecordLabel = (typeof RECORD_LABELS)[number]

export type LinkStatus = 'simulating' | 'connected' | 'disconnected'

export type ClassScores = Record<Action, number>

export type EngineStats = {
  status: LinkStatus
  pps: number
  rssi: number | null
  rssiEstimated: boolean
  subcarriers: number
  activeSubcarriers: number
  variance: number
  ready: boolean
  action: Action
  actionText: string
  confidence: number
  scores: ClassScores
  source: 'heuristic' | 'backend'
  unmappedRemote: boolean
  sessionPackets: number
  recordedFrames: number
  countsByLabel: Record<string, number>
  notice: string | null
}

export type LogEntry = {
  id: number
  wall: number
  from: string
  to: string
  confidence: number
}

export type CsiPacket = {
  t: number
  wall: number
  scene: number
  amplitudes: Float32Array
  deltas: Float32Array
  meanAmp: number
  rssi: number | null
  rssiEstimated: boolean
  remoteAction?: string
  remoteConfidence?: number
  remoteVariance?: number
  remoteScores?: ClassScores
}
