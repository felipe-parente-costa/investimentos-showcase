import TickerLink from './TickerLink'
import { useMemo, useState } from 'react'
import type { Position } from '../api/client'
import {
  ASSET_CLASS_LABELS,
  CUSTODY_LABELS,
  CUSTODY_SHORT_LABELS,
  INDEXER_LABELS,
  formatDate,
  formatMoney,
  formatPercent,
  formatPoints,
  formatQuantity,
  formatSignedPercent,
  normalizeDecimal,
  prettifyInstitution,
} from '../lib/format'
import { classColor } from '../lib/colors'
import { useColumnSet, type ColumnSet } from '../lib/columnSets'
import type { TermKey } from '../lib/glossary'
import { FROZEN, WEB_COPY } from '../lib/webCopy'
import Info from './Info'

// First two letters of the ticker, uppercased (non-letters stripped so a BR
// suffix digit like PETR4 doesn't shift the pick — "PE", not "P4").
function initials(ticker: string): string {
  const letters = ticker.replace(/[^A-Za-zÀ-ÿ]/g, '')
  return (letters.slice(0, 2) || ticker.slice(0, 2)).toUpperCase()
}

type ColumnKey =
  | 'ticker'
  | 'asset_class'
  | 'indexer'
  | 'institution'
  | 'quantity'
  | 'average_price'
  | 'total_cost'
  | 'quote_price'
  | 'market_value_brl'
  | 'weight'
  | 'target_gap'
  | 'day_change'
  | 'unrealized_pnl'
  | 'income_total'
  | 'with_income'
  | 'income_12m'
  | 'dy_12m'
  | 'yield_on_cost'

type SortDirection = 'asc' | 'desc'

interface Column {
  key: ColumnKey
  label: string
  numeric: boolean
  info?: TermKey
}

const COLUMNS: Record<ColumnKey, Column> = {
  ticker: { key: 'ticker', label: 'Ativo', numeric: false },
  asset_class: { key: 'asset_class', label: 'Classe', numeric: false },
  indexer: { key: 'indexer', label: 'Indexador', numeric: false },
  institution: { key: 'institution', label: 'Corretora', numeric: false },
  quantity: { key: 'quantity', label: 'Quantidade', numeric: true },
  average_price: { key: 'average_price', label: 'Preço médio', numeric: true },
  total_cost: { key: 'total_cost', label: 'Custo', numeric: true },
  quote_price: { key: 'quote_price', label: 'Cotação', numeric: true },
  market_value_brl: { key: 'market_value_brl', label: 'Valor (R$)', numeric: true },
  weight: { key: 'weight', label: 'Peso', numeric: true },
  target_gap: { key: 'target_gap', label: 'Da meta', numeric: true, info: 'distanciaMeta' },
  day_change: { key: 'day_change', label: 'Última sessão', numeric: true, info: 'ultimaSessao' },
  unrealized_pnl: { key: 'unrealized_pnl', label: 'Resultado', numeric: true, info: 'naoRealizado' },
  income_total: { key: 'income_total', label: 'Proventos', numeric: true },
  with_income: { key: 'with_income', label: 'Com proventos', numeric: true, info: 'comProventos' },
  income_12m: { key: 'income_12m', label: 'Renda 12m', numeric: true },
  dy_12m: { key: 'dy_12m', label: 'DY 12m', numeric: true, info: 'dy' },
  yield_on_cost: { key: 'yield_on_cost', label: 'Sobre o custo', numeric: true, info: 'yieldOnCost' },
}

const SETS: Record<ColumnSet, ColumnKey[]> = {
  resumo: ['asset_class', 'quantity', 'quote_price', 'market_value_brl', 'weight', 'target_gap', 'unrealized_pnl'],
  desempenho: ['market_value_brl', 'day_change', 'unrealized_pnl', 'income_total', 'with_income'],
  renda: ['market_value_brl', 'income_12m', 'dy_12m', 'yield_on_cost', 'income_total'],
  conferencia: [
    'asset_class', 'indexer', ...(WEB_COPY ? [] : (['institution'] as const)), 'quantity', 'average_price', 'total_cost',
    'quote_price', 'market_value_brl', 'unrealized_pnl',
  ],
}

