import { useEffect, useState } from 'react'
import type { Alert, AlertsResponse } from '../api/client'
import { alertAccent, loadAlerts, markSeen, useAlerts } from '../lib/alerts'
import { maskText } from '../lib/format'
import { goTo, goToHash } from '../lib/navigation'

const POLL_MS = 60 * 1000
// O pop-up some sozinho depois disso (o mouse em cima segura); o alerta
// continua não visto na tela Alertas. Um só por vez: em lotes de três, 24 acumulados
// passavam um minuto e meio cobrindo os números da tela.
const TOAST_MS = 12 * 1000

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

// Os pop-ups de `ids` ("3,4,5") contam como mostrados. Ficam só os que ainda
// existem, para a lista não crescer para sempre.
function expireToasts(
  current: Set<number>,
  ids: string,
  data: AlertsResponse | null,
): Set<number> {
  const live = new Set((data?.items ?? []).map((alert) => alert.id))
  const shown = ids ? ids.split(',').map(Number) : []
  const next = new Set([...current, ...shown].filter((id) => live.has(id)))
  saveToasted(next)
  return next
}

// Pop-up dos alertas. O que ainda não foi mostrado aparece uma vez, junto,
// num único pop-up: um alerta só traz o texto e leva à tela do assunto;
// vários viram uma contagem que abre a tela Alertas. Fechar o de um alerta o
// marca como visto; fechar a contagem só a dispensa, e eles seguem na lista.
export default function AlertToasts({ quiet }: { quiet: boolean }) {
  const data = useAlerts()
  const [expired, setExpired] = useState<Set<number>>(loadToasted)
  const [hovering, setHovering] = useState(false)

  useEffect(() => {
    loadAlerts()
    const timer = setInterval(loadAlerts, POLL_MS)
    return () => clearInterval(timer)
  }, [])

  const toasts = (data?.items ?? []).filter(
    (alert) => alert.seen_at == null && !expired.has(alert.id),
  )
  const toastIds = toasts.map((alert) => alert.id).join(',')

  function dismiss() {
    setExpired(expireToasts(expired, toastIds, data))
    setHovering(false)
  }

  function seen(alert: Alert, follow: boolean) {
    markSeen(alert.id)
    if (follow && alert.link) goToHash(alert.link)
  }

  useEffect(() => {
    if (!toastIds || hovering) return
    const timer = setTimeout(
      () => setExpired((current) => expireToasts(current, toastIds, data)),
      TOAST_MS,
    )
    return () => clearTimeout(timer)
  }, [toastIds, hovering, data])

  // Na tela Alertas a lista já está à vista.
  if (toasts.length === 0 || quiet) return null
  const [first] = toasts
  const single = toasts.length === 1

  return (
    <div
      role="status"
      aria-live="polite"
      onMouseEnter={() => setHovering(true)}
      onMouseLeave={() => setHovering(false)}
      className={`fixed right-4 bottom-4 z-40 w-[min(20rem,calc(100vw-2rem))] rounded-xl border border-l-4 border-slate-700 bg-slate-900 px-3 py-2.5 shadow-xl ${alertAccent(
        toasts.find((alert) => alert.severity === 'warning') ?? first,
      )}`}
    >
      <div className="flex items-start gap-2">
        <button
          type="button"
          onClick={() => {
            if (single) {
              seen(first, true)
            } else {
              dismiss()
              goTo('alertas')
            }
          }}
          className="min-w-0 flex-1 text-left"
        >
          <span className="block text-sm font-medium text-slate-100">
            {single ? maskText(first.title) : `${toasts.length} alertas novos`}
          </span>
          <span className="mt-0.5 block text-xs text-slate-400">
            {single
              ? maskText(first.message)
              : `${maskText(first.title)} e outros ${toasts.length - 1}`}
          </span>
          {(!single || first.link) && (
            <span className="mt-1 block text-xs font-medium text-sky-300">
              {single ? 'Ver →' : 'Abrir lista →'}
            </span>
          )}
        </button>
        <button
          type="button"
          onClick={() => (single ? seen(first, false) : dismiss())}
          aria-label="Dispensar"
          className="-mr-1 -mt-1 rounded p-1 text-slate-500 hover:text-slate-200"
        >
          ×
        </button>
      </div>
    </div>
  )
}
