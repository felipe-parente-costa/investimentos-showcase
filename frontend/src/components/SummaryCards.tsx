import type { PortfolioResponse, ReturnWindow } from '../api/client'
import { STATIC_DEMO } from '../api/staticDemo'
import { formatMoney, formatPercent, formatSignedPercent } from '../lib/format'

interface Props {
  portfolio: PortfolioResponse
  returns: ReturnWindow[]
}

function changeColor(value: number): string {
  if (value > 0) return 'text-green-400'
  if (value < 0) return 'text-red-400'
  return 'text-slate-300'
}

export default function SummaryCards({ portfolio, returns }: Props) {
  // In the frozen showcase every quote is stale by construction — the
  // bundle has a date and the banner says so — and an amber warning there
  // reads as a defect instead of the truth.
  const anyStale =
    !STATIC_DEMO && (portfolio.fx_stale || portfolio.positions.some((p) => p.quote_stale))
  const dayChange =
    portfolio.day_change_brl != null ? Number(portfolio.day_change_brl) : null
  const sinceStart = returns.find((w) => w.key === 'max') ?? null
  const lastYear = returns.find((w) => w.key === '12m') ?? null
  // O mês até hoje: variação de mercado (sem os aportes) e, embaixo, a do
  // patrimônio, que os inclui.
  const month = returns.find((w) => w.key === 'month') ?? null
  const monthGain = month != null ? Number(month.gain_brl) : null
  const monthPatrimony =
    month != null ? Number(month.gain_brl) + Number(month.net_contributions_brl) : null
  // Retorno simples, o "clássico" das corretoras: quanto as posições de
  // hoje valem acima do que custaram. Mesmos dois números da barra de
  // composição do patrimônio; não vê ganho já realizado nem proventos.
  // Quanto o patrimônio de hoje está acima (ou abaixo) do que os mesmos
  // aportes teriam virado no CDI.
  const cdiEdge =
    sinceStart?.cdi_value_brl != null
      ? Number(portfolio.total_market_value_brl) - Number(sinceStart.cdi_value_brl)
      : null
  const cost = portfolio.segment_summaries.reduce((sum, s) => sum + Number(s.cost_brl), 0)
  const simpleReturn =
    cost > 0 ? (Number(portfolio.total_market_value_brl) - cost) / cost : null

  return (
    <div className="space-y-6">
      {/* Herói: o número mais importante do app, sozinho e em destaque máximo. */}
      <div className="rounded-xl border border-slate-800 bg-slate-900 p-4 sm:p-6">
        <p className="text-caption text-slate-400">Patrimônio total</p>
        <p className="mt-1 text-hero">
          {formatMoney(portfolio.total_market_value_brl)}
        </p>
        {dayChange != null && (
          <p
            className={`mt-2 text-body tabular-nums ${changeColor(dayChange)}`}
            title="BR e Tesouro: variação sobre o fechamento anterior; EUA e Cripto: intradiário (5 min)"
          >
            {dayChange > 0 && '+'}
            {formatMoney(portfolio.day_change_brl)}
            {portfolio.day_change_pct != null &&
              ` (${formatSignedPercent(Number(portfolio.day_change_pct))})`}
            <span className="text-slate-500"> última sessão</span>
          </p>
        )}
        <p className="mt-2 text-caption text-slate-500">
          {portfolio.positions.length} posições abertas
          {portfolio.usd_brl_rate && ` · PTAX ${formatMoney(portfolio.usd_brl_rate)}`}
        </p>
        {anyStale && (
          <p className="mt-1 text-caption text-amber-400">Cotações desatualizadas</p>
        )}
      </div>

      {/* Métricas secundárias: peso menor que o herói. Duas fileiras —
          rentabilidade em cima, mês e proventos embaixo — na largura toda:
          com quatro leituras de retorno o quarteto estreito espremia os
          valores contra a borda. */}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4 lg:gap-6">
        {/* Rentabilidade em três leituras, da mais fiel ao bolso à mais
            comparável com índice. A TIR vem primeiro: é a taxa anual que
            leva cada aporte, na sua data, ao patrimônio de hoje. */}
        <div
          className="rounded-xl border border-slate-800 bg-slate-900 p-4 sm:p-6"
          title="Taxa interna de retorno: a taxa anual que leva cada aporte, na data em que foi feito, ao patrimônio de hoje (o do topo, a cotações ao vivo). É quanto o seu dinheiro rendeu por ano."
        >
          <p className="text-caption text-slate-400">Rentabilidade (TIR)</p>
          {sinceStart?.irr_annual_pct == null ? (
            <p className="mt-1 text-lg font-semibold sm:text-xl text-slate-500">—</p>
          ) : (
            <p
              className={`mt-1 text-lg font-semibold sm:text-xl tabular-nums ${changeColor(sinceStart.irr_annual_pct)}`}
            >
              {formatSignedPercent(sinceStart.irr_annual_pct)}
              <span className="ml-1 text-caption font-normal text-slate-500">a.a.</span>
            </p>
          )}
          <p className="mt-1 text-caption text-slate-500">
            desde o início
            {lastYear?.irr_annual_pct != null &&
              ` · 12 meses ${formatSignedPercent(lastYear.irr_annual_pct)}`}
          </p>
        </div>

        <div
          className="rounded-xl border border-slate-800 bg-slate-900 p-4 sm:p-6"
          title="Os mesmos aportes e saídas, nas mesmas datas e valores, aplicados no CDI. É a comparação justa para a TIR: o CDI acumulado do período é uma rentabilidade ponderada pelo tempo e ignora quando o dinheiro entrou."
        >
          <p className="text-caption text-slate-400">No CDI, mesmos aportes</p>
          {sinceStart?.cdi_irr_annual_pct == null ? (
            <p className="mt-1 text-lg font-semibold sm:text-xl text-slate-500">—</p>
          ) : (
            <p className="mt-1 text-lg font-semibold sm:text-xl tabular-nums text-slate-200">
              {formatSignedPercent(sinceStart.cdi_irr_annual_pct)}
              <span className="ml-1 text-caption font-normal text-slate-500">a.a.</span>
            </p>
          )}
          <p className="mt-1 text-caption text-slate-500">
            desde o início
            {lastYear?.cdi_irr_annual_pct != null &&
              ` · 12 meses ${formatSignedPercent(lastYear.cdi_irr_annual_pct)}`}
          </p>
          <p className="text-caption text-slate-500">
            {sinceStart?.cdi_value_brl != null ? (
              <>
                seria {formatMoney(sinceStart.cdi_value_brl)}
                {cdiEdge != null && (
                  <span className={changeColor(cdiEdge)}>
                    {' · você '}
                    {cdiEdge > 0 ? '+' : cdiEdge < 0 ? '−' : ''}
                    {formatMoney(String(Math.abs(cdiEdge)))}
                  </span>
                )}
              </>
            ) : null}
          </p>
        </div>

        <div
          className="rounded-xl border border-slate-800 bg-slate-900 p-4 sm:p-6"
          title="Patrimônio de hoje menos tudo o que foi aportado, líquido de vendas e proventos sacados. Inclui valorização, ganho já realizado e proventos."
        >
          <p className="text-caption text-slate-400">Ganho total</p>
          {sinceStart == null ? (
            <p className="mt-1 text-lg font-semibold sm:text-xl text-slate-500">—</p>
          ) : (
            <p
              className={`mt-1 text-lg font-semibold sm:text-xl tabular-nums ${changeColor(Number(sinceStart.gain_brl))}`}
            >
              {Number(sinceStart.gain_brl) > 0 && '+'}
              {formatMoney(sinceStart.gain_brl)}
            </p>
          )}
          <p className="mt-1 text-caption text-slate-500">
            {sinceStart != null
              ? `sobre ${formatMoney(sinceStart.net_contributions_brl)} aportados (líquido)`
              : 'desde o início'}
          </p>
        </div>

        <div
          className="rounded-xl border border-slate-800 bg-slate-900 p-4 sm:p-6"
          title="Quanto as posições de hoje valem acima do que custaram. Não inclui ganho já realizado nem proventos."
        >
          <p className="text-caption text-slate-400">Retorno simples</p>
          {simpleReturn == null ? (
            <p className="mt-1 text-lg font-semibold sm:text-xl text-slate-500">—</p>
          ) : (
            <p
              className={`mt-1 text-lg font-semibold sm:text-xl tabular-nums ${changeColor(simpleReturn)}`}
            >
              {formatSignedPercent(simpleReturn)}
            </p>
          )}
          <p className="mt-1 text-caption text-slate-500">
            valorização sobre o custo das posições
          </p>
        </div>

        <div
          className="rounded-xl border border-slate-800 bg-slate-900 p-4 sm:p-6"
          title="Retorno ponderado pelo tempo: ignora o tamanho e a data dos aportes. É a medida comparável com CDI, IBOV e S&P 500 — a dos gráficos de rentabilidade e da seção Risco —, por isso vai até o último fechamento, como os índices."
        >
          <p className="text-caption text-slate-400">Estratégia (TWR)</p>
          {sinceStart == null ? (
            <p className="mt-1 text-lg font-semibold sm:text-xl text-slate-500">—</p>
          ) : (
            <p
              className={`mt-1 text-lg font-semibold sm:text-xl tabular-nums ${changeColor(sinceStart.twr_pct)}`}
            >
              {formatSignedPercent(sinceStart.twr_pct)}
            </p>
          )}
          <p className="mt-1 text-caption text-slate-500">
            desde o início
            {sinceStart?.twr_annual_pct != null &&
              ` · ${formatSignedPercent(sinceStart.twr_annual_pct)} a.a.`}
          </p>
        </div>

        <div
          className="rounded-xl border border-slate-800 bg-slate-900 p-4 sm:p-6"
          title="Variação de mercado do mês: o patrimônio de hoje menos o do fim do mês anterior, sem os aportes (proventos contam como ganho). O percentual pesa cada aporte pelo tempo que ficou investido no mês. Embaixo, a variação do patrimônio, que inclui os aportes."
        >
          <p className="text-caption text-slate-400">Variação no mês</p>
          {month == null || monthGain == null ? (
            <p className="mt-1 text-lg font-semibold sm:text-xl text-slate-500">—</p>
          ) : (
            <>
              <p
                className={`mt-1 text-lg font-semibold sm:text-xl tabular-nums ${changeColor(monthGain)}`}
              >
                {monthGain > 0 && '+'}
                {formatMoney(month.gain_brl)}
              </p>
              <p className="mt-1 text-caption text-slate-500">
                {month.dietz_pct != null ? `${formatSignedPercent(month.dietz_pct)} de mercado` : 'de mercado'}
                {monthPatrimony != null &&
                  ` · patrimônio ${monthPatrimony > 0 ? '+' : monthPatrimony < 0 ? '−' : ''}${formatMoney(String(Math.abs(monthPatrimony)))}`}
              </p>
            </>
          )}
        </div>

        <div className="rounded-xl border border-slate-800 bg-slate-900 p-4 sm:p-6">
          <p className="text-caption text-slate-400">Dividendos no ano</p>
          <p className="mt-1 text-lg font-semibold sm:text-xl tabular-nums text-green-400">
            {formatMoney(portfolio.income_ytd_brl)}
          </p>
          <p className="mt-1 text-caption text-slate-500">
            dividendos, JCP e rendimentos
          </p>
        </div>

        <div className="rounded-xl border border-slate-800 bg-slate-900 p-4 sm:p-6">
          <p className="text-caption text-slate-400">DY da carteira (12m)</p>
          <p
            className="mt-1 text-lg font-semibold sm:text-xl tabular-nums text-green-400"
            title="Renda dos últimos 12 meses ÷ patrimônio atual"
          >
            {portfolio.dy_12m_pct != null
              ? formatPercent(Number(portfolio.dy_12m_pct))
              : '—'}
          </p>
          <p className="mt-1 text-caption text-slate-500">
            {formatMoney(portfolio.income_12m_brl)} em 12 meses
          </p>
        </div>
      </div>
    </div>
  )
}
