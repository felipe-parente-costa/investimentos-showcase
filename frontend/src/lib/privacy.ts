import { useSyncExternalStore } from 'react'

// "Olho" do cabeçalho: com os valores ocultos, todo valor em dinheiro e toda
// quantidade (quantidade × cotação pública = valor) viram pontos; percentuais
// continuam à mostra. O estado é de módulo — e não contexto — porque quem
// mascara é o próprio formatMoney/formatQuantity, chamado em ~100 lugares
// fora de qualquer hook. Quem renderiza a árvore (App) assina o store, então
// alternar re-renderiza tudo e cada formatador lê o valor novo.

const STORAGE_KEY = 'lastro-values-hidden'

export const MASK = '••••'

function readStored(): boolean {
  try {
    return window.localStorage.getItem(STORAGE_KEY) === '1'
  } catch {
    return false
  }
}

let hidden = typeof window === 'undefined' ? false : readStored()
const listeners = new Set<() => void>()

export function valuesHidden(): boolean {
  return hidden
}

export function setValuesHidden(next: boolean): void {
  hidden = next
  try {
    window.localStorage.setItem(STORAGE_KEY, next ? '1' : '0')
  } catch {
    // sem storage (aba privada): vale só para esta sessão
  }
  listeners.forEach((listener) => listener())
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function useValuesHidden(): boolean {
  return useSyncExternalStore(subscribe, valuesHidden)
}
