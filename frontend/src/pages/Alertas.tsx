import { useEffect, useMemo, useState } from 'react'
import {
  ApiError,
  addPriceRule,
  deleteAlertRule,
  evaluateAlerts,
  getAlertRules,
  getPortfolio,
  setAllocationAlert,
  type Alert,
  type AlertRules,
  type Position,
} from '../api/client'
import { STATIC_DEMO } from '../api/staticDemo'
import { SkeletonRows } from '../components/Skeleton'
import TickerLink from '../components/TickerLink'
import { alertAccent, loadAlerts, markSeen, useAlerts } from '../lib/alerts'
import { goToHash } from '../lib/navigation'
import { formatMoment, formatMoney, maskText, parseDecimalInput } from '../lib/format'

// Uma regra nova pode já estar valendo: avalia na hora e relê a lista.
function refreshAlerts() {
  evaluateAlerts()
    .then(loadAlerts)
    .catch(() => undefined)
}

function parseNumber(text: string): string | null {
  const value = parseDecimalInput(text)
  return value != null ? String(value) : null
}

const SECTION = 'rounded-xl border border-slate-800 bg-slate-900 p-4 sm:p-6'
const INPUT =
  'rounded-md border border-slate-700 bg-slate-950 px-2 py-1 text-sm text-slate-100 placeholder:text-slate-500'

