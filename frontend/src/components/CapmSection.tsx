import { useEffect, useState } from 'react'
import { getCapm, type CapmResponse } from '../api/client'
import { formatSignedPercent, minus } from '../lib/format'
import type { Period } from '../lib/periods'
import Info from './Info'
import { Skeleton } from './Skeleton'

const coefFormatter = new Intl.NumberFormat('pt-BR', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
})

function alphaColor(value: number | null): string {
  if (value == null || value === 0) return 'text-slate-200'
  return value > 0 ? 'text-green-400' : 'text-red-400'
}

interface Props {
  // Ordered CAPM segment keys to display (e.g. br_total, br_stock, br_fii).
  segmentKeys: string[]
  period: Period
}

export default function CapmSection({ segmentKeys, period }: Props) {
  const [data, setData] = useState<CapmResponse | null>(null)
  const [error, setError] = useState(false)

  useEffect(() => {
    let cancelled = false
    getCapm(period)
      .then((result) => {
        if (!cancelled) {
          setData(result)
          setError(false)
        }
      })
      .catch(() => {
        if (!cancelled) setError(true)
      })
    return () => {
      cancelled = true
    }
  }, [period])

  const cards = (data?.segments ?? [])
    .filter((s) => segmentKeys.includes(s.key))
    .sort((a, b) => segmentKeys.indexOf(a.key) - segmentKeys.indexOf(b.key))

  const notes = cards.flatMap((metric) =>
    [metric.note, ...metric.warnings]
      .filter((text): text is string => Boolean(text))
      .map((text) => `${metric.label}: ${text}`),
  )

  return (
    <div className="rounded-xl border border-slate-800 bg-slate-900 p-4 sm:p-6">
      <p className="text-section">Beta, alfa e correlação (CAPM)</p>
      <p className="mt-1 text-xs text-slate-500">
        Beta: quanto a carteira se move quando o índice anda 1. Alfa: o que rendeu além do que
        esse beta explica. Correlação: o quanto os dois andam juntos.
      </p>

      {error && (
        <p className="mt-4 text-sm text-slate-500">Não foi possível carregar as métricas CAPM.</p>
      )}
      {!error && data === null && (
        <div className="mt-4 space-y-3">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-8 w-full" />
          ))}
        </div>
      )}
      {!error && data !== null && (
        <>
          <div className="mt-4 overflow-x-auto">
            <table className="w-full min-w-[560px] text-sm">
              <thead>
                <tr className="border-b border-slate-800 text-left text-xs text-slate-500">
                  <th className="py-2 pr-3 font-normal">Carteira</th>
                  <th className="py-2 pr-3 text-right font-normal">
                Beta
                <Info term="beta" />
              </th>
                  <th className="py-2 pr-3 text-right font-normal">
                Alfa ao ano
                <Info term="alfa" />
              </th>
                  <th className="py-2 pr-3 text-right font-normal">
                Correlação
                <Info term="correlacao" />
              </th>
                  {/* Beta sem índice, taxa livre de risco e amostra engana. */}
                  <th className="py-2 pl-3 font-normal">Medido contra</th>
                </tr>
              </thead>
              <tbody>
                {cards.map((metric) => (
                  <tr key={metric.key} className="border-b border-slate-800/60 last:border-0">
                    <td className="py-2.5 pr-3 text-slate-200">{metric.label}</td>
                    <td className="py-2.5 pr-3 text-right tabular-nums">
                      {metric.beta != null ? minus(coefFormatter.format(metric.beta)) : '—'}
                    </td>
                    <td
                      className={`py-2.5 pr-3 text-right tabular-nums ${alphaColor(metric.alpha_annual_pct)}`}
                    >
                      {metric.alpha_annual_pct != null
                        ? formatSignedPercent(metric.alpha_annual_pct / 100)
                        : '—'}
                    </td>
                    <td className="py-2.5 pr-3 text-right tabular-nums">
                      {metric.correlation != null
                        ? minus(coefFormatter.format(metric.correlation))
                        : '—'}
                    </td>
                    <td className="py-2.5 pl-3 text-xs text-slate-400">
                      {metric.benchmark_label}, acima de {metric.risk_free_label} · {metric.period_label}{' '}
                      · {metric.observations} retornos
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {notes.length > 0 && (
            <ul className="mt-3 list-inside list-disc space-y-0.5 text-xs text-slate-400">
              {notes.map((note) => (
                <li key={note}>{note}</li>
              ))}
            </ul>
          )}
        </>
      )}
    </div>
  )
}
