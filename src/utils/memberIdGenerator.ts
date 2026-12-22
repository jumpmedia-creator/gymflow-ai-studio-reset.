/**
 * Member ID generation and validation helpers for GymFlow.
 *
 * Format: <UPPERCASE_ALPHANUMERIC_GYM_NAME>-<ZERO_PADDED_SEQUENCE>
 * Examples:
 * - "GymRox"    -> GYMROX-001, GYMROX-002
 * - "Freak Gym" -> FREAKGYM-001, FREAKGYM-002
 * - Sequence > 999 expands naturally: GYMROX-1000, GYMROX-1001
 */

export const MAX_MEMBER_TRIAL_DAYS = 90;
export const MIN_MEMBER_ID_DIGITS = 3;

/**
 * Derives a clean, uppercase alphanumeric Member ID prefix from a gym's
 * registered name by stripping spaces and unsupported special characters.
 */
export function deriveMemberIdPrefix(gymName: string): string {
  const cleaned = String(gymName ?? '')
    .trim()
    .replace(/[^A-Za-z0-9]/g, '')
    .toUpperCase();
  return cleaned.length > 0 ? cleaned : 'MEMBER';
}

/**
 * Formats a Member ID using a clean prefix and 1-based sequence number.
 * Zero-pads to at least 3 digits (001..999) and expands naturally past 999.
 */
export function formatMemberCode(prefix: string, sequenceNumber: number): string {
  const cleanPrefix = deriveMemberIdPrefix(prefix);
  if (
    typeof sequenceNumber !== 'number' ||
    !Number.isFinite(sequenceNumber) ||
    !Number.isInteger(sequenceNumber) ||
    sequenceNumber < 1
  ) {
    throw new Error('Member ID sequence number must be a positive integer.');
  }
  const padded = String(sequenceNumber).padStart(MIN_MEMBER_ID_DIGITS, '0');
  return `${cleanPrefix}-${padded}`;
}

/**
 * Extracts the numeric sequence suffix from a Member ID matching the given prefix,
 * or returns null if the Member ID uses a different/legacy prefix.
 */
export function extractMemberCodeSequence(
  memberCode: string,
  prefix: string
): number | null {
  if (typeof memberCode !== 'string' || !memberCode.trim()) return null;
  const cleanPrefix = deriveMemberIdPrefix(prefix);
  const upper = memberCode.trim().toUpperCase();
  const expectedStart = `${cleanPrefix}-`;
  if (!upper.startsWith(expectedStart)) return null;
  const suffix = upper.slice(expectedStart.length);
  if (!/^\d+$/.test(suffix)) return null;
  const parsed = Number.parseInt(suffix, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

/**
 * Validates custom trial duration (in days) for member trial onboarding.
 * Applies exclusively to individual gym members and never modifies the gym's SaaS trial.
 */
export function validateMemberTrialDays(
  raw: unknown,
  maxDays: number = MAX_MEMBER_TRIAL_DAYS
): { valid: true; days: number } | { valid: false; error: string } {
  const num = typeof raw === 'string' && raw.trim() !== '' ? Number(raw) : raw;
  if (typeof num !== 'number' || !Number.isFinite(num) || !Number.isInteger(num)) {
    return {
      valid: false,
      error: 'Trial days must be a whole number.',
    };
  }
  if (num < 1) {
    return {
      valid: false,
      error: 'Trial days must be at least 1 day.',
    };
  }
  if (num > maxDays) {
    return {
      valid: false,
      error: `Trial days cannot exceed ${maxDays} days.`,
    };
  }
  return { valid: true, days: num };
}
