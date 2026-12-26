import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import { openStaticDemo, STATIC_DEMO } from './api/staticDemo.ts'
import { openWebCopy, WEB_COPY } from './lib/webCopy.ts'

const root = createRoot(document.getElementById('root')!)

function start() {
  root.render(
    <StrictMode>
      <App />
    </StrictMode>,
  )
}

if (WEB_COPY) {
  openWebCopy().then(start, () => {
    root.render(<p className="p-6 text-sm">Não foi possível abrir a cópia. Recarregue a página.</p>)
  })
} else if (STATIC_DEMO) {
  void openStaticDemo().catch(() => undefined).then(start)
} else {
  start()
}
