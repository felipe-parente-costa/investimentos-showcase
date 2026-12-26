import type { Granularity } from '../api/client'
import { useAddressParam } from './address'
import { FROZEN, now } from './webCopy'

// Um só vocabulário de janelas em todas as telas, o mesmo do backend
// (services/periods.py): um código ou uma data ISO, "desde esse dia".
export type Period = string

export const DEFAULT_PERIOD: Period = '1A'

export const PERIOD_OPTIONS: { value: Period; label: string; title: string }[] = [
  { value: '1M', label: '1M', title: 'Último mês' },
  { value: '3M', label: '3M', title: 'Últimos 3 meses' },
  { value: '6M', label: '6M', title: 'Últimos 6 meses' },
  { value: 'YTD', label: 'YTD', title: 'No ano, desde 1º de janeiro (year to date)' },
  { value: '1A', label: '12M', title: 'Últimos 12 meses' },
  { value: '2A', label: '24M', title: 'Últimos 24 meses' },
  { value: 'MAX', label: 'Início', title: 'Desde o primeiro lançamento' },
]

// A janela dita numa frase: "Nos últimos 12 meses, a maior queda foi…".
export function periodPhrase(period: Period): string {
  if (isCustomPeriod(period)) {
    return `Desde ${new Date(`${period}T12:00:00`).toLocaleDateString('pt-BR')}`
  }
  if (period === 'MAX') return 'Desde o início'
  if (period === 'YTD') return `Em ${now().getFullYear()}`
  if (period === '1M') return 'No último mês'
  const months = { '3M': 3, '6M': 6, '1A': 12, '2A': 24 }[period]
  return months ? `Nos últimos ${months} meses` : 'No período'
}

export function isCustomPeriod(period: Period): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(period) && !Number.isNaN(Date.parse(period))
}

function isPeriod(value: string | null): value is Period {
  if (value === null) return false
  return PERIOD_OPTIONS.some((o) => o.value === value) || (!FROZEN && isCustomPeriod(value))
}

export function periodStart(period: Period, today = now()): Date | null {
  if (isCustomPeriod(period)) return new Date(`${period}T00:00:00`)
  const start = new Date(today)
  switch (period) {
    case '1M':
      start.setMonth(start.getMonth() - 1)
      return start
    case '3M':
      start.setMonth(start.getMonth() - 3)
      return start
    case '6M':
      start.setMonth(start.getMonth() - 6)
      return start
    case 'YTD':
      return new Date(today.getFullYear(), 0, 1)
    case '1A':
      start.setFullYear(start.getFullYear() - 1)
      return start
    case '2A':
      start.setFullYear(start.getFullYear() - 2)
      return start
    default:
      return null
  }
}

// A granularidade acompanha o tamanho da janela, para o gráfico seguir
// legível: pontos diários nas curtas, semanais ou mensais nas longas.
export function granularityFor(period: Period): Granularity {
  const start = periodStart(period)
  if (start === null) return 'monthly'
  const days = (now().getTime() - start.getTime()) / 86_400_000
  if (days <= 100) return 'daily'
  return days <= 800 ? 'weekly' : 'monthly'
}

export function filterByPeriod<T extends { date: string }>(points: T[], period: Period): T[] {
  const start = periodStart(period)
  if (start === null) return points
  // Data local, não UTC: depois das 21h o toISOString() já é o dia seguinte.
  const cutoff = new Intl.DateTimeFormat('en-CA').format(start)
  return points.filter((p) => p.date >= cutoff)
}

// Trocar de tela volta ao padrão de 12 meses.
export function usePeriod(fallback: Period = DEFAULT_PERIOD): [Period, (next: Period) => void] {
  const [chosen, setPeriod] = useAddressParam('p')
  return [isPeriod(chosen) ? chosen : fallback, setPeriod]
}