export default function Alertas() {
  const [rules, setRules] = useState<AlertRules | null>(null)
  const [positions, setPositions] = useState<Position[]>([])
  const [error, setError] = useState<string | null>(null)
  const [ticker, setTicker] = useState('')
  const [direction, setDirection] = useState<'above' | 'below'>('above')
  const [threshold, setThreshold] = useState('')
  const [allocationText, setAllocationText] = useState('')

  useEffect(() => {
    getAlertRules()
      .then((data) => {
        setRules(data)
        setAllocationText(data.allocation_threshold_pp?.replace('.', ',') ?? '')
      })
      .catch(() => setError('Não foi possível carregar as regras.'))
    getPortfolio()
      .then((data) => setPositions(data.positions))
      .catch(() => undefined)
  }, [])

  // Um ticker por linha (BTC hot e cold têm o mesmo preço).
  const quoted = useMemo(() => {
    const seen = new Map<string, Position>()
    for (const position of positions) {
      if (position.quote_price != null && !seen.has(position.ticker)) seen.set(position.ticker, position)
    }
    return [...seen.values()].sort((a, b) => a.ticker.localeCompare(b.ticker))
  }, [positions])
  const chosen = quoted.find((position) => position.ticker === ticker)
  const value = parseNumber(threshold)

  function apply(promise: Promise<AlertRules>) {
    setError(null)
    promise
      .then((data) => {
        setRules(data)
        refreshAlerts()
      })
      .catch((reason) => setError(reason instanceof ApiError ? reason.message : 'Não foi possível salvar.'))
  }

  function addRule() {
    if (!chosen || !value) return
    apply(addPriceRule({ ticker: chosen.ticker, direction, threshold: value }))
    setThreshold('')
  }

  const allocationValue = parseNumber(allocationText)

  if (!rules) {
    return (
      <main className="mx-auto max-w-3xl space-y-6 p-4 sm:p-6">
        {error ? <p className="text-sm text-red-300">{error}</p> : <SkeletonRows />}
      </main>
    )
  }

  return (
    <main className="mx-auto max-w-3xl space-y-6 p-4 sm:p-6">
      <div>
        <h2 className="font-display text-xl font-semibold">Alertas</h2>
        <p className="mt-1 text-sm text-slate-400">
          Cada alerta aparece uma vez, como pop-up, quando a condição começa — e de novo só
          se ela parar e voltar. O histórico fica na lista abaixo.
        </p>
      </div>

      {error && (
        <div className="rounded-xl border border-red-900 bg-alarm p-3 text-sm text-red-300">{error}</div>
      )}

      <AlertList />

      <section className={SECTION}>
        <p className="text-section">Preço de um ativo</p>
        {/* Creating and removing rules writes: off in the frozen showcase. */}
        <div className={`mt-3 flex-wrap items-end gap-2 ${STATIC_DEMO ? 'hidden' : 'flex'}`}>
          <label className="flex flex-col gap-1">
            <span className="text-xs text-slate-500">Ativo</span>
            <select value={ticker} onChange={(event) => setTicker(event.target.value)} className={INPUT}>
              <option value="">escolha…</option>
              {quoted.map((position) => (
                <option key={position.ticker} value={position.ticker}>
                  {position.ticker}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-xs text-slate-500">Quando</span>
            <select
              value={direction}
              onChange={(event) => setDirection(event.target.value as 'above' | 'below')}
              className={INPUT}
            >
              <option value="above">passar de</option>
              <option value="below">cair abaixo de</option>
            </select>
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-xs text-slate-500">Preço ({chosen?.quote_currency ?? 'moeda do ativo'})</span>
            <input
              inputMode="decimal"
              value={threshold}
              onChange={(event) => setThreshold(event.target.value)}
              placeholder="0,00"
              className={`${INPUT} w-28 tabular-nums`}
            />
          </label>
          <button
            type="button"
            disabled={!chosen || !value}
            onClick={addRule}
            className="rounded-lg bg-sky-600 px-3 py-1.5 text-sm font-medium text-inkbrass hover:bg-sky-500 disabled:opacity-50"
          >
            Criar alerta
          </button>
        </div>
        {chosen && !STATIC_DEMO && (
          <p className="mt-2 text-caption text-slate-500">
            Cotação atual {formatMoney(chosen.quote_price, chosen.quote_currency ?? 'BRL')}
          </p>
        )}
        {rules.price.length > 0 && (
          <ul className="mt-4 divide-y divide-slate-800 border-t border-slate-800">
            {rules.price.map((rule) => (
              <li key={rule.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
                <span>
                  <TickerLink ticker={rule.ticker} />{' '}
                  {rule.direction === 'above' ? 'passar de' : 'cair abaixo de'}{' '}
                  <span className="tabular-nums">{formatMoney(rule.threshold, rule.currency ?? 'BRL')}</span>
                  {rule.current_price != null && (
                    <span className="ml-2 text-caption text-slate-500">
                      agora {formatMoney(rule.current_price, rule.currency ?? 'BRL')}
                    </span>
                  )}
                </span>
                {!STATIC_DEMO && (
                  <button
                    type="button"
                    onClick={() => apply(deleteAlertRule(rule.id))}
                    className="text-xs text-slate-400 hover:text-slate-200"
                  >
                    Remover
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className={SECTION}>
        <p className="text-section">Desvio da meta de alocação</p>
        <p className="mt-1 text-sm text-slate-400">
          Avisa quando um segmento ficar a mais de tantos pontos da meta definida na tela{' '}
          <a href="#/planejamento" className="text-sky-300 hover:text-sky-200">Planejamento</a>.
        </p>
        <div className={`mt-3 flex-wrap items-end gap-2 ${STATIC_DEMO ? 'hidden' : 'flex'}`}>
          <label className="flex flex-col gap-1">
            <span className="text-xs text-slate-500">Distância da meta (pontos)</span>
            <input
              inputMode="decimal"
              value={allocationText}
              onChange={(event) => setAllocationText(event.target.value)}
              placeholder="5"
              className={`${INPUT} w-24 tabular-nums`}
            />
          </label>
          <button
            type="button"
            disabled={!allocationValue}
            onClick={() => apply(setAllocationAlert(allocationValue))}
            className="rounded-lg bg-sky-600 px-3 py-1.5 text-sm font-medium text-inkbrass hover:bg-sky-500 disabled:opacity-50"
          >
            Salvar
          </button>
          {rules.allocation_threshold_pp != null && (
            <button
              type="button"
              onClick={() => {
                setAllocationText('')
                apply(setAllocationAlert(null))
              }}
              className="rounded-lg px-3 py-1.5 text-sm text-slate-400 hover:text-slate-200"
            >
              Desligar
            </button>
          )}
        </div>
        <p className="mt-2 text-caption text-slate-500">
          {rules.allocation_threshold_pp != null
            ? `Ligado: avisa acima de ${rules.allocation_threshold_pp.replace('.', ',')} pontos.`
            : 'Desligado.'}
        </p>
      </section>

      <section className={SECTION}>
        <p className="text-section">Sempre ligados</p>
        <ul className="mt-2 space-y-1.5 text-sm text-slate-300">
          <li>
            <span className="font-medium">Proventos</span>
            <span className="text-slate-400"> — quando um ativo seu anunciar dividendo, JCP ou
            rendimento, e no dia em que o pagamento cai.</span>
          </li>
          <li>
            <span className="font-medium">Problemas nos dados</span>
            <span className="text-slate-400"> — extrato de corretora atrasado, backup parado,
            cotações sem atualizar por mais de 30 minutos, posição fora do total por falta de
            câmbio.</span>
          </li>
        </ul>
      </section>
    </main>
  )
}

const SHOWN = 8

// O que já disparou, do mais novo ao mais antigo. Clicar marca como visto e
// leva à tela do assunto.
function AlertList() {
  const data = useAlerts()
  const [all, setAll] = useState(false)
  if (!data) return null
  const items = all ? data.items : data.items.slice(0, SHOWN)

  function open(alert: Alert) {
    if (alert.seen_at == null) {
      markSeen(alert.id)
    }
    if (alert.link) goToHash(alert.link)
  }

  return (
    <section className="overflow-hidden rounded-xl border border-slate-800 bg-slate-900">
      <div className="flex flex-wrap items-baseline justify-between gap-2 px-4 py-3 sm:px-6">
        <p className="text-section">
          {data.unread > 0
            ? `${data.unread} ${data.unread === 1 ? 'alerta não visto' : 'alertas não vistos'}`
            : 'Nenhum alerta novo'}
        </p>
        {data.unread > 0 && (
          <button
            type="button"
            onClick={() => markSeen(null)}
            className="text-xs text-sky-400 hover:underline"
          >
            Marcar todos como vistos
          </button>
        )}
      </div>
      {items.length > 0 && (
        <ul className="border-t border-slate-800">
          {items.map((alert) => (
            <li
              key={alert.id}
              className={`border-b border-l-2 border-b-slate-800/60 last:border-b-0 ${
                alert.seen_at ? 'border-l-transparent' : alertAccent(alert)
              }`}
            >
              <button
                type="button"
                onClick={() => open(alert)}
                className="block w-full px-4 py-2.5 text-left hover:bg-slate-800/40 sm:px-6"
              >
                <span className="flex items-baseline justify-between gap-3">
                  <span
                    className={`text-sm ${alert.seen_at ? 'text-slate-400' : 'font-medium text-slate-100'}`}
                  >
                    {maskText(alert.title)}
                  </span>
                  <span className="shrink-0 text-xs text-slate-500">{formatMoment(alert.created_at)}</span>
                </span>
                <span className="mt-0.5 block text-xs text-slate-500">{maskText(alert.message)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {data.items.length > SHOWN && (
        <button
          type="button"
          onClick={() => setAll((value) => !value)}
          className="w-full border-t border-slate-800 px-4 py-2 text-xs text-sky-400 hover:underline"
        >
          {all ? 'Mostrar só os recentes' : `Mostrar os ${data.items.length}`}
        </button>
      )}
    </section>
  )
}
