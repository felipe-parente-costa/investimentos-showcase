import { useEffect, useState, type FormEvent } from 'react'
import {
  CartesianGrid,
  Label,
  LabelList,
  ResponsiveContainer,
  Scatter,
  ScatterChart,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import { getFrontier, type Frontier, type FrontierPortfolio, type PlanningClass } from '../api/client'
import { STATIC_DEMO } from '../api/staticDemo'
import { SECTION_COLORS } from '../lib/colors'
import { decimalToInput, formatDate, formatPercent, normalizeDecimal } from '../lib/format'
import type { TermKey } from '../lib/glossary'
import Info from './Info'
import PlanningNotes from './PlanningNotes'
import { SkeletonChart } from './Skeleton'

const CAPS = [0.4, 0.6, 0.8, 1]
const TERMS: Partial<Record<FrontierPortfolio['key'], TermKey>> = {
  min_variance: 'minimaVariancia',
  risk_parity: 'paridadeRisco',
  max_sharpe: 'sharpe',
}
const ORDER: FrontierPortfolio['key'][] = ['current', 'target', 'min_variance', 'risk_parity', 'max_sharpe']

interface Dot {
  x: number
  y: number
  label: string
}

function dot(p: FrontierPortfolio): Dot {
  return {
    x: p.volatility_annual_pct,
    y: p.expected_return_annual_pct,
    // Espaço que não quebra: o rótulo do gráfico fica numa linha só.
    label: p.label.replace(/ /g, '\u00a0'),
  }
}

function percentInput(value: number): string {
  return decimalToInput((value * 100).toFixed(1))
}

export default function FrontierSection() {
  const [cap, setCap] = useState(0.6)
  const [own, setOwn] = useState<Partial<Record<PlanningClass, number>>>({})
  const [data, setData] = useState<Frontier | null>(null)
  const [fields, setFields] = useState<Partial<Record<PlanningClass, string>>>({})
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    getFrontier(cap, own)
      .then((result) => {
        if (cancelled) return
        setData(result)
        setFields(
          Object.fromEntries(
            result.classes.map((c) => [c.key, percentInput(c.expected_return_annual_pct)]),
          ),
        )
        setError(null)
      })
      .catch(() => !cancelled && setError('Não foi possível calcular a fronteira.'))
      .finally(() => !cancelled && setLoading(false))
    return () => {
      cancelled = true
    }
  }, [cap, own])

  function submit(event: FormEvent) {
    event.preventDefault()
    if (!data) return
    const next = { ...own }
    for (const c of data.classes) {
      const text = fields[c.key] ?? ''
      if (text === percentInput(c.expected_return_annual_pct)) continue
      const value = Number(normalizeDecimal(text) ?? NaN)
      if (!(value > -90 && value < 200)) {
        setError(`${c.label}: informe um retorno entre −90% e 200% ao ano.`)
        return
      }
      next[c.key] = value / 100
    }
    setLoading(true)
    setOwn(next)
  }

  const portfolios = ORDER.flatMap((key) => data?.portfolios.find((p) => p.key === key) ?? [])
  const current = portfolios.find((p) => p.key === 'current')
  const calmest = portfolios.find((p) => p.key === 'min_variance')

  return (
    <section className="rounded-xl border border-slate-800 bg-slate-900 p-4 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <p className="text-section">
          Combinações entre as classes
          <Info term="fronteira" />
        </p>
        <label className="flex items-center gap-2 text-xs text-slate-400">
          Teto por classe
          <select
            value={cap}
            onChange={(event) => {
              setLoading(true)
              setCap(Number(event.target.value))
            }}
            className="rounded-md border border-slate-700 bg-slate-950 px-2 py-1 text-slate-100"
          >
            {CAPS.map((value) => (
              <option key={value} value={value}>
                {value === 1 ? 'sem teto' : `${value * 100}%`}
              </option>
            ))}
          </select>
        </label>
      </div>

      {current && calmest && (
        <p className="mt-1 max-w-3xl text-sm text-slate-300">
          A carteira de hoje oscila {formatPercent(current.volatility_annual_pct)} ao ano, com
          retorno esperado de {formatPercent(current.expected_return_annual_pct)}. A combinação que
          menos oscila fica em {formatPercent(calmest.volatility_annual_pct)}, com{' '}
          {formatPercent(calmest.expected_return_annual_pct)} esperados.
        </p>
      )}
      {error && <p className="mt-3 text-sm text-red-300">{error}</p>}

      <div className={`mt-4 h-72 ${loading && data ? 'opacity-50' : ''}`}>
        {!data && !error && <SkeletonChart />}
        {data && data.frontier.length > 0 && (
          <ResponsiveContainer width="100%" height="100%">
            <ScatterChart margin={{ top: 16, right: 24, bottom: 20, left: 8 }}>
              <CartesianGrid stroke="var(--color-slate-800)" />
              <XAxis
                type="number"
                dataKey="x"
                domain={[(min: number) => Math.floor(min * 100) / 100, (max: number) => Math.ceil(max * 100) / 100]}
                tickFormatter={(value: number) => formatPercent(value)}
                tick={{ fill: 'var(--color-slate-500)', fontSize: 12 }}
                axisLine={{ stroke: 'var(--color-slate-700)' }}
                tickLine={false}
              >
                <Label
                  value="Oscilação ao ano"
                  position="insideBottom"
                  offset={-12}
                  style={{ fill: 'var(--color-slate-500)', fontSize: 12 }}
                />
              </XAxis>
              <YAxis
                type="number"
                dataKey="y"
                domain={[(min: number) => Math.floor(min * 200) / 200, (max: number) => Math.ceil(max * 200) / 200]}
                tickFormatter={(value: number) => formatPercent(value)}
                tick={{ fill: 'var(--color-slate-500)', fontSize: 12 }}
                axisLine={false}
                tickLine={false}
                width={56}
              />
              <Tooltip content={<FrontierTooltip />} cursor={false} />
              <Scatter
                data={data.frontier.map((p) => ({
                  x: p.volatility_annual_pct,
                  y: p.expected_return_annual_pct,
                  label: 'Fronteira',
                }))}
                line={{ stroke: 'var(--color-slate-400)', strokeWidth: 1.5 }}
                shape={() => <g />}
                isAnimationActive={false}
              />
              <Scatter
                data={portfolios.filter((p) => p.key !== 'current').map(dot)}
                fill="var(--color-slate-300)"
                isAnimationActive={false}
              >
                <LabelList
                  dataKey="label"
                  position="bottom"
                  offset={8}
                  style={{ fill: 'var(--color-slate-300)', fontSize: 12 }}
                />
              </Scatter>
              {current && (
                <Scatter
                  data={[dot(current)]}
                  fill={SECTION_COLORS.total}
                  shape="square"
                  isAnimationActive={false}
                >
                  <LabelList
                    dataKey="label"
                    position="top"
                    offset={8}
                    style={{ fill: 'var(--color-slate-100)', fontSize: 12, fontWeight: 600 }}
                  />
                </Scatter>
              )}
            </ScatterChart>
          </ResponsiveContainer>
        )}
      </div>

      {data && data.classes.length > 0 && (
        <form onSubmit={submit} className="mt-4">
          <div className="overflow-x-auto">
            <table className="w-full text-sm tabular-nums">
              <thead>
                <tr className="border-b border-slate-800 text-right text-xs text-slate-400">
                  <th className="py-2 pr-3 text-left font-normal">Classe</th>
                  <th className="px-3 py-2 font-normal">
                    Retorno esperado
                    <Info term="retornoEsperado" />
                  </th>
                  {portfolios.map((p) => {
                    const term = TERMS[p.key]
                    return (
                      <th key={p.key} className="whitespace-nowrap px-3 py-2 font-normal last:pr-0">
                        {p.label}
                        {term && <Info term={term} />}
                      </th>
                    )
                  })}
                </tr>
              </thead>
              <tbody>
                {data.classes.map((c) => (
                  <tr key={c.key} className="border-b border-slate-800/60 text-right">
                    <td className="whitespace-nowrap py-1.5 pr-3 text-left">{c.label}</td>
                    <td className="whitespace-nowrap px-3 py-1.5">
                      {STATIC_DEMO ? (
                        formatPercent(c.expected_return_annual_pct)
                      ) : (
                        <>
                          <input
                            inputMode="decimal"
                            aria-label={`Retorno esperado de ${c.label}, % ao ano`}
                            value={fields[c.key] ?? ''}
                            onChange={(event) =>
                              setFields((prev) => ({ ...prev, [c.key]: event.target.value }))
                            }
                            className="w-16 rounded-md border border-slate-700 bg-slate-950 px-2 py-1 text-right text-sm focus:border-sky-600 focus:outline-none"
                          />
                          <span className="ml-1 text-slate-500">%</span>
                        </>
                      )}
                    </td>
                    {portfolios.map((p) => (
                      <td key={p.key} className="px-3 py-1.5 last:pr-0">
                        {formatPercent(p.weights[c.key] ?? 0)}
                      </td>
                    ))}
                  </tr>
                ))}
                <tr className="border-b border-slate-800/60 text-right text-slate-300">
                  <td className="py-1.5 pr-3 text-left">Retorno esperado</td>
                  <td />
                  {portfolios.map((p) => (
                    <td key={p.key} className="px-3 py-1.5 last:pr-0">
                      {formatPercent(p.expected_return_annual_pct)}
                    </td>
                  ))}
                </tr>
                <tr className="text-right text-slate-300">
                  <td className="py-1.5 pr-3 text-left">Oscilação</td>
                  <td />
                  {portfolios.map((p) => (
                    <td key={p.key} className="px-3 py-1.5 last:pr-0">
                      {formatPercent(p.volatility_annual_pct)}
                    </td>
                  ))}
                </tr>
              </tbody>
            </table>
          </div>
          {!STATIC_DEMO && (
            <div className="mt-3 flex flex-wrap items-center gap-3">
              <button
                type="submit"
                disabled={loading}
                className="rounded-lg bg-sky-600 px-3 py-1.5 text-sm font-medium text-inkbrass hover:bg-sky-500 disabled:opacity-50"
              >
                {loading ? 'Calculando…' : 'Usar estes retornos'}
              </button>
              {Object.keys(own).length > 0 && !loading && (
                <button
                  type="button"
                  onClick={() => {
                    setLoading(true)
                    setOwn({})
                  }}
                  className="text-xs text-sky-400 hover:underline"
                >
                  Voltar ao padrão
                </button>
              )}
            </div>
          )}
          <p className="mt-3 max-w-3xl text-xs text-slate-500">
            Medido em {data.observations} dias
            {data.window_start && `, desde ${formatDate(data.window_start)}`}, tudo em reais. É pouco
            histórico: por isso o retorno esperado padrão aproxima as classes umas das outras em vez
            de repetir o que cada uma rendeu. As metas ficam na aba{' '}
            <a href="#/planejamento" className="text-sky-400 hover:underline">
              Metas e aporte
            </a>
            .
          </p>
        </form>
      )}
      {data && <PlanningNotes warnings={data.warnings} />}
    </section>
  )
}

function FrontierTooltip({ active, payload }: { active?: boolean; payload?: { payload: Dot }[] }) {
  const point = payload?.[0]?.payload
  if (!active || !point) return null
  return (
    <div className="rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-xs shadow-xl">
      <p className="font-medium text-slate-200">{point.label}</p>
      <p className="tabular-nums text-slate-400">
        {formatPercent(point.y)} esperados, oscilando {formatPercent(point.x)}
      </p>
    </div>
  )
}
