import { fromPiastres, getTodayISO, toPiastres } from '@/shared/lib/format'
import type { AttendanceLogRow, EmployeeRow } from './hr.types'

/** Daily rate based on a 30-day payroll month. */
export function calcDailyRate(baseSalary: number): number {
  return fromPiastres(Math.round(toPiastres(baseSalary) / 30))
}

/** Attendance-earned salary: ROUND((base_salary / 30) * present_days, 2). */
export function calcAttendanceEarned(baseSalary: number, presentDays: number): number {
  const days = Math.max(0, Number(presentDays) || 0)
  return fromPiastres(Math.round((toPiastres(baseSalary) * days) / 30))
}

function parseLocalISO(iso: string): Date | null {
  const parts = iso.slice(0, 10).split('-').map(Number)
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) return null
  return new Date(parts[0], parts[1] - 1, parts[2])
}

function formatLocalISO(d: Date): string {
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

/** Returns true if the given YYYY-MM-DD date string falls on a Friday (DOW = 5). */
export function isFridayISO(iso: string): boolean {
  const d = parseLocalISO(iso)
  return d !== null && d.getDay() === 5
}

/**
 * Counts unlogged Fridays in `[fromDate, toDate]` (capped at today and bounded by
 * employee hire/termination dates). Fridays that already have an attendance_logs
 * row are skipped so they are never double-counted.
 */
export function countUnloggedFridays(
  logs: Pick<AttendanceLogRow, 'work_date'>[],
  employee: Pick<EmployeeRow, 'hire_date' | 'termination_date'> | null | undefined,
  fromDate?: string,
  toDate?: string,
): number {
  const today = getTodayISO()

  // Determine effective start date
  let effStart = fromDate
  if (!effStart) {
    if (employee?.hire_date) {
      effStart = employee.hire_date
    } else if (logs.length > 0) {
      // Earliest logged date so "all time" stays grounded to actual tracking
      effStart = logs.reduce(
        (min, l) => (l.work_date < min ? l.work_date : min),
        logs[0].work_date,
      )
    } else {
      return 0
    }
  } else if (employee?.hire_date && employee.hire_date > effStart) {
    effStart = employee.hire_date
  }

  // Determine effective end date (capped at today and termination_date)
  let effEnd = toDate && toDate < today ? toDate : today
  if (employee?.termination_date && employee.termination_date < effEnd) {
    effEnd = employee.termination_date
  }

  const startD = parseLocalISO(effStart)
  const endD = parseLocalISO(effEnd)
  if (!startD || !endD || startD > endD) return 0

  const loggedDates = new Set(logs.map((l) => l.work_date))
  let count = 0
  const cursor = new Date(startD.getFullYear(), startD.getMonth(), startD.getDate())

  // Advance to the first Friday >= startD
  const deltaToFriday = (5 - cursor.getDay() + 7) % 7
  cursor.setDate(cursor.getDate() + deltaToFriday)

  while (cursor <= endD) {
    const iso = formatLocalISO(cursor)
    if (!loggedDates.has(iso)) count += 1
    cursor.setDate(cursor.getDate() + 7)
  }

  return count
}
