// Um ticker em qualquer tabela leva à página do ativo. Link de verdade
// (href com hash), então abre em nova aba e entra no histórico do navegador.
export default function TickerLink({
  ticker,
  className = 'font-medium',
}: {
  ticker: string
  className?: string
}) {
  return (
    <a
      href={`#/ativo/${encodeURIComponent(ticker)}`}
      className={`${className} underline-offset-2 hover:text-sky-300 hover:underline`}
    >
      {ticker}
    </a>
  )
}
