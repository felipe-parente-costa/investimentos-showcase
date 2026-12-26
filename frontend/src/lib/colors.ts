// Fonte ÚNICA de cor para gráficos, barras e marcas de grupo.
//
// Uma categoria, uma cor, no app inteiro: Renda Fixa é verde-água em toda
// tela. Só carteiras e classes de ativo têm cor própria; país, setor, moeda,
// indexador, custódia e corretora ficam neutros, com o nome ao lado.
//
// O latão é da marca, da ação principal e da linha da carteira. Verde e
// vermelho são de ganho e perda (`text-green-400` / `text-red-400`) e nunca
// identificam categoria. Os valores e a validação estão no index.css.

export const SECTION_COLORS = {
  total: 'var(--color-data-brass)',
  br: 'var(--color-data-blue)',
  us: 'var(--color-data-orange)',
  crypto: 'var(--color-data-pink)',
  rf: 'var(--color-data-teal)',
} as const

// Ações levam a cor da carteira a que pertencem; FIIs e ETFs, que dividem a
// mesma carteira com elas, têm a sua.
export const CLASS_COLORS = {
  acoes: SECTION_COLORS.br,
  fii: 'var(--color-data-gold)',
  stocks: SECTION_COLORS.us,
  etf: 'var(--color-data-violet)',
  rf: SECTION_COLORS.rf,
  crypto: SECTION_COLORS.crypto,
} as const

export const OTHERS_COLOR = 'var(--color-data-gray)'

// Benchmarks (linhas tracejadas) — o matiz da seção que cada um referencia
// (CDI↔RF, IBOV↔Brasil, S&P↔EUA, BTC↔Cripto), mais CLARO no tema escuro e
// mais ESCURO no tema claro: a referência "pertence" ao segmento e se
// distingue por luminosidade + traço. IPCA+6 e Dólar+5 não têm seção-par
// (são referências macro) e usam os dois matizes restantes, dourado e
// violeta. Validação dos dois temas no index.css.
export const BENCHMARK_COLORS: Record<string, string> = {
  cdi: 'var(--color-data-cdi)', // par da RF
  ibov: 'var(--color-data-ibov)', // par do Brasil
  sp500: 'var(--color-data-sp500)', // par dos EUA
  btc: 'var(--color-data-btc)', // par da Cripto
  ipca6: 'var(--color-data-ipca6)', // dourado — sem seção-par
  dolar5: 'var(--color-data-dolar5)', // violeta — sem seção-par
}

// Faixas de Sharpe do gráfico Risco × Retorno. Escala de ESTADO (ruim -> bom),
// não de categoria: por isso nunca é usada como identidade de série. A `shape` não é decoração — é a codificação secundária
// obrigatória: uma rampa vermelho->verde de 4 degraus não separa a fronteira
// do zero nem para visão normal (ΔE 2,2 no par laranja×oliva do tema claro),
// e é exatamente essa fronteira que a forma resolve. Ver o bloco de tokens no
// index.css para os números da validação.
export const SHARPE_BANDS = [
  { min: -Infinity, max: 0, color: 'var(--color-sharpe-neg)', ink: 'var(--color-sharpe-neg-ink)', shape: 'down' as const, label: 'abaixo de 0' },
  { min: 0, max: 0.5, color: 'var(--color-sharpe-low)', ink: 'var(--color-sharpe-low-ink)', shape: 'circle' as const, label: '0 a 0,5' },
  { min: 0.5, max: 1, color: 'var(--color-sharpe-mid)', ink: 'var(--color-sharpe-mid-ink)', shape: 'circle' as const, label: '0,5 a 1' },
  { min: 1, max: Infinity, color: 'var(--color-sharpe-high)', ink: 'var(--color-sharpe-high-ink)', shape: 'circle' as const, label: '1 ou mais' },
] as const

export type SharpeBand = (typeof SHARPE_BANDS)[number]

export function sharpeBand(sharpe: number | null): SharpeBand | null {
  if (sharpe === null) return null
  return SHARPE_BANDS.find((b) => sharpe >= b.min && sharpe < b.max) ?? null
}

// Ações dividem por região (`market`); as demais classes, não.
export function classColor(assetClass: string, market?: string): string {
  switch (assetClass) {
    case 'stock':
      return market === 'us' ? CLASS_COLORS.stocks : CLASS_COLORS.acoes
    case 'fii':
      return CLASS_COLORS.fii
    case 'etf':
      return CLASS_COLORS.etf
    case 'fixed_income':
      return CLASS_COLORS.rf
    case 'crypto':
      return CLASS_COLORS.crypto
    default:
      return OTHERS_COLOR
  }
}

// Fundo proporcional ao valor. Passa de 40% e o texto perde contraste.
export function shade(color: string, strength: number): string {
  const share = Math.round(Math.min(Math.max(strength, 0), 1) * 40)
  return `color-mix(in srgb, ${color} ${share}%, transparent)`
}