function textValue(p: Position, key: ColumnKey): string {
  switch (key) {
    case 'ticker':
      return `${p.ticker} ${p.asset_name ?? ''}`
    case 'asset_class':
      return ASSET_CLASS_LABELS[p.asset_class]
    case 'indexer':
      return p.indexer ? INDEXER_LABELS[p.indexer] : ''
    case 'institution':
      return prettifyInstitution(p.institution)
    default:
      return ''
  }
}

// O resultado em aberto mais tudo o que o ativo já pagou, na moeda dele.
function withIncome(p: Position): number | null {
  return p.unrealized_pnl != null ? Number(p.unrealized_pnl) + Number(p.income) : null
}

function overCost(p: Position, value: number | null): number | null {
  const cost = Number(p.total_cost)
  return value != null && cost > 0 ? value / cost : null
}

interface Context {
  total: number
  gaps: Map<string, number>
  // A data da cotação só importa ao conferir; atrasada, aparece sempre.
  showDates: boolean
}

// Percentuais comparados em pontos, para ">5" querer dizer acima de 5%.
function numberValue(p: Position, key: ColumnKey, { total, gaps }: Context): number | null {
  const number = (value: string | null) => (value != null ? Number(value) : null)
  const points = (value: number | null) => (value != null ? value * 100 : null)
  switch (key) {
    case 'quantity':
      return Number(p.quantity)
    case 'average_price':
      return Number(p.average_price)
    case 'total_cost':
      return Number(p.total_cost)
    case 'quote_price':
      return number(p.quote_price)
    case 'market_value_brl':
      return number(p.market_value_brl)
    case 'weight':
      return p.market_value_brl != null && total > 0
        ? (Number(p.market_value_brl) / total) * 100
        : null
    case 'target_gap':
      return points(gaps.get(p.ticker) ?? null)
    case 'day_change':
      return points(number(p.day_change_pct))
    case 'unrealized_pnl':
      return number(p.unrealized_pnl)
    case 'income_total':
      return Number(p.income)
    case 'with_income':
      return withIncome(p)
    case 'income_12m':
      return Number(p.income_12m)
    case 'dy_12m':
      return points(number(p.dy_12m_pct))
    case 'yield_on_cost':
      return points(overCost(p, Number(p.income_12m)))
    default:
      return null
  }
}

function sortValue(p: Position, key: ColumnKey, context: Context): string | number {
  if (!COLUMNS[key].numeric) return textValue(p, key)
  return numberValue(p, key, context) ?? Number.NEGATIVE_INFINITY
}

// A display-only aggregate of the same ticker held across custodies. The
// quantity/cost/value are summed and the average price recomputed, so the
// consolidated row answers "how much BTC do I have" while the per-custody
// rows below it show the hot/cold split. Never counted in totals.
function consolidate(leaves: Position[]): Position {
  const sum = (pick: (p: Position) => string | null) =>
    leaves.reduce((acc, p) => {
      const v = pick(p)
      return v == null ? acc : acc + Number(v)
    }, 0)
  const quantity = sum((p) => p.quantity)
  const totalCost = sum((p) => p.total_cost)
  const anyMv = leaves.some((p) => p.market_value_brl != null)
  const anyPnl = leaves.some((p) => p.unrealized_pnl != null)
  // DY of the aggregate = value-weighted mean of the custody DYs (same
  // result as income over summed market value, without re-deriving income).
  const dyLeaves = leaves.filter(
    (p) => p.dy_12m_pct != null && p.market_value_brl != null,
  )
  const dyValue = dyLeaves.reduce((acc, p) => acc + Number(p.market_value_brl), 0)
  const dy =
    dyLeaves.length > 0 && dyValue > 0
      ? dyLeaves.reduce(
          (acc, p) => acc + Number(p.dy_12m_pct) * Number(p.market_value_brl),
          0,
        ) / dyValue
      : null
  const head = leaves[0]
  return {
    ...head,
    custody: null,
    institution: null,
    quantity: String(quantity),
    total_cost: String(totalCost),
    average_price: quantity !== 0 ? String(totalCost / quantity) : '0',
    market_value_brl: anyMv ? String(sum((p) => p.market_value_brl)) : null,
    unrealized_pnl: anyPnl ? String(sum((p) => p.unrealized_pnl)) : null,
    income: String(sum((p) => p.income)),
    day_change_brl: leaves.some((p) => p.day_change_brl != null)
      ? String(sum((p) => p.day_change_brl))
      : null,
    income_12m: String(sum((p) => p.income_12m)),
    dy_12m_pct: dy != null ? String(dy) : null,
  }
}

