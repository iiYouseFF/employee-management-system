import html2canvas from 'html2canvas'
import { jsPDF } from 'jspdf'

/**
 * Clean & normalize a phone number for WhatsApp wa.me links.
 */
export function cleanWhatsAppPhone(phone?: string | null): string {
  if (!phone) return ''
  let cleaned = phone.replace(/[^\d+]/g, '')
  if (cleaned.startsWith('+')) {
    cleaned = cleaned.substring(1)
  } else if (cleaned.startsWith('01')) {
    cleaned = '20' + cleaned.substring(1)
  }
  return cleaned
}

/**
 * Open WhatsApp chat with optional message and recipient.
 */
export function openWhatsAppChat(phone: string | null | undefined, message: string): void {
  const cleanPhone = cleanWhatsAppPhone(phone)
  const encodedMsg = encodeURIComponent(message)
  const url = cleanPhone
    ? `https://wa.me/${cleanPhone}?text=${encodedMsg}`
    : `https://wa.me/?text=${encodedMsg}`
  window.open(url, '_blank')
}

/** Paper sizes supported by the PDF and browser-print pipelines. */
export type PaperSize = 'a4' | 'a5'

type PrintDirection = 'rtl' | 'ltr'

export const PAPER_SIZE_STORAGE_KEY = 'ems.print-paper-size'

/** Reads the user's paper-size choice; A5 stays the default for new users. */
export function getPreferredPaperSize(): PaperSize {
  try {
    const stored = localStorage.getItem(PAPER_SIZE_STORAGE_KEY)
    if (stored === 'a4' || stored === 'a5') return stored
  } catch {
    // Storage can be unavailable (private mode / disabled cookies).
  }
  return 'a5'
}

/** Persists the paper-size choice for every print and PDF export. */
export function setPreferredPaperSize(size: PaperSize): void {
  try {
    localStorage.setItem(PAPER_SIZE_STORAGE_KEY, size)
  } catch {
    // Printing still works with the in-memory selection.
  }
}

function resolvePaperSize(explicit?: PaperSize): PaperSize {
  return explicit ?? getPreferredPaperSize()
}

/**
 * A4 only needs wider geometry for PDF export. Font sizes and padding are kept
 * from the compact shared template so both paper sizes fit the same dense rows.
 */
const A4_OVERRIDE_CSS = `
  .pdf-root { width: 794px !important; }
  .pdf-meta-grid { min-width: 220px !important; }
  .analytics-table { table-layout: auto !important; }
  .overdue-table { table-layout: auto !important; }
`

/** In-browser printing has page margins, so the fixed canvas width must become fluid. */
const FLUID_PRINT_CSS = `
  .pdf-root { width: auto !important; max-width: 100% !important; padding: 0 !important; }
  .pdf-table-wrap { overflow: visible !important; }
`
const A5_PRINT_CSS = FLUID_PRINT_CSS
const A4_PRINT_CSS = `${A4_OVERRIDE_CSS}
  ${FLUID_PRINT_CSS}
`

/** Print-only page break used when concatenating one document per sheet. */
export const PRINT_PAGE_BREAK_CSS = `
  @media print {
    .pdf-print-page { break-after: page; page-break-after: always; }
    .pdf-print-page:last-of-type { break-after: auto; page-break-after: auto; }
  }
`

/** Physical page geometry shared by the print and PDF pipelines. */
const PAPER_MM: Record<PaperSize, { width: number; height: number; margin: number }> = {
  a5: { width: 148, height: 210, margin: 8 },
  a4: { width: 210, height: 297, margin: 12 },
}

const PX_PER_MM = 96 / 25.4
const PDF_SCALE = 2

/** Escapes a title used inside the isolated document's <title> element. */
function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

/**
 * Builds the isolated document used by both browser printing and PDF export.
 * Sharing this builder is what keeps the two outputs visually identical:
 * same font weights, same fluid width, same page size and margins.
 */
function buildPrintableDocumentHtml(
  htmlContent: string,
  title: string,
  dir: PrintDirection,
  size: PaperSize,
  extraCss = ''
): string {
  const page = PAPER_MM[size]
  const contentRule = size === 'a5' ? A5_PRINT_CSS : A4_PRINT_CSS
  const lang = dir === 'ltr' ? 'en' : 'ar'
  return `<!doctype html>
<html dir="${dir}" lang="${lang}">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${escapeHtml(title)}</title>
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
  <link href="https://fonts.googleapis.com/css2?family=Tajawal:wght@400;500;600;700;800&display=swap" rel="stylesheet" />
  <style>
    @page { size: ${size.toUpperCase()} portrait; margin: ${page.margin}mm; }
    html, body { margin: 0; padding: 0; background: #ffffff; }
    body { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    ${contentRule}
    ${extraCss}
  </style>
</head>
<body>${htmlContent}</body>
</html>`
}

interface PdfBreak {
  /** Canvas-pixel Y offset from the top of the rendered document. */
  y: number
  /** Table whose header must be repeated on a continuation page, if any. */
  table: HTMLTableElement | null
}

