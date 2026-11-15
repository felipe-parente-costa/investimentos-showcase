import { useEffect, useState } from 'react'
import { getAnnualReports, type AnnualReport, type AnnualReportsResponse } from '../api/client'
import { formatDate, formatMoney, formatSignedPercent } from '../lib/format'
import { SkeletonRows } from './Skeleton'

const MONTHS = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez']

// Rentabilidade é ganho ou perda: aqui verde e vermelho estão no seu papel.
function tone(value: number | null): string {
  if (value == null) return 'text-slate-600'
  if (value > 0) return 'text-green-400'
  if (value < 0) return 'text-red-400'
  return 'text-slate-300'
}

function pct(value: string | null): string {
  return value == null ? '—' : formatSignedPercent(Number(value))
}

function Metric({ label, value, sub, className = '' }: { label: string; value: string; sub?: string; className?: string }) {
  return (
    <div>
      <p className="text-caption text-slate-400">{label}</p>
      <p className={`mt-0.5 font-semibold tabular-nums ${className}`}>{value}</p>
      {sub && <p className="text-caption text-slate-500">{sub}</p>}
    </div>
  )
}

function YearCard({ report }: { report: AnnualReport }) {
  const twr = Number(report.twr_pct)
  const gain = Number(report.gain_brl)
  return (
    <div className="rounded-xl border border-slate-800 bg-slate-900 p-4 sm:p-6">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="font-display text-xl font-semibold">{report.year}</p>
        <p className="text-caption text-slate-500">
          {report.partial
            ? `parcial: ${formatDate(report.start)} a ${formatDate(report.end)}`
            : 'ano completo'}
        </p>
      </div>
      <div className="mt-4 grid grid-cols-2 gap-4 sm:grid-cols-4">
        <Metric
          label="Patrimônio"
          value={formatMoney(report.end_value_brl)}
          sub={`início ${formatMoney(report.start_value_brl)}`}
        />
        <Metric label="Aportes líquidos" value={formatMoney(report.net_contributions_brl)} sub="compras − vendas − proventos sacados" />
        <Metric
          label="Ganho"
          value={`${gain > 0 ? '+' : ''}${formatMoney(report.gain_brl)}`}
          className={tone(gain)}
          sub={`proventos ${formatMoney(report.income_brl)}`}
        />
        <Metric
          label="Rentabilidade (TWR)"
          value={formatSignedPercent(twr)}
          className={tone(twr)}
          sub={`CDI ${pct(report.cdi_pct)} · IBOV ${pct(report.ibov_pct)}${
            report.irr_pct != null ? ` · TIR ${pct(report.irr_pct)}` : ''
          }`}
        />
      </div>
    </div>
  )
}

export default function AnnualReports() {
  const [data, setData] = useState<AnnualReportsResponse | null>(null)
  const [error, setError] = useState(false)

  useEffect(() => {
    let cancelled = false
    getAnnualReports()
      .then((response) => !cancelled && setData(response))
      .catch(() => !cancelled && setError(true))
    return () => {
      cancelled = true
    }
  }, [])

  if (error) {
    return (
      <div className="rounded-xl border border-red-900 bg-red-950/40 p-4 text-sm text-red-300">
        Não foi possível carregar os relatórios anuais.
      </div>
    )
  }
  if (!data) return <SkeletonRows />
  if (data.years.length === 0) {
    return <p className="text-sm text-slate-400">Sem lançamentos ainda.</p>
  }

  return (
    <div className="space-y-6">
      <div className="overflow-x-auto rounded-xl border border-slate-800 bg-slate-900">
        <p className="px-4 pt-4 text-section sm:px-6">Rentabilidade mês a mês</p>
        <table className="mt-2 w-full text-sm">
          <thead>
            <tr className="border-b border-slate-800 text-caption text-slate-400">
              <th className="px-3 py-2 text-left font-normal sm:pl-6">Ano</th>
              {MONTHS.map((month) => (
                <th key={month} className="px-2 py-2 text-right font-normal">
                  {month}
                </th>
              ))}
              <th className="px-3 py-2 text-right font-semibold text-slate-300">Ano</th>
              <th className="px-3 py-2 text-right font-normal">CDI</th>
              <th className="px-3 py-2 text-right font-normal sm:pr-6">IBOV</th>
            </tr>
          </thead>
          <tbody>
            {data.years.map((report) => (
              <tr key={report.year} className="border-b border-slate-800/60 last:border-b-0">
                <td className="px-3 py-2 font-medium sm:pl-6">
                  {report.year}
                  {report.partial && <span className="ml-1 text-caption text-slate-500">*</span>}
                </td>
                {report.months.map((month, index) => (
                  <td
                    key={index}
                    className={`px-2 py-2 text-right tabular-nums ${tone(month == null ? null : Number(month))}`}
                  >
                    {month == null ? '' : formatSignedPercent(Number(month))}
                  </td>
                ))}
                <td className={`px-3 py-2 text-right font-semibold tabular-nums ${tone(Number(report.twr_pct))}`}>
                  {pct(report.twr_pct)}
                </td>
                <td className="px-3 py-2 text-right tabular-nums text-slate-400">{pct(report.cdi_pct)}</td>
                <td className="px-3 py-2 text-right tabular-nums text-slate-400 sm:pr-6">
                  {pct(report.ibov_pct)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="px-4 py-3 text-caption text-slate-500 sm:px-6">
          Rentabilidade ponderada pelo tempo (TWR), a mesma dos gráficos, comparável com CDI e
          IBOV nos mesmos dias. * ano parcial: o primeiro começa na primeira compra e o atual vai
          até o último fechamento de cada ativo (sem as cotações ao vivo do topo do Dashboard).
          Calculado na hora a partir dos lançamentos — uma correção feita hoje já aparece em
          todos os anos.
        </p>
      </div>

      {data.years.map((report) => (
        <YearCard key={report.year} report={report} />
      ))}
    </div>
  )
}
