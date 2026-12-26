import { useEffect, useState } from 'react'
import {
  getAttribution,
  type Attribution,
  type AttributionParts,
  type AttributionRow,
} from '../api/client'
import { SECTION_COLORS } from '../lib/colors'
import { formatDate, formatMoney } from '../lib/format'
import type { TermKey } from '../lib/glossary'
import type { Period } from '../lib/periods'
import Info from './Info'
import { SkeletonRows } from './Skeleton'
import TickerLink from './TickerLink'

type PartKey = Exclude<keyof AttributionParts, 'gain_brl'>

const PARTS: { key: PartKey; label: string; info: TermKey }[] = [
  { key: 'price_brl', label: 'Preço', info: 'preco' },
  { key: 'income_brl', label: 'Proventos', info: 'proventosRecebidos' },
  { key: 'fx_brl', label: 'Dólar', info: 'dolar' },
  { key: 'realized_brl', label: 'Vendas', info: 'vendas' },
  { key: 'costs_brl', label: 'Custos', info: 'custos' },
  { key: 'unexplained_brl', label: 'Sem explicação', info: 'semExplicacao' },
]

const LISTED = 5

function changeColor(value: number): string {
  if (value > 0) return 'text-green-400'
  if (value < 0) return 'text-red-400'
  return 'text-slate-400'
}

function signed(value: string): string {
  return `${Number(value) > 0 ? '+' : ''}${formatMoney(value)}`
}

// A parte que mais pesou no resultado do ativo, para dizer o porquê ao lado.
function mainPart(row: AttributionRow): string {
  const gain = Number(row.gain_brl)
  const main = PARTS.filter((part) => Math.sign(Number(row[part.key])) === Math.sign(gain)).sort(
    (a, b) => Math.abs(Number(row[b.key])) - Math.abs(Number(row[a.key])),
  )[0]
  return main ? main.label.toLowerCase() : ''
}

function AssetList({ title, rows }: { title: string; rows: AttributionRow[] }) {
  return (
    <div>
      <p className="mb-1 text-caption text-slate-400">{title}</p>
      {rows.length === 0 && <p className="py-1.5 text-sm text-slate-500">Nenhum no período.</p>}
      <ul className="divide-y divide-slate-800/60 text-sm">
        {rows.map((row) => (
          <li key={row.key} className="flex items-baseline justify-between gap-3 py-1.5">
            <span className="min-w-0 truncate">
              <TickerLink ticker={row.key} />
              <span className="ml-2 text-caption text-slate-500">
                {mainPart(row)}
                {!row.is_open && ' · encerrada'}
              </span>
            </span>
            <span className={`shrink-0 tabular-nums ${changeColor(Number(row.gain_brl))}`}>
              {signed(row.gain_brl)}
            </span>
          </li>
        ))}
      </ul>
    </div>
  )
}

// De onde veio o ganho do período. As partes somam exatamente o total, e o
// que a conta não explica aparece como linha própria em vez de sumir.
export default function ResultSources({ period }: { period: Period }) {
  const [data, setData] = useState<Attribution | null>(null)
  const [error, setError] = useState(false)

  useEffect(() => {
    let cancelled = false
    getAttribution(period)
      .then((response) => {
        if (cancelled) return
        setData(response)
        setError(false)
      })
      .catch(() => !cancelled && setError(true))
    return () => {
      cancelled = true
    }
  }, [period])

  if (error) {
    return (
      <div className="rounded-xl border border-slate-800 bg-slate-900 p-4 text-sm text-slate-500 sm:p-6">
        Não foi possível calcular de onde veio o resultado.
      </div>
    )
  }
  if (!data) return <SkeletonRows />

  const gain = Number(data.total.gain_brl)
  const shown = PARTS.filter((part) => Number(data.total[part.key]) !== 0)
  const largest = Math.max(...shown.map((part) => Math.abs(Number(data.total[part.key]))), 1)
  const best = data.assets.filter((row) => Number(row.gain_brl) > 0).slice(0, LISTED)
  const worst = data.assets
    .filter((row) => Number(row.gain_brl) < 0)
    .slice(-LISTED)
    .reverse()

  return (
    <div className="rounded-xl border border-slate-800 bg-slate-900 p-4 sm:p-6">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="text-section">De onde veio o resultado</p>
        <p className="text-caption text-slate-500">
          {formatDate(data.start)} a {formatDate(data.end)}
        </p>
      </div>

      <dl className="mt-4 space-y-2 text-sm">
        {shown.map((part) => {
          const value = Number(data.total[part.key])
          const width = (Math.abs(value) / largest) * 50
          return (
            <div
              key={part.key}
              className="grid grid-cols-[8.5rem_1fr_7.5rem] items-center gap-3"
            >
              <dt className="whitespace-nowrap text-slate-300">
                {part.label}
                <Info term={part.info} />
              </dt>
              <div className="relative h-3" aria-hidden="true">
                <span className="absolute inset-y-[-4px] left-1/2 w-px bg-slate-700" />
                <span
                  className={`absolute inset-y-0 ${
                    value > 0 ? 'left-1/2 rounded-r bg-green-400' : 'right-1/2 rounded-l bg-red-400'
                  }`}
                  style={{ width: `max(${width}%, 2px)` }}
                />
              </div>
              <dd className={`text-right tabular-nums ${changeColor(value)}`}>
                {signed(data.total[part.key])}
              </dd>
            </div>
          )
        })}
        <div className="grid grid-cols-[8.5rem_1fr_7.5rem] items-center gap-3 border-t border-slate-800 pt-2 font-semibold">
          <dt>Ganho</dt>
          <span />
          <dd className={`text-right tabular-nums ${changeColor(gain)}`}>
            {signed(data.total.gain_brl)}
          </dd>
        </div>
      </dl>

      <div className="mt-6 grid gap-x-8 gap-y-6 lg:grid-cols-2">
        <AssetList title="Mais somaram" rows={best} />
        <AssetList title="Mais tiraram" rows={worst} />
      </div>

      <details className="mt-6 text-sm">
        <summary className="cursor-pointer text-sky-400 hover:underline">Separar por carteira</summary>
        <div className="mt-2 overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-slate-800 text-caption text-slate-400">
              <th className="py-2 pr-3 text-left font-normal">Carteira</th>
              {shown.map((part) => (
                <th key={part.key} className="px-3 py-2 text-right font-normal">
                  {part.label}
                </th>
              ))}
              <th className="py-2 pl-3 text-right font-semibold text-slate-300">Ganho</th>
            </tr>
          </thead>
          <tbody>
            {data.sections.map((row) => (
              <tr key={row.key} className="border-b border-slate-800/60 last:border-b-0">
                <td className="whitespace-nowrap py-2 pr-3">
                  <span
                    aria-hidden="true"
                    className="mr-2 inline-block h-2.5 w-2.5 rounded-sm"
                    style={{ backgroundColor: SECTION_COLORS[row.section] }}
                  />
                  {row.label}
                </td>
                {shown.map((part) => (
                  <td
                    key={part.key}
                    className="whitespace-nowrap px-3 py-2 text-right tabular-nums text-slate-300"
                  >
                    {Number(row[part.key]) === 0 ? '—' : signed(row[part.key])}
                  </td>
                ))}
                <td
                  className={`whitespace-nowrap py-2 pl-3 text-right font-semibold tabular-nums ${changeColor(Number(row.gain_brl))}`}
                >
                  {signed(row.gain_brl)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        </div>
      </details>
    </div>
  )
}