interface PdfTableHeader {
  y: number
  height: number
}

/** Collects safe page-break positions and the header band of every table. */
function collectPdfLayout(root: HTMLElement, scale: number): {
  breaks: PdfBreak[]
  headers: Map<HTMLTableElement, PdfTableHeader>
  heightPx: number
} {
  const rootTop = root.getBoundingClientRect().top
  const breaks = new Map<number, PdfBreak>()
  const headers = new Map<HTMLTableElement, PdfTableHeader>()
  const add = (y: number, table: HTMLTableElement | null = null) => {
    const rounded = Math.max(0, Math.round(y * scale))
    if (!breaks.has(rounded)) breaks.set(rounded, { y: rounded, table })
  }
  add(0)

  for (const row of Array.from(root.querySelectorAll('tr'))) {
    const table = row.closest('table') as HTMLTableElement | null
    const rect = row.getBoundingClientRect()
    add(rect.top - rootTop, table)
    add(rect.bottom - rootTop)
  }
  for (const el of Array.from(
    root.querySelectorAll('.pdf-section, .pdf-notes, .pdf-footer, .pdf-entity-banner, .pdf-header')
  )) {
    const rect = el.getBoundingClientRect()
    add(rect.top - rootTop)
    add(rect.bottom - rootTop)
  }
  for (const table of Array.from(root.querySelectorAll('table'))) {
    const head = table.querySelector('thead')
    if (!head) continue
    const rect = head.getBoundingClientRect()
    headers.set(table, {
      y: Math.max(0, Math.round((rect.top - rootTop) * scale)),
      height: Math.max(1, Math.round(rect.height * scale)),
    })
  }

  return {
    breaks: Array.from(breaks.values()).sort((a, b) => a.y - b.y),
    headers,
    heightPx: Math.max(1, Math.round(root.scrollHeight * scale)),
  }
}

function choosePageEnd(
  breaks: PdfBreak[],
  currentY: number,
  targetY: number,
  documentHeight: number
): number {
  const hardEnd = Math.min(documentHeight, targetY)
  if (hardEnd >= documentHeight - 1) return documentHeight
  for (let i = breaks.length - 1; i >= 0; i--) {
    const candidate = breaks[i].y
    if (candidate <= currentY + 12) continue // guarantee forward progress
    if (candidate <= hardEnd - 4) return candidate
  }
  return hardEnd
}

/**
 * Converts an HTML string into a paginated PDF built from the same isolated
 * document as browser printing. Page breaks land on row/section boundaries,
 * table headers repeat on continuation pages, and print margins are preserved.
 */
export async function generatePdfFromHtml(
  htmlContent: string,
  dir: PrintDirection = 'rtl',
  paperSize?: PaperSize
): Promise<Blob> {
  const size = resolvePaperSize(paperSize)
  const page = PAPER_MM[size]
  const contentWidthPx = Math.round((page.width - 2 * page.margin) * PX_PER_MM)
  const contentHeightPx = (page.height - 2 * page.margin) * PX_PER_MM

  const iframe = document.createElement('iframe')
  iframe.setAttribute('aria-hidden', 'true')
  iframe.style.cssText = `position:fixed;left:-9999px;top:0;width:${contentWidthPx}px;height:0;border:0;visibility:hidden;pointer-events:none;`
  document.body.appendChild(iframe)

  const win = iframe.contentWindow
  const doc = iframe.contentDocument ?? win?.document
  if (!win || !doc) {
    iframe.remove()
    throw new Error('تعذر تجهيز مستند PDF.')
  }

  doc.open()
  doc.write(
    buildPrintableDocumentHtml(
      htmlContent,
      'مستند PDF',
      dir,
      size,
      `body { width: ${contentWidthPx}px; }`
    )
  )
  doc.close()

  try {
    await waitForDocumentReady(win)
    const root = (doc.querySelector('.pdf-root') ?? doc.body) as HTMLElement
    const canvas = await html2canvas(root, {
      scale: PDF_SCALE,
      useCORS: true,
      logging: false,
      backgroundColor: '#ffffff',
      windowWidth: contentWidthPx,
      windowHeight: Math.ceil(contentHeightPx + 200),
    })

    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('تعذر رسم مستند PDF.')

    const scale = canvas.width / contentWidthPx
    const { breaks, headers, heightPx } = collectPdfLayout(root, scale)
    const marginPx = Math.round(page.margin * PX_PER_MM * scale)
    const pageWidthPx = Math.round(page.width * PX_PER_MM * scale)
    const pageHeightPx = Math.round(page.height * PX_PER_MM * scale)
    const usableHeightPx = Math.round(contentHeightPx * scale)

    const pdf = new jsPDF('p', 'mm', size)
    let currentY = 0
    let pageIndex = 0

    while (currentY < heightPx - 1) {
      const startBreak = breaks.find((b) => Math.abs(b.y - currentY) <= 1)
      const header = pageIndex > 0 && startBreak?.table ? headers.get(startBreak.table) : undefined
      const headerHeight = header && header.y + header.height <= heightPx ? header.height : 0
      const nextY = choosePageEnd(breaks, currentY, currentY + usableHeightPx - headerHeight, heightPx)
      const sliceHeight = Math.max(1, Math.min(heightPx - currentY, nextY - currentY))

      const pageCanvas = document.createElement('canvas')
      pageCanvas.width = pageWidthPx
      pageCanvas.height = pageHeightPx
      const pageCtx = pageCanvas.getContext('2d')
      if (!pageCtx) break
      pageCtx.fillStyle = '#ffffff'
      pageCtx.fillRect(0, 0, pageWidthPx, pageHeightPx)
      if (header && headerHeight) {
        pageCtx.drawImage(
          canvas,
          0, header.y, canvas.width, headerHeight,
          marginPx, marginPx, canvas.width, headerHeight
        )
      }
      pageCtx.drawImage(
        canvas,
        0, currentY, canvas.width, sliceHeight,
        marginPx, marginPx + headerHeight, canvas.width, sliceHeight
      )

      if (pageIndex > 0) pdf.addPage()
      pdf.addImage(pageCanvas.toDataURL('image/jpeg', 0.95), 'JPEG', 0, 0, page.width, page.height, undefined, 'FAST')

      currentY = nextY
      pageIndex += 1
      if (sliceHeight < 2) break
    }

    return pdf.output('blob')
  } finally {
    iframe.remove()
  }
}

