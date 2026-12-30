import type { AssetClass, Custody, Indexer, Market, Operation, Source } from '../api/client'
import { MASK, valuesHidden } from './privacy'
import { WEB_COPY } from './webCopy'

const formatters = new Map<string, Intl.NumberFormat>()

function currencyFormatter(currency: string): Intl.NumberFormat {
  let formatter = formatters.get(currency)
  if (!formatter) {
    formatter = new Intl.NumberFormat('pt-BR', { style: 'currency', currency })
    formatters.set(currency, formatter)
  }
  return formatter
}

const quantityFormatter = new Intl.NumberFormat('pt-BR', {
  maximumFractionDigits: 8,
})

// A fração dos EUA é calculada (valor pago ÷ preço, os dois em centavos):
// da quarta casa em diante não há informação, só resto de divisão.
const usQuantityFormatter = new Intl.NumberFormat('pt-BR', {
  maximumFractionDigits: 4,
})

const percentFormatter = new Intl.NumberFormat('pt-BR', {
  style: 'percent',
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
})

const signedPercentFormatter = new Intl.NumberFormat('pt-BR', {
  style: 'percent',
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
  signDisplay: 'exceptZero',
})

// O Intl em pt-BR escreve o negativo com hífen, e o navegador quebra a linha
// depois de um hífen: numa coluna estreita o sinal ficava sozinho na linha de
// cima e a perda lia como ganho. O sinal de menos (U+2212) não se separa.
export function minus(text: string): string {
  return text.replace('-', '−')
}

export function formatMoney(
  value: string | null | undefined,
  currency: string = 'BRL',
): string {
  if (value == null) return '—'
  if (valuesHidden()) return `${currencySymbol(currency)} ${MASK}`
  return minus(currencyFormatter(currency).format(Number(value)))
}

// "R$", "US$" — o símbolo fica à mostra com os valores ocultos, para a
// tela continuar dizendo em que moeda está cada coluna.
function currencySymbol(currency: string): string {
  return (
    currencyFormatter(currency)
      .formatToParts(0)
      .find((part) => part.type === 'currency')?.value ?? currency
  )
}

// Quantidade também é sensível: quantidade × cotação pública = valor.
export function formatQuantity(value: string, market?: Market): string {
  if (valuesHidden()) return MASK
  return minus((market === 'us' ? usQuantityFormatter : quantityFormatter).format(Number(value)))
}

// Rótulo de eixo de gráfico em dinheiro: com os valores ocultos o eixo fica
// sem números (a forma da curva continua, a escala não).
export function moneyTick(format: (value: number) => string): (value: number) => string {
  return (value: number) => (valuesHidden() ? '' : format(value))
}

export function formatPercent(ratio: number): string {
  return minus(percentFormatter.format(ratio))
}

export function formatSignedPercent(ratio: number): string {
  return minus(signedPercentFormatter.format(ratio))
}

// Distância em pontos percentuais: 0,0928 vira "9,3 p.p.". Com sinal, para
// desvio acima ou abaixo da meta.
export function formatPoints(fraction: number, signed = false): string {
  const text = new Intl.NumberFormat('pt-BR', {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
    signDisplay: signed ? 'exceptZero' : 'auto',
  }).format(fraction * 100)
  return `${minus(text)} p.p.`
}

export const MARKET_LABELS: Record<Market, string> = {
  br: 'Brasil',
  us: 'EUA',
  crypto: 'Cripto',
}

// "XP INVESTIMENTOS CCTVM S/A" -> "Xp Investimentos"; corporate suffixes
// add noise in chart legends.
export function prettifyInstitution(raw: string | null): string {
  if (!raw) return 'Sem corretora'
  const cleaned = raw
    .replace(
      /\s+(CCTVM|DTVM|CTVM|DISTRIBUIDORA DE TITULOS E VALORES MOBILIARIOS|S\/A|S\.A\.?|LTDA)\.?\b/gi,
      '',
    )
    .trim()
  return cleaned
    .toLowerCase()
    .split(/\s+/)
    .slice(0, 2)
    .map((word) => (word === 'xp' || word === 'btg' ? word.toUpperCase() : word.charAt(0).toUpperCase() + word.slice(1)))
    .join(' ')
}

export const ASSET_CLASS_LABELS: Record<AssetClass, string> = {
  stock: 'Ações',
  fii: 'FIIs',
  etf: 'ETFs',
  fixed_income: 'Renda fixa',
  crypto: 'Cripto',
}

