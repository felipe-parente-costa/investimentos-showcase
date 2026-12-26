import { useState } from 'react'
import { OTHERS_COLOR } from '../lib/colors'
import { formatMoney, formatPercent } from '../lib/format'

export interface Slice {
  label: string
  value: number
  // Só classe de ativo tem cor própria; as outras divisões ficam neutras,
  // para uma cor nunca significar duas coisas.
  color?: string
}

export interface AllocationView {
  key: string
  label: string
  slices: Slice[]
}

interface Props {
  title?: string
  views: AllocationView[]
  currency?: string
  // Patrimônio inteiro, quando a lista é só uma parte dele: acrescenta a
  // coluna com o peso na carteira toda.
  portfolioTotal?: number
}

// Abaixo disto a fatia é ruído: as pequenas somam numa linha só, que abre
// num clique. Uma sozinha fica com o próprio nome.
const SMALL = 0.03

// Uma lista de barras no lugar das roscas: tamanhos comparados na mesma
// escala, nome ao lado do valor e nenhuma fatia sem nome.
export default function AllocationBars({
  title = 'Alocação',
  views,
  currency = 'BRL',
  portfolioTotal,
}: Props) {
  const [chosen, setChosen] = useState(views[0]?.key)
  const [expanded, setExpanded] = useState(false)
  const view = views.find((v) => v.key === chosen) ?? views[0]
  if (!view) return null

  const slices = [...view.slices].sort((a, b) => b.value - a.value)
  const total = slices.reduce((sum, slice) => sum + slice.value, 0)
  const small = slices.filter((slice) => slice.value < total * SMALL)
  const folds = small.length > 1 && small.length < slices.length
  const shown: Slice[] =
    folds && !expanded
      ? [
          ...slices.slice(0, slices.length - small.length),
          {
            label: `Outros (${small.length})`,
            value: small.reduce((sum, slice) => sum + slice.value, 0),
            color: OTHERS_COLOR,
          },
        ]
      : slices
  const largest = Math.max(...shown.map((slice) => slice.value), 0.01)
  const columns = portfolioTotal
    ? 'sm:grid-cols-[minmax(7rem,14rem)_1fr_4rem_5.5rem_7.5rem]'
    : 'sm:grid-cols-[minmax(7rem,14rem)_1fr_4rem_7.5rem]'
  const row = `grid grid-cols-[1fr_auto_auto] items-center gap-x-4 gap-y-1 ${columns}`

  return (
    <div className="rounded-xl border border-slate-800 bg-slate-900 p-4 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-section">{title}</p>
        {views.length > 1 && (
          <div role="group" aria-label="Dividir por" className="flex flex-wrap gap-1">
            {views.map((option) => (
              <button
                key={option.key}
                type="button"
                aria-pressed={option.key === view.key}
                onClick={() => {
                  setChosen(option.key)
                  setExpanded(false)
                }}
                className={`rounded-md px-2 py-1 text-xs ${
                  option.key === view.key
                    ? 'bg-slate-700 text-slate-100'
                    : 'text-slate-400 hover:bg-slate-800'
                }`}
              >
                {option.label}
              </button>
            ))}
          </div>
        )}
      </div>

      {portfolioTotal != null && (
        <div className={`mt-3 hidden text-right text-xs text-slate-500 sm:grid ${row}`}>
          <span />
          <span />
          <span>aqui</span>
          <span>na carteira</span>
          <span />
        </div>
      )}
      <ul className="mt-3 space-y-2.5 text-sm">
        {shown.map((slice) => (
          <li key={slice.label} className={row}>
            <span className="truncate text-slate-200" title={slice.label}>
              {slice.label}
            </span>
            <span className="order-last col-span-3 h-2 rounded-full bg-slate-800/60 sm:order-none sm:col-span-1">
              <span
                className="block h-2 rounded-full"
                style={{
                  width: `${(slice.value / largest) * 100}%`,
                  backgroundColor: slice.color ?? 'var(--color-slate-500)',
                }}
              />
            </span>
            <span className="text-right tabular-nums text-slate-200">
              {formatPercent(total > 0 ? slice.value / total : 0)}
            </span>
            {portfolioTotal != null && (
              <span className="hidden text-right tabular-nums text-slate-500 sm:block">
                {formatPercent(portfolioTotal > 0 ? slice.value / portfolioTotal : 0)}
              </span>
            )}
            <span className="text-right tabular-nums text-slate-400">
              {formatMoney(String(slice.value), currency)}
            </span>
          </li>
        ))}
      </ul>
      {folds && (
        <button
          type="button"
          onClick={() => setExpanded((value) => !value)}
          className="mt-3 text-xs text-sky-400 hover:underline"
        >
          {expanded ? 'Agrupar os menores que 3%' : `Ver os ${small.length} menores que 3%`}
        </button>
      )}
    </div>
  )
}
