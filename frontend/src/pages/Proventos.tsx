import { useEffect, useState } from 'react'
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import { getIncomeCalendar, type IncomeCalendar } from '../api/client'
import IncomeHistory from '../components/IncomeHistory'
import { SkeletonCard, SkeletonChart, SkeletonRows } from '../components/Skeleton'
import TickerLink from '../components/TickerLink'
import TwoLines from '../components/TwoLines'
import {
  formatDate,
  formatMoney,
  formatPercent,
  formatQuantity,
  formatSignedPercent,
  moneyTick,
} from '../lib/format'
import { valuesHidden } from '../lib/privacy'
import { classLabel } from '../lib/slices'

const KIND_LABELS: Record<string, string> = {
  dividend: 'Dividendo',
  jcp: 'JCP',
  yield: 'Rendimento',
  other: 'Outro',
}

const monthFormatter = new Intl.DateTimeFormat('pt-BR', { month: 'short', year: '2-digit' })
const readFormatter = new Intl.DateTimeFormat('pt-BR', {
  day: '2-digit',
  month: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  timeZone: 'America/Sao_Paulo',
})

function monthLabel(month: string): string {
  return monthFormatter.format(new Date(`${month}-15T12:00:00`))
}

// O backend guarda UTC e o SQLite devolve sem fuso: tratar como UTC.
function readAt(iso: string): string {
  return readFormatter.format(new Date(/[zZ]|[+-]\d\d:\d\d$/.test(iso) ? iso : `${iso}Z`))
}

const TOOLTIP_STYLE = {
  backgroundColor: 'var(--color-slate-900)',
  border: '1px solid var(--color-slate-700)',
  borderRadius: '0.5rem',
  color: 'var(--color-slate-200)',
}

function Card({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="rounded-xl border border-slate-800 bg-slate-900 p-4 sm:p-6">
      <p className="text-caption text-slate-400">{label}</p>
      <p className="mt-1 text-lg font-semibold tabular-nums sm:text-xl">{value}</p>
      {sub && <p className="mt-1 text-caption text-slate-500">{sub}</p>}
    </div>
  )
}

const rateFormatter = new Intl.NumberFormat('pt-BR', {
  style: 'currency',
  currency: 'BRL',
  maximumFractionDigits: 4,
})

function rate(value: string): string {
  return valuesHidden() ? formatMoney(value) : rateFormatter.format(Number(value))
}

