/**
 * SUPER ADMIN FIREBASE PHONE OTP HELPERS (SERVER-SIDE)
 *
 * Security Guarantees:
 * - Super Admin authenticates via Firebase Phone Authentication (OTP) only.
 * - Restricted to the single configured Super Admin Indian mobile identifier (+918287395294 by default).
 * - Legacy placeholder UID (`usr-platform-admin`) is replaced atomically on the first verified Phone OTP login
 *   and never overwritten once linked to a real Firebase Authentication UID.
 */

import crypto from 'node:crypto';
import { normalizePhoneToE164 } from '../src/utils/phoneUtils.ts';
import { hashPassword, verifyPassword } from './auth.ts';

export { hashPassword as hashSuperAdminPassword };

export const AUTHORIZED_SUPER_ADMIN_USER_ID = 'usr-platform-admin';
/** Legacy placeholder UID used before first-time Firebase Phone Auth UID linking. */
export const AUTHORIZED_SUPER_ADMIN_FIREBASE_UID = 'usr-platform-admin';
export const DEFAULT_SUPER_ADMIN_LOCAL_PHONE = '8287395294';
export const DEFAULT_SUPER_ADMIN_PHONE_E164 = '+918287395294';
export const MIN_SUPER_ADMIN_SETUP_TOKEN_LENGTH = 24;

/**
 * Returns true only when a stored Super Admin `firebaseUid` is missing/blank or equals
 * the known legacy placeholder (`usr-platform-admin`) eligible for one-time migration.
 */
export function isLegacySuperAdminUidPlaceholder(
  uid: string | null | undefined
): boolean {
  const trimmed = typeof uid === 'string' ? uid.trim() : '';
  return trimmed.length === 0 || trimmed === AUTHORIZED_SUPER_ADMIN_FIREBASE_UID;
}

export const PRIMARY_SUPER_ADMIN_PROFILE = Object.freeze({
  id: AUTHORIZED_SUPER_ADMIN_USER_ID,
  firebaseUid: AUTHORIZED_SUPER_ADMIN_FIREBASE_UID,
  name: 'Wazid Admin',
  email: 'wazid999@gmail.com',
  phoneE164: DEFAULT_SUPER_ADMIN_PHONE_E164,
  role: 'SUPER_ADMIN' as const,
  staffRoleLabel: 'Super Admin',
});

export type AdminAuthErrorCode =
  | 'INVALID_PHONE'
  | 'INVALID_ADMIN_CREDENTIALS'
  | 'ADMIN_OTP_DISABLED'
  | 'ADMIN_PASSWORD_NOT_CONFIGURED'
  | 'WEAK_PASSWORD'
  | 'TOO_MANY_REQUESTS'
  | 'UNAUTHORIZED_ADMIN_PHONE';

// Fixed dummy scrypt hash computed once at boot for constant-time timing-attack defense
const DUMMY_SCRYPT_HASH = hashPassword(crypto.randomBytes(24).toString('hex'));

/**
 * Returns the single canonical E.164 Indian mobile number authorized for Super Admin login.
 * Defaults to +918287395294 (8287395294) and can be overridden strictly via server-side SUPER_ADMIN_PHONE.
 */
export function getAuthorizedSuperAdminPhone(): string {
  const configured = (process.env.SUPER_ADMIN_PHONE ?? '').trim();
  if (configured) {
    const normalized = normalizePhoneToE164(configured, '+91');
    if (normalized.valid) {
      return normalized.e164;
    }
  }
  return PRIMARY_SUPER_ADMIN_PROFILE.phoneE164;
}

/**
 * Returns the canonical single-account allowlist Set for Super Admin authorization.
 */
export function getAuthorizedSuperAdminPhones(): Set<string> {
  return new Set<string>([getAuthorizedSuperAdminPhone()]);
}

/**
 * Normalizes a Super Admin mobile number input (e.g. "8287395294", "08287395294",
 * "+91 82873 95294", "918287395294") into canonical Indian E.164 format (+91XXXXXXXXXX).
 */
export function normalizeAdminPhoneToE164(
  rawPhone: string,
  defaultCountryCode = '+91'
): { valid: boolean; e164: string; error?: string } {
  const trimmed = typeof rawPhone === 'string' ? rawPhone.trim() : '';
  if (!trimmed) {
    return {
      valid: false,
      e164: '',
      error: 'Please enter the Super Admin mobile number.',
    };
  }
  const normalized = normalizePhoneToE164(trimmed, defaultCountryCode);
  if (!normalized.valid || !/^\+91[6-9]\d{9}$/.test(normalized.e164)) {
    return {
      valid: false,
      e164: '',
      error: 'Please enter a valid 10-digit Indian mobile number (+91).',
    };
  }
  return normalized;
}

