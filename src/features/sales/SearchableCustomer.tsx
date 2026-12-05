import { useMemo } from 'react'
import SearchableSelect from '@/shared/ui/SearchableSelect'
import { toSearchableOptions } from '@/shared/ui/searchableSelectUtils'
import { formatNumber } from '@/shared/lib/format'

interface SearchableCustomerRow {
  id: string
  name: string
  phone?: string | null
}

interface SearchableCustomerProps {
  customers: SearchableCustomerRow[]
  value: string | null
  onChange: (customerId: string) => void
  balanceById?: Record<string, number>
  disabled?: boolean
}

/**
 * Customer picker built on the shared `SearchableSelect`, so customer search
 * gets the same Arabic normalization, phone-digit matching and ranking as every
 * other picker in the app.
 */
export default function SearchableCustomer({
  customers,
  value,
  onChange,
  balanceById = {},
  disabled = false,
}: SearchableCustomerProps) {
  const options = useMemo(
    () => toSearchableOptions(customers).sort((a, b) => a.label.localeCompare(b.label, 'ar')),
    [customers],
  )

  const customerById = useMemo(() => {
    const map = new Map<string, SearchableCustomerRow>()
    for (const customer of customers) map.set(customer.id, customer)
    return map
  }, [customers])

  return (
    <SearchableSelect
      options={options}
      value={value || ''}
      onChange={onChange}
      disabled={disabled}
      placeholder="ابحث عن عميل بالاسم أو الهاتف..."
      searchPlaceholder="ابحث بالاسم أو الهاتف..."
      ariaLabel="اختيار عميل"
      renderOption={(option, isSelected) => {
        const customer = customerById.get(option.value)
        const remaining = Number(balanceById[option.value] || 0)
        return (
          <>
            <span className={`block truncate text-xs sm:text-sm ${isSelected ? 'font-bold text-blue-900' : 'font-semibold text-slate-800'}`}>
              {customer?.name || option.label}
            </span>
            <span className="mt-0.5 flex items-center justify-between gap-2">
              {customer?.phone ? (
                <span className="text-[11px] text-slate-400 font-mono" dir="ltr">
                  {customer.phone}
                </span>
              ) : (
                <span />
              )}
              {remaining > 0 && (
                <span className="text-[11px] font-bold text-primary-700 tabular-nums">
                  المتبقي: {formatNumber(remaining)} ج.م
                </span>
              )}
            </span>
          </>
        )
      }}
    />
  )
}
