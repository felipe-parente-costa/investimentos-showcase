import { useEffect, useMemo, useState } from 'react'
import { getRisk, type RiskGroupBy, type RiskResponse } from '../api/client'
import RiskSummaryCards from '../components/RiskSummaryCards'
import DrawdownChart from '../components/DrawdownChart'
import RollingVolatilityChart from '../components/RollingVolatilityChart'
import ReturnHistogram from '../components/ReturnHistogram'
import RiskOverview from '../components/RiskOverview'
import StressScenarios from '../components/StressScenarios'
import RiskGroupsSection from '../components/RiskGroupsSection'
import RiskReturnScatter from '../components/RiskReturnScatter'
import BenchmarkComparison from '../components/BenchmarkComparison'
import FixedIncomeRiskCard from '../components/FixedIncomeRiskCard'
import CorrelationExplorer from '../components/CorrelationExplorer'
import CapmSection from '../components/CapmSection'
import PeriodPicker from '../components/PeriodPicker'
import { SkeletonChart } from '../components/Skeleton'
import { formatMoment } from '../lib/format'
import { loadLast, saveLast } from '../lib/lastResult'
import { isCustomPeriod, usePeriod } from '../lib/periods'

// A seção era uma rolagem só de ~5.500 px. Abas por pergunta: como a
// carteira oscila, como se compara ao mercado, onde o risco se concentra e
// o que anda junto. O período vale para todas; a aba escolhida é lembrada
// neste navegador.
type RiskTab = 'resumo' | 'mercado' | 'concentracao' | 'correlacao'
const TABS: { value: RiskTab; label: string }[] = [
  { value: 'resumo', label: 'Resumo' },
  { value: 'mercado', label: 'Contra o mercado' },
  { value: 'concentracao', label: 'Concentração' },
  { value: 'correlacao', label: 'Correlação' },
]
const CAPM_SEGMENTS = ['br_total', 'br_stock', 'br_fii', 'us']
const TAB_KEY = 'lastro-risco-aba'

function storedTab(): RiskTab {
  try {
    const value = window.localStorage.getItem(TAB_KEY)
    return TABS.some((tab) => tab.value === value) ? (value as RiskTab) : 'resumo'
  } catch {
    return 'resumo'
  }
}

