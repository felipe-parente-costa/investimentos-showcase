import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useAlerts } from '../lib/alerts'
import { NAV_GROUPS, NAV_ITEMS, type Page } from '../lib/navigation'
import { setValuesHidden, useValuesHidden } from '../lib/privacy'
import type { Theme } from '../lib/theme'
import SearchDialog from './SearchDialog'

interface Props {
  page: Page | 'ativo'
  theme: Theme
  onTheme: (theme: Theme) => void
}

function Icon({ children }: { children: ReactNode }) {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {children}
    </svg>
  )
}

const BUTTON = 'rounded-lg border p-2 transition-colors'
const IDLE = 'border-slate-700 text-slate-400 hover:text-slate-200'

function isTyping(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLElement &&
    (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName))
  )
}

export default function Header({ page, theme, onTheme }: Props) {
  const [searching, setSearching] = useState(false)
  const [menu, setMenu] = useState(false)
  const hidden = useValuesHidden()
  const unread = useAlerts()?.unread ?? 0
  const header = useRef<HTMLElement>(null)

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      const shortcut = (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k'
      const slash =
        event.key === '/' && !event.ctrlKey && !event.metaKey && !event.altKey && !isTyping(event.target)
      if (!shortcut && !slash) return
      event.preventDefault()
      setMenu(false)
      setSearching(true)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  useEffect(() => {
    if (!menu) return
    function onPointer(event: PointerEvent) {
      if (!header.current?.contains(event.target as Node)) setMenu(false)
    }
    function onKey(event: KeyboardEvent) {
      if (event.key === 'Escape') setMenu(false)
    }
    document.addEventListener('pointerdown', onPointer)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', onPointer)
      document.removeEventListener('keydown', onKey)
    }
  }, [menu])

  const here = NAV_ITEMS.find((item) => item.value === page)?.label
  const themeLabel = theme === 'dark' ? 'Usar tema claro' : 'Usar tema escuro'
  const eyeLabel = hidden ? 'Mostrar valores' : 'Ocultar valores'

  function link(value: Page, label: string, className: string) {
    const current = page === value
    return (
      <a
        key={value}
        href={`#/${value}`}
        aria-current={current ? 'page' : undefined}
        onClick={() => setMenu(false)}
        className={`${className} ${
          current
            ? 'border-sky-500 text-slate-100'
            : 'border-transparent text-slate-400 hover:text-slate-200'
        }`}
      >
        {label}
        {value === 'alertas' && unread > 0 && (
          <span className="ml-1.5 rounded-full bg-sky-600 px-1.5 text-xs font-semibold text-inkbrass">
            {unread}
            <span className="sr-only"> não vistos</span>
          </span>
        )}
      </a>
    )
  }

  return (
    <header
      ref={header}
      className="relative flex flex-wrap items-center gap-x-8 border-b border-slate-800 px-4 pt-3 sm:px-6"
    >
      <a
        href="#/dashboard"
        className="flex items-center gap-2.5 pb-3 font-display text-xl font-semibold"
      >
        {/* Marca "Ledger": camadas em base estável + ponto-patrimônio
            (mesmo desenho do favicon.svg, sem o tile). */}
        <svg width="22" height="22" viewBox="0 0 44 44" aria-hidden="true" className="shrink-0">
          <rect x="8" y="30" width="28" height="5" rx="2.5" fill="var(--color-sky-500)" />
          <rect x="12" y="21" width="20" height="5" rx="2.5" fill="var(--color-sky-500)" opacity=".78" />
          <rect x="16" y="12" width="12" height="5" rx="2.5" fill="var(--color-sky-500)" opacity=".55" />
          <circle cx="22" cy="7" r="2.6" fill="var(--color-slate-100)" />
        </svg>
        Lastro
      </a>

      {/* Largo: grupos com nome. Entre 1280 e 1600 px o menu desce para uma
          linha só dele; abaixo disso vira o botão Menu. */}
      <nav
        aria-label="Telas"
        className="order-last hidden w-full items-end gap-x-6 xl:flex min-[1600px]:order-none min-[1600px]:w-auto"
      >
        {NAV_GROUPS.map((group) => (
          <div key={group.caption ?? 'geral'}>
            {group.caption && (
              <p className="px-2 text-xs leading-4 text-slate-500">{group.caption}</p>
            )}
            <div className="flex">
              {group.items.map((item) =>
                link(item.value, item.label, 'border-b-2 px-2 pb-2 pt-1 text-sm transition-colors'),
              )}
            </div>
          </div>
        ))}
      </nav>

      <div className="ml-auto flex items-center gap-2 pb-3">
        <button
          type="button"
          onClick={() => setSearching(true)}
          aria-label="Buscar ativo ou tela"
          aria-keyshortcuts="Control+K /"
          className={`flex items-center gap-2 text-sm ${BUTTON} ${IDLE}`}
        >
          <Icon>
            <circle cx="11" cy="11" r="7" />
            <path d="m20 20-3.8-3.8" />
          </Icon>
          <span className="hidden leading-4 sm:inline">Buscar</span>
          <kbd className="hidden font-sans text-xs leading-4 text-slate-500 sm:inline">Ctrl K</kbd>
        </button>
        <button
          type="button"
          onClick={() => setValuesHidden(!hidden)}
          aria-pressed={hidden}
          aria-label={eyeLabel}
          title={hidden ? eyeLabel : `${eyeLabel} (percentuais continuam visíveis)`}
          className={`${BUTTON} ${hidden ? 'border-sky-600 bg-sky-900/40 text-sky-300' : IDLE}`}
        >
          <Icon>
            {hidden ? (
              <>
                <path d="M10.7 5.1A9.8 9.8 0 0 1 12 5c6.5 0 10 7 10 7a17.6 17.6 0 0 1-2.2 3.2" />
                <path d="M6.6 6.6C3.8 8.4 2 12 2 12s3.5 7 10 7a9.7 9.7 0 0 0 5.4-1.6" />
                <path d="M9.9 9.9a3 3 0 0 0 4.2 4.2" />
                <path d="m2 2 20 20" />
              </>
            ) : (
              <>
                <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z" />
                <circle cx="12" cy="12" r="3" />
              </>
            )}
          </Icon>
        </button>
        <button
          type="button"
          onClick={() => onTheme(theme === 'dark' ? 'light' : 'dark')}
          aria-label={themeLabel}
          title={themeLabel}
          className={`${BUTTON} ${IDLE}`}
        >
          <Icon>
            {theme === 'dark' ? (
              <>
                <circle cx="12" cy="12" r="4" />
                <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
              </>
            ) : (
              <path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8Z" />
            )}
          </Icon>
        </button>
        <button
          type="button"
          onClick={() => setMenu((value) => !value)}
          aria-expanded={menu}
          aria-controls="menu-telas"
          className={`relative text-sm leading-4 xl:hidden ${BUTTON} ${menu ? 'border-sky-600 text-slate-100' : IDLE}`}
        >
          Menu
          {unread > 0 && (
            <span
              aria-label={`${unread} alertas não vistos`}
              className="absolute -right-1 -top-1 h-2.5 w-2.5 rounded-full bg-sky-500"
            />
          )}
        </button>
      </div>

      {menu && (
        <nav
          id="menu-telas"
          aria-label="Telas"
          className="absolute inset-x-0 top-full z-30 grid grid-cols-2 gap-x-6 gap-y-4 border-b border-slate-700 bg-slate-900 px-4 py-4 shadow-xl sm:grid-cols-4 sm:px-6 xl:hidden"
        >
          {NAV_GROUPS.map((group) => (
            <div key={group.caption ?? 'geral'}>
              <p className="px-2 pb-1 text-xs text-slate-500">{group.caption ?? 'Início'}</p>
              {group.items.map((item) =>
                link(item.value, item.label, 'block border-l-2 px-2 py-2 text-sm'),
              )}
            </div>
          ))}
        </nav>
      )}
      {here && <span className="sr-only">Tela atual: {here}</span>}

      {searching && <SearchDialog onClose={() => setSearching(false)} />}
    </header>
  )
}