export default function Proventos() {
  const [calendar, setCalendar] = useState<IncomeCalendar | null>(null)
  const [error, setError] = useState(false)

  useEffect(() => {
    let cancelled = false
    getIncomeCalendar()
      .then((data) => {
        if (!cancelled) setCalendar(data)
      })
      .catch(() => {
        if (!cancelled) setError(true)
      })
    return () => {
      cancelled = true
    }
  }, [])

  if (error) {
    return (
      <main className="mx-auto max-w-6xl space-y-6 p-4 sm:p-6">
        <div className="rounded-xl border border-red-900 bg-alarm p-4 text-sm text-red-300">
          Não foi possível carregar os proventos. A API está rodando?
        </div>
      </main>
    )
  }

  if (!calendar) {
    return (
      <main className="mx-auto max-w-6xl space-y-6 p-4 sm:p-6">
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-4 lg:gap-6">
          <SkeletonCard />
          <SkeletonCard />
          <SkeletonCard />
          <SkeletonCard />
        </div>
        <div className="rounded-xl border border-slate-800 bg-slate-900 p-5">
          <div className="h-64">
            <SkeletonChart />
          </div>
        </div>
        <SkeletonRows />
      </main>
    )
  }

  const next = calendar.announced.find((payment) => payment.payment_date != null)
  const projected = Number(calendar.projected_12m_brl)
  const received = Number(calendar.received_12m_brl)
  const chart = calendar.months.map((m) => ({
    month: m.month,
    projected: Number(m.projected_brl),
    announced: Number(m.announced_brl),
  }))
  const partial = calendar.assets.filter((asset) => asset.partial_history)

  return (
    <main className="mx-auto max-w-6xl space-y-6 p-4 sm:p-6">
      <div>
        <h2 className="font-display text-xl font-semibold">Proventos</h2>
        <p className="mt-1 text-sm text-slate-400">
          O que já foi anunciado e ainda vai cair na conta, como ficam os próximos 12 meses se
          cada ativo repetir os últimos 12, e tudo o que já caiu. Valores líquidos de imposto.
        </p>
      </div>

      {calendar.warnings.length > 0 && (
        <div className="rounded-xl border border-amber-900/60 bg-notice px-4 py-2 text-xs text-amber-300">
          {calendar.warnings.map((warning) => (
            <p key={warning}>⚠ {warning}</p>
          ))}
        </div>
      )}

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4 lg:gap-6">
        <Card
          label="A receber (anunciado)"
          value={formatMoney(calendar.announced_total_brl)}
          sub={`${calendar.announced.length} ${calendar.announced.length === 1 ? 'pagamento' : 'pagamentos'}${
            next?.payment_date ? ` · próximo em ${formatDate(next.payment_date)}` : ''
          }`}
        />
        <Card
          label="Projeção de 12 meses"
          value={formatMoney(calendar.projected_12m_brl)}
          sub={
            received > 0
              ? `${formatSignedPercent(projected / received - 1)} sobre os últimos 12`
              : undefined
          }
        />
        <Card
          label="Média mensal projetada"
          value={formatMoney(String(projected / 12))}
          sub="projeção ÷ 12"
        />
        <Card
          label="Recebido em 12 meses"
          value={formatMoney(calendar.received_12m_brl)}
          sub="dos ativos que você ainda tem"
        />
      </div>

      <div className="overflow-x-auto rounded-xl border border-slate-800 bg-slate-900">
        <div className="flex flex-wrap items-baseline justify-between gap-2 px-4 pt-4 sm:px-6">
          <p className="text-section">A receber</p>
          <p className="text-caption text-slate-500">
            {calendar.events_read_at
              ? `anunciados à B3 · lido em ${readAt(calendar.events_read_at)}`
              : 'B3 ainda não lida'}
          </p>
        </div>
        {calendar.announced.length === 0 ? (
          <p className="px-4 py-6 text-sm text-slate-400 sm:px-6">
            Nenhum provento anunciado e ainda não pago para as posições em carteira.
          </p>
        ) : (
          <>
          <ul className="mt-2 divide-y divide-slate-800/60 border-t border-slate-800 text-sm sm:hidden">
            {calendar.announced.map((payment, index) => (
              <TwoLines
                key={index}
                title={<TickerLink ticker={payment.ticker} />}
                value={formatMoney(payment.net_brl)}
                left={`${payment.payment_date ? `cai em ${formatDate(payment.payment_date)}` : 'data a definir'} · ${KIND_LABELS[payment.kind] ?? payment.kind}`}
                right={`${formatQuantity(payment.quantity)} × ${rate(payment.rate)}`}
              />
            ))}
          </ul>
          <table className="mt-2 hidden w-full text-sm sm:table">
            <thead>
              <tr className="border-b border-slate-800 text-left text-caption text-slate-400">
                <th className="px-4 py-2 font-normal sm:px-6">Pagamento</th>
                <th className="px-4 py-2 font-normal">Ativo</th>
                <th className="px-4 py-2 font-normal">Tipo</th>
                <th className="px-4 py-2 font-normal">Data-com</th>
                <th className="px-4 py-2 text-right font-normal">Quantidade</th>
                <th className="px-4 py-2 text-right font-normal">Por cota</th>
                <th className="px-4 py-2 text-right font-normal sm:px-6">Líquido</th>
              </tr>
            </thead>
            <tbody>
              {calendar.announced.map((payment, index) => (
                // Um mesmo provento pode vir em parcelas — mesma data-com e
                // valor, datas de pagamento diferentes, às vezes em anos
                // diferentes — e a tabela da B3
                // não garante linha única; a posição desempata.
                <tr
                  key={`${payment.ticker}-${payment.kind}-${payment.record_date}-${payment.payment_date}-${payment.rate}-${index}`}
                  className="border-b border-slate-800/60 last:border-b-0"
                >
                  <td className="px-4 py-2 tabular-nums sm:px-6">
                    {payment.payment_date ? formatDate(payment.payment_date) : 'a definir'}
                  </td>
                  <td className="px-4 py-2">
                    <TickerLink ticker={payment.ticker} />
                  </td>
                  <td className="px-4 py-2 text-slate-300">
                    {KIND_LABELS[payment.kind] ?? payment.kind}
                  </td>
                  <td className="px-4 py-2 tabular-nums text-slate-300">
                    {formatDate(payment.record_date)}
                  </td>
                  <td className="px-4 py-2 text-right tabular-nums">
                    {formatQuantity(payment.quantity)}
                  </td>
                  <td className="px-4 py-2 text-right tabular-nums text-slate-300">
                    {rate(payment.rate)}
                  </td>
                  <td
                    className="px-4 py-2 text-right font-medium tabular-nums sm:px-6"
                    title={
                      payment.kind === 'jcp'
                        ? `Bruto ${formatMoney(payment.gross_brl)}, menos 15% de IR na fonte`
                        : undefined
                    }
                  >
                    {formatMoney(payment.net_brl)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          </>
        )}
        <p className="px-4 py-3 text-caption text-slate-500 sm:px-6">
          Quantidade em carteira no fim da data-com × valor por cota anunciado. Só ativos da
          B3: não há agenda gratuita e confiável para os ativos dos EUA.
        </p>
      </div>

      <div className="rounded-xl border border-slate-800 bg-slate-900 p-4 sm:p-6">
        <p className="text-section">
          Próximos 12 meses{' '}
          <span className="text-caption font-normal text-slate-500">(R$, líquido)</span>
        </p>
        <div className="mb-3 mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-caption text-slate-400">
          <span className="flex items-center gap-1.5">
            <span
              className="inline-block h-2.5 w-2.5 rounded-sm"
              style={{ backgroundColor: 'var(--color-slate-600)' }}
            />
            Projetado (o mesmo mês do ano passado, na posição de hoje)
          </span>
          <span className="flex items-center gap-1.5">
            <span
              className="inline-block h-2.5 w-2.5 rounded-sm"
              style={{ backgroundColor: 'var(--color-green-400)' }}
            />
            Já anunciado
          </span>
        </div>
        <div className="h-64">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={chart} margin={{ top: 4, right: 8, bottom: 0, left: 8 }} barGap={2}>
              <CartesianGrid stroke="var(--color-slate-800)" vertical={false} />
              <XAxis
                dataKey="month"
                tickFormatter={monthLabel}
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
                width={56}
              />
              <Tooltip
                cursor={{ fill: 'var(--color-slate-800)', opacity: 0.4 }}
                contentStyle={TOOLTIP_STYLE}
                labelFormatter={(label) => monthLabel(String(label))}
                formatter={(value, name) => [
                  formatMoney(String(value)),
                  name === 'projected' ? 'Projetado' : 'Já anunciado',
                ]}
              />
              <Bar
                dataKey="projected"
                fill="var(--color-slate-600)"
                radius={[3, 3, 0, 0]}
                maxBarSize={28}
                isAnimationActive={false}
              />
              <Bar
                dataKey="announced"
                fill="var(--color-green-400)"
                radius={[3, 3, 0, 0]}
                maxBarSize={28}
                isAnimationActive={false}
              />
            </BarChart>
          </ResponsiveContainer>
        </div>
        <p className="mt-2 text-caption text-slate-500">
          As duas barras descrevem o mesmo mês por caminhos diferentes e não se somam: a
          projeção é uma estimativa pelo que você recebeu, o anunciado é o que os emissores já
          declararam.
        </p>
      </div>

      <IncomeHistory />

      <div className="overflow-x-auto rounded-xl border border-slate-800 bg-slate-900">
        <p className="px-4 pt-4 text-section sm:px-6">Projeção por ativo</p>
        <ul className="mt-2 divide-y divide-slate-800/60 border-t border-slate-800 text-sm sm:hidden">
          {calendar.assets.map((asset) => (
            <TwoLines
              key={asset.ticker}
              title={<TickerLink ticker={asset.ticker} />}
              value={formatMoney(asset.projected_12m, asset.currency)}
              left={`${asset.yield_on_cost_pct != null ? `${formatPercent(Number(asset.yield_on_cost_pct))} sobre o custo` : 'sem custo'}${asset.partial_history ? ' · menos de 12 meses' : ''}`}
              right={`recebido ${formatMoney(asset.received_12m, asset.currency)}`}
            />
          ))}
        </ul>
        <table className="mt-2 hidden w-full text-sm sm:table">
          <thead>
            <tr className="border-b border-slate-800 text-left text-caption text-slate-400">
              <th className="px-4 py-2 font-normal sm:px-6">Ativo</th>
              <th className="px-4 py-2 font-normal">Classe</th>
              <th className="px-4 py-2 text-right font-normal">Recebido 12m</th>
              <th className="px-4 py-2 text-right font-normal">Projetado 12m</th>
              <th className="px-4 py-2 text-right font-normal sm:px-6">Sobre o custo</th>
            </tr>
          </thead>
          <tbody>
            {calendar.assets.map((asset) => (
              <tr key={asset.ticker} className="border-b border-slate-800/60 last:border-b-0">
                <td className="px-4 py-2 sm:px-6">
                  <TickerLink ticker={asset.ticker} />
                  {asset.partial_history && (
                    <span
                      title="Em carteira há menos de 12 meses: ainda não mostrou um ano inteiro de proventos, então a projeção tende a ficar abaixo do real."
                      className="ml-2 rounded bg-amber-500/15 px-1.5 py-0.5 text-xs font-medium text-amber-300"
                    >
                      menos de 12 meses
                    </span>
                  )}
                </td>
                <td className="px-4 py-2 text-slate-300">
                  {classLabel(asset)}
                </td>
                <td className="px-4 py-2 text-right tabular-nums text-slate-300">
                  {formatMoney(asset.received_12m, asset.currency)}
                </td>
                <td className="px-4 py-2 text-right tabular-nums">
                  {formatMoney(asset.projected_12m, asset.currency)}
                  {asset.currency !== 'BRL' && (
                    <span className="block text-xs text-slate-500">
                      {formatMoney(asset.projected_12m_brl)}
                    </span>
                  )}
                </td>
                <td className="px-4 py-2 text-right tabular-nums text-slate-300 sm:px-6">
                  {asset.yield_on_cost_pct != null
                    ? formatPercent(Number(asset.yield_on_cost_pct))
                    : '—'}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="px-4 py-3 text-caption text-slate-500 sm:px-6">
          Cada provento recebido nos últimos 12 meses é reescalado pela quantidade de hoje sobre
          a quantidade que o gerou; desdobramentos e bonificações no meio do caminho não
          contam como aumento de posição.
          {calendar.usd_brl_rate &&
            ` Ativos em dólar convertidos pela última PTAX (${formatMoney(calendar.usd_brl_rate)}).`}
          {partial.length > 0 &&
            ` ${partial.length} ${partial.length === 1 ? 'ativo está' : 'ativos estão'} em carteira há menos de 12 meses e ${partial.length === 1 ? 'tende' : 'tendem'} a ficar ${partial.length === 1 ? 'subestimado' : 'subestimados'}.`}
        </p>
      </div>
    </main>
  )
}