/**
 * Strictly validates that the provided mobile number matches the single authorized Super Admin account.
 */
export function isAuthorizedSuperAdminPhone(rawPhone: string): boolean {
  const normalized = normalizeAdminPhoneToE164(rawPhone, '+91');
  if (!normalized.valid) return false;
  const expected = getAuthorizedSuperAdminPhone();
  const actualBuf = Buffer.from(normalized.e164, 'utf8');
  const expectedBuf = Buffer.from(expected, 'utf8');
  if (actualBuf.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(actualBuf, expectedBuf);
}

export function maskAdminE164Phone(e164: string): string {
  if (!e164 || e164.length < 6) return '••••';
  return `${e164.slice(0, 3)} •••• ${e164.slice(-4)}`;
}

export type SuperAdminPasswordSource =
  | 'env-hash'
  | 'env-password'
  | 'server-claimed'
  | 'unconfigured';

export function getSuperAdminPasswordConfigStatus(
  claimedHash: string | null
): { configured: boolean; source: SuperAdminPasswordSource } {
  const envHash = normalizeStoredScryptHash(process.env.SUPER_ADMIN_PASSWORD_HASH ?? '');
  if (envHash) {
    return { configured: true, source: 'env-hash' };
  }
  const envPlain = (process.env.SUPER_ADMIN_PASSWORD ?? '').trim();
  if (envPlain.length > 0) {
    return { configured: true, source: 'env-password' };
  }
  if (claimedHash && normalizeStoredScryptHash(claimedHash)) {
    return { configured: true, source: 'server-claimed' };
  }
  return { configured: false, source: 'unconfigured' };
}

function normalizeStoredScryptHash(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const cleaned = trimmed.startsWith('scrypt:') ? trimmed.slice('scrypt:'.length) : trimmed;
  const parts = cleaned.split(':');
  if (parts.length !== 2) return null;
  const [salt, derived] = parts;
  if (!/^[a-f0-9]{16,128}$/i.test(salt) || !/^[a-f0-9]{64,256}$/i.test(derived)) {
    return null;
  }
  return `${salt}:${derived}`;
}

function timingSafeCompareStrings(a: string, b: string): boolean {
  const digestA = crypto.createHash('sha256').update(a, 'utf8').digest();
  const digestB = crypto.createHash('sha256').update(b, 'utf8').digest();
  return crypto.timingSafeEqual(digestA, digestB);
}

export type SuperAdminSetupTokenStatus = 'configured' | 'missing' | 'too-short';

/**
 * Reports safe provisioning token status without ever returning the token value,
 * length, or any derived substring.
 */
export function getSuperAdminSetupTokenStatus(): SuperAdminSetupTokenStatus {
  const token = (process.env.SUPER_ADMIN_SETUP_TOKEN ?? '').trim();
  if (!token) return 'missing';
  if (token.length < MIN_SUPER_ADMIN_SETUP_TOKEN_LENGTH) return 'too-short';
  return 'configured';
}

/**
 * Reports whether a strong server-side SUPER_ADMIN_SETUP_TOKEN (>= 24 chars) is configured.
 * Never returns the token value, length, or any derived substring.
 */
export function isSuperAdminSetupTokenConfigured(): boolean {
  return getSuperAdminSetupTokenStatus() === 'configured';
}

/**
 * Constant-time verification of the provisioning setup token against process.env.SUPER_ADMIN_SETUP_TOKEN.
 * Fails closed whenever the secret is missing or shorter than MIN_SUPER_ADMIN_SETUP_TOKEN_LENGTH.
 */
export function verifySuperAdminSetupToken(candidate: string): {
  configured: boolean;
  valid: boolean;
  reason?: 'missing' | 'too-short';
} {
  const tokenStatus = getSuperAdminSetupTokenStatus();
  if (tokenStatus !== 'configured') {
    return { configured: false, valid: false, reason: tokenStatus };
  }
  const expected = (process.env.SUPER_ADMIN_SETUP_TOKEN ?? '').trim();
  if (typeof candidate !== 'string') {
    return { configured: true, valid: false };
  }
  const trimmed = candidate.trim();
  if (!trimmed || trimmed.length > 512) {
    return { configured: true, valid: false };
  }
  return {
    configured: true,
    valid: timingSafeCompareStrings(trimmed, expected),
  };
}

export function runDummySuperAdminPasswordWork(candidate: string): void {
  try {
    verifyPassword(candidate || 'dummy-password-work', DUMMY_SCRYPT_HASH);
  } catch {
    // Ignore errors during dummy timing equalization
  }
}

/**
 * Verifies a candidate Super Admin password against the active server-side credential.
 * Precedence:
 * 1. `process.env.SUPER_ADMIN_PASSWORD_HASH` (scrypt hash — always overrides claimed fallback)
 * 2. `process.env.SUPER_ADMIN_PASSWORD` (server-side secret — always overrides claimed fallback)
 * 3. `claimedHash` (server-side scrypt hash set via first-run claim or password rotation)
 */
export function verifySuperAdminPasswordCredential(
  candidatePassword: string,
  claimedHash: string | null
): { configured: boolean; valid: boolean; source: SuperAdminPasswordSource } {
  const status = getSuperAdminPasswordConfigStatus(claimedHash);
  if (!status.configured) {
    return { configured: false, valid: false, source: 'unconfigured' };
  }
  if (typeof candidatePassword !== 'string' || candidatePassword.length === 0 || candidatePassword.length > 256) {
    runDummySuperAdminPasswordWork('');
    return { configured: true, valid: false, source: status.source };
  }

  if (status.source === 'env-hash') {
    const normalizedHash = normalizeStoredScryptHash(process.env.SUPER_ADMIN_PASSWORD_HASH ?? '')!;
    return {
      configured: true,
      valid: verifyPassword(candidatePassword, normalizedHash),
      source: 'env-hash',
    };
  }

  if (status.source === 'env-password') {
    const expectedPlain = (process.env.SUPER_ADMIN_PASSWORD ?? '').trim();
    // Run scrypt timing equalization alongside constant-time comparison
    runDummySuperAdminPasswordWork(candidatePassword);
    return {
      configured: true,
      valid: timingSafeCompareStrings(candidatePassword, expectedPlain),
      source: 'env-password',
    };
  }

  const normalizedClaimed = normalizeStoredScryptHash(claimedHash ?? '');
  if (!normalizedClaimed) {
    return { configured: false, valid: false, source: 'unconfigured' };
  }
  return {
    configured: true,
    valid: verifyPassword(candidatePassword, normalizedClaimed),
    source: 'server-claimed',
  };
}

export function validateNewSuperAdminPassword(
  password: string
): { valid: boolean; error?: string } {
  if (typeof password !== 'string' || password.length < 10) {
    return {
      valid: false,
      error: 'Super Admin password must be at least 10 characters long.',
    };
  }
  if (password.length > 128) {
    return {
      valid: false,
      error: 'Super Admin password must be 128 characters or fewer.',
    };
  }
  if (!/[A-Za-z]/.test(password) || !/\d/.test(password)) {
    return {
      valid: false,
      error: 'Super Admin password must include at least one letter and one number.',
    };
  }
  return { valid: true };
}

/**
 * Progressive failed-login lockout guard for Super Admin password authentication.
 * Locks out after `maxFailures` consecutive failed attempts for `lockoutMs`.
 */
export class FailedLoginProtector {
  private readonly records = new Map<string, { failures: number; lockedUntilMs: number }>();
  private readonly maxFailures: number;
  private readonly lockoutMs: number;

  constructor(maxFailures = 5, lockoutMs = 5 * 60 * 1000) {
    this.maxFailures = maxFailures;
    this.lockoutMs = lockoutMs;
  }

  check(key: string, nowMs = Date.now()): { locked: boolean; retryAfterSec: number } {
    const rec = this.records.get(key);
    if (!rec) return { locked: false, retryAfterSec: 0 };
    if (rec.lockedUntilMs > nowMs) {
      return {
        locked: true,
        retryAfterSec: Math.max(1, Math.ceil((rec.lockedUntilMs - nowMs) / 1000)),
      };
    }
    if (rec.lockedUntilMs > 0 && rec.lockedUntilMs <= nowMs) {
      this.records.delete(key);
    }
    return { locked: false, retryAfterSec: 0 };
  }

  recordFailure(key: string, nowMs = Date.now()): { locked: boolean; retryAfterSec: number; failures: number } {
    const prev = this.records.get(key);
    const priorLockExpired = Boolean(
      prev && prev.lockedUntilMs > 0 && prev.lockedUntilMs <= nowMs
    );
    const failures = (priorLockExpired ? 0 : prev?.failures ?? 0) + 1;
    if (failures >= this.maxFailures) {
      const lockedUntilMs = nowMs + this.lockoutMs;
      this.records.set(key, { failures, lockedUntilMs });
      return {
        locked: true,
        retryAfterSec: Math.max(1, Math.ceil(this.lockoutMs / 1000)),
        failures,
      };
    }
    this.records.set(key, { failures, lockedUntilMs: 0 });
    return { locked: false, retryAfterSec: 0, failures };
  }

  recordSuccess(key: string): void {
    this.records.delete(key);
  }

  clear(): void {
    this.records.clear();
  }
}
