export const PRODUCT_UNITS = [
  'كرتونة',
  'باليته',
  'ربطة',
  'قطعة',
  'كيلوجرام',
  'جرام',
  'علبه',
] as const

export type ProductUnit = (typeof PRODUCT_UNITS)[number]

export const DEFAULT_PRODUCT_UNIT: string = 'قطعة'

/** Packaging units used when a product is sold both by package and by single unit. */
export const PACKAGE_UNITS = ['كرتونة', 'باكتة', 'شيكارة'] as const

export type PackageUnit = (typeof PACKAGE_UNITS)[number]

export const DEFAULT_PACKAGE_UNIT: string = 'كرتونة'

/** Keeps legacy free-text packaging units selectable so existing products are not silently changed. */
export function packageUnitOptions(current?: string | null): string[] {
  const value = String(current || '').trim()
  if (value && !(PACKAGE_UNITS as readonly string[]).includes(value)) {
    return [value, ...PACKAGE_UNITS]
  }
  return [...PACKAGE_UNITS]
}

/** Builds the invoice selector label, e.g. `باكتة (12 كيس)` or `كيس (فردي)`. */
export function packageSelectorLabel(
  packageUnit: string | null | undefined,
  unitsPerPackage: number | string | null | undefined,
  baseUnit: string | null | undefined
): string {
  const pkg = String(packageUnit || '').trim() || DEFAULT_PACKAGE_UNIT
  const base = String(baseUnit || '').trim() || DEFAULT_PRODUCT_UNIT
  const units = Number(unitsPerPackage)
  const count = Number.isFinite(units) && units > 0 ? new Intl.NumberFormat('ar-EG-u-nu-latn').format(units) : ''
  return `${pkg}${count ? ` (${count} ${base})` : ''}`
}

/** Builds the single-unit option label, e.g. `كيس (فردي)`. */
export function singleUnitSelectorLabel(baseUnit: string | null | undefined): string {
  const base = String(baseUnit || '').trim() || DEFAULT_PRODUCT_UNIT
  return `${base} (فردي)`
}

/** Keeps legacy free-text units selectable so existing products are not silently changed. */
export function productUnitOptions(current?: string | null): string[] {
  const value = String(current || '').trim()
  if (value && !(PRODUCT_UNITS as readonly string[]).includes(value)) {
    return [value, ...PRODUCT_UNITS]
  }
  return [...PRODUCT_UNITS]
}

/** Resolves a nullable stored unit to a usable default. */
export function resolveProductUnit(unit?: string | null): string {
  return String(unit || '').trim() || DEFAULT_PRODUCT_UNIT
}
