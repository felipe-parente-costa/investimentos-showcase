import { useEffect, useMemo, useState } from 'react'
import { getPortfolio, type PortfolioResponse, type Position } from '../api/client'
import AllocationBars, { type AllocationView } from '../components/AllocationBars'
import ClosedPositions from '../components/ClosedPositions'
import ColumnSetPicker from '../components/ColumnSetPicker'
import Info from '../components/Info'
import PeriodPicker from '../components/PeriodPicker'
import PositionsTable from '../components/PositionsTable'
import PositionsSection from '../components/PositionsSection'
import SegmentReturnsChart from '../components/SegmentReturnsChart'
import UsdBrlMarketCard from '../components/UsdBrlMarketCard'
import { SkeletonCard, SkeletonChart, SkeletonRows } from '../components/Skeleton'
import {
  type GroupDef,
  type Groupable,
  brasilGroup,
  BRASIL_GROUPS,
  euaGroup,
  EUA_GROUPS,
  rfGroup,
  RF_GROUPS,
} from '../lib/grouping'
import {
  CUSTODY_LABELS,
  INDEXER_LABELS,
  formatMoney,
  formatPercent,
  formatSignedPercent,
} from '../lib/format'
import {
  BENCHMARK_COLORS,
  SECTION_COLORS,
  classColor,
} from '../lib/colors'
import { sectorLabel, sliceBy } from '../lib/slices'
import { usePeriod } from '../lib/periods'
import { WEB_COPY } from '../lib/webCopy'

const REFRESH_MS = 5 * 60 * 1000

export type SegmentKey = 'br' | 'us' | 'crypto' | 'rf'

interface SegmentConfig {
  key: SegmentKey
  title: string
  color: string
  match: (p: Position) => boolean
  benchmark?: { key: string; label: string; color: string }
}

const CONFIGS: Record<SegmentKey, SegmentConfig> = {
  br: {
    key: 'br',
    title: 'Brasil (B3)',
    color: SECTION_COLORS.br,
    match: (p) => p.market === 'br' && p.asset_class !== 'fixed_income',
    benchmark: { key: 'ibov', label: 'IBOV', color: BENCHMARK_COLORS.ibov },
  },
  us: {
    key: 'us',
    title: WEB_COPY ? 'EUA' : 'EUA (Avenue)',
    color: SECTION_COLORS.us,
    match: (p) => p.market === 'us',
    benchmark: { key: 'sp500', label: 'S&P 500', color: BENCHMARK_COLORS.sp500 },
  },
  crypto: {
    key: 'crypto',
    title: 'Cripto',
    color: SECTION_COLORS.crypto,
    match: (p) => p.market === 'crypto',
    benchmark: { key: 'btc', label: 'BTC', color: BENCHMARK_COLORS.btc },
  },
  rf: {
    key: 'rf',
    title: 'Renda Fixa',
    color: SECTION_COLORS.rf,
    match: (p) => p.asset_class === 'fixed_income',
    benchmark: { key: 'cdi', label: 'CDI', color: BENCHMARK_COLORS.cdi },
  },
}

// Per-page grouping (Cripto is handled separately, ungrouped).
const GROUPING: Record<
  'br' | 'us' | 'rf',
  { groupOf: (p: Groupable) => string; groupMeta: Record<string, GroupDef> }
> = {
  br: { groupOf: brasilGroup, groupMeta: BRASIL_GROUPS },
  us: { groupOf: euaGroup, groupMeta: EUA_GROUPS },
  rf: { groupOf: rfGroup, groupMeta: RF_GROUPS },
}

function changeColor(value: number | null): string {
  if (value == null || value === 0) return 'text-slate-300'
  return value > 0 ? 'text-green-400' : 'text-red-400'
}

interface Props {
  segment: SegmentKey
}

