import { useEffect, useMemo, useState } from 'react'
import { MoneyText } from '@/shared/ui/MoneyText'
import PaymentMethodBadge from '@/shared/ui/PaymentMethodBadge'
import { MobileCard, MobileCardRow, MobileCardsGrid } from '@/shared/ui/MobileCards'
import StatusPill from '@/shared/ui/StatusPill'
import { EMPLOYMENT_TYPE_LABELS, type EmployeeRow } from './hr.types'
import { useEmployees, useSaveEmployee, type SaveEmployeeInput } from './useHr'
import EmployeeFormModal from './EmployeeFormModal'

interface EmployeesDirectorySectionProps {
  showToast: (message: string) => void
  openNewSignal?: number
  onSelectEmployee: (employeeId: string) => void
}

export default function EmployeesDirectorySection({
  showToast,
  openNewSignal,
  onSelectEmployee,
}: EmployeesDirectorySectionProps) {
  const { data: employees = [], isLoading, isError, refetch } = useEmployees()
  const saveEmployee = useSaveEmployee()
  const [editing, setEditing] = useState<SaveEmployeeInput | null>(null)
  const [search, setSearch] = useState('')
  const [deptFilter, setDeptFilter] = useState('all')
  const [showInactive, setShowInactive] = useState(true)

  const departments = useMemo(() => {
    const set = new Set<string>()
    for (const e of employees) {
      if (e.department?.trim()) set.add(e.department.trim())
    }
    return Array.from(set).sort()
  }, [employees])

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    return employees.filter((emp) => {
      if (!showInactive && !emp.is_active) return false
      if (deptFilter !== 'all' && (emp.department?.trim() || '') !== deptFilter) return false
      if (!q) return true
      return (
        emp.full_name.toLowerCase().includes(q) ||
        emp.job_title.toLowerCase().includes(q) ||
        (emp.phone || '').includes(q) ||
        (emp.department || '').toLowerCase().includes(q)
      )
    })
  }, [employees, search, deptFilter, showInactive])

  const openNew = () => {
    setEditing({
      full_name: '',
      phone: '',
      job_title: 'أمين مخزن',
      department: '',
      employment_type: 'full_time',
      hire_date: null,
      termination_date: null,
      national_id: '',
      address: '',
      emergency_contact_name: '',
      emergency_contact_phone: '',
      payment_method: 'نقدي',
      notes: '',
      base_salary: 0,
      shift_start: '09:00',
      shift_end: '17:00',
      is_active: true,
    })
  }

  useEffect(() => {
    if (openNewSignal && openNewSignal > 0) {
      openNew()
    }
  }, [openNewSignal])

  const openEdit = (emp: EmployeeRow) => {
    setEditing({
      id: emp.id,
      full_name: emp.full_name,
      phone: emp.phone || '',
      job_title: emp.job_title,
      department: emp.department || '',
      employment_type: emp.employment_type || 'full_time',
      hire_date: emp.hire_date || null,
      termination_date: emp.termination_date || null,
      national_id: emp.national_id || '',
      address: emp.address || '',
      emergency_contact_name: emp.emergency_contact_name || '',
      emergency_contact_phone: emp.emergency_contact_phone || '',
      payment_method: emp.payment_method || 'نقدي',
      notes: emp.notes || '',
      base_salary: emp.base_salary,
      shift_start: emp.shift_start ? emp.shift_start.slice(0, 5) : '09:00',
      shift_end: emp.shift_end ? emp.shift_end.slice(0, 5) : '17:00',
      is_active: emp.is_active,
    })
  }

  const handleSave = async (values: SaveEmployeeInput) => {
    if (!values.full_name.trim()) {
      showToast('يرجى إدخال اسم الموظف')
      return
    }
    try {
      await saveEmployee.mutateAsync(values)
      showToast('تم حفظ بيانات الموظف بنجاح')
      setEditing(null)
    } catch {
      showToast('تعذر حفظ بيانات الموظف')
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3">
        <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[220px]">
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="بحث بالاسم أو الوظيفة أو الهاتف..."
            className="app-input w-full sm:w-64 py-1.5 text-xs"
          />
          {departments.length > 0 && (
            <select
              value={deptFilter}
              onChange={(e) => setDeptFilter(e.target.value)}
              className="app-select w-auto py-1.5 text-xs"
            >
              <option value="all">كل الأقسام</option>
              {departments.map((d) => (
                <option key={d} value={d}>{d}</option>
              ))}
            </select>
          )}
          <label className="flex items-center gap-1.5 text-xs font-bold text-slate-600 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={showInactive}
              onChange={(e) => setShowInactive(e.target.checked)}
              className="h-4 w-4 rounded border-slate-300"
            />
            إظهار غير النشطين
          </label>
        </div>

        <button type="button" onClick={openNew} className="app-btn app-btn-sm app-btn-primary shrink-0">
          + إضافة موظف
        </button>
      </div>

      {isLoading && <div className="py-8 text-center text-sm text-slate-500">جاري تحميل الموظفين...</div>}

      {isError && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 p-4 flex items-center justify-between gap-3 text-xs text-rose-800">
          <span>تعذر تحميل قائمة الموظفين.</span>
          <button type="button" onClick={() => void refetch()} className="app-btn app-btn-sm app-btn-ghost">
            إعادة المحاولة
          </button>
        </div>
      )}

      {!isLoading && !isError && filtered.length === 0 && (
        <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50 p-8 text-center text-xs text-slate-500">
          لا يوجد موظفون مطابقون للبحث الحالي.
        </div>
      )}

      {!isLoading && !isError && filtered.length > 0 && (
        <>
          <div className="hidden md:block overflow-x-auto rounded-xl border border-slate-200 bg-white">
            <table className="app-table w-full text-xs">
              <thead>
                <tr>
                  <th>الموظف</th>
                  <th>الوظيفة / القسم</th>
                  <th>نوع العمل</th>
                  <th>الراتب الأساسي</th>
                  <th>طريقة الصرف</th>
                  <th>تاريخ التعيين</th>
                  <th>الحالة</th>
                  <th>إجراءات</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((emp) => (
                  <tr key={emp.id}>
                    <td>
                      <button
                        type="button"
                        onClick={() => onSelectEmployee(emp.id)}
                        className="font-extrabold text-[#1a4971] hover:underline text-start"
                      >
                        {emp.full_name}
                      </button>
                      {emp.phone && (
                        <div className="text-[11px] text-slate-500 font-num tabular-nums" dir="ltr">
                          {emp.phone}
                        </div>
                      )}
                    </td>
                    <td>
                      <div className="font-bold text-slate-800">{emp.job_title}</div>
                      {emp.department && (
                        <div className="text-[11px] text-slate-500">{emp.department}</div>
                      )}
                    </td>
                    <td>
                      <span className="inline-flex rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-bold text-slate-700">
                        {EMPLOYMENT_TYPE_LABELS[emp.employment_type] || 'دوام كامل'}
                      </span>
                    </td>
                    <td className="font-bold"><MoneyText amount={emp.base_salary} /></td>
                    <td><PaymentMethodBadge method={emp.payment_method || 'نقدي'} /></td>
                    <td className="font-num tabular-nums text-slate-600">{emp.hire_date || '—'}</td>
                    <td><StatusPill status={emp.is_active ? 'نشط' : 'غير نشط'} /></td>
                    <td>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => onSelectEmployee(emp.id)}
                          className="app-btn app-btn-sm border border-[#1a4971]/25 bg-[#1a4971]/5 text-[#1a4971] hover:bg-[#1a4971]/10"
                        >
                          الملف
                        </button>
                        <button
                          type="button"
                          onClick={() => openEdit(emp)}
                          className="app-btn app-btn-sm border border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                        >
                          تعديل
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="md:hidden">
            <MobileCardsGrid>
              {filtered.map((emp) => (
                <MobileCard key={emp.id}>
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <button
                        type="button"
                        onClick={() => onSelectEmployee(emp.id)}
                        className="font-extrabold text-sm text-[#1a4971] hover:underline text-start"
                      >
                        {emp.full_name}
                      </button>
                      <p className="text-xs text-slate-500">
                        {emp.job_title}{emp.department ? ` • ${emp.department}` : ''}
                      </p>
                    </div>
                    <StatusPill status={emp.is_active ? 'نشط' : 'غير نشط'} />
                  </div>
                  {emp.phone && <MobileCardRow label="الهاتف" value={emp.phone} />}
                  <MobileCardRow label="الراتب الأساسي" value={<MoneyText amount={emp.base_salary} className="font-bold" />} />
                  <MobileCardRow label="طريقة الصرف" value={<PaymentMethodBadge method={emp.payment_method || 'نقدي'} />} />
                  <div className="flex items-center gap-2 pt-2 border-t border-slate-100">
                    <button
                      type="button"
                      onClick={() => onSelectEmployee(emp.id)}
                      className="app-btn app-btn-sm app-btn-primary flex-1"
                    >
                      عرض الملف الكامل
                    </button>
                    <button
                      type="button"
                      onClick={() => openEdit(emp)}
                      className="app-btn app-btn-sm border border-slate-200 bg-white text-slate-700"
                    >
                      تعديل
                    </button>
                  </div>
                </MobileCard>
              ))}
            </MobileCardsGrid>
          </div>
        </>
      )}

      {editing && (
        <EmployeeFormModal
          initial={editing}
          isPending={saveEmployee.isPending}
          onClose={() => setEditing(null)}
          onSubmit={handleSave}
        />
      )}
    </div>
  )
}