export default function Risco() {
  const [tab, setTabState] = useState<RiskTab>(storedTab)
  const [period, setPeriod] = usePeriod()
  const [groupBy, setGroupBy] = useState<RiskGroupBy>('sector')
  const key = `risco:${period}:${groupBy}`
  // `at` só enquanto o que está na tela é o resultado guardado.
  const [shown, setShown] = useState<{ key: string; data: RiskResponse; at: string | null } | null>(
    null,
  )
  const [failedKey, setFailedKey] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    getRisk({ period, groupBy })
      .then((response) => {
        // Uma data escolhida à mão não se repete: guardar encheria o navegador.
        if (!isCustomPeriod(period)) saveLast(key, response)
        if (!cancelled) {
          setShown({ key, data: response, at: null })
          setFailedKey(null)
        }
      })
      .catch(() => {
        if (!cancelled) setFailedKey(key)
      })
    return () => {
      cancelled = true
    }
  }, [period, groupBy, key])

  // O cálculo leva alguns segundos: até ele chegar, a tela mostra o último
  // resultado desta mesma janela, com a hora em que foi feito.
  const saved = useMemo(() => loadLast<RiskResponse>(key), [key])
  const current =
    shown?.key === key ? shown : saved ? { key, data: saved.data, at: saved.savedAt } : shown
  const data = current?.data ?? null
  const failed = failedKey === key
  const error = failed && data === null

  function setTab(next: RiskTab) {
    setTabState(next)
    try {
      window.localStorage.setItem(TAB_KEY, next)
    } catch {
      // sem armazenamento: a aba só não é lembrada
    }
  }

  return (
    <main className="mx-auto max-w-6xl space-y-4 p-4 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-xl font-semibold">Risco</h2>
          <p className="mt-1 text-sm text-slate-400">
            Quanto a carteira oscila, quanto já caiu, onde o risco se concentra.
          </p>
          {data !== null && (failed || current?.key !== key || current.at) && (
            <p role="status" className="mt-1 text-xs text-slate-400">
              {failed
                ? 'Não foi possível recalcular agora. '
                : 'Recalculando… '}
              {current?.key === key && current.at
                ? `Mostrando o resultado de ${formatMoment(current.at)}.`
                : 'Os números abaixo são da janela anterior.'}
            </p>
          )}
        </div>
        <PeriodPicker value={period} onChange={setPeriod} />
      </div>

      {error && (
        <div className="rounded-xl border border-red-900 bg-alarm p-4 text-sm text-red-300">
          Não foi possível carregar as métricas de risco.
        </div>
      )}

      {!error && data === null && (
        <div className="space-y-4">
          <div className="rounded-xl border border-slate-800 bg-slate-900 p-6">
            <SkeletonChart />
          </div>
        </div>
      )}

      <div role="tablist" className="flex flex-wrap gap-x-1 border-b border-slate-800">
        {TABS.map((item) => (
          <button
            key={item.value}
            type="button"
            role="tab"
            aria-selected={tab === item.value}
            onClick={() => setTab(item.value)}
            className={`-mb-px border-b-2 px-3 py-2 text-sm transition-colors ${
              tab === item.value
                ? 'border-sky-500 text-slate-100'
                : 'border-transparent text-slate-400 hover:text-slate-200'
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      {!error && data !== null && (
        <>
          {tab === 'resumo' && (
            <>
              <RiskOverview
                data={data}
                // A janela do que está na tela, que pode ainda ser a anterior.
                period={current?.key.split(':')[1] ?? period}
                onOpenConcentration={() => setTab('concentracao')}
              />
              <DrawdownChart points={data.drawdown_series} error={false} />

              {/* Tudo o que um relatório profissional traz continua a um clique. */}
              <details className="group">
                <summary className="cursor-pointer rounded-xl border border-slate-800 bg-slate-900 px-4 py-3 text-sm text-slate-300 hover:bg-slate-800/40 sm:px-6">
                  <span className="font-semibold text-slate-200">Detalhes técnicos</span>
                  <span className="text-slate-500">
                    {' '}
                    · volatilidade, Sharpe, VaR, beta, concentração, distribuição dos retornos
                  </span>
                </summary>
                <div className="mt-4 space-y-4">
                  <RiskSummaryCards
                    overall={data.overall}
                    periodLabel={data.period_label}
                    varHorizons={data.var_horizons}
                  />
                  <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                    <RollingVolatilityChart
                      points21d={data.rolling_volatility_21d}
                      points63d={data.rolling_volatility_63d}
                      error={false}
                    />
                    <ReturnHistogram
                      returns={data.daily_returns}
                      error={false}
                      skewness={data.overall.skewness}
                      kurtosisExcess={data.overall.kurtosis_excess}
                    />
                  </div>
                  <StressScenarios scenarios={data.stress_scenarios} />
                </div>
              </details>
            </>
          )}

          {tab === 'mercado' && (
            <>
              <BenchmarkComparison
                comparisons={data.benchmark_comparison}
                periodLabel={data.period_label}
              />
              {data.benchmark_comparison.length === 0 && (
                <p className="text-sm text-slate-500">
                  A comparação mês a mês com IBOV e S&P 500 pede uma janela de 12 meses ou mais.
                </p>
              )}

              <RiskReturnScatter
                data={data.risk_return}
                groupBy={groupBy}
                onGroupByChange={setGroupBy}
                periodLabel={data.period_label}
              />

              <CapmSection segmentKeys={CAPM_SEGMENTS} period={period} />
            </>
          )}

          {tab === 'concentracao' && (
            <>
              <RiskGroupsSection
                groups={data.groups}
                groupCorrelation={data.group_correlation}
                coveragePct={data.risk_universe_coverage_pct}
                groupBy={groupBy}
                onGroupByChange={setGroupBy}
                error={false}
                period={period}
              />

              <FixedIncomeRiskCard data={data.fixed_income ?? undefined} />
            </>
          )}

          {tab === 'correlacao' && (
            <CorrelationExplorer groupCorrelation={data.group_correlation} groupBy={groupBy} period={period} />
          )}

          {data.warnings.length > 0 && (
            <details className="rounded-xl border border-slate-800 bg-slate-900/60 px-4 py-2.5 text-xs text-slate-400">
              <summary className="cursor-pointer">
                {data.warnings.length} {data.warnings.length === 1 ? 'nota' : 'notas'} sobre o cálculo
              </summary>
              <ul className="mt-2 list-inside list-disc space-y-1">
                {data.warnings.map((warning) => (
                  <li key={warning}>{warning}</li>
                ))}
              </ul>
            </details>
          )}
        </>
      )}
    </main>
  )
}
