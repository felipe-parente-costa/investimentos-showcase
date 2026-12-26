import { STATIC_DEMO, demoToday } from '../api/staticDemo'

// A cópia para a web: o mesmo Lastro, só de leitura,
// lendo respostas do servidor gravadas em arquivos. Ligada só naquele build;
// no Lastro normal `WEB_COPY` é falso e nada daqui roda.
export const WEB_COPY = import.meta.env.VITE_WEB_COPY === '1'

// Sem servidor por trás (cópia ou demonstração): some o que busca ou grava.
export const FROZEN = WEB_COPY || STATIC_DEMO

interface Manifest {
  generated_at: string
  files: Record<string, string>
}

let manifest: Manifest | null = null

// A resposta não muda enquanto a página está aberta: guardada na memória,
// nunca no aparelho.
const read = new Map<string, Promise<unknown>>()

// Tenta de novo uma vez: no celular a resposta às vezes chega cortada.
async function fetchFile<T>(file: string, attempts = 2): Promise<T> {
  try {
    const response = await fetch(`/data/${file}`, { cache: 'no-store' })
    if (!response.ok) throw new Error(`Erro ${response.status}`)
    return (await response.json()) as T
  } catch (error) {
    if (attempts <= 1) throw error
    return fetchFile<T>(file, attempts - 1)
  }
}

export async function openWebCopy(): Promise<void> {
  manifest = await fetchFile<Manifest>('index.json')
}

export function copiedAt(): string | null {
  return manifest?.generated_at ?? null
}

// "Hoje" para as janelas de período. Na cópia é o dia em que ela foi feita:
// contados do relógio, os últimos 30 dias de uma cópia velha sairiam vazios.
export function now(): Date {
  if (manifest) return new Date(manifest.generated_at)
  return demoToday() ?? new Date()
}

// O mesmo nome que o gravador dá: parâmetros em ordem alfabética, sem código.
function nameOf(path: string): string {
  const [route, query] = path.split('?')
  const params = [...new URLSearchParams(query ?? '')].map(([key, value]) => `${key}=${value}`)
  return params.length > 0 ? `${route}?${params.sort().join('&')}` : route
}

export function readCopy<T>(path: string): Promise<T> {
  const file = manifest?.files[nameOf(path)]
  if (!file) return Promise.reject(new Error(`Fora da cópia: ${nameOf(path)}`))
  const known = read.get(file)
  if (known) return known as Promise<T>
  const started = fetchFile<T>(file)
  read.set(file, started)
  started.catch(() => read.delete(file))
  return started
}
