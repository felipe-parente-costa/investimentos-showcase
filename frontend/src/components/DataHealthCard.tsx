import { useEffect, useState } from 'react'
import { getDataHealth, type DataHealth } from '../api/client'

// Substitui a faixa âmbar e a lista de avisos crus do Dashboard. O que pede
// ação aparece aberto e curto; o que é conhecido e aceito fica atrás de um
// clique, agrupado e explicado — em vez de nove linhas em inglês todo dia.
const REFRESH_MS = 5 * 60 * 1000

export default function DataHealthCard() {
  const [health, setHealth] = useState<DataHealth | null>(null)

  useEffect(() => {
    let cancelled = false
    const load = () =>
      getDataHealth()
        .then((data) => !cancelled && setHealth(data))
        .catch(() => !cancelled && setHealth(null))
    load()
    const timer = setInterval(load, REFRESH_MS)
    return () => {
      cancelled = true
      clearInterval(timer)
    }
  }, [])

  if (!health || health.issues.length === 0) return null
  const actions = health.issues.filter((issue) => issue.severity === 'warning')
  const known = health.issues.filter((issue) => issue.severity === 'info')
  const knownCount = known.reduce((sum, issue) => sum + issue.items.length, 0)

  return (
    <div className="space-y-2">
      {actions.map((issue) => (
        <div
          key={issue.key}
          className="rounded-xl border border-amber-900/60 bg-amber-950/20 px-4 py-2.5 text-sm"
        >
          <p className="font-medium text-amber-300">⚠ {issue.title}</p>
          <p className="mt-0.5 text-xs text-amber-200/80">
            {issue.key === 'quotes' || issue.key === 'no_fx'
              ? `${issue.explanation} ${issue.items.join(', ')}.`
              : issue.items.join(' ')}
          </p>
        </div>
      ))}
      {knownCount > 0 && (
        <details className="group rounded-xl border border-slate-800 bg-slate-900/60">
          <summary className="cursor-pointer list-none px-4 py-2 text-xs text-slate-400 [&::-webkit-details-marker]:hidden">
            {actions.length === 0 ? 'Dados em dia · ' : ''}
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
      )}
    </div>
  )
}
