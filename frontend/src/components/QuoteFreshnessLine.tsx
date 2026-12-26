import { useEffect } from 'react'
import { getPortfolio } from '../api/client'
import { formatDate, formatMoment } from '../lib/format'
import { useQuoteFreshness } from '../lib/quoteFreshness'
import { copiedAt, FROZEN } from '../lib/webCopy'

// Uma linha por tela, sempre no mesmo lugar: de quando são os preços.
export default function QuoteFreshnessLine() {
  const quotes = useQuoteFreshness()

  // Tela aberta direto por um link que não pede o portfólio (Risco,
  // Relatórios): pede uma vez, depois que ela já fez os pedidos dela.
  useEffect(() => {
    if (quotes != null) return
    const timer = setTimeout(() => void getPortfolio().catch(() => undefined), 1500)
    return () => clearTimeout(timer)
  }, [quotes])

  const parts = [
    quotes?.b3Session && `B3: fechamento de ${formatDate(quotes.b3Session)}`,
    quotes?.liveAt && `EUA e cripto: ${formatMoment(quotes.liveAt)}`,
  ].filter(Boolean)
  const copied = copiedAt()
  return (
    <p className="mx-auto min-h-7 max-w-6xl px-4 pt-3 text-right text-xs text-slate-500 sm:px-6">
      {copied && `Cópia de ${formatMoment(copied)} · `}
      {parts.length > 0 && `Preços · ${parts.join(' · ')}`}
      {copied && (
        <>
          {' · '}
          <a href="/sair" className="text-slate-400 underline hover:text-slate-200">
            Sair
          </a>
        </>
      )}
      {!FROZEN && quotes != null && quotes.stale > 0 && (
        <span className="text-amber-400">
          {' · '}
          {quotes.stale === 1 ? '1 cotação atrasada' : `${quotes.stale} cotações atrasadas`}
        </span>
      )}
      {!FROZEN && quotes?.fxStale && <span className="text-amber-400"> · dólar atrasado</span>}
    </p>
  )
}
