export const INTERNAL_AUTH_DOMAIN = 'elmasrya.internal'
export const USERNAME_PATTERN = /^[a-z0-9._-]{3,30}$/
export const MIN_PASSWORD_LENGTH = 8

export class AuthValidationError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'AuthValidationError'
  }
}

/**
 * Trim, lowercase and validate an internal username.
 * Throws AuthValidationError with an Arabic message when invalid.
 */
export function normalizeUsername(raw: string): string {
  const username = raw.trim().toLowerCase()

  if (!USERNAME_PATTERN.test(username)) {
    throw new AuthValidationError(
      'اسم المستخدم يجب أن يكون من 3 إلى 30 حرفاً، ويحتوي على حروف إنجليزية صغيرة أو أرقام أو . _ - فقط',
    )
  }

  return username
}

/** Build the internal auth email for a username. */
export function toInternalEmail(username: string): string {
  return `${normalizeUsername(username)}@${INTERNAL_AUTH_DOMAIN}`
}

/**
 * Enforce the staff password policy.
 * Throws AuthValidationError with an Arabic message when too short.
 */
export function validatePassword(password: string): void {
  if (password.length < MIN_PASSWORD_LENGTH) {
    throw new AuthValidationError(
      `كلمة المرور يجب أن تكون ${MIN_PASSWORD_LENGTH} أحرف على الأقل`,
    )
  }
}
