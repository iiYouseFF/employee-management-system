import { supabase } from '@/shared/lib/supabase'

export type StaffAuthAction = 'create_rep' | 'reset_password' | 'set_active'

interface StaffAuthRequest {
  action: StaffAuthAction
  repId?: string
  username?: string
  password?: string
  targetUserId?: string
  newPassword?: string
  active?: boolean
}

const ERROR_MESSAGES: Record<string, string> = {
  UNAUTHORIZED: 'انتهت الجلسة. سجّل الدخول مرة أخرى ثم حاول.',
  FORBIDDEN: 'هذه العملية متاحة للمدير فقط.',
  INVALID_REP: 'بيانات المندوب غير صحيحة.',
  INVALID_TARGET: 'بيانات الحساب غير صحيحة.',
  INVALID_USERNAME:
    'اسم المستخدم يجب أن يكون من 3 إلى 30 حرفاً، ويحتوي على حروف إنجليزية صغيرة أو أرقام أو . _ - فقط.',
  USERNAME_TAKEN: 'اسم المستخدم مستخدم بالفعل. اختر اسماً آخر.',
  WEAK_PASSWORD: 'كلمة المرور يجب أن تكون 8 أحرف على الأقل.',
  REP_NOT_FOUND: 'لم يتم العثور على المندوب أو لا يتبع مؤسستك.',
  REP_ALREADY_LINKED: 'هذا المندوب لديه حساب دخول بالفعل.',
  AUTH_CREATE_FAILED: 'تعذر إنشاء حساب الدخول. تحقق من البيانات وحاول مرة أخرى.',
  LINK_FAILED: 'تم إنشاء الحساب لكن تعذر ربطه بالمندوب. حاول مرة أخرى.',
  PASSWORD_UPDATE_FAILED: 'تعذر تحديث كلمة المرور. حاول مرة أخرى.',
  STATUS_UPDATE_FAILED: 'تعذر تحديث حالة الحساب. حاول مرة أخرى.',
  BAN_UPDATE_FAILED: 'تعذر تحديث حالة حساب الدخول (الإيقاف أو التفعيل). حاول مرة أخرى.',
  MANAGER_ACCOUNT_PROTECTED: 'هذا الحساب حساب مدير، ولا يمكن إدارته من شاشة المناديب.',
  METHOD_NOT_ALLOWED: 'طلب غير مدعوم.',
  INVALID_BODY: 'طلب غير صالح.',
  INVALID_ACTION: 'عملية غير معروفة.',
  SERVER_MISCONFIGURED: 'الخادم غير مهيأ لإدارة الحسابات. تواصل مع المسؤول.',
  SERVER_ERROR: 'حدث خطأ في الخادم. حاول مرة أخرى.',
}

interface StaffAuthErrorPayload {
  error?: string
  message?: string
}

function messageFor(payload: StaffAuthErrorPayload | null): string {
  if (payload?.error && ERROR_MESSAGES[payload.error]) return ERROR_MESSAGES[payload.error]
  if (payload?.message) return payload.message
  return 'تعذر تنفيذ العملية. حاول مرة أخرى.'
}

/**
 * Call the manager-only manage-staff-auth Edge Function.
 * Throws an Error with an Arabic message on any failure.
 */
export async function callStaffAuth(request: StaffAuthRequest): Promise<void> {
  const { data, error } = await supabase.functions.invoke('manage-staff-auth', {
    body: request,
  })

  if (error) {
    let payload: StaffAuthErrorPayload | null = null
    const context = (error as { context?: Response }).context

    if (context && typeof context.json === 'function') {
      try {
        payload = (await context.json()) as StaffAuthErrorPayload
      } catch {
        payload = null
      }
    }

    throw new Error(messageFor(payload))
  }

  const payload = data as StaffAuthErrorPayload | null
  if (payload?.error) {
    throw new Error(messageFor(payload))
  }
}
