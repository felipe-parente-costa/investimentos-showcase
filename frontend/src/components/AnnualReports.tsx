import { useEffect, useState, type ReactNode } from 'react'
import { getAnnualReports, type AnnualReport, type AnnualReportsResponse } from '../api/client'
import { shade } from '../lib/colors'
import { formatSignedPercent, minus } from '../lib/format'
import { valuesHidden } from '../lib/privacy'
import Info from './Info'
import MonthGrid, { type MonthCell } from './MonthGrid'
import { SkeletonRows } from './Skeleton'

// Mês de 8% para cima ou para baixo já leva o fundo mais forte.
const STRONG_MONTH = 0.08

function monthCell(value: string | null): MonthCell | null {
  if (value == null) return null
  const change = Number(value)
  const color = change < 0 ? 'var(--color-red-400)' : 'var(--color-green-400)'
  return {
    text: formatSignedPercent(change),
    background: shade(color, Math.abs(change) / STRONG_MONTH),
  }
}

// Rentabilidade é ganho ou perda: aqui verde e vermelho estão no seu papel.
function tone(value: number | null): string {
  if (value == null) return 'text-slate-500'
  if (value > 0) return 'text-green-400'
  if (value < 0) return 'text-red-400'
  return 'text-slate-300'
}

function pct(value: string | null): string {
  return value == null ? '—' : formatSignedPercent(Number(value))
}

const whole = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 0 })
const signedWhole = new Intl.NumberFormat('pt-BR', {
  maximumFractionDigits: 0,
  signDisplay: 'exceptZero',
})

function reais(value: string, signed = false): string {
  if (valuesHidden()) return '••••'
  return minus((signed ? signedWhole : whole).format(Number(value)))
}

interface MoneyColumn {
  label: string
  cell: (report: AnnualReport) => ReactNode
}

const MONEY: MoneyColumn[] = [
  { label: 'Patrimônio no fim', cell: (r) => reais(r.end_value_brl) },
  { label: 'Aportes líquidos', cell: (r) => reais(r.net_contributions_brl) },
  {
    label: 'Ganho',
    cell: (r) => <span className={tone(Number(r.gain_brl))}>{reais(r.gain_brl, true)}</span>,
  },
  { label: 'Proventos', cell: (r) => reais(r.income_brl) },
]

const RATES: MoneyColumn[] = [
  {
    label: 'Seu dinheiro (TIR)',
    cell: (r) => (
      <span className={tone(r.irr_pct != null ? Number(r.irr_pct) : null)}>{pct(r.irr_pct)}</span>
    ),
  },
  {
    label: 'Rentabilidade acima do IPCA',
    cell: (r) => (
      <span className={tone(r.real_twr_pct != null ? Number(r.real_twr_pct) : null)}>
        {pct(r.real_twr_pct)}
      </span>
    ),
  },
]

function YearTable({
  title,
  years,
  columns,
}: {
  title: string
  years: AnnualReport[]
  columns: MoneyColumn[]
}) {
  return (
    <div className="rounded-xl border border-slate-800 bg-slate-900 p-4 sm:p-6">
      <p className="text-section">{title}</p>
      <table className="mt-3 w-full text-xs tabular-nums sm:text-sm">
        <thead>
          <tr className="border-b border-slate-800 text-xs text-slate-400">
            <th className="py-2 text-left align-bottom font-normal">Ano</th>
            {columns.map((column) => (
              <th key={column.label} className="py-2 pl-3 text-right align-bottom font-normal">
                {column.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {years.map((report) => (
            <tr key={report.year} className="border-b border-slate-800/60 last:border-b-0">
              <th scope="row" className="py-2 text-left font-medium">
                {report.year}
                {report.partial && <span className="ml-0.5 text-xs text-slate-500">*</span>}
              </th>
              {columns.map((column) => (
                <td key={column.label} className="whitespace-nowrap py-2 pl-3 text-right">
                  {column.cell(report)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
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
      <div className="rounded-xl border border-red-900 bg-alarm p-4 text-sm text-red-300">
        Não foi possível carregar os relatórios anuais.
      </div>
    )
  }
  if (!data) return <SkeletonRows />
  if (data.years.length === 0) {
    return <p className="text-sm text-slate-400">Sem lançamentos ainda.</p>
  }

  const years = [...data.years].sort((x, y) => y.year - x.year)
  const rows = years.map((report) => ({
    year: report.year,
    partial: report.partial,
    months: report.months.map(monthCell),
    extras: [
      <span className={tone(Number(report.twr_pct))}>{pct(report.twr_pct)}</span>,
      pct(report.cdi_pct),
      pct(report.ibov_pct),
      pct(report.ipca_pct),
    ],
  }))

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-slate-800 bg-slate-900 pb-4">
        <p className="px-4 pt-4 text-section sm:px-6">
          Rentabilidade mês a mês
          <Info term="twr" />
        </p>
        <MonthGrid rows={rows} heads={['Ano', 'CDI', 'IBOV', 'IPCA']} />
      </div>
      <div className="grid gap-4 lg:grid-cols-[3fr_2fr]">
        <YearTable title="Dinheiro, em reais" years={years} columns={MONEY} />
        <YearTable title="Taxas no ano" years={years} columns={RATES} />
      </div>
      <p className="text-caption text-slate-500">
        * Ano incompleto: o primeiro começa na primeira compra e o atual vai até o último
        fechamento. No mês corrente o IPCA repete o último divulgado. Aportes líquidos são compras
        menos vendas e proventos sacados.
      </p>
    </div>
  )
}
