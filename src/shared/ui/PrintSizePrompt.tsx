import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { getPreferredPaperSize, setPreferredPaperSize, type PaperSize } from '@/shared/lib/pdfShare'

/* ─────────────────────────────────────────────────────────────────────────── */
/*  Inline prompt shown after clicking any print / PDF button.               */
/*  Returns the chosen paper size via a Promise so callers can await it.     */
/* ─────────────────────────────────────────────────────────────────────────── */

interface PrintSizePromptProps {
  open: boolean
  onSelect: (size: PaperSize) => void
  onCancel: () => void
}

export function PrintSizePrompt({ open, onSelect, onCancel }: PrintSizePromptProps) {
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        onCancel()
      }
    }
    document.addEventListener('keydown', onKey, true)
    return () => document.removeEventListener('keydown', onKey, true)
  }, [open, onCancel])

  if (!open) return null

  const preferred = getPreferredPaperSize()

  const handleSelect = (size: PaperSize) => {
    setPreferredPaperSize(size)
    onSelect(size)
  }

  return (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-900/60 backdrop-blur-sm animate-fade-in"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onCancel()
      }}
    >
      <div
        className="bg-white border border-slate-200/80 shadow-modal rounded-2xl w-[90vw] max-w-sm overflow-hidden animate-scale-in"
        role="dialog"
        aria-modal="true"
        aria-label="اختيار حجم الورق"
        dir={typeof document !== 'undefined' ? document.documentElement.dir || 'rtl' : 'rtl'}
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-3 border-b border-slate-200/80 bg-slate-50/95 px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <div className="grid h-9 w-9 place-items-center rounded-xl bg-[#1a4971]/10 text-[#1a4971]">
              <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M17 17h2a2 2 0 002-2v-4a2 2 0 00-2-2H5a2 2 0 00-2 2v4a2 2 0 002 2h2m2 4h6a2 2 0 002-2v-4a2 2 0 00-2-2H9a2 2 0 00-2 2v4a2 2 0 002 2zm8-12V5a2 2 0 00-2-2H9a2 2 0 00-2 2v4h10z" />
              </svg>
            </div>
            <h2 className="text-base font-extrabold text-slate-900">اختر حجم الورق</h2>
          </div>
          <button
            type="button"
            onClick={onCancel}
            className="h-8 w-8 shrink-0 rounded-lg flex items-center justify-center text-slate-400 hover:text-slate-700 hover:bg-slate-200/60 transition-colors"
            aria-label="إلغاء"
          >
            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>

        {/* Body */}
        <div className="px-5 py-5 space-y-3">
          <p className="text-xs font-semibold text-slate-500 text-center">
            حدد حجم الورق المطلوب للطباعة أو تصدير PDF
          </p>
          <div className="grid grid-cols-2 gap-3">
            {(['a5', 'a4'] as const).map((size) => (
              <button
                key={size}
                type="button"
                onClick={() => handleSelect(size)}
                className={`group relative flex flex-col items-center gap-2 rounded-xl border-2 p-4 transition-all focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--primary)]/40 ${
                  preferred === size
                    ? 'border-[#1a4971] bg-[#1a4971]/5 shadow-sm'
                    : 'border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50'
                }`}
              >
                {/* Paper icon scaled to show relative size */}
                <div
                  className={`flex items-center justify-center rounded-lg border-2 border-dashed transition-colors ${
                    preferred === size
                      ? 'border-[#1a4971]/40 text-[#1a4971]'
                      : 'border-slate-300 text-slate-400 group-hover:border-slate-400'
                  } ${size === 'a4' ? 'w-12 h-16' : 'w-10 h-14'}`}
                >
                  <span className="text-[10px] font-extrabold uppercase">{size}</span>
                </div>
                <span
                  className={`text-sm font-extrabold uppercase ${
                    preferred === size ? 'text-[#1a4971]' : 'text-slate-700'
                  }`}
                >
                  {size}
                </span>
                <span className="text-[10px] font-semibold text-slate-400">
                  {size === 'a4' ? '210 × 297 ملم' : '148 × 210 ملم'}
                </span>
                {preferred === size && (
                  <span className="absolute top-2 end-2 h-5 w-5 rounded-full bg-[#1a4971] text-white grid place-items-center">
                    <svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="3" d="M5 13l4 4L19 7" />
                    </svg>
                  </span>
                )}
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  )
}

/* ─────────────────────────────────────────────────────────────────────────── */
/*  usePrintPrompt() — returns [ renderPrompt, promptForSize ]               */
/*  promptForSize() opens the dialog and resolves with the chosen PaperSize. */
/* ─────────────────────────────────────────────────────────────────────────── */

type PromptResolver = (size: PaperSize) => void

// oxlint-disable-next-line react/only-export-components -- dialog and its hook are intentionally co-located
export function usePrintPrompt(): [ReactNode, () => Promise<PaperSize | null>] {
  const [open, setOpen] = useState(false)
  const resolverRef = useRef<PromptResolver | null>(null)
  const rejectRef = useRef<(() => void) | null>(null)

  const handleSelect = useCallback((size: PaperSize) => {
    setOpen(false)
    resolverRef.current?.(size)
    resolverRef.current = null
    rejectRef.current = null
  }, [])

  const handleCancel = useCallback(() => {
    setOpen(false)
    rejectRef.current?.()
    resolverRef.current = null
    rejectRef.current = null
  }, [])

  const promptForSize = useCallback((): Promise<PaperSize | null> => {
    return new Promise<PaperSize | null>((resolve) => {
      resolverRef.current = (size) => resolve(size)
      rejectRef.current = () => resolve(null)
      setOpen(true)
    })
  }, [])

  const element = <PrintSizePrompt open={open} onSelect={handleSelect} onCancel={handleCancel} />

  return [element, promptForSize]
}
