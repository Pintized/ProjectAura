import { describe, expect, it } from 'vitest'
import { matchTotp, newRecoveryCodes, newTotpSecret, normalizeRecoveryCode, otpauthUrl, totpAt } from './totp'

// RFC 6238 appendix B: the ASCII secret "12345678901234567890", in base32.
const RFC_SECRET = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ'

describe('mock TOTP', () => {
  it('matches the RFC 6238 test vectors (last 6 digits)', async () => {
    expect(await totpAt(RFC_SECRET, Math.floor(59 / 30))).toBe('287082')
    expect(await totpAt(RFC_SECRET, Math.floor(1111111109 / 30))).toBe('081804')
    expect(await totpAt(RFC_SECRET, Math.floor(1234567890 / 30))).toBe('005924')
  })

  it('accepts one step of drift either way and refuses used steps', async () => {
    const now = 1234567890 * 1000
    const step = Math.floor(1234567890 / 30)
    expect(await matchTotp(RFC_SECRET, await totpAt(RFC_SECRET, step), null, now)).toBe(step)
    expect(await matchTotp(RFC_SECRET, await totpAt(RFC_SECRET, step + 1), null, now)).toBe(step + 1)
    expect(await matchTotp(RFC_SECRET, await totpAt(RFC_SECRET, step + 2), null, now)).toBeNull()
    expect(await matchTotp(RFC_SECRET, await totpAt(RFC_SECRET, step), step, now)).toBeNull() // already used
    expect(await matchTotp(RFC_SECRET, 'abcdef', null, now)).toBeNull()
  })

  it('makes base32 secrets and otpauth URLs authenticator apps accept', () => {
    expect(newTotpSecret()).toMatch(/^[A-Z2-7]{32}$/)
    expect(otpauthUrl('jo@example.com', 'ABC')).toBe('otpauth://totp/Aura%20Economics%3Ajo%40example.com?secret=ABC&issuer=Aura%20Economics')
  })

  it('makes ten distinct backup codes and reads them back forgivingly', () => {
    const codes = newRecoveryCodes()
    expect(new Set(codes).size).toBe(10)
    for (const code of codes) expect(code).toMatch(/^[a-z2-9]{5}-[a-z2-9]{5}$/)
    expect(normalizeRecoveryCode(' K7M2P x9qtr ')).toBe('k7m2px9qtr')
    expect(normalizeRecoveryCode('123456')).toBeNull()
  })
})
