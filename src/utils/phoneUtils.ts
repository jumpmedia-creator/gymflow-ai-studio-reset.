/**
 * Shared E.164 phone number normalization, validation, and masking helpers
 * used across Super Admin tenant provisioning, Gym Owner OTP login, and
 * backend account lookup/linking.
 */

export interface PhoneNormalizationResult {
  valid: boolean;
  e164: string;
  error?: string;
}

const E164_REGEX = /^\+[1-9]\d{7,14}$/;

/**
 * Normalizes a user-supplied phone number into strict E.164 format (e.g. "+919845011220").
 *
 * Rules:
 * - Strips spaces, hyphens, parentheses, and dots.
 * - Converts leading "00" international prefix to "+".
 * - If no leading "+" is present:
 *   - 10-digit Indian mobile/phone numbers (starting with 6-9 or general 10 digits) default to `defaultCountryCode` (+91).
 *   - 11-digit numbers starting with "0" followed by 10 digits strip the leading "0" and prepend `defaultCountryCode`.
 *   - 12-digit numbers starting with "91" prepend "+".
 * - Enforces strict E.164 bounds: "+" followed by 8–15 digits, country code not starting with 0.
 */
export function normalizePhoneToE164(
  rawInput: string,
  defaultCountryCode = '+91'
): PhoneNormalizationResult {
  const trimmed = (rawInput ?? '').trim();
  if (!trimmed) {
    return {
      valid: false,
      e164: '',
      error: 'Please enter a valid phone number.',
    };
  }

  // Reject inputs containing unexpected alphabetic or symbol characters
  if (/[^0-9+\-().\s]/.test(trimmed)) {
    return {
      valid: false,
      e164: '',
      error: 'Phone number can only contain digits, spaces, hyphens, and a leading +.',
    };
  }

  // Strip common formatting characters
  let compact = trimmed.replace(/[\s\-().]/g, '');

  // Reject stray "+" characters not at index 0
  if (compact.indexOf('+', 1) !== -1) {
    return {
      valid: false,
      e164: '',
      error: 'Please enter a valid phone number in international format (e.g. +91 98450 11220).',
    };
  }

  if (compact.startsWith('00')) {
    compact = `+${compact.slice(2)}`;
  }

  if (!compact.startsWith('+')) {
    const digitsOnly = compact.replace(/\D/g, '');
    if (digitsOnly.length === 10) {
      compact = `${defaultCountryCode}${digitsOnly}`;
    } else if (digitsOnly.length === 11 && digitsOnly.startsWith('0')) {
      compact = `${defaultCountryCode}${digitsOnly.slice(1)}`;
    } else if (digitsOnly.length === 12 && digitsOnly.startsWith('91')) {
      compact = `+${digitsOnly}`;
    } else {
      return {
        valid: false,
        e164: '',
        error:
          'Enter a valid 10-digit phone number or include your country code (e.g. +91 98450 11220).',
      };
    }
  }

  // Enforce strict Indian 10-digit subscriber length when +91 is used
  if (compact.startsWith('+91') && compact.length !== 13) {
    return {
      valid: false,
      e164: '',
      error: 'Indian phone numbers must have 10 digits after +91 (e.g. +91 98450 11220).',
    };
  }

  if (!E164_REGEX.test(compact)) {
    return {
      valid: false,
      e164: '',
      error:
        'Please enter a valid international phone number (e.g. +91 98450 11220).',
    };
  }

  return {
    valid: true,
    e164: compact,
  };
}

const INDIAN_MOBILE_E164_REGEX = /^\+91[6-9]\d{9}$/;

/**
 * Validates and normalizes an Indian mobile number into strict `+91XXXXXXXXXX` E.164 format.
 * Requires a 10-digit Indian mobile subscriber number starting with 6, 7, 8, or 9.
 */
export function normalizeIndianMobileNumber(
  rawInput: string
): PhoneNormalizationResult {
  const base = normalizePhoneToE164(rawInput, '+91');
  if (!base.valid) {
    return {
      valid: false,
      e164: '',
      error:
        'Enter a valid 10-digit Indian mobile number with +91 (e.g. +91 98450 11220).',
    };
  }
  if (!base.e164.startsWith('+91')) {
    return {
      valid: false,
      e164: '',
      error: 'Only Indian mobile numbers (+91) are supported for staff accounts.',
    };
  }
  if (!INDIAN_MOBILE_E164_REGEX.test(base.e164)) {
    return {
      valid: false,
      e164: '',
      error:
        'Enter a valid 10-digit Indian mobile number starting with 6–9 (e.g. +91 98450 11220).',
    };
  }
  return base;
}

/**
 * Formats an E.164 phone number for clean human display (e.g. "+91 98450 11220").
 */
export function formatPhoneDisplay(rawOrE164: string): string {
  const res = normalizePhoneToE164(rawOrE164);
  if (!res.valid) return rawOrE164.trim();
  const e164 = res.e164;
  if (e164.startsWith('+91') && e164.length === 13) {
    return `+91 ${e164.slice(3, 8)} ${e164.slice(8)}`;
  }
  return e164;
}

/**
 * Masks an E.164 phone number for safe OTP prompts (e.g. "+91 ••••• ••220").
 */
export function maskE164Phone(e164: string): string {
  const clean = e164.trim();
  if (clean.length < 7) return '••••••';
  if (clean.startsWith('+91') && clean.length === 13) {
    return `+91 ••••• ••${clean.slice(-3)}`;
  }
  const prefix = clean.slice(0, Math.min(4, clean.length - 4));
  const suffix = clean.slice(-3);
  return `${prefix} •••• ${suffix}`;
}
