// O motor repete aqui os avisos do livro (venda antes do extrato, papel sem
// cotação), que já aparecem na Visão geral. Só o que é desta conta interessa.
const LEDGER = /clamped|valorado a custo/

export default function PlanningNotes({ warnings }: { warnings: string[] }) {
  const own = warnings.filter((warning) => !LEDGER.test(warning))
  if (own.length === 0) return null
  return (
    <div className="mt-4 rounded-lg border border-amber-900/60 bg-notice px-3 py-2 text-xs text-amber-300">
      {own.map((warning) => (
        <p key={warning}>{warning}</p>
      ))}
    </div>
  )
}
