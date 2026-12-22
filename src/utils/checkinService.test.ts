import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildMonthCalendar,
  buildStreakBreakdown,
  calculateAttendanceMetrics,
  createKioskToken,
  parseKioskToken,
  shiftDateIso,
  toLocalDateIso,
  verifyKioskCheckIn,
} from './checkinService';
import type { AttendanceRecord } from '../types/gymflow';

function makeRecord(dateIso: string, time = '7:30 AM', gymName = 'GymFlow Meridian Club'): AttendanceRecord {
  const [y, m, d] = dateIso.split('-').map(Number);
  return {
    id: `att-${dateIso}`,
    dateIso,
    checkInTime: time,
    timestampMs: new Date(y, m - 1, d, 7, 30, 0).getTime(),
    gymId: 'meridian-01',
    gymName,
    status: 'Verified',
  };
}

test('createKioskToken creates a valid stateless token with no member PII', () => {
  const now = new Date(2026, 10, 27, 8, 15, 0);
  const token = createKioskToken('meridian-01', now.getTime(), 60);
  const parsed = parseKioskToken(token);

  assert.ok(parsed);
  assert.equal(parsed.version, 'GFK1');
  assert.equal(parsed.gymId, 'meridian-01');
  assert.equal(parsed.expUnix, Math.floor(now.getTime() / 1000) + 60);
});

test('parseKioskToken rejects malformed tokens and any payload containing member UID/PII', () => {
  assert.equal(parseKioskToken(''), null);
  assert.equal(parseKioskToken('https://example.com/checkin'), null);
  assert.equal(parseKioskToken('GFK1:unknown-gym:abc123:1900000000'), null);
  assert.equal(parseKioskToken('GFK1:meridian-01:member_uid_99:1900000000'), null);
  assert.equal(parseKioskToken('uid=12345&gym=meridian-01'), null);
});

test('verifyKioskCheckIn succeeds with fresh kiosk token and active membership', () => {
  const now = new Date(2026, 10, 27, 8, 15, 0);
  const todayIso = toLocalDateIso(now);
  const existing = [
    makeRecord(shiftDateIso(todayIso, -1)),
    makeRecord(shiftDateIso(todayIso, -2)),
  ];
  const token = createKioskToken('meridian-01', now.getTime(), 45);

  const result = verifyKioskCheckIn({
    qrToken: token,
    membershipStatus: 'active',
    existingRecords: existing,
    now,
  });

  assert.equal(result.ok, true);
  if (result.ok) {
    assert.equal(result.gymName, 'GymFlow Meridian Club');
    assert.equal(result.checkInTime, '8:15 AM');
    assert.equal(result.record.dateIso, todayIso);
    assert.equal(result.newStreak, 3);
    assert.equal(result.monthlyCount, 3);
  }
});

test('verifyKioskCheckIn returns exact copy for invalid QR', () => {
  const now = new Date(2026, 10, 27, 8, 15, 0);
  const result = verifyKioskCheckIn({
    qrToken: 'INVALID-RANDOM-PAYLOAD',
    membershipStatus: 'active',
    existingRecords: [],
    now,
  });

  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.equal(result.code, 'invalid_qr');
    assert.equal(result.title, 'Invalid GymFlow QR code');
    assert.equal(
      result.message,
      'Invalid QR — This is not a valid GymFlow gym check-in code.'
    );
  }
});

test('verifyKioskCheckIn returns exact copy for expired QR', () => {
  const now = new Date(2026, 10, 27, 8, 15, 0);
  const expiredToken = createKioskToken('meridian-01', now.getTime() - 120_000, 30);

  const result = verifyKioskCheckIn({
    qrToken: expiredToken,
    membershipStatus: 'active',
    existingRecords: [],
    now,
  });

  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.equal(result.code, 'expired_qr');
    assert.equal(result.message, 'QR code expired. Please scan the latest code');
  }
});

test('verifyKioskCheckIn returns exact copy for already checked in today', () => {
  const now = new Date(2026, 10, 27, 17, 30, 0);
  const todayIso = toLocalDateIso(now);
  const token = createKioskToken('meridian-01', now.getTime(), 45);

  const result = verifyKioskCheckIn({
    qrToken: token,
    membershipStatus: 'active',
    existingRecords: [makeRecord(todayIso, '7:10 AM')],
    now,
  });

  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.equal(result.code, 'already_checked_in');
    assert.equal(result.message, 'Already checked in today');
  }
});

test('verifyKioskCheckIn returns exact copy for frozen, expired, and suspended memberships', () => {
  const now = new Date(2026, 10, 27, 9, 0, 0);
  const token = createKioskToken('meridian-01', now.getTime(), 45);

  const frozenRes = verifyKioskCheckIn({
    qrToken: token,
    membershipStatus: 'frozen',
    existingRecords: [],
    now,
  });
  assert.equal(frozenRes.ok, false);
  if (!frozenRes.ok) {
    assert.equal(frozenRes.code, 'membership_frozen');
    assert.equal(frozenRes.message, 'Membership is frozen. Contact your gym');
  }

  const expiredRes = verifyKioskCheckIn({
    qrToken: token,
    membershipStatus: 'expired',
    existingRecords: [],
    now,
  });
  assert.equal(expiredRes.ok, false);
  if (!expiredRes.ok) {
    assert.equal(expiredRes.code, 'membership_expired');
    assert.equal(expiredRes.message, 'Membership has expired');
  }

  const suspendedRes = verifyKioskCheckIn({
    qrToken: token,
    membershipStatus: 'suspended',
    existingRecords: [],
    now,
  });
  assert.equal(suspendedRes.ok, false);
  if (!suspendedRes.ok) {
    assert.equal(suspendedRes.code, 'membership_suspended');
    assert.equal(suspendedRes.message, 'Membership is currently suspended');
  }
});

