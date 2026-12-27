import { useMemo, useState } from 'react'
import Modal from '@/shared/ui/Modal'
import { MobileCard, MobileCardRow, MobileCardsGrid } from '@/shared/ui/MobileCards'
import { formatNumber, getTodayISO } from '@/shared/lib/format'
import {
  ATTENDANCE_STATUS_LABELS,
  type AttendanceLogRow,
  type AttendanceStatus,
  type EmployeeRow,
} from '../hr.types'
import { useDeleteAttendanceLog, useEmployeeAttendanceHistory, useUpsertAttendance } from '../useHr'
import { countUnloggedFridays } from '../hrAttendanceUtils'

interface EmployeeAttendanceHistoryTabProps {
  employee: EmployeeRow
  showToast: (message: string) => void
}

type RangePreset = 'this_month' | 'last_month' | 'last_90' | 'all' | 'custom'
type StatusFilter = 'all' | AttendanceStatus | 'sahra'

const STATUS_BADGE: Record<AttendanceStatus, string> = {
  present: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  late: 'bg-amber-50 text-amber-800 border-amber-200',
  absent: 'bg-rose-50 text-rose-800 border-rose-200',
  excused: 'bg-slate-100 text-slate-700 border-slate-200',
}

function toISODate(d: Date): string {
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

function rangeForPreset(preset: RangePreset): { from?: string; to?: string } {
  const now = new Date()
  if (preset === 'this_month') {
    const start = new Date(now.getFullYear(), now.getMonth(), 1)
    const end = new Date(now.getFullYear(), now.getMonth() + 1, 0)
    return { from: toISODate(start), to: toISODate(end) }
  }
  if (preset === 'last_month') {
    const start = new Date(now.getFullYear(), now.getMonth() - 1, 1)
    const end = new Date(now.getFullYear(), now.getMonth(), 0)
    return { from: toISODate(start), to: toISODate(end) }
  }
  if (preset === 'last_90') {
    const start = new Date(now)
    start.setDate(start.getDate() - 90)
    return { from: toISODate(start), to: toISODate(now) }
  }
  return {}
}

function arabicWeekday(isoDate: string): string {
  const parts = isoDate.split('-').map(Number)
  if (parts.length !== 3) return ''
  const d = new Date(parts[0], parts[1] - 1, parts[2])
  return d.toLocaleDateString('ar-EG', { weekday: 'long' })
}

interface DayEditState {
  id?: string
  work_date: string
  status: AttendanceStatus
  has_sahra: boolean
  check_in_time: string
  check_out_time: string
  notes: string
}

export default function EmployeeAttendanceHistoryTab({
  employee,
  showToast,
}: EmployeeAttendanceHistoryTabProps) {
  const [preset, setPreset] = useState<RangePreset>('this_month')
  const [customFrom, setCustomFrom] = useState(() => rangeForPreset('this_month').from || '')
  const [customTo, setCustomTo] = useState(() => rangeForPreset('this_month').to || '')
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all')
  const [editing, setEditing] = useState<DayEditState | null>(null)

  const bounds = useMemo(() => {
    if (preset === 'custom') {
      return { from: customFrom || undefined, to: customTo || undefined }
    }
    return rangeForPreset(preset)
  }, [preset, customFrom, customTo])

  const { data: logs = [], isLoading, isError, refetch } = useEmployeeAttendanceHistory(
    employee.id,
    bounds.from,
    bounds.to,
  )
  const upsertAttendance = useUpsertAttendance()
  const deleteLog = useDeleteAttendanceLog()

  const stats = useMemo(() => {
    let present = 0
    let absent = 0
    let late = 0
    let excused = 0
    let sahra = 0
    for (const l of logs) {
      if (l.status === 'present') present += 1
      else if (l.status === 'late') {
        present += 1
        late += 1
      } else if (l.status === 'absent') absent += 1
      else if (l.status === 'excused') excused += 1
      if (l.has_sahra) sahra += 1
    }
    const autoFridays = countUnloggedFridays(logs, employee, bounds.from, bounds.to)
    present += autoFridays
    const total = logs.length + autoFridays
    const rate = total > 0 ? Math.round((present / total) * 100) : 0
    return { present, autoFridays, absent, late, excused, sahra, total, rate }
  }, [logs, employee, bounds.from, bounds.to])

  const filteredLogs = useMemo(() => {
    if (statusFilter === 'all') return logs
    if (statusFilter === 'sahra') return logs.filter((l) => l.has_sahra)
    return logs.filter((l) => l.status === statusFilter)
  }, [logs, statusFilter])

  const openNewDay = () => {
    setEditing({
      work_date: getTodayISO(),
      status: 'present',
      has_sahra: false,
      check_in_time: '',
      check_out_time: '',
      notes: '',
    })
  }

  const openEditDay = (log: AttendanceLogRow) => {
    setEditing({
      id: log.id,
      work_date: log.work_date,
      status: log.status,
      has_sahra: Boolean(log.has_sahra),
      check_in_time: log.check_in_time ? log.check_in_time.slice(0, 5) : '',
      check_out_time: log.check_out_time ? log.check_out_time.slice(0, 5) : '',
      notes: log.notes || '',
    })
  }

  const handleSaveDay = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!editing) return
    try {
      await upsertAttendance.mutateAsync([
        {
          employee_id: employee.id,
          work_date: editing.work_date,
          status: editing.status,
          has_sahra: editing.has_sahra,
          check_in_time: editing.check_in_time ? `${editing.check_in_time}:00` : null,
          check_out_time: editing.check_out_time ? `${editing.check_out_time}:00` : null,
          late_minutes: 0,
          notes: editing.notes || null,
        },
      ])
      showToast('تم حفظ سجل اليوم بنجاح')
      setEditing(null)
    } catch {
      showToast('تعذر حفظ سجل اليوم')
    }
  }

  const handleDeleteDay = async () => {
    if (!editing?.id) return
    try {
      await deleteLog.mutateAsync({
        id: editing.id,
        employeeId: employee.id,
        workDate: editing.work_date,
      })
      showToast('تم حذف سجل اليوم')
      setEditing(null)
    } catch {
      showToast('تعذر حذف سجل اليوم')
    }
  }

  return (
    <div className="space-y-4">
      {/* Period & Filter Controls */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex flex-wrap items-center gap-1 rounded-xl bg-white border border-slate-200 p-1">
            {(
              [
                ['this_month', 'هذا الشهر'],
                ['last_month', 'الشهر السابق'],
                ['last_90', 'آخر 90 يوم'],
                ['all', 'الكل'],
                ['custom', 'مخصص'],
              ] as [RangePreset, string][]
            ).map(([k, label]) => (
              <button
                key={k}
                type="button"
                onClick={() => setPreset(k)}
                className={`rounded-lg px-2.5 py-1 text-xs font-bold transition-colors ${
                  preset === k
                    ? 'bg-[#1a4971] text-white'
                    : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {preset === 'custom' && (
            <div className="flex flex-wrap items-center gap-1.5">
              <input
                type="date"
                value={customFrom}
                onChange={(e) => setCustomFrom(e.target.value)}
                className="app-input w-auto py-1 text-xs"
              />
              <span className="text-xs text-slate-500">إلى</span>
              <input
                type="date"
                value={customTo}
                onChange={(e) => setCustomTo(e.target.value)}
                className="app-input w-auto py-1 text-xs"
              />
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as StatusFilter)}
            className="app-select w-auto py-1.5 text-xs font-bold"
          >
            <option value="all">كل الحالات</option>
            <option value="present">حاضر</option>
            <option value="absent">غائب</option>
            <option value="late">متأخر</option>
            <option value="excused">إجازة</option>
            <option value="sahra">سهرات فقط</option>
          </select>
          <button
            type="button"
            onClick={openNewDay}
            className="app-btn app-btn-sm app-btn-primary"
          >
            + تسجيل يوم
          </button>
        </div>
      </div>

      {/* Period Summary Pills */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
        <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-3">
          <div className="text-[11px] font-bold text-emerald-700">أيام الحضور</div>
          <div className="text-lg font-black text-emerald-900 font-num tabular-nums">{formatNumber(stats.present)}</div>
          {stats.autoFridays > 0 && (
            <div className="text-[10px] font-semibold text-emerald-700">
              +{formatNumber(stats.autoFridays)} جمعة تلقائي
            </div>
          )}
        </div>
        <div className="rounded-xl border border-rose-200 bg-rose-50/70 p-3">
          <div className="text-[11px] font-bold text-rose-700">أيام الغياب</div>
          <div className="text-lg font-black text-rose-900 font-num tabular-nums">{formatNumber(stats.absent)}</div>
        </div>
        <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-3">
          <div className="text-[11px] font-bold text-amber-700">تأخير</div>
          <div className="text-lg font-black text-amber-900 font-num tabular-nums">{formatNumber(stats.late)}</div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
          <div className="text-[11px] font-bold text-slate-600">إجازة</div>
          <div className="text-lg font-black text-slate-900 font-num tabular-nums">{formatNumber(stats.excused)}</div>
        </div>
        <div className="rounded-xl border border-indigo-200 bg-indigo-50/70 p-3">
          <div className="text-[11px] font-bold text-indigo-700">السهرات</div>
          <div className="text-lg font-black text-indigo-900 font-num tabular-nums">{formatNumber(stats.sahra)}</div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-3">
          <div className="text-[11px] font-bold text-slate-500">نسبة الالتزام</div>
          <div className="text-lg font-black text-slate-900 font-num tabular-nums">{formatNumber(stats.rate)}%</div>
        </div>
      </div>

      {isLoading && (
        <div className="py-10 text-center text-sm text-slate-500">جاري تحميل سجل الحضور والغياب...</div>
      )}

      {!isLoading && isError && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 p-4 flex items-center justify-between gap-3 text-xs text-rose-800">
          <span>تعذر تحميل سجل الحضور والغياب.</span>
          <button type="button" onClick={() => void refetch()} className="app-btn app-btn-sm app-btn-ghost">
            إعادة المحاولة
          </button>
        </div>
      )}

      {!isLoading && !isError && filteredLogs.length === 0 && (
        <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50 p-8 text-center text-xs text-slate-500">
          لا توجد سجلات حضور أو غياب مطابقة للفترة والفلتر المختار.
        </div>
      )}

      {!isLoading && !isError && filteredLogs.length > 0 && (
        <>
          <div className="hidden md:block overflow-x-auto rounded-xl border border-slate-200 bg-white">
            <table className="app-table w-full text-xs">
              <thead>
                <tr>
                  <th>التاريخ</th>
                  <th>اليوم</th>
                  <th>الحالة</th>
                  <th>سهرة</th>
                  <th>حضور / انصراف</th>
                  <th>ملاحظات</th>
                  <th>إجراء</th>
                </tr>
              </thead>
              <tbody>
                {filteredLogs.map((log) => (
                  <tr key={log.id} className={log.status === 'absent' ? 'bg-rose-50/30' : undefined}>
                    <td className="font-num tabular-nums font-bold text-slate-900">{log.work_date}</td>
                    <td className="text-slate-600">{arabicWeekday(log.work_date)}</td>
                    <td>
                      <span className={`inline-flex rounded-full border px-2 py-0.5 text-[11px] font-bold ${STATUS_BADGE[log.status]}`}>
                        {ATTENDANCE_STATUS_LABELS[log.status]}
                      </span>
                    </td>
                    <td>
                      {log.has_sahra ? (
                        <span className="inline-flex items-center gap-1 rounded-full border border-indigo-200 bg-indigo-50 px-2.5 py-0.5 text-[11px] font-extrabold text-indigo-800">
                          🌙 سهرة
                        </span>
                      ) : (
                        <span className="text-slate-300">—</span>
                      )}
                    </td>
                    <td className="font-num tabular-nums text-slate-600">
                      {log.check_in_time ? log.check_in_time.slice(0, 5) : '—'}
                      {' / '}
                      {log.check_out_time ? log.check_out_time.slice(0, 5) : '—'}
                    </td>
                    <td className="text-slate-600 max-w-xs truncate">{log.notes || '—'}</td>
                    <td>
                      <button
                        type="button"
                        onClick={() => openEditDay(log)}
                        className="app-btn app-btn-sm border border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                      >
                        تعديل
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="md:hidden">
            <MobileCardsGrid>
              {filteredLogs.map((log) => (
                <MobileCard key={log.id}>
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <div className="font-bold text-sm text-slate-900 font-num tabular-nums">{log.work_date}</div>
                      <div className="text-[11px] text-slate-500">{arabicWeekday(log.work_date)}</div>
                    </div>
                    <div className="flex items-center gap-1.5">
                      {log.has_sahra && (
                        <span className="inline-flex items-center gap-1 rounded-full border border-indigo-200 bg-indigo-50 px-2 py-0.5 text-[11px] font-extrabold text-indigo-800">
                          🌙 سهرة
                        </span>
                      )}
                      <span className={`inline-flex rounded-full border px-2 py-0.5 text-[11px] font-bold ${STATUS_BADGE[log.status]}`}>
                        {ATTENDANCE_STATUS_LABELS[log.status]}
                      </span>
                    </div>
                  </div>
                  {(log.check_in_time || log.check_out_time) && (
                    <MobileCardRow
                      label="حضور / انصراف"
                      value={`${log.check_in_time ? log.check_in_time.slice(0, 5) : '—'} / ${log.check_out_time ? log.check_out_time.slice(0, 5) : '—'}`}
                    />
                  )}
                  {log.notes && <MobileCardRow label="ملاحظات" value={log.notes} />}
                  <div className="flex justify-end pt-2 border-t border-slate-100">
                    <button
                      type="button"
                      onClick={() => openEditDay(log)}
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
        <Modal
          title={editing.id ? `تعديل يوم ${editing.work_date}` : 'تسجيل يوم حضور / غياب / سهرة'}
          onClose={() => setEditing(null)}
        >
          <form onSubmit={handleSaveDay} className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="mb-1 block text-xs font-bold text-slate-700">التاريخ</label>
                <input
                  type="date"
                  required
                  disabled={Boolean(editing.id)}
                  value={editing.work_date}
                  onChange={(e) => setEditing({ ...editing, work_date: e.target.value })}
                  className="app-input w-full text-xs"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold text-slate-700">الحالة</label>
                <select
                  value={editing.status}
                  onChange={(e) => {
                    const nextStatus = e.target.value as AttendanceStatus
                    setEditing({
                      ...editing,
                      status: nextStatus,
                      has_sahra: nextStatus === 'absent' || nextStatus === 'excused' ? false : editing.has_sahra,
                    })
                  }}
                  className="app-select w-full text-xs"
                >
                  {(Object.keys(ATTENDANCE_STATUS_LABELS) as AttendanceStatus[]).map((k) => (
                    <option key={k} value={k}>
                      {ATTENDANCE_STATUS_LABELS[k]}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <label className="flex items-center gap-2.5 rounded-xl border border-indigo-200 bg-indigo-50/60 p-3 text-xs font-bold text-indigo-900 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={editing.has_sahra}
                onChange={(e) => setEditing({ ...editing, has_sahra: e.target.checked })}
                className="h-4 w-4 rounded border-indigo-300"
              />
              <span>🌙 تسجيل سهرة في هذا اليوم (تُحسب بالعدد في نهاية الشهر بدون تسعير)</span>
            </label>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="mb-1 block text-xs font-bold text-slate-700">وقت الحضور (اختياري)</label>
                <input
                  type="time"
                  value={editing.check_in_time}
                  onChange={(e) => setEditing({ ...editing, check_in_time: e.target.value })}
                  className="app-input w-full text-xs"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold text-slate-700">وقت الانصراف (اختياري)</label>
                <input
                  type="time"
                  value={editing.check_out_time}
                  onChange={(e) => setEditing({ ...editing, check_out_time: e.target.value })}
                  className="app-input w-full text-xs"
                />
              </div>
            </div>

            <div>
              <label className="mb-1 block text-xs font-bold text-slate-700">ملاحظات</label>
              <input
                type="text"
                value={editing.notes}
                onChange={(e) => setEditing({ ...editing, notes: e.target.value })}
                className="app-input w-full text-xs"
                placeholder="سبب الغياب أو ملاحظة السهرة..."
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-slate-100">
              {editing.id ? (
                <button
                  type="button"
                  disabled={deleteLog.isPending}
                  onClick={() => void handleDeleteDay()}
                  className="app-btn app-btn-sm app-btn-ghost !text-rose-600 hover:!bg-rose-50"
                >
                  حذف السجل
                </button>
              ) : (
                <span />
              )}
              <div className="flex items-center gap-2">
                <button type="button" onClick={() => setEditing(null)} className="app-btn app-btn-ghost">
                  إلغاء
                </button>
                <button type="submit" disabled={upsertAttendance.isPending} className="app-btn app-btn-primary">
                  {upsertAttendance.isPending ? 'جاري الحفظ...' : 'حفظ'}
                </button>
              </div>
            </div>
          </form>
        </Modal>
      )}
    </div>
  )
}
