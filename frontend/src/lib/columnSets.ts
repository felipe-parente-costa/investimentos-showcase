import { useSyncExternalStore } from 'react'

// Uma pergunta por vez em vez de uma tabela com tudo: cada conjunto tem as
// colunas de um assunto. A escolha vale para todas as listas e é lembrada
// neste navegador.
export type ColumnSet = 'resumo' | 'desempenho' | 'renda' | 'conferencia'

export const COLUMN_SETS: { value: ColumnSet; label: string; title: string }[] = [
  { value: 'resumo', label: 'Resumo', title: 'Quanto tenho e quanto pesa' },
  { value: 'desempenho', label: 'Desempenho', title: 'Última sessão, resultado e resultado com proventos' },
  { value: 'renda', label: 'Renda', title: 'Proventos e dividend yield' },
  { value: 'conferencia', label: 'Conferência', title: 'Quantidade, preço médio, custo e data da cotação' },
]

const KEY = 'lastro-colunas'
const listeners = new Set<() => void>()
let current: ColumnSet | null = null

function read(): ColumnSet {
  if (current === null) {
    let stored: string | null = null
    try {
      stored = window.localStorage.getItem(KEY)
    } catch {
      // sem armazenamento: começa no Resumo
    }
    current = COLUMN_SETS.find((set) => set.value === stored)?.value ?? 'resumo'
  }
  return current
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function setColumnSet(next: ColumnSet) {
  current = next
  try {
    window.localStorage.setItem(KEY, next)
  } catch {
    // sem armazenamento: vale só até recarregar
  }
  listeners.forEach((listener) => listener())
}

export function useColumnSet(): ColumnSet {
  return useSyncExternalStore(subscribe, read)
}
