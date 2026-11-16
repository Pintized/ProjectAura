/**
 * Time-based one-time codes (TOTP, RFC 6238) for the mock backend, so two-step sign-in can be tried in demo mode
 * with a real authenticator app. Same rules as the backend: 30-second steps, 6 digits, one step of clock drift
 * either way, and a code from a step that was already used is refused.
 */

const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
const STEP_SECONDS = 30

export function newTotpSecret(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(20))
  let bits = ''
  for (const byte of bytes) bits += byte.toString(2).padStart(8, '0')
  let out = ''
  for (let i = 0; i + 5 <= bits.length; i += 5) out += BASE32[Number.parseInt(bits.slice(i, i + 5), 2)]
  return out
}

function base32Bytes(secret: string): Uint8Array<ArrayBuffer> {
  let bits = ''
  for (const char of secret.replace(/=+$/, '').toUpperCase()) {
    const value = BASE32.indexOf(char)
    if (value < 0) throw new Error('Invalid base32 secret')
    bits += value.toString(2).padStart(5, '0')
  }
  const bytes = new Uint8Array(Math.floor(bits.length / 8))
  for (let i = 0; i < bytes.length; i++) bytes[i] = Number.parseInt(bits.slice(i * 8, i * 8 + 8), 2)
  return bytes
}

/** The 6-digit code for one 30-second time step. */
export async function totpAt(secret: string, step: number): Promise<string> {
  const key = await crypto.subtle.importKey('raw', base32Bytes(secret), { name: 'HMAC', hash: 'SHA-1' }, false, ['sign'])
  const counter = new Uint8Array(8)
  let rest = step
  for (let i = 7; i >= 0; i--) {
    counter[i] = rest % 256
    rest = Math.floor(rest / 256)
  }
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, counter))
  const byte = (i: number) => mac[i] ?? 0 // always in range: a SHA-1 MAC is 20 bytes and the offset is at most 15
  const offset = byte(mac.length - 1) & 0x0f
  const value = ((byte(offset) & 0x7f) << 24) | (byte(offset + 1) << 16) | (byte(offset + 2) << 8) | byte(offset + 3)
  return String(value % 1_000_000).padStart(6, '0')
}

export const currentStep = (now = Date.now()) => Math.floor(now / 1000 / STEP_SECONDS)

/** The time step the code belongs to (previous, current or next), or null. Steps at or before `lastStep` are refused. */
export async function matchTotp(secret: string, code: string, lastStep: number | null, now = Date.now()): Promise<number | null> {
  const trimmed = code.trim()
  if (!/^\d{6}$/.test(trimmed)) return null
  const current = currentStep(now)
  for (const step of [current - 1, current, current + 1]) {
    if (lastStep !== null && step <= lastStep) continue
    if ((await totpAt(secret, step)) === trimmed) return step
  }
  return null
}

export function otpauthUrl(email: string, secret: string, issuer = 'Aura Economics'): string {
  const label = encodeURIComponent(`${issuer}:${email}`)
  return `otpauth://totp/${label}?secret=${secret}&issuer=${encodeURIComponent(issuer)}`
}

/* Backup codes: ten one-time codes such as 'k7m2p-x9qtr' (no 0/o or 1/l/i, so they copy cleanly from paper). */
const RECOVERY_ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789'

export function newRecoveryCodes(count = 10): string[] {
  const codes = new Set<string>()
  while (codes.size < count) {
    const raw = Array.from(crypto.getRandomValues(new Uint8Array(10)), (b) => RECOVERY_ALPHABET[b % RECOVERY_ALPHABET.length]).join('')
    codes.add(`${raw.slice(0, 5)}-${raw.slice(5)}`)
  }
  return [...codes].sort()
}

/** The code without spaces, dashes or capitals, or null if it can't be a backup code. */
export function normalizeRecoveryCode(code: string): string | null {
  const cleaned = code.replace(/[\s-]/g, '').toLowerCase()
  return new RegExp(`^[${RECOVERY_ALPHABET}]{10}$`).test(cleaned) ? cleaned : null
}
