import { useState } from 'react'
import Modal from '@/shared/ui/Modal'
import { SUPPLIER_PAYMENT_METHODS } from '@/shared/lib/paymentMethods'
import { EMPLOYMENT_TYPE_LABELS, type EmploymentType } from './hr.types'
import type { SaveEmployeeInput } from './useHr'

interface EmployeeFormModalProps {
  initial: SaveEmployeeInput
  isPending: boolean
  onClose: () => void
  onSubmit: (values: SaveEmployeeInput) => Promise<void>
}

export default function EmployeeFormModal({
  initial,
  isPending,
  onClose,
  onSubmit,
}: EmployeeFormModalProps) {
  const [form, setForm] = useState<SaveEmployeeInput>(() => ({
    ...initial,
    employment_type: initial.employment_type || 'full_time',
    payment_method: initial.payment_method || 'نقدي',
    shift_start: initial.shift_start ? initial.shift_start.slice(0, 5) : '09:00',
    shift_end: initial.shift_end ? initial.shift_end.slice(0, 5) : '17:00',
  }))

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    await onSubmit(form)
  }

  return (
    <Modal
      title={form.id ? 'تعديل بيانات الموظف' : 'إضافة موظف جديد'}
      subtitle="نظام الراتب يعتمد على الحضور اليومي وعدد السهرات (بدون ساعات إضافية)"
      onClose={onClose}
      wide={false}
    >
      <form onSubmit={handleSubmit} className="space-y-5">
        {/* Basic & Contact */}
        <div className="space-y-3">
          <h4 className="text-xs font-extrabold text-[#1a4971] border-b border-slate-100 pb-1.5">
            البيانات الأساسية والشخصية
          </h4>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs font-bold text-slate-700">الاسم الكامل *</label>
              <input
                type="text"
                required
                value={form.full_name}
                onChange={(e) => setForm({ ...form, full_name: e.target.value })}
                className="app-input w-full text-xs"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-bold text-slate-700">رقم الهاتف</label>
              <input
                type="text"
                dir="ltr"
                value={form.phone || ''}
                onChange={(e) => setForm({ ...form, phone: e.target.value })}
                className="app-input w-full text-xs text-start"
                placeholder="01xxxxxxxxx"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-bold text-slate-700">الرقم القومي</label>
              <input
                type="text"
                dir="ltr"
                value={form.national_id || ''}
                onChange={(e) => setForm({ ...form, national_id: e.target.value })}
                className="app-input w-full text-xs text-start"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-bold text-slate-700">العنوان</label>
              <input
                type="text"
                value={form.address || ''}
                onChange={(e) => setForm({ ...form, address: e.target.value })}
                className="app-input w-full text-xs"
              />
            </div>
          </div>
        </div>

        {/* Job details */}
        <div className="space-y-3">
          <h4 className="text-xs font-extrabold text-[#1a4971] border-b border-slate-100 pb-1.5">
            البيانات الوظيفية
          </h4>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="mb-1 block text-xs font-bold text-slate-700">المسمى الوظيفي *</label>
              <input
                type="text"
                required
                value={form.job_title}
                onChange={(e) => setForm({ ...form, job_title: e.target.value })}
                className="app-input w-full text-xs"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-bold text-slate-700">القسم / الإدارة</label>
              <input
                type="text"
                value={form.department || ''}
                onChange={(e) => setForm({ ...form, department: e.target.value })}
                className="app-input w-full text-xs"
                placeholder="مثال: المخزن، المبيعات"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-bold text-slate-700">نوع العمل</label>
              <select
                value={form.employment_type || 'full_time'}
                onChange={(e) => setForm({ ...form, employment_type: e.target.value as EmploymentType })}
                className="app-select w-full text-xs"
              >
                {(Object.keys(EMPLOYMENT_TYPE_LABELS) as EmploymentType[]).map((k) => (
                  <option key={k} value={k}>
                    {EMPLOYMENT_TYPE_LABELS[k]}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs font-bold text-slate-700">تاريخ التعيين</label>
              <input
                type="date"
                value={form.hire_date || ''}
                onChange={(e) => setForm({ ...form, hire_date: e.target.value || null })}
                className="app-input w-full text-xs"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-bold text-slate-700">تاريخ انتهاء الخدمة</label>
              <input
                type="date"
                value={form.termination_date || ''}
                onChange={(e) => setForm({ ...form, termination_date: e.target.value || null })}
                className="app-input w-full text-xs"
              />
            </div>
          </div>
        </div>

        {/* Compensation */}
        <div className="space-y-3">
          <h4 className="text-xs font-extrabold text-[#1a4971] border-b border-slate-100 pb-1.5">
            الراتب وطريقة الصرف
          </h4>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs font-bold text-slate-700">الراتب الأساسي الشهري (ج.م) *</label>
              <input
                type="number"
                step="0.01"
                min="0"
                required
                value={form.base_salary}
                onChange={(e) => setForm({ ...form, base_salary: Number(e.target.value) })}
                className="app-input w-full text-xs font-num"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-bold text-slate-700">طريقة الصرف المفضلة</label>
              <select
                value={form.payment_method || 'نقدي'}
                onChange={(e) => setForm({ ...form, payment_method: e.target.value })}
                className="app-select w-full text-xs"
              >
                {SUPPLIER_PAYMENT_METHODS.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </div>
          </div>
        </div>

        {/* Emergency & Notes */}
        <div className="space-y-3">
          <h4 className="text-xs font-extrabold text-[#1a4971] border-b border-slate-100 pb-1.5">
            جهة اتصال الطوارئ والملاحظات
          </h4>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs font-bold text-slate-700">اسم شخص للاتصال عند الطوارئ</label>
              <input
                type="text"
                value={form.emergency_contact_name || ''}
                onChange={(e) => setForm({ ...form, emergency_contact_name: e.target.value })}
                className="app-input w-full text-xs"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-bold text-slate-700">هاتف الطوارئ</label>
              <input
                type="text"
                dir="ltr"
                value={form.emergency_contact_phone || ''}
                onChange={(e) => setForm({ ...form, emergency_contact_phone: e.target.value })}
                className="app-input w-full text-xs text-start"
              />
            </div>
          </div>
          <div>
            <label className="mb-1 block text-xs font-bold text-slate-700">ملاحظات</label>
            <textarea
              rows={2}
              value={form.notes || ''}
              onChange={(e) => setForm({ ...form, notes: e.target.value })}
              className="app-input w-full text-xs"
              placeholder="أي ملاحظات إضافية عن الموظف..."
            />
          </div>
        </div>

        <label className="flex items-center gap-2 text-xs font-bold text-slate-700 cursor-pointer select-none">
          <input
            type="checkbox"
            checked={form.is_active}
            onChange={(e) => setForm({ ...form, is_active: e.target.checked })}
            className="h-4 w-4 rounded border-slate-300"
          />
          موظف نشط (يظهر في الحضور اليومي ومسير الرواتب)
        </label>

        <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
          <button type="button" onClick={onClose} className="app-btn app-btn-ghost">
            إلغاء
          </button>
          <button type="submit" disabled={isPending} className="app-btn app-btn-primary">
            {isPending ? 'جاري الحفظ...' : 'حفظ البيانات'}
          </button>
        </div>
      </form>
    </Modal>
  )
}
