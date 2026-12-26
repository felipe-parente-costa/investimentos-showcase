import { useState } from 'react'
import { getAssets, type ListedAsset } from '../api/client'
import { formatDate, formatMoney } from '../lib/format'
import TickerLink from './TickerLink'

const COLLAPSED = 10

function tone(value: number): string {
  if (value > 0) return 'text-green-400'
  if (value < 0) return 'text-red-400'
  return 'text-slate-400'
}

function signed(value: number, currency: string): string {
  return `${value > 0 ? '+' : ''}${formatMoney(String(value), currency)}`
}

function total(assets: ListedAsset[], pick: (asset: ListedAsset) => string): number {
  return assets.reduce((sum, asset) => sum + Number(pick(asset)), 0)
}

// As posições encerradas e quanto as vendas renderam. Só o resultado contra
// o preço médio: nada aqui é apuração de imposto.
export default function ClosedPositions({ sections }: { sections: string[] }) {
  const [assets, setAssets] = useState<ListedAsset[] | null>(null)
  const [open, setOpen] = useState(false)
  const [failed, setFailed] = useState(false)
  const [showAll, setShowAll] = useState(false)

  function toggle() {
    setOpen(!open)
    if (open || assets !== null) return
    setFailed(false)
    getAssets()
      .then(setAssets)
      .catch(() => setFailed(true))
  }

  const here = (assets ?? []).filter((asset) => asset.section && sections.includes(asset.section))
  // Código de passagem (conversão, resgate sem ganho) não tem o que mostrar.
  const closed = here.filter((asset) => !asset.is_open)
  const listed = closed.filter((asset) => Number(asset.realized_pnl) !== 0 || Number(asset.income) !== 0)
  const partial = here.filter((asset) => asset.is_open)
  const currencies = [...new Set(here.map((asset) => asset.currency))]
  const rows = showAll ? listed : listed.slice(0, COLLAPSED)

  return (
    <div>
      <button
        type="button"
        onClick={toggle}
        aria-expanded={open}
        className="text-sm text-sky-400 hover:underline"
      >
        {open ? 'Esconder encerradas' : 'Mostrar encerradas e lucro realizado'}
      </button>
      {open && failed && (
        <p className="mt-2 text-sm text-slate-500">Não foi possível carregar as encerradas.</p>
      )}
      {open && !failed && assets === null && (
        <p className="mt-2 text-sm text-slate-500">Carregando…</p>
      )}
      {open && assets !== null && (
        <div className="mt-3 overflow-hidden rounded-xl border border-slate-800 bg-slate-900">
          <div className="space-y-1 px-4 pt-4 text-sm sm:px-6">
            <p className="text-section">Lucro realizado</p>
            {currencies.map((currency) => {
              const own = (list: ListedAsset[]) => list.filter((asset) => asset.currency === currency)
              const ended = total(own(closed), (asset) => asset.realized_pnl)
              const still = total(own(partial), (asset) => asset.realized_pnl)
              return (
                <p key={currency} className="text-slate-400">
                  <span className={`font-semibold tabular-nums ${tone(ended + still)}`}>
                    {signed(ended + still, currency)}
                  </span>
                  : {signed(ended, currency)} nas encerradas e {signed(still, currency)} em vendas do
                  que você ainda tem.
                </p>
              )
            })}
            <p className="text-xs text-slate-500">
              Venda menos preço médio, na moeda do ativo, sem proventos. É o resultado, não uma
              apuração de imposto.
            </p>
          </div>
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-800 text-left text-xs text-slate-400">
                  <th className="px-4 py-2 font-normal sm:px-6">Ativo</th>
                  <th className="hidden px-3 py-2 font-normal sm:table-cell">Na carteira</th>
                  <th className="px-3 py-2 text-right font-normal">Vendas</th>
                  <th className="hidden px-3 py-2 text-right font-normal sm:table-cell">Proventos</th>
                  <th className="px-4 py-2 text-right font-normal sm:px-6">Total</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((asset) => {
                  const realized = Number(asset.realized_pnl)
                  const income = Number(asset.income)
                  return (
                    <tr key={asset.ticker} className="border-b border-slate-800/60 last:border-b-0">
                      <td className="max-w-52 truncate px-4 py-2 sm:px-6">
                        <TickerLink ticker={asset.ticker} />
                      </td>
                      <td className="hidden whitespace-nowrap px-3 py-2 tabular-nums text-slate-400 sm:table-cell">
                        {formatDate(asset.first_date)} a{' '}
                        {formatDate(asset.last_held ?? asset.first_date)}
                      </td>
                      <td className={`whitespace-nowrap px-3 py-2 text-right tabular-nums ${tone(realized)}`}>
                        {signed(realized, asset.currency)}
                      </td>
                      <td className="hidden whitespace-nowrap px-3 py-2 text-right tabular-nums text-slate-300 sm:table-cell">
                        {income ? formatMoney(asset.income, asset.currency) : '—'}
                      </td>
                      <td
                        className={`whitespace-nowrap px-4 py-2 text-right font-medium tabular-nums sm:px-6 ${tone(realized + income)}`}
                      >
                        {signed(realized + income, asset.currency)}
                      </td>
                    </tr>
                  )
                })}
                {rows.length === 0 && (
                  <tr>
                    <td colSpan={5} className="px-4 py-6 text-center text-slate-500">
                      Nenhuma posição encerrada aqui.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          {listed.length > COLLAPSED && (
            <button
              type="button"
              onClick={() => setShowAll(!showAll)}
              className="w-full border-t border-slate-800 px-4 py-2.5 text-sm text-slate-300 hover:bg-slate-800/40"
            >
              {showAll ? 'Mostrar só as mais recentes' : `Ver as ${listed.length} encerradas`}
            </button>
          )}
          {closed.length > listed.length && (
            <p className="border-t border-slate-800 px-4 py-2 text-xs text-slate-500 sm:px-6">
              {closed.length - listed.length} sem ganho nem perda (códigos de passagem e CDBs
              resgatados pelo custo) ficam fora da lista.
            </p>
          )}
        </div>
      )}
    </div>
  )
}