test('verifyKioskCheckIn returns exact copy for simulated network error', () => {
  const now = new Date(2026, 10, 27, 9, 0, 0);
  const token = createKioskToken('meridian-01', now.getTime(), 45);

  const result = verifyKioskCheckIn({
    qrToken: token,
    membershipStatus: 'active',
    existingRecords: [],
    now,
    simulateNetworkFailure: true,
  });

  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.equal(result.code, 'network_error');
    assert.equal(result.message, 'Network error. Please try again');
  }
});

test('calculateAttendanceMetrics and buildMonthCalendar compute streaks, weekly/monthly totals, and grid', () => {
  const todayIso = '2026-11-27';
  const records = [
    makeRecord('2026-11-26', '7:15 AM'),
    makeRecord('2026-11-25', '6:50 AM'),
    makeRecord('2026-11-24', '7:05 AM'),
    makeRecord('2026-11-20', '6:12 PM'),
    makeRecord('2026-11-12', '7:40 AM'),
  ];

  const metrics = calculateAttendanceMetrics(records, todayIso);
  assert.equal(metrics.checkedInToday, false);
  assert.equal(metrics.currentStreak, 3);
  assert.equal(metrics.weeklyCount, 3);
  assert.equal(metrics.monthlyCount, 5);
  assert.equal(metrics.lastCheckInRecord?.dateIso, '2026-11-26');

  const grid = buildMonthCalendar(2026, 10, records, todayIso);
  assert.equal(grid.length % 7, 0);
  const nov26 = grid.find((c) => c.dateIso === '2026-11-26');
  const nov27 = grid.find((c) => c.dateIso === '2026-11-27');
  assert.ok(nov26?.record);
  assert.equal(nov27?.isToday, true);
  assert.equal(nov27?.record, null);
});

test('buildStreakBreakdown identifies active streak days, earlier visits, rest days, and pending today', () => {
  const todayIso = '2026-11-27';
  const records = [
    makeRecord('2026-11-26', '7:18 AM'),
    makeRecord('2026-11-25', '7:04 AM'),
    makeRecord('2026-11-24', '6:12 PM'),
    makeRecord('2026-11-23', '7:32 AM'),
    // 2026-11-22 is a rest day
    makeRecord('2026-11-21', '8:45 AM'),
  ];

  const breakdown = buildStreakBreakdown(records, todayIso);
  assert.equal(breakdown.streakCount, 4);
  assert.equal(breakdown.checkedInToday, false);
  assert.equal(breakdown.earlierStreakDays, 0);
  assert.equal(breakdown.streakStartDateIso, '2026-11-23');
  assert.equal(breakdown.streakEndDateIso, '2026-11-26');
  assert.equal(breakdown.days.length, 7);

  // Day -6 (Nov 21): visited outside streak
  assert.equal(breakdown.days[0].visited, true);
  assert.equal(breakdown.days[0].inStreak, false);
  // Day -5 (Nov 22): rest day
  assert.equal(breakdown.days[1].visited, false);
  assert.equal(breakdown.days[1].inStreak, false);
  // Days -4..-1 (Nov 23..26): active streak
  assert.deepEqual(
    breakdown.days.slice(2, 6).map((d) => d.inStreak),
    [true, true, true, true]
  );
  // Today (Nov 27): pending
  assert.equal(breakdown.days[6].isToday, true);
  assert.equal(breakdown.days[6].isPendingToday, true);
  assert.equal(breakdown.days[6].inStreak, false);
});

test('buildStreakBreakdown extends to include today and tracks streaks longer than 7 days', () => {
  const todayIso = '2026-11-27';
  const nineDayRecords = Array.from({ length: 9 }, (_, i) =>
    makeRecord(shiftDateIso(todayIso, -i), '7:00 AM')
  );

  const breakdown = buildStreakBreakdown(nineDayRecords, todayIso);
  assert.equal(breakdown.streakCount, 9);
  assert.equal(breakdown.checkedInToday, true);
  assert.equal(breakdown.earlierStreakDays, 2);
  assert.equal(breakdown.streakStartDateIso, '2026-11-19');
  assert.equal(breakdown.streakEndDateIso, '2026-11-27');
  assert.equal(breakdown.days.every((d) => d.inStreak), true);
  assert.equal(breakdown.days[6].isPendingToday, false);

  const emptyBreakdown = buildStreakBreakdown([], todayIso);
  assert.equal(emptyBreakdown.streakCount, 0);
  assert.equal(emptyBreakdown.days.some((d) => d.inStreak), false);
  assert.equal(emptyBreakdown.days[6].isPendingToday, true);
});
