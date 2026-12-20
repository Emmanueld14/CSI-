import type { ReactNode } from 'react'

type PanelProps = {
  title: string
  aside?: ReactNode
  children: ReactNode
  className?: string
  bodyClassName?: string
}

export function Panel({ title, aside, children, className = '', bodyClassName = 'p-4' }: PanelProps) {
  return (
    <section className={`rounded-xl border border-[#1f2633] bg-[#11151d] ${className}`}>
      <header className="flex items-center justify-between gap-3 border-b border-[#1f2633] px-4 py-3">
        <h2 className="text-[11px] font-medium uppercase tracking-[0.16em] text-[#8b97a8]">{title}</h2>
        {aside}
      </header>
      <div className={bodyClassName}>{children}</div>
    </section>
  )
}
