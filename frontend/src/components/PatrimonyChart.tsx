import { useEffect, useState } from 'react'
import {
  Area,
  CartesianGrid,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import { getPortfolioHistory, type HistoryPoint } from '../api/client'
import { SkeletonChart } from './Skeleton'
import { formatMoney, moneyTick, minus } from '../lib/format'
import { SECTION_COLORS } from '../lib/colors'
import { filterByPeriod, granularityFor, type Period } from '../lib/periods'

const monthFormatter = new Intl.DateTimeFormat('pt-BR', {
  month: 'short',
  year: '2-digit',
})

const dayFormatter = new Intl.DateTimeFormat('pt-BR', {
  day: '2-digit',
  month: 'short',
  year: 'numeric',
})

const compactBRL = new Intl.NumberFormat('pt-BR', {
  style: 'currency',
  currency: 'BRL',
  notation: 'compact',
  maximumFractionDigits: 0,
})

function axisDate(value: string): string {
  return monthFormatter.format(new Date(`${value}T12:00:00`))
}

function tooltipDate(value: string): string {
  return dayFormatter.format(new Date(`${value}T12:00:00`))
}

export default function PatrimonyChart({ period }: { period: Period }) {
  const [points, setPoints] = useState<HistoryPoint[] | null>(null)
  const [error, setError] = useState(false)

  useEffect(() => {
    let cancelled = false
    getPortfolioHistory(granularityFor(period))
      .then((data) => {
        if (!cancelled) {
          setPoints(data.points)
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

  const visible = points !== null ? filterByPeriod(points, period) : null
  const data = (visible ?? []).map((p) => ({
    date: p.date,
    total: Number(p.total_brl),
    contributed: Number(p.contributed_brl),
  }))

  return (
    <div className="rounded-xl border border-slate-800 bg-slate-900 p-6">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <p className="text-section">Evolução patrimonial</p>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-caption text-slate-400">
          <span className="flex items-center gap-1.5">
            <span className="inline-block h-0.5 w-4" style={{ backgroundColor: SECTION_COLORS.total }} />
            Patrimônio investido
          </span>
          <span
            className="flex items-center gap-1.5"
            title="Tudo o que entrou menos o que saiu em vendas e proventos. A distância até o patrimônio é o ganho desde o início."
          >
            <span className="inline-block w-4 border-t-2 border-dashed border-slate-400" />
            Total aportado
          </span>
        </div>
      </div>
      <div className="h-72">
        {error && (
          <p className="text-sm text-slate-500">
            Não foi possível carregar o histórico.
          </p>
        )}
        {!error && points === null && <SkeletonChart />}
        {!error && points !== null && (
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={data} margin={{ top: 4, right: 8, bottom: 0, left: 8 }}>
              <defs>
                <linearGradient id="patrimony" x1="0" y1="0" x2="0" y2="1">
                  <stop
                    offset="0%"
                    stopColor={SECTION_COLORS.total}
                    stopOpacity={0.25}
                  />
                  <stop
                    offset="100%"
                    stopColor={SECTION_COLORS.total}
                    stopOpacity={0}
                  />
                </linearGradient>
              </defs>
              <CartesianGrid stroke="var(--color-slate-800)" vertical={false} />
              <XAxis
                dataKey="date"
                tickFormatter={axisDate}
                tick={{ fill: 'var(--color-slate-500)', fontSize: 12 }}
                axisLine={{ stroke: 'var(--color-slate-700)' }}
                tickLine={false}
                minTickGap={48}
              />
              <YAxis
                tickFormatter={moneyTick((value) => minus(compactBRL.format(value)))}
                tick={{ fill: 'var(--color-slate-500)', fontSize: 12 }}
                axisLine={false}
                tickLine={false}
                width={72}
              />
              <Tooltip
                formatter={(value, name) => [
                  formatMoney(String(value)),
                  name === 'contributed' ? 'Total aportado' : 'Patrimônio investido',
                ]}
                labelFormatter={(label) => tooltipDate(String(label))}
                contentStyle={{
                  backgroundColor: 'var(--color-slate-900)',
                  border: '1px solid var(--color-slate-700)',
                  borderRadius: '0.5rem',
                  color: 'var(--color-slate-200)',
                }}
              />
              <Area
                type="monotone"
                dataKey="total"
                stroke={SECTION_COLORS.total}
                strokeWidth={2}
                fill="url(#patrimony)"
              />
              <Line
                type="stepAfter"
                dataKey="contributed"
                stroke="var(--color-slate-400)"
                strokeWidth={1.5}
                strokeDasharray="5 4"
                dot={false}
              />
            </ComposedChart>
          </ResponsiveContainer>
        )}
      </div>
    </div>
  )
}
