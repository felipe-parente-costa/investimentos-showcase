import { useState } from 'react'
import { PERIOD_OPTIONS, isCustomPeriod, type Period } from '../lib/periods'
import { FROZEN } from '../lib/webCopy'

interface Props {
  value: Period
  onChange: (next: Period) => void
}

const chip = (on: boolean) =>
  `rounded-md px-2 py-1 text-xs ${
    on ? 'bg-slate-700 text-slate-100' : 'text-slate-400 hover:bg-slate-800'
  }`

// O único seletor de período da tela: tudo que depende de janela obedece a
// ele. "Desde…" abre a escolha de um dia qualquer.
export default function PeriodPicker({ value, onChange }: Props) {
  const custom = isCustomPeriod(value)
  const [choosing, setChoosing] = useState(false)
  const today = new Intl.DateTimeFormat('en-CA').format(new Date())

  return (
    <div role="group" aria-label="Período" className="flex flex-wrap items-center gap-1">
      {PERIOD_OPTIONS.map((option) => (
        <button
          key={option.value}
          type="button"
          title={option.title}
          aria-pressed={value === option.value}
          onClick={() => {
            setChoosing(false)
            onChange(option.value)
          }}
          className={chip(value === option.value)}
        >
          {option.label}
        </button>
      ))}
      {/* Sem servidor há só as janelas prontas. */}
      {FROZEN ? null : custom || choosing ? (
        <label className={`flex items-center gap-1.5 ${chip(custom)}`}>
          desde
          <input
            type="date"
            aria-label="Desde o dia"
            defaultValue={custom ? value : ''}
            max={today}
            onChange={(event) => {
              const next = event.target.value
              // Enquanto o ano é digitado o campo passa por 0002, 0020…
              if (isCustomPeriod(next) && next >= '2000-01-01' && next < today) onChange(next)
            }}
            className="rounded border border-slate-700 bg-slate-950 px-1.5 py-0.5 text-xs text-slate-200 focus:border-sky-600 focus:outline-none"
          />
        </label>
      ) : (
        <button
          type="button"
          title="Escolher o dia de início"
          onClick={() => setChoosing(true)}
          className={chip(false)}
        >
          Desde…
        </button>
      )}
    </div>
  )
}
