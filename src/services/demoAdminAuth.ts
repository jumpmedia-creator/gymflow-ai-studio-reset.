/**
 * SUPER ADMIN FIREBASE PHONE OTP HELPERS (CLIENT)
 *
 * Super Admin authentication uses server-mediated fixed-destination Firebase Phone OTP.
 * No authorized phone numbers, passwords, OTP codes, or secrets are stored in client code.
 */

import { normalizeIndianMobileNumber } from '../utils/phoneUtils';

export function formatIndianPhoneDisplay(localOrE164: string): string {
  const digits = localOrE164.replace(/\D/g, '');
  const local =
    digits.length === 12 && digits.startsWith('91') ? digits.slice(2) : digits;
  if (local.length === 10) {
    return `+91 ${local.slice(0, 5)} ${local.slice(5)}`;
  }
  return localOrE164.startsWith('+') ? localOrE164 : `+91 ${localOrE164}`;
}

export function normalizeAdminPhoneInput(
  rawPhone: string
): { valid: boolean; e164: string; error?: string } {
  const trimmed = rawPhone.trim();
  if (!trimmed) {
    return {
      valid: false,
      e164: '',
      error: 'Please enter the Super Admin mobile number.',
    };
  }
  const normalized = normalizeIndianMobileNumber(trimmed);
  if (!normalized.valid) {
    return {
      valid: false,
      e164: '',
      error:
        normalized.error ??
        'Please enter a valid 10-digit Indian mobile number (+91).',
    };
  }
  return { valid: true, e164: normalized.e164 };
}
