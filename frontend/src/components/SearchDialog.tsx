import { useEffect, useMemo, useRef, useState } from 'react'
import { getAssets, type ListedAsset } from '../api/client'
import { classColor } from '../lib/colors'
import { ASSET_CLASS_LABELS, formatDate } from '../lib/format'
import { goToHash, NAV_ITEMS } from '../lib/navigation'

const MAX_RESULTS = 12

// A última lista, para a busca seguinte já abrir com ela enquanto relê.
let lastAssets: ListedAsset[] | null = null

interface Result {
  id: string
  title: string
  detail: string
  hash: string
  color: string | null
  score: number
}

function plain(text: string): string {
  return text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
}

// 0 é o melhor: começa pelo que foi digitado, depois início de palavra,
// depois em qualquer lugar. Nulo: não casa.
function match(needle: string, main: string, extra: string): number | null {
  const title = plain(main)
  const rest = plain(extra)
  if (title.startsWith(needle)) return 0
  if (` ${title}`.includes(` ${needle}`)) return 1
  if (` ${rest}`.includes(` ${needle}`)) return 2
  // Uma ou duas letras no meio de um nome casam com quase tudo.
  return needle.length > 2 && `${title} ${rest}`.includes(needle) ? 3 : null
}

function find(query: string, assets: ListedAsset[]): Result[] {
  const needle = plain(query.trim())
  const results: Result[] = []
  for (const item of NAV_ITEMS) {
    const score = needle ? match(needle, item.label, item.words ?? '') : 0
    if (score == null) continue
    results.push({
      id: item.value,
      title: item.label,
      detail: 'tela',
      hash: `/${item.value}`,
      color: null,
      score,
    })
  }
  for (const item of needle ? NAV_ITEMS : []) {
    for (const tab of item.tabs ?? []) {
      const score = match(needle, tab.label, tab.words)
      if (score == null) continue
      results.push({
        id: `${item.value}-${tab.value}`,
        title: tab.label,
        detail: `em ${item.label}`,
        hash: `/${item.value}?aba=${tab.value}`,
        color: null,
        score,
      })
    }
  }
  if (needle) {
    for (const asset of assets) {
      const score = match(needle, asset.ticker, asset.asset_name ?? '')
      if (score == null) continue
      const closed =
        !asset.is_open && asset.last_held ? ` · encerrada em ${formatDate(asset.last_held)}` : ''
      results.push({
        id: `ativo-${asset.ticker}`,
        title: asset.ticker,
        detail: `${asset.asset_name ?? ASSET_CLASS_LABELS[asset.asset_class]}${closed}`,
        hash: `/ativo/${encodeURIComponent(asset.ticker)}`,
        color: classColor(asset.asset_class, asset.market),
        // Encerrada vem depois de aberta quando o resto empata.
        score: score + (asset.is_open ? 0.25 : 0.5),
      })
    }
  }
  results.sort((a, b) => a.score - b.score)
  return needle ? results.slice(0, MAX_RESULTS) : results
}

// Busca por tela ou ativo, inclusive os encerrados. É um <dialog>: foco
// preso, Esc e fundo escurecido são do navegador.
export default function SearchDialog({ onClose }: { onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const list = useRef<HTMLUListElement>(null)
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(0)
  const [assets, setAssets] = useState<ListedAsset[] | null>(lastAssets)

  useEffect(() => {
    const element = dialog.current
    if (element && !element.open) element.showModal()
    let cancelled = false
    getAssets()
      .then((data) => {
        lastAssets = data
        if (!cancelled) setAssets(data)
      })
      .catch(() => !cancelled && setAssets((shown) => shown ?? []))
    return () => {
      cancelled = true
    }
  }, [])

  const results = useMemo(() => find(query, assets ?? []), [query, assets])

  useEffect(() => {
    list.current?.children[active]?.scrollIntoView({ block: 'nearest' })
  }, [active])

  function open(result: Result | undefined) {
    if (!result) return
    onClose()
    goToHash(result.hash)
  }

  function onKeyDown(event: React.KeyboardEvent) {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      if (results.length === 0) return
      const step = event.key === 'ArrowDown' ? 1 : -1
      setActive((current) => (current + step + results.length) % results.length)
    } else if (event.key === 'Enter') {
      event.preventDefault()
      open(results[active])
    }
  }

  return (
    <dialog
      ref={dialog}
      aria-label="Buscar ativo ou tela"
      onClose={onClose}
      onClick={(event) => event.target === dialog.current && onClose()}
      className="mx-auto mt-[10vh] w-[min(36rem,calc(100vw-2rem))] rounded-xl border border-slate-700 bg-slate-900 p-0 text-slate-100 shadow-xl backdrop:bg-black/50"
    >
      <input
        autoFocus
        type="text"
        role="combobox"
        aria-expanded="true"
        aria-controls="resultados-busca"
        aria-activedescendant={results[active] ? `busca-${active}` : undefined}
        aria-label="Buscar ativo ou tela"
        value={query}
        onChange={(event) => {
          setQuery(event.target.value)
          setActive(0)
        }}
        onKeyDown={onKeyDown}
        placeholder="Ativo ou tela…"
        autoComplete="off"
        spellCheck={false}
        className="w-full border-b border-slate-800 bg-transparent px-4 py-3 text-base outline-none placeholder:text-slate-500"
      />
      <ul
        id="resultados-busca"
        ref={list}
        role="listbox"
        aria-label="Resultados"
        className="max-h-[50vh] overflow-y-auto p-1.5"
      >
        {results.map((result, index) => (
          <li
            key={result.id}
            id={`busca-${index}`}
            role="option"
            aria-selected={index === active}
            onPointerMove={() => setActive(index)}
            onClick={() => open(result)}
            className={`flex cursor-pointer items-center gap-3 rounded-lg px-3 py-2 text-sm ${
              index === active ? 'bg-slate-800' : ''
            }`}
          >
            <span
              aria-hidden="true"
              className="h-2.5 w-2.5 shrink-0 rounded-sm border border-slate-600"
              style={result.color ? { backgroundColor: result.color, borderColor: result.color } : undefined}
            />
            <span className="shrink-0 font-medium">{result.title}</span>
            <span className="min-w-0 truncate text-xs text-slate-400">{result.detail}</span>
          </li>
        ))}
        {results.length === 0 && (
          <li className="px-3 py-6 text-center text-sm text-slate-500">
            {assets === null ? 'Carregando…' : 'Nada encontrado, nem entre as posições encerradas.'}
          </li>
        )}
      </ul>
    </dialog>
  )
}
