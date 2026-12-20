import { Panel } from './Panel'

type VarianceCardProps = {
  variance: number
  threshold: number
  onThreshold: (value: number) => void
}

export function VarianceCard({ variance, threshold, onThreshold }: VarianceCardProps) {
  const meterMax = Math.max(threshold * 3, 0.001)
  const valuePct = Math.max(0, Math.min(100, (variance / meterMax) * 100))
  const above = variance >= threshold
  const ratio = threshold > 0 ? variance / threshold : 0
  const color = ratio < 0.7 ? '#34d399' : ratio < 1.15 ? '#fbbf24' : '#f87171'

  return (
    <Panel title="Motion variance">
      <div className="mb-3 flex items-end justify-between gap-3">
        <div>
          <div className="font-mono text-2xl tabular-nums text-[#e7edf5]">{variance.toFixed(2)}</div>
          <div className="text-[11px] text-[#8b97a8]">Mean subcarrier variance, 20 packets</div>
        </div>
        <span
          className={`rounded-md border px-2 py-1 text-[10px] uppercase tracking-[0.14em] ${
            above
              ? 'border-amber-300/40 bg-amber-300/10 text-amber-200'
              : 'border-emerald-300/30 bg-emerald-300/10 text-emerald-200'
          }`}
        >
          {above ? 'Above threshold' : 'Below threshold'}
        </span>
      </div>
      <div className="relative h-3 rounded-full bg-[#0a0c10]">
        <div className="h-full rounded-full" style={{ width: `${valuePct}%`, background: color }} />
        <div className="absolute top-[-3px] bottom-[-3px] w-px bg-white/90" style={{ left: '33.333%' }} />
      </div>
      <div className="mt-1 flex justify-between font-mono text-[10px] text-[#8b97a8]">
        <span>0</span>
        <span>threshold {threshold.toFixed(1)}</span>
        <span>{meterMax.toFixed(1)}</span>
      </div>
      <label className="mt-4 block text-xs text-[#8b97a8]">
        Threshold
        <input
          type="range"
          min={0.1}
          max={30}
          step={0.1}
          value={threshold}
          onChange={(event) => onThreshold(Number(event.target.value))}
          className="mt-2 w-full accent-cyan-300"
          aria-label="Motion variance threshold"
        />
      </label>
    </Panel>
  )
}
