interface Props<T extends string> {
  tabs: readonly { value: T; label: string }[]
  selected: T
  onSelect: (value: T) => void
}

// As abas de uma tela, logo abaixo do título.
export default function Tabs<T extends string>({ tabs, selected, onSelect }: Props<T>) {
  return (
    <div role="tablist" className="flex gap-x-1 border-b border-slate-800">
      {tabs.map(({ value, label }) => (
        <button
          key={value}
          type="button"
          role="tab"
          aria-selected={selected === value}
          onClick={() => onSelect(value)}
          className={`-mb-px border-b-2 px-3 py-2 text-sm transition-colors ${
            selected === value
              ? 'border-sky-500 text-slate-100'
              : 'border-transparent text-slate-400 hover:text-slate-200'
          }`}
        >
          {label}
        </button>
      ))}
    </div>
  )
}