type DisplayKind = 'single' | 'parent' | 'child'
interface DisplayRow {
  pos: Position
  kind: DisplayKind
}

function parseNumber(raw: string): number {
  const normalized = normalizeDecimal(raw)
  return normalized != null ? Number(normalized) : NaN
}

function matchesColumn(
  p: Position,
  key: ColumnKey,
  numeric: boolean,
  raw: string,
  context: Context,
): boolean {
  const needle = raw.trim().toLowerCase()
  if (!needle) return true
  if (!numeric) {
    return textValue(p, key).toLowerCase().includes(needle)
  }
  const value = numberValue(p, key, context)
  // Comparison operators for numeric columns: ">100", "<=0", "= 12".
  const op = needle.match(/^(>=|<=|>|<|=)\s*(-?[\d.,]+)$/)
  if (op) {
    if (value == null) return false
    const target = parseNumber(op[2])
    if (Number.isNaN(target)) return true
    switch (op[1]) {
      case '>':
        return value > target
      case '<':
        return value < target
      case '>=':
        return value >= target
      case '<=':
        return value <= target
      default:
        return value === target
    }
  }
  // Plain text: substring on the raw numeric value.
  return value != null && String(value).toLowerCase().includes(needle)
}

interface Props {
  positions: Position[]
  // Show the fixed-income indexer column (used in the Renda Fixa view).
  showIndexer?: boolean
  // Currency of the "Valor" column (BRL by default; USD for EUA/Cripto).
  valueCurrency?: string
  // Hide the "Classe" column when rendered inside a class/indexer group card
  // (redundant with the group header).
  hideClass?: boolean
  // False where income never applies (Renda Fixa, Cripto): the "Renda" set
  // falls back to "Resumo".
  showDy?: boolean
  // Distance from the target inside the segment, by ticker; the column only
  // exists when some asset has one.
  targetGaps?: Map<string, number>
  // Pin the header (labels + filters) to the top of the viewport while
  // scrolling — only makes sense for the standalone flat list; the nested
  // table inside a collapsible group stays static (it would stick to the
  // viewport top detached from its own short, already-visible card).
  stickyHeader?: boolean
  // Dentro de um grupo: sem borda, título e filtros próprios — o cabeçalho do
  // grupo já diz o que é, e filtrar é papel da lista plana.
  embedded?: boolean
  // Quem chama já mostra "Posições (n)" acima da tabela.
  hideTitle?: boolean
  // De quanto é o peso: a lista inteira, quando a tabela é só um grupo dela.
  weightTotal?: number
}

// Com poucas linhas, filtrar custa mais do que olhar.
const FILTER_FROM = 9

const NO_GAPS = new Map<string, number>()

function tone(value: number | null): string {
  if (value == null || value === 0) return 'text-slate-400'
  return value > 0 ? 'text-green-400' : 'text-red-400'
}

// Valor e, embaixo, quanto ele é do custo.
function Result({ value, ratio, currency }: { value: number | null; ratio: number | null; currency: string }) {
  if (value == null) return <span className="text-slate-400">—</span>
  return (
    <span className={tone(value)}>
      {formatMoney(String(value), currency)}
      {ratio != null && <span className="block text-xs">{formatSignedPercent(ratio)}</span>}
    </span>
  )
}

