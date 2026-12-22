import type {
  AttendanceMetrics,
  AttendanceRecord,
  CalendarDayCell,
  CheckInErrorCode,
  CheckInVerificationResult,
  GymLocation,
  MembershipStatus,
  StreakBreakdownSummary,
  StreakDayBreakdown,
} from '../types/gymflow';

export const AUTHORIZED_GYMS: Record<string, GymLocation> = {
  'meridian-01': {
    id: 'meridian-01',
    name: 'GymFlow Meridian Club',
    address: '420 Westlake Ave N, Seattle, WA',
    hours: '5:00 AM – 11:00 PM',
  },
  'foundry-02': {
    id: 'foundry-02',
    name: 'GymFlow Foundry District',
    address: '815 Pine St, Seattle, WA',
    hours: '24 Hours Daily',
  },
};

export const CHECKIN_ERROR_COPY: Record<
  CheckInErrorCode,
  { title: string; message: string }
> = {
  invalid_qr: {
    title: 'Invalid GymFlow QR code',
    message: 'Invalid QR — This is not a valid GymFlow gym check-in code.',
  },
  expired_qr: {
    title: 'QR Code Expired',
    message: 'QR code expired. Please scan the latest code',
  },
  revoked_qr: {
    title: 'QR Code Expired',
    message: 'QR code expired. Please scan the latest code',
  },
  already_checked_in: {
    title: 'Already checked in today',
    message: 'Already checked in today',
  },
  wrong_gym: {
    title: 'Wrong Gym',
    message: 'This QR belongs to another gym',
  },
  inactive_kiosk: {
    title: 'Kiosk Inactive',
    message: 'This kiosk is currently inactive',
  },
  membership_frozen: {
    title: 'Membership Frozen',
    message: 'Membership is frozen. Contact your gym',
  },
  membership_expired: {
    title: 'Membership Expired',
    message: 'Membership has expired',
  },
  membership_suspended: {
    title: 'Membership Suspended',
    message: 'Membership is currently suspended',
  },
  membership_pending: {
    title: 'Membership Not Started',
    message: 'Your membership has not started yet.',
  },
  membership_pending_payment: {
    title: 'Membership Pending Payment',
    message: 'Your membership is pending payment verification. Please complete payment at the front desk to check in.',
  },
  member_deleted: {
    title: 'Account Disabled',
    message: 'Your member account is no longer active. Please contact the front desk of your gym.',
  },
  camera_permission_denied: {
    title: 'Camera Access Required',
    message: 'Camera access is required to scan',
  },
  network_error: {
    title: 'Network Error',
    message: 'Network error. Please try again',
  },
};

/**
 * Formats a Date into local YYYY-MM-DD.
 */
