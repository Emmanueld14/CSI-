import { useEffect, useRef } from 'react'
import type { LogEntry } from '../types'
import { formatNairobiClock } from '../lib/time'
import { Panel } from './Panel'

export function ActivityLog({ entries }: { entries: LogEntry[] }) {
  const scrollerRef = useRef<HTMLDivElement>(null)
  const stickRef = useRef(true)

  useEffect(() => {
    if (!stickRef.current) return
    const el = scrollerRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [entries])

  return (
    <Panel
      title="Activity log"
      aside={<span className="text-[11px] text-[#8b97a8]">Africa/Nairobi · EAT (UTC+3)</span>}
      bodyClassName="p-0"
    >
      <div
        ref={scrollerRef}
        onScroll={() => {
          const el = scrollerRef.current
          if (!el) return
          stickRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 32
        }}
        className="h-52 overflow-y-auto px-4 py-2"
      >
        {entries.length === 0 ? (
          <p className="py-8 text-center text-sm text-[#8b97a8]">
            No transitions yet. State changes will appear here.
          </p>
        ) : (
          <ol className="space-y-1">
            {entries.map((entry) => (
              <li key={entry.id} className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 font-mono text-xs">
                <time className="text-[#8b97a8]" dateTime={new Date(entry.wall).toISOString()}>
                  {formatNairobiClock(entry.wall)}
                </time>
                <span className="text-[#e7edf5]">
                  {entry.from} → {entry.to}
                </span>
                <span className="text-cyan-200/80">{Math.round(entry.confidence * 100)}%</span>
              </li>
            ))}
          </ol>
        )}
      </div>
    </Panel>
  )
}
