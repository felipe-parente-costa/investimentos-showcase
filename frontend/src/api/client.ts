import { STATIC_DEMO, staticRequest } from './staticDemo'
import type { Period } from '../lib/periods'
import { noteQuotes } from '../lib/quoteFreshness'
import { readCopy, WEB_COPY } from '../lib/webCopy'

const BASE_URL = '/api'

export interface HealthResponse {
  status: string
  database: string
}

export type AssetClass = 'stock' | 'fii' | 'etf' | 'fixed_income' | 'crypto'
export type Market = 'br' | 'us' | 'crypto'
// Crypto custody: hot exchange wallet vs cold self-custody. Null for non-crypto.
export type Custody = 'binance' | 'cold_wallet'
// Fixed-income indexer; selic covers Selic/CDI post-fixed. Null for non-FI.
export type Indexer = 'ipca' | 'prefixado' | 'selic'

// Money fields arrive as strings (Decimal on the backend, never float).
export interface Position {
  ticker: string
  asset_name: string | null
  asset_class: AssetClass
  market: Market
  institution: string | null
  custody: Custody | null
  indexer: Indexer | null
  sector: string | null
  country: string | null
  currency: string
  quantity: string
  average_price: string
  total_cost: string
  realized_pnl: string
  income: string
  priced: boolean
  quote_price: string | null
  quote_currency: string | null
  quote_date: string | null
  quote_fetched_at: string | null
  quote_stale: boolean
  market_value: string | null
  market_value_brl: string | null
  unrealized_pnl: string | null
  day_change_brl: string | null
  day_change_pct: string | null
  // Trailing-12m income (native currency) and the DY it implies over the
  // current market value; dy is null for fixed income and unpriced positions.
  income_12m: string
  dy_12m_pct: string | null
  // USD view (EUA/Cripto): null for BRL sections.
  usd_average_price: string | null
  usd_total_cost: string | null
  usd_market_value: string | null
  usd_unrealized_pnl: string | null
}

export interface Segment {
  market: Market
  total_brl: string
  position_count: number
}

export interface SegmentSummary {
  key: string
  label: string
  total_brl: string
  cost_brl: string
  unrealized_pnl_brl: string
  pnl_pct: string | null
  weight_pct: string | null
  position_count: number
  display_currency: string
  usd_total: string | null
  usd_cost: string | null
  usd_unrealized_pnl: string | null
  usd_pnl_pct: string | null
}

export interface PortfolioResponse {
  // Só o que está investido: base de rentabilidade, pesos e metas.
  total_market_value_brl: string
  // Investido mais caixa: o patrimônio da Visão geral.
  net_worth_brl: string
  cash: {
    brl: string | null
    brl_as_of: string | null
    usd: string | null
    usd_as_of: string | null
  }
  day_change_brl: string | null
  day_change_pct: string | null
  income_ytd_brl: string
  // Trailing-12m income (BRL) and portfolio-level DY over the current total.
  income_12m_brl: string
  dy_12m_pct: string | null
  segments: Segment[]
  segment_summaries: SegmentSummary[]
  usd_brl_rate: string | null
  usd_brl_date: string | null
  fx_stale: boolean
  positions: Position[]
  warnings: string[]
}

export class ApiError extends Error {
  status: number

  constructor(status: number, detail: string) {
    super(detail)
    this.status = status
  }
}

// A mensagem do servidor. Regras do Lastro chegam como texto pronto; a
// validação automática chega como lista de campos, em inglês — antes ela
// virava só "Erro 422", sem dizer qual campo.
async function apiError(response: Response): Promise<ApiError> {
  let message = `Erro ${response.status}`
  try {
    const { detail } = (await response.json()) as { detail?: unknown }
    if (typeof detail === 'string') message = detail
    else if (Array.isArray(detail)) {
      const fields = detail
        .map((item: { loc?: unknown[] }) => item.loc?.at(-1))
        .filter((field) => field != null)
      if (fields.length > 0) message = `Valor inválido em: ${fields.join(', ')}.`
    }
  } catch {
    // keep generic message
  }
  return new ApiError(response.status, message)
}

// Identical GETs already in flight share one request: two components on
// the same screen asking for the same thing (the Dashboard's cards and its
// patrimony chart both read /portfolio/history?granularity=monthly) cost
// the backend one computation, not two. Nothing is kept after the answer
// lands, so no caller ever sees data older than its own request.
const inFlight = new Map<string, Promise<unknown>>()

