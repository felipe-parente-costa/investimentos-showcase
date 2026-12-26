import { useEffect, useState } from 'react'
import {
  getPortfolio,
  getReturnSummary,
  type PortfolioResponse,
  type ReturnWindow,
} from '../api/client'
import AnnualReports from '../components/AnnualReports'
import ContributionsChart from '../components/ContributionsChart'
import PatrimonyChart from '../components/PatrimonyChart'
import PeriodPicker from '../components/PeriodPicker'
import ResultSources from '../components/ResultSources'
import ReturnBreakdown from '../components/ReturnBreakdown'
import ReturnsChart from '../components/ReturnsChart'
import Tabs from '../components/Tabs'
import { useTab } from '../lib/address'
import { usePeriod } from '../lib/periods'

const TABS = [
  { value: 'periodo', label: 'No período' },
  { value: 'anos', label: 'Ano a ano' },
] as const

// Como a carteira chegou até aqui. O que se mexe com o período fica numa
// aba; o que é sempre por ano, na outra.
export default function Desempenho() {
  const [tab, setTab] = useTab(TABS)
  return (
    <main className="mx-auto max-w-6xl space-y-6 p-4 sm:p-6">
      <div>
        <h2 className="font-display text-xl font-semibold">Desempenho</h2>
        <div className="mt-3">
          <Tabs tabs={TABS} selected={tab} onSelect={setTab} />
        </div>
      </div>
      {tab === 'periodo' ? <ByPeriod /> : <ByYear />}
    </main>
  )
}

function ByPeriod() {
  const [period, setPeriod] = usePeriod()
  return (
    <div className="space-y-4">
      <div className="flex justify-end">
        <PeriodPicker value={period} onChange={setPeriod} />
      </div>
      <PatrimonyChart period={period} />
      <ReturnsChart period={period} />
      <ResultSources period={period} />
      <ContributionsChart period={period} />
    </div>
  )
}

function ByYear() {
  const [portfolio, setPortfolio] = useState<PortfolioResponse | null>(null)
  const [returns, setReturns] = useState<ReturnWindow[]>([])

  // Só a tabela de cima depende destes dois: se falharem, os anos continuam.
  useEffect(() => {
    let cancelled = false
    getPortfolio()
      .then((data) => !cancelled && setPortfolio(data))
      .catch(() => undefined)
    getReturnSummary()
      .then((data) => !cancelled && setReturns(data.windows))
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [])

  return (
    <div className="space-y-4">
      <AnnualReports />
      {portfolio && <ReturnBreakdown portfolio={portfolio} returns={returns} />}
    </div>
  )
}
