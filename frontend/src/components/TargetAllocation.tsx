import { Fragment, useEffect, useMemo, useState } from 'react'
import {
  ApiError,
  getAllocation,
  putAllocationAssetTargets,
  putAllocationTargets,
  type AllocationBucket,
  type AllocationResponse,
} from '../api/client'
import { CLASS_COLORS } from '../lib/colors'
import { formatMoney, formatPoints, formatQuantity, normalizeDecimal, parseDecimalInput } from '../lib/format'
import { outOfRange } from '../lib/drift'
import { STATIC_DEMO } from '../api/staticDemo'
import { FROZEN, WEB_COPY } from '../lib/webCopy'
import Info from './Info'
import { SkeletonCard, SkeletonRows } from './Skeleton'
import TickerLink from './TickerLink'

// A mesma cor da carteira ou classe no resto do app.
const BUCKET_COLORS: Record<string, string> = {
  br_stocks: CLASS_COLORS.acoes,
  fii: CLASS_COLORS.fii,
  rf: CLASS_COLORS.rf,
  us: CLASS_COLORS.stocks,
  crypto: CLASS_COLORS.crypto,
}

const pct1 = new Intl.NumberFormat('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })

function points(fraction: number): string {
  return `${pct1.format(fraction * 100)}%`
}

// "+5,2 p.p." acima / "−3,1 p.p." abaixo da meta — sem cor de ganho/perda:
// estar acima da meta não é bom nem ruim, é só onde o dinheiro está.
function deviation(fraction: number | null): string {
  if (fraction == null) return '—'
  const pp = fraction * 100
  if (Math.abs(pp) < 0.05) return 'na meta'
  return `${pp > 0 ? '+' : '−'}${pct1.format(Math.abs(pp))} p.p.`
}

// Os aportes que a demonstração tem calculados (a mesma lista está em
// prerender_static_demo.py). Lá a caixa é comum: um <label> passaria o clique
// no título para o primeiro botão.
const DEMO_CONTRIBUTIONS = [1000, 5000, 10000]
const ContributionBox = STATIC_DEMO ? 'div' : 'label'

function parseMoney(text: string): number {
  return parseDecimalInput(text) ?? 0
}

function parsePercent(text: string): number | null {
  const normalized = normalizeDecimal(text)
  return normalized != null ? Number(normalized) : null
}

// Texto inicial dos campos de meta. Metas salvas voltam com as casas que têm
// (três de 33,3333% arredondadas para 33,3% somavam 99,9% e o Salvar ficava
// travado). Partindo dos pesos de hoje, uma casa basta e a sobra do
// arredondamento vai para o maior, para a soma já abrir em 100%.
const pctExact = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 4 })

function draftFrom(shares: [string, string | null][], saved: boolean): Record<string, string> {
  if (saved) {
    return Object.fromEntries(
      shares.map(([key, share]) => [key, pctExact.format(Number(share ?? 0) * 100)]),
    )
  }
  const tenths = shares.map(([key, share]) => [key, Math.round(Number(share ?? 0) * 1000)] as const)
  const total = tenths.reduce((sum, [, value]) => sum + value, 0)
  const largest = tenths.reduce((best, item) => (item[1] > best[1] ? item : best), tenths[0])
  return Object.fromEntries(
    tenths.map(([key, value]) => [
      key,
      pct1.format((key === largest[0] && total > 0 ? value + 1000 - total : value) / 10),
    ]),
  )
}

function WeightBar({ bucket, scale }: { bucket: AllocationBucket; scale: number }) {
  const weight = Number(bucket.weight_pct ?? 0)
  const target = bucket.target_pct != null ? Number(bucket.target_pct) : null
  return (
    <div className="relative h-2.5 w-full rounded-full bg-slate-800" aria-hidden="true">
      <div
        className="h-2.5 rounded-full"
        style={{ width: `${(weight / scale) * 100}%`, backgroundColor: BUCKET_COLORS[bucket.key] }}
      />
      {target != null && (
        <div
          className="absolute -top-1 h-4.5 w-0.5 rounded bg-slate-100"
          style={{ left: `calc(${(target / scale) * 100}% - 1px)` }}
          title={`Meta ${points(target)}`}
        />
      )}
    </div>
  )
}