function Cell({
  position,
  column,
  context,
  valueCurrency,
}: {
  position: Position
  column: ColumnKey
  context: Context
  valueCurrency: string
}) {
  const value = numberValue(position, column, context)
  const percent = value != null ? formatPercent(value / 100) : '—'
  switch (column) {
    case 'asset_class':
    case 'indexer':
      return <>{textValue(position, column) || '—'}</>
    case 'institution':
      return (
        <>
          {position.institution == null && position.market === 'crypto'
            ? '—'
            : prettifyInstitution(position.institution)}
        </>
      )
    case 'quantity':
      return <>{formatQuantity(position.quantity, position.market)}</>
    case 'average_price':
      return <>{formatMoney(position.average_price, position.currency)}</>
    case 'total_cost':
      return <>{formatMoney(position.total_cost, position.currency)}</>
    case 'quote_price':
      if (!position.priced) return <span className="text-slate-500">a custo</span>
      return (
        <>
          {formatMoney(position.quote_price, position.quote_currency ?? 'BRL')}
          {position.quote_stale && !FROZEN ? (
            <span className="block text-xs text-amber-400">atrasada</span>
          ) : (
            context.showDates && position.quote_date && (
              <span className="block text-xs text-slate-500">{formatDate(position.quote_date)}</span>
            )
          )}
        </>
      )
    case 'market_value_brl':
      return <span className="font-medium">{formatMoney(position.market_value_brl, valueCurrency)}</span>
    case 'target_gap':
      return <>{value != null ? formatPoints(value / 100, true) : '—'}</>
    case 'day_change': {
      // Um dia não é resultado: fica em tom neutro, como na Visão geral. O
      // valor sai do percentual para seguir a moeda da tela (EUA e Cripto em US$).
      const market = Number(position.market_value_brl)
      const dayAmount =
        value != null && position.market_value_brl != null && value > -100
          ? market - market / (1 + value / 100)
          : null
      return (
        <>
          {value != null ? formatSignedPercent(value / 100) : '—'}
          {dayAmount != null && (
            <span className="block text-xs text-slate-500">{formatMoney(String(dayAmount), valueCurrency)}</span>
          )}
        </>
      )
    }
    case 'unrealized_pnl':
      return <Result value={value} ratio={overCost(position, value)} currency={position.currency} />
    case 'with_income':
      return <Result value={value} ratio={overCost(position, value)} currency={position.currency} />
    case 'income_total':
    case 'income_12m':
      return <>{value ? formatMoney(String(value), position.currency) : '—'}</>
    default:
      return <>{percent}</>
  }
}

