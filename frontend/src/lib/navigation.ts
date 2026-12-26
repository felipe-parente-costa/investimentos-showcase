import { WEB_COPY } from './webCopy'

// As telas e o endereço de cada uma. A tela vive no hash (#/risco): F5 fica
// onde estava, o botão voltar funciona e dá para guardar o link. Hash, e não
// caminho, porque o backend serve o index.html só na raiz.
export type Page =
  | 'dashboard'
  | 'br'
  | 'us'
  | 'crypto'
  | 'rf'
  | 'desempenho'
  | 'lancamentos'
  | 'risco'
  | 'relatorios'
  | 'mercado'
  | 'proventos'
  | 'planejamento'
  | 'alertas'
  | 'import'

export interface NavItem {
  value: Page
  label: string
  // Outras palavras que levam à tela pela busca.
  words?: string
  // As abas que a busca abre direto (o valor é o `aba` do endereço).
  tabs?: { value: string; label: string; words: string }[]
}

// `caption` nulo: a Visão geral não pertence a grupo nenhum.
type NavGroup = { caption: string | null; items: NavItem[] }

const ALL_GROUPS: NavGroup[] = [
  {
    caption: null,
    items: [{ value: 'dashboard', label: 'Visão geral', words: 'dashboard patrimônio início' }],
  },
  {
    caption: 'Carteiras',
    items: [
      { value: 'br', label: 'Brasil', words: 'b3 ações fiis xp' },
      { value: 'rf', label: 'Renda Fixa', words: 'tesouro cdb ipca selic' },
      { value: 'us', label: 'EUA', words: 'avenue dólar etfs' },
      { value: 'crypto', label: 'Cripto', words: 'bitcoin binance' },
    ],
  },
  {
    caption: 'Análise',
    items: [
      {
        value: 'desempenho',
        label: 'Desempenho',
        words: 'evolução rentabilidade gráficos cdi aportes resultado',
        tabs: [{ value: 'anos', label: 'Ano a ano', words: 'anual twr tir ipca mês a mês' }],
      },
      { value: 'risco', label: 'Risco', words: 'volatilidade sharpe var correlação queda' },
      {
        value: 'planejamento',
        label: 'Planejamento',
        words: 'alocação metas rebalancear aporte',
        tabs: [{ value: 'projecao', label: 'Projeção', words: 'futuro parcelar fronteira simulação' }],
      },
      { value: 'proventos', label: 'Proventos', words: 'dividendos jcp rendimentos renda' },
      { value: 'relatorios', label: 'Relatórios', words: 'mês mensal fechamento foto' },
      { value: 'mercado', label: 'Mercado', words: 'índices ibov dólar juros' },
    ],
  },
  {
    caption: 'Operações',
    items: [
      { value: 'lancamentos', label: 'Lançamentos', words: 'transações compras vendas extrato' },
      { value: 'import', label: 'Importar', words: 'arquivo b3 avenue binance backup' },
      { value: 'alertas', label: 'Alertas', words: 'avisos preço sino' },
    ],
  },
]

// Fora da cópia da web: o que grava, o que só vale ao vivo e as simulações.
const NOT_IN_COPY: Page[] = ['mercado', 'lancamentos', 'import', 'alertas']

export const NAV_GROUPS: NavGroup[] = WEB_COPY
  ? ALL_GROUPS.map((group) => ({
      ...group,
      items: group.items
        .filter((item) => !NOT_IN_COPY.includes(item.value))
        .map((item) => (item.value === 'planejamento' ? { ...item, tabs: undefined } : item)),
    })).filter((group) => group.items.length > 0)
  : ALL_GROUPS

export const NAV_ITEMS: NavItem[] = NAV_GROUPS.flatMap((group) => group.items)

// A página de um ativo leva o ticker no próprio hash (#/ativo/RADL3), e não
// pertence a nenhum item do menu.
export interface Route {
  page: Page | 'ativo'
  ticker: string | null
}

// Endereços antigos: links guardados e alertas já gravados no banco.
const MOVED: Record<string, Page> = { alocacao: 'planejamento' }

export function routeFromHash(): Route {
  const address = window.location.hash.replace(/^#\/?/, '').split('?')[0]
  const key = MOVED[address] ?? address
  if (key.startsWith('ativo/')) {
    try {
      const ticker = decodeURIComponent(key.slice('ativo/'.length))
      if (ticker) return { page: 'ativo', ticker }
    } catch {
      // hash malformado: cai na visão geral
    }
  }
  const item = NAV_ITEMS.find((candidate) => candidate.value === key)
  return { page: item?.value ?? 'dashboard', ticker: null }
}

// Aceita "/risco" e "#/risco" (os links dos alertas vêm com a cerquilha).
export function goToHash(hash: string): void {
  window.location.hash = hash.replace(/^#/, '')
}

export function goTo(page: Page): void {
  goToHash(`/${page}`)
}
