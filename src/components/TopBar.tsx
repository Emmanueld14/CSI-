import { Cable, Radio, Waves } from 'lucide-react'
import { SCENARIOS, type Mode, type Scenario } from '../types'
import type { EngineStats } from '../types'

type TopBarProps = {
  mode: Mode
  scenario: Scenario
  stats: EngineStats
  serialSupported: boolean
  baudText: string
  wsUrl: string
  serialHint: string | null
  onMode: (mode: Mode) => void
  onScenario: (scenario: Scenario) => void
  onBaud: (value: string) => void
  onWsUrl: (value: string) => void
  onConnectSerial: () => void
  onDisconnectSerial: () => void
  onConnectWs: () => void
  onDisconnectWs: () => void
  onSerialBlocked: () => void
}

const MODES: { id: Mode; label: string; icon: typeof Waves }[] = [
  { id: 'sim', label: 'Simulation', icon: Waves },
  { id: 'serial', label: 'Web Serial', icon: Cable },
  { id: 'ws', label: 'WebSocket', icon: Radio },
]

export function TopBar(props: TopBarProps) {
  const { stats } = props
  const connected = stats.status === 'connected'

  return (
    <header className="sticky top-0 z-20 border-b border-[#1f2633] bg-[#0a0c10]/90 backdrop-blur">
      <div className="mx-auto flex max-w-[1440px] flex-col gap-3 px-3 py-3 sm:px-4">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-3">
            <span className="grid h-9 w-9 place-items-center rounded-lg border border-cyan-400/30 bg-cyan-400/10 text-cyan-300">
              <Waves size={18} />
            </span>
            <div>
              <div className="text-sm font-semibold tracking-[0.18em] text-[#e7edf5]">CSI VISION</div>
              <div className="text-[11px] text-[#8b97a8]">ESP-CSI monitor</div>
            </div>
          </div>
          <div className="ml-auto flex flex-wrap items-center gap-2">
            <StatusBadge status={stats.status} />
            <Meter label="Rate" value={`${stats.pps} pkt/s`} />
            <RssiMeter rssi={stats.rssi} estimated={stats.rssiEstimated} />
          </div>
        </div>

        <div className="flex flex-col gap-2 xl:flex-row xl:items-center">
          <div className="flex rounded-lg border border-[#1f2633] bg-[#11151d] p-1">
            {MODES.map((item) => {
              const Icon = item.icon
              const active = props.mode === item.id
              const blocked = item.id === 'serial' && !props.serialSupported
              return (
                <span key={item.id} className="group relative">
                  <button
                    type="button"
                    aria-pressed={active}
                    aria-describedby={blocked ? 'serial-unsupported-tip' : undefined}
                    onClick={() => {
                      if (blocked) {
                        props.onSerialBlocked()
                        return
                      }
                      props.onMode(item.id)
                    }}
                    className={`flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs sm:px-3 ${
                      active
                        ? 'bg-cyan-400/15 text-cyan-200'
                        : 'text-[#c5d0dc] hover:bg-white/5'
                    }`}
                  >
                    <Icon size={14} />
                    {item.label}
                  </button>
                  {blocked && (
                    <span
                      role="tooltip"
                      id="serial-unsupported-tip"
                      className="invisible absolute left-0 top-full z-30 mt-2 w-64 rounded-md border border-[#1f2633] bg-[#11151d] p-2 text-xs leading-relaxed text-[#e7edf5] shadow-xl group-hover:visible group-focus-within:visible"
                    >
                      Web Serial needs Chrome or Edge on desktop. Safari and Firefox do not provide
                      navigator.serial, so this mode stays unavailable.
                    </span>
                  )}
                </span>
              )
            })}
          </div>

          <div className="min-w-0 flex-1">
            {props.mode === 'sim' && (
              <div className="flex flex-wrap gap-1.5">
                {SCENARIOS.map((item) => {
                  const active = props.scenario === item.id
                  return (
                    <button
                      key={item.id}
                      type="button"
                      data-scenario={item.id}
                      aria-pressed={active}
                      onClick={() => props.onScenario(item.id)}
                      className={`rounded-md border px-2.5 py-1.5 text-xs ${
                        active
                          ? 'border-cyan-400/40 bg-cyan-400/15 text-cyan-100'
                          : 'border-[#1f2633] bg-[#11151d] text-[#c5d0dc] hover:border-[#314056]'
                      }`}
                    >
                      {item.label}
                    </button>
                  )
                })}
              </div>
            )}

            {props.mode === 'serial' && (
              <div className="flex flex-wrap items-center gap-2">
                <label className="flex items-center gap-2 text-xs text-[#8b97a8]">
                  Baud
                  <input
                    value={props.baudText}
                    onChange={(event) => props.onBaud(event.target.value)}
                    inputMode="numeric"
                    className="h-9 w-28 rounded-md border border-[#1f2633] bg-[#0a0c10] px-2 font-mono text-sm text-[#e7edf5] outline-none focus:border-cyan-400/60"
                    aria-label="Serial baud rate"
                  />
                </label>
                {[115200, 921600].map((baud) => (
                  <button
                    key={baud}
                    type="button"
                    onClick={() => props.onBaud(String(baud))}
                    className={`rounded-md border px-2 py-1.5 font-mono text-[11px] ${
                      props.baudText === String(baud)
                        ? 'border-cyan-400/40 text-cyan-200'
                        : 'border-[#1f2633] text-[#8b97a8] hover:border-[#314056]'
                    }`}
                  >
                    {baud}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => (connected ? props.onDisconnectSerial() : props.onConnectSerial())}
                  className="h-9 rounded-md border border-emerald-400/30 bg-emerald-400/10 px-3 text-xs text-emerald-200 hover:bg-emerald-400/15"
                >
                  {connected ? 'Disconnect' : 'Connect'}
                </button>
                <p className="text-[11px] text-[#8b97a8]">
                  Default 115200. Espressif esp-csi get-started often prints at 921600.
                </p>
              </div>
            )}

            {props.mode === 'ws' && (
              <div className="flex flex-wrap items-center gap-2">
                <label className="flex min-w-0 flex-1 items-center gap-2 text-xs text-[#8b97a8]">
                  URL
                  <input
                    value={props.wsUrl}
                    onChange={(event) => props.onWsUrl(event.target.value)}
                    spellCheck={false}
                    className="h-9 min-w-[16rem] flex-1 rounded-md border border-[#1f2633] bg-[#0a0c10] px-2 font-mono text-sm text-[#e7edf5] outline-none focus:border-cyan-400/60"
                    aria-label="WebSocket URL"
                  />
                </label>
                <button
                  type="button"
                  onClick={() => (connected ? props.onDisconnectWs() : props.onConnectWs())}
                  className="h-9 rounded-md border border-emerald-400/30 bg-emerald-400/10 px-3 text-xs text-emerald-200 hover:bg-emerald-400/15"
                >
                  {connected ? 'Disconnect' : 'Connect'}
                </button>
              </div>
            )}
          </div>
        </div>

        {(stats.notice || props.serialHint) && (
          <p className="text-xs text-amber-200/90">{stats.notice || props.serialHint}</p>
        )}
      </div>
    </header>
  )
}

function StatusBadge({ status }: { status: EngineStats['status'] }) {
  const styles = {
    simulating: { text: 'Simulating', dot: '#fbbf24' },
    connected: { text: 'Connected', dot: '#34d399' },
    disconnected: { text: 'Disconnected', dot: '#64748b' },
  }[status]
  return (
    <span className="inline-flex items-center gap-2 rounded-md border border-[#1f2633] bg-[#11151d] px-2.5 py-1.5 text-[11px] uppercase tracking-[0.14em] text-[#e7edf5]">
      <span className="live-dot relative flex h-2 w-2">
        {status !== 'disconnected' && (
          <span
            className="absolute inline-flex h-full w-full animate-ping rounded-full opacity-60"
            style={{ background: styles.dot }}
          />
        )}
        <span className="relative inline-flex h-2 w-2 rounded-full" style={{ background: styles.dot }} />
      </span>
      {styles.text}
    </span>
  )
}

function Meter({ label, value }: { label: string; value: string }) {
  return (
    <span className="inline-flex items-baseline gap-2 rounded-md border border-[#1f2633] bg-[#11151d] px-2.5 py-1.5">
      <span className="text-[10px] uppercase tracking-[0.14em] text-[#8b97a8]">{label}</span>
      <span className="font-mono text-xs tabular-nums text-[#e7edf5]">{value}</span>
    </span>
  )
}

function RssiMeter({ rssi, estimated }: { rssi: number | null; estimated: boolean }) {
  const value = rssi ?? -95
  const bars = value > -50 ? 4 : value > -65 ? 3 : value > -80 ? 2 : 1
  const color = bars >= 4 ? '#22d3ee' : bars === 3 ? '#34d399' : bars === 2 ? '#fbbf24' : '#f87171'
  return (
    <span className="inline-flex items-center gap-2 rounded-md border border-[#1f2633] bg-[#11151d] px-2.5 py-1.5">
      <span className="flex items-end gap-0.5" aria-hidden>
        {[1, 2, 3, 4].map((level) => (
          <span
            key={level}
            className="w-1 rounded-sm"
            style={{
              height: 4 + level * 2,
              background: level <= bars ? color : '#1f2633',
            }}
          />
        ))}
      </span>
      <span className="font-mono text-xs tabular-nums text-[#e7edf5]">
        {rssi === null ? '—' : `${rssi} dBm`}
      </span>
      <span className="text-[10px] uppercase tracking-[0.12em] text-[#8b97a8]">
        {estimated ? 'est' : 'rx'}
      </span>
    </span>
  )
}