// Os ativos de um segmento, aberto pela seta da linha. Com metas por ativo
// (fração do segmento), o valor sugerido para o segmento se divide entre
// eles pelo mesmo critério: o mais abaixo da meta primeiro.
function AssetPanel({
  bucket,
  showContribution,
  onSaved,
}: {
  bucket: AllocationBucket
  showContribution: boolean
  onSaved: (targets: Record<string, string>) => Promise<void>
}) {
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState<Record<string, string>>({})
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)

  function start() {
    const saved = bucket.has_asset_targets
    setDraft(
      draftFrom(
        bucket.assets.map((asset) => [asset.ticker, saved ? asset.target_pct : asset.share_pct]),
        saved,
      ),
    )
    setSaveError(null)
    setEditing(true)
  }

  const sum = Object.values(draft).reduce((total, text) => total + (parsePercent(text) ?? NaN), 0)
  const valid =
    Number.isFinite(sum) &&
    Math.abs(sum - 100) < 0.01 &&
    Object.values(draft).every((text) => {
      const value = parsePercent(text)
      return value != null && value >= 0 && value <= 100
    })

  function save(targets: Record<string, string>) {
    setSaving(true)
    setSaveError(null)
    onSaved(targets)
      .then(() => setEditing(false))
      .catch((reason) =>
        setSaveError(reason instanceof ApiError ? reason.message : 'Não foi possível salvar.'),
      )
      .finally(() => setSaving(false))
  }

  if (bucket.assets.length === 0) {
    return <p className="px-2 py-3 text-xs text-slate-500">Nenhum ativo neste segmento.</p>
  }
  const splitting = showContribution && bucket.has_asset_targets

  return (
    <div className="rounded-lg bg-slate-950/50 py-2 sm:px-2">
      <table className="w-full text-xs">
        <thead>
          <tr className="text-left text-slate-500">
            <th className="px-1.5 py-1.5 sm:px-2 font-normal">Ativo</th>
            <th className="px-1.5 py-1.5 text-right font-normal max-sm:hidden sm:px-2">Valor</th>
            <th className="px-1.5 py-1.5 sm:px-2 text-right font-normal">No segmento</th>
            <th className="px-1.5 py-1.5 sm:px-2 text-right font-normal">Meta</th>
            <th className="px-1.5 py-1.5 sm:px-2 text-right font-normal">Desvio</th>
            {splitting && (
              <>
                <th className="px-1.5 py-1.5 sm:px-2 text-right font-normal">Aportar</th>
                <th className="px-1.5 py-1.5 sm:px-2 text-right font-normal">≈ cotas</th>
              </>
            )}
          </tr>
        </thead>
        <tbody>
          {bucket.assets.map((asset) => {
            const amount = asset.contribution_brl != null ? Number(asset.contribution_brl) : 0
            const price = asset.price_brl != null ? Number(asset.price_brl) : null
            return (
              <tr key={asset.ticker} className="border-t border-slate-800/60">
                <td className="px-1.5 py-1.5 sm:px-2">
                  <TickerLink ticker={asset.ticker} />
                </td>
                <td className="px-1.5 py-1.5 text-right tabular-nums max-sm:hidden sm:px-2">{formatMoney(asset.value_brl)}</td>
                <td className="px-1.5 py-1.5 sm:px-2 text-right tabular-nums">
                  {asset.share_pct != null ? points(Number(asset.share_pct)) : '—'}
                </td>
                <td className="px-1.5 py-1.5 sm:px-2 text-right tabular-nums">
                  {editing ? (
                    <span className="inline-flex items-center gap-1">
                      <input
                        inputMode="decimal"
                        value={draft[asset.ticker] ?? ''}
                        onChange={(event) =>
                          setDraft((current) => ({ ...current, [asset.ticker]: event.target.value }))
                        }
                        aria-label={`Meta de ${asset.ticker} no segmento em %`}
                        className="w-14 rounded border border-slate-700 bg-slate-950 px-1.5 py-0.5 text-right text-slate-100"
                      />
                      %
                    </span>
                  ) : asset.target_pct != null ? (
                    points(Number(asset.target_pct))
                  ) : (
                    '—'
                  )}
                </td>
                <td className="px-1.5 py-1.5 sm:px-2 text-right tabular-nums text-slate-400">
                  {deviation(asset.deviation_pct != null ? Number(asset.deviation_pct) : null)}
                </td>
                {splitting && (
                  <>
                    <td className="px-1.5 py-1.5 sm:px-2 text-right font-medium tabular-nums">
                      {amount > 0 ? formatMoney(asset.contribution_brl) : '—'}
                    </td>
                    <td
                      className="px-1.5 py-1.5 sm:px-2 text-right tabular-nums text-slate-400"
                      title={price != null ? `cotação de hoje ${formatMoney(String(price))}` : undefined}
                    >
                      {amount > 0 && price ? formatQuantity(String(Math.floor(amount / price))) : '—'}
                    </td>
                  </>
                )}
              </tr>
            )
          })}
        </tbody>
      </table>
      <div className="mt-2 flex flex-wrap items-center justify-between gap-2 px-2">
        <p className={`text-xs ${editing && !valid ? 'text-amber-300' : 'text-slate-500'}`}>
          {editing
            ? `Soma: ${Number.isFinite(sum) ? `${pct1.format(sum)}%` : 'valor inválido'}${valid ? '' : ' — precisa ser 100%'}`
            : bucket.has_asset_targets
              ? 'Metas por ativo definidas: o aporte do segmento se divide entre eles.'
              : 'Sem metas por ativo: o aporte sugerido fica no segmento.'}
          {saveError && <span className="ml-2 text-red-300">{saveError}</span>}
        </p>
        <div className="flex gap-2">
          {!editing && !FROZEN && (
            <button
              type="button"
              onClick={start}
              className="rounded-md border border-slate-700 px-2 py-1 text-xs text-slate-300 hover:bg-slate-800"
            >
              {bucket.has_asset_targets ? 'Editar metas por ativo' : 'Definir metas por ativo'}
            </button>
          )}
          {editing && (
            <>
              {bucket.has_asset_targets && (
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => save({})}
                  className="px-2 py-1 text-xs text-slate-400 hover:text-slate-200 disabled:opacity-50"
                >
                  Remover
                </button>
              )}
              <button
                type="button"
                disabled={saving}
                onClick={() => setEditing(false)}
                className="rounded-md border border-slate-700 px-2 py-1 text-xs text-slate-300 hover:bg-slate-800 disabled:opacity-50"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={!valid || saving}
                onClick={() => {
                  const targets: Record<string, string> = {}
                  for (const [ticker, text] of Object.entries(draft)) {
                    const value = parsePercent(text) ?? 0
                    if (value > 0) targets[ticker] = (value / 100).toFixed(6)
                  }
                  save(targets)
                }}
                className="rounded-md bg-sky-600 px-2 py-1 text-xs font-medium text-inkbrass hover:bg-sky-500 disabled:opacity-50"
              >
                {saving ? 'Salvando…' : 'Salvar'}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  )
}

