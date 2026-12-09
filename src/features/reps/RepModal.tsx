import { useState } from 'react'
import Modal from '@/shared/ui/Modal'
import { normalizeUsername, validatePassword } from '@/shared/lib/authValidation'
import type { RepSubmitValues } from '@/features/reps/reps.types'

export interface RepModalInitialValues {
  id?: string
  name: string
  email?: string | null
  username?: string | null
  phone?: string | null
  notes?: string | null
  monthly_target?: number | null
  is_active?: boolean
  is_linked?: boolean
  user_id?: string | null
}

interface RepModalProps {
  initialValues?: RepModalInitialValues | null
  onClose: () => void
  onSubmit: (values: RepSubmitValues) => Promise<void>
  onResetPassword?: (targetUserId: string, newPassword: string) => Promise<void>
}

function PasswordInput({
  id,
  value,
  onChange,
  autoComplete,
  placeholder,
  disabled,
}: {
  id: string
  value: string
  onChange: (value: string) => void
  autoComplete: string
  placeholder?: string
  disabled?: boolean
}) {
  const [visible, setVisible] = useState(false)

  return (
    <div className="relative">
      <input
        id={id}
        type={visible ? 'text' : 'password'}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder ?? '••••••••'}
        dir="ltr"
        autoComplete={autoComplete}
        disabled={disabled}
        className="app-input text-start pe-10 font-mono"
      />
      <button
        type="button"
        onClick={() => setVisible((current) => !current)}
        tabIndex={-1}
        className="absolute inset-y-0 end-0 pe-3 flex items-center text-slate-400 hover:text-slate-600 transition-colors"
        aria-label={visible ? 'إخفاء كلمة المرور' : 'إظهار كلمة المرور'}
        title={visible ? 'إخفاء كلمة المرور' : 'إظهار كلمة المرور'}
      >
        {visible ? (
          <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M13.875 18.825A10.05 10.05 0 0112 19c-4.478 0-8.268-2.943-9.543-7a9.97 9.97 0 011.563-3.029m5.858.908a3 3 0 114.243 4.243M9.878 9.878l4.242 4.242M9.88 9.88l-3.29-3.29m7.532 7.532l3.29 3.29M3 3l18 18" />
          </svg>
        ) : (
          <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z" />
          </svg>
        )}
      </button>
    </div>
  )
}

