import type { ReactNode } from 'react'
import type { TermKey } from '../lib/glossary'
import Info from './Info'

// Indicadores dentro de um cartão: separados por uma linha fina em cima de
// cada um, nunca por outra caixa.
export function StatGrid({ children }: { children: ReactNode }) {
  return (
    <div className="grid grid-cols-2 gap-x-6 gap-y-4 sm:grid-cols-3 lg:grid-cols-4">{children}</div>
  )
}

export function Stat({
  label,
  children,
  hint,
  info,
}: {
  label: string
  children: ReactNode
  hint?: string
  info?: TermKey
}) {
  return (
    <div className="border-t border-slate-800 pt-2.5">
      <p className="text-xs text-slate-400">
        {label}
        {info && <Info term={info} />}
      </p>
      <p className="mt-0.5 text-lg font-semibold tabular-nums">{children}</p>
      {hint && <p className="mt-0.5 text-xs text-slate-500">{hint}</p>}
    </div>
  )
}
