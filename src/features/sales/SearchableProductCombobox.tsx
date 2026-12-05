import { useMemo } from 'react'
import SearchableSelect from '@/shared/ui/SearchableSelect'
import type { SearchableOption } from '@/shared/ui/searchableSelectUtils'
import type { Product } from '@/features/products/useProducts'
import { formatNumber } from '@/shared/lib/format'

interface SearchableProductComboboxProps {
  products: Product[]
  stockMap: Record<string, number>
  value: string
  onChange: (productId: string) => void
  disabled?: boolean
}

/**
 * Product picker built on the shared `SearchableSelect`, keeping the price and
 * on-hand stock display while inheriting Arabic-aware ranked search.
 */
export default function SearchableProductCombobox({
  products,
  stockMap,
  value,
  onChange,
  disabled = false,
}: SearchableProductComboboxProps) {
  const productById = useMemo(() => {
    const map = new Map<string, Product>()
    for (const product of products) map.set(product.id, product)
    return map
  }, [products])

  const options = useMemo<SearchableOption[]>(
    () =>
      products
        .filter((product) => product.is_active || product.id === value)
        .map((product) => ({
          value: product.id,
          label: product.name_ar,
          searchText: [product.sku, product.name_en, product.category].filter(Boolean).join(' '),
        })),
    [products, value],
  )

  return (
    <SearchableSelect
      options={options}
      value={value}
      onChange={onChange}
      disabled={disabled}
      clearable={false}
      placeholder="— ابحث عن صنف أو اختر —"
      searchPlaceholder="اكتب اسم الصنف أو الكود..."
      emptyText="لا توجد نتائج مطابقة"
      ariaLabel="اختيار صنف"
      className="px-2.5 py-1.5 rounded-xl"
      renderOption={(option, isSelected) => {
        const product = productById.get(option.value)
        const onHand = stockMap[option.value] ?? 0
        const stockClass = onHand <= 0 ? 'text-red-700' : onHand < 10 ? 'text-amber-800' : 'text-emerald-700'
        return (
          <>
            <span className="flex items-center justify-between gap-2">
              <span className={`truncate text-xs ${isSelected ? 'font-bold' : 'font-semibold'}`}>
                {product?.name_ar || option.label}
              </span>
              {product && (
                <span className="text-end shrink-0">
                  <span className="font-mono font-bold text-xs text-slate-900 tabular-nums">
                    {formatNumber(product.price)}{' '}
                    <span className="text-[10px] font-normal text-slate-500">ج.م</span>
                  </span>
                  <span className={`block text-[10px] font-bold font-mono tabular-nums ${stockClass}`}>
                    متاح: {formatNumber(onHand)} {product.unit || ''}
                  </span>
                </span>
              )}
            </span>
            {(product?.sku || product?.category) && (
              <span className="mt-0.5 block text-[10px] text-slate-400">
                {product?.sku && (
                  <span className="font-mono bg-slate-100 px-1 rounded me-1.5">{product.sku}</span>
                )}
                {product?.category}
              </span>
            )}
          </>
        )
      }}
    />
  )
}
