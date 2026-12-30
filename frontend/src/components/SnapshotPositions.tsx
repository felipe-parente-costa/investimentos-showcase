import { useMemo, useState } from 'react'
import type { SnapshotPosition } from '../api/client'
import { dashboardGroup, DASHBOARD_GROUPS } from '../lib/grouping'
import { formatMoney, formatPercent, formatQuantity, prettifyInstitution } from '../lib/format'
import { WEB_COPY } from '../lib/webCopy'
import TickerLink from './TickerLink'

function sum(positions: SnapshotPosition[], pick: (p: SnapshotPosition) => string | null): number {
  return positions.reduce((total, p) => total + Number(pick(p) ?? 0), 0)
}

function tone(value: number | null): string {
  if (value == null || value === 0) return 'text-slate-400'
  return value > 0 ? 'text-green-400' : 'text-red-400'
}

// A carteira de um relatório mensal, nos mesmos grupos da Visão geral.
export default function SnapshotPositions({
  title,
  positions,
}: {
  title: string
  positions: SnapshotPosition[]
}) {
  const [open, setOpen] = useState<Set<string>>(new Set())
  const total = sum(positions, (p) => p.market_value_brl)
  const groups = useMemo(() => {
    const byId = new Map<string, SnapshotPosition[]>()
    for (const p of positions) {
      const id = dashboardGroup(p)
      byId.set(id, [...(byId.get(id) ?? []), p])
    }
    return [...byId.entries()]
      .map(([id, own]) => ({
        id,
        meta: DASHBOARD_GROUPS[id],
        value: sum(own, (p) => p.market_value_brl),
        positions: [...own].sort((a, b) => Number(b.market_value_brl) - Number(a.market_value_brl)),
      }))
      .sort((a, b) => b.value - a.value)
  }, [positions])

  function toggle(id: string) {
    setOpen((current) => {
      const next = new Set(current)
      if (!next.delete(id)) next.add(id)
      return next
    })
  }

  return (
    <div className="space-y-2">
      <p className="text-section">{title}</p>
      {groups.map((group) => (
        <div
          key={group.id}
          className="overflow-hidden rounded-xl border border-slate-800 bg-slate-900"
        >
          <button
            type="button"
            aria-expanded={open.has(group.id)}
            onClick={() => toggle(group.id)}
            className="flex w-full items-center gap-3 px-4 py-3 text-left text-sm hover:bg-slate-800/40"
          >
            <span aria-hidden="true" className="text-slate-500">
              {open.has(group.id) ? '▾' : '▸'}
            </span>
            <span
              aria-hidden="true"
              className="h-3 w-3 shrink-0 rounded-sm"
              style={{ backgroundColor: group.meta.color }}
            />
            <span className="font-medium text-slate-200">{group.meta.label}</span>
            <span className="hidden text-xs text-slate-500 sm:inline">
              {group.positions.length} {group.positions.length === 1 ? 'posição' : 'posições'}
            </span>
            <span className="ml-auto text-xs tabular-nums text-slate-500">
              {formatPercent(total > 0 ? group.value / total : 0)}
            </span>
            <span className="w-28 text-right font-medium tabular-nums text-slate-100">
              {formatMoney(String(group.value))}
            </span>
          </button>
          {open.has(group.id) && (
            <table className="w-full border-t border-slate-800 text-sm">
              <thead>
                <tr className="border-b border-slate-800/60 text-left text-xs text-slate-400">
                  <th className="px-4 py-2 font-normal">Ativo</th>
                  {!WEB_COPY && (
                    <th className="hidden px-4 py-2 font-normal md:table-cell">Corretora</th>
                  )}
                  <th className="hidden px-4 py-2 text-right font-normal sm:table-cell">Quantidade</th>
                  <th className="hidden px-4 py-2 text-right font-normal md:table-cell">Preço médio</th>
                  <th className="px-4 py-2 text-right font-normal">Valor</th>
                  <th className="px-4 py-2 text-right font-normal">Resultado</th>
                </tr>
              </thead>
              <tbody className="tabular-nums">
                {group.positions.map((p) => {
                  const pnl = p.unrealized_pnl_brl != null ? Number(p.unrealized_pnl_brl) : null
                  return (
                    <tr
                      key={`${p.ticker}-${p.institution ?? ''}-${p.custody ?? ''}`}
                      className="border-b border-slate-800/60 last:border-b-0"
                    >
                      <td className="px-4 py-2">
                        <TickerLink ticker={p.ticker} />
                      </td>
                      {!WEB_COPY && (
                        <td className="hidden px-4 py-2 text-slate-300 md:table-cell">
                          {p.institution == null && p.market === 'crypto'
                            ? '—'
                            : prettifyInstitution(p.institution)}
                        </td>
                      )}
                      <td className="hidden px-4 py-2 text-right sm:table-cell">
                        {formatQuantity(p.quantity, p.market)}
                      </td>
                      <td className="hidden px-4 py-2 text-right md:table-cell">
                        {formatMoney(p.average_price, p.currency)}
                      </td>
                      <td className="whitespace-nowrap px-4 py-2 text-right">
                        {formatMoney(p.market_value_brl)}
                      </td>
                      <td className={`whitespace-nowrap px-4 py-2 text-right ${tone(pnl)}`}>
                        {pnl == null ? '—' : formatMoney(p.unrealized_pnl_brl)}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          )}
        </div>
      ))}
    </div>
  )
}
