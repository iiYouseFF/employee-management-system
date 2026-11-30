import { useMemo, useRef } from 'react'

const isVisible = (element: Element) => element.getClientRects().length > 0

/** Finds the visible table (or mobile card list) that belongs to this pagination block. */
function findTableView(root: HTMLElement): HTMLElement | null {
  let node: HTMLElement | null = root
  while (node) {
    let sibling: Element | null = node.previousElementSibling
    while (sibling) {
      if (isVisible(sibling)) {
        const table = Array.from(sibling.querySelectorAll('table')).find(isVisible)
        return (table ?? sibling) as HTMLElement
      }
      sibling = sibling.previousElementSibling
    }
    node = node.parentElement
  }
  return null
}

/** Height of the app's sticky header, so the table top is not hidden underneath it. */
function getStickyHeaderHeight(): number {
  let height = 0
  document.querySelectorAll<HTMLElement>('header, [class*="sticky"]').forEach((element) => {
    const style = getComputedStyle(element)
    if (style.position !== 'sticky' && style.position !== 'fixed') return
    if (parseFloat(style.top || '0') !== 0) return
    const rect = element.getBoundingClientRect()
    if (rect.top <= 1 && rect.height > 0) height = Math.max(height, rect.height)
  })
  return height
}

interface PaginationProps {
  currentPage: number
  totalPages: number
  totalItems: number
  pageSize: number
  onPageChange: (page: number) => void
  onPageSizeChange?: (pageSize: number) => void
  pageSizeOptions?: number[]
}

export default function Pagination({
  currentPage,
  totalPages,
  totalItems,
  pageSize,
  onPageChange,
  onPageSizeChange,
  pageSizeOptions = [10, 15, 25, 50],
}: PaginationProps) {
  const rootRef = useRef<HTMLDivElement>(null)
  const pages = useMemo(() => {
    const list: (number | string)[] = []
    if (totalPages <= 7) {
      for (let i = 1; i <= totalPages; i++) list.push(i)
    } else {
      list.push(1)
      if (currentPage > 3) list.push('...')
      const start = Math.max(2, currentPage - 1)
      const end = Math.min(totalPages - 1, currentPage + 1)
      for (let i = start; i <= end; i++) list.push(i)
      if (currentPage < totalPages - 2) list.push('...')
      list.push(totalPages)
    }
    return list
  }, [currentPage, totalPages])

  if (totalItems === 0) return null

  const goToPage = (page: number) => {
    onPageChange(page)
    const prefersReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const behavior = prefersReducedMotion ? 'auto' : 'smooth'
    const target = rootRef.current ? findTableView(rootRef.current) : null
    if (!target) {
      window.scrollTo({ top: 0, behavior })
      return
    }
    const top = target.getBoundingClientRect().top + window.scrollY - getStickyHeaderHeight() - 8
    window.scrollTo({ top: Math.max(0, top), behavior })
  }

  const startItem = (currentPage - 1) * pageSize + 1
  const endItem = Math.min(currentPage * pageSize, totalItems)

  return (
    <div
      ref={rootRef}
      className="flex flex-col sm:flex-row items-center justify-between gap-3 py-3 px-2 border-t border-slate-200 text-xs text-slate-600 select-none"
      dir="rtl"
    >
      {/* Items count & page size selector */}
      <div className="flex items-center gap-2 font-semibold">
        <span>
          عرض <span className="font-extrabold font-num text-slate-900">{startItem}</span> - <span className="font-extrabold font-num text-slate-900">{endItem}</span> من إجمالي{' '}
          <span className="font-extrabold font-num text-primary-900">{totalItems}</span>
        </span>
        {onPageSizeChange && (
          <div className="flex items-center gap-1.5 ms-2">
            <span className="text-slate-500">لكل صفحة:</span>
            <select
              aria-label="عدد العناصر لكل صفحة"
              value={pageSize}
              onChange={(e) => {
                onPageSizeChange(Number(e.target.value))
                goToPage(1)
              }}
              className="py-1 px-2 border border-slate-300 rounded-lg bg-white text-xs font-num font-bold text-slate-900 focus:outline-none focus:border-primary-500"
            >
              {pageSizeOptions.map((opt) => (
                <option key={opt} value={opt}>
                  {opt}
                </option>
              ))}
            </select>
          </div>
        )}
      </div>

      {/* Page navigation buttons */}
      {totalPages > 1 && (
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => goToPage(currentPage - 1)}
            disabled={currentPage <= 1}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed font-bold text-xs text-slate-700 transition-colors"
            title="الصفحة السابقة"
          >
            <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.5" d="M9 5l7 7-7 7" /></svg>
            <span>السابق</span>
          </button>

          <div className="flex items-center gap-1">
            {pages.map((p, idx) => {
              if (p === '...') {
                return (
                  <span key={`dots-${idx}`} className="px-2 py-1 text-slate-400 font-num">
                    ...
                  </span>
                )
              }
              const pageNum = Number(p)
              const isActive = pageNum === currentPage
              return (
                <button
                  key={`page-${pageNum}`}
                  type="button"
                  aria-current={isActive ? 'page' : undefined}
                  onClick={() => goToPage(pageNum)}
                  className={`min-w-[32px] h-8 px-2 rounded-lg text-xs font-extrabold font-num transition-colors ${
                    isActive
                      ? 'bg-primary-700 text-white shadow-sm'
                      : 'border border-slate-200 bg-white hover:bg-slate-50 text-slate-800'
                  }`}
                >
                  {pageNum}
                </button>
              )
            })}
          </div>

          <button
            type="button"
            onClick={() => goToPage(currentPage + 1)}
            disabled={currentPage >= totalPages}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed font-bold text-xs text-slate-700 transition-colors"
            title="الصفحة التالية"
          >
            <span>التالي</span>
            <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.5" d="M15 19l-7-7 7-7" /></svg>
          </button>
        </div>
      )}
    </div>
  )
}
