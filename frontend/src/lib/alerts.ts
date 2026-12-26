import { useSyncExternalStore } from 'react'
import {
  getAlerts,
  markAlertSeen,
  markAllAlertsSeen,
  type Alert,
  type AlertsResponse,
} from '../api/client'
import { STATIC_DEMO } from '../api/staticDemo'

// Os alertas são lidos num lugar só (AlertToasts) e servem a três: o pop-up,
// a contagem no menu e a lista da tela Alertas.
let current: AlertsResponse | null = null
const listeners = new Set<() => void>()

export function setAlerts(next: AlertsResponse): void {
  current = next
  listeners.forEach((notify) => notify())
}

export function loadAlerts(): void {
  // Na demonstração o arquivo é sempre o mesmo: reler desfaria o que foi visto.
  if (STATIC_DEMO && current) return
  getAlerts()
    .then(setAlerts)
    .catch(() => {
      // sem API, sem alertas: o resto da tela já mostra o erro
    })
}

// `null` marca todos. A demonstração não tem onde gravar: fica na página.
export function markSeen(id: number | null): void {
  if (STATIC_DEMO) {
    if (!current) return
    const now = new Date().toISOString()
    const items = current.items.map((alert) =>
      id === null || alert.id === id ? { ...alert, seen_at: alert.seen_at ?? now } : alert,
    )
    setAlerts({ ...current, items, unread: items.filter((alert) => alert.seen_at == null).length })
    return
  }
  const saved = id === null ? markAllAlertsSeen() : markAlertSeen(id)
  saved.then(setAlerts).catch(() => undefined)
}

function subscribe(notify: () => void): () => void {
  listeners.add(notify)
  return () => listeners.delete(notify)
}

export function useAlerts(): AlertsResponse | null {
  return useSyncExternalStore(subscribe, () => current)
}

// Aviso operacional pede ação (âmbar); o resto é notícia (latão). Verde e
// vermelho ficam para ganho e perda.
export function alertAccent(alert: Alert): string {
  return alert.severity === 'warning' ? 'border-l-amber-400' : 'border-l-sky-500'
}
