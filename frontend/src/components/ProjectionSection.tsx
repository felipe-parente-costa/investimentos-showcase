import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import {
  Area,
  CartesianGrid,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import { getProjection, type Projection, type ProjectionQuery } from '../api/client'
import { STATIC_DEMO } from '../api/staticDemo'
import { BENCHMARK_COLORS, SECTION_COLORS } from '../lib/colors'
import {
  decimalToInput,
  formatDate,
  formatMoney,
  formatPercent,
  minus,
  moneyTick,
  normalizeDecimal,
} from '../lib/format'
import { valuesHidden } from '../lib/privacy'
import { now } from '../lib/webCopy'
import Info from './Info'
import PlanningNotes from './PlanningNotes'
import { SkeletonChart } from './Skeleton'

const compact = new Intl.NumberFormat('pt-BR', {
  style: 'currency',
  currency: 'BRL',
  notation: 'compact',
  maximumFractionDigits: 2,
})
const roundMoney = new Intl.NumberFormat('pt-BR', {
  style: 'currency',
  currency: 'BRL',
  notation: 'compact',
  maximumSignificantDigits: 3,
})

// Daqui a dez anos, centavo é precisão falsa: "R$ 1,02 mi".
function about(value: string): string {
  return valuesHidden() ? formatMoney(value) : minus(roundMoney.format(Number(value)))
}

const INPUT =
  'w-full rounded-md border border-slate-700 bg-slate-950 px-2 py-1.5 text-sm tabular-nums text-slate-100 focus:border-sky-600 focus:outline-none'

interface Fields {
  years: string
  monthly: string
  allocation: 'target' | 'current'
  expected: string
  cdi: string
}

function percentInput(value: number | null): string {
  return value != null ? decimalToInput((value * 100).toFixed(1)) : ''
}

function fieldsOf(projection: Projection): Fields {
  return {
    years: String(projection.years),
    monthly: decimalToInput(projection.monthly_contribution_brl),
    allocation: projection.allocation,
    expected: percentInput(projection.expected_return_annual_pct),
    cdi: percentInput(projection.cdi_annual_pct),
  }
}

// Só vai para o servidor o que a pessoa mudou: o resto segue o padrão dele,
// inclusive o retorno, que depende da carteira escolhida.
function changed(fields: Fields, shown: Projection): ProjectionQuery | string {
  const base = fieldsOf(shown)
  const params: ProjectionQuery = { allocation: fields.allocation }
  const years = Number(fields.years)
  if (!Number.isInteger(years) || years < 1 || years > 40) return 'Prazo: de 1 a 40 anos.'
  params.years = years
  const monthly = normalizeDecimal(fields.monthly)
  if (monthly == null || Number(monthly) < 0) return 'Aporte: informe um valor a partir de zero.'
  if (fields.monthly !== base.monthly) params.monthly = monthly
  const expected = Number(normalizeDecimal(fields.expected) ?? NaN)
  if (!(expected > -50 && expected < 100)) return 'Retorno esperado: entre −50% e 100% ao ano.'
  if (fields.expected !== base.expected) params.expected_return = expected / 100
  const cdi = Number(normalizeDecimal(fields.cdi) ?? NaN)
  if (!(cdi >= 0 && cdi < 100)) return 'CDI: entre 0% e 100% ao ano.'
  if (fields.cdi !== base.cdi) params.cdi_annual = cdi / 100
  return params
}

function Field({ label, children }: { label: ReactNode; children: ReactNode }) {
  return (
    <label className="flex flex-col gap-1">
      <span className="text-xs text-slate-400">{label}</span>
      {children}
    </label>
  )
}

// O que a demonstração tem calculado: ver PROJECTION_YEARS no
// prerender_static_demo.py.
const DEMO_YEARS = [5, 10, 20]

function DemoChoices({
  data,
  onChoose,
}: {
  data: Projection
  onChoose: (next: ProjectionQuery) => void
}) {
  const { years, allocation } = data
  return (
    <div className="mt-4 grid max-w-md grid-cols-2 gap-3">
      <Field label="Prazo (anos)">
        <select
          value={years}
          onChange={(event) => onChoose({ allocation, years: Number(event.target.value) })}
          className={INPUT}
        >
          {DEMO_YEARS.map((option) => (
            <option key={option}>{option}</option>
          ))}
        </select>
      </Field>
      <Field label="Carteira">
        <select
          value={allocation}
          onChange={(event) =>
            onChoose({ years, allocation: event.target.value as Projection['allocation'] })
          }
          className={INPUT}
        >
          <option value="target">na meta</option>
          <option value="current">como está hoje</option>
        </select>
      </Field>
    </div>
  )
}

interface Row {
  year: number
  contributed: number
  band: [number, number]
  middle: number
  cdi: number
}

export default function ProjectionSection({ onReady }: { onReady: () => void }) {
  const [params, setParams] = useState<ProjectionQuery>({})
  const [data, setData] = useState<Projection | null>(null)
  const [fields, setFields] = useState<Fields | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const ready = useRef(onReady)

  useEffect(() => {
    let cancelled = false
    getProjection(params)
      .then((projection) => {
        if (cancelled) return
        setData(projection)
        setFields(fieldsOf(projection))
        setError(null)
      })
      .catch(() => !cancelled && setError('Não foi possível calcular a projeção.'))
      .finally(() => {
        if (cancelled) return
        setLoading(false)
        ready.current()
      })
    return () => {
      cancelled = true
    }
  }, [params])

  function run(next: ProjectionQuery) {
    setLoading(true)
    setError(null)
    setParams(next)
  }

  function submit(event: FormEvent) {
    event.preventDefault()
    if (!fields || !data) return
    const next = changed(fields, data)
    if (typeof next === 'string') {
      setError(next)
      return
    }
    // Premissa já mudada antes continua valendo até "Voltar ao padrão". O
    // retorno só é refeito pelo servidor quando a carteira troca.
    const kept: ProjectionQuery = {
      monthly: params.monthly,
      cdi_annual: params.cdi_annual,
      ...(fields.allocation === data.allocation ? { expected_return: params.expected_return } : {}),
    }
    run({ ...kept, ...next })
  }

  function set<K extends keyof Fields>(key: K, value: Fields[K]) {
    setFields((current) => (current ? { ...current, [key]: value } : current))
  }

  const thisYear = now().getFullYear()
  const last = data?.yearly.at(-1)
  const chart: Row[] = data
    ? [
        {
          year: thisYear,
          contributed: Number(data.initial_brl),
          band: [Number(data.initial_brl), Number(data.initial_brl)] as [number, number],
          middle: Number(data.initial_brl),
          cdi: Number(data.initial_brl),
        },
        ...data.yearly.map((y) => ({
          year: thisYear + y.year,
          contributed: Number(y.contributed_brl),
          band: [Number(y.p10_brl), Number(y.p90_brl)] as [number, number],
          middle: Number(y.p50_brl),
          cdi: Number(y.cdi_brl),
        })),
      ]
    : []

  return (
    <section className="rounded-xl border border-slate-800 bg-slate-900 p-4 sm:p-6">
      <p className="text-section">
        Para onde vai o patrimônio
        <Info term="faixaProjecao" />
      </p>
      {data && last && (
        <p className="mt-1 max-w-3xl text-sm text-slate-300">
          Aportando {formatMoney(data.monthly_contribution_brl)} por mês, em {data.years}{' '}
          {data.years === 1 ? 'ano' : 'anos'} o patrimônio fica por volta de{' '}
          <strong className="font-semibold text-slate-100">{about(last.p50_brl)}</strong>, entre{' '}
          {about(last.p10_brl)} e {about(last.p90_brl)} em 8 de cada 10 simulações.{' '}
          {about(last.contributed_brl)} disso são o que você já tem mais os aportes.
          {data.prob_above_cdi != null &&
            ` Em ${formatPercent(data.prob_above_cdi)} das simulações a carteira termina acima do CDI.`}
        </p>
      )}

      {STATIC_DEMO && data && (
        <DemoChoices data={data} onChoose={run} />
      )}
      {fields && !STATIC_DEMO && (
        <form
          onSubmit={submit}
          className="mt-4 grid grid-cols-2 items-end gap-3 sm:grid-cols-3 lg:grid-cols-6"
        >
          <Field label="Prazo (anos)">
            <input
              inputMode="numeric"
              value={fields.years}
              onChange={(event) => set('years', event.target.value)}
              className={INPUT}
            />
          </Field>
          <Field label="Aporte por mês (R$)">
            <input
              inputMode="decimal"
              type={valuesHidden() ? 'password' : 'text'}
              autoComplete="off"
              value={fields.monthly}
              onChange={(event) => set('monthly', event.target.value)}
              className={INPUT}
            />
          </Field>
          <Field label="Carteira">
            <select
              value={fields.allocation}
              onChange={(event) => set('allocation', event.target.value as Fields['allocation'])}
              className={INPUT}
            >
              <option value="target">na meta</option>
              <option value="current">como está hoje</option>
            </select>
          </Field>
          <Field label="Retorno (% ao ano)">
            <input
              inputMode="decimal"
              value={fields.expected}
              onChange={(event) => set('expected', event.target.value)}
              className={INPUT}
            />
          </Field>
          <Field label="CDI (% ao ano)">
            <input
              inputMode="decimal"
              value={fields.cdi}
              onChange={(event) => set('cdi', event.target.value)}
              className={INPUT}
            />
          </Field>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <button
              type="submit"
              disabled={loading}
              className="rounded-lg bg-sky-600 px-3 py-1.5 text-sm font-medium text-inkbrass hover:bg-sky-500 disabled:opacity-50"
            >
              {loading ? 'Calculando…' : 'Recalcular'}
            </button>
            {Object.keys(params).length > 0 && !loading && (
              <button
                type="button"
                onClick={() => run({})}
                className="text-xs text-sky-400 hover:underline"
              >
                Voltar ao padrão
              </button>
            )}
          </div>
        </form>
      )}
      {error && <p className="mt-3 text-sm text-red-300">{error}</p>}

      <div className={`mt-4 h-72 ${loading && data ? 'opacity-50' : ''}`}>
        {!data && !error && <SkeletonChart />}
        {last && (
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={chart} margin={{ top: 4, right: 8, bottom: 0, left: 8 }}>
              <CartesianGrid stroke="var(--color-slate-800)" vertical={false} />
              <XAxis
                dataKey="year"
                tick={{ fill: 'var(--color-slate-500)', fontSize: 12 }}
                axisLine={{ stroke: 'var(--color-slate-700)' }}
                tickLine={false}
                minTickGap={24}
              />
              <YAxis
                tickFormatter={moneyTick((value) => minus(compact.format(value)))}
                tick={{ fill: 'var(--color-slate-500)', fontSize: 12 }}
                axisLine={false}
                tickLine={false}
                width={72}
              />
              <Tooltip content={<ProjectionTooltip />} cursor={{ stroke: 'var(--color-slate-700)' }} />
              <Area
                dataKey="band"
                stroke="none"
                fill={SECTION_COLORS.total}
                fillOpacity={0.18}
                isAnimationActive={false}
              />
              <Line
                dataKey="contributed"
                stroke="var(--color-slate-400)"
                strokeWidth={1.5}
                dot={false}
                isAnimationActive={false}
              />
              <Line
                dataKey="cdi"
                stroke={BENCHMARK_COLORS.cdi}
                strokeWidth={1.5}
                strokeDasharray="5 4"
                dot={false}
                isAnimationActive={false}
              />
              <Line
                dataKey="middle"
                stroke={SECTION_COLORS.total}
                strokeWidth={2}
                dot={false}
                isAnimationActive={false}
              />
            </ComposedChart>
          </ResponsiveContainer>
        )}
      </div>
      {data && last && (
        <>
          <ul className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-xs text-slate-400">
            <Key mark={<span className="h-0.5 w-4" style={{ background: SECTION_COLORS.total }} />}>
              Meio das simulações
            </Key>
            <Key
              mark={
                <span
                  className="h-2.5 w-4 rounded-sm opacity-30"
                  style={{ background: SECTION_COLORS.total }}
                />
              }
            >
              8 de cada 10 simulações
            </Key>
            <Key
              mark={
                <span
                  className="w-4 border-t-2 border-dashed"
                  style={{ borderColor: BENCHMARK_COLORS.cdi }}
                />
              }
            >
              Os mesmos aportes no CDI
            </Key>
            <Key mark={<span className="h-0.5 w-4 bg-slate-400" />}>Hoje + aportes</Key>
          </ul>

          <details className="mt-4 text-sm">
            <summary className="cursor-pointer text-xs text-sky-400">Ano a ano</summary>
            <div className="mt-2 overflow-x-auto">
              <table className="w-full text-sm tabular-nums">
                <thead>
                  <tr className="border-b border-slate-800 text-right text-xs text-slate-400">
                    <th className="py-2 pr-3 text-left font-normal">Fim de</th>
                    <th className="px-3 py-2 font-normal">Hoje + aportes</th>
                    <th className="px-3 py-2 font-normal">1 em 10 abaixo de</th>
                    <th className="px-3 py-2 font-normal">Meio</th>
                    <th className="px-3 py-2 font-normal">1 em 10 acima de</th>
                    <th className="py-2 pl-3 font-normal">CDI</th>
                  </tr>
                </thead>
                <tbody>
                  {data.yearly.map((y) => (
                    <tr key={y.year} className="border-b border-slate-800/60 text-right last:border-b-0">
                      <td className="py-1.5 pr-3 text-left">{thisYear + y.year}</td>
                      <td className="px-3 py-1.5 text-slate-300">{about(y.contributed_brl)}</td>
                      <td className="px-3 py-1.5 text-slate-300">{about(y.p10_brl)}</td>
                      <td className="px-3 py-1.5 font-medium">{about(y.p50_brl)}</td>
                      <td className="px-3 py-1.5 text-slate-300">{about(y.p90_brl)}</td>
                      <td className="py-1.5 pl-3 text-slate-300">{about(y.cdi_brl)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>

          <p className="mt-4 max-w-3xl text-xs text-slate-500">
            Em reais da época, sem descontar a inflação nem o imposto. O aporte padrão é a média
            dos últimos 12 meses, e o CDI padrão é o dos últimos 12 meses mantido pelo prazo todo:
            se o juro cair, essa linha fica alta demais. O histórico das cinco classes juntas
            tem só {data.sample_months} meses
            {data.sample_start && ` (desde ${formatDate(data.sample_start)})`}: crises maiores que
            as desse período não aparecem na faixa.
          </p>
          <PlanningNotes warnings={data.warnings} />
        </>
      )}
      {data && !last && <PlanningNotes warnings={data.warnings} />}
    </section>
  )
}

function Key({ mark, children }: { mark: ReactNode; children: ReactNode }) {
  return (
    <li className="flex items-center gap-1.5">
      {mark}
      {children}
    </li>
  )
}

function ProjectionTooltip({
  active,
  payload,
}: {
  active?: boolean
  payload?: { payload: Row }[]
}) {
  const row = payload?.[0]?.payload
  if (!active || !row) return null
  const lines: [string, number][] = [
    ['1 em 10 acima de', row.band[1]],
    ['Meio', row.middle],
    ['1 em 10 abaixo de', row.band[0]],
    ['No CDI', row.cdi],
    ['Hoje + aportes', row.contributed],
  ]
  return (
    <div className="rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-xs shadow-xl">
      <p className="mb-1 font-medium text-slate-200">Fim de {row.year}</p>
      {lines.map(([label, value]) => (
        <p key={label} className="flex justify-between gap-4 text-slate-400">
          {label}
          <span className="tabular-nums text-slate-100">{about(String(value))}</span>
        </p>
      ))}
    </div>
  )
}
