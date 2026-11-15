import { useCallback, useEffect, useRef, useState } from 'react'
import { STATIC_DEMO } from '../api/staticDemo'
import {
  getAlerts,
  markAlertSeen,
  markAllAlertsSeen,
  type Alert,
  type AlertsResponse,
} from '../api/client'

const POLL_MS = 60 * 1000
const MAX_TOASTS = 3
// O pop-up some sozinho depois disso (o mouse em cima segura); o alerta
// continua não visto no sino. Parado na tela, ele cobria botões da página.
const TOAST_MS = 12 * 1000

const timeFormatter = new Intl.DateTimeFormat('pt-BR', {
  day: '2-digit',
  month: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  timeZone: 'America/Sao_Paulo',
})

// O backend guarda UTC e o SQLite devolve sem fuso: tratar como UTC.
function when(iso: string): string {
  return timeFormatter.format(new Date(/[zZ]|[+-]\d\d:\d\d$/.test(iso) ? iso : `${iso}Z`))
}

// Aviso operacional pede ação (âmbar); o resto é notícia (latão). Verde e
// vermelho ficam para ganho e perda.
function accent(alert: Alert): string {
  return alert.severity === 'warning' ? 'border-l-amber-400' : 'border-l-sky-500'
}

// Quais alertas já viraram pop-up, guardado no navegador: sem isso, cada
// recarregar da página mostrava de novo todo alerta ainda não visto. Só
// conveniência — sem armazenamento, o pior caso é o pop-up voltar.
const TOASTED_KEY = 'lastro:alerts-toasted'

function loadToasted(): Set<number> {
  try {
    const raw = window.localStorage.getItem(TOASTED_KEY)
    const ids = raw ? (JSON.parse(raw) as unknown) : []
    return new Set(Array.isArray(ids) ? ids.filter((id): id is number => typeof id === 'number') : [])
  } catch {
    return new Set()
  }
}

function saveToasted(ids: Set<number>) {
  try {
    window.localStorage.setItem(TOASTED_KEY, JSON.stringify([...ids]))
  } catch {
    // sem armazenamento: o pop-up pode reaparecer, nada além disso
  }
}