function request<T>(
  path: string,
  options?: { method?: string; body?: unknown },
): Promise<T> {
  if (WEB_COPY) {
    return options === undefined
      ? readCopy<T>(path)
      : Promise.reject(new ApiError(405, 'A cópia da web é só de leitura.'))
  }
  if (options !== undefined) return send<T>(path, options)
  const pending = inFlight.get(path)
  if (pending) return pending as Promise<T>
  const started = send<T>(path).finally(() => inFlight.delete(path))
  inFlight.set(path, started)
  return started
}

async function send<T>(
  path: string,
  options?: { method?: string; body?: unknown },
): Promise<T> {
  if (STATIC_DEMO) {
    return staticRequest<T>(path, options?.method ?? 'GET')
  }
  const response = await fetch(`${BASE_URL}${path}`, {
    method: options?.method ?? 'GET',
    headers: options?.body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
    body: options?.body !== undefined ? JSON.stringify(options.body) : undefined,
  })
  if (!response.ok) {
    throw await apiError(response)
  }
  if (response.status === 204) {
    return undefined as T
  }
  return response.json() as Promise<T>
}

export function getHealth(): Promise<HealthResponse> {
  return request<HealthResponse>('/health')
}

export interface BackupFileInfo {
  filename: string
  saved_at: string
}

export interface BackupStatus {
  latest: BackupFileInfo | null
  mirror_configured: boolean
  mirror_latest: BackupFileInfo | null
  warnings: string[]
}

export function getBackupStatus(): Promise<BackupStatus> {
  return request<BackupStatus>('/admin/backup/status')
}

export interface SourceFreshness {
  source: Source
  label: string
  last_import_at: string | null
  // true = sem registro de upload ainda; a data vem do created_at mais novo.
  last_import_inferred: boolean
  covers_until: string | null
  last_transaction_date: string | null
  transactions: number
  stale: boolean
}

export interface LedgerFreshness {
  sources: SourceFreshness[]
  warnings: string[]
}

export function getLedgerFreshness(): Promise<LedgerFreshness> {
  return request<LedgerFreshness>('/imports/freshness')
}

export type Operation =
  | 'buy'
  | 'sell'
  | 'dividend'
  | 'jcp'
  | 'yield'
  | 'transfer'
  | 'split'
  | 'bonus'
  | 'custody_transfer'

export type Source = 'cei' | 'avenue' | 'binance' | 'manual'

export interface Transaction {
  id: string
  source: Source
  date: string
  ticker: string
  asset_name: string | null
  asset_class: AssetClass
  market: Market
  institution: string | null
  custody: Custody | null
  custody_from: Custody | null
  custody_to: Custody | null
  indexer: Indexer | null
  currency: string
  operation: Operation
  quantity: string
  unit_price: string
  fees: string
  total_value: string
  notes: string | null
  created_at: string
  is_adjustment: boolean
}

export interface TransactionInput {
  date: string
  ticker: string
  asset_name?: string | null
  asset_class: AssetClass
  market: Market
  institution?: string | null
  custody?: Custody | null
  custody_from?: Custody | null
  custody_to?: Custody | null
  indexer?: Indexer | null
  currency: string
  operation: Operation
  quantity: string
  unit_price: string
  fees: string
  total_value?: string | null
  notes?: string | null
}

export interface TransactionList {
  items: Transaction[]
  total: number
  hidden_adjustments: number
}

export interface TransactionQuery {
  ticker?: string
  source?: Source
  operation?: Operation
  date_from?: string
  date_to?: string
  sort?: 'date' | 'ticker' | 'operation' | 'total_value' | 'source'
  order?: 'asc' | 'desc'
  limit?: number
  offset?: number
  adjustments?: boolean
}

export function getTransactions(params: TransactionQuery): Promise<TransactionList> {
  const search = new URLSearchParams()
  if (params.ticker) search.set('ticker', params.ticker)
  if (params.source) search.set('source', params.source)
  if (params.operation) search.set('operation', params.operation)
  if (params.date_from) search.set('date_from', params.date_from)
  if (params.date_to) search.set('date_to', params.date_to)
  if (params.sort) search.set('sort', params.sort)
  if (params.order) search.set('order', params.order)
  if (params.adjustments === false) search.set('adjustments', 'false')
  search.set('limit', String(params.limit ?? 50))
  search.set('offset', String(params.offset ?? 0))
  return request<TransactionList>(`/transactions?${search}`)
}

// Same filters as the list, unpaged; the browser downloads it.
export function transactionsCsvUrl(params: Omit<TransactionQuery, 'limit' | 'offset'>): string {
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== '') query.set(key, String(value))
  }
  const suffix = query.toString()
  return `${BASE_URL}/transactions/export.csv${suffix ? `?${suffix}` : ''}`
}

