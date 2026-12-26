import { COLUMN_SETS, setColumnSet, useColumnSet } from '../lib/columnSets'

// `income` falso esconde "Renda" onde ela não se aplica (Renda Fixa, Cripto).
export default function ColumnSetPicker({ income = true }: { income?: boolean }) {
  const chosen = useColumnSet()
  const selected = !income && chosen === 'renda' ? 'resumo' : chosen
  return (
    <div role="group" aria-label="Colunas da lista" className="flex flex-wrap gap-1">
      {COLUMN_SETS.filter((set) => income || set.value !== 'renda').map((set) => (
        <button
          key={set.value}
          type="button"
          title={set.title}
          aria-pressed={selected === set.value}
          onClick={() => setColumnSet(set.value)}
          className={`rounded-md px-2 py-1 text-xs ${
            selected === set.value
              ? 'bg-slate-700 text-slate-100'
              : 'text-slate-400 hover:bg-slate-800'
          }`}
        >
          {set.label}
        </button>
      ))}
    </div>
  )
}
