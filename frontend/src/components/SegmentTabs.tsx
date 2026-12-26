import type { SegmentSummary } from '../api/client'

// Os mesmos nomes e recortes do menu: renda fixa é uma carteira própria.
export type SegmentFilter = 'all' | 'br' | 'rf' | 'us' | 'crypto'

const LABELS: Record<Exclude<SegmentFilter, 'all'>, string> = {
  br: 'Brasil',
  rf: 'Renda fixa',
  us: 'EUA',
  crypto: 'Cripto',
}

interface Props {
  summaries: SegmentSummary[]
  selected: SegmentFilter
  onSelect: (segment: SegmentFilter) => void
}

export default function SegmentTabs({ summaries, selected, onSelect }: Props) {
  const held = (Object.keys(LABELS) as (keyof typeof LABELS)[]).filter((key) =>
    summaries.some((s) => s.key === key && s.position_count > 0),
  )
  return (
    <div role="group" aria-label="Carteira" className="flex flex-wrap gap-1">
      {(['all', ...held] as SegmentFilter[]).map((value) => (
        <button
          key={value}
          type="button"
          aria-pressed={selected === value}
          onClick={() => onSelect(value)}
          className={`rounded-md px-3 py-1.5 text-sm ${
            selected === value
              ? 'bg-slate-700 text-slate-100'
              : 'text-slate-400 hover:bg-slate-800'
          }`}
        >
          {value === 'all' ? 'Tudo' : LABELS[value]}
        </button>
      ))}
    </div>
  )
}
