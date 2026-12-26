import { useEffect, useState } from 'react'
import { STATIC_DEMO } from './api/staticDemo'
import AlertToasts from './components/AlertToasts'
import DemoNotice from './components/DemoNotice'
import Header from './components/Header'
import QuoteFreshnessLine from './components/QuoteFreshnessLine'
import { goTo, routeFromHash, type Route } from './lib/navigation'
import { useValuesHidden } from './lib/privacy'
import { WEB_COPY } from './lib/webCopy'
import { applyTheme, getStoredTheme, type Theme } from './lib/theme'
import Alertas from './pages/Alertas'
import Ativo from './pages/Ativo'
import Dashboard from './pages/Dashboard'
import Desempenho from './pages/Desempenho'
import Import from './pages/Import'
import Lancamentos from './pages/Lancamentos'
import Mercado from './pages/Mercado'
import Planejamento from './pages/Planejamento'
import Proventos from './pages/Proventos'
import Relatorios from './pages/Relatorios'
import Risco from './pages/Risco'
import Segmento, { type SegmentKey } from './pages/Segmento'

const SEGMENT_PAGES: SegmentKey[] = ['br', 'us', 'crypto', 'rf']

export default function App() {
  // Navegar é trocar o hash; o estado só segue o hashchange (abaixo), então
  // clique, botão voltar e link colado passam todos pelo mesmo caminho.
  const [route, setRoute] = useState<Route>(routeFromHash)
  const page = route.page
  const [theme, setTheme] = useState<Theme>(getStoredTheme)
  // Assinar aqui é o que re-renderiza a árvore inteira ao alternar o olho.
  useValuesHidden()

  useEffect(() => {
    applyTheme(theme)
  }, [theme])

  useEffect(() => {
    const onHashChange = () => {
      setRoute(routeFromHash())
      window.scrollTo(0, 0)
    }
    window.addEventListener('hashchange', onHashChange)
    return () => window.removeEventListener('hashchange', onHashChange)
  }, [])

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      {STATIC_DEMO && <DemoNotice />}
      <Header page={page} theme={theme} onTheme={setTheme} />
      <QuoteFreshnessLine />
      {/* Each page mounts fresh on navigation, so the dashboard refetches
          the portfolio after an import without any extra wiring. */}
      {page === 'dashboard' && <Dashboard />}
      {page === 'ativo' && route.ticker && <Ativo key={route.ticker} ticker={route.ticker} />}
      {SEGMENT_PAGES.includes(page as SegmentKey) && (
        <Segmento key={page} segment={page as SegmentKey} />
      )}
      {page === 'lancamentos' && <Lancamentos />}
      {page === 'risco' && <Risco />}
      {page === 'desempenho' && <Desempenho />}
      {page === 'planejamento' && <Planejamento />}
      {page === 'alertas' && <Alertas />}
      {page === 'proventos' && <Proventos />}
      {page === 'relatorios' && <Relatorios />}
      {page === 'mercado' && <Mercado />}
      {page === 'import' && <Import onGoToDashboard={() => goTo('dashboard')} />}
      {!WEB_COPY && <AlertToasts quiet={page === 'alertas'} />}
    </div>
  )
}