export default function PositionsTable({
  positions,
  showIndexer = false,
  valueCurrency = 'BRL',
  hideClass = false,
  embedded = false,
  showDy = true,
  stickyHeader = false,
  targetGaps = NO_GAPS,
  hideTitle = false,
  weightTotal,
}: Props) {
  const chosen = useColumnSet()
  const set = !showDy && chosen === 'renda' ? 'resumo' : chosen
  const [sortKey, setSortKey] = useState<ColumnKey>('market_value_brl')
  const [direction, setDirection] = useState<SortDirection>('desc')
  // Ativo em duas custódias é uma linha só; quente e fria abrem num clique.
  const [split, setSplit] = useState<Set<string>>(new Set())
  const [filters, setFilters] = useState<Partial<Record<ColumnKey, string>>>({})

  const columns = useMemo(() => {
    const hasGaps = positions.some((p) => targetGaps.has(p.ticker))
    const oneClass = new Set(positions.map((p) => p.asset_class)).size <= 1
    const keys: ColumnKey[] = ['ticker', ...SETS[set]]
    return keys
      .filter(
        (key) =>
          (showIndexer || key !== 'indexer') &&
          ((!hideClass && !oneClass) || key !== 'asset_class') &&
          (showDy || !['income_total', 'with_income'].includes(key)) &&
          (hasGaps || key !== 'target_gap'),
      )
      .map((key) =>
        key === 'market_value_brl' && valueCurrency === 'USD'
          ? { ...COLUMNS[key], label: 'Valor (US$)' }
          : COLUMNS[key],
      )
  }, [set, positions, targetGaps, showIndexer, hideClass, showDy, valueCurrency])

  // A coluna que ordenava pode não existir no conjunto novo.
  const activeSort = columns.some((c) => c.key === sortKey) ? sortKey : 'market_value_brl'

  const context = useMemo<Context>(
    () => ({
      total:
        weightTotal ??
        positions.reduce(
          (sum, p) => sum + (p.market_value_brl != null ? Number(p.market_value_brl) : 0),
          0,
        ),
      gaps: targetGaps,
      showDates: set === 'conferencia',
    }),
    [positions, targetGaps, weightTotal, set],
  )

  const hasFilters = columns.some((c) => filters[c.key]?.trim())

  const { rows, filteredCount } = useMemo(() => {
    const sign = direction === 'asc' ? 1 : -1
    const active = columns.filter((c) => (filters[c.key] ?? '').trim())
    const filtered = positions.filter((p) =>
      active.every((c) => matchesColumn(p, c.key, c.numeric, filters[c.key] ?? '', context)),
    )

    // Group by ticker so multi-custody holdings get a consolidated row.
    const byTicker = new Map<string, Position[]>()
    for (const p of filtered) {
      const arr = byTicker.get(p.ticker) ?? []
      arr.push(p)
      byTicker.set(p.ticker, arr)
    }

    const compare = (a: Position, b: Position) => {
      const left = sortValue(a, activeSort, context)
      const right = sortValue(b, activeSort, context)
      if (typeof left === 'string' && typeof right === 'string') {
        return sign * left.localeCompare(right, 'pt-BR')
      }
      return sign * (Number(left) - Number(right))
    }

    const groups = [...byTicker.values()].map((leaves) => ({
      leaves,
      agg: leaves.length > 1 ? consolidate(leaves) : leaves[0],
    }))
    groups.sort((a, b) => compare(a.agg, b.agg))

    const display: DisplayRow[] = []
    for (const { leaves, agg } of groups) {
      if (leaves.length > 1) {
        display.push({ pos: agg, kind: 'parent' })
        if (!split.has(agg.ticker)) continue
        for (const leaf of [...leaves].sort((a, b) =>
          (a.custody ?? '').localeCompare(b.custody ?? ''),
        )) {
          display.push({ pos: leaf, kind: 'child' })
        }
      } else {
        display.push({ pos: leaves[0], kind: 'single' })
      }
    }
    return { rows: display, filteredCount: filtered.length }
  }, [positions, activeSort, direction, filters, context, columns, split])

  function toggleSplit(ticker: string) {
    setSplit((current) => {
      const next = new Set(current)
      if (!next.delete(ticker)) next.add(ticker)
      return next
    })
  }

  function toggleSort(key: ColumnKey) {
    if (key === activeSort) {
      setDirection(direction === 'asc' ? 'desc' : 'asc')
    } else {
      setSortKey(key)
      setDirection(COLUMNS[key].numeric ? 'desc' : 'asc')
    }
  }

  function setFilter(key: ColumnKey, value: string) {
    setFilters((current) => ({ ...current, [key]: value }))
  }

  return (
    <div className={embedded ? '' : 'rounded-xl border border-slate-800 bg-slate-900'}>
      {!embedded && (!hideTitle || hasFilters) && (
        <div className="flex items-center justify-between gap-4 px-4 pt-4">
          <p className="text-sm text-slate-400">
            Posições{' '}
            <span className="text-xs text-slate-500">
              ({filteredCount}
              {filteredCount !== positions.length && ` de ${positions.length}`})
            </span>
          </p>
          {hasFilters && (
            <button
              type="button"
              onClick={() => setFilters({})}
              className="text-xs text-sky-400 hover:underline"
            >
              Limpar filtros
            </button>
          )}
        </div>
      )}

      {/* Janela estreita: duas linhas por posição, sem rolagem lateral. */}
      <ul className="divide-y divide-slate-800/60 text-sm sm:hidden">
        {rows.map(({ pos, kind }) => (
          <li
            key={`${pos.ticker}-${kind === 'parent' ? 'total' : pos.custody ?? ''}`}
            className={`px-4 py-2.5 ${kind === 'child' ? 'pl-8 text-slate-400' : ''}`}
          >
            <div className="flex items-baseline justify-between gap-3">
              <span className="min-w-0 truncate">
                <TickerLink ticker={pos.ticker} />
                <PositionTags
                  position={pos}
                  open={split.has(pos.ticker)}
                  onToggle={kind === 'parent' ? toggleSplit : undefined}
                />
              </span>
              <span className="shrink-0 font-medium tabular-nums">
                {formatMoney(pos.market_value_brl, valueCurrency)}
              </span>
            </div>
            <NarrowDetail position={pos} set={set} context={context} />
          </li>
        ))}
        {rows.length === 0 && (
          <li className="px-4 py-6 text-center text-slate-500">
            Nenhuma posição corresponde aos filtros.
          </li>
        )}
      </ul>

      <div
        className={`hidden overflow-x-auto sm:block ${stickyHeader ? 'max-h-[70vh] overflow-y-auto rounded-xl' : ''}`}
      >
        <table className="w-full text-sm">
          <thead>
            <tr
              className={`border-b border-slate-800/60 text-left text-xs text-slate-400 ${
                stickyHeader ? 'sticky top-0 z-10 bg-slate-900' : ''
              }`}
            >
              {columns.map((column) => (
                <th
                  key={column.key}
                  className={`whitespace-nowrap px-3 pt-3 font-medium ${embedded || positions.length < FILTER_FROM ? 'pb-2' : ''} ${
                    column.numeric ? 'text-right' : ''
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => toggleSort(column.key)}
                    className="hover:text-slate-200"
                  >
                    {column.label}
                    {activeSort === column.key && (direction === 'asc' ? ' ▲' : ' ▼')}
                  </button>
                  {column.info && <Info term={column.info} />}
                </th>
              ))}
            </tr>
            {!embedded && positions.length >= FILTER_FROM && (
              <tr className="border-b border-slate-800">
                {columns.map((column) => (
                  <th key={column.key} className="px-2 pb-2 pt-1">
                    <input
                      type="search"
                      value={filters[column.key] ?? ''}
                      onChange={(event) => setFilter(column.key, event.target.value)}
                      placeholder={column.numeric ? '>0' : 'filtrar…'}
                      aria-label={`Filtrar por ${column.label}`}
                      className={`w-full rounded border border-slate-700 bg-slate-950 px-2 py-1 text-xs font-normal normal-case text-slate-200 placeholder:text-slate-500 focus:border-sky-600 focus:outline-none ${
                        column.numeric ? 'text-right' : ''
                      }`}
                    />
                  </th>
                ))}
              </tr>
            )}
          </thead>
          <tbody>
            {rows.map(({ pos: position, kind }) => (
              <tr
                key={`${position.ticker}-${kind === 'parent' ? 'total' : position.custody ?? ''}`}
                className={`border-b border-slate-800/60 last:border-b-0 hover:bg-slate-800/40 ${
                  kind === 'parent' && split.has(position.ticker) ? 'bg-slate-800/30 font-medium' : ''
                } ${kind === 'child' ? 'text-slate-400' : ''}`}
              >
                <td className={`px-3 py-3 ${kind === 'child' ? 'pl-8' : ''}`}>
                  <div className="flex items-center gap-2.5">
                    <span
                      aria-hidden="true"
                      className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-semibold text-slate-200"
                      style={{
                        backgroundColor: `color-mix(in srgb, ${classColor(position.asset_class, position.market)} 30%, transparent)`,
                      }}
                    >
                      {initials(position.ticker)}
                    </span>
                    <div className="min-w-0 whitespace-nowrap">
                      <TickerLink ticker={position.ticker} />
                      <PositionTags
                        position={position}
                        open={split.has(position.ticker)}
                        onToggle={kind === 'parent' ? toggleSplit : undefined}
                      />
                      {kind !== 'child' && position.asset_name && (
                        <span className="mt-0.5 block max-w-56 truncate text-xs text-slate-500">
                          {position.asset_name}
                        </span>
                      )}
                    </div>
                  </div>
                </td>
                {columns.slice(1).map((column) => (
                  <td
                    key={column.key}
                    className={`px-3 py-3 ${
                      column.numeric ? 'whitespace-nowrap text-right tabular-nums' : 'whitespace-nowrap text-slate-300'
                    }`}
                  >
                    <Cell
                      position={position}
                      column={column.key}
                      context={context}
                      valueCurrency={valueCurrency}
                    />
                  </td>
                ))}
              </tr>
            ))}
            {rows.length === 0 && (
              <tr>
                <td colSpan={columns.length} className="px-4 py-6 text-center text-slate-500">
                  Nenhuma posição corresponde aos filtros.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  )
}

function PositionTags({
  position,
  open,
  onToggle,
}: {
  position: Position
  open: boolean
  onToggle?: (ticker: string) => void
}) {
  return (
    <>
      {onToggle && (
        <button
          type="button"
          aria-expanded={open}
          onClick={() => onToggle(position.ticker)}
          className="ml-2 rounded bg-slate-500/20 px-1.5 py-0.5 text-xs font-medium text-slate-300 hover:bg-slate-500/30"
        >
          {open ? '▾' : '▸'} por custódia
        </button>
      )}
      {position.custody && (
        <span
          title={CUSTODY_LABELS[position.custody]}
          className={`ml-2 rounded px-1.5 py-0.5 text-xs font-medium ${
            position.custody === 'cold_wallet'
              ? 'bg-sky-500/15 text-sky-300'
              : 'bg-amber-500/15 text-amber-300'
          }`}
        >
          {CUSTODY_SHORT_LABELS[position.custody]}
        </span>
      )}
    </>
  )
}

// A segunda linha da posição na tela estreita: à esquerda o contexto, à
// direita o número do conjunto escolhido.
function NarrowDetail({
  position: p,
  set,
  context,
}: {
  position: Position
  set: ColumnSet
  context: Context
}) {
  const pnl = p.unrealized_pnl != null ? Number(p.unrealized_pnl) : null
  const total = withIncome(p)
  const weight = numberValue(p, 'weight', context)
  let left = `${formatQuantity(p.quantity, p.market)}${weight != null ? ` · ${formatPercent(weight / 100)}` : ''}`
  let value: number | null = pnl
  let right = pnl != null ? formatMoney(String(pnl), p.currency) : 'a custo'
  let ratio = overCost(p, pnl)
  if (set === 'desempenho') {
    left = p.day_change_pct != null ? `última sessão ${formatSignedPercent(Number(p.day_change_pct))}` : ''
    value = total
    right = total != null ? `${formatMoney(String(total), p.currency)} com proventos` : '—'
    ratio = overCost(p, total)
  } else if (set === 'renda') {
    left = p.dy_12m_pct != null ? `DY ${formatPercent(Number(p.dy_12m_pct))}` : 'sem DY'
    value = null
    right = `${formatMoney(p.income_12m, p.currency)} em 12m`
    ratio = null
  } else if (set === 'conferencia') {
    left = `${formatQuantity(p.quantity, p.market)} × PM ${formatMoney(p.average_price, p.currency)}`
  }
  return (
    <div className="mt-0.5 flex items-baseline justify-between gap-3 text-xs tabular-nums">
      <span className="min-w-0 truncate text-slate-500">{left}</span>
      <span className={`shrink-0 ${tone(value)}`}>
        {right}
        {ratio != null && ` (${formatSignedPercent(ratio)})`}
      </span>
    </div>
  )
}
