import type { RefObject } from 'react'
import { Panel } from './Panel'
import type { EngineStats } from '../types'

export function HeatmapCard({
  canvasRef,
  stats,
}: {
  canvasRef: RefObject<HTMLCanvasElement | null>
  stats: EngineStats
}) {
  const bins =
    stats.subcarriers > 0
      ? `${stats.subcarriers} bins · ${stats.activeSubcarriers} active`
      : 'Waiting for a frame'
  return (
    <Panel
      title="CSI heatmap"
      aside={<span className="font-mono text-[11px] text-[#8b97a8]">{bins}</span>}
      bodyClassName="px-3 pb-3 pt-2"
    >
      <div className="mb-2 flex flex-wrap items-center gap-3 text-[11px] text-[#8b97a8]">
        <span
          className="h-2 w-28 rounded-full"
          style={{
            background: 'linear-gradient(90deg, #0c1224 0%, #0c4a6e 28%, #22d3ee 52%, #facc15 76%, #ef4444 100%)',
          }}
          aria-hidden
        />
        <span>Dark blue is calm. Cyan, yellow, and red are motion.</span>
        <span className="font-mono">{stats.sessionPackets.toLocaleString()} pkts</span>
      </div>
      <div className="h-[220px] sm:h-[280px] lg:h-[320px]">
        <canvas ref={canvasRef} role="img" aria-label="CSI motion heatmap over time and subcarrier" />
      </div>
    </Panel>
  )
}
