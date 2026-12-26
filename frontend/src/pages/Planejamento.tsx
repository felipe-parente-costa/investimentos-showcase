import { useEffect, useState } from 'react'
import DcaSection from '../components/DcaSection'
import FrontierSection from '../components/FrontierSection'
import ProjectionSection from '../components/ProjectionSection'
import Tabs from '../components/Tabs'
import TargetAllocation from '../components/TargetAllocation'
import { useTab } from '../lib/address'
import { WEB_COPY } from '../lib/webCopy'

const TABS = [
  { value: 'metas', label: 'Metas e aporte' },
  { value: 'projecao', label: 'Projeção' },
] as const

const INTRO: Record<(typeof TABS)[number]['value'], string> = {
  metas:
    'Onde o patrimônio está, contra as metas que você definir por segmento, e para onde levar o próximo aporte.',
  projecao:
    'Simulações a partir do seu histórico. Mostram o que decorre das premissas, não o que vai acontecer.',
}

export default function Planejamento() {
  const [tab, setTab] = useTab(WEB_COPY ? TABS.slice(0, 1) : TABS)
  return (
    <main className="mx-auto max-w-6xl space-y-6 p-4 sm:p-6">
      <div>
        <h2 className="font-display text-xl font-semibold">Planejamento</h2>
        {/* As simulações são contas do servidor: não vão na cópia da web. */}
        {!WEB_COPY && (
          <div className="mt-3">
            <Tabs tabs={TABS} selected={tab} onSelect={setTab} />
          </div>
        )}
        <p className="mt-3 text-sm text-slate-400">{INTRO[tab]}</p>
      </div>
      {tab === 'metas' ? <TargetAllocation /> : <Projection />}
    </main>
  )
}

// As três contas são pesadas (até 3 s cada) e independentes: a de cima vem
// primeiro, as outras duas começam depois dela.
function Projection() {
  const [rest, setRest] = useState(false)
  useEffect(() => {
    const timer = setTimeout(() => setRest(true), 4000)
    return () => clearTimeout(timer)
  }, [])
  return (
    <div className="space-y-6">
      <ProjectionSection onReady={() => setRest(true)} />
      {rest && <DcaSection />}
      {rest && <FrontierSection />}
    </div>
  )
}
