import { useEffect, useState } from 'react'
import { getContributions, type ContributionMonth } from '../api/client'
import { shade } from '../lib/colors'
import { formatMoney, formatSignedPercent } from '../lib/format'
import { valuesHidden } from '../lib/privacy'
import MonthGrid, { type YearRow } from './MonthGrid'
import { SkeletonRows } from './Skeleton'

const whole = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 0 })

function yearRows(months: ContributionMonth[]): YearRow[] {
  const byYear = new Map<number, (number | null)[]>()
  for (const { month, rendimentos } of months) {
    const [year, number] = month.split('-').map(Number)
    const row = byYear.get(year) ?? Array<number | null>(12).fill(null)
    row[number - 1] = Number(rendimentos)
    byYear.set(year, row)
  }
  const max = Math.max(...months.map((m) => Number(m.rendimentos)))
  const totals = new Map(
    [...byYear].map(([year, values]) => [year, values.reduce<number>((sum, v) => sum + (v ?? 0), 0)]),
  )
  const current = Math.max(...byYear.keys())
  return [...byYear.entries()]
    .sort(([a], [b]) => b - a)
    .map(([year, values]) => {
      const total = totals.get(year) ?? 0
      const before = totals.get(year - 1)
      const comparable =
        before && year !== current && byYear.get(year - 1)?.every((value) => value != null)
      return {
        year,
        partial: year === current,
        months: values.map((value) =>
          value
            ? {
                text: valuesHidden() ? '••' : whole.format(value),
                background: shade('var(--color-green-400)', Math.sqrt(value / max)),
              }
            : null,
        ),
        extras: [
          valuesHidden() ? '••' : whole.format(total),
          // Só ano inteiro contra ano inteiro.
          comparable ? formatSignedPercent(total / before - 1) : '—',
        ],
      }
    })
}

// Tudo o que já caiu na conta, mês a mês, desde o primeiro provento.
export default function IncomeHistory() {
  const [months, setMonths] = useState<ContributionMonth[] | null>(null)
  const [error, setError] = useState(false)

  useEffect(() => {
    let cancelled = false
    getContributions(120)
      .then((data) => {
        if (cancelled) return
        const first = data.months.findIndex((m) => Number(m.rendimentos) > 0)
        setMonths(first === -1 ? [] : data.months.slice(first))
      })
      .catch(() => !cancelled && setError(true))
    return () => {
      cancelled = true
    }
  }, [])

  const total = (months ?? []).reduce((sum, m) => sum + Number(m.rendimentos), 0)

  return (
    <section className="rounded-xl border border-slate-800 bg-slate-900 pb-4">
      <div className="px-4 pt-4 sm:px-6">
        <p className="text-section">Já recebido, mês a mês</p>
        {months && months.length > 0 && (
          <p className="mt-1 text-sm text-slate-400">
            {formatMoney(String(total))} desde o primeiro provento, em todos os ativos, inclusive os
            encerrados.
          </p>
        )}
      </div>
      {error && (
        <p className="px-4 py-4 text-sm text-red-300 sm:px-6">Não foi possível carregar o histórico.</p>
      )}
      {!months && !error && (
        <div className="p-4 sm:px-6">
          <SkeletonRows />
        </div>
      )}
      {months && months.length === 0 && (
        <p className="px-4 py-4 text-sm text-slate-400 sm:px-6">Nenhum provento recebido ainda.</p>
      )}
      {months && months.length > 0 && (
        <>
          <MonthGrid rows={yearRows(months)} heads={['Total', 'Contra o ano anterior']} />
          <p className="mt-2 px-4 text-xs text-slate-500 sm:px-6">
            Em reais, sem centavos, líquido; o que foi pago em dólar entra pela PTAX do dia. Quanto mais forte o
            fundo, maior o mês. * ano em curso.
          </p>
        </>
      )}
    </section>
  )
}
