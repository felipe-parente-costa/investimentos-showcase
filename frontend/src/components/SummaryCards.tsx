import type { ReactNode } from 'react'
import type { AllocationResponse, PortfolioResponse, ReturnWindow } from '../api/client'
import { formatMoney, formatPoints, formatSignedPercent } from '../lib/format'
import type { TermKey } from '../lib/glossary'
import { outOfRange } from '../lib/drift'
import Info from './Info'

interface Props {
  portfolio: PortfolioResponse
  returns: ReturnWindow[]
  allocation: AllocationResponse | null
}

const CARD = 'rounded-xl border border-slate-800 bg-slate-900 p-4 sm:p-5'

function changeColor(value: number): string {
  if (value > 0) return 'text-green-400'
  if (value < 0) return 'text-red-400'
  return 'text-slate-300'
}

function signedMoney(value: string | number): string {
  return `${Number(value) > 0 ? '+' : ''}${formatMoney(String(value))}`
}

// Um número e uma linha. Se precisar de mais, não é cartão: é tabela.
function Card({
  label,
  info,
  value,
  tone = 'text-slate-100',
  children,
}: {
  label: string
  info: TermKey
  value: string | null
  tone?: string
  children?: ReactNode
}) {
  return (
    <div className={CARD}>
      <p className="text-caption text-slate-400">
        {label}
        <Info term={info} />
      </p>
      <p
        className={`mt-1 text-lg font-semibold tabular-nums sm:text-2xl ${value == null ? 'text-slate-500' : tone}`}
      >
        {value ?? '—'}
      </p>
      <p className="mt-1 text-caption text-slate-500">{children}</p>
    </div>
  )
}

// O patrimônio em destaque e quatro respostas curtas. A conta por trás da
// rentabilidade fica em Desempenho (ReturnBreakdown).
export default function SummaryCards({ portfolio, returns, allocation }: Props) {
  const sinceStart = returns.find((w) => w.key === 'max') ?? null
  const lastYear = returns.find((w) => w.key === '12m') ?? null
  const month = returns.find((w) => w.key === 'month') ?? null
  const day = portfolio.day_change_brl
  const { brl, usd } = portfolio.cash
  const cash = [
    ...(brl != null ? [formatMoney(brl)] : []),
    ...(usd != null ? [formatMoney(usd, 'USD')] : []),
  ]

  return (
    <div className="grid gap-4 lg:grid-cols-5">
      <section className={`${CARD} flex flex-col justify-center lg:col-span-2`}>
        <h3 className="text-caption text-slate-400">
          Patrimônio total
          <Info term="patrimonio" />
        </h3>
        <p className="mt-1 text-hero">{formatMoney(portfolio.net_worth_brl)}</p>
        {/* Neutra de propósito: um dia não é resultado. */}
        {day != null && (
          <p className="mt-2 text-sm tabular-nums text-slate-300">
            {signedMoney(day)}
            {portfolio.day_change_pct != null &&
              ` (${formatSignedPercent(Number(portfolio.day_change_pct))})`}
            <span className="text-slate-500"> na última sessão</span>
            <Info term="ultimaSessao" />
          </p>
        )}
        {cash.length > 0 && (
          <p className="mt-2 text-sm font-medium tabular-nums text-sky-400">
            Caixa {cash.join(' | ')}
          </p>
        )}
        <p className="mt-2 text-caption text-slate-500">
          {portfolio.positions.length} posições
          {portfolio.usd_brl_rate && ` · dólar a ${formatMoney(portfolio.usd_brl_rate)}`}
        </p>
      </section>

      <div className="grid grid-cols-2 gap-4 lg:col-span-3">
        <Card
          label="Rendeu em 12M"
          info="tir"
          value={
            lastYear?.irr_annual_pct != null ? formatSignedPercent(lastYear.irr_annual_pct) : null
          }
          tone={changeColor(lastYear?.irr_annual_pct ?? 0)}
        >
          {lastYear?.cdi_irr_annual_pct != null &&
            `no CDI teria sido ${formatSignedPercent(lastYear.cdi_irr_annual_pct)}`}
        </Card>
        <Card
          label="Ganho total"
          info="ganho"
          value={sinceStart != null ? signedMoney(sinceStart.gain_brl) : null}
          tone={changeColor(Number(sinceStart?.gain_brl ?? 0))}
        >
          {sinceStart != null && `sobre ${formatMoney(sinceStart.net_contributions_brl)} aportados`}
        </Card>
        <Card
          label="Mercado no mês"
          info="mercadoNoMes"
          value={month != null ? signedMoney(month.gain_brl) : null}
          tone={changeColor(Number(month?.gain_brl ?? 0))}
        >
          {month != null &&
            `${month.dietz_pct != null ? `${formatSignedPercent(month.dietz_pct)} · ` : ''}${Number(month.net_contributions_brl) < 0 ? 'retiradas' : 'aportes'} de ${formatMoney(String(Math.abs(Number(month.net_contributions_brl))))}`}
        </Card>
        <TargetCard allocation={allocation} />
      </div>
    </div>
  )
}

function TargetCard({ allocation }: { allocation: AllocationResponse | null }) {
  if (allocation != null && !allocation.has_targets) {
    return (
      <Card label="Distância da meta" info="desvioMeta" value="sem meta">
        <a href="#/planejamento" className="text-sky-400 hover:underline">
          Definir metas
        </a>
      </Card>
    )
  }
  const drift = allocation?.drift_pct != null ? Number(allocation.drift_pct) : null
  return (
    <Card
      label="Distância da meta"
      info="desvioMeta"
      value={drift != null ? formatPoints(drift) : null}
      tone={allocation != null && outOfRange(allocation) ? 'text-amber-300' : undefined}
    >
      {allocation != null &&
        drift != null &&
        `${outOfRange(allocation) ? 'fora' : 'dentro'} da tolerância de ${formatPoints(Number(allocation.drift_tolerance_pct))}`}
    </Card>
  )
}
