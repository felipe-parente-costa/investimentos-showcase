import type { AllocationResponse, IncomeCalendar, PortfolioResponse } from '../api/client'
import { mostUnderweight } from '../lib/drift'
import { formatDate, formatMoney, formatPercent } from '../lib/format'
import Info from './Info'

interface Props {
  portfolio: PortfolioResponse
  calendar: IncomeCalendar | null
  allocation: AllocationResponse | null
}

const ITEM =
  'border-slate-800 px-4 py-3 hover:bg-slate-800/40 max-sm:not-first:border-t sm:max-lg:odd:border-r sm:max-lg:nth-[n+3]:border-t lg:not-first:border-l sm:px-5'

// O que vem pela frente: para onde levar o próximo aporte, o próximo dinheiro
// que entra e o título que vence primeiro, ao lado do que já entrou em YTD.
export default function UpcomingStrip({ portfolio, calendar, allocation }: Props) {
  const dated = (calendar?.announced ?? [])
    .filter((p) => p.payment_date != null && p.payment_date >= calendar!.as_of)
    .sort((a, b) => a.payment_date!.localeCompare(b.payment_date!))
  const nextDate = dated[0]?.payment_date ?? null
  const next = dated.filter((p) => p.payment_date === nextDate)
  const nextTotal = next.reduce((sum, p) => sum + Number(p.net_brl), 0)
  const nextTickers = [...new Set(next.map((p) => p.ticker))].join(', ')

  // O Tesouro traz só o ano do vencimento no nome do título.
  const maturities = portfolio.positions
    .filter((p) => p.asset_class === 'fixed_income')
    .map((p) => ({ ticker: p.ticker, year: Number(/\b(20\d{2})$/.exec(p.ticker)?.[1]) }))
    .filter((p) => p.year > 0)
    .sort((a, b) => a.year - b.year)
  const nearest = maturities[0] ?? null

  return (
    <div className="grid rounded-xl border border-slate-800 bg-slate-900 sm:grid-cols-2 lg:grid-cols-4">
      <a href="#/planejamento" className={ITEM}>
        <p className="text-caption text-slate-400">Próximo aporte</p>
        <NextContribution allocation={allocation} />
      </a>
      <a href="#/proventos" className={ITEM}>
        <p className="text-caption text-slate-400">Próximo provento</p>
        <p className="mt-0.5 text-sm font-medium tabular-nums text-slate-100">
          {nextDate != null
            ? `${formatMoney(String(nextTotal))} em ${formatDate(nextDate)} · ${nextTickers}`
            : 'nenhum com data anunciada'}
        </p>
        {calendar != null && (
          <p className="mt-0.5 text-caption text-slate-500">
            {formatMoney(calendar.announced_total_brl)} líquidos já anunciados
          </p>
        )}
      </a>
      <a href="#/proventos" className={ITEM}>
        <p className="text-caption text-slate-400">Proventos YTD</p>
        <p className="mt-0.5 text-sm font-medium tabular-nums text-slate-100">
          {formatMoney(portfolio.income_ytd_brl)}
        </p>
        <p className="mt-0.5 text-caption text-slate-500">
          {formatMoney(portfolio.income_12m_brl)} em 12 meses
          {portfolio.dy_12m_pct != null && ` · DY ${formatPercent(Number(portfolio.dy_12m_pct))}`}
          <Info term="dy" />
        </p>
      </a>
      <a href="#/rf" className={ITEM}>
        <p className="text-caption text-slate-400">Vencimento mais próximo</p>
        <p className="mt-0.5 text-sm font-medium text-slate-100">
          {nearest != null ? `${nearest.year} · ${nearest.ticker}` : 'nenhum título com vencimento'}
        </p>
        {maturities.length > 1 && (
          <p className="mt-0.5 text-caption text-slate-500">
            {maturities.length} títulos, o último em {maturities[maturities.length - 1].year}
          </p>
        )}
      </a>
    </div>
  )
}

function NextContribution({ allocation }: { allocation: AllocationResponse | null }) {
  const value = 'mt-0.5 text-sm font-medium text-slate-100'
  const hint = 'mt-0.5 text-caption text-slate-500'
  if (allocation == null) return <p className={value}>—</p>
  if (!allocation.has_targets) {
    return (
      <>
        <p className={value}>sem meta</p>
        <p className={hint}>defina metas para saber onde falta</p>
      </>
    )
  }
  const bucket = mostUnderweight(allocation)
  if (bucket == null) return <p className={value}>tudo na meta</p>
  return (
    <>
      <p className={value}>{bucket.label}</p>
      <p className={hint}>
        {formatMoney(String(Math.abs(Number(bucket.deviation_brl))))} abaixo da meta
      </p>
    </>
  )
}