export function createTransaction(input: TransactionInput): Promise<Transaction> {
  return request<Transaction>('/transactions', { method: 'POST', body: input })
}

export function updateTransaction(
  id: string,
  input: TransactionInput,
): Promise<Transaction> {
  return request<Transaction>(`/transactions/${id}`, { method: 'PUT', body: input })
}

export function deleteTransaction(id: string): Promise<void> {
  return request<void>(`/transactions/${id}`, { method: 'DELETE' })
}

export type ImportSource = 'cei' | 'avenue' | 'binance' | 'xp' | 'lending-events'

export interface SkippedRow {
  row: number
  movement_type: string
  reason: string
}

// A row the parser kept as-is but flagged for manual reconciliation (e.g. a
// priced stock-lending leg the B3 statement cannot distinguish from a real
// trade — CEI defects 2/3). Emitted by the parser, so a reimport repeats
// them even when every row is a duplicate. `quantity` is a Decimal string.
export interface ImportWarning {
  row: number
  ticker: string
  date: string
  quantity: string
  message: string
}

export interface ImportResult {
  imported: number
  duplicates: number
  skipped: SkippedRow[]
  warnings: ImportWarning[]
  // Lending reference rows added to the lending_events table vs already
  // known (timeline-extension idempotency). The B3 import fills these from
  // the same unfiltered export that carries the transactions.
  events_added?: number
  events_known?: number
  // Present and true on a preview: the real import path ran and everything
  // it did was rolled back.
  preview?: boolean
  // Saldo em conta depois do arquivo (extratos da Avenue e da XP).
  cash?: { currency: string; amount: string; as_of: string }
}

// Saldo da XP digitado, com a data de hoje.
export function saveCashBalance(amount: string): Promise<ImportResult> {
  return request<ImportResult>('/imports/cash', { method: 'PUT', body: { amount } })
}

// Reads the Binance account through the read-only API key (the same
// importer as the files, so nothing comes in twice).
export function syncBinanceApi(preview: boolean): Promise<ImportResult> {
  return request<ImportResult>(`/imports/binance-api${preview ? '?preview=true' : ''}`, {
    method: 'POST',
    body: {},
  })
}

export async function importFile(
  source: ImportSource,
  file: File,
  preview = false,
): Promise<ImportResult> {
  // Multipart upload: let the browser set the Content-Type boundary, so
  // this bypasses the JSON request() helper.
  const form = new FormData()
  form.append('file', file)
  const response = await fetch(`${BASE_URL}/imports/${source}${preview ? '?preview=true' : ''}`, {
    method: 'POST',
    body: form,
  })
  if (!response.ok) {
    throw await apiError(response)
  }
  return response.json() as Promise<ImportResult>
}

export async function getPortfolio(): Promise<PortfolioResponse> {
  const portfolio = await request<PortfolioResponse>('/portfolio')
  noteQuotes(portfolio)
  return portfolio
}

export interface FngEntry {
  value: number | null
  classification: string | null
  date: string | null
}

export interface Fng {
  today: FngEntry | null
  yesterday: FngEntry | null
  last_week: FngEntry | null
  source: string
  stale: boolean
}

export interface MarketIndicator {
  key: string
  label: string
  value: string | null
  unit: string | null
  change: string | null
  change_pct: string | null
  btc_price_usd: string | null
  btc_change_pct: string | null
  as_of: string | null
  source: string
  stale: boolean
}

export interface Mayer {
  value: string | null
  price: string | null
  ma200: string | null
  min: string | null
  max: string | null
  percentile: string | null
  years: number | null
  source: string
  as_of: string | null
  stale: boolean
}

export interface MarketResponse {
  fng: Fng
  btc_dominance: MarketIndicator
  mayer: Mayer
  ibov: MarketIndicator
  sp500: MarketIndicator
  vix: MarketIndicator
  dxy: MarketIndicator
  treasury_3m: MarketIndicator
  treasury_10y: MarketIndicator
  fetched_at: string
  warnings: string[]
}

export function getMarket(refresh = false): Promise<MarketResponse> {
  return request<MarketResponse>(`/market${refresh ? '?refresh=true' : ''}`)
}

export interface Mover {
  ticker: string
  asset_name: string | null
  segment: string // br | us | crypto
  change_pct: string // fractional day variation
  price: string // current quote, native currency
  currency: string // BRL | USD
}

export interface MoversBucket {
  gainers: Mover[]
  losers: Mover[]
}

export type MoversFilter = 'all' | 'br' | 'us' | 'crypto'

export interface MoversResponse {
  filters: Record<MoversFilter, MoversBucket>
  // Crypto band shown only under "all": BTC/ETH with their Binance 24h change,
  // kept out of the stock ranking (different metric).
  crypto_info: Mover[]
  skipped: number
  fetched_at: string
  warnings: string[]
}

