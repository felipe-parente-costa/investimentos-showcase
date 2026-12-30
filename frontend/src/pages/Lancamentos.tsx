import { STATIC_DEMO } from '../api/staticDemo'
import TickerLink from '../components/TickerLink'
import { Fragment, useCallback, useEffect, useState } from 'react'
import {
  transactionsCsvUrl,
  createTransaction,
  deleteTransaction,
  getTransactions,
  updateTransaction,
  type Operation,
  type Source,
  type Transaction,
  type TransactionInput,
  type TransactionQuery,
} from '../api/client'
import AdjustmentsToggle from '../components/AdjustmentsToggle'
import TransactionForm from '../components/TransactionForm'
import {
  CUSTODY_LABELS,
  CUSTODY_SHORT_LABELS,
  OPERATION_LABELS,
  SOURCE_LABELS,
  formatDate,
  formatMoney,
  formatQuantity,
} from '../lib/format'

const PAGE_SIZE = 50

type SortField = NonNullable<TransactionQuery['sort']>

const SOURCE_OPTIONS: Source[] = ['cei', 'avenue', 'binance', 'manual']

const inputClass =
  'rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-sm text-slate-200 ' +
  'placeholder:text-slate-500 focus:border-sky-600 focus:outline-none'

const COLUMNS: { key: SortField; label: string; numeric: boolean }[] = [
  { key: 'date', label: 'Data', numeric: false },
  { key: 'ticker', label: 'Ativo', numeric: false },
  { key: 'operation', label: 'Tipo', numeric: false },
  { key: 'total_value', label: 'Total', numeric: true },
  { key: 'source', label: 'Fonte', numeric: false },
]

