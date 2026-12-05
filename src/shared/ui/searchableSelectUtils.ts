import type { ReactNode } from 'react'

export interface SearchableOption {
  value: string
  label: string
  /** Extra text to search against (SKU, phone, category, code…). */
  searchText?: string
  /** Secondary line shown under the label. */
  meta?: ReactNode
}

export const MAX_RESULTS = 100

type OptionSource = {
  id: string
  name?: string | null
  name_ar?: string | null
  name_en?: string | null
  phone?: string | null
  sku?: string | null
  category?: string | null
}

/** Build searchable options from any product/customer/supplier/rep row shape. */
export function toSearchableOptions(items: readonly OptionSource[]): SearchableOption[] {
  return items.map((item) => ({
    value: item.id,
    label: item.name_ar || item.name || item.id,
    searchText: [item.sku, item.name_en, item.category, item.phone].filter(Boolean).join(' '),
  }))
}

/**
 * Arabic-friendly comparison: strip diacritics/tatweel, bidi marks and unify
 * common variants so `احمد`/`أحمد`, `مصطفي`/`مصطفى` and `فاطمه`/`فاطمة` match.
 * Arabic-Indic (٠–٩) and Persian (۰–۹) digits are mapped to ASCII so number and
 * phone searches behave the same regardless of the keyboard used.
 */
export function normalizeSearchText(input: string): string {
  return String(input ?? '')
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    .replace(/[\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ئ/g, 'ي')
    .replace(/ؤ/g, 'و')
    .replace(/ة/g, 'ه')
    .replace(/[٠-٩]/g, (digit) => String(digit.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (digit) => String(digit.charCodeAt(0) - 0x06f0))
    .toLowerCase()
    .trim()
}

/**
 * Digits-only phone form used by search: strips separators, drops a leading
 * `00` and converts the Egyptian country prefix `201…` to the local `01…`.
 */
export function normalizePhoneDigits(value: string): string {
  let digits = normalizeSearchText(String(value ?? '')).replace(/\D/g, '')
  if (digits.startsWith('00')) digits = digits.slice(2)
  if (digits.startsWith('201')) digits = `0${digits.slice(2)}`
  return digits
}

export function scoreOption(option: SearchableOption, tokens: string[], wholeQuery: string): number | null {
  if (tokens.length === 0) return 0
  const haystack = normalizeSearchText(`${option.label} ${option.searchText || ''}`)
  // Phone numbers are matched on digits only so `010 1234` finds
  // `+201012345678` and `01012345678`.
  const phoneHaystack = normalizePhoneDigits(`${option.label} ${option.searchText || ''}`)

  let rank = 0
  for (const token of tokens) {
    const tokenDigits = normalizePhoneDigits(token)
    const phoneMatch = tokenDigits.length >= 2 && phoneHaystack.includes(tokenDigits)
    if (!haystack.includes(token) && !phoneMatch) return null
    if (haystack.startsWith(token)) continue
    if (haystack.includes(` ${token}`) || phoneMatch) rank = Math.max(rank, 1)
    else rank = Math.max(rank, 2)
  }
  if (wholeQuery && haystack.startsWith(wholeQuery)) rank = 0
  return rank
}
