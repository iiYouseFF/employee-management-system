import { describe, expect, it } from 'vitest'
import {
  AuthValidationError,
  MIN_PASSWORD_LENGTH,
  normalizeUsername,
  toInternalEmail,
  validatePassword,
} from '@/shared/lib/authValidation'

describe('normalizeUsername', () => {
  it('trims and lowercases a valid username', () => {
    expect(normalizeUsername('  Ahmed.Saleh  ')).toBe('ahmed.saleh')
  })

  it('accepts dots, underscores and hyphens', () => {
    expect(normalizeUsername('rep_01-test.x')).toBe('rep_01-test.x')
  })

  it('accepts the 3 and 30 character boundaries', () => {
    expect(normalizeUsername('abc')).toBe('abc')
    expect(normalizeUsername('a'.repeat(30))).toBe('a'.repeat(30))
  })

  it('rejects usernames shorter than 3 characters', () => {
    expect(() => normalizeUsername('ab')).toThrow(AuthValidationError)
  })

  it('rejects usernames longer than 30 characters', () => {
    expect(() => normalizeUsername('a'.repeat(31))).toThrow(AuthValidationError)
  })

  it('rejects spaces, @ and non-latin characters', () => {
    expect(() => normalizeUsername('ahmed saleh')).toThrow(AuthValidationError)
    expect(() => normalizeUsername('ahmed@saleh')).toThrow(AuthValidationError)
    expect(() => normalizeUsername('أحمد')).toThrow(AuthValidationError)
  })

  it('includes a clear Arabic validation message', () => {
    expect(() => normalizeUsername('ab')).toThrow(/3 إلى 30/)
  })
})

describe('toInternalEmail', () => {
  it('builds the internal address from a normalized username', () => {
    expect(toInternalEmail('  Ahmed ')).toBe('ahmed@elmasrya.internal')
  })

  it('validates before building the address', () => {
    expect(() => toInternalEmail('ab')).toThrow(AuthValidationError)
  })
})

describe('validatePassword', () => {
  it('accepts a password at the minimum length', () => {
    expect(() => validatePassword('a'.repeat(MIN_PASSWORD_LENGTH))).not.toThrow()
  })

  it('rejects a password below the minimum length', () => {
    expect(() => validatePassword('a'.repeat(MIN_PASSWORD_LENGTH - 1))).toThrow(
      AuthValidationError,
    )
  })

  it('mentions the minimum length in Arabic', () => {
    expect(() => validatePassword('short')).toThrow(/8 أحرف/)
  })
})
