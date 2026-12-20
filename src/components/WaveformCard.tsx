import type { RefObject } from 'react'
import { Panel } from './Panel'

type WaveformCardProps = {
  canvasRef: RefObject<HTMLCanvasElement | null>
  showRaw: boolean
  onToggleRaw: (value: boolean) => void
}

export function WaveformCard({ canvasRef, showRaw, onToggleRaw }: WaveformCardProps) {
  return (
    <Panel
      title="Subcarrier amplitude"
      aside={
        <label className="flex items-center gap-2 text-xs text-[#c5d0dc]">
          <input
            type="checkbox"
            checked={showRaw}
            onChange={(event) => onToggleRaw(event.target.checked)}
            className="accent-cyan-300"
          />
          Raw amplitude
        </label>
      }
      bodyClassName="px-3 pb-3 pt-2"
    >
      <div className="mb-2 flex flex-wrap items-center gap-3 text-[11px] text-[#8b97a8]">
        <span className="inline-flex items-center gap-1.5">
          <span className="h-0.5 w-4 rounded bg-cyan-300" />
          Mean filtered
        </span>
        {showRaw && (
          <span className="inline-flex items-center gap-1.5">
            <span className="h-0.5 w-4 rounded bg-amber-300/80" />
            Raw mean
          </span>
        )}
        <span>Spatial mean of active subcarriers, last 100 packets</span>
      </div>
      <div className="h-[150px] sm:h-[180px]">
        <canvas ref={canvasRef} role="img" aria-label="Scrolling mean subcarrier amplitude" />
      </div>
    </Panel>
  )
}
