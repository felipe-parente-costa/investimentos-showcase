import type { RiskGroup, RiskOverall, RiskResponse } from '../api/client'
import { formatDate, formatMoney, formatPercent, formatSignedPercent, minus } from '../lib/format'
import { periodPhrase, type Period } from '../lib/periods'
import Info from './Info'

const CARD = 'rounded-xl border border-slate-800 bg-slate-900 p-4 sm:p-6'
const LISTED = 5

function days(count: number): string {
  return `${count} ${count === 1 ? 'dia' : 'dias'}`
}

function positive(value: string): string {
  return formatMoney(String(Math.abs(Number(value))))
}

function byRisk(groups: RiskGroup[]): RiskGroup[] {
  return groups
    .filter((g) => g.risk_contribution_pct != null)
    .sort((a, b) => (b.risk_contribution_pct ?? 0) - (a.risk_contribution_pct ?? 0))
}

// A tela em três frases: o que já aconteceu, o que é um dia ruim e de onde
// vem o risco. Percentuais e reais do mesmo cálculo dos cartões abaixo.
function sentence(o: RiskOverall, groups: RiskGroup[], period: Period): string {
  const parts: string[] = []
  if (o.max_drawdown_pct != null) {
    const now = o.current_drawdown_pct ?? 0
    const worst = formatPercent(Math.abs(o.max_drawdown_pct))
    parts.push(
      now < -0.0005
        ? `${periodPhrase(period)}, a maior queda foi de ${worst}, e hoje a carteira está ${formatPercent(Math.abs(now))} abaixo do pico.`
        : `${periodPhrase(period)}, a maior queda foi de ${worst}, e a carteira já voltou ao pico.`,
    )
  }
  if (o.var_hist_95_brl != null) {
    parts.push(`Em 1 de cada 20 pregões, a perda passa de ${positive(o.var_hist_95_brl)}.`)
  }
  const top = byRisk(groups)[0]
  if (top?.risk_contribution_pct != null) {
    parts.push(
      `O que mais pesa no risco é ${top.label}: ${formatPercent(top.weight_pct)} do dinheiro e ${formatPercent(top.risk_contribution_pct)} da oscilação.`,
    )
  }
  return parts.join(' ')
}

function Scenarios({ data }: { data: RiskResponse }) {
  const losses = data.stress_scenarios.filter((s) => s.impact_brl != null)
  const largest = Math.max(...losses.map((s) => Math.abs(Number(s.impact_brl))), 1)
  return (
    <section className={CARD}>
      <h3 className="text-section">
        Se o mercado virar
        <Info term="estresse" />
      </h3>
      {losses.length === 0 && (
        <p className="mt-3 text-sm text-slate-500">Sem exposição para simular cenários.</p>
      )}
      <ul className="mt-3 divide-y divide-slate-800/60 text-sm">
        {losses.map((s) => {
          const impact = Number(s.impact_brl)
          return (
            <li key={s.key} className="py-2">
              <div className="flex items-baseline justify-between gap-3">
                <span className="text-slate-300">{minus(s.label)}</span>
                <span
                  className={`tabular-nums ${impact < 0 ? 'text-red-400' : 'text-green-400'}`}
                >
                  {impact > 0 ? '+' : ''}
                  {formatMoney(s.impact_brl)}
                  <span className="ml-2 text-xs text-slate-500">
                    {s.impact_pct != null && formatSignedPercent(s.impact_pct)}
                  </span>
                </span>
              </div>
              <span
                aria-hidden="true"
                className={`mt-1.5 block h-1.5 rounded-r ${impact < 0 ? 'bg-red-400' : 'bg-green-400'}`}
                style={{ width: `max(${(Math.abs(impact) / largest) * 100}%, 2px)` }}
              />
            </li>
          )
        })}
      </ul>
      <p className="mt-2 text-xs text-slate-500">
        Cada linha mexe só na parte da carteira exposta àquele mercado.
      </p>
    </section>
  )
}

