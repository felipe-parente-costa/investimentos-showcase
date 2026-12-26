import { useSyncExternalStore } from 'react'
import type { PortfolioResponse } from '../api/client'

// De quando são os preços que a tela usa. Sai da própria resposta do
// portfólio, que quase toda tela já pede: nenhuma requisição a mais.
export interface QuoteFreshness {
  // Sessão da B3 (AAAA-MM-DD) do fechamento mais recente em carteira.
  b3Session: string | null
  // Última leitura das cotações de EUA e cripto, em UTC.
  liveAt: string | null
  stale: number
  fxStale: boolean
}

const KEY = 'lastro:cotacoes'

function read(): QuoteFreshness | null {
  try {
    const raw = window.sessionStorage.getItem(KEY)
    return raw ? (JSON.parse(raw) as QuoteFreshness) : null
  } catch {
    return null
  }
}

let current: QuoteFreshness | null = read()
const listeners = new Set<() => void>()

function latest(values: (string | null)[]): string | null {
  return values.reduce<string | null>(
    (max, value) => (value != null && (max == null || value > max) ? value : max),
    null,
  )
}

export function noteQuotes(portfolio: PortfolioResponse): void {
  const priced = portfolio.positions.filter((p) => p.priced)
  const b3 = priced.filter((p) => p.market === 'br' && p.asset_class !== 'fixed_income')
  const live = priced.filter((p) => p.market === 'us' || p.market === 'crypto')
  current = {
    b3Session: latest(b3.map((p) => p.quote_date)),
    liveAt: latest(live.map((p) => p.quote_fetched_at)),
    stale: priced.filter((p) => p.quote_stale).length,
    fxStale: portfolio.fx_stale,
  }
  try {
    window.sessionStorage.setItem(KEY, JSON.stringify(current))
  } catch {
    // sem armazenamento: a linha volta com a próxima resposta do portfólio
  }
  listeners.forEach((notify) => notify())
}

export function useQuoteFreshness(): QuoteFreshness | null {
  return useSyncExternalStore(
    (notify) => {
      listeners.add(notify)
      return () => listeners.delete(notify)
    },
    () => current,
  )
}
