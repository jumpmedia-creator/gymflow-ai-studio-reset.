/**
 * Centralized timezone-safe calendar date utilities for GymFlow.
 * All membership, invoice, and attendance boundaries use YYYY-MM-DD strings
 * evaluated in the gym's configured IANA timezone (default Asia/Kolkata).
 */

export const DEFAULT_GYM_TIMEZONE = 'Asia/Kolkata';

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function isValidIsoDate(value: string): boolean {
  if (!ISO_DATE_RE.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number);
  if (m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

/**
 * Returns the current YYYY-MM-DD date string in the specified IANA timezone.
 */
export function getGymLocalDateIso(
  now: Date = new Date(),
  timeZone: string = DEFAULT_GYM_TIMEZONE
): string {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(now);
    const year = parts.find((p) => p.type === 'year')?.value;
    const month = parts.find((p) => p.type === 'month')?.value;
    const day = parts.find((p) => p.type === 'day')?.value;
    if (year && month && day) {
      return `${year}-${month}-${day}`;
    }
  } catch {
    // Fallback to UTC if invalid timezone string
  }
  const y = now.getUTCFullYear();
  const m = String(now.getUTCMonth() + 1).padStart(2, '0');
  const d = String(now.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Returns formatted 12-hour time and 0-23 hour in the gym's configured timezone.
 */
export function getGymLocalTimeParts(
  now: Date = new Date(),
  timeZone: string = DEFAULT_GYM_TIMEZONE
): { label: string; hour24: number } {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hour: 'numeric',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(now);
    const rawHour = Number(parts.find((p) => p.type === 'hour')?.value ?? '0');
    const hour24 = rawHour === 24 ? 0 : rawHour;
    const minute = parts.find((p) => p.type === 'minute')?.value ?? '00';
    const suffix = hour24 >= 12 ? 'PM' : 'AM';
    const hour12 = hour24 % 12 || 12;
    return { label: `${hour12}:${minute} ${suffix}`, hour24 };
  } catch {
    const hour24 = now.getHours();
    const minute = String(now.getMinutes()).padStart(2, '0');
    const suffix = hour24 >= 12 ? 'PM' : 'AM';
    const hour12 = hour24 % 12 || 12;
    return { label: `${hour12}:${minute} ${suffix}`, hour24 };
  }
}

export function getDaysInMonth(year: number, month1Based: number): number {
  return new Date(Date.UTC(year, month1Based, 0)).getUTCDate();
}

/**
 * Adds calendar days to a YYYY-MM-DD date string using UTC calendar math (no DST drift).
 */
export function addCalendarDays(dateIso: string, deltaDays: number): string {
  const [y, m, d] = dateIso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  const year = dt.getUTCFullYear();
  const month = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const day = String(dt.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/**
 * Calendar-based month addition with end-of-month clamping.
 * Example: 2026-01-29 + 1 month -> 2026-02-28; 2028-01-31 + 1 month -> 2028-02-29.
 */
export function addCalendarMonths(dateIso: string, months: number): string {
  const [y, m, d] = dateIso.split('-').map(Number);
  const totalMonths = y * 12 + (m - 1) + months;
  const targetYear = Math.floor(totalMonths / 12);
  const targetMonth1Based = (totalMonths % 12) + 1;
  const maxDay = getDaysInMonth(targetYear, targetMonth1Based);
  const clampedDay = Math.min(d, maxDay);
  return `${targetYear}-${String(targetMonth1Based).padStart(2, '0')}-${String(
    clampedDay
  ).padStart(2, '0')}`;
}

/**
 * Calendar-based year addition with leap-year clamping.
 * Example: 2024-02-29 + 1 year -> 2025-02-28.
 */
export function addCalendarYears(dateIso: string, years: number): string {
  return addCalendarMonths(dateIso, years * 12);
}

/**
 * Signed difference in whole calendar days: (toDateIso - fromDateIso).
 */
export function diffCalendarDays(fromDateIso: string, toDateIso: string): number {
  const [fy, fm, fd] = fromDateIso.split('-').map(Number);
  const [ty, tm, td] = toDateIso.split('-').map(Number);
  const fromUtc = Date.UTC(fy, fm - 1, fd);
  const toUtc = Date.UTC(ty, tm - 1, td);
  return Math.round((toUtc - fromUtc) / 86_400_000);
}

/**
 * Inclusive day count between start and end (same day = 1 day).
 */
export function inclusiveCalendarDays(startIso: string, endIso: string): number {
  return diffCalendarDays(startIso, endIso) + 1;
}

export function getMonthRange(dateIso: string): { start: string; end: string } {
  const [y, m] = dateIso.split('-').map(Number);
  const lastDay = getDaysInMonth(y, m);
  const prefix = `${y}-${String(m).padStart(2, '0')}`;
  return {
    start: `${prefix}-01`,
    end: `${prefix}-${String(lastDay).padStart(2, '0')}`,
  };
}

const SHORT_MONTH_NAMES = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const;

export function formatReadableDate(dateIso: string): string {
  if (!isValidIsoDate(dateIso)) return dateIso;
  const [y, m, d] = dateIso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.toLocaleDateString('en-US', {
    timeZone: 'UTC',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

/**
 * Centralized timezone-safe date display formatter for GymFlow billing & tenant views.
 * - Pure YYYY-MM-DD date-only values are formatted strictly as calendar dates with zero timezone drift.
 * - Full ISO timestamps (containing time/offset) are converted to the configured timezone (default Asia/Kolkata)
 *   before formatting so late-night UTC timestamps never shift to the wrong Indian calendar date.
 */
export function formatDisplayDate(
  value: string | null | undefined,
  fallback: string = '—',
  timeZone: string = DEFAULT_GYM_TIMEZONE
): string {
  if (typeof value !== 'string') return fallback;
  const trimmed = value.trim();
  if (!trimmed) return fallback;

  // Pure YYYY-MM-DD date-only string: format strictly as calendar date (zero timezone drift)
  if (isValidIsoDate(trimmed)) {
    const [y, m, d] = trimmed.split('-').map(Number);
    return `${d} ${SHORT_MONTH_NAMES[m - 1]} ${y}`;
  }

  // Full timestamp (e.g. 2026-11-30T20:30:00.000Z): convert to Asia/Kolkata calendar date first
  const dt = new Date(trimmed);
  if (!Number.isNaN(dt.getTime())) {
    const localIso = getGymLocalDateIso(dt, timeZone);
    if (isValidIsoDate(localIso)) {
      const [y, m, d] = localIso.split('-').map(Number);
      return `${d} ${SHORT_MONTH_NAMES[m - 1]} ${y}`;
    }
  }

  const datePart = trimmed.length >= 10 ? trimmed.slice(0, 10) : trimmed;
  if (isValidIsoDate(datePart)) {
    const [y, m, d] = datePart.split('-').map(Number);
    return `${d} ${SHORT_MONTH_NAMES[m - 1]} ${y}`;
  }

  return fallback;
}

/**
 * Formats an ISO timestamp for audit events where time genuinely matters,
 * e.g. "29 Nov 2026, 4:15 PM" (no seconds, no timezone suffix).
 */
export function formatDisplayDateTime(
  isoTimestamp: string | null | undefined,
  timeZone: string = DEFAULT_GYM_TIMEZONE,
  fallback: string = '—'
): string {
  if (typeof isoTimestamp !== 'string' || !isoTimestamp.trim()) return fallback;
  const trimmed = isoTimestamp.trim();
  // If only a calendar date was stored, return date only without fabricating 00:00 time
  if (isValidIsoDate(trimmed)) {
    return formatDisplayDate(trimmed, fallback);
  }
  const dt = new Date(trimmed);
  if (Number.isNaN(dt.getTime())) {
    return formatDisplayDate(trimmed, fallback);
  }
  const localDateIso = getGymLocalDateIso(dt, timeZone);
  const { label: timeLabel } = getGymLocalTimeParts(dt, timeZone);
  return `${formatDisplayDate(localDateIso, fallback)}, ${timeLabel}`;
}

