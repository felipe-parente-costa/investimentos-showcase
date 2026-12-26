import { useCallback, useSyncExternalStore } from 'react'

// Escolhas da tela que vivem no endereço (#/risco?p=6M, #/planejamento?aba=
// projecao): F5 e link guardado voltam no mesmo ponto. São gravadas com
// replaceState, que não dispara hashchange — senão cada clique rolaria a
// página para o topo e encheria o botão voltar.
const listeners = new Set<() => void>()

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  window.addEventListener('hashchange', listener)
  return () => {
    listeners.delete(listener)
    window.removeEventListener('hashchange', listener)
  }
}

function parts(): [string, URLSearchParams] {
  const [path, query] = window.location.hash.split('?')
  return [path || '#/dashboard', new URLSearchParams(query ?? '')]
}

// `null` apaga o parâmetro; os outros ficam como estão.
export function useAddressParam(name: string): [string | null, (value: string | null) => void] {
  const value = useSyncExternalStore(subscribe, () => parts()[1].get(name))
  const setValue = useCallback(
    (next: string | null) => {
      const [path, params] = parts()
      if (next === null) params.delete(name)
      else params.set(name, next)
      const query = params.toString()
      window.history.replaceState(window.history.state, '', query ? `${path}?${query}` : path)
      listeners.forEach((listener) => listener())
    },
    [name],
  )
  return [value, setValue]
}

// A aba aberta. A primeira é a padrão e não aparece no endereço.
export function useTab<T extends string>(tabs: readonly { value: T }[]): [T, (next: T) => void] {
  const [chosen, setChosen] = useAddressParam('aba')
  const first = tabs[0].value
  const current = tabs.find((tab) => tab.value === chosen)?.value ?? first
  return [current, (next) => setChosen(next === first ? null : next)]
}
