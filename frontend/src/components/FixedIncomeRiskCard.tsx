import type { FixedIncomeRisk } from '../api/client'
import { formatTwoDecimals, formatMoney, formatPercent, prettifyInstitution } from '../lib/format'
import { WEB_COPY } from '../lib/webCopy'

export default function FixedIncomeRiskCard({
  data,
}: {
  data: FixedIncomeRisk | null | undefined
}) {
  if (data === undefined) return null // no fixed-income position at all
  return (
    <div className="rounded-xl border border-slate-800 bg-slate-900 p-6">
      <p className="text-section">Renda fixa — risco de concentração</p>
      <p className="mb-4 text-xs text-slate-500">
        Marcada a custo (exceto Tesouro): sem volatilidade ou VaR de mercado. O risco aqui é
        de indexador (juros) e de emissor (crédito/contraparte), não de preço.
      </p>
      {data === null && <p className="text-sm text-slate-500">Carregando…</p>}
      {data !== null && (
        <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
          <div>
            <p className="mb-2 text-xs font-medium uppercase tracking-wide text-slate-500">
              Por indexador
            </p>
            <ul className=" space-y-1.5 text-sm">
              {data.by_indexer.map((slice) => (
                <li key={slice.key} className="flex items-center justify-between gap-3">
                  <span className="text-slate-300">
                    {slice.label}
                  </span>
                  <span className="tabular-nums text-slate-400">
                    {formatMoney(slice.value_brl)}{' '}
                    <span className="text-slate-500">({formatPercent(slice.weight_pct)})</span>
                  </span>
                </li>
              ))}
            </ul>
          </div>

          {!WEB_COPY && (
            <div>
              <p className="mb-2 flex items-center justify-between text-xs font-medium uppercase tracking-wide text-slate-500">
                <span>Por instituição</span>
                {data.hhi_institution != null && (
                  <span className="normal-case text-slate-500">
                    HHI {formatTwoDecimals(data.hhi_institution)}
                  </span>
                )}
              </p>
              <ul className="space-y-1.5 text-sm">
                {data.by_institution.map((slice) => (
                  <li key={slice.label} className="flex items-center justify-between gap-3">
                    <span className="text-slate-300">
                      {prettifyInstitution(slice.label)}
                    </span>
                    <span className="tabular-nums text-slate-400">
                      {formatMoney(slice.value_brl)}{' '}
                      <span className="text-slate-500">({formatPercent(slice.weight_pct)})</span>
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
      <p className="mt-4 text-xs text-slate-500">
        Total em renda fixa: {data ? formatMoney(data.total_brl) : '—'}
      </p>
    </div>
  )
}
