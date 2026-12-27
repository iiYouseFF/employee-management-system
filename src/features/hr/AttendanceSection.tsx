import { useMemo, useState } from 'react'
import { formatNumber, getTodayISO } from '@/shared/lib/format'
import { MobileCard, MobileCardRow, MobileCardsGrid } from '@/shared/ui/MobileCards'
import { ATTENDANCE_STATUS_LABELS, type AttendanceLogRow, type AttendanceStatus, type EmployeeRow } from './hr.types'
import { useAttendanceLogs, useEmployees, useUpsertAttendance, type UpsertAttendanceInput } from './useHr'
import { isFridayISO } from './hrAttendanceUtils'

interface AttendanceSectionProps {
  showToast: (message: string) => void
  onSelectEmployee: (employeeId: string) => void
}

interface DraftRow {
  status: AttendanceStatus
  has_sahra: boolean
  check_in_time: string
  check_out_time: string
  notes: string
}

function nowHHMM(): string {
  const d = new Date()
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

export default function AttendanceSection({ showToast, onSelectEmployee }: AttendanceSectionProps) {
  const [workDate, setWorkDate] = useState(() => getTodayISO())
  const { data: employees = [], isLoading: empLoading } = useEmployees()
  const { data: logs = [], isLoading: logsLoading, isError, refetch } = useAttendanceLogs(workDate)
  const upsertAttendance = useUpsertAttendance(workDate)

  const [drafts, setDrafts] = useState<Record<string, DraftRow>>({})

  const activeEmployees = useMemo(() => employees.filter((e) => e.is_active), [employees])

  const logByEmp = useMemo(() => {
    const map = new Map<string, AttendanceLogRow>()
    for (const l of logs) map.set(l.employee_id, l)
    return map
  }, [logs])

  const getRow = (emp: EmployeeRow): DraftRow => {
    const draft = drafts[`${workDate}:${emp.id}`]
    if (draft) return draft
    const existing = logByEmp.get(emp.id)
    if (existing) {
      return {
        status: existing.status,
        has_sahra: Boolean(existing.has_sahra),
        check_in_time: existing.check_in_time ? existing.check_in_time.slice(0, 5) : '',
        check_out_time: existing.check_out_time ? existing.check_out_time.slice(0, 5) : '',
        notes: existing.notes || '',
      }
    }
    return {
      status: 'present',
      has_sahra: false,
      check_in_time: '',
      check_out_time: '',
      notes: '',
    }
  }

  const updateRow = (emp: EmployeeRow, patch: Partial<DraftRow>) => {
    const key = `${workDate}:${emp.id}`
    const current = getRow(emp)
    const next: DraftRow = { ...current, ...patch }
    if (patch.status === 'absent' || patch.status === 'excused') {
      next.has_sahra = false
    }
    setDrafts((prev) => ({ ...prev, [key]: next }))
  }

  const dayStats = useMemo(() => {
    let present = 0
    let absent = 0
    let sahra = 0
    for (const emp of activeEmployees) {
      const r = drafts[`${workDate}:${emp.id}`]
      const existing = logByEmp.get(emp.id)
      const status = r ? r.status : existing?.status
      const hasSahra = r ? r.has_sahra : Boolean(existing?.has_sahra)
      if (status === 'present' || status === 'late') present += 1
      if (status === 'absent') absent += 1
      if (hasSahra) sahra += 1
    }
    return { present, absent, sahra }
  }, [activeEmployees, drafts, logByEmp, workDate])

  const toPayload = (emp: EmployeeRow, row: DraftRow): UpsertAttendanceInput => ({
    employee_id: emp.id,
    work_date: workDate,
    status: row.status,
    has_sahra: row.has_sahra,
    check_in_time: row.check_in_time ? `${row.check_in_time}:00` : null,
    check_out_time: row.check_out_time ? `${row.check_out_time}:00` : null,
    late_minutes: 0,
    notes: row.notes || null,
  })

  const handleSaveOne = async (emp: EmployeeRow) => {
    try {
      await upsertAttendance.mutateAsync([toPayload(emp, getRow(emp))])
      showToast(`تم حفظ حضور ${emp.full_name}`)
    } catch {
      showToast('تعذر حفظ سجل الحضور')
    }
  }

  const handleMarkAllPresent = () => {
    const nextDrafts: Record<string, DraftRow> = { ...drafts }
    for (const emp of activeEmployees) {
      const current = getRow(emp)
      nextDrafts[`${workDate}:${emp.id}`] = {
        ...current,
        status: 'present',
      }
    }
    setDrafts(nextDrafts)
  }

  const handleSaveAll = async () => {
    try {
      const rows = activeEmployees.map((emp) => toPayload(emp, getRow(emp)))
      await upsertAttendance.mutateAsync(rows)
      showToast(`تم حفظ حضور ${rows.length} موظف`)
    } catch {
      showToast('تعذر حفظ سجلات الحضور')
    }
  }

  const isLoading = empLoading || logsLoading
  const selectedIsFriday = isFridayISO(workDate)

  return (
    <div className="space-y-4">
      {selectedIsFriday && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-bold text-emerald-900">
          يوم الجمعة — يُحتسب تلقائياً كيوم حضور لجميع الموظفين (سجّل هنا فقط لإضافة سهرة أو تعديل حالة موظف).
        </div>
      )}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2">
            <label htmlFor="att-work-date" className="text-xs font-extrabold text-slate-700">
              التاريخ:
            </label>
            <input
              id="att-work-date"
              type="date"
              value={workDate}
              onChange={(e) => setWorkDate(e.target.value)}
              className="app-input w-auto py-1.5 text-xs font-bold"
            />
          </div>
          <div className="flex flex-wrap items-center gap-2 text-[11px] font-bold">
            <span className="rounded-full bg-emerald-100 text-emerald-800 px-2.5 py-1">
              حضور: {formatNumber(dayStats.present)}
            </span>
            <span className="rounded-full bg-rose-100 text-rose-800 px-2.5 py-1">
              غياب: {formatNumber(dayStats.absent)}
            </span>
            <span className="rounded-full bg-indigo-100 text-indigo-800 px-2.5 py-1">
              🌙 سهرات اليوم: {formatNumber(dayStats.sahra)}
            </span>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleMarkAllPresent}
            disabled={!activeEmployees.length}
            className="app-btn app-btn-sm border border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100"
          >
            تحضير الجميع
          </button>
          <button
            type="button"
            onClick={() => void handleSaveAll()}
            disabled={!activeEmployees.length || upsertAttendance.isPending}
            className="app-btn app-btn-sm app-btn-primary"
          >
            {upsertAttendance.isPending ? 'جاري الحفظ...' : 'حفظ الكل'}
          </button>
        </div>
      </div>

      {isLoading && (
        <div className="py-10 text-center text-sm text-slate-500">جاري تحميل كشف الحضور...</div>
      )}

      {!isLoading && isError && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 p-4 flex items-center justify-between gap-3 text-sm text-rose-800">
          <span>تعذر تحميل بيانات الحضور.</span>
          <button type="button" onClick={() => void refetch()} className="app-btn app-btn-sm app-btn-ghost">
            إعادة المحاولة
          </button>
        </div>
      )}

      {!isLoading && !isError && activeEmployees.length === 0 && (
        <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50 p-8 text-center text-sm text-slate-500">
          لا يوجد موظفون نشطون حالياً.
        </div>
      )}

      {!isLoading && !isError && activeEmployees.length > 0 && (
        <>
          <div className="hidden md:block overflow-x-auto rounded-xl border border-slate-200 bg-white">
            <table className="app-table w-full text-xs">
              <thead>
                <tr>
                  <th>الموظف</th>
                  <th>الحالة</th>
                  <th>سهرة (بدون تسعير)</th>
                  <th>حضور / انصراف (اختياري)</th>
                  <th>ملاحظات</th>
                  <th>إجراء</th>
                </tr>
              </thead>
              <tbody>
                {activeEmployees.map((emp) => {
                  const row = getRow(emp)
                  const saved = logByEmp.has(emp.id)
                  const sahraDisabled = row.status === 'absent' || row.status === 'excused'
                  return (
                    <tr key={emp.id} className={row.status === 'absent' ? 'bg-rose-50/30' : row.has_sahra ? 'bg-indigo-50/25' : undefined}>
                      <td>
                        <button
                          type="button"
                          onClick={() => onSelectEmployee(emp.id)}
                          className="font-extrabold text-[#1a4971] hover:underline text-start"
                        >
                          {emp.full_name}
                        </button>
                        <div className="text-[11px] text-slate-500">{emp.job_title}</div>
                      </td>
                      <td>
                        <select
                          value={row.status}
                          onChange={(e) => updateRow(emp, { status: e.target.value as AttendanceStatus })}
                          className="app-select py-1.5 text-xs"
                        >
                          {(Object.keys(ATTENDANCE_STATUS_LABELS) as AttendanceStatus[]).map((k) => (
                            <option key={k} value={k}>
                              {ATTENDANCE_STATUS_LABELS[k]}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td>
                        <button
                          type="button"
                          disabled={sahraDisabled}
                          onClick={() => updateRow(emp, { has_sahra: !row.has_sahra })}
                          className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-extrabold transition-colors disabled:opacity-40 disabled:cursor-not-allowed ${
                            row.has_sahra
                              ? 'border-indigo-400 bg-indigo-600 text-white shadow-sm'
                              : 'border-slate-200 bg-white text-slate-600 hover:border-indigo-300 hover:text-indigo-700'
                          }`}
                        >
                          <span>{row.has_sahra ? '✓ 🌙 سهرة' : '🌙 تسجيل سهرة'}</span>
                        </button>
                      </td>
                      <td>
                        <div className="flex items-center gap-1.5">
                          <input
                            type="time"
                            value={row.check_in_time}
                            onChange={(e) => updateRow(emp, { check_in_time: e.target.value })}
                            className="app-input w-24 py-1 text-xs"
                          />
                          <button
                            type="button"
                            onClick={() => updateRow(emp, { check_in_time: nowHHMM() })}
                            className="rounded-lg border border-slate-200 bg-slate-100 px-1.5 py-1 text-[10px] font-bold text-slate-700 hover:bg-slate-200"
                          >
                            الآن
                          </button>
                          <span className="text-slate-300">|</span>
                          <input
                            type="time"
                            value={row.check_out_time}
                            onChange={(e) => updateRow(emp, { check_out_time: e.target.value })}
                            className="app-input w-24 py-1 text-xs"
                          />
                        </div>
                      </td>
                      <td>
                        <input
                          type="text"
                          value={row.notes}
                          onChange={(e) => updateRow(emp, { notes: e.target.value })}
                          placeholder="ملاحظة..."
                          className="app-input w-36 py-1 text-xs"
                        />
                      </td>
                      <td>
                        <button
                          type="button"
                          onClick={() => void handleSaveOne(emp)}
                          disabled={upsertAttendance.isPending}
                          className={`app-btn app-btn-sm ${
                            saved
                              ? 'border border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                              : 'app-btn-primary'
                          }`}
                        >
                          {saved ? 'تحديث' : 'حفظ'}
                        </button>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>

          <div className="md:hidden">
            <MobileCardsGrid>
              {activeEmployees.map((emp) => {
                const row = getRow(emp)
                const sahraDisabled = row.status === 'absent' || row.status === 'excused'
                return (
                  <MobileCard key={emp.id}>
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <button
                          type="button"
                          onClick={() => onSelectEmployee(emp.id)}
                          className="font-extrabold text-[#1a4971] hover:underline text-sm text-start"
                        >
                          {emp.full_name}
                        </button>
                        <p className="text-xs text-slate-500">{emp.job_title}</p>
                      </div>
                      <select
                        value={row.status}
                        onChange={(e) => updateRow(emp, { status: e.target.value as AttendanceStatus })}
                        className="app-select w-auto py-1 text-xs"
                      >
                        {(Object.keys(ATTENDANCE_STATUS_LABELS) as AttendanceStatus[]).map((k) => (
                          <option key={k} value={k}>
                            {ATTENDANCE_STATUS_LABELS[k]}
                          </option>
                        ))}
                      </select>
                    </div>
                    <MobileCardRow
                      label="سهرة اليوم"
                      value={
                        <button
                          type="button"
                          disabled={sahraDisabled}
                          onClick={() => updateRow(emp, { has_sahra: !row.has_sahra })}
                          className={`inline-flex items-center gap-1 rounded-full border px-3 py-1 text-xs font-extrabold disabled:opacity-40 ${
                            row.has_sahra
                              ? 'border-indigo-400 bg-indigo-600 text-white'
                              : 'border-slate-200 bg-white text-slate-600'
                          }`}
                        >
                          {row.has_sahra ? '✓ 🌙 سهرة' : '🌙 تسجيل سهرة'}
                        </button>
                      }
                    />
                    <MobileCardRow
                      label="ملاحظة"
                      value={
                        <input
                          type="text"
                          value={row.notes}
                          onChange={(e) => updateRow(emp, { notes: e.target.value })}
                          placeholder="اختياري..."
                          className="app-input w-40 py-1 text-xs"
                        />
                      }
                    />
                    <div className="flex justify-end pt-2 border-t border-slate-100">
                      <button
                        type="button"
                        onClick={() => void handleSaveOne(emp)}
                        className="app-btn app-btn-sm app-btn-primary"
                      >
                        حفظ
                      </button>
                    </div>
                  </MobileCard>
                )
              })}
            </MobileCardsGrid>
          </div>
        </>
      )}
    </div>
  )
}
