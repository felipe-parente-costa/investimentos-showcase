import { formatTwoDecimals } from './format'

export interface HoveredCell {
  a: string
  b: string
  value: number | null
}

// Escala de dois polos: azul = andam juntos, laranja = em sentidos opostos.
// Verde e vermelho ficam para ganho e perda. A intensidade segue a magnitude
// e as variáveis acompanham o tema.
export function cellColor(value: number | null): string {
  if (value == null) return 'var(--color-slate-900)'
  const pct = Math.round(Math.min(Math.abs(value), 1) * 100)
  const pole = value >= 0 ? 'var(--color-data-blue)' : 'var(--color-data-orange)'
  return `color-mix(in srgb, ${pole} ${pct}%, transparent)`
}

export function formatCoef(value: number | null): string {
  return value == null ? '—' : (value >= 0 ? '+' : '') + formatTwoDecimals(value)
}
