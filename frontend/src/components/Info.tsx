import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { GLOSSARY, type Term, type TermKey } from '../lib/glossary'

const WIDTH = 320
const MARGIN = 12

// Botão "i" ao lado de um indicador: abre a explicação com clique, toque ou
// teclado e fecha com Esc, clique fora ou ao rolar. O painel vai para o
// body para não ser cortado por tabela com rolagem.
export default function Info({ term }: { term: TermKey }) {
  const entry: Term = GLOSSARY[term]
  const [open, setOpen] = useState(false)
  const [place, setPlace] = useState<{ left: number; top: number; width: number } | null>(null)
  const button = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const id = useId()
  const close = useCallback(() => {
    setOpen(false)
    setPlace(null)
  }, [])

  useLayoutEffect(() => {
    if (!open || !button.current || !panel.current) return
    const anchor = button.current.getBoundingClientRect()
    const height = panel.current.offsetHeight
    const width = Math.min(WIDTH, window.innerWidth - 2 * MARGIN)
    const left = Math.min(
      Math.max(MARGIN, anchor.left + anchor.width / 2 - width / 2),
      window.innerWidth - width - MARGIN,
    )
    const below = anchor.bottom + 8
    const fits = below + height + MARGIN <= window.innerHeight
    setPlace({ left, top: fits ? below : Math.max(MARGIN, anchor.top - height - 8), width })
  }, [open])

  useEffect(() => {
    if (!open) return
    function onPointer(event: PointerEvent) {
      const target = event.target as Node
      if (!panel.current?.contains(target) && !button.current?.contains(target)) close()
    }
    function onKey(event: KeyboardEvent) {
      if (event.key !== 'Escape') return
      close()
      button.current?.focus()
    }
    document.addEventListener('pointerdown', onPointer)
    document.addEventListener('keydown', onKey)
    window.addEventListener('scroll', close, { passive: true })
    window.addEventListener('resize', close)
    return () => {
      document.removeEventListener('pointerdown', onPointer)
      document.removeEventListener('keydown', onKey)
      window.removeEventListener('scroll', close)
      window.removeEventListener('resize', close)
    }
  }, [open, close])

  const lines: [string, string | undefined][] = [
    ['Período', entry.period],
    ['Conta', entry.formula],
    ['Fonte', entry.source],
  ]

  return (
    <>
      <button
        ref={button}
        type="button"
        aria-label={`O que é ${entry.title}`}
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => (open ? close() : setOpen(true))}
        className={`relative ml-1.5 inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full border align-[1px] font-sans text-xs leading-none font-semibold normal-case before:absolute before:-inset-2 before:content-[''] ${
          open
            ? 'border-sky-500 text-sky-400'
            : 'border-slate-600 text-slate-500 hover:border-slate-400 hover:text-slate-300'
        }`}
      >
        i
      </button>
      {open &&
        createPortal(
          <div
            ref={panel}
            id={id}
            role="dialog"
            aria-label={entry.title}
            style={{
              left: place?.left ?? 0,
              top: place?.top ?? 0,
              width: place?.width ?? WIDTH,
              visibility: place ? 'visible' : 'hidden',
            }}
            className="fixed z-50 max-w-[calc(100vw-24px)] rounded-xl border border-slate-700 bg-slate-900 p-4 text-left text-sm text-slate-200 shadow-xl"
          >
            <p className="font-semibold text-slate-100">{entry.title}</p>
            <p className="mt-1.5">{entry.what}</p>
            {lines.some(([, text]) => text) && (
              <dl className="mt-3 space-y-1.5 border-t border-slate-800 pt-3 text-xs">
                {lines.map(
                  ([label, text]) =>
                    text && (
                      <div key={label} className="grid grid-cols-[3.5rem_1fr] gap-2">
                        <dt className="text-slate-500">{label}</dt>
                        <dd className="text-slate-300">{text}</dd>
                      </div>
                    ),
                )}
              </dl>
            )}
          </div>,
          document.body,
        )}
    </>
  )
}
