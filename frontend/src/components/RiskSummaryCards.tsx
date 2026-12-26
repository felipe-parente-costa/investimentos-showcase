import { useState, type ReactNode } from 'react'
import type { RiskOverall, VarHorizon } from '../api/client'
import { formatMoney, formatPercent, minus } from '../lib/format'
import { Stat, StatGrid } from './Stat'

const coefFormatter = new Intl.NumberFormat('pt-BR', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
})

const intFormatter = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 1 })

function signedColor(value: number | null): string {
  if (value == null || value === 0) return 'text-slate-200'
  return value > 0 ? 'text-green-400' : 'text-red-400'
}

function Group({
  title,
  children,
  headerRight,
}: {
  title: string
  children: ReactNode
  headerRight?: ReactNode
}) {
  return (
    <div>
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs font-medium uppercase tracking-wide text-slate-500">
          {title}
        </p>
        {headerRight}
      </div>
      <StatGrid>{children}</StatGrid>
    </div>
  )
}

interface Props {
  overall: RiskOverall
  periodLabel: string
  varHorizons: VarHorizon[]
}

export default function RiskSummaryCards({ overall, periodLabel, varHorizons }: Props) {
  const o = overall
  const notEnoughData = o.observations < 20
  // Horizon (how long the loss has to happen in) is a different knob from
  // the window above (how much history feeds the estimate). Default 1 day.
  const [horizonDays, setHorizonDays] = useState(1)
  const horizon = varHorizons.find((h) => h.days === horizonDays) ?? varHorizons[0]
  const v = horizon ?? {
    var_hist_95_pct: o.var_hist_95_pct,
    var_hist_99_pct: o.var_hist_99_pct,
    cvar_hist_95_pct: o.cvar_hist_95_pct,
    var_hist_95_brl: o.var_hist_95_brl,
    cvar_hist_95_brl: o.cvar_hist_95_brl,
  }

  return (
    <div className="space-y-5 rounded-xl border border-slate-800 bg-slate-900 p-6">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="text-section">Indicadores da carteira</p>
        <p className="text-xs text-slate-500">
          Janela: {periodLabel} · {o.observations} retornos diários
          {o.total_value_brl != null && ` · ${formatMoney(o.total_value_brl)}`}
        </p>
      </div>

      {notEnoughData && (
        <p className="rounded-md border border-amber-900/60 bg-notice px-3 py-2 text-xs text-amber-300">
          Poucos retornos diários nesta janela (mínimo 20) — volatilidade, Sharpe, Sortino,
          VaR/CVaR, beta e tracking error ficam indisponíveis até haver histórico suficiente.
        </p>
      )}

      <Group title="Risco e retorno ajustado">
        <Stat label="Volatilidade anualizada" info="volatilidade">
          {o.volatility_annual_pct != null ? formatPercent(o.volatility_annual_pct) : '—'}
        </Stat>
        <Stat label="Sharpe" info="sharpe" hint="vs. CDI">
          <span className={signedColor(o.sharpe)}>
            {o.sharpe != null ? minus(coefFormatter.format(o.sharpe)) : '—'}
          </span>
        </Stat>
        <Stat label="Sortino" info="sortino" hint="vs. CDI, downside">
          <span className={signedColor(o.sortino)}>
            {o.sortino != null ? minus(coefFormatter.format(o.sortino)) : '—'}
          </span>
        </Stat>
      </Group>

      <Group
        title="Perdas extremas (dia de pregão)"
        headerRight={
          varHorizons.length > 0 ? (
            <div className="flex items-center gap-1">
              <span className="text-xs normal-case text-slate-500">Horizonte:</span>
              {varHorizons.map((h) => (
                <button
                  key={h.days}
                  type="button"
                  onClick={() => setHorizonDays(h.days)}
                  className={`rounded-md px-2 py-0.5 text-xs ${
                    horizonDays === h.days
                      ? 'bg-slate-700 text-slate-100'
                      : 'text-slate-400 hover:bg-slate-800'
                  }`}
                >
                  {h.label}
                </button>
              ))}
            </div>
          ) : undefined
        }
      >
        <Stat label="VaR histórico 95%" info="var95" hint={horizon?.label}>
          {v.var_hist_95_pct != null ? formatPercent(v.var_hist_95_pct) : '—'}
        </Stat>
        <Stat label="VaR histórico 99%" info="var99" hint={horizon?.label}>
          {v.var_hist_99_pct != null ? formatPercent(v.var_hist_99_pct) : '—'}
        </Stat>
        <Stat label="CVaR 95%" info="cvar" hint="perda média além do VaR">
          {v.cvar_hist_95_pct != null ? formatPercent(v.cvar_hist_95_pct) : '—'}
        </Stat>
        <Stat label="VaR paramétrico 95%" info="varParametrico" hint="normal">
          {o.var_parametric_95_pct != null ? formatPercent(o.var_parametric_95_pct) : '—'}
        </Stat>
        <Stat label="VaR 95% em R$" hint={horizon?.label}>
          {v.var_hist_95_brl != null ? formatMoney(v.var_hist_95_brl) : '—'}
        </Stat>
        <Stat label="CVaR 95% em R$" hint={horizon?.label}>
          {v.cvar_hist_95_brl != null ? formatMoney(v.cvar_hist_95_brl) : '—'}
        </Stat>
        <p className="col-span-2 text-xs text-slate-500 sm:col-span-3 lg:col-span-4">
          VaR, CVaR, assimetria e curtose usam os {o.trading_observations} dias de
          negociação da janela, não os {o.observations} dias corridos: "um dia" num
          relatório de risco é um dia de pregão, e incluir fim de semana empurra o
          quantil para o meio da distribuição. Volatilidade e Sharpe acima seguem na
          série cheia — lá o fim de semana carrega retorno de cripto que não pode ser
          descartado.
        </p>
        {horizonDays > 1 && (
          <p className="col-span-2 text-xs text-slate-500 sm:col-span-3 lg:col-span-4">
            Horizonte de {horizon?.label} pela regra da raiz do tempo (VaR₁ × √{horizonDays}),
            que supõe retornos independentes e ignora a tendência — vale para poucos dias,
            não para meses longos. A perda de 1 dia é a medida direta.
          </p>
        )}
      </Group>

      <Group title="Sensibilidade a mercado">
        <Stat label="Beta vs. IBOV" info="beta">
          {o.beta_ibov != null ? minus(coefFormatter.format(o.beta_ibov)) : '—'}
        </Stat>
        <Stat label="Beta vs. S&P 500" info="beta">
          {o.beta_sp500 != null ? minus(coefFormatter.format(o.beta_sp500)) : '—'}
        </Stat>
        <Stat label="Tracking error" info="trackingError" hint="vs. CDI">
          {o.tracking_error_cdi_pct != null ? formatPercent(o.tracking_error_cdi_pct) : '—'}
        </Stat>
      </Group>

      <Group title="Concentração e exposição">
        <Stat label="Nº efetivo de posições" info="posicoesEfetivas" hint="1 / HHI">
          {o.effective_positions != null ? intFormatter.format(o.effective_positions) : '—'}
        </Stat>
        <Stat label="Top 5 posições">
          {o.top5_concentration_pct != null ? formatPercent(o.top5_concentration_pct) : '—'}
        </Stat>
        <Stat
          label="Índice de diversificação" info="diversificacao"
          hint="1,0 = sem benefício; maior = melhor"
        >
          {o.diversification_ratio != null ? minus(coefFormatter.format(o.diversification_ratio)) : '—'}
        </Stat>
        <Stat label="HHI por instituição" info="hhiInstituicao" hint="risco de custódia">
          {o.hhi_institution != null ? minus(coefFormatter.format(o.hhi_institution)) : '—'}
        </Stat>
        <Stat label="Exposição direta a USD" info="exposicaoUsd">
          {o.usd_direct_exposure_pct != null ? formatPercent(o.usd_direct_exposure_pct) : '—'}
        </Stat>
      </Group>
    </div>
  )
}