export default function Lancamentos() {
  const [items, setItems] = useState<Transaction[] | null>(null)
  const [total, setTotal] = useState(0)
  const [offset, setOffset] = useState(0)
  const [ticker, setTicker] = useState('')
  const [source, setSource] = useState<Source | ''>('')
  const [operation, setOperation] = useState<Operation | ''>('')
  const [dateFrom, setDateFrom] = useState('')
  const [dateTo, setDateTo] = useState('')
  const [sort, setSort] = useState<SortField>('date')
  const [order, setOrder] = useState<'asc' | 'desc'>('desc')
  const [showAdjustments, setShowAdjustments] = useState(false)
  const [hiddenCount, setHiddenCount] = useState(0)
  const [editing, setEditing] = useState<Transaction | 'new' | null>(null)
  const [error, setError] = useState<string | null>(null)

  // Quem filtra por transferência quer ver justamente os ajustes.
  const wantsAdjustments = operation === 'transfer' || operation === 'custody_transfer'
  const adjustments = showAdjustments || wantsAdjustments

  const load = useCallback(() => {
    getTransactions({
      ticker: ticker || undefined,
      source: source || undefined,
      operation: operation || undefined,
      date_from: dateFrom || undefined,
      date_to: dateTo || undefined,
      sort,
      order,
      limit: PAGE_SIZE,
      offset,
      adjustments,
    })
      .then((data) => {
        setItems(data.items)
        setTotal(data.total)
        setHiddenCount(data.hidden_adjustments)
        setError(null)
      })
      .catch(() => setError('Não foi possível carregar os lançamentos.'))
  }, [ticker, source, operation, dateFrom, dateTo, sort, order, offset, adjustments])

  useEffect(() => {
    load()
  }, [load])

  // Filter changes reset to the first page.
  function onFilterChange<T>(setter: (value: T) => void) {
    return (value: T) => {
      setter(value)
      setOffset(0)
    }
  }

  function toggleSort(field: SortField) {
    if (field === sort) {
      setOrder(order === 'asc' ? 'desc' : 'asc')
    } else {
      setSort(field)
      setOrder('desc')
    }
    setOffset(0)
  }

  async function handleSubmit(input: TransactionInput) {
    if (editing === 'new') {
      await createTransaction(input)
    } else if (editing) {
      await updateTransaction(editing.id, input)
    }
    setEditing(null)
    load()
  }

  async function handleDelete(transaction: Transaction) {
    if (!window.confirm(`Excluir o lançamento manual de ${transaction.ticker}?`)) {
      return
    }
    try {
      await deleteTransaction(transaction.id)
      load()
    } catch (exc) {
      setError(exc instanceof Error ? exc.message : 'Erro ao excluir.')
    }
  }

  const page = Math.floor(offset / PAGE_SIZE) + 1
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE))

  return (
    <main className="mx-auto max-w-6xl space-y-4 p-4 sm:p-6">
      <h2 className="font-display text-xl font-semibold">Lançamentos</h2>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-wrap items-end gap-3">
          <label className="flex flex-col gap-1">
            <span className="text-xs text-slate-500">Ativo</span>
            <input
              type="search"
              value={ticker}
              onChange={(e) => onFilterChange(setTicker)(e.target.value)}
              placeholder="ticker…"
              className={`w-32 ${inputClass}`}
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-xs text-slate-500">Fonte</span>
            <select
              value={source}
              onChange={(e) => onFilterChange(setSource)(e.target.value as Source | '')}
              className={inputClass}
            >
              <option value="">Todas</option>
              {SOURCE_OPTIONS.map((s) => (
                <option key={s} value={s}>
                  {SOURCE_LABELS[s]}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-xs text-slate-500">Tipo</span>
            <select
              value={operation}
              onChange={(e) =>
                onFilterChange(setOperation)(e.target.value as Operation | '')
              }
              className={inputClass}
            >
              <option value="">Todos</option>
              {Object.entries(OPERATION_LABELS).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-xs text-slate-500">De</span>
            <input
              type="date"
              value={dateFrom}
              onChange={(e) => onFilterChange(setDateFrom)(e.target.value)}
              className={inputClass}
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-xs text-slate-500">Até</span>
            <input
              type="date"
              value={dateTo}
              onChange={(e) => onFilterChange(setDateTo)(e.target.value)}
              className={inputClass}
            />
          </label>
        </div>
        {!STATIC_DEMO && (
          <div className="flex gap-2">
            <a
              href={transactionsCsvUrl({
                ticker: ticker || undefined,
                source: source || undefined,
                operation: operation || undefined,
                date_from: dateFrom || undefined,
                date_to: dateTo || undefined,
                sort,
                order,
              })}
              download
              title="Todos os lançamentos com os filtros atuais, sem paginação e sempre com os ajustes"
              className="rounded-lg border border-slate-700 px-3 py-1.5 text-sm text-slate-300 hover:bg-slate-800"
            >
              Exportar CSV
            </a>
            <button
              type="button"
              onClick={() => setEditing('new')}
              className="rounded-lg bg-sky-600 px-4 py-1.5 text-sm font-medium text-inkbrass hover:bg-sky-500"
            >
              Novo lançamento
            </button>
          </div>
        )}
      </div>

      {!wantsAdjustments && (
        <AdjustmentsToggle
          shown={showAdjustments}
          hidden={hiddenCount}
          onChange={onFilterChange(setShowAdjustments)}
        />
      )}

      {editing !== null && (
        <TransactionForm
          initial={editing === 'new' ? null : editing}
          onSubmit={handleSubmit}
          onCancel={() => setEditing(null)}
        />
      )}

      {error && (
        <div className="rounded-xl border border-red-900 bg-alarm p-4 text-sm text-red-300">
          {error}
        </div>
      )}

      {/* Janela estreita: duas linhas por lançamento, com o valor à vista. */}
      <ul className="divide-y divide-slate-800/60 rounded-xl border border-slate-800 bg-slate-900 text-sm sm:hidden">
        {(items ?? []).map((tx) => (
          <li key={tx.id} className="px-4 py-2.5">
            <div className="flex items-baseline justify-between gap-3">
              <span className="min-w-0 truncate">
                <TickerLink ticker={tx.ticker} />
                <span className="ml-2 text-slate-400">{OPERATION_LABELS[tx.operation]}</span>
                {tx.is_adjustment && <span className="ml-2 text-xs text-slate-500">ajuste</span>}
              </span>
              <span className="shrink-0 font-medium tabular-nums">
                {formatMoney(tx.total_value, tx.currency)}
              </span>
            </div>
            <div className="mt-0.5 flex items-baseline justify-between gap-3 text-xs tabular-nums text-slate-500">
              <span className="min-w-0 truncate">
                {formatDate(tx.date)} · {SOURCE_LABELS[tx.source]}
              </span>
              <span className="shrink-0">
                {Number(tx.quantity) !== 0 &&
                  `${formatQuantity(tx.quantity, tx.market)} × ${formatMoney(tx.unit_price, tx.currency)}`}
              </span>
            </div>
            {tx.source === 'manual' && (
              <div className="mt-1 flex gap-4 text-xs">
                <button
                  type="button"
                  onClick={() => setEditing(tx)}
                  className="py-1 text-sky-400 hover:underline"
                >
                  Editar
                </button>
                <button
                  type="button"
                  onClick={() => handleDelete(tx)}
                  className="py-1 text-red-400 hover:underline"
                >
                  Excluir
                </button>
              </div>
            )}
          </li>
        ))}
        {!items?.length && (
          <li className="px-4 py-6 text-center text-slate-500">
            {items || error ? 'Nenhum lançamento encontrado.' : 'Carregando…'}
          </li>
        )}
      </ul>

      <div className="hidden overflow-x-auto rounded-xl border border-slate-800 bg-slate-900 sm:block">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-slate-800 text-left text-xs text-slate-400">
              {COLUMNS.map((column) => (
                <Fragment key={column.key}>
                {column.key === 'total_value' && (
                  <>
                    <th className="px-4 py-3 text-right font-medium">Quantidade</th>
                    <th className="px-4 py-3 text-right font-medium">Preço</th>
                  </>
                )}
                <th className={column.numeric ? 'text-right' : ''}>
                  <button
                    type="button"
                    onClick={() => toggleSort(column.key)}
                    className={`px-4 py-3 font-medium hover:text-slate-200 ${
                      column.numeric ? 'w-full text-right' : 'text-left'
                    }`}
                  >
                    {column.label}
                    {sort === column.key && (order === 'asc' ? ' ▲' : ' ▼')}
                  </button>
                </th>
                </Fragment>
              ))}
              <th className="px-4 py-3" />
            </tr>
          </thead>
          <tbody>
            {(items ?? []).map((tx) => (
              <tr
                key={tx.id}
                className="border-b border-slate-800/60 last:border-b-0 hover:bg-slate-800/40"
              >
                <td className="px-4 py-2 tabular-nums">{formatDate(tx.date)}</td>
                <td className="px-4 py-2 font-medium">
                  <TickerLink ticker={tx.ticker} />
                  {tx.custody && (
                    <span
                      title={CUSTODY_LABELS[tx.custody]}
                      className={`ml-2 rounded px-1.5 py-0.5 text-xs font-medium ${
                        tx.custody === 'cold_wallet'
                          ? 'bg-sky-500/15 text-sky-300'
                          : 'bg-amber-500/15 text-amber-300'
                      }`}
                    >
                      {CUSTODY_SHORT_LABELS[tx.custody]}
                    </span>
                  )}
                </td>
                <td className="px-4 py-2 text-slate-300">
                  {OPERATION_LABELS[tx.operation]}
                  {tx.is_adjustment && (
                    <span
                      title={tx.notes ?? undefined}
                      className="ml-2 rounded bg-slate-500/20 px-1.5 py-0.5 text-xs font-medium text-slate-300"
                    >
                      ajuste
                    </span>
                  )}
                  {tx.operation === 'custody_transfer' &&
                    tx.custody_from &&
                    tx.custody_to && (
                      <span className="ml-1 text-xs text-slate-500">
                        {CUSTODY_SHORT_LABELS[tx.custody_from]}→
                        {CUSTODY_SHORT_LABELS[tx.custody_to]}
                      </span>
                    )}
                </td>
                {/* Provento em dólar chega só com o valor: sem quantidade nem preço. */}
                <td className="px-4 py-2 text-right tabular-nums">
                  {Number(tx.quantity) === 0 ? '—' : formatQuantity(tx.quantity, tx.market)}
                </td>
                <td className="px-4 py-2 text-right tabular-nums">
                  {Number(tx.unit_price) === 0 ? '—' : formatMoney(tx.unit_price, tx.currency)}
                </td>
                <td className="px-4 py-2 text-right tabular-nums">
                  {formatMoney(tx.total_value, tx.currency)}
                </td>
                <td className="px-4 py-2">
                  <span
                    className={`rounded px-1.5 py-0.5 text-xs ${
                      tx.source === 'manual'
                        ? 'bg-sky-900/60 text-sky-300'
                        : 'bg-slate-800 text-slate-400'
                    }`}
                  >
                    {SOURCE_LABELS[tx.source]}
                  </span>
                </td>
                <td className="px-4 py-2 text-right">
                  {tx.source === 'manual' && !STATIC_DEMO ? (
                    <span className="flex justify-end gap-2 text-xs">
                      <button
                        type="button"
                        onClick={() => setEditing(tx)}
                        className="text-sky-400 hover:underline"
                      >
                        Editar
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDelete(tx)}
                        className="text-red-400 hover:underline"
                      >
                        Excluir
                      </button>
                    </span>
                  ) : null}
                </td>
              </tr>
            ))}
            {!items?.length && (
              <tr>
                <td colSpan={8} className="px-4 py-6 text-center text-slate-500">
                  {items || error ? 'Nenhum lançamento encontrado.' : 'Carregando…'}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 text-sm text-slate-400">
        <p>
          {items && `${total} lançamentos · `}importados são somente leitura; correções viram um
          lançamento manual de ajuste
        </p>
        <div className="ml-auto flex items-center gap-2 whitespace-nowrap">
          <button
            type="button"
            disabled={offset === 0}
            onClick={() => setOffset(Math.max(0, offset - PAGE_SIZE))}
            className="rounded-lg border border-slate-700 px-3 py-1 hover:bg-slate-800 disabled:opacity-40"
          >
            Anterior
          </button>
          <span className="tabular-nums">
            {page} / {pages}
          </span>
          <button
            type="button"
            disabled={offset + PAGE_SIZE >= total}
            onClick={() => setOffset(offset + PAGE_SIZE)}
            className="rounded-lg border border-slate-700 px-3 py-1 hover:bg-slate-800 disabled:opacity-40"
          >
            Próxima
          </button>
        </div>
      </div>
    </main>
  )
}
