import { useEffect, useState } from 'react'
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import { getContributions, type ContributionMonth } from '../api/client'
import { formatMoney, moneyTick, minus } from '../lib/format'
import { now } from '../lib/webCopy'
import { periodStart, type Period } from '../lib/periods'
import { SkeletonChart } from './Skeleton'

const monthFormatter = new Intl.DateTimeFormat('pt-BR', {
  month: 'short',
  year: '2-digit',
})

const compactBRL = new Intl.NumberFormat('pt-BR', {
  style: 'currency',
  currency: 'BRL',
  notation: 'compact',
  maximumFractionDigits: 0,
})

function monthLabel(value: string): string {
  return monthFormatter.format(new Date(`${value}-15T12:00:00`))
}

const MAX_MONTHS = 120 // o teto da rota

// Bastam os meses da janela; "desde o início" pede a história toda.
function monthsFor(period: Period): number {
  const start = periodStart(period)
  if (start === null) return MAX_MONTHS
  const today = now()
  const span =
    (today.getFullYear() - start.getFullYear()) * 12 + today.getMonth() - start.getMonth()
  return Math.min(Math.max(span + 1, 1), MAX_MONTHS)
}

export default function ContributionsChart({ period }: { period: Period }) {
  const [months, setMonths] = useState<ContributionMonth[] | null>(null)
  const [error, setError] = useState(false)

  useEffect(() => {
    let cancelled = false
    getContributions(monthsFor(period))
      .then((data) => {
        if (!cancelled) {
          setMonths(data.months)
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

  const data = (months ?? []).map((m) => ({
    month: m.month,
    aportes: Number(m.aportes),
  }))

  return (
    <div className="rounded-xl border border-slate-800 bg-slate-900 p-6">
      <p className="mb-4 text-section">
        Aportes por mês
      </p>
      <div className="h-64">
        {error && (
          <p className="text-sm text-slate-500">Não foi possível carregar os aportes.</p>
        )}
        {!error && months === null && <SkeletonChart />}
        {!error && months !== null && (
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={data} margin={{ top: 4, right: 8, bottom: 0, left: 8 }}>
              <CartesianGrid stroke="var(--color-slate-800)" vertical={false} />
              <XAxis
                dataKey="month"
                tickFormatter={monthLabel}
                tick={{ fill: 'var(--color-slate-500)', fontSize: 12 }}
                axisLine={{ stroke: 'var(--color-slate-700)' }}
                tickLine={false}
                minTickGap={24}
              />
              <YAxis
                tickFormatter={moneyTick((value) => minus(compactBRL.format(value)))}
                tick={{ fill: 'var(--color-slate-500)', fontSize: 12 }}
                axisLine={false}
                tickLine={false}
                width={72}
              />
              <Tooltip
                formatter={(value, name) => [formatMoney(String(value)), String(name)]}
                labelFormatter={(label) => monthLabel(String(label))}
                cursor={{ fill: 'var(--color-slate-800)', opacity: 0.4 }}
                contentStyle={{
                  backgroundColor: 'var(--color-slate-900)',
                  border: '1px solid var(--color-slate-700)',
                  borderRadius: '0.5rem',
                  color: 'var(--color-slate-200)',
                }}
              />
              <Bar
                dataKey="aportes"
                name="Aportes"
                fill="var(--color-slate-400)"
                radius={[3, 3, 0, 0]}
                maxBarSize={28}
              />
            </BarChart>
          </ResponsiveContainer>
        )}
      </div>
      <p className="mt-2 text-caption text-slate-500">
        O que caiu na conta, mês a mês, está em{' '}
        <a href="#/proventos" className="text-sky-400 hover:underline">
          Proventos
        </a>
        .
      </p>
    </div>
  )
}