export function getMovers(refresh = false): Promise<MoversResponse> {
  return request<MoversResponse>(`/market/movers${refresh ? '?refresh=true' : ''}`)
}

export interface UsdBrlMarket {
  rate: string | null
  quote_date: string | null
  fetched_at: string | null
  source: string | null
  stale: boolean
}

export function getUsdBrlMarket(): Promise<UsdBrlMarket> {
  return request<UsdBrlMarket>('/portfolio/usdbrl-market')
}

export interface HistoryPoint {
  date: string
  total_brl: string
  twr_index: string
  // Dinheiro que entrou menos o que saiu, acumulado até o dia.
  contributed_brl: string
}

export interface PortfolioHistoryResponse {
  points: HistoryPoint[]
  warnings: string[]
}

export type Granularity = 'daily' | 'weekly' | 'monthly'

export interface PerformancePoint {
  date: string
  carteira: string
  cdi: string | null
  ibov: string | null
  sp500: string | null
  btc: string | null
}

export interface PerformanceResponse {
  points: PerformancePoint[]
  warnings: string[]
}

export interface ContributionMonth {
  month: string
  aportes: string
  vendas: string
  rendimentos: string
}

export interface ContributionsResponse {
  months: ContributionMonth[]
}

// Whole-portfolio return three ways (fractions, not ×100): money-weighted
// (TIR), time-weighted (TWR) and the gain in BRL over net contributions.
export interface ReturnWindow {
  key: 'max' | '12m' | 'month'
  start: string
  end: string
  twr_pct: number
  twr_annual_pct: number | null
  irr_annual_pct: number | null
  gain_brl: string
  net_contributions_brl: string
  // Os mesmos aportes e saídas, nas mesmas datas, no CDI: o patrimônio que
  // seria hoje e a TIR dessa carteira. Ausente quando o CDI não cobre.
  cdi_value_brl?: string | null
  cdi_irr_annual_pct?: number | null
  // Os mesmos fluxos corrigidos pelo IPCA e a TIR acima da inflação. Depois
  // de ipca_month, o último mês divulgado, a taxa dele se repete.
  ipca_value_brl?: string | null
  ipca_irr_annual_pct?: number | null
  real_irr_annual_pct?: number | null
  ipca_month?: string | null
  // Ganho sobre o capital em média investido (Dietz modificado).
  dietz_pct?: number | null
}

// One asset end to end. Amounts are in the asset's currency unless the
// field ends in _brl; `returns` (TWR, TIR, gain) is in BRL, FX included.
export interface AssetPoint {
  date: string
  close: string | null
  average_price: string | null
  quantity: string
  value_brl: string
  // Base 100 na compra, em reais, com proventos; ausentes fora da carteira.
  return_index: string | null
  benchmark_index: string | null
}

// A day the quantity held really changed through a priced buy or sell, on
// today's share basis (prices before a split already divided by its ratio).
export interface AssetTrade {
  date: string
  side: 'buy' | 'sell'
  quantity: string
  price: string
}

export interface AssetSplit {
  date: string
  ratio: string
}

export interface AssetDetail {
  ticker: string
  asset_name: string | null
  asset_class: AssetClass
  market: Market
  currency: string
  institution: string | null
  sector: string | null
  is_open: boolean
  first_date: string
  last_held: string | null
  quantity: string
  average_price: string
  total_cost: string
  realized_pnl: string
  income_total: string
  income_12m: string
  quote_price: string | null
  quote_date: string | null
  market_value: string | null
  unrealized_pnl: string | null
  unrealized_pct: string | null
  dy_12m_pct: string | null
  yield_on_cost_pct: string | null
  value_brl: string
  weight_pct: string | null
  returns: ReturnWindow | null
  price_adjusted_by_source: boolean
  benchmark: 'cdi' | 'ibov' | 'ifix' | 'sp500' | 'btc' | null
  points: AssetPoint[]
  trades: AssetTrade[]
  splits: AssetSplit[]
  transactions: Transaction[]
}

// Tudo o que já esteve na carteira, aberto primeiro. Valores na moeda do ativo.
export interface ListedAsset {
  ticker: string
  asset_name: string | null
  asset_class: AssetClass
  market: Market
  section: 'br' | 'us' | 'crypto' | 'rf' | null
  currency: string
  is_open: boolean
  first_date: string
  last_held: string | null
  realized_pnl: string
  income: string
}

export function getAssets(): Promise<ListedAsset[]> {
  return request<ListedAsset[]>('/portfolio/assets')
}