export const OPERATION_LABELS: Record<Operation, string> = {
  buy: 'Compra',
  sell: 'Venda',
  dividend: 'Dividendo',
  jcp: 'JCP',
  yield: 'Rendimento',
  transfer: 'Transferência',
  split: 'Desdobramento',
  bonus: 'Bonificação',
  custody_transfer: 'Transf. custódia',
}

export const CUSTODY_LABELS: Record<Custody, string> = {
  binance: WEB_COPY ? 'Corretora' : 'Binance (hot)',
  cold_wallet: 'Cold Wallet',
}

// Short tag for tight spaces (table badges).
export const CUSTODY_SHORT_LABELS: Record<Custody, string> = {
  binance: 'Hot',
  cold_wallet: 'Cold',
}

export const INDEXER_LABELS: Record<Indexer, string> = {
  ipca: 'IPCA',
  prefixado: 'Prefixado',
  selic: 'Selic/CDI',
}

export const SOURCE_LABELS: Record<Source, string> = {
  cei: 'B3',
  avenue: 'Avenue',
  binance: 'Binance',
  manual: 'Manual',
}

const twoDecimalsFormatter = new Intl.NumberFormat('pt-BR', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
})

// Número sem unidade com duas casas: beta, HHI, correlação.
export function formatTwoDecimals(value: number): string {
  return minus(twoDecimalsFormatter.format(value))
}

const dateFormatter = new Intl.DateTimeFormat('pt-BR', { timeZone: 'UTC' })

export function formatDate(iso: string): string {
  return dateFormatter.format(new Date(`${iso}T12:00:00Z`))
}

const momentFormatter = new Intl.DateTimeFormat('pt-BR', {
  day: '2-digit',
  month: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  timeZone: 'America/Sao_Paulo',
})

// Instante da API em "25/12, 18:55" de São Paulo. O backend guarda UTC e o
// SQLite devolve sem fuso: sem indicação, é UTC.
export function formatMoment(iso: string): string {
  return momentFormatter.format(new Date(/[zZ]|[+-]\d\d:\d\d$/.test(iso) ? iso : `${iso}Z`))
}

// O texto digitado à brasileira como decimal da API: "1.500,50" → "1500.50",
// "3.000" → "3000", "1500.5" e "-0,3" também valem. Sem vírgula, ponto
// seguido de grupos de três dígitos é separador de milhar — "3.000" é três
// mil, não três; "0.045" nunca é milhar (zero à esquerda). Devolve texto, sem
// passar por float, para não perder casas. null se não for um número.
export function normalizeDecimal(text: string): string | null {
  const cleaned = text.trim().replace(/\s|R\$|US\$/g, '').replace(/^−/, '-')
  let plain = cleaned
  if (cleaned.includes(',')) plain = cleaned.replace(/\./g, '').replace(',', '.')
  else if (/^-?[1-9]\d{0,2}(\.\d{3})+$/.test(cleaned)) plain = cleaned.replace(/\./g, '')
  return /^-?(\d+\.?\d*|\.\d+)$/.test(plain) ? plain : null
}

// Só valores positivos, já como número (preço de alerta, aporte a simular).
export function parseDecimalInput(text: string): number | null {
  const normalized = normalizeDecimal(text)
  const value = normalized != null ? Number(normalized) : NaN
  return value > 0 ? value : null
}

// O caminho de volta: decimal da API ("1.2340000000") como texto de campo
// ("1,234"). Com vírgula ele não pode ser relido como mil duzentos e tantos.
export function decimalToInput(value: string): string {
  const [whole, fraction = ''] = value.split('.')
  const kept = fraction.replace(/0+$/, '')
  return kept ? `${whole},${kept}` : whole
}

// Data de hoje em São Paulo, AAAA-MM-DD. toISOString() é UTC: depois das 21h
// já é amanhã.
export function todaySaoPaulo(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date())
}

// Textos prontos do backend (alertas) trazem dinheiro e quantidade de cotas
// no meio da frase; com os valores ocultos, os dois viram pontos.
export function maskText(text: string): string {
  if (!valuesHidden()) return text
  return text
    .replace(/(US\$|R\$)\s?-?[\d.]+(,\d+)?/g, `$1 ${MASK}`)
    .replace(/[\d.]+(,\d+)?(?= cotas?\b)/g, MASK)
}