export function toLocalDateIso(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/**
 * Formats a Date into 12-hour clock time (e.g. "7:42 AM").
 */
export function formatTime12Hour(date: Date): string {
  let hours = date.getHours();
  const minutes = String(date.getMinutes()).padStart(2, '0');
  const suffix = hours >= 12 ? 'PM' : 'AM';
  hours = hours % 12 || 12;
  return `${hours}:${minutes} ${suffix}`;
}

/**
 * Shifts a YYYY-MM-DD date string by deltaDays (negative for past days).
 */
export function shiftDateIso(dateIso: string, deltaDays: number): string {
  const [y, m, d] = dateIso.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  dt.setDate(dt.getDate() + deltaDays);
  return toLocalDateIso(dt);
}

/**
 * Creates a temporary, stateless kiosk QR token representing the gym entrance display.
 * Contains strictly protocol version, gym location ID, rotating nonce, and short expiration timestamp.
 * Never embeds member UIDs or personal member information.
 */
export function createKioskToken(
  gymId: string,
  nowMs: number,
  ttlSeconds = 45
): string {
  const expUnix = Math.floor(nowMs / 1000) + ttlSeconds;
  const nonce = Math.abs(Math.floor((nowMs * 2654435761) % 100000000))
    .toString(36)
    .padStart(6, '0')
    .slice(0, 6);
  return `GFK1:${gymId}:${nonce}:${expUnix}`;
}

export interface ParsedKioskToken {
  version: 'GFK1';
  gymId: string;
  nonce: string;
  expUnix: number;
}

/**
 * Validates and parses a scanned kiosk QR token.
 * Rejects malformed tokens, unknown gym IDs, or any payload attempting to smuggle member PII/UIDs.
 */
export function parseKioskToken(rawToken: string): ParsedKioskToken | null {
  const trimmed = rawToken.trim();
  if (!trimmed || trimmed.length > 128) {
    return null;
  }

  // Strictly reject any payload referencing member UIDs or personal identifiers
  if (/(uid|member|email|phone|user_id)/i.test(trimmed)) {
    return null;
  }

  const parts = trimmed.split(':');
  if (parts.length !== 4) {
    return null;
  }

  const [version, gymId, nonce, expStr] = parts;
  if (version !== 'GFK1') {
    return null;
  }

  if (!AUTHORIZED_GYMS[gymId]) {
    return null;
  }

  if (!/^[a-z0-9]{4,16}$/i.test(nonce)) {
    return null;
  }

  if (!/^\d{9,12}$/.test(expStr)) {
    return null;
  }

  const expUnix = Number(expStr);
  if (!Number.isFinite(expUnix)) {
    return null;
  }

  return { version: 'GFK1', gymId, nonce, expUnix };
}

export interface VerifyCheckInInput {
  qrToken: string;
  membershipStatus: MembershipStatus;
  existingRecords: AttendanceRecord[];
  now?: Date;
  simulateNetworkFailure?: boolean;
}

/**
 * Simulates the 6-step backend check-in verification pipeline:
 * 1. Read & parse temporary kiosk QR token (no member PII).
 * 2. Verify token validity and authorized gym location.
 * 3. Verify token has not expired.
 * 4. Verify member identity and active membership status.
 * 5. Check for duplicate check-in on the same day.
 * 6. Record and return the verified attendance entry.
 */
export function verifyKioskCheckIn(
  input: VerifyCheckInInput
): CheckInVerificationResult {
  const now = input.now ?? new Date();
  const nowMs = now.getTime();
  const nowUnix = Math.floor(nowMs / 1000);
  const todayIso = toLocalDateIso(now);

  if (input.simulateNetworkFailure) {
    return {
      ok: false,
      code: 'network_error',
      ...CHECKIN_ERROR_COPY.network_error,
    };
  }

  // Steps 1 & 2: Validate kiosk token structure and gym location
  const parsed = parseKioskToken(input.qrToken);
  if (!parsed) {
    return {
      ok: false,
      code: 'invalid_qr',
      ...CHECKIN_ERROR_COPY.invalid_qr,
    };
  }

  // Step 3: Verify temporary kiosk token expiration
  if (parsed.expUnix < nowUnix) {
    return {
      ok: false,
      code: 'expired_qr',
      ...CHECKIN_ERROR_COPY.expired_qr,
    };
  }

  // Step 4: Verify member active membership status
  if (input.membershipStatus === 'frozen') {
    return {
      ok: false,
      code: 'membership_frozen',
      ...CHECKIN_ERROR_COPY.membership_frozen,
    };
  }

  if (input.membershipStatus === 'expired') {
    return {
      ok: false,
      code: 'membership_expired',
      ...CHECKIN_ERROR_COPY.membership_expired,
    };
  }

  if (input.membershipStatus === 'suspended') {
    return {
      ok: false,
      code: 'membership_suspended',
      ...CHECKIN_ERROR_COPY.membership_suspended,
    };
  }

  // Step 5: Check for duplicate check-in today
  const alreadyCheckedIn = input.existingRecords.some(
    (rec) => rec.dateIso === todayIso
  );
  if (alreadyCheckedIn) {
    return {
      ok: false,
      code: 'already_checked_in',
      ...CHECKIN_ERROR_COPY.already_checked_in,
    };
  }

  // Step 6: Record attendance
  const gym = AUTHORIZED_GYMS[parsed.gymId];
  const checkInTime = formatTime12Hour(now);
  const record: AttendanceRecord = {
    id: `att-${todayIso}-${nowMs}`,
    dateIso: todayIso,
    checkInTime,
    timestampMs: nowMs,
    gymId: gym.id,
    gymName: gym.name,
    status: 'Verified',
  };

  const updatedRecords = [record, ...input.existingRecords];
  const metrics = calculateAttendanceMetrics(updatedRecords, todayIso);

  return {
    ok: true,
    record,
    gymName: gym.name,
    checkInTime,
    newStreak: metrics.currentStreak,
    monthlyCount: metrics.monthlyCount,
  };
}

/**
 * Calculates today's status, monthly count, weekly count (last 7 days inclusive),
 * and consecutive daily streak (counting back from today if checked in, or from yesterday).
 */
export function calculateAttendanceMetrics(
  records: AttendanceRecord[],
  todayIso: string
): AttendanceMetrics {
  const sorted = [...records].sort((a, b) => b.timestampMs - a.timestampMs);
  const dateSet = new Set(records.map((r) => r.dateIso));
  const todayRecord = sorted.find((r) => r.dateIso === todayIso) ?? null;
  const lastCheckInRecord = sorted[0] ?? null;

  const currentMonthPrefix = todayIso.slice(0, 7); // YYYY-MM
  const monthlyUniqueDays = new Set(
    records
      .filter((r) => r.dateIso.startsWith(currentMonthPrefix))
      .map((r) => r.dateIso)
  );

  // Rolling 7-day window (today through 6 days ago)
  const weekStartIso = shiftDateIso(todayIso, -6);
  const weeklyUniqueDays = new Set(
    records
      .filter((r) => r.dateIso >= weekStartIso && r.dateIso <= todayIso)
      .map((r) => r.dateIso)
  );

  // Streak: if checked in today, count consecutive days starting today;
  // otherwise count consecutive days ending yesterday (active streak not yet broken).
  let streak = 0;
  let cursor = dateSet.has(todayIso) ? todayIso : shiftDateIso(todayIso, -1);
  while (dateSet.has(cursor)) {
    streak += 1;
    cursor = shiftDateIso(cursor, -1);
  }

  return {
    checkedInToday: Boolean(todayRecord),
    todayRecord,
    lastCheckInRecord,
    monthlyCount: monthlyUniqueDays.size,
    weeklyCount: weeklyUniqueDays.size,
    currentStreak: streak,
  };
}

/**
 * Builds a 35- or 42-day calendar grid (Sunday through Saturday) for a given month.
 */
export function buildMonthCalendar(
  year: number,
  monthIndex: number,
  records: AttendanceRecord[],
  todayIso: string
): CalendarDayCell[] {
  const recordByDate = new Map<string, AttendanceRecord>();
  for (const r of records) {
    if (!recordByDate.has(r.dateIso)) {
      recordByDate.set(r.dateIso, r);
    }
  }

  const firstOfMonth = new Date(year, monthIndex, 1);
  const startDayOfWeek = firstOfMonth.getDay(); // 0 = Sun
  const daysInMonth = new Date(year, monthIndex + 1, 0).getDate();

  const totalCells = Math.ceil((startDayOfWeek + daysInMonth) / 7) * 7;
  const cells: CalendarDayCell[] = [];

  for (let i = 0; i < totalCells; i++) {
    const dt = new Date(year, monthIndex, 1 - startDayOfWeek + i);
    const dateIso = toLocalDateIso(dt);
    cells.push({
      dateIso,
      dayNumber: dt.getDate(),
      inCurrentMonth: dt.getMonth() === monthIndex,
      isToday: dateIso === todayIso,
      isFuture: dateIso > todayIso,
      record: recordByDate.get(dateIso) ?? null,
    });
  }

  return cells;
}

/**
 * Formats an ISO date YYYY-MM-DD into a human-friendly label like "Thu, Nov 26" or "Today".
 */
export function formatDisplayDate(dateIso: string, todayIso: string): string {
  if (dateIso === todayIso) {
    return 'Today';
  }
  if (dateIso === shiftDateIso(todayIso, -1)) {
    return 'Yesterday';
  }
  const [y, m, d] = dateIso.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  return dt.toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  });
}

const WEEKDAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;

/**
 * Builds a 7-day rolling visual breakdown ending on todayIso that highlights
 * the exact consecutive days contributing to the member's active streak.
 */
export function buildStreakBreakdown(
  records: AttendanceRecord[],
  todayIso: string
): StreakBreakdownSummary {
  const recordByDate = new Map<string, AttendanceRecord>();
  for (const rec of records) {
    if (!recordByDate.has(rec.dateIso)) {
      recordByDate.set(rec.dateIso, rec);
    }
  }

  const checkedInToday = recordByDate.has(todayIso);
  const streakDates = new Set<string>();
  let cursor = checkedInToday ? todayIso : shiftDateIso(todayIso, -1);
  let streakEndDateIso: string | null = null;
  let streakStartDateIso: string | null = null;

  while (recordByDate.has(cursor)) {
    if (!streakEndDateIso) {
      streakEndDateIso = cursor;
    }
    streakStartDateIso = cursor;
    streakDates.add(cursor);
    cursor = shiftDateIso(cursor, -1);
  }

  const days: StreakDayBreakdown[] = [];
  let visibleStreakDays = 0;

  for (let offset = -6; offset <= 0; offset += 1) {
    const dateIso = shiftDateIso(todayIso, offset);
    const [y, m, d] = dateIso.split('-').map(Number);
    const dt = new Date(y, m - 1, d);
    const record = recordByDate.get(dateIso) ?? null;
    const isToday = offset === 0;
    const visited = Boolean(record);
    const inStreak = streakDates.has(dateIso);
    if (inStreak) {
      visibleStreakDays += 1;
    }

    days.push({
      dateIso,
      weekdayShort: WEEKDAY_SHORT[dt.getDay()],
      dayNumber: d,
      isToday,
      visited,
      inStreak,
      isPendingToday: isToday && !visited,
      record,
    });
  }

  const streakCount = streakDates.size;
  const earlierStreakDays = Math.max(0, streakCount - visibleStreakDays);

  return {
    streakCount,
    checkedInToday,
    days,
    earlierStreakDays,
    streakStartDateIso,
    streakEndDateIso,
  };
}
