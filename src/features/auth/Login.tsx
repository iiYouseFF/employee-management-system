import { useState } from 'react'
import { supabase } from '@/shared/lib/supabase'
import { toInternalEmail } from '@/shared/lib/authValidation'

interface AuthErrorLike {
  message?: string
  status?: number
}

const CURRENT_YEAR = new Date().getFullYear()

function mapSignInError(error: AuthErrorLike): string {
  const message = (error.message || '').toLowerCase()

  if (message.includes('invalid login credentials')) {
    return 'اسم المستخدم أو كلمة المرور غير صحيحة'
  }
  if (message.includes('email not confirmed')) {
    return 'الحساب غير مفعّل. تواصل مع المدير لتفعيله.'
  }
  if (message.includes('banned') || message.includes('user is banned')) {
    return 'هذا الحساب موقوف. تواصل مع المدير.'
  }
  if (error.status === 429 || message.includes('rate limit') || message.includes('too many')) {
    return 'محاولات كثيرة. انتظر قليلاً ثم حاول مرة أخرى.'
  }
  if (
    message.includes('failed to fetch') ||
    message.includes('network') ||
    message.includes('fetch')
  ) {
    return 'تعذر الاتصال بالخادم. تحقق من الإنترنت وحاول مرة أخرى.'
  }

  return 'تعذر تسجيل الدخول. حاول مرة أخرى أو تواصل مع المدير.'
}

export default function Login() {
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')

    let email: string
    try {
      email = toInternalEmail(username)
    } catch (validationError) {
      setError(validationError instanceof Error ? validationError.message : 'اسم المستخدم غير صحيح')
      return
    }

    if (!password) {
      setError('أدخل كلمة المرور')
      return
    }

    setLoading(true)
    try {
      const { error: signInError } = await supabase.auth.signInWithPassword({ email, password })

      if (signInError) {
        setError(mapSignInError(signInError))
        return
      }
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="relative min-h-screen bg-page-bg flex items-center justify-center p-4 overflow-hidden" dir="rtl">
      {/* Decorative ambient background glows */}
      <div className="absolute -top-40 -start-40 w-96 h-96 bg-primary-300/20 rounded-full blur-3xl pointer-events-none" />
      <div className="absolute -bottom-40 -end-40 w-96 h-96 bg-primary-500/10 rounded-full blur-3xl pointer-events-none" />

      <div className="relative w-full max-w-md animate-fade-in-up">
        <div className="app-card p-8 sm:p-10 shadow-modal border-slate-200/80">
          <div className="text-center mb-8">
            <div className="inline-flex items-center justify-center h-16 w-16 rounded-2xl bg-gradient-to-br from-primary-600 via-primary-700 to-primary-900 text-white font-extrabold text-2xl shadow-glow mb-4">
              م
            </div>
            <h1 className="text-2xl font-extrabold text-slate-800 tracking-tight">
              نظام إدارة المبيعات والحسابات
            </h1>
            <p className="text-slate-500 text-sm mt-1.5 font-medium">
              تسجيل الدخول إلى حسابك للمتابعة
            </p>
          </div>

          {error && (
            <div
              role="alert"
              aria-live="polite"
              className="mb-6 p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-sm font-medium flex items-center gap-2 animate-slide-in"
            >
              <svg className="w-5 h-5 shrink-0 text-rose-600" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
              </svg>
              <p className="flex-1">{error}</p>
            </div>
          )}

          <form onSubmit={handleLogin} className="space-y-5" aria-busy={loading}>
            <div>
              <label
                htmlFor="login-username"
                className="block text-xs font-bold text-slate-700 mb-1.5 uppercase tracking-wide"
              >
                اسم المستخدم
              </label>
              <input
                id="login-username"
                type="text"
                value={username}
                onChange={(e) => {
                  setUsername(e.target.value)
                  setError('')
                }}
                className="app-input text-start"
                placeholder="username"
                dir="ltr"
                autoComplete="username"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                required
              />
              <p className="text-[11px] text-slate-400 mt-1.5">
                أدخل اسم المستخدم الذي أنشأه المدير لك
              </p>
            </div>

            <div>
              <label
                htmlFor="login-password"
                className="block text-xs font-bold text-slate-700 mb-1.5 uppercase tracking-wide"
              >
                كلمة المرور
              </label>
              <div className="relative">
                <input
                  id="login-password"
                  type={showPassword ? 'text' : 'password'}
                  value={password}
                  onChange={(e) => {
                    setPassword(e.target.value)
                    setError('')
                  }}
                  className="app-input text-start pe-10"
                  placeholder="••••••••"
                  dir="ltr"
                  autoComplete="current-password"
                  required
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((value) => !value)}
                  tabIndex={-1}
                  className="absolute inset-y-0 end-0 pe-3 flex items-center text-slate-400 hover:text-slate-600 transition-colors"
                  aria-label={showPassword ? 'إخفاء كلمة المرور' : 'إظهار كلمة المرور'}
                  title={showPassword ? 'إخفاء كلمة المرور' : 'إظهار كلمة المرور'}
                >
                  {showPassword ? (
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

            <div className="pt-2">
              <button
                type="submit"
                disabled={loading}
                aria-busy={loading}
                className="app-btn app-btn-primary w-full py-3 text-base shadow-card font-bold hover:shadow-card-hover"
              >
                {loading ? (
                  <span className="inline-flex items-center gap-2">
                    <span className="h-4 w-4 border-2 border-white/30 border-t-white rounded-full animate-spin" aria-hidden="true" />
                    <span>جاري التحقق...</span>
                  </span>
                ) : (
                  'تسجيل الدخول'
                )}
              </button>
            </div>
          </form>

          <p className="text-center text-xs text-slate-500 mt-5 leading-relaxed">
            نسيت كلمة المرور؟ تواصل مع المدير لإعادة تعيينها.
          </p>
        </div>

        <p className="text-center text-xs text-slate-400 mt-6 font-medium">
          نظام المبيعات والحسابات التراكمية {CURRENT_YEAR}
        </p>
      </div>
    </div>
  )
}