function go(link: string | null) {
  if (link) window.location.hash = link.replace(/^#/, '')
}

// Sino no cabeçalho + pop-ups. Cada alerta não visto aparece uma vez como
// pop-up nesta aba do navegador e some sozinho em alguns segundos; "×" ou
// "Ver" (que leva à tela do assunto) o marcam como visto. O sino guarda o
// histórico recente e a contagem do que falta ver.
export default function AlertCenter() {
  const [data, setData] = useState<AlertsResponse | null>(null)
  const [open, setOpen] = useState(false)
  const [expired, setExpired] = useState<Set<number>>(loadToasted)
  const [hovering, setHovering] = useState(false)
  const panel = useRef<HTMLDivElement>(null)

  const load = useCallback(() => {
    getAlerts()
      .then(setData)
      .catch(() => {
        // sem API, sem alertas: o resto da tela já mostra o erro
      })
  }, [])

  useEffect(() => {
    load()
    const timer = setInterval(load, POLL_MS)
    window.addEventListener('lastro:alerts-changed', load)
    return () => {
      clearInterval(timer)
      window.removeEventListener('lastro:alerts-changed', load)
    }
  }, [load])

  useEffect(() => {
    if (!open) return
    function onClick(event: MouseEvent) {
      if (panel.current && !panel.current.contains(event.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', onClick)
    return () => document.removeEventListener('mousedown', onClick)
  }, [open])

  // The frozen showcase has nowhere to write "seen": it is kept in the page.
  function seenLocally(ids: number[] | null) {
    const now = new Date().toISOString()
    setData((current) => {
      if (current == null) return current
      const items = current.items.map((item) =>
        ids == null || ids.includes(item.id) ? { ...item, seen_at: item.seen_at ?? now } : item,
      )
      return { ...current, items, unread: items.filter((item) => item.seen_at == null).length }
    })
  }

  function seen(alert: Alert, follow: boolean) {
    if (STATIC_DEMO) seenLocally([alert.id])
    else markAlertSeen(alert.id).then(setData).catch(() => undefined)
    if (follow) go(alert.link)
  }

  function seenAll() {
    if (STATIC_DEMO) seenLocally(null)
    else markAllAlertsSeen().then(setData).catch(() => undefined)
  }

  const unread = (data?.items ?? []).filter((alert) => alert.seen_at == null)
  const toasts = unread.filter((alert) => !expired.has(alert.id)).slice(0, MAX_TOASTS)
  const toastIds = toasts.map((alert) => alert.id).join(',')

  useEffect(() => {
    if (!toastIds || hovering) return
    const ids = toastIds.split(',').map(Number)
    const timer = setTimeout(() => {
      setExpired((current) => {
        // Só os ids que ainda existem, para a lista não crescer para sempre.
        const live = new Set((data?.items ?? []).map((alert) => alert.id))
        const next = new Set([...current, ...ids].filter((id) => live.has(id)))
        saveToasted(next)
        return next
      })
    }, TOAST_MS)
    return () => clearTimeout(timer)
  }, [toastIds, hovering, data])

  return (
    <>
      <div className="relative" ref={panel}>
        <button
          type="button"
          onClick={() => setOpen((value) => !value)}
          aria-label={`Alertas${data?.unread ? ` (${data.unread} não vistos)` : ''}`}
          className="relative rounded-lg border border-slate-700 p-1.5 text-slate-300 hover:bg-slate-800"
        >
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path
              d="M6 9a6 6 0 1 1 12 0c0 4.5 1.5 6 2 7H4c.5-1 2-2.5 2-7Zm4 10a2 2 0 0 0 4 0"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
          {data != null && data.unread > 0 && (
            <span className="absolute -right-1.5 -top-1.5 min-w-4.5 rounded-full bg-sky-500 px-1 text-center text-[10px] font-semibold leading-4.5 text-slate-950">
              {data.unread}
            </span>
          )}
        </button>
        {open && (
          <div className="absolute right-0 z-30 mt-2 w-[min(24rem,calc(100vw-2rem))] rounded-xl border border-slate-700 bg-slate-900 shadow-xl">
            <div className="flex items-center justify-between border-b border-slate-800 px-4 py-2.5">
              <p className="text-sm font-medium">Alertas</p>
              <div className="flex gap-3 text-xs">
                {unread.length > 0 && (
                  <button type="button" onClick={seenAll} className="text-slate-400 hover:text-slate-200">
                    Marcar todos como vistos
                  </button>
                )}
                <a
                  href="#/alertas"
                  onClick={() => setOpen(false)}
                  className="text-sky-300 hover:text-sky-200"
                >
                  Configurar
                </a>
              </div>
            </div>
            <ul className="max-h-96 overflow-y-auto">
              {(data?.items ?? []).length === 0 && (
                <li className="px-4 py-6 text-center text-sm text-slate-500">Nenhum alerta ainda.</li>
              )}
              {(data?.items ?? []).slice(0, 20).map((alert) => (
                <li key={alert.id} className={`border-b border-l-2 border-b-slate-800/60 px-4 py-2.5 last:border-b-0 ${accent(alert)}`}>
                  <button
                    type="button"
                    onClick={() => {
                      setOpen(false)
                      seen(alert, true)
                    }}
                    className="block w-full text-left"
                  >
                    <span className={`block text-sm ${alert.seen_at ? 'text-slate-400' : 'font-medium text-slate-100'}`}>
                      {alert.title}
                    </span>
                    <span className="mt-0.5 block text-xs text-slate-500">{alert.message}</span>
                    <span className="mt-0.5 block text-[11px] text-slate-600">{when(alert.created_at)}</span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>

      {toasts.length > 0 && (
        <div
          role="status"
          aria-live="polite"
          onMouseEnter={() => setHovering(true)}
          onMouseLeave={() => setHovering(false)}
          className="fixed bottom-4 right-4 z-40 flex w-[min(22rem,calc(100vw-2rem))] flex-col gap-2"
        >
          {toasts.map((alert) => (
            <div
              key={alert.id}
              className={`rounded-xl border border-l-4 border-slate-700 bg-slate-900 p-3 shadow-xl ${accent(alert)}`}
            >
              <div className="flex items-start gap-2">
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium text-slate-100">{alert.title}</p>
                  <p className="mt-0.5 text-xs text-slate-400">{alert.message}</p>
                </div>
                <button
                  type="button"
                  onClick={() => seen(alert, false)}
                  aria-label="Dispensar"
                  className="-mr-1 -mt-1 rounded p-1 text-slate-500 hover:text-slate-200"
                >
                  ×
                </button>
              </div>
              {alert.link && (
                <button
                  type="button"
                  onClick={() => seen(alert, true)}
                  className="mt-2 text-xs font-medium text-sky-300 hover:text-sky-200"
                >
                  Ver →
                </button>
              )}
            </div>
          ))}
          {unread.length > 1 && (
            <button
              type="button"
              onClick={seenAll}
              className="self-end rounded-lg bg-slate-800 px-3 py-1 text-xs text-slate-300 hover:bg-slate-700"
            >
              {unread.length > MAX_TOASTS
                ? `Dispensar todos (${unread.length})`
                : 'Dispensar todos'}
            </button>
          )}
        </div>
      )}
    </>
  )
}
