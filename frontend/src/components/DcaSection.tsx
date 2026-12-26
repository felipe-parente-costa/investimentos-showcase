import { useEffect, useState } from 'react'
import { getDca, type Dca, type DcaRow } from '../api/client'
import { formatDate, formatPercent, formatSignedPercent } from '../lib/format'
import Info from './Info'
import PlanningNotes from './PlanningNotes'
import { SkeletonRows } from './Skeleton'

// Perto de meio a meio não há lado: 5 pontos em volta de 50%.
const TIE = 0.05

function verdict(rows: DcaRow[]): string | null {
  const row = rows.find((r) => r.key === 'meta' && r.installments === 6)
  if (!row) return null
  const share = formatPercent(row.lump_sum_win_share)
  if (Math.abs(row.lump_sum_win_share - 0.5) <= TIE) {
    return `Na carteira na meta, investir de uma vez ou em 6 parcelas deu quase no mesmo: de uma vez ganhou em ${share} dos dias.`
  }
  return row.lump_sum_win_share > 0.5
    ? `Na carteira na meta, investir de uma vez ganhou de 6 parcelas em ${share} dos dias.`
    : `Na carteira na meta, dividir em 6 parcelas ganhou na maioria: investir de uma vez só terminou na frente em ${share} dos dias, com o CDI rendendo alto enquanto o dinheiro esperava.`
}

export default function DcaSection() {
  const [data, setData] = useState<Dca | null>(null)
  const [error, setError] = useState(false)

  useEffect(() => {
    let cancelled = false
    getDca()
      .then((result) => !cancelled && setData(result))
      .catch(() => !cancelled && setError(true))
    return () => {
      cancelled = true
    }
  }, [])

  const counts = [...new Set((data?.rows ?? []).map((row) => row.installments))].sort((a, b) => a - b)
  const classes = [...new Map((data?.rows ?? []).map((row) => [row.key, row.label])).entries()]
  // A carteira primeiro, as classes depois.
  classes.sort(([a], [b]) => Number(b === 'meta') - Number(a === 'meta'))
  const start = data?.rows.find((row) => row.key === 'meta')?.first_start

  return (
    <section className="rounded-xl border border-slate-800 bg-slate-900 p-4 sm:p-6">
      <p className="text-section">
        De uma vez ou em parcelas
        <Info term="deUmaVez" />
      </p>
      {error && <p className="mt-2 text-sm text-red-300">Não foi possível calcular.</p>}
      {!data && !error && <SkeletonRows />}
      {data && data.rows.length > 0 && (
        <>
          <p className="mt-1 max-w-3xl text-sm text-slate-300">{verdict(data.rows)}</p>
          <div className="mt-4 overflow-x-auto">
            <table className="w-full text-sm tabular-nums">
              <thead>
                <tr className="border-b border-slate-800 text-right text-xs text-slate-400">
                  <th className="py-2 pr-3 text-left font-normal">De uma vez ganhou de…</th>
                  {counts.map((count) => (
                    <th key={count} className="px-3 py-2 font-normal last:pr-0">
                      {count} parcelas
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {classes.map(([key, label]) => (
                  <tr key={key} className="border-b border-slate-800/60 text-right last:border-b-0">
                    <td className={`py-2 pr-3 text-left ${key === 'meta' ? 'font-medium' : 'text-slate-300'}`}>
                      {label}
                    </td>
                    {counts.map((count) => {
                      const row = data.rows.find((r) => r.key === key && r.installments === count)
                      return (
                        <td key={count} className="px-3 py-2 last:pr-0">
                          {row ? (
                            <>
                              {formatPercent(row.lump_sum_win_share)}
                              <span className="block text-xs text-slate-500">
                                {formatSignedPercent(row.median_advantage_pct)}
                              </span>
                            </>
                          ) : (
                            '—'
                          )}
                        </td>
                      )
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mt-3 max-w-3xl text-xs text-slate-500">
            Em cima, em quantos dos dias de início investir tudo terminou na frente; embaixo, a
            diferença típica no dinheiro final. O que espera a vez rende CDI.
            {start && ` A carteira na meta tem histórico desde ${formatDate(start)}`}, e dias vizinhos
            contam quase a mesma história: são poucos períodos independentes.
          </p>
        </>
      )}
      {data && <PlanningNotes warnings={data.warnings} />}
    </section>
  )
}
