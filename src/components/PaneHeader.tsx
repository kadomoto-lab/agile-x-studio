import type { ReactNode } from 'react'

/** ペインの見出し行（波形・コンソールなど）。罫線 1 本で区切り、右側に補足を置く。 */
export function PaneHeader({
  title,
  children,
  compact,
  wrapActions,
}: {
  title: string
  children?: ReactNode
  compact?: boolean
  wrapActions?: boolean
}) {
  return (
    <div
      className={`flex shrink-0 items-center justify-between gap-3 border-b border-hairline bg-surface px-3 ${
        compact ? 'h-8' : wrapActions ? 'min-h-10 py-1.5' : 'h-10'
      }`}
    >
      <h2 className="shrink-0 text-[13px] font-semibold text-foreground">{title}</h2>
      {children && (
        <div className={`flex min-w-0 items-center gap-2 text-[11px] text-muted-light ${wrapActions ? 'flex-wrap justify-end' : ''}`}>
          {children}
        </div>
      )}
    </div>
  )
}