export function getAsset(ticker: string): Promise<AssetDetail> {
  return request<AssetDetail>(`/portfolio/asset?ticker=${encodeURIComponent(ticker)}`)
}

// Income declared and still to be paid (B3), and the next twelve months
// projected from the ledger's own last twelve. All net of tax.
export interface AnnouncedPayment {
  ticker: string
  kind: 'dividend' | 'jcp' | 'yield' | 'other'
  record_date: string
  payment_date: string | null
  quantity: string
  rate: string
  gross_brl: string
  net_brl: string
}

export interface AssetIncome {
  ticker: string
  asset_class: AssetClass
  market: Market
  currency: string
  quantity: string
  received_12m: string
  projected_12m: string
  projected_12m_brl: string
  yield_on_cost_pct: string | null
  partial_history: boolean
}

export interface IncomeCalendar {
  as_of: string
  events_read_at: string | null
  usd_brl_rate: string | null
  announced_total_brl: string
  received_12m_brl: string
  projected_12m_brl: string
  announced: AnnouncedPayment[]
  months: { month: string; announced_brl: string; projected_brl: string }[]
  assets: AssetIncome[]
  warnings: string[]
}

// Five allocation buckets against the user's targets; every _pct is a
// fraction 0-1. A contribution is split by contribution only (no sales).
export interface AllocationAsset {
  ticker: string
  value_brl: string
  price_brl: string | null
  share_pct: string | null
  target_pct: string | null
  deviation_pct: string | null
  contribution_brl: string | null
  share_after_pct: string | null
}

export interface AllocationBucket {
  key: string
  label: string
  value_brl: string
  weight_pct: string | null
  target_pct: string | null
  deviation_pct: string | null
  deviation_brl: string | null
  contribution_brl: string
  weight_after_pct: string | null
  deviation_after_pct: string | null
  has_asset_targets: boolean
  assets: AllocationAsset[]
}

export interface AllocationResponse {
  total_brl: string
  contribution_brl: string
  has_targets: boolean
  targets_updated_at: string | null
  drift_pct: string | null
  drift_tolerance_pct: string
  buckets: AllocationBucket[]
  warnings: string[]
}

export function getAllocation(contribution = 0): Promise<AllocationResponse> {
  return request<AllocationResponse>(
    `/portfolio/allocation?contribution=${contribution.toFixed(2)}`,
  )
}

// bucket -> fraction 0-1 as a decimal string; empty clears the targets.
export function putAllocationTargets(
  targets: Record<string, string>,
): Promise<AllocationResponse> {
  return request<AllocationResponse>('/portfolio/allocation/targets', {
    method: 'PUT',
    body: { targets },
  })
}

// Data health: the engine's and operational warnings, grouped and in
// Portuguese. severity "warning" needs action; "info" is known and accepted.
export interface HealthIssue {
  key: string
  severity: 'warning' | 'info'
  title: string
  explanation: string
  items: string[]
}

export interface DataHealth {
  warnings: number
  issues: HealthIssue[]
}

export function getDataHealth(): Promise<DataHealth> {
  return request<DataHealth>('/portfolio/data-health')
}

// Alerts: fired once when a condition starts; shown as pop-ups until seen.
export interface Alert {
  id: number
  kind: 'price' | 'allocation' | 'dividend' | 'operational'
  severity: 'info' | 'warning'
  title: string
  message: string
  link: string | null
  created_at: string
  seen_at: string | null
}

export interface AlertsResponse {
  unread: number
  items: Alert[]
}

export interface PriceRule {
  id: number
  ticker: string
  direction: 'above' | 'below'
  threshold: string
  currency: string | null
  current_price: string | null
  created_at: string
}

export interface AlertRules {
  price: PriceRule[]
  allocation_threshold_pp: string | null
}

export function getAlerts(): Promise<AlertsResponse> {
  return request<AlertsResponse>('/alerts')
}

export function markAlertSeen(id: number): Promise<AlertsResponse> {
  return request<AlertsResponse>(`/alerts/${id}/seen`, { method: 'POST', body: {} })
}

export function markAllAlertsSeen(): Promise<AlertsResponse> {
  return request<AlertsResponse>('/alerts/seen', { method: 'POST', body: {} })
}

export function evaluateAlerts(): Promise<AlertsResponse> {
  return request<AlertsResponse>('/alerts/evaluate', { method: 'POST', body: {} })
}

export function getAlertRules(): Promise<AlertRules> {
  return request<AlertRules>('/alerts/rules')
}