// Metas por segmento e por ativo, e a divisão do próximo aporte.
export default function TargetAllocation() {
  const [data, setData] = useState<AllocationResponse | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [contributionText, setContributionText] = useState('')
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState<Record<string, string>>({})
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [expanded, setExpanded] = useState<Set<string>>(new Set())

  const contribution = parseMoney(contributionText)

  function toggle(key: string) {
    setExpanded((current) => {
      const next = new Set(current)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  async function saveAssets(bucket: string, targets: Record<string, string>) {
    await putAllocationAssetTargets(bucket, targets)
    setData(await getAllocation(contribution))
  }

  useEffect(() => {
    let cancelled = false
    const timer = setTimeout(() => {
      getAllocation(contribution)
        .then((response) => {
          if (cancelled) return
          setData(response)
          setError(null)
        })
        .catch(() => {
          if (!cancelled) setError('Não foi possível carregar a alocação. A API está rodando?')
        })
    }, 300)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [contribution])

  function startEditing(response: AllocationResponse) {
    // Sem metas ainda, o ponto de partida é onde o dinheiro está hoje.
    const saved = response.has_targets
    setDraft(
      draftFrom(
        response.buckets.map((bucket) => [bucket.key, saved ? bucket.target_pct : bucket.weight_pct]),
        saved,
      ),
    )
    setSaveError(null)
    setEditing(true)
  }

  const draftSum = useMemo(
    () => Object.values(draft).reduce((sum, text) => sum + (parsePercent(text) ?? NaN), 0),
    [draft],
  )
  const draftValid =
    Number.isFinite(draftSum) &&
    Math.abs(draftSum - 100) < 0.01 &&
    Object.values(draft).every((text) => {
      const value = parsePercent(text)
      return value != null && value >= 0 && value <= 100
    })

  function save(targets: Record<string, string>) {
    setSaving(true)
    setSaveError(null)
    putAllocationTargets(targets)
      .then((response) => {
        setEditing(false)
        // a resposta vem sem aporte; refaz com o valor digitado
        return contribution > 0 ? getAllocation(contribution) : response
      })
      .then((response) => setData(response))
      .catch((reason) =>
        setSaveError(reason instanceof ApiError ? reason.message : 'Não foi possível salvar.'),
      )
      .finally(() => setSaving(false))
  }

  function saveDraft() {
    const targets: Record<string, string> = {}
    for (const [key, text] of Object.entries(draft)) {
      const value = parsePercent(text) ?? 0
      if (value > 0) targets[key] = (value / 100).toFixed(6)
    }
    save(targets)
  }

  if (error) {
    return (
      <div className="rounded-xl border border-red-900 bg-alarm p-4 text-sm text-red-300">
        {error}
      </div>
    )
  }

  if (!data) {
    return (
      <div className="space-y-6">
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-3 lg:gap-6">
          <SkeletonCard />
          <SkeletonCard />
          <SkeletonCard />
        </div>
        <SkeletonRows />
      </div>
    )
  }

  const scale = Math.max(
    0.01,
    ...data.buckets.map((b) => Math.max(Number(b.weight_pct ?? 0), Number(b.target_pct ?? 0))),
  )
  const farthest = data.has_targets
    ? data.buckets.reduce((worst, b) =>
        Math.abs(Number(b.deviation_pct ?? 0)) > Math.abs(Number(worst.deviation_pct ?? 0)) ? b : worst,
      )
    : null
  const showContribution = data.has_targets && contribution > 0

  return (
    <div className="space-y-6">
      {data.warnings.length > 0 && (
        <div className="rounded-xl border border-amber-900/60 bg-notice px-4 py-2 text-xs text-amber-300">
          {data.warnings.map((warning) => (
            <p key={warning}>⚠ {warning}</p>
          ))}
        </div>
      )}

      {!data.has_targets && !editing && (
        <div className="rounded-xl border border-slate-800 bg-slate-900 p-4 text-sm text-slate-300 sm:p-6">
          Você ainda não definiu metas. Comece pela distribuição de hoje e ajuste os percentuais
          até somarem 100%.
        </div>
      )}

      <div className={`grid gap-4 lg:gap-6 ${WEB_COPY ? 'sm:grid-cols-2' : 'sm:grid-cols-3'}`}>
        <div className="rounded-xl border border-slate-800 bg-slate-900 p-4 sm:p-6">
          <p className="text-caption text-slate-400">
            Desvio total
            <Info term="desvioMeta" />
          </p>
          <p className="mt-1 text-lg font-semibold tabular-nums sm:text-xl">
            {data.drift_pct != null ? formatPoints(Number(data.drift_pct)) : '—'}
          </p>
          <p
            className={`mt-1 text-caption ${outOfRange(data) ? 'text-amber-300' : 'text-slate-500'}`}
          >
            {data.drift_pct != null
              ? `${outOfRange(data) ? 'fora' : 'dentro'} da tolerância de ${formatPoints(
                  Number(data.drift_tolerance_pct),
                )}`
              : 'defina metas para comparar'}
          </p>
        </div>
        <div className="rounded-xl border border-slate-800 bg-slate-900 p-4 sm:p-6">
          <p className="text-caption text-slate-400">Mais longe da meta</p>
          <p className="mt-1 text-lg font-semibold sm:text-xl">{farthest ? farthest.label : '—'}</p>
          <p className="mt-1 text-caption text-slate-500">
            {farthest
              ? `${deviation(Number(farthest.deviation_pct))} · ${formatMoney(farthest.deviation_brl)}`
              : 'defina metas para comparar'}
          </p>
        </div>
        {!WEB_COPY && (
          <ContributionBox className="rounded-xl border border-slate-800 bg-slate-900 p-4 sm:p-6">
            <span className="block text-caption text-slate-400">Quanto vai aportar?</span>
            {STATIC_DEMO ? (
              <div className="mt-1 flex flex-wrap gap-2">
                {DEMO_CONTRIBUTIONS.map((amount) => (
                  <button
                    key={amount}
                    type="button"
                    aria-pressed={contribution === amount}
                    onClick={() => setContributionText(contribution === amount ? '' : String(amount))}
                    className={`rounded-md border px-2 py-1 text-sm tabular-nums ${
                      contribution === amount
                        ? 'border-sky-600 bg-sky-600/15 text-sky-200'
                        : 'border-slate-700 text-slate-300 hover:bg-slate-800'
                    }`}
                  >
                    {formatMoney(String(amount))}
                  </button>
                ))}
              </div>
            ) : (
              <div className="mt-1 flex items-center gap-2">
                <span className="text-slate-500">R$</span>
                <input
                  inputMode="decimal"
                  value={contributionText}
                  onChange={(event) => setContributionText(event.target.value)}
                  placeholder="0,00"
                  disabled={!data.has_targets}
                  className="w-full rounded-md border border-slate-700 bg-slate-950 px-2 py-1 text-lg tabular-nums text-slate-100 placeholder:text-slate-500 disabled:opacity-50"
                />
              </div>
            )}
            <span className="mt-1 block text-caption text-slate-500">
              {data.has_targets ? 'a sugestão aparece na tabela' : 'disponível depois das metas'}
            </span>
          </ContributionBox>
        )}
      </div>

      <div className="overflow-x-auto rounded-xl border border-slate-800 bg-slate-900">
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 pt-4 sm:px-6">
          <p className="text-section">Metas por segmento</p>
          {!editing && !FROZEN && (
            <button
              type="button"
              onClick={() => startEditing(data)}
              className="rounded-lg border border-slate-700 px-3 py-1.5 text-sm text-slate-300 hover:bg-slate-800"
            >
              {data.has_targets ? 'Editar metas' : 'Definir metas'}
            </button>
          )}
        </div>
        <table className="mt-2 w-full text-sm">
          <thead>
            <tr className="border-b border-slate-800 text-left text-caption text-slate-400">
              <th className="px-2 py-3 first:pl-4 last:pr-4 sm:px-4 sm:first:pl-6 sm:last:pr-6 font-normal">Segmento</th>
              {/* Na tela estreita ficam peso, meta e desvio. */}
              <th className="px-2 py-3 first:pl-4 last:pr-4 sm:px-4 sm:first:pl-6 sm:last:pr-6 text-right font-normal max-sm:hidden">Valor</th>
              <th className="w-40 px-4 py-3 font-normal max-sm:hidden">Atual × meta</th>
              <th className="px-2 py-3 first:pl-4 last:pr-4 sm:px-4 sm:first:pl-6 sm:last:pr-6 text-right font-normal">Atual</th>
              <th className="px-2 py-3 first:pl-4 last:pr-4 sm:px-4 sm:first:pl-6 sm:last:pr-6 text-right font-normal">Meta</th>
              <th className="px-2 py-3 first:pl-4 last:pr-4 sm:px-4 sm:first:pl-6 sm:last:pr-6 text-right font-normal">Desvio</th>
              {showContribution && (
                <>
                  <th className="px-2 py-3 first:pl-4 last:pr-4 sm:px-4 sm:first:pl-6 sm:last:pr-6 text-right font-normal">Aportar</th>
                  <th className="px-2 py-3 first:pl-4 last:pr-4 sm:px-4 sm:first:pl-6 sm:last:pr-6 text-right font-normal max-sm:hidden">Depois</th>
                </>
              )}
            </tr>
          </thead>
          <tbody>
            {data.buckets.map((bucket) => (
              <Fragment key={bucket.key}>
              <tr className="border-b border-slate-800/60">
                <td className="px-2 py-3 first:pl-4 last:pr-4 sm:px-4 sm:first:pl-6 sm:last:pr-6">
                  <button
                    type="button"
                    onClick={() => toggle(bucket.key)}
                    aria-expanded={expanded.has(bucket.key)}
                    className="flex items-center gap-2 text-left hover:text-slate-100"
                  >
                    <span aria-hidden="true" className="w-3 text-slate-500">
                      {expanded.has(bucket.key) ? '▾' : '▸'}
                    </span>
                    <span
                      aria-hidden="true"
                      className="inline-block h-2.5 w-2.5 shrink-0 rounded-sm"
                      style={{ backgroundColor: BUCKET_COLORS[bucket.key] }}
                    />
                    {bucket.label}
                    {bucket.has_asset_targets && (
                      <span className="text-caption text-slate-500" title="Com metas por ativo">·</span>
                    )}
                  </button>
                </td>
                <td className="px-2 py-3 first:pl-4 last:pr-4 sm:px-4 sm:first:pl-6 sm:last:pr-6 text-right tabular-nums max-sm:hidden">
                  {formatMoney(bucket.value_brl)}
                </td>
                <td className="px-2 py-3 first:pl-4 last:pr-4 sm:px-4 sm:first:pl-6 sm:last:pr-6 max-sm:hidden">
                  <WeightBar bucket={bucket} scale={scale} />
                </td>
                <td className="px-2 py-3 first:pl-4 last:pr-4 sm:px-4 sm:first:pl-6 sm:last:pr-6 text-right tabular-nums">
                  {bucket.weight_pct != null ? points(Number(bucket.weight_pct)) : '—'}
                </td>
                <td className="px-2 py-3 first:pl-4 last:pr-4 sm:px-4 sm:first:pl-6 sm:last:pr-6 text-right tabular-nums">
                  {editing ? (
                    <span className="inline-flex items-center gap-1">
                      <input
                        inputMode="decimal"
                        value={draft[bucket.key] ?? ''}
                        onChange={(event) =>
                          setDraft((current) => ({ ...current, [bucket.key]: event.target.value }))
                        }
                        aria-label={`Meta de ${bucket.label} em %`}
                        className="w-16 rounded-md border border-slate-700 bg-slate-950 px-2 py-0.5 text-right tabular-nums text-slate-100"
                      />
                      %
                    </span>
                  ) : bucket.target_pct != null ? (
                    points(Number(bucket.target_pct))
                  ) : (
                    '—'
                  )}
                </td>
                <td
                  className="px-2 py-3 first:pl-4 last:pr-4 sm:px-4 sm:first:pl-6 sm:last:pr-6 text-right tabular-nums text-slate-300"
                  title={bucket.deviation_brl != null ? `${formatMoney(bucket.deviation_brl)} em relação à meta` : undefined}
                >
                  {deviation(bucket.deviation_pct != null ? Number(bucket.deviation_pct) : null)}
                </td>
                {showContribution && (
                  <>
                    <td className="px-2 py-3 first:pl-4 last:pr-4 sm:px-4 sm:first:pl-6 sm:last:pr-6 text-right font-medium tabular-nums">
                      {Number(bucket.contribution_brl) > 0 ? formatMoney(bucket.contribution_brl) : '—'}
                    </td>
                    <td
                      className="px-2 py-3 first:pl-4 last:pr-4 sm:px-4 sm:first:pl-6 sm:last:pr-6 text-right tabular-nums text-slate-300 max-sm:hidden"
                      title={`Desvio depois: ${deviation(bucket.deviation_after_pct != null ? Number(bucket.deviation_after_pct) : null)}`}
                    >
                      {bucket.weight_after_pct != null ? points(Number(bucket.weight_after_pct)) : '—'}
                    </td>
                  </>
                )}
              </tr>
              {expanded.has(bucket.key) && (
                <tr className="border-b border-slate-800/60">
                  <td colSpan={showContribution ? 8 : 6} className="px-4 pb-3 sm:px-6">
                    <AssetPanel
                      bucket={bucket}
                      showContribution={showContribution}
                      onSaved={(targets) => saveAssets(bucket.key, targets)}
                    />
                  </td>
                </tr>
              )}
              </Fragment>
            ))}
          </tbody>
        </table>
        {editing && (
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-800 px-4 py-3 sm:px-6">
            <p className={`text-sm tabular-nums ${draftValid ? 'text-slate-300' : 'text-amber-300'}`}>
              Soma das metas:{' '}
              {Number.isFinite(draftSum) ? `${pct1.format(draftSum)}%` : 'valor inválido'}
              {!draftValid && Number.isFinite(draftSum) && ' — precisa ser 100%'}
              {saveError && <span className="ml-2 text-red-300">{saveError}</span>}
            </p>
            <div className="flex gap-2">
              {data.has_targets && (
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => {
                    if (window.confirm('Remover todas as metas?')) save({})
                  }}
                  className="rounded-lg px-3 py-1.5 text-sm text-slate-400 hover:text-slate-200 disabled:opacity-50"
                >
                  Remover metas
                </button>
              )}
              <button
                type="button"
                disabled={saving}
                onClick={() => setEditing(false)}
                className="rounded-lg border border-slate-700 px-3 py-1.5 text-sm text-slate-300 hover:bg-slate-800 disabled:opacity-50"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={!draftValid || saving}
                onClick={saveDraft}
                className="rounded-lg bg-sky-600 px-3 py-1.5 text-sm font-medium text-inkbrass hover:bg-sky-500 disabled:opacity-50"
              >
                {saving ? 'Salvando…' : 'Salvar metas'}
              </button>
            </div>
          </div>
        )}
      </div>

      <p className="text-caption text-slate-500">
        {!WEB_COPY &&
          'A sugestão é só de aporte: o Lastro nunca sugere vender. O dinheiro vai primeiro para o segmento mais abaixo da meta; quando vários estão abaixo, todos chegam à mesma distância da meta; se o aporte for suficiente, todos terminam na meta. '}
        A barra mostra o peso de hoje e o traço, a meta.
      </p>
    </div>
  )
}
