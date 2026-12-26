import type { AssetClass, Market, Position } from '../api/client'
import type { Slice } from '../components/AllocationBars'
import { ASSET_CLASS_LABELS } from './format'

// Soma o valor de mercado das posições por rótulo. Sem cotação fica de fora.
export function sliceBy<T extends { market_value_brl: string | null }>(
  positions: T[],
  label: (p: T) => string,
  color?: (p: T) => string,
): Slice[] {
  const groups = new Map<string, Slice>()
  for (const position of positions) {
    if (position.market_value_brl == null) continue
    const key = label(position)
    const slice = groups.get(key) ?? { label: key, value: 0, color: color?.(position) }
    slice.value += Number(position.market_value_brl)
    groups.set(key, slice)
  }
  return [...groups.values()]
}

// ETF reúne muitos setores: a fonte não dá um, e "Sem setor" parecia falha.
export function sectorLabel(p: Position): string {
  return p.sector ?? (p.asset_class === 'etf' ? 'ETFs' : 'Sem setor')
}

// Separa Ações (BR) de Ações EUA: as duas têm asset_class 'stock'.
export function classLabel(p: { asset_class: AssetClass; market: Market }): string {
  if (p.asset_class === 'stock') return p.market === 'us' ? 'Ações EUA' : 'Ações'
  return ASSET_CLASS_LABELS[p.asset_class]
}
