import { useEffect, useMemo, useState } from 'react'
import {
  Bar,
  BarChart,
  CartesianGrid,
  ComposedChart,
  Line,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import { ApiError, getAsset, type AssetDetail, type Operation, type Transaction } from '../api/client'
import AdjustmentsToggle from '../components/AdjustmentsToggle'
import Info from '../components/Info'
import PeriodPicker from '../components/PeriodPicker'
import { SkeletonCard, SkeletonChart, SkeletonRows } from '../components/Skeleton'
import TwoLines from '../components/TwoLines'
import { BENCHMARK_COLORS, classColor } from '../lib/colors'
import {
  ASSET_CLASS_LABELS,
  OPERATION_LABELS,
  SOURCE_LABELS,
  formatDate,
  formatMoney,
  formatPercent,
  formatQuantity,
  formatSignedPercent,
  prettifyInstitution,
  moneyTick,
  minus,
} from '../lib/format'
import type { TermKey } from '../lib/glossary'
import { filterByPeriod, usePeriod } from '../lib/periods'
import { WEB_COPY } from '../lib/webCopy'

// O FII é lido contra o XFIX11, o ETF que segue o IFIX (o índice em si não
// tem série gratuita); a cor é a do IBOV, a referência do Brasil.
const INDEXES = {
  cdi: { label: 'CDI', color: BENCHMARK_COLORS.cdi },
  ibov: { label: 'IBOV', color: BENCHMARK_COLORS.ibov },
  ifix: { label: 'IFIX (XFIX11)', color: BENCHMARK_COLORS.ibov },
  sp500: { label: 'S&P 500 em reais', color: BENCHMARK_COLORS.sp500 },
  btc: { label: 'BTC', color: BENCHMARK_COLORS.btc },
} as const

const INCOME_OPS: Operation[] = ['dividend', 'jcp', 'yield']
const ROWS_COLLAPSED = 12

const monthFormatter = new Intl.DateTimeFormat('pt-BR', { month: 'short', year: '2-digit' })

function axisDate(value: string): string {
  return monthFormatter.format(new Date(`${value}T12:00:00`))
}

function changeColor(value: number): string {
  if (value > 0) return 'text-green-400'
  if (value < 0) return 'text-red-400'
  return 'text-slate-300'
}

const TOOLTIP_STYLE = {
  backgroundColor: 'var(--color-slate-900)',
  border: '1px solid var(--color-slate-700)',
  borderRadius: '0.5rem',
  color: 'var(--color-slate-200)',
}

// Compra e venda são marcadas pela FORMA (triângulo para cima cheio /
// para baixo vazado), não por verde e vermelho: essas duas cores são
// exclusivas de ganho e perda no app, e uma venda não é uma perda.
function TradeMark(props: {
  cx?: number
  cy?: number
  value?: number | null
  side: 'buy' | 'sell'
}) {
  const { cx, cy, value, side } = props
  if (cx == null || cy == null || value == null) return null
  const s = 5.5
  const points =
    side === 'buy'
      ? `${cx},${cy - s} ${cx - s},${cy + s * 0.8} ${cx + s},${cy + s * 0.8}`
      : `${cx},${cy + s} ${cx - s},${cy - s * 0.8} ${cx + s},${cy - s * 0.8}`
  return (
    <polygon
      points={points}
      fill={side === 'buy' ? 'var(--color-slate-100)' : 'var(--color-slate-900)'}
      stroke="var(--color-slate-100)"
      strokeWidth={1.5}
    />
  )
}

function Card({
  label,
  value,
  sub,
  tone = 'text-slate-100',
  info,
}: {
  label: string
  value: string
  sub?: string
  tone?: string
  info?: TermKey
}) {
  return (
    <div className="rounded-xl border border-slate-800 bg-slate-900 p-4 sm:p-6">
      <p className="text-caption text-slate-400">
        {label}
        {info && <Info term={info} />}
      </p>
      <p className={`mt-1 text-lg font-semibold tabular-nums sm:text-xl ${tone}`}>{value}</p>
      {sub && <p className="mt-1 text-caption text-slate-500">{sub}</p>}
    </div>
  )
}

export default function Ativo({ ticker }: { ticker: string }) {
  const [detail, setDetail] = useState<AssetDetail | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [period, setPeriod] = usePeriod(detail?.is_open === false ? 'MAX' : undefined)
  const [view, setView] = useState<'price' | 'index'>('price')
  const [showAll, setShowAll] = useState(false)
  const [showAdjustments, setShowAdjustments] = useState(false)

  useEffect(() => {
    let cancelled = false
    getAsset(ticker)
      .then((data) => {
        if (!cancelled) setDetail(data)
      })
      .catch((reason) => {
        if (cancelled) return
        setError(
          reason instanceof ApiError && reason.status === 404
            ? `Não há lançamentos de ${ticker}.`
            : 'Não foi possível carregar o ativo. A API está rodando?',
        )
      })
    return () => {
      cancelled = true
    }
  }, [ticker])

  // As marcas vêm prontas do backend: só os dias em que a quantidade em
  // carteira mudou de fato por compra ou venda (pernas de empréstimo e de
  // ajuste que se anulam no dia não são negociação), já na base de cotas de
  // hoje. O lançamento bruto continua na tabela de baixo.
  const chart = useMemo(() => {
    if (!detail) return []
    const trades = new Map(detail.trades.map((trade) => [trade.date, trade]))
    return detail.points.map((p) => {
      const trade = trades.get(p.date)
      return {
        date: p.date,
        close: p.close != null ? Number(p.close) : null,
        average: p.average_price != null ? Number(p.average_price) : null,
        quantity: Number(p.quantity),
        asset: p.return_index != null ? Number(p.return_index) : null,
        index: p.benchmark_index != null ? Number(p.benchmark_index) : null,
        buy: trade?.side === 'buy' ? Number(trade.price) : null,
        sell: trade?.side === 'sell' ? Number(trade.price) : null,
        tradeQty: trade ? Number(trade.quantity) : 0,
      }
    })
  }, [detail])

  const incomeByYear = useMemo(() => {
    if (!detail) return []
    const years = new Map<string, number>()
    for (const tx of detail.transactions) {
      if (!INCOME_OPS.includes(tx.operation)) continue
      const year = tx.date.slice(0, 4)
      years.set(year, (years.get(year) ?? 0) + Number(tx.total_value))
    }
    return [...years.entries()].sort().map(([year, total]) => ({ year, total }))
  }, [detail])

  if (error) {
    return (
      <main className="mx-auto max-w-6xl space-y-6 p-4 sm:p-6">
        <BackLink />
        <div className="rounded-xl border border-red-900 bg-alarm p-4 text-sm text-red-300">
          {error}
        </div>
      </main>
    )
  }

  if (!detail) {
    return (
      <main className="mx-auto max-w-6xl space-y-6 p-4 sm:p-6">
        <BackLink />
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-4 lg:gap-6">
          <SkeletonCard />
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
      </main>
    )
  }

  const currency = detail.currency
  const color = classColor(detail.asset_class, detail.market)
  const money = (value: string | null) => formatMoney(value, currency)
  const unrealized = detail.unrealized_pnl != null ? Number(detail.unrealized_pnl) : null
  const realized = Number(detail.realized_pnl)
  const returns = detail.returns
  const visible = filterByPeriod(chart, period)
  const hasPrice = chart.some((p) => p.close != null)
  const versus = detail.benchmark != null ? INDEXES[detail.benchmark] : null
  const comparing = view === 'index' && versus != null
  // Os dois partem de zero no primeiro dia visível em carteira.
  const base = visible.find((p) => p.asset != null && p.index != null)
  const compared = base
    ? visible.map((p) => ({
        date: p.date,
        asset: p.asset != null && p.date >= base.date ? (p.asset / base.asset! - 1) * 100 : null,
        index: p.index != null && p.date >= base.date ? (p.index / base.index! - 1) * 100 : null,
      }))
    : []
  const last = compared.findLast((p) => p.asset != null && p.index != null)
  const hidden = detail.transactions.filter((tx) => tx.is_adjustment).length
  const ledger = showAdjustments
    ? detail.transactions
    : detail.transactions.filter((tx) => !tx.is_adjustment)
  const rows = showAll ? ledger : ledger.slice(0, ROWS_COLLAPSED)
  const classLabel =
    detail.asset_class === 'stock'
      ? detail.market === 'us'
        ? 'Ações EUA'
        : 'Ações'
      : ASSET_CLASS_LABELS[detail.asset_class]

  return (
    <main className="mx-auto max-w-6xl space-y-6 p-4 sm:p-6">
      <BackLink />

      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <span
          aria-hidden="true"
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-sm font-semibold"
          style={{ backgroundColor: `color-mix(in srgb, ${color} 15%, transparent)`, color }}
        >
          {(detail.ticker.replace(/[^A-Za-zÀ-ÿ]/g, '').slice(0, 2) || detail.ticker.slice(0, 2)).toUpperCase()}
        </span>
        <div className="min-w-0">
          <h2 className="font-display text-2xl font-semibold">{detail.ticker}</h2>
          {detail.asset_name && detail.asset_name !== detail.ticker && (
            <p className="truncate text-sm text-slate-400">{detail.asset_name}</p>
          )}
        </div>
        <div className="flex flex-wrap gap-2 text-xs text-slate-300">
          <span className="rounded-md border border-slate-700 px-2 py-1">{classLabel}</span>
          {detail.sector && detail.sector !== classLabel && (
            <span className="rounded-md border border-slate-700 px-2 py-1">{detail.sector}</span>
          )}
          {!WEB_COPY && (
            <span className="rounded-md border border-slate-700 px-2 py-1">
              {prettifyInstitution(detail.institution)}
            </span>
          )}
          {!detail.is_open && detail.last_held && (
            <span className="rounded-md border border-slate-700 bg-slate-800 px-2 py-1 text-slate-200">
              Posição encerrada em {formatDate(detail.last_held)}
            </span>
          )}
        </div>
      </div>

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4 lg:gap-6">
        {detail.is_open ? (
          <Card
            label="Posição"
            value={detail.market_value != null ? money(detail.market_value) : money(detail.total_cost)}
            sub={
              detail.quote_price != null
                ? `${formatQuantity(detail.quantity, detail.market)} × ${money(detail.quote_price)}${
                    detail.quote_date ? ` · ${formatDate(detail.quote_date)}` : ''
                  }`
                : `${formatQuantity(detail.quantity, detail.market)} · sem cotação, a custo`
            }
          />
        ) : (
          <Card
            label="Resultado realizado"
            value={`${realized > 0 ? '+' : ''}${money(detail.realized_pnl)}`}
            tone={changeColor(realized)}
            sub="vendas menos o preço médio"
          />
        )}
        <Card
          label="Preço médio"
          value={detail.is_open ? money(detail.average_price) : '—'}
          sub={detail.is_open ? `custo ${money(detail.total_cost)}` : 'posição zerada'}
        />
        <Card
          label="Resultado não realizado"
          value={unrealized != null ? `${unrealized > 0 ? '+' : ''}${money(detail.unrealized_pnl)}` : '—'}
          tone={unrealized != null ? changeColor(unrealized) : 'text-slate-500'}
          sub={
            detail.unrealized_pct != null
              ? `${formatSignedPercent(Number(detail.unrealized_pct))} sobre o custo${
                  detail.is_open && realized !== 0 ? ` · realizado ${money(detail.realized_pnl)}` : ''
                }`
              : undefined
          }
          info="naoRealizado"
        />
        <Card
          label="Rentabilidade (TIR)"
          value={
            returns?.irr_annual_pct != null
              ? `${formatSignedPercent(returns.irr_annual_pct)} a.a.`
              : '—'
          }
          tone={returns?.irr_annual_pct != null ? changeColor(returns.irr_annual_pct) : 'text-slate-500'}
          sub={
            returns
              ? `ganho ${formatMoney(returns.gain_brl)} · TWR ${formatSignedPercent(returns.twr_pct)}`
              : undefined
          }
          info="tir"
        />
        <Card
          label="Proventos recebidos"
          value={money(detail.income_total)}
          sub={`${money(detail.income_12m)} em 12 meses`}
        />
        <Card
          label="DY (12 meses)"
          value={detail.dy_12m_pct != null ? formatPercent(Number(detail.dy_12m_pct)) : '—'}
          sub={
            detail.yield_on_cost_pct != null
              ? `${formatPercent(Number(detail.yield_on_cost_pct))} sobre o custo`
              : undefined
          }
          info="dy"
        />
        <Card
          label="Peso na carteira"
          value={
            detail.is_open && detail.weight_pct != null
              ? formatPercent(Number(detail.weight_pct))
              : '—'
          }
          sub={detail.is_open ? `${formatMoney(detail.value_brl)} no fechamento` : undefined}
        />
        <Card
          label="Na carteira desde"
          value={formatDate(detail.first_date)}
          sub={`${
            detail.last_held ? `até ${formatDate(detail.last_held)} · ` : ''
          }${ledger.length} lançamentos`}
        />
      </div>

      {hasPrice && (
        <div className="rounded-xl border border-slate-800 bg-slate-900 p-4 sm:p-6">
          <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-3">
              <p className="text-section">
                {comparing ? `Rentabilidade contra o ${versus.label}` : 'Preço e preço médio'}
              </p>
              {versus && (
                <button
                  type="button"
                  onClick={() => setView(comparing ? 'price' : 'index')}
                  className="text-caption text-sky-400 hover:underline"
                >
                  {comparing ? 'Ver o preço' : `Comparar com o ${versus.label}`}
                </button>
              )}
            </div>
            <PeriodPicker value={period} onChange={setPeriod} />
          </div>
          {comparing ? (
            <IndexComparison
              rows={compared}
              ticker={detail.ticker}
              color={color}
              index={versus}
              last={last}
            />
          ) : (
            <>
          <div className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-caption text-slate-400">
            <span className="flex items-center gap-1.5">
              <span className="inline-block h-0.5 w-4" style={{ backgroundColor: color }} />
              Fechamento
            </span>
            <span className="flex items-center gap-1.5">
              <span className="inline-block w-4 border-t-2 border-dashed border-slate-400" />
              Preço médio
            </span>
            <span className="flex items-center gap-1.5">
              <svg width="12" height="12" aria-hidden="true">
                <TradeMark cx={6} cy={6} value={1} side="buy" />
              </svg>
              Compra
            </span>
            <span className="flex items-center gap-1.5">
              <svg width="12" height="12" aria-hidden="true">
                <TradeMark cx={6} cy={6} value={1} side="sell" />
              </svg>
              Venda
            </span>
          </div>
          <div className="h-80">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={visible} margin={{ top: 8, right: 8, bottom: 0, left: 8 }}>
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
                  domain={['auto', 'auto']}
                  tickFormatter={moneyTick((value) =>
                    new Intl.NumberFormat('pt-BR', { maximumFractionDigits: value < 100 ? 2 : 0 }).format(value),
                  )}
                  tick={{ fill: 'var(--color-slate-500)', fontSize: 12 }}
                  axisLine={false}
                  tickLine={false}
                  width={64}
                />
                <Tooltip
                  contentStyle={TOOLTIP_STYLE}
                  labelFormatter={(label) => formatDate(String(label))}
                  formatter={(value, name, item) => {
                    const row = item.payload as (typeof chart)[number]
                    const text = formatMoney(String(value), currency)
                    if (name === 'buy') return [`${text} × ${formatQuantity(String(row.tradeQty), detail.market)}`, 'Compra']
                    if (name === 'sell') return [`${text} × ${formatQuantity(String(row.tradeQty), detail.market)}`, 'Venda']
                    if (name === 'average') return [text, 'Preço médio']
                    return [text, 'Fechamento']
                  }}
                />
                {detail.splits.map((split) => (
                  <ReferenceLine
                    key={split.date}
                    x={split.date}
                    stroke="var(--color-slate-600)"
                    strokeDasharray="2 4"
                    label={{
                      value: splitLabel(Number(split.ratio)),
                      fill: 'var(--color-slate-500)',
                      fontSize: 12,
                      position: 'insideTopRight',
                    }}
                  />
                ))}
                <Line
                  type="monotone"
                  dataKey="close"
                  stroke={color}
                  strokeWidth={2}
                  dot={false}
                  connectNulls
                  isAnimationActive={false}
                />
                <Line
                  type="stepAfter"
                  dataKey="average"
                  stroke="var(--color-slate-400)"
                  strokeWidth={1.5}
                  strokeDasharray="5 4"
                  dot={false}
                  isAnimationActive={false}
                />
                <Line
                  dataKey="buy"
                  stroke="none"
                  isAnimationActive={false}
                  dot={(props) => <TradeMark key={`b${props.index}`} cx={props.cx} cy={props.cy} value={props.value} side="buy" />}
                  activeDot={false}
                />
                <Line
                  dataKey="sell"
                  stroke="none"
                  isAnimationActive={false}
                  dot={(props) => <TradeMark key={`s${props.index}`} cx={props.cx} cy={props.cy} value={props.value} side="sell" />}
                  activeDot={false}
                />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
          <p className="mt-2 text-caption text-slate-500">
            Em {currency}. Cada marca é um dia em que a quantidade em carteira mudou por compra
            ou venda, no preço médio do dia.
            {detail.splits.length > 0 &&
              ' Preços, preço médio e marcas anteriores a um desdobramento estão na base de cotas de hoje (divididos pela proporção), para a linha não despencar na data.'}
          </p>
            </>
          )}
          {!comparing && detail.price_adjusted_by_source && (
            <p className="mt-1 text-caption text-amber-400/90">
              A série de preço deste ativo veio da fonte já ajustada por eventos posteriores
              (bonificação ou desdobramento), então as marcas podem ficar afastadas da linha. O
              preço das marcas é o que foi de fato negociado.
            </p>
          )}
        </div>
      )}

      {incomeByYear.length > 0 && (
        <div className="rounded-xl border border-slate-800 bg-slate-900 p-4 sm:p-6">
          <p className="mb-4 text-section">
            Proventos por ano{' '}
            <span className="text-caption font-normal text-slate-500">
              (dividendos, JCP e rendimentos, em {currency})
            </span>
          </p>
          <div className="h-48">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={incomeByYear} margin={{ top: 4, right: 8, bottom: 0, left: 8 }}>
                <CartesianGrid stroke="var(--color-slate-800)" vertical={false} />
                <XAxis
                  dataKey="year"
                  tick={{ fill: 'var(--color-slate-500)', fontSize: 12 }}
                  axisLine={{ stroke: 'var(--color-slate-700)' }}
                  tickLine={false}
                />
                <YAxis
                  tickFormatter={moneyTick((value) =>
                    new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 0 }).format(value),
                  )}
                  tick={{ fill: 'var(--color-slate-500)', fontSize: 12 }}
                  axisLine={false}
                  tickLine={false}
                  width={64}
                />
                <Tooltip
                  cursor={{ fill: 'var(--color-slate-800)', opacity: 0.4 }}
                  contentStyle={TOOLTIP_STYLE}
                  formatter={(value) => [formatMoney(String(value), currency), 'Proventos']}
                />
                <Bar
                  dataKey="total"
                  fill="var(--color-green-400)"
                  radius={[3, 3, 0, 0]}
                  maxBarSize={56}
                  isAnimationActive={false}
                />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      )}

      <div className="overflow-x-auto rounded-xl border border-slate-800 bg-slate-900">
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 pt-4 sm:px-6">
          <p className="text-section">{WEB_COPY ? 'Histórico' : 'Lançamentos'}</p>
          {hidden > 0 && (
            <AdjustmentsToggle
              shown={showAdjustments}
              hidden={hidden}
              onChange={setShowAdjustments}
            />
          )}
        </div>
        <ul className="mt-2 divide-y divide-slate-800/60 border-t border-slate-800 text-sm sm:hidden">
          {rows.map((tx) => (
            <TwoLines
              key={tx.id}
              title={<OperationName tx={tx} />}
              value={formatMoney(tx.total_value, tx.currency)}
              left={formatDate(tx.date)}
              right={quantityAndPrice(tx)}
            />
          ))}
        </ul>
        <table className="mt-2 hidden w-full text-sm sm:table">
          <thead>
            <tr className="border-b border-slate-800 text-left text-caption text-slate-400">
              <th className="px-4 py-2 font-normal sm:px-6">Data</th>
              <th className="px-4 py-2 font-normal">Tipo</th>
              <th className="px-4 py-2 text-right font-normal">Quantidade</th>
              <th className="px-4 py-2 text-right font-normal">Preço</th>
              <th className="px-4 py-2 text-right font-normal">Total</th>
              {!WEB_COPY && <th className="px-4 py-2 font-normal sm:px-6">Fonte</th>}
            </tr>
          </thead>
          <tbody>
            {rows.map((tx) => (
              <tr key={tx.id} className="border-b border-slate-800/60 last:border-b-0">
                <td className="px-4 py-2 tabular-nums sm:px-6">{formatDate(tx.date)}</td>
                <td className="px-4 py-2">
                  <OperationName tx={tx} />
                </td>
                <td className="px-4 py-2 text-right tabular-nums">{formatQuantity(tx.quantity, tx.market)}</td>
                <td className="px-4 py-2 text-right tabular-nums">
                  {Number(tx.unit_price) > 0 ? formatMoney(tx.unit_price, tx.currency) : '—'}
                </td>
                <td className="px-4 py-2 text-right tabular-nums">
                  {formatMoney(tx.total_value, tx.currency)}
                </td>
                {!WEB_COPY && (
                  <td className="px-4 py-2 text-slate-400 sm:px-6">{SOURCE_LABELS[tx.source]}</td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
        {ledger.length > ROWS_COLLAPSED && (
          <button
            type="button"
            onClick={() => setShowAll((value) => !value)}
            className="w-full border-t border-slate-800 px-4 py-2.5 text-sm text-slate-300 hover:bg-slate-800/40"
          >
            {showAll ? 'Mostrar só os mais recentes' : `Ver os ${ledger.length} lançamentos`}
          </button>
        )}
      </div>
    </main>
  )
}

function OperationName({ tx }: { tx: Transaction }) {
  return (
    <>
      {OPERATION_LABELS[tx.operation]}
      {tx.is_adjustment && (
        <span
          title={tx.notes ?? undefined}
          className="ml-2 rounded bg-slate-500/20 px-1.5 py-0.5 text-xs font-medium text-slate-300"
        >
          ajuste
        </span>
      )}
    </>
  )
}

// "30 × R$ 17,42"; provento lançado só pelo valor não tem quantidade.
function quantityAndPrice(tx: Transaction): string {
  if (Number(tx.quantity) === 0) return ''
  const quantity = formatQuantity(tx.quantity, tx.market)
  return Number(tx.unit_price) > 0
    ? `${quantity} × ${formatMoney(tx.unit_price, tx.currency)}`
    : quantity
}

interface ComparedDay {
  date: string
  asset: number | null
  index: number | null
}

// O retorno do ativo com proventos e câmbio, ao lado do índice nos mesmos
// dias. Pontos percentuais acumulados, partindo de zero.
function IndexComparison({
  rows,
  ticker,
  color,
  index,
  last,
}: {
  rows: ComparedDay[]
  ticker: string
  color: string
  index: { label: string; color: string }
  last: ComparedDay | undefined
}) {
  if (!last) {
    return (
      <p className="py-6 text-sm text-slate-500">
        O ativo não esteve na carteira neste período.
      </p>
    )
  }
  const final = (value: number | null) => formatSignedPercent((value ?? 0) / 100)
  return (
    <>
      <div className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-caption text-slate-400">
        <span className="flex items-center gap-1.5">
          <span className="inline-block h-0.5 w-4" style={{ backgroundColor: color }} />
          {ticker} {final(last.asset)}
        </span>
        <span className="flex items-center gap-1.5">
          <span className="inline-block w-4 border-t-2 border-dashed" style={{ borderColor: index.color }} />
          {index.label} {final(last.index)}
        </span>
      </div>
      <div className="h-80">
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart data={rows} margin={{ top: 8, right: 8, bottom: 0, left: 8 }}>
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
              tickFormatter={(value: number) => minus(`${value.toFixed(0)}%`)}
              tick={{ fill: 'var(--color-slate-500)', fontSize: 12 }}
              axisLine={false}
              tickLine={false}
              width={64}
            />
            <ReferenceLine y={0} stroke="var(--color-slate-600)" />
            <Tooltip
              contentStyle={TOOLTIP_STYLE}
              labelFormatter={(label) => formatDate(String(label))}
              formatter={(value, name) => [
                final(Number(value)),
                name === 'asset' ? ticker : index.label,
              ]}
            />
            <Line
              dataKey="asset"
              stroke={color}
              strokeWidth={2}
              dot={false}
              isAnimationActive={false}
            />
            <Line
              dataKey="index"
              stroke={index.color}
              strokeWidth={1.5}
              strokeDasharray="4 3"
              dot={false}
              isAnimationActive={false}
            />
          </ComposedChart>
        </ResponsiveContainer>
      </div>
      <p className="mt-2 text-caption text-slate-500">
        Em reais, com proventos e câmbio, sem o efeito do tamanho dos aportes (TWR). O índice só
        corre nos dias em que o ativo esteve na carteira.
      </p>
    </>
  )
}

// 2 → "desdobramento 1:2"; 0,1 → "grupamento 10:1".
function splitLabel(ratio: number): string {
  const whole = (value: number) => new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 2 }).format(value)
  return ratio >= 1 ? `desdobramento 1:${whole(ratio)}` : `grupamento ${whole(1 / ratio)}:1`
}

function BackLink() {
  return (
    <button
      type="button"
      onClick={() => window.history.back()}
      className="text-sm text-slate-400 hover:text-slate-200"
    >
      ← Voltar
    </button>
  )
}
