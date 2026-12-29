/** Shared classification for marketplace platform vs direct (regular) sales. */

export type PlatformApp = 'cartona' | 'maxab'
export type PlatformFilter = 'all' | PlatformApp
export type InvoiceScope = 'regular' | 'platform'

export const PLATFORM_APPS: readonly PlatformApp[] = ['cartona', 'maxab']

/** `'all'` keeps every marketplace row; a specific app keeps only that app. */
export function platformMatches(value: unknown, filter: PlatformFilter): boolean {
  return filter === 'all' ? isPlatformApp(value) : value === filter
}

export const PLATFORM_LABELS: Record<PlatformApp, string> = {
  cartona: 'كرتونة',
  maxab: 'مكسب',
}

export function isPlatformApp(value: unknown): value is PlatformApp {
  return value === 'cartona' || value === 'maxab'
}

export function platformLabel(value: unknown): string {
  return isPlatformApp(value) ? PLATFORM_LABELS[value] : '—'
}

/** Platform invoices are identified by `source_app`; everything else is direct. */
export function inInvoiceScope(sourceApp: unknown, scope: InvoiceScope): boolean {
  return scope === 'platform' ? isPlatformApp(sourceApp) : !isPlatformApp(sourceApp)
}
