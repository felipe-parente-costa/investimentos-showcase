import type { DataHealth } from '../api/client'

// O que pede ação fica no topo da Visão geral, aberto e curto; o que é
// conhecido e aceito vai para o pé da página, atrás de um clique.
export function DataWarnings({ health }: { health: DataHealth | null }) {
  const actions = (health?.issues ?? []).filter((issue) => issue.severity === 'warning')
  if (actions.length === 0) return null
  return (
    <div className="space-y-2">
      {actions.map((issue) => (
        <div
          key={issue.key}
          className="rounded-xl border border-amber-900/60 bg-notice px-4 py-2.5 text-sm"
        >
          <p className="font-medium text-amber-300">⚠ {issue.title}</p>
          <p className="mt-0.5 text-xs text-amber-200/80">
            {issue.key === 'quotes' || issue.key === 'no_fx'
              ? `${issue.explanation} ${issue.items.join(', ')}.`
              : issue.items.join(' ')}
          </p>
        </div>
      ))}
    </div>
  )
}

export function KnownDataNotes({ health }: { health: DataHealth | null }) {
  const known = (health?.issues ?? []).filter((issue) => issue.severity === 'info')
  const knownCount = known.reduce((sum, issue) => sum + issue.items.length, 0)
  if (knownCount === 0) return null
  return (
      <details className="group rounded-xl border border-slate-800 bg-slate-900/60">
        <summary className="cursor-pointer list-none px-4 py-2 text-xs text-slate-400 [&::-webkit-details-marker]:hidden">
          {knownCount} {knownCount === 1 ? 'observação conhecida' : 'observações conhecidas'}{' '}
          <span className="text-slate-500 group-open:hidden">— ver</span>
          <span className="hidden text-slate-500 group-open:inline">— ocultar</span>
        </summary>
        <div className="space-y-3 px-4 pb-3">
          {known.map((issue) => (
            <div key={issue.key}>
              <p className="text-xs font-medium text-slate-300">
                {issue.title} <span className="font-normal text-slate-500">· {issue.explanation}</span>
              </p>
              <ul className="mt-1 list-inside list-disc space-y-0.5 text-xs text-slate-400">
                {issue.items.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </details>
  )
}
