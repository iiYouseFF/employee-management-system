import { useMemo } from 'react'
import { normalizePhoneDigits, normalizeSearchText } from '@/shared/ui/searchableSelectUtils'

type FieldValue = string | number | null | undefined

/**
 * Tokenized, Arabic-aware text search over rows that are already in memory.
 *
 * A row matches when **every** whitespace-separated token is found either in one
 * of its normalized text fields or — for tokens of two or more digits — inside
 * one of its normalized phone numbers. This means `محمد علي` matches
 * `محمد أحمد علي`, and `010 1234` matches `+201012345678`.
 *
 * Kept pure (no React) so query functions such as `useAuditLogs` can reuse it.
 */
export function filterByText<T>(
  items: T[],
  searchTerm: string,
  getFields: (item: T) => FieldValue[],
  getPhones?: (item: T) => FieldValue[],
): T[] {
  const tokens = normalizeSearchText(searchTerm).split(/\s+/).filter(Boolean)
  if (tokens.length === 0) return items

  const tokenDigits = tokens.map((token) => normalizePhoneDigits(token))

  return items.filter((item) => {
    const fields = getFields(item).map((value) => normalizeSearchText(String(value ?? '')))
    const phones = (getPhones?.(item) ?? []).map((value) => normalizePhoneDigits(String(value ?? '')))

    return tokens.every((token, index) => {
      if (fields.some((field) => field.includes(token))) return true
      const digits = tokenDigits[index]
      return digits.length >= 2 && phones.some((phone) => phone.includes(digits))
    })
  })
}

/** Memoized `filterByText` for tab-level list filtering. */
export function useTextFilter<T>(
  items: T[],
  searchTerm: string,
  getFields: (item: T) => FieldValue[],
  getPhones?: (item: T) => FieldValue[],
): T[] {
  return useMemo(
    () => filterByText(items, searchTerm, getFields, getPhones),
    [items, searchTerm, getFields, getPhones],
  )
}