function WorstFall({ o }: { o: RiskOverall }) {
  const now = o.current_drawdown_pct
  const under = now != null && now < -0.0005
  return (
    <section className={CARD}>
      <h3 className="text-section">
        Maior queda
        <Info term="drawdown" />
      </h3>
      <p className="mt-3 text-2xl font-semibold tabular-nums">
        {o.max_drawdown_pct != null ? formatPercent(o.max_drawdown_pct) : '—'}
      </p>
      <p className="mt-1 text-sm text-slate-400">
        {o.max_drawdown_duration_days != null && `${days(o.max_drawdown_duration_days)} do pico ao fundo`}
        {o.max_drawdown_date && `, em ${formatDate(o.max_drawdown_date)}`}
      </p>
      <dl className="mt-4 space-y-2 border-t border-slate-800 pt-3 text-sm">
        <div className="flex items-baseline justify-between gap-3">
          <dt className="text-slate-400">Hoje, abaixo do pico</dt>
          <dd className="tabular-nums">
            {now == null ? '—' : under ? formatPercent(now) : 'no pico'}
          </dd>
        </div>
        {under && o.current_drawdown_days != null && (
          <div className="flex items-baseline justify-between gap-3">
            <dt className="text-slate-400">Há quanto tempo</dt>
            <dd className="tabular-nums">{days(o.current_drawdown_days)}</dd>
          </div>
        )}
        <div className="flex items-baseline justify-between gap-3">
          <dt className="text-slate-400">
            Um dia ruim (1 em 20)
            <Info term="var95" />
          </dt>
          <dd className="tabular-nums">
            {o.var_hist_95_brl != null ? formatMoney(o.var_hist_95_brl) : '—'}
          </dd>
        </div>
      </dl>
    </section>
  )
}

function Concentration({ groups, onOpen }: { groups: RiskGroup[]; onOpen: () => void }) {
  const ranked = byRisk(groups).slice(0, LISTED)
  const largest = Math.max(
    ...ranked.map((g) => Math.max(g.weight_pct, g.risk_contribution_pct ?? 0)),
    0.0001,
  )
  return (
    <section className={CARD}>
      <h3 className="text-section">
        De onde vem o risco
        <Info term="contribuicaoRisco" />
      </h3>
      <div className="mt-2 flex gap-4 text-xs text-slate-400">
        <span className="flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-sm bg-slate-300" /> Parte do risco
        </span>
        <span className="flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-sm bg-slate-600" /> Parte do dinheiro
        </span>
      </div>
      <ul className="mt-3 space-y-3 text-sm">
        {ranked.map((g) => {
          const risk = g.risk_contribution_pct ?? 0
          return (
            <li key={g.key}>
              <div className="flex items-baseline justify-between gap-3">
                <span className="min-w-0 truncate text-slate-300">{g.label}</span>
                <span className="shrink-0 tabular-nums">
                  {formatPercent(risk)}
                  <span className="text-slate-500"> · {formatPercent(g.weight_pct)}</span>
                </span>
              </div>
              <div aria-hidden="true" className="mt-1 space-y-0.5">
                <span
                  className="block h-1.5 rounded-r bg-slate-300"
                  style={{ width: `max(${(Math.max(risk, 0) / largest) * 100}%, 2px)` }}
                />
                <span
                  className="block h-1.5 rounded-r bg-slate-600"
                  style={{ width: `${(g.weight_pct / largest) * 100}%` }}
                />
              </div>
            </li>
          )
        })}
      </ul>
      <button
        type="button"
        onClick={onOpen}
        className="mt-4 text-caption text-sky-400 hover:underline"
      >
        Ver todos os setores
      </button>
    </section>
  )
}

export default function RiskOverview({
  data,
  period,
  onOpenConcentration,
}: {
  data: RiskResponse
  period: Period
  onOpenConcentration: () => void
}) {
  const summary = sentence(data.overall, data.groups, period)
  return (
    <>
      {summary && <p className="max-w-4xl text-base text-slate-200">{summary}</p>}
      <div className="grid gap-4 lg:grid-cols-3">
        <WorstFall o={data.overall} />
        <Scenarios data={data} />
        <Concentration groups={data.groups} onOpen={onOpenConcentration} />
      </div>
    </>
  )
}
