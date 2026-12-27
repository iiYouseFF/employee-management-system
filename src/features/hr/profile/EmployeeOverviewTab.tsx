import { MoneyText } from '@/shared/ui/MoneyText'
import PaymentMethodBadge from '@/shared/ui/PaymentMethodBadge'
import { EMPLOYMENT_TYPE_LABELS, type EmployeeRow } from '../hr.types'

interface EmployeeOverviewTabProps {
  employee: EmployeeRow
  onEdit: () => void
}

function InfoRow({ label, value, ltr }: { label: string; value?: string | null; ltr?: boolean }) {
  return (
    <div className="flex items-center justify-between gap-3 py-2 border-b border-slate-100 last:border-b-0 text-xs">
      <span className="font-semibold text-slate-500 shrink-0">{label}</span>
      <span
        dir={ltr ? 'ltr' : undefined}
        className={`font-bold text-slate-900 text-end break-words ${ltr ? 'font-num tabular-nums' : ''}`}
      >
        {value?.trim() || '—'}
      </span>
    </div>
  )
}

export default function EmployeeOverviewTab({ employee, onEdit }: EmployeeOverviewTabProps) {
  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
      <section className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5 space-y-2">
        <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-100">
          <h3 className="text-sm font-extrabold text-slate-900">البيانات الشخصية والتواصل</h3>
          <button
            type="button"
            onClick={onEdit}
            className="text-xs font-bold text-[#1a4971] hover:underline"
          >
            تعديل
          </button>
        </div>
        <div>
          <InfoRow label="الاسم الكامل" value={employee.full_name} />
          <InfoRow label="رقم الهاتف" value={employee.phone} ltr />
          <InfoRow label="الرقم القومي" value={employee.national_id} ltr />
          <InfoRow label="العنوان" value={employee.address} />
          <InfoRow label="شخص الطوارئ" value={employee.emergency_contact_name} />
          <InfoRow label="هاتف الطوارئ" value={employee.emergency_contact_phone} ltr />
        </div>
      </section>

      <section className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5 space-y-2">
        <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-100">
          <h3 className="text-sm font-extrabold text-slate-900">البيانات الوظيفية والمالية</h3>
          <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-bold text-slate-700">
            {EMPLOYMENT_TYPE_LABELS[employee.employment_type] || 'دوام كامل'}
          </span>
        </div>
        <div>
          <InfoRow label="المسمى الوظيفي" value={employee.job_title} />
          <InfoRow label="القسم / الإدارة" value={employee.department} />
          <InfoRow label="تاريخ التعيين" value={employee.hire_date} ltr />
          {employee.termination_date && (
            <InfoRow label="تاريخ انتهاء الخدمة" value={employee.termination_date} ltr />
          )}
          <div className="flex items-center justify-between gap-3 py-2 border-b border-slate-100 text-xs">
            <span className="font-semibold text-slate-500">الراتب الأساسي</span>
            <MoneyText amount={employee.base_salary} className="font-extrabold text-emerald-700 text-sm" />
          </div>
          <div className="flex items-center justify-between gap-3 py-2 border-b border-slate-100 text-xs">
            <span className="font-semibold text-slate-500">طريقة الصرف المفضلة</span>
            <PaymentMethodBadge method={employee.payment_method || 'نقدي'} />
          </div>
          <div className="flex items-center justify-between gap-3 py-2 text-xs">
            <span className="font-semibold text-slate-500">مرتبط بحساب مندوب مبيعات</span>
            <span
              className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${
                employee.rep_id
                  ? 'bg-sky-50 text-sky-800 border border-sky-200'
                  : 'bg-slate-100 text-slate-600'
              }`}
            >
              {employee.rep_id ? 'نعم — مندوب مبيعات' : 'لا'}
            </span>
          </div>
        </div>
      </section>

      <section className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5 lg:col-span-2 space-y-2">
        <h3 className="text-sm font-extrabold text-slate-900 pb-2 border-b border-slate-100">
          ملاحظات إضافية
        </h3>
        <p className="text-xs leading-6 text-slate-700 whitespace-pre-wrap">
          {employee.notes?.trim() || 'لا توجد ملاحظات مسجلة لهذا الموظف.'}
        </p>
      </section>
    </div>
  )
}