/**
 * Share or trigger WhatsApp sharing for a generated PDF file.
 */
export async function sharePdfBlobViaWhatsApp({
  blob,
  filename,
  recipientPhone,
  message,
}: {
  blob: Blob
  filename: string
  recipientPhone?: string | null
  message: string
}): Promise<{ sharedViaNative: boolean }> {
  const file = new File([blob], filename, { type: 'application/pdf' })

  // 1. Native mobile share sheet
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try {
      await navigator.share({
        files: [file],
        title: filename,
        text: message,
      })
      return { sharedViaNative: true }
    } catch (err: unknown) {
      if (err instanceof Error && err.name === 'AbortError') {
        return { sharedViaNative: false }
      }
      console.warn('Native share failed, using fallback:', err)
    }
  }

  // 2. Desktop fallback: download PDF file and launch WhatsApp chat
  const fileUrl = URL.createObjectURL(blob)
  const downloadLink = document.createElement('a')
  downloadLink.href = fileUrl
  downloadLink.download = filename
  document.body.appendChild(downloadLink)
  downloadLink.click()
  document.body.removeChild(downloadLink)
  setTimeout(() => URL.revokeObjectURL(fileUrl), 5000)

  openWhatsAppChat(recipientPhone, message)

  return { sharedViaNative: false }
}

async function waitForDocumentReady(win: Window): Promise<void> {
  await new Promise<void>((resolve) => {
    let settled = false
    const done = () => {
      if (settled) return
      settled = true
      resolve()
    }
    win.addEventListener('load', done, { once: true })
    setTimeout(done, 800)
  })

  try {
    if (win.document.fonts?.ready) {
      await Promise.race([
        win.document.fonts.ready,
        new Promise((resolve) => setTimeout(resolve, 1800)),
      ])
    }
  } catch {
    // Continue to print even if font readiness check fails.
  }

  await new Promise((resolve) => setTimeout(resolve, 150))
}

/**
 * Print HTML content using the browser print dialog.
 * Uses an isolated print window so on-screen app layout is not affected,
 * and falls back to a hidden iframe if pop-ups are blocked.
 */
export async function printHtml(
  htmlContent: string,
  title = 'تقرير',
  dir: PrintDirection = 'rtl',
  paperSize?: PaperSize
): Promise<boolean> {
  const size = resolvePaperSize(paperSize)
  const html = buildPrintableDocumentHtml(htmlContent, title, dir, size)

  const win = window.open('', '_blank', 'width=1100,height=800')
  if (win) {
    win.document.open()
    win.document.write(html)
    win.document.close()

    await waitForDocumentReady(win)
    win.focus()
    win.onafterprint = () => {
      try { win.close() } catch { /* ignore */ }
    }
    win.print()
    return true
  }

  // Fallback to a hidden iframe when pop-ups are blocked (common after async fetches).
  const iframe = document.createElement('iframe')
  iframe.setAttribute('aria-hidden', 'true')
  iframe.style.cssText = 'position:fixed;width:0;height:0;border:0;visibility:hidden;pointer-events:none;'
  document.body.appendChild(iframe)

  const iframeWin = iframe.contentWindow
  const iframeDoc = iframe.contentDocument ?? iframeWin?.document
  if (!iframeWin || !iframeDoc) {
    iframe.remove()
    return false
  }

  iframeDoc.open()
  iframeDoc.write(html)
  iframeDoc.close()

  await waitForDocumentReady(iframeWin)
  const cleanup = () => {
    setTimeout(() => {
      try { iframe.remove() } catch { /* ignore */ }
    }, 300)
  }
  iframeWin.addEventListener('afterprint', cleanup, { once: true })
  setTimeout(cleanup, 60_000)
  iframeWin.focus()
  iframeWin.print()
  return true
}