export default function RepModal({
  initialValues,
  onClose,
  onSubmit,
  onResetPassword,
}: RepModalProps) {
  const [name, setName] = useState(initialValues?.name || '')
  const [phone, setPhone] = useState(initialValues?.phone || '')
  const [target, setTarget] = useState(
    initialValues?.monthly_target != null ? String(initialValues.monthly_target) : ''
  )
  const [notes, setNotes] = useState(initialValues?.notes || '')
  const [isActive, setIsActive] = useState(initialValues?.is_active ?? true)
  const [username, setUsername] = useState(initialValues?.username || '')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)

  const [resetPassword, setResetPassword] = useState('')
  const [resetConfirm, setResetConfirm] = useState('')
  const [resetError, setResetError] = useState('')
  const [resetMessage, setResetMessage] = useState('')
  const [resetLoading, setResetLoading] = useState(false)

  const isEditing = Boolean(initialValues?.id)
  const isLinked = Boolean(initialValues?.is_linked)

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')

    if (!name.trim()) {
      setError('يرجى إدخال اسم المندوب')
      return
    }

    if (target.trim() && (!Number.isFinite(Number(target)) || Number(target) < 0)) {
      setError('يرجى إدخال هدف شهري صحيح')
      return
    }

    let normalizedUsername: string | null = null
    if (!isLinked) {
      const typedUsername = username.trim().toLowerCase()
      const initialUsername = (initialValues?.username || '').trim().toLowerCase()
      const usernameChanged = typedUsername !== initialUsername
      // New reps always provision. When editing, only touch auth when the
      // manager actually supplies a password or changes the username.
      const shouldProvision = !isEditing || usernameChanged || Boolean(password)

      if (!isEditing && !typedUsername) {
        setError('أدخل اسم مستخدم وكلمة مرور مؤقتة لإنشاء حساب دخول للمندوب')
        return
      }

      if (shouldProvision) {
        try {
          normalizedUsername = normalizeUsername(username)
        } catch (validationError) {
          setError(validationError instanceof Error ? validationError.message : 'اسم المستخدم غير صحيح')
          return
        }

        try {
          validatePassword(password)
        } catch (validationError) {
          setError(validationError instanceof Error ? validationError.message : 'كلمة المرور غير صحيحة')
          return
        }
      }
    }

    setLoading(true)
    try {
      await onSubmit({
        name: name.trim(),
        phone: phone.trim() || null,
        notes: notes.trim() || null,
        monthly_target: target.trim() ? Number(target) : 0,
        is_active: isActive,
        ...(normalizedUsername ? { username: normalizedUsername, password } : {}),
      })
      onClose()
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'حدث خطأ أثناء حفظ بيانات المندوب')
    } finally {
      setLoading(false)
    }
  }

  const handleResetPassword = async () => {
    if (!onResetPassword || !initialValues?.user_id) return

    setResetError('')
    setResetMessage('')

    try {
      validatePassword(resetPassword)
    } catch (validationError) {
      setResetError(validationError instanceof Error ? validationError.message : 'كلمة المرور غير صحيحة')
      return
    }

    if (resetPassword !== resetConfirm) {
      setResetError('كلمتا المرور غير متطابقتين')
      return
    }

    setResetLoading(true)
    try {
      await onResetPassword(initialValues.user_id, resetPassword)
      setResetPassword('')
      setResetConfirm('')
      setResetMessage('تم إعادة تعيين كلمة المرور بنجاح')
    } catch (err: unknown) {
      setResetError(err instanceof Error ? err.message : 'تعذر إعادة تعيين كلمة المرور')
    } finally {
      setResetLoading(false)
    }
  }

  return (
    <Modal
      title={isEditing ? 'تعديل بيانات المندوب' : 'إضافة مندوب جديد وحساب دخول'}
      onClose={onClose}
    >
      <form onSubmit={handleSubmit} className="space-y-4 text-sm" dir="rtl">
        <div>
          <label htmlFor="rep-name" className="block text-xs font-bold text-slate-700 mb-1.5">
            اسم المندوب <span className="text-rose-500">*</span>
          </label>
          <input
            id="rep-name"
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="مثال: أحمد محمود"
            className="app-input"
            autoComplete="off"
            required
          />
        </div>

        <div>
          <label htmlFor="rep-phone" className="block text-xs font-bold text-slate-700 mb-1.5">
            رقم الهاتف <span className="text-slate-400 font-normal">(اختياري)</span>
          </label>
          <input
            id="rep-phone"
            type="tel"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            placeholder="010xxxxxxxx"
            dir="ltr"
            autoComplete="off"
            className="app-input font-mono"
          />
        </div>

        {isLinked ? (
          <div className="rounded-2xl border border-emerald-200 bg-emerald-50/70 p-4 space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-emerald-900">حساب الدخول</span>
              <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-700">
                مرتبط
              </span>
            </div>
            <div className="text-sm font-mono text-emerald-900" dir="ltr">
              {initialValues?.username || '—'}
            </div>
            <p className="text-[11px] text-emerald-800/80 leading-relaxed">
              اسم المستخدم ثابت. يمكنك إعادة تعيين كلمة المرور من القسم أدناه.
            </p>
          </div>
        ) : (
          <div className="rounded-2xl border border-blue-200 bg-blue-50/60 p-4 space-y-4">
            <div>
              <label htmlFor="rep-username" className="block text-xs font-bold text-slate-700 mb-1.5">
                اسم المستخدم {!isEditing && <span className="text-rose-500">*</span>}
              </label>
              <input
                id="rep-username"
                type="text"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="ahmed.saleh"
                dir="ltr"
                autoComplete="off"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                className="app-input font-mono text-start"
              />
              <p className="text-[11px] text-slate-500 mt-1">
                من 3 إلى 30 حرفاً: حروف إنجليزية صغيرة أو أرقام أو . _ - فقط.
              </p>
            </div>

            <div>
              <label htmlFor="rep-password" className="block text-xs font-bold text-slate-700 mb-1.5">
                كلمة المرور المؤقتة {!isEditing && <span className="text-rose-500">*</span>}
              </label>
              <PasswordInput
                id="rep-password"
                value={password}
                onChange={setPassword}
                autoComplete="new-password"
              />
              <p className="text-[11px] text-slate-500 mt-1">
                8 أحرف على الأقل. سلّمها للمندوب ليغيّرها بعد أول دخول.
              </p>
            </div>

            {isEditing && (
              <p className="text-[11px] text-blue-800/80 leading-relaxed">
                اترك اسم المستخدم وكلمة المرور فارغين لتحديث البيانات فقط دون إنشاء حساب دخول.
              </p>
            )}
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label htmlFor="rep-target" className="block text-xs font-bold text-slate-700 mb-1.5">
              الهدف الشهري <span className="text-slate-400 font-normal">(اختياري)</span>
            </label>
            <input
              id="rep-target"
              type="number"
              min="0"
              step="0.01"
              value={target}
              onChange={(e) => setTarget(e.target.value)}
              placeholder="0.00"
              dir="ltr"
              className="app-input font-mono text-end"
            />
          </div>
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1.5">حالة الحساب</label>
            <button
              type="button"
              onClick={() => setIsActive((v) => !v)}
              aria-pressed={isActive}
              className={`app-input flex items-center justify-between text-start ${
                isActive ? 'text-emerald-700' : 'text-slate-500'
              }`}
            >
              <span className="font-bold">{isActive ? 'نشط' : 'موقوف'}</span>
              <span
                className={`w-9 h-5 rounded-full relative transition-colors ${
                  isActive ? 'bg-emerald-500' : 'bg-slate-300'
                }`}
              >
                <span
                  className={`absolute top-0.5 w-4 h-4 rounded-full bg-white shadow transition-all ${
                    isActive ? 'start-[18px]' : 'start-[2px]'
                  }`}
                />
              </span>
            </button>
            <p className="text-[11px] text-slate-500 mt-1">
              المندوب الموقوف يفقد صلاحية الدخول ولا يُفترض تعيين عملاء جدد له.
            </p>
          </div>
        </div>

        <div>
          <label htmlFor="rep-notes" className="block text-xs font-bold text-slate-700 mb-1.5">
            ملاحظات <span className="text-slate-400 font-normal">(اختياري)</span>
          </label>
          <textarea
            id="rep-notes"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            rows={3}
            placeholder="ملاحظات داخلية عن المندوب، منطقته، أو شروط عمله..."
            className="app-textarea resize-none leading-relaxed"
          />
        </div>

        {isLinked && onResetPassword && initialValues?.user_id && (
          <div className="rounded-2xl border border-amber-200 bg-amber-50/60 p-4 space-y-3">
            <div>
              <h3 className="text-xs font-bold text-amber-900">إعادة تعيين كلمة المرور</h3>
              <p className="text-[11px] text-amber-800/80 mt-0.5 leading-relaxed">
                عيّن كلمة مرور مؤقتة جديدة وسلّمها للمندوب. لا يمكنه استعادتها بنفسه.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor="rep-reset-password" className="block text-[11px] font-bold text-slate-700 mb-1">
                  كلمة المرور الجديدة
                </label>
                <PasswordInput
                  id="rep-reset-password"
                  value={resetPassword}
                  onChange={setResetPassword}
                  autoComplete="new-password"
                />
              </div>
              <div>
                <label htmlFor="rep-reset-confirm" className="block text-[11px] font-bold text-slate-700 mb-1">
                  تأكيد كلمة المرور
                </label>
                <PasswordInput
                  id="rep-reset-confirm"
                  value={resetConfirm}
                  onChange={setResetConfirm}
                  autoComplete="new-password"
                />
              </div>
            </div>

            {resetError && (
              <p role="alert" className="text-[11px] font-semibold text-rose-700">{resetError}</p>
            )}
            {resetMessage && (
              <p role="status" className="text-[11px] font-semibold text-emerald-700">{resetMessage}</p>
            )}

            <button
              type="button"
              onClick={() => { void handleResetPassword() }}
              disabled={resetLoading || !resetPassword || !resetConfirm}
              className="app-btn app-btn-info w-full py-2 text-xs font-bold disabled:opacity-50"
            >
              {resetLoading ? 'جاري إعادة التعيين...' : 'إعادة تعيين كلمة المرور'}
            </button>
          </div>
        )}

        {error && (
          <div
            role="alert"
            className="bg-rose-50 text-rose-700 p-3 rounded-xl border border-rose-200 text-xs font-medium flex items-center gap-2"
          >
            <svg className="w-4 h-4 shrink-0 text-rose-600" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" /></svg>
            <span>{error}</span>
          </div>
        )}

        <div className="flex justify-end gap-2.5 pt-3 border-t border-slate-100">
          <button
            type="button"
            onClick={onClose}
            className="app-btn app-btn-ghost px-5"
          >
            إلغاء
          </button>
          <button
            type="submit"
            disabled={loading}
            className="app-btn app-btn-primary px-6 font-bold"
          >
            {loading ? 'جاري الحفظ...' : isEditing ? 'تحديث البيانات' : 'حفظ وإضافة المندوب'}
          </button>
        </div>
      </form>
    </Modal>
  )
}
