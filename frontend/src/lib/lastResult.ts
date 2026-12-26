import { FROZEN } from './webCopy'

// O último resultado de uma tela lenta, guardado neste navegador: ela abre com
// ele (e a hora em que foi calculado) e troca os números quando o novo chega.
// A chave leva o nome do arquivo do build: depois de uma atualização do
// Lastro, um resultado no formato antigo nunca é lido pelo código novo.
const PREFIX = 'lastro:ultimo:'
const BUILD = import.meta.url.split('/').at(-1)?.split('?')[0] ?? ''

export interface Saved<T> {
  data: T
  savedAt: string
}

export function loadLast<T>(key: string): Saved<T> | null {
  try {
    const raw = window.localStorage.getItem(`${PREFIX}${BUILD}:${key}`)
    return raw ? (JSON.parse(raw) as Saved<T>) : null
  } catch {
    return null
  }
}

export function saveLast<T>(key: string, data: T): void {
  // A cópia da web não deixa números guardados no aparelho.
  if (FROZEN) return
  try {
    for (const stored of Object.keys(window.localStorage)) {
      if (stored.startsWith(PREFIX) && !stored.startsWith(`${PREFIX}${BUILD}:`)) {
        window.localStorage.removeItem(stored)
      }
    }
    const saved: Saved<T> = { data, savedAt: new Date().toISOString() }
    window.localStorage.setItem(`${PREFIX}${BUILD}:${key}`, JSON.stringify(saved))
  } catch {
    // sem espaço ou sem armazenamento: a tela só volta a abrir vazia
  }
}
