import { Download, Square, Trash2 } from 'lucide-react'
import { RECORD_LABELS, type RecordLabel } from '../types'
import { Panel } from './Panel'

type RecorderCardProps = {
  label: RecordLabel
  custom: string
  recording: boolean
  total: number
  counts: Record<string, number>
  onLabel: (label: RecordLabel) => void
  onCustom: (value: string) => void
  onToggle: () => void
  onExport: () => void
  onClear: () => void
}

export function RecorderCard(props: RecorderCardProps) {
  const known = ['Empty', 'Walking', 'Waving', 'Sitting']
  const extras = Object.keys(props.counts).filter((name) => !known.includes(name))
  const pills = [...known, ...extras]

  return (
    <Panel title="Data collection">
      <div className="flex flex-wrap gap-1.5">
        {RECORD_LABELS.map((item) => {
          const active = props.label === item
          return (
            <button
              key={item}
              type="button"
              aria-pressed={active}
              onClick={() => props.onLabel(item)}
              className={`rounded-md border px-2.5 py-1.5 text-xs ${
                active
                  ? 'border-amber-300/40 bg-amber-300/10 text-amber-100'
                  : 'border-[#1f2633] text-[#c5d0dc] hover:border-[#314056]'
              }`}
            >
              {item}
            </button>
          )
        })}
      </div>
      {props.label === 'Custom' && (
        <input
          value={props.custom}
          onChange={(event) => props.onCustom(event.target.value.slice(0, 40))}
          placeholder="Custom label"
          className="mt-2 h-9 w-full rounded-md border border-[#1f2633] bg-[#0a0c10] px-2 text-sm text-[#e7edf5] outline-none focus:border-amber-300/50"
          aria-label="Custom recording label"
        />
      )}
      <div className="mt-3 flex flex-wrap gap-2">
        <button
          type="button"
          onClick={props.onToggle}
          className={`inline-flex h-9 items-center gap-2 rounded-md border px-3 text-xs ${
            props.recording
              ? 'border-red-400/40 bg-red-400/10 text-red-200'
              : 'border-emerald-400/30 bg-emerald-400/10 text-emerald-200'
          }`}
        >
          {props.recording ? <Square size={13} fill="currentColor" /> : <span className="h-2 w-2 rounded-full bg-red-400" />}
          {props.recording ? 'Stop recording' : 'Start recording'}
        </button>
        <button
          type="button"
          onClick={props.onExport}
          disabled={props.total === 0}
          className="inline-flex h-9 items-center gap-1.5 rounded-md border border-[#1f2633] px-3 text-xs text-[#e7edf5] disabled:opacity-40"
        >
          <Download size={13} />
          Export CSV
        </button>
        <button
          type="button"
          onClick={props.onClear}
          disabled={props.total === 0}
          className="inline-flex h-9 items-center gap-1.5 rounded-md border border-[#1f2633] px-3 text-xs text-[#8b97a8] disabled:opacity-40"
        >
          <Trash2 size={13} />
          Clear
        </button>
      </div>
      <div className="mt-3 flex flex-wrap gap-1.5">
        {pills.map((name) => (
          <span
            key={name}
            className="rounded-md border border-[#1f2633] bg-[#0a0c10] px-2 py-1 font-mono text-[11px] text-[#c5d0dc]"
          >
            {name} {props.counts[name] ?? 0}
          </span>
        ))}
      </div>
      <p className="mt-2 text-[11px] text-[#8b97a8]">{props.total.toLocaleString()} labeled frames</p>
    </Panel>
  )
}
