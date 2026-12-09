import { useState } from 'react'
import { supabase } from '@/shared/lib/supabase'
import { validatePassword } from '@/shared/lib/authValidation'

interface ChangePasswordModalProps {
  isOpen: boolean
  onClose: () => void
  onSuccess: (message: string) => void
}

function mapPasswordError(message: string): string {
  const text = message.toLowerCase()

  if (text.includes('should be different') || text.includes('same password')) {
    return 'كلمة المرور الجديدة يجب أن تختلف عن الحالية'
  }
  if (text.includes('at least') || text.includes('too short') || text.includes('weak')) {
    return 'كلمة المرور ضعيفة. استخدم 8 أحرف على الأقل.'
  }
  if (text.includes('failed to fetch') || text.includes('network')) {
    return 'تعذر الاتصال بالخادم. تحقق من الإنترنت وحاول مرة أخرى.'
  }

  return 'تعذر تحديث كلمة المرور. حاول مرة أخرى.'
}

function PasswordField({
  id,
  label,
  value,
  onChange,
  autoComplete,
  disabled,
}: {
  id: string
  label: string
  value: string
  onChange: (value: string) => void
  autoComplete: string
  disabled?: boolean
}) {
  const [visible, setVisible] = useState(false)

  return (
    <div>
      <label htmlFor={id} className="block text-xs font-bold text-slate-700 mb-1.5 uppercase tracking-wide">
        {label}
      </label>
      <div className="relative">
        <input
          id={id}
          type={visible ? 'text' : 'password'}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          className="app-input text-start pe-10"
          placeholder="••••••••"
          dir="ltr"
          autoComplete={autoComplete}
          minLength={8}
          disabled={disabled}
          required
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
    </div>
  )
}

export default function ChangePasswordModal({
  isOpen,
  onClose,
  onSuccess,
}: ChangePasswordModalProps) {
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  if (!isOpen) return null

  const resetFields = () => {
    setNewPassword('')
    setConfirmPassword('')
    setError('')
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')

    try {
      validatePassword(newPassword)
    } catch (validationError) {
      setError(validationError instanceof Error ? validationError.message : 'كلمة المرور غير صحيحة')
      return
    }

    if (newPassword !== confirmPassword) {
      setError('كلمتا المرور غير متطابقتين')
      return
    }

    setLoading(true)
    const { error: updateError } = await supabase.auth.updateUser({
      password: newPassword,
    })

    setLoading(false)

    if (updateError) {
      setError(mapPasswordError(updateError.message))
      return
    }

    resetFields()
    onSuccess('تم تغيير كلمة المرور بنجاح')
    onClose()
  }

  const handleClose = () => {
    if (loading) return
    resetFields()
    onClose()
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-sm animate-fade-in"
      dir="rtl"
    >
      <div className="relative w-full max-w-md rounded-2xl bg-white p-6 shadow-modal border border-slate-200">
        <div className="flex items-center justify-between border-b border-slate-100 pb-4 mb-5">
          <div className="flex items-center gap-3">
            <div className="h-10 w-10 rounded-xl bg-primary-50 text-primary-700 flex items-center justify-center">
              <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth="2"
                  d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z"
                />
              </svg>
            </div>
            <div>
              <h2 className="text-base font-bold text-slate-800">تغيير كلمة المرور</h2>
              <p className="text-xs text-slate-500">قم بتعيين كلمة مرور جديدة لحسابك</p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleClose}
            disabled={loading}
            aria-label="إغلاق"
            className="text-slate-400 hover:text-slate-600 p-1 rounded-lg transition-colors"
          >
            <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>

        {error && (
          <div role="alert" aria-live="polite" className="mb-4 p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-semibold flex items-center gap-2">
            <svg className="w-4 h-4 shrink-0 text-rose-600" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth="2"
                d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z"
              />
            </svg>
            <p className="flex-1">{error}</p>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <PasswordField
            id="change-password-new"
            label="كلمة المرور الجديدة"
            value={newPassword}
            onChange={(value) => {
              setNewPassword(value)
              setError('')
            }}
            autoComplete="new-password"
            disabled={loading}
          />

          <PasswordField
            id="change-password-confirm"
            label="تأكيد كلمة المرور الجديدة"
            value={confirmPassword}
            onChange={(value) => {
              setConfirmPassword(value)
              setError('')
            }}
            autoComplete="new-password"
            disabled={loading}
          />

          <p className="text-[11px] text-slate-500">8 أحرف على الأقل.</p>

          <div className="pt-2 flex items-center gap-3">
            <button
              type="submit"
              disabled={loading}
              className="app-btn app-btn-primary flex-1 py-2.5 text-sm font-bold shadow-card hover:shadow-card-hover"
            >
              {loading ? (
                <span className="inline-flex items-center gap-2">
                  <span className="h-4 w-4 border-2 border-white/30 border-t-white rounded-full animate-spin" aria-hidden="true" />
                  <span>جاري الحفظ...</span>
                </span>
              ) : (
                'حفظ كلمة المرور'
              )}
            </button>
            <button
              type="button"
              onClick={handleClose}
              disabled={loading}
              className="app-btn app-btn-ghost py-2.5 text-sm font-semibold text-slate-700 hover:text-slate-900"
            >
              إلغاء
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
