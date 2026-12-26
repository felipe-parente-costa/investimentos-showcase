import type { ReactNode } from 'react'

// Uma linha de tabela na tela estreita: o que é e quanto em cima, o resto
// embaixo, sem rolagem lateral.
export default function TwoLines({
  title,
  value,
  left,
  right,
}: {
  title: ReactNode
  value: string
  left: string
  right: string
}) {
  return (
    <li className="px-4 py-2.5">
      <div className="flex items-baseline justify-between gap-3">
        <span>{title}</span>
        <span className="font-medium tabular-nums">{value}</span>
      </div>
      <div className="mt-0.5 flex items-baseline justify-between gap-3 text-xs tabular-nums text-slate-500">
        <span>{left}</span>
        <span className="shrink-0">{right}</span>
      </div>
    </li>
  )
}
