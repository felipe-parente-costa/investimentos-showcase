import type { ReactNode } from 'react'

const MONTHS = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez']

export interface MonthCell {
  text: string
  background?: string
}

export interface YearRow {
  year: number
  partial?: boolean
  months: (MonthCell | null)[]
  // Colunas depois dos meses, na ordem de `heads`; a primeira é a do ano.
  extras: ReactNode[]
}

function YearLabel({ row }: { row: YearRow }) {
  return (
    <>
      {row.year}
      {row.partial && <span className="ml-0.5 text-xs text-slate-500">*</span>}
    </>
  )
}

// Um cabeçalho só para todos os anos. Na janela larga, anos nas linhas e
// meses nas colunas; na estreita a grade vira de lado, com os anos no topo.
export default function MonthGrid({ rows, heads }: { rows: YearRow[]; heads: string[] }) {
  return (
    <>
      <div className="mt-3 hidden overflow-x-auto px-3 lg:block">
        <table className="w-full border-separate border-spacing-0.5 text-sm tabular-nums">
          <thead>
            <tr className="text-xs text-slate-400">
              <th className="px-2 py-1 text-left font-normal">Ano</th>
              {MONTHS.map((month) => (
                <th key={month} className="px-1 py-1 text-center font-normal">
                  {month}
                </th>
              ))}
              {heads.map((head, index) => (
                <th
                  key={head}
                  className={`px-2 py-1 text-right ${index === 0 ? 'font-semibold text-slate-300' : 'font-normal'}`}
                >
                  {head}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.year}>
                <th scope="row" className="px-2 py-1.5 text-left font-medium">
                  <YearLabel row={row} />
                </th>
                {row.months.map((cell, index) => (
                  <td
                    key={index}
                    className="min-w-15 whitespace-nowrap rounded-sm px-1 py-1.5 text-center"
                    style={{ background: cell?.background }}
                  >
                    {cell?.text}
                  </td>
                ))}
                {row.extras.map((extra, index) => (
                  <td
                    key={index}
                    className={`whitespace-nowrap px-2 py-1.5 text-right ${index === 0 ? 'font-semibold' : 'text-slate-400'}`}
                  >
                    {extra}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="mt-3 overflow-x-auto px-3 lg:hidden">
        <table className="w-full border-separate border-spacing-0.5 text-xs tabular-nums">
          <thead>
            <tr>
              <th />
              {rows.map((row) => (
                <th key={row.year} className="py-1 text-center font-medium">
                  <YearLabel row={row} />
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {MONTHS.map((month, index) => (
              <tr key={month}>
                <th scope="row" className="px-1 py-1 text-left font-normal text-slate-400">
                  {month}
                </th>
                {rows.map((row) => (
                  <td
                    key={row.year}
                    className="whitespace-nowrap rounded-sm py-1 text-center"
                    style={{ background: row.months[index]?.background }}
                  >
                    {row.months[index]?.text}
                  </td>
                ))}
              </tr>
            ))}
            {heads.map((head, index) => (
              <tr key={head} className={index === 0 ? 'font-semibold' : 'text-slate-400'}>
                <th
                  scope="row"
                  className={`px-1 py-1 text-left ${index === 0 ? 'font-semibold' : 'font-normal'}`}
                >
                  {head}
                </th>
                {rows.map((row) => (
                  <td key={row.year} className="whitespace-nowrap py-1 text-center">
                    {row.extras[index]}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  )
}