export function addPriceRule(rule: {
  ticker: string
  direction: 'above' | 'below'
  threshold: string
}): Promise<AlertRules> {
  return request<AlertRules>('/alerts/rules/price', { method: 'POST', body: rule })
}

export function deleteAlertRule(id: number): Promise<AlertRules> {
  return request<AlertRules>(`/alerts/rules/${id}`, { method: 'DELETE' })
}

export function setAllocationAlert(thresholdPp: string | null): Promise<AlertRules> {
  return request<AlertRules>('/alerts/rules/allocation', {
    method: 'PUT',
    body: { threshold_pp: thresholdPp },
  })
}

// One segment's per-asset targets (ticker -> fraction of the segment);
// empty clears them.
export function putAllocationAssetTargets(
  bucket: string,
  targets: Record<string, string>,
): Promise<AllocationResponse> {
  return request<AllocationResponse>('/portfolio/allocation/asset-targets', {
    method: 'PUT',
    body: { bucket, targets },
  })
}

export function getIncomeCalendar(): Promise<IncomeCalendar> {
  return request<IncomeCalendar>('/portfolio/income-calendar')
}

// O ganho da janela separado em partes que somam exatamente o total.
export interface AttributionParts {
  gain_brl: string
  price_brl: string
  realized_brl: string
  income_brl: string
  fx_brl: string
  costs_brl: string
  unexplained_brl: string
}

export interface AttributionRow extends AttributionParts {
  key: string
  label: string | null
  section: 'br' | 'us' | 'crypto' | 'rf'
  is_open: boolean
}

export interface Attribution {
  period: string
  start: string
  end: string
  total: AttributionParts
  sections: AttributionRow[]
  assets: AttributionRow[]
}

export function getAttribution(period: string): Promise<Attribution | null> {
  return request<Attribution | null>(`/portfolio/attribution?period=${encodeURIComponent(period)}`)
}

export function getReturnSummary(): Promise<{ windows: ReturnWindow[] }> {
  return request<{ windows: ReturnWindow[] }>('/portfolio/returns-summary')
}

export function getContributions(months = 24): Promise<ContributionsResponse> {
  return request<ContributionsResponse>(`/portfolio/contributions?months=${months}`)
}

export function getPerformance(
  granularity: Granularity = 'weekly',
): Promise<PerformanceResponse> {
  return request<PerformanceResponse>(
    `/portfolio/performance?granularity=${granularity}`,
  )
}

export function getPortfolioHistory(
  granularity: Granularity = 'daily',
): Promise<PortfolioHistoryResponse> {
  return request<PortfolioHistoryResponse>(
    `/portfolio/history?granularity=${granularity}`,
  )
}

export interface ReturnPoint {
  date: string
  return_pct: string | null
}

export interface ReturnSeries {
  key: string
  label: string
  kind: 'segment' | 'benchmark'
  points: ReturnPoint[]
}

export interface ReturnsResponse {
  period: string
  start: string | null
  series: ReturnSeries[]
  warnings: string[]
}

export function getReturns(params: {
  segments: string[]
  benchmarks: string[]
  period: Period
  currency?: 'BRL' | 'USD'
}): Promise<ReturnsResponse> {
  const search = new URLSearchParams({
    segments: params.segments.join(','),
    benchmarks: params.benchmarks.join(','),
    period: params.period,
  })
  if (params.currency) search.set('currency', params.currency)
  return request<ReturnsResponse>(`/portfolio/returns?${search}`)
}

export type CorrelationSegment = '' | 'br' | 'us' | 'crypto'

export interface CorrelationResponse {
  period: string
  segment: string | null
  tickers: string[]
  matrix: (number | null)[][]
  warnings: string[]
}

export function getCorrelation(params: {
  period: Period
  segment: CorrelationSegment
}): Promise<CorrelationResponse> {
  const search = new URLSearchParams({ period: params.period })
  if (params.segment) search.set('segment', params.segment)
  return request<CorrelationResponse>(`/portfolio/correlation?${search}`)
}

export interface CapmSegment {
  key: string
  label: string
  benchmark_label: string
  risk_free_label: string
  period: string
  period_label: string
  frequency: string
  beta: number | null
  alpha_annual_pct: number | null
  correlation: number | null
  observations: number
  note: string | null
  warnings: string[]
}

export interface CapmResponse {
  period: string
  period_label: string
  frequency: string
  segments: CapmSegment[]
  warnings: string[]
}

export function getCapm(period: Period = '1A'): Promise<CapmResponse> {
  return request<CapmResponse>(`/portfolio/capm?period=${period}`)
}

export interface VarHorizon {
  days: number
  label: string
  var_hist_95_pct: number | null
  var_hist_95_brl: string | null
  var_hist_99_pct: number | null
  var_hist_99_brl: string | null
  cvar_hist_95_pct: number | null
  cvar_hist_95_brl: string | null
}

