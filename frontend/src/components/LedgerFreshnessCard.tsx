import { useEffect, useState } from 'react'
import { getLedgerFreshness, type LedgerFreshness } from '../api/client'
import { formatDate } from '../lib/format'

const dateTimeFormatter = new Intl.DateTimeFormat('pt-BR', {
  timeZone: 'America/Sao_Paulo',
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
})

function daysAgo(iso: string): number {
  return Math.floor((Date.now() - new Date(iso).getTime()) / 86_400_000)
}

// Frescor do razão por fonte: as cotações se atualizam sozinhas, as
// quantidades só mudam quando um extrato é importado. `reloadKey` muda a
// cada import concluído para a tabela refletir o upload na hora.
export default function LedgerFreshnessCard({ reloadKey }: { reloadKey: number }) {
  const [data, setData] = useState<LedgerFreshness | null>(null)

  useEffect(() => {
    getLedgerFreshness()
      .then(setData)
      .catch(() => setData(null))
  }, [reloadKey])

  if (!data) return null

  return (
    <div className="rounded-xl border border-slate-800 bg-slate-900 p-4">
      <h3 className="text-sm font-medium">Última importação por fonte</h3>
      <div className="mt-3 overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead className="text-slate-500">
            <tr>
              <th className="pb-2 pr-4 font-normal">Fonte</th>
              <th className="pb-2 pr-4 font-normal">Importado em</th>
              <th className="pb-2 pr-4 font-normal">Arquivo cobre até</th>
              <th className="pb-2 pr-4 font-normal">Última transação</th>
              <th className="pb-2 text-right font-normal">Transações</th>
            </tr>
          </thead>
          <tbody className="text-slate-300">
            {data.sources.map((s) => (
              <tr key={s.source} className="border-t border-slate-800">
                <td className="py-2 pr-4 font-medium">{s.label}</td>
                <td className={`py-2 pr-4 ${s.stale ? 'text-amber-300' : ''}`}>
                  {s.last_import_at ? (
                    <span
                      title={
                        s.last_import_inferred
                          ? 'Sem registro de upload ainda: data da linha mais nova gravada'
                          : undefined
                      }
                    >
                      {s.stale && '⚠ '}
                      {dateTimeFormatter.format(new Date(s.last_import_at))}
                      <span className="text-slate-500"> · há {daysAgo(s.last_import_at)} d</span>
                      {s.last_import_inferred && <span className="text-slate-500"> *</span>}
                    </span>
                  ) : (
                    <span className="text-slate-500">—</span>
                  )}
                </td>
                <td className="py-2 pr-4">
                  {s.covers_until ? formatDate(s.covers_until) : <span className="text-slate-500">—</span>}
                </td>
                <td className="py-2 pr-4">
                  {s.last_transaction_date ? (
                    formatDate(s.last_transaction_date)
                  ) : (
                    <span className="text-slate-500">—</span>
                  )}
                </td>
                <td className="py-2 text-right tabular-nums">{s.transactions}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {data.sources.some((s) => s.last_import_inferred) && (
        <p className="mt-2 text-xs text-slate-500">
          * Fonte ainda sem upload registrado: a data é a da linha mais nova gravada.
          Some no próximo import.
        </p>
      )}
      <p className="mt-1 text-xs text-slate-500">
        Alerta com mais de 30 dias sem importar. Lançamentos manuais não entram no alerta.
      </p>
    </div>
  )
}