export default function Segmento({ segment }: Props) {
  const config = CONFIGS[segment]
  const [portfolio, setPortfolio] = useState<PortfolioResponse | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [period, setPeriod] = usePeriod()

  useEffect(() => {
    let cancelled = false
    function load() {
      getPortfolio()
        .then((data) => {
          if (cancelled) return
          setPortfolio(data)
          setError(null)
        })
        .catch(() => {
          if (!cancelled) setError('Não foi possível carregar o portfólio.')
        })
    }
    load()
    const interval = setInterval(load, REFRESH_MS)
    return () => {
      cancelled = true
      clearInterval(interval)
    }
  }, [])

  const positions = useMemo(
    () => (portfolio ? portfolio.positions.filter(config.match) : []),
    [portfolio, config],
  )
  const summary = portfolio?.segment_summaries.find((s) => s.key === segment)

  // EUA and Cripto are read in USD; Brasil and Renda Fixa stay in BRL.
  const isUsd = segment === 'us' || segment === 'crypto'

  // Positions remapped so the table and the bars show the USD numbers in the same
  // fields they already read (display-only; the consolidated total stays BRL).
  const displayPositions = useMemo(() => {
    if (!isUsd) return positions
    return positions.map((p) => {
      const qty = Number(p.quantity)
      return {
        ...p,
        currency: 'USD',
        average_price: p.usd_average_price ?? p.average_price,
        total_cost: p.usd_total_cost ?? p.total_cost,
        market_value_brl: p.usd_market_value ?? p.market_value_brl,
        unrealized_pnl: p.usd_unrealized_pnl ?? p.unrealized_pnl,
        quote_currency: 'USD',
        quote_price:
          p.usd_market_value != null && qty !== 0
            ? String(Number(p.usd_market_value) / qty)
            : p.quote_price,
      }
    })
  }, [positions, isUsd])

  const views: AllocationView[] = [
    {
      key: 'asset',
      label: 'Ativo',
      slices: sliceBy(
        displayPositions,
        (p) => p.ticker,
        (p) => classColor(p.asset_class, p.market),
      ),
    },
  ]
  // Setor só diz algo em Brasil e EUA; cripto se divide por custódia e a
  // renda fixa, por indexador.
  if (segment === 'br' || segment === 'us') {
    views.push({
      key: 'sector',
      label: 'Setor',
      slices: sliceBy(displayPositions, sectorLabel),
    })
  } else if (segment === 'crypto') {
    views.push({
      key: 'custody',
      label: 'Custódia',
      slices: sliceBy(displayPositions, (p) => (p.custody ? CUSTODY_LABELS[p.custody] : 'Sem custódia')),
    })
  } else {
    views.unshift({
      key: 'indexer',
      label: 'Indexador',
      slices: sliceBy(displayPositions, (p) => (p.indexer ? INDEXER_LABELS[p.indexer] : 'Sem indexador')),
    })
  }

  // Section-level display values: USD for EUA/Cripto, BRL otherwise.
  const sectionValue = isUsd ? summary?.usd_total : summary?.total_brl
  const sectionPnl = isUsd ? summary?.usd_unrealized_pnl : summary?.unrealized_pnl_brl
  const sectionPnlPct = isUsd ? summary?.usd_pnl_pct : summary?.pnl_pct
  const sectionCurrency = isUsd ? 'USD' : 'BRL'

  return (
    <main className="mx-auto max-w-6xl space-y-6 p-4 sm:p-6">
      <div className="flex flex-wrap items-baseline gap-3">
        <h2 className="font-display text-xl font-semibold">{config.title}</h2>
        {isUsd && (
          <span
            title="Esta seção é exibida em dólar; o patrimônio total e a seção Brasil seguem em reais."
            className="rounded bg-emerald-500/15 px-2 py-0.5 text-xs font-semibold text-emerald-300"
          >
            Valores em dólar (US$)
          </span>
        )}
      </div>

      {error && (
        <div className="rounded-xl border border-red-900 bg-alarm p-4 text-sm text-red-300">
          {error}
        </div>
      )}
      {!error && !portfolio && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <SkeletonCard />
            <SkeletonCard />
            <SkeletonCard />
          </div>
          <div className="rounded-xl border border-slate-800 bg-slate-900 p-5">
            <div className="h-72">
              <SkeletonChart />
            </div>
          </div>
          <SkeletonRows />
        </div>
      )}
      {portfolio && positions.length === 0 && (
        <p className="text-slate-400">Nenhuma posição aberta neste segmento.</p>
      )}

      {portfolio && positions.length > 0 && (
        <>
          {/* Summary cards */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div className="rounded-xl border border-slate-800 bg-slate-900 p-5">
              <p className="text-xs text-slate-400">Valor total</p>
              <p className="mt-1 text-2xl font-semibold tabular-nums">
                {formatMoney(sectionValue ?? '0', sectionCurrency)}
              </p>
              <p className="mt-1 text-xs text-slate-500">
                {summary?.position_count ?? positions.length} posições
              </p>
            </div>
            <div className="rounded-xl border border-slate-800 bg-slate-900 p-5">
              <p className="text-xs text-slate-400">
                Resultado não realizado
                <Info term="naoRealizado" />
              </p>
              {summary && sectionPnl != null ? (
                <>
                  <p
                    className={`mt-1 text-2xl font-semibold tabular-nums ${changeColor(
                      Number(sectionPnl),
                    )}`}
                  >
                    {formatMoney(sectionPnl, sectionCurrency)}
                  </p>
                  {sectionPnlPct != null && (
                    <p
                      className={`mt-1 text-xs tabular-nums ${changeColor(
                        Number(sectionPnlPct),
                      )}`}
                    >
                      {formatSignedPercent(Number(sectionPnlPct))} sobre o custo
                    </p>
                  )}
                </>
              ) : (
                <p className="mt-1 text-2xl font-semibold text-slate-500">—</p>
              )}
            </div>
            <div className="rounded-xl border border-slate-800 bg-slate-900 p-5">
              <p className="text-xs text-slate-400">Peso no patrimônio</p>
              <p className="mt-1 text-2xl font-semibold tabular-nums">
                {summary != null && Number(portfolio.net_worth_brl) > 0
                  ? formatPercent(Number(summary.total_brl) / Number(portfolio.net_worth_brl))
                  : '—'}
              </p>
              <p className="mt-1 text-xs text-slate-500">
                de {formatMoney(portfolio.net_worth_brl)}
              </p>
            </div>
          </div>

          {segment === 'crypto' ? (
            // Cripto: 3 ativos, lista direta (sem agrupar). Classe e DY seriam
            // a mesma palavra e o mesmo zero em toda linha.
            <div className="space-y-3">
              <div className="flex justify-end">
                <ColumnSetPicker income={false} />
              </div>
              <PositionsTable
                positions={displayPositions}
                valueCurrency={sectionCurrency}
                hideClass
                showDy={false}
              />
            </div>
          ) : (
            <PositionsSection
              positions={displayPositions}
              groupOf={GROUPING[segment].groupOf}
              groupMeta={GROUPING[segment].groupMeta}
              valueCurrency={sectionCurrency}
              showIndexer={segment === 'rf'}
              showDy={segment !== 'rf'}
            />
          )}

          <ClosedPositions key={segment} sections={[segment]} />

          {segment === 'us' && <UsdBrlMarketCard />}

          <AllocationBars
            views={views}
            currency={sectionCurrency}
            portfolioTotal={isUsd ? undefined : Number(portfolio.net_worth_brl)}
          />
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h3 className="text-section">Evolução</h3>
            <PeriodPicker value={period} onChange={setPeriod} />
          </div>
          <SegmentReturnsChart
            segmentKey={config.key}
            segmentLabel={config.title}
            color={config.color}
            period={period}
            benchmark={config.benchmark}
            currency={sectionCurrency}
          />

          {portfolio.warnings.filter((w) => positions.some((p) => w.startsWith(p.ticker)))
            .length > 0 && (
            <div className="rounded-xl border border-amber-900/60 bg-notice p-4 text-xs text-amber-300">
              <ul className="list-inside list-disc space-y-1">
                {portfolio.warnings
                  .filter((w) => positions.some((p) => w.startsWith(p.ticker)))
                  .map((warning) => (
                    <li key={warning}>{warning}</li>
                  ))}
              </ul>
            </div>
          )}
        </>
      )}
    </main>
  )
}