export interface BenchmarkComparison {
  key: string
  label: string
  months: number
  up_months: number
  down_months: number
  upside_capture: number | null
  downside_capture: number | null
  batting_average: number | null
  active_return_annual_pct: number | null
  tracking_error_annual_pct: number | null
  information_ratio: number | null
}

export type RiskGroupBy = 'sector' | 'subsector'

export interface RiskOverall {
  volatility_annual_pct: number | null
  trading_observations: number
  sharpe: number | null
  sortino: number | null
  max_drawdown_pct: number | null
  max_drawdown_date: string | null
  max_drawdown_duration_days: number | null
  current_drawdown_pct: number | null
  current_drawdown_days: number | null
  var_hist_95_pct: number | null
  var_hist_95_brl: string | null
  var_hist_99_pct: number | null
  var_hist_99_brl: string | null
  var_parametric_95_pct: number | null
  cvar_hist_95_pct: number | null
  cvar_hist_95_brl: string | null
  skewness: number | null
  kurtosis_excess: number | null
  beta_ibov: number | null
  beta_sp500: number | null
  tracking_error_cdi_pct: number | null
  observations: number
  hhi_position: number | null
  effective_positions: number | null
  top5_concentration_pct: number | null
  hhi_institution: number | null
  hhi_segment: number | null
  diversification_ratio: number | null
  usd_direct_exposure_pct: number | null
  total_value_brl: string | null
}

export interface RiskPoint {
  date: string
  value: number
}

export interface RiskGroup {
  key: string
  label: string
  weight_pct: number
  market_value_brl: string
  position_count: number
  priced_position_count: number
  volatility_annual_pct: number | null
  risk_contribution_pct: number | null
  avg_intra_correlation: number | null
}

export interface GroupCorrelation {
  labels: string[]
  matrix: (number | null)[][]
}

export interface StressScenario {
  key: string
  label: string
  shock_pct: number
  exposure_brl: string
  beta: number
  beta_note: string | null
  impact_brl: string | null
  impact_pct: number | null
}

export interface IndexerSlice {
  key: string
  label: string
  value_brl: string
  weight_pct: number
}

export interface InstitutionSlice {
  label: string
  value_brl: string
  weight_pct: number
}

export interface FixedIncomeRisk {
  total_brl: string
  by_indexer: IndexerSlice[]
  by_institution: InstitutionSlice[]
  hhi_institution: number | null
}

export interface RiskReturnPoint {
  key: string
  label: string
  kind: 'asset' | 'group' | 'segment' | 'portfolio' | 'benchmark'
  volatility_annual_pct: number
  return_annual_pct: number
  sharpe: number | null
  return_period_pct: number | null
  weight_pct: number | null
  market_value_brl: string | null
  segment: string | null
  asset_class: string | null
  sector: string | null
  subsector: string | null
  observations: number
  first_date: string | null
  partial_window: boolean
}

export interface RiskReturn {
  risk_free_label: string
  risk_free_annual_pct: number | null
  assets: RiskReturnPoint[]
  groups: RiskReturnPoint[]
  segments: RiskReturnPoint[]
  portfolio: RiskReturnPoint | null
  benchmarks: RiskReturnPoint[]
}

export interface RiskResponse {
  period: string
  period_label: string
  group_by: string
  overall: RiskOverall
  drawdown_series: RiskPoint[]
  rolling_volatility_21d: RiskPoint[]
  rolling_volatility_63d: RiskPoint[]
  daily_returns: RiskPoint[]
  groups: RiskGroup[]
  group_correlation: GroupCorrelation
  risk_universe_coverage_pct: number | null
  var_horizons: VarHorizon[]
  benchmark_comparison: BenchmarkComparison[]
  risk_return: RiskReturn
  stress_scenarios: StressScenario[]
  fixed_income: FixedIncomeRisk | null
  warnings: string[]
}

export function getRisk(params: {
  period: Period
  groupBy: RiskGroupBy
}): Promise<RiskResponse> {
  const search = new URLSearchParams({ period: params.period, group_by: params.groupBy })
  return request<RiskResponse>(`/portfolio/risk?${search}`)
}

export interface SnapshotSummary {
  year_month: string
  as_of_date: string
  total_brl: string
  month_return_pct: string | null
  cumulative_return_pct: string | null
  income_month_brl: string
}

export interface SnapshotPosition {
  ticker: string
  asset_name: string | null
  asset_class: AssetClass
  market: Market
  institution: string | null
  custody: string | null
  indexer: Indexer | null
  currency: string
  quantity: string
  average_price: string
  market_value_brl: string
  unrealized_pnl_brl: string | null
  priced: boolean
}

