import type { ReactNode } from 'react'
import type { PortfolioResponse, ReturnWindow } from '../api/client'
import { formatMoney, formatSignedPercent } from '../lib/format'
import type { TermKey } from '../lib/glossary'
import Info from './Info'

const monthFormatter = new Intl.DateTimeFormat('pt-BR', { month: 'long', year: 'numeric' })

function changeColor(value: number | null | undefined): string {
  if (value == null || value === 0) return 'text-slate-300'
  return value > 0 ? 'text-green-400' : 'text-red-400'
}

function rate(value: number | null | undefined): string {
  return value != null ? formatSignedPercent(value) : '—'
}

interface Line {
  label: string
  info?: TermKey
  strong?: boolean
  // Só ganho e perda têm cor; CDI e inflação são régua.
  colored?: boolean
  pick: (w: ReturnWindow) => number | null | undefined
}

const LINES: Line[] = [
  { label: 'Seu dinheiro (TIR)', info: 'tir', strong: true, colored: true, pick: (w) => w.irr_annual_pct },
  { label: 'CDI, mesmos aportes', info: 'cdiMesmosAportes', pick: (w) => w.cdi_irr_annual_pct },
  { label: 'Inflação, mesmos aportes', pick: (w) => w.ipca_irr_annual_pct },
  { label: 'Descontada a inflação', info: 'inflacao', colored: true, pick: (w) => w.real_irr_annual_pct },
  {
    label: 'Estratégia (TWR)',
    info: 'twr',
    colored: true,
    pick: (w) => (w.key === '12m' ? w.twr_pct : w.twr_annual_pct),
  },
]

// As leituras da rentabilidade lado a lado: linhas iguais, duas janelas.
export default function ReturnBreakdown({
  portfolio,
  returns,
}: {
  portfolio: PortfolioResponse
  returns: ReturnWindow[]
}) {
  const windows = ['12m', 'max']
    .map((key) => returns.find((w) => w.key === key))
    .filter((w): w is ReturnWindow => w != null)
  if (windows.length === 0) return null
  const sinceStart = windows.find((w) => w.key === 'max')
  const edge =
    sinceStart?.cdi_value_brl != null
      ? Number(portfolio.total_market_value_brl) - Number(sinceStart.cdi_value_brl)
      : null
  const notes: ReactNode[] = []
  if (edge != null) {
    notes.push(
      <span key="cdi">
        Os mesmos aportes no CDI valeriam {formatMoney(sinceStart!.cdi_value_brl!)} hoje: você tem{' '}
        <span className={changeColor(edge)}>{formatMoney(String(Math.abs(edge)))}</span> a{' '}
        {edge < 0 ? 'menos' : 'mais'}.
      </span>,
    )
  }
  if (sinceStart?.ipca_month != null) {
    notes.push(
      <span key="ipca">
        {' '}
        Inflação medida até {monthFormatter.format(new Date(`${sinceStart.ipca_month}T12:00:00`))}.
      </span>,
    )
  }

  return (
    <div className="rounded-xl border border-slate-800 bg-slate-900 p-4 sm:p-6">
      <p className="text-section">Rentabilidade, ao ano</p>
      <table className="mt-3 w-full text-sm tabular-nums">
        <thead>
          <tr className="border-b border-slate-800 text-xs text-slate-400">
            <th className="py-2 text-left font-normal" />
            {windows.map((w) => (
              <th key={w.key} className="w-28 py-2 text-right font-normal sm:w-40">
                {w.key === '12m' ? '12 meses' : 'Desde o início'}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {LINES.map((line) => (
            <tr key={line.label} className="border-b border-slate-800/60 last:border-b-0">
              <td className={`py-2 ${line.strong ? 'font-medium text-slate-100' : 'text-slate-400'}`}>
                {line.label}
                {line.info && <Info term={line.info} />}
              </td>
              {windows.map((w) => {
                const value = line.pick(w)
                return (
                  <td
                    key={w.key}
                    className={`py-2 text-right ${line.strong ? 'font-semibold' : ''} ${
                      line.colored ? changeColor(value) : 'text-slate-300'
                    }`}
                  >
                    {rate(value)}
                  </td>
                )
              })}
            </tr>
          ))}
        </tbody>
      </table>
      {notes.length > 0 && <p className="mt-3 text-caption text-slate-500">{notes}</p>}
    </div>
  )
}
