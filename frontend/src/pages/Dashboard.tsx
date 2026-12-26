import { useCallback, useEffect, useState } from 'react'
import {
  getAllocation,
  getIncomeCalendar,
  getPortfolio,
  getReturnSummary,
  type AllocationResponse,
  type IncomeCalendar,
  type PortfolioResponse,
  type ReturnWindow,
} from '../api/client'
import type { Position } from '../api/client'
import AllocationBars from '../components/AllocationBars'
import { DataWarnings, KnownDataNotes } from '../components/DataHealthCard'
import ClosedPositions from '../components/ClosedPositions'
import PositionsSection from '../components/PositionsSection'
import { dashboardGroup, DASHBOARD_GROUPS } from '../lib/grouping'
import SegmentTabs, { type SegmentFilter } from '../components/SegmentTabs'
import SummaryCards from '../components/SummaryCards'
import UpcomingStrip from '../components/UpcomingStrip'
import { useDataHealth } from '../lib/health'
import { classColor } from '../lib/colors'
import { classLabel, sectorLabel, sliceBy } from '../lib/slices'
import { FROZEN } from '../lib/webCopy'
import { SkeletonCard, SkeletonRows } from '../components/Skeleton'

const CLOSED_SECTIONS = ['br', 'rf', 'us', 'crypto']

const REFRESH_MS = 5 * 60 * 1000

function sectionOf(p: Position): SegmentFilter {
  return p.asset_class === 'fixed_income' ? 'rf' : p.market
}

export default function Dashboard() {
  const [portfolio, setPortfolio] = useState<PortfolioResponse | null>(null)
  const [returns, setReturns] = useState<ReturnWindow[]>([])
  const [allocation, setAllocation] = useState<AllocationResponse | null>(null)
  const [calendar, setCalendar] = useState<IncomeCalendar | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [segment, setSegment] = useState<SegmentFilter>('all')

  const load = useCallback(() => {
    getReturnSummary()
      .then((data) => setReturns(data.windows))
      .catch(() => setReturns([]))
    getAllocation()
      .then(setAllocation)
      .catch(() => setAllocation(null))
    getIncomeCalendar()
      .then(setCalendar)
      .catch(() => setCalendar(null))
    return getPortfolio()
      .then((data) => {
        setPortfolio(data)
        setError(null)
      })
      .catch(() => setError('Não foi possível carregar o portfólio. A API está rodando?'))
      .finally(() => setLoading(false))
  }, [])

  function refresh() {
    setLoading(true)
    void load()
  }

  useEffect(() => {
    void load()
    const interval = setInterval(load, REFRESH_MS)
    return () => clearInterval(interval)
  }, [load])

  const filtered = (portfolio?.positions ?? []).filter(
    (p) => segment === 'all' || sectionOf(p) === segment,
  )
  const health = useDataHealth()

  return (
    <main className="mx-auto max-w-6xl space-y-6 p-4 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="font-display text-xl font-semibold">Visão geral</h2>
        {!FROZEN && (
          <button
            type="button"
            onClick={refresh}
            disabled={loading}
            className="rounded-lg border border-slate-700 px-3 py-1.5 text-sm text-slate-300 hover:bg-slate-800 disabled:opacity-50"
          >
            {loading ? 'Atualizando…' : 'Atualizar'}
          </button>
        )}
      </div>

      {error && (
        <div className="rounded-xl border border-red-900 bg-alarm p-4 text-sm text-red-300">
          {error}
        </div>
      )}
      {!error && !portfolio && (
        <div className="space-y-6">
          <div className="grid gap-4 lg:grid-cols-3 lg:gap-6">
            <SkeletonCard />
            <SkeletonCard />
            <SkeletonCard />
          </div>
          <SkeletonRows />
        </div>
      )}
      {portfolio && portfolio.positions.length === 0 && (
        <p className="text-slate-400">
          Nenhuma posição aberta. Importe suas transações para ver o patrimônio
          consolidado.
        </p>
      )}
      {portfolio && portfolio.positions.length > 0 && (
        <SummaryCards portfolio={portfolio} returns={returns} allocation={allocation} />
      )}

      <DataWarnings health={health} />
      {portfolio && portfolio.positions.length > 0 && (
        <UpcomingStrip portfolio={portfolio} calendar={calendar} allocation={allocation} />
      )}

      {portfolio && portfolio.positions.length > 0 && (
        // O filtro de mercado fica junto do que ele filtra: lista e barras.
        <section className="space-y-4">
          <SegmentTabs
            summaries={portfolio.segment_summaries}
            selected={segment}
            onSelect={setSegment}
          />
          <PositionsSection
            positions={filtered}
            groupOf={dashboardGroup}
            groupMeta={DASHBOARD_GROUPS}
          />
          <ClosedPositions sections={segment === 'all' ? CLOSED_SECTIONS : [segment]} />
          <AllocationBars
            views={[
              {
                key: 'class',
                label: 'Classe',
                slices: sliceBy(filtered, classLabel, (p) => classColor(p.asset_class, p.market)),
              },
              { key: 'currency', label: 'Moeda', slices: sliceBy(filtered, (p) => p.currency) },
              {
                key: 'country',
                label: 'País',
                slices: sliceBy(filtered, (p) => p.country ?? 'Sem país'),
              },
              {
                key: 'sector',
                label: 'Setor',
                slices: sliceBy(filtered, sectorLabel),
              },
              {
                key: 'asset',
                label: 'Ativo',
                slices: sliceBy(
                  filtered,
                  (p) => p.ticker,
                  (p) => classColor(p.asset_class, p.market),
                ),
              },
            ]}
          />
        </section>
      )}

      <KnownDataNotes health={health} />
    </main>
  )
}
