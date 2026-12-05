import { useEffect, useMemo, useState } from 'react'
import { useCustomers, useCustomerLiveBalances, useUpsertCustomer, useUpdateCustomer, useDeleteCustomer } from '@/features/sales/useInvoices'
import { useReps } from '@/features/reps/useReps'
import { useTextFilter } from '@/shared/hooks/useTextFilter'
import FormModal from '@/shared/ui/FormModal'
import Pagination from '@/shared/ui/Pagination'
import PageHeader from '@/shared/ui/PageHeader'
import FilterToolbar from '@/shared/ui/FilterToolbar'
import ResponsiveDataView from '@/shared/ui/ResponsiveDataView'
import { MobileCard, MobileCardRow } from '@/shared/ui/MobileCards'
import { MoneyText } from '@/shared/ui/MoneyText'
import CumulativeCustomerStatementModal from '@/features/statements/CumulativeCustomerStatementModal'
import { formatMoney } from '@/shared/lib/format'

export default function CustomersTab({ showToast, repFilter, isReadOnly = false, canCallCustomers = true }: any) {
  const { data: customers = [], isLoading, error } = useCustomers(repFilter)
  const { data: liveBalances = [] } = useCustomerLiveBalances()
  const { data: reps = [] } = useReps()
  const upsertCustomer = useUpsertCustomer()
  const updateCustomer = useUpdateCustomer()
  const deleteCustomer = useDeleteCustomer()
  const liveById = useMemo(() => {
    const map: Record<string, any> = {}
    for (const row of liveBalances as any[]) map[String(row.customer_id)] = row
    return map
  }, [liveBalances])
  const [searchTerm, setSearchTerm] = useState('')
  const [editing, setEditing] = useState<any | null>(null)
  const [statementCustomer, setStatementCustomer] = useState<any | null>(null)
  const [currentPage, setCurrentPage] = useState(1)
  const [pageSize, setPageSize] = useState(15)

  const filteredCustomers = useTextFilter(
    customers,
    searchTerm,
    (c) => [c.name],
    (c) => [c.phone, c.address],
  )

  useEffect(() => { setCurrentPage(1) }, [searchTerm, repFilter])

  const totalPages = Math.ceil(filteredCustomers.length / pageSize) || 1
  const paginatedCustomers = useMemo(() => {
    const start = (currentPage - 1) * pageSize
    return filteredCustomers.slice(start, start + pageSize)
  }, [filteredCustomers, currentPage, pageSize])

  const repName = (customer: any) => {
    if (customer.representative_id) {
      const rep = reps.find((r: any) => r.id === customer.representative_id)
      if (rep) return rep.name
    }
    return customer.representative_name || '-'
  }

  const dialablePhone = (phone: string | null | undefined): string | null => {
    if (!phone) return null
    const value = phone.trim()
    if (!/^[+]?[\d\s()-]+$/.test(value)) return null
    if (value.replace(/\D/g, '').length < 7) return null
    return `tel:${value.replace(/[^\d+]/g, '')}`
  }

  const openNew = () => setEditing({ name: '', phone: '', address: '', representative_id: '', opening_balance: 0, credit_limit: 0 })
  const openEdit = (customer: any) => setEditing({ id: customer.id, name: customer.name, phone: customer.phone || '', address: customer.address || '', representative_id: customer.representative_id || '', opening_balance: customer.opening_balance ?? 0, credit_limit: customer.credit_limit ?? 0 })

  const handleSubmit = async (values: Record<string, any>) => {
    const payload = {
      name: String(values.name || '').trim(),
      phone: String(values.phone || '').trim() || null,
      address: String(values.address || '').trim() || null,
      representative_id: values.representative_id || null,
      representative_name: reps.find((r: any) => r.id === values.representative_id)?.name || null,
      opening_balance: values.opening_balance,
      credit_limit: values.credit_limit,
    }
    try {
      if (editing?.id) { await updateCustomer.mutateAsync({ id: editing.id, ...payload } as any); showToast('تم تحديث بيانات العميل بنجاح') }
      else { await upsertCustomer.mutateAsync(payload as any); showToast('تمت إضافة العميل بنجاح') }
      setEditing(null)
    } catch { showToast('تعذر حفظ بيانات العميل، يرجى المحاولة لاحقاً') }
  }

  const handleDelete = async (customer: any) => {
    if (isReadOnly) return
    if (!confirm(`هل أنت متأكد من حذف العميل ${customer.name} نهائياً؟ سيتم حذف كافة فواتيره ومدفوعاته.`)) return
    try { await deleteCustomer.mutateAsync(customer.id); showToast('تم حذف العميل بنجاح') }
    catch { showToast('تعذر حذف العميل لأنه مرتبط بفواتير أو مدفوعات سابقة') }
  }

  return (
    <div className="app-page">
      <PageHeader
        title="إدارة العملاء"
        subtitle="عرض وإدارة بيانات العملاء وحساباتهم المرتبطة بالمناديب."
        count={filteredCustomers.length}
        actions={!isReadOnly ? <button type="button" onClick={openNew} className="app-btn app-btn-primary">+ إضافة عميل جديد</button> : undefined}
      />

      <FilterToolbar
        search={searchTerm}
        onSearchChange={setSearchTerm}
        searchPlaceholder="ابحث بالاسم أو رقم الهاتف أو العنوان..."
        onReset={() => setSearchTerm('')}
        hasActiveFilters={!!searchTerm.trim()}
      />

      <ResponsiveDataView
        loading={isLoading}
        error={error ? 'تعذر تحميل العملاء' : null}
        hasData={paginatedCustomers.length > 0}
        empty={searchTerm ? 'لا توجد نتائج تطابق البحث.' : 'لا يوجد عملاء حالياً.'}
        cards={paginatedCustomers.map((c: any) => {
          const phoneHref = canCallCustomers ? dialablePhone(c.phone) : null
          const live = liveById[c.id]
          const currentDue = Number(live?.live_balance ?? c.opening_balance ?? 0)
          return (
            <MobileCard key={c.id}>
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="font-bold text-slate-900 truncate">{c.name}</div>
                  <div className="text-xs text-slate-600 font-num font-semibold mt-0.5" dir="ltr">
                    {phoneHref ? (
                      <a href={phoneHref} aria-label={`اتصال بـ ${c.name} على الرقم ${c.phone}`} className="underline decoration-dotted underline-offset-2 hover:text-primary-700">{c.phone}</a>
                    ) : (
                      c.phone || '-'
                    )}
                  </div>
                  <div className="text-xs text-slate-500 mt-0.5 truncate">{c.address || '-'}</div>
                </div>
                <span className="app-pill app-pill-neutral shrink-0">{repName(c)}</span>
              </div>
              <MobileCardRow label="الرصيد الافتتاحي" value={<span className="num font-bold">{formatMoney(c.opening_balance || 0)}</span>} />
              <MobileCardRow label="الرصيد الحالي المستحق" value={<MoneyText amount={currentDue} className={`num font-bold ${currentDue > 0 ? 'text-rose-700' : 'text-slate-900'}`} />} />
              <div className="flex flex-wrap gap-2 pt-1">
                <button type="button" onClick={() => setStatementCustomer(c)} className="app-btn app-btn-secondary app-btn-sm flex-1">كشف الحساب</button>
                {!isReadOnly && <button type="button" onClick={() => openEdit(c)} className="app-btn app-btn-ghost app-btn-sm flex-1">تعديل</button>}
                {!isReadOnly && <button type="button" onClick={() => handleDelete(c)} className="app-btn app-btn-danger app-btn-sm">حذف</button>}
              </div>
            </MobileCard>
          )
        })}
        table={(
          <div className="app-card overflow-hidden">
            <div className="overflow-x-auto">
              <table className="app-table">
                <thead>
                  <tr>
                    <th>اسم العميل</th>
                    <th>رقم الهاتف</th>
                    <th>العنوان</th>
                    <th>المندوب المسؤول</th>
                    <th className="text-end">الرصيد الافتتاحي</th>
                    <th className="text-end">الرصيد الحالي المستحق</th>
                    <th className="text-center">الإجراءات</th>
                  </tr>
                </thead>
                <tbody>
                  {paginatedCustomers.map((c: any) => {
                    const live = liveById[c.id]
                    const currentDue = Number(live?.live_balance ?? c.opening_balance ?? 0)
                    return (
                    <tr key={c.id}>
                      <td className="font-bold text-slate-900">{c.name}</td>
                      <td className="font-num font-semibold text-slate-700" dir="ltr">{c.phone || '-'}</td>
                      <td className="text-slate-700 max-w-[16rem] truncate" title={c.address || ''}>{c.address || '-'}</td>
                      <td><span className="app-pill app-pill-neutral">{repName(c)}</span></td>
                      <td className="num font-bold text-slate-900">{formatMoney(c.opening_balance || 0)}</td>
                      <td className="text-end"><MoneyText amount={currentDue} className={`num font-bold ${currentDue > 0 ? 'text-rose-700' : 'text-slate-900'}`} /></td>
                      <td>
                        <div className="flex items-center justify-center gap-1.5">
                          <button type="button" onClick={() => setStatementCustomer(c)} className="app-btn app-btn-secondary app-btn-sm">كشف حساب</button>
                          {!isReadOnly && <button type="button" onClick={() => openEdit(c)} className="app-btn app-btn-ghost app-btn-sm">تعديل</button>}
                          {!isReadOnly && <button type="button" onClick={() => handleDelete(c)} className="app-btn app-btn-danger app-btn-sm">حذف</button>}
                        </div>
                      </td>
                    </tr>
                  )})}
                </tbody>
              </table>
            </div>
          </div>
        )}
        footer={
          <Pagination currentPage={currentPage} totalPages={totalPages} totalItems={filteredCustomers.length} pageSize={pageSize} onPageChange={setCurrentPage} onPageSizeChange={(s) => { setPageSize(s); setCurrentPage(1) }} />
        }
      />

      {editing && !isReadOnly && (
        <FormModal
          title={editing.id ? 'تعديل بيانات عميل' : 'إضافة عميل جديد'}
          subtitle={editing.id ? 'تحديث الاسم أو رقم الهاتف أو العنوان أو الرصيد الافتتاحي أو المندوب المسؤول.' : 'أدخل بيانات العميل الأساسية، بما في ذلك الرصيد الافتتاحي المنقول من النظام السابق.'}
          submitLabel={editing.id ? 'حفظ التعديلات' : 'إضافة العميل'}
          initialValues={editing}
          onClose={() => setEditing(null)}
          onSubmit={handleSubmit}
          fields={[
            { name: 'name', label: 'اسم العميل', required: true, placeholder: 'مثال: محل الأمل للتجارة' },
            { name: 'phone', label: 'رقم الهاتف', required: true, dir: 'ltr', placeholder: '01xxxxxxxxx' },
            { name: 'address', label: 'عنوان العميل', placeholder: 'مثال: 10 شارع النصر، القاهرة' },
            { name: 'opening_balance', label: 'الرصيد الافتتاحي — مديونية سابقة على العميل (ج.م)', type: 'number', step: '0.01', placeholder: '0.00', help: 'المبلغ المستحق على العميل قبل بدء العمل على النظام' },
            { name: 'credit_limit', label: 'حد الائتمان (ج.م)', type: 'number', min: 0, step: '0.01', placeholder: '0 = بدون حد', help: 'اتركه 0 إذا لم يكن هناك حد أقصى للعميل' },
            { name: 'representative_id', label: 'المندوب المسؤول', type: 'searchable', placeholder: 'اختر المندوب المسؤول عن العميل', searchPlaceholder: 'ابحث عن مندوب...', options: reps.map((r: any) => ({ value: r.id, label: r.name })) },
          ]}
        />
      )}

      {statementCustomer && (
        <CumulativeCustomerStatementModal
          customer={statementCustomer}
          onClose={() => setStatementCustomer(null)}
        />
      )}
    </div>
  )
}