export interface SnapshotDetail extends SnapshotSummary {
  created_at: string
  last_recomputed_at: string | null
  recompute_reason: string | null
  positions: SnapshotPosition[]
  allocation_class: Record<string, string>
  allocation_currency: Record<string, string>
  allocation_broker: Record<string, string>
  usd_brl_rate: string | null
}

// One report per calendar year, computed on request. Every _pct is a
// fraction; irr_pct is over the year itself, not annualised.
export interface AnnualReport {
  year: number
  start: string
  end: string
  partial: boolean
  start_value_brl: string
  end_value_brl: string
  net_contributions_brl: string
  gain_brl: string
  income_brl: string
  twr_pct: string
  irr_pct: string | null
  cdi_pct: string | null
  ibov_pct: string | null
  ipca_pct: string | null
  real_twr_pct: string | null
  months: (string | null)[]
}

export interface AnnualReportsResponse {
  years: AnnualReport[]
  warnings: string[]
}

export function getAnnualReports(): Promise<AnnualReportsResponse> {
  return request<AnnualReportsResponse>('/reports/annual')
}

export function getMonthlyReports(): Promise<{ items: SnapshotSummary[] }> {
  return request<{ items: SnapshotSummary[] }>('/reports/monthly')
}

export function getMonthlyReport(yearMonth: string): Promise<SnapshotDetail> {
  return request<SnapshotDetail>(`/reports/monthly/${yearMonth}`)
}

// Planejamento (services/planning.py). Percentuais em fração (0–1).
export interface ProjectionYear {
  year: number
  contributed_brl: string
  p10_brl: string
  p25_brl: string
  p50_brl: string
  p75_brl: string
  p90_brl: string
  cdi_brl: string
}

export interface Projection {
  allocation: 'target' | 'current'
  years: number
  paths: number
  initial_brl: string
  monthly_contribution_brl: string
  expected_return_annual_pct: number | null
  volatility_annual_pct: number | null
  cdi_annual_pct: number | null
  sample_start: string | null
  sample_end: string | null
  sample_months: number
  prob_above_cdi: number | null
  prob_below_contributed: number | null
  yearly: ProjectionYear[]
  warnings: string[]
}

// O que ficar de fora usa o padrão do servidor.
export interface ProjectionQuery {
  years?: number
  monthly?: string
  allocation?: 'target' | 'current'
  expected_return?: number
  cdi_annual?: number
}

function query(params: object): string {
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined) search.set(key, String(value))
  }
  const text = search.toString()
  return text ? `?${text}` : ''
}

export function getProjection(params: ProjectionQuery): Promise<Projection> {
  return request<Projection>(`/portfolio/projection${query(params)}`)
}

export interface DcaRow {
  key: string
  label: string
  installments: number
  windows: number
  lump_sum_win_share: number
  mean_advantage_pct: number
  median_advantage_pct: number
  p10_advantage_pct: number
  p90_advantage_pct: number
  first_start: string
  last_start: string
}

export interface Dca {
  month_days: number
  rows: DcaRow[]
  warnings: string[]
}

export function getDca(): Promise<Dca> {
  return request<Dca>('/portfolio/dca')
}

export type PlanningClass = 'br_stocks' | 'fii' | 'rf' | 'us' | 'crypto'

export interface FrontierPortfolio {
  key: 'min_variance' | 'risk_parity' | 'max_sharpe' | 'current' | 'target'
  label: string
  volatility_annual_pct: number
  expected_return_annual_pct: number
  sharpe: number | null
  weights: Partial<Record<PlanningClass, number>>
  risk_contributions: Partial<Record<PlanningClass, number>>
}

export interface Frontier {
  window_start: string | null
  window_end: string | null
  observations: number
  shrinkage: number | null
  max_weight: number
  risk_free_annual_pct: number | null
  classes: {
    key: PlanningClass
    label: string
    historical_return_annual_pct: number
    expected_return_annual_pct: number
    volatility_annual_pct: number
  }[]
  frontier: { volatility_annual_pct: number; expected_return_annual_pct: number }[]
  portfolios: FrontierPortfolio[]
  warnings: string[]
}

export function getFrontier(
  maxWeight: number,
  returns: Partial<Record<PlanningClass, number>>,
): Promise<Frontier> {
  const own = Object.fromEntries(Object.entries(returns).map(([key, value]) => [`er_${key}`, value]))
  return request<Frontier>(`/portfolio/frontier${query({ max_weight: maxWeight, ...own })}`)
}
