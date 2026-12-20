import { Box, Footprints, Hand, PersonStanding, ScanLine, Wind } from 'lucide-react'
import { ACTIONS, ACTION_COLOR, ACTION_LABEL, ACTION_SHORT, type Action } from '../types'
import type { EngineStats } from '../types'
import { Panel } from './Panel'

const ICONS: Record<Action, typeof Wind> = {
  empty: Box,
  breathing: Wind,
  waving: Hand,
  walking: Footprints,
  sitting: PersonStanding,
}

export function ActionCard({ stats }: { stats: EngineStats }) {
  const Icon = stats.ready ? ICONS[stats.action] : ScanLine
  const color = stats.ready ? ACTION_COLOR[stats.action] : '#8b97a8'
  const percent = stats.ready ? `${Math.round(stats.confidence * 100)}%` : '—'
  const note =
    stats.unmappedRemote
      ? 'Backend label · bars use the local heuristic'
      : stats.source === 'backend'
        ? 'Backend label'
        : 'Local heuristic · last 20 packets'

  return (
    <Panel title="Action">
      <div className="flex items-center gap-3">
        <div
          className="grid h-14 w-14 shrink-0 place-items-center rounded-xl border"
          style={{ color, borderColor: `${color}55`, background: `${color}18` }}
        >
          <Icon size={26} />
        </div>
        <div className="min-w-0">
          <div className="text-[11px] uppercase tracking-[0.16em] text-[#8b97a8]">Current state</div>
          <div className="truncate font-mono text-2xl font-medium tracking-wide text-[#e7edf5]" aria-live="polite">
            {stats.ready ? stats.actionText : 'ACQUIRING'}
            <span className="text-[#8b97a8]"> — </span>
            {percent}
          </div>
          <div className="text-xs text-[#8b97a8]">{stats.ready ? note : 'Collecting 20 packets'}</div>
        </div>
      </div>
      <ul className="mt-4 space-y-2.5">
        {ACTIONS.map((action) => {
          const score = stats.ready ? stats.scores[action] : 0
          const width = `${Math.max(0, Math.min(100, score * 100))}%`
          const winner = stats.ready && ACTION_SHORT[action] === stats.actionText
          return (
            <li key={action}>
              <div className="mb-1 flex items-center justify-between text-xs">
                <span className={winner ? 'text-[#e7edf5]' : 'text-[#8b97a8]'}>{ACTION_LABEL[action]}</span>
                <span className="font-mono tabular-nums text-[#c5d0dc]">{Math.round(score * 100)}%</span>
              </div>
              <div className="h-1.5 overflow-hidden rounded-full bg-[#0a0c10]">
                <div
                  className="h-full rounded-full transition-[width] duration-200"
                  style={{ width, background: ACTION_COLOR[action], opacity: winner ? 1 : 0.75 }}
                />
              </div>
            </li>
          )
        })}
      </ul>
    </Panel>
  )
}
