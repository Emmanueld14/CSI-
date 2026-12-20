import { useRef, useState } from 'react'
import { ActivityLog } from './components/ActivityLog'
import { ActionCard } from './components/ActionCard'
import { HeatmapCard } from './components/HeatmapCard'
import { RecorderCard } from './components/RecorderCard'
import { TopBar } from './components/TopBar'
import { VarianceCard } from './components/VarianceCard'
import { WaveformCard } from './components/WaveformCard'
import { useCsiEngine } from './hooks/useCsiEngine'
import { DEFAULT_THRESHOLD } from './lib/classify'
import type { Mode, RecordLabel, Scenario } from './types'

const SERIAL_HINT =
  'Web Serial is not available in this browser. Use Chrome or Edge on desktop. Safari and Firefox do not expose navigator.serial.'

export default function App() {
  const waveformRef = useRef<HTMLCanvasElement>(null)
  const heatmapRef = useRef<HTMLCanvasElement>(null)
  const [mode, setMode] = useState<Mode>('sim')
  const [scenario, setScenario] = useState<Scenario>('empty')
  const [threshold, setThreshold] = useState(DEFAULT_THRESHOLD)
  const [showRaw, setShowRaw] = useState(false)
  const [baudText, setBaudText] = useState('115200')
  const [wsUrl, setWsUrl] = useState('ws://localhost:8765')
  const [recording, setRecording] = useState(false)
  const [recordLabel, setRecordLabel] = useState<RecordLabel>('Empty')
  const [customLabel, setCustomLabel] = useState('')
  const [serialHint, setSerialHint] = useState<string | null>(null)

  const label = recordLabel === 'Custom' ? customLabel.trim() || 'Custom' : recordLabel
  const engine = useCsiEngine({
    waveformRef,
    heatmapRef,
    mode,
    scenario,
    threshold,
    showRaw,
    baudText,
    wsUrl,
    recording,
    label,
    onRecordingCap: () => setRecording(false),
  })

  return (
    <div className="min-h-screen">
      <TopBar
        mode={mode}
        scenario={scenario}
        stats={engine.stats}
        serialSupported={engine.serialSupported}
        baudText={baudText}
        wsUrl={wsUrl}
        serialHint={serialHint}
        onMode={(next) => {
          setSerialHint(null)
          setMode(next)
        }}
        onScenario={setScenario}
        onBaud={setBaudText}
        onWsUrl={setWsUrl}
        onConnectSerial={() => {
          void engine.connectSerial()
        }}
        onDisconnectSerial={() => {
          void engine.disconnectSerial()
        }}
        onConnectWs={engine.connectWs}
        onDisconnectWs={engine.disconnectWs}
        onSerialBlocked={() => setSerialHint(SERIAL_HINT)}
      />
      <main className="mx-auto grid max-w-[1440px] gap-4 p-3 sm:p-4 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="grid min-w-0 gap-4">
          <WaveformCard canvasRef={waveformRef} showRaw={showRaw} onToggleRaw={setShowRaw} />
          <HeatmapCard canvasRef={heatmapRef} stats={engine.stats} />
        </div>
        <div className="grid min-w-0 content-start gap-4">
          <ActionCard stats={engine.stats} />
          <VarianceCard variance={engine.stats.variance} threshold={threshold} onThreshold={setThreshold} />
          <RecorderCard
            label={recordLabel}
            custom={customLabel}
            recording={recording}
            total={engine.stats.recordedFrames}
            counts={engine.stats.countsByLabel}
            onLabel={setRecordLabel}
            onCustom={setCustomLabel}
            onToggle={() => setRecording((value) => !value)}
            onExport={engine.exportCsv}
            onClear={engine.clearRecording}
          />
        </div>
        <div className="min-w-0 lg:col-span-2">
          <ActivityLog entries={engine.log} />
        </div>
      </main>
    </div>
  )
}
