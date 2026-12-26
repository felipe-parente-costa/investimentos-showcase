interface Props {
  shown: boolean
  hidden: number
  onChange: (shown: boolean) => void
}

// Pernas de empréstimo, transferências de custódia e correções de preço médio
// existem para a conta fechar; não são decisões de compra ou venda.
export default function AdjustmentsToggle({ shown, hidden, onChange }: Props) {
  return (
    <label
      className="flex cursor-pointer items-center gap-2 text-xs text-slate-400"
      title="Empréstimo de ações, transferências entre custódias e correções de quantidade ou preço médio. Eles contam nos cálculos, apareçam ou não aqui."
    >
      <input
        type="checkbox"
        checked={shown}
        onChange={(event) => onChange(event.target.checked)}
        className="h-3.5 w-3.5 accent-sky-500"
      />
      Mostrar ajustes
      {!shown && hidden > 0 && (
        <span className="text-slate-500">
          ({hidden} {hidden === 1 ? 'oculto' : 'ocultos'})
        </span>
      )}
    </label>
  )
}
