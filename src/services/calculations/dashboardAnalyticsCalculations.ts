import type {
  GymAttendanceRecord,
  GymMemberRecord,
  InvoiceRecord,
  MembershipRecord,
  PaymentRecord,
} from '../../types/saas';
import {
  addCalendarDays,
  addCalendarMonths,
  diffCalendarDays,
  isValidIsoDate,
} from './dateCalculations.ts';
import { getEffectiveMembershipStatus } from './membershipCalculations.ts';
import { deriveMemberDisplayStatus } from './ownerDashboardCalculations.ts';
import { getNetPaymentContributionMinor } from './paymentCalculations.ts';

export type DashboardDateRangePreset =
  | '7d'
  | '14d'
  | '30d'
  | '3m'
  | '6m'
  | '12m'
  | 'custom';

export type AnalyticsGranularity = 'daily' | 'weekly' | 'monthly';

export interface ResolvedDateRange {
  preset: DashboardDateRangePreset;
  startDate: string;
  endDate: string;
  dayCount: number;
  defaultGranularity: AnalyticsGranularity;
}

export interface TimeBucket {
  key: string;
  label: string;
  startDate: string;
  endDate: string;
}

export interface RevenueTrendPoint {
  key: string;
  label: string;
  startDate: string;
  endDate: string;
  grossMinor: number;
  refundsMinor: number;
  netMinor: number;
  paymentCount: number;
  refundCount: number;
}

export interface RevenueTrendAnalytics {
  granularity: AnalyticsGranularity;
  startDate: string;
  endDate: string;
  totalGrossMinor: number;
  totalRefundsMinor: number;
  totalNetMinor: number;
  totalPaymentCount: number;
  totalRefundCount: number;
  excludedFailedCount: number;
  excludedPendingCount: number;
  points: RevenueTrendPoint[];
}

export interface AttendanceTrendPoint {
  key: string;
  label: string;
  startDate: string;
  endDate: string;
  checkIns: number;
  uniqueMembers: number;
}

export interface AttendanceTrendAnalytics {
  granularity: AnalyticsGranularity;
  startDate: string;
  endDate: string;
  totalCheckIns: number;
  uniqueMembers: number;
  averagePerBucket: number;
  peakBucketLabel: string | null;
  peakBucketCount: number;
  points: AttendanceTrendPoint[];
}

export interface MembershipGrowthPoint {
  key: string;
  label: string;
  startDate: string;
  endDate: string;
  newRegistrations: number;
  expiredMemberships: number;
  netChange: number;
}

export interface MembershipGrowthAnalytics {
  granularity: AnalyticsGranularity;
  startDate: string;
  endDate: string;
  totalNewRegistrations: number;
  totalExpiredMemberships: number;
  netGrowth: number;
  points: MembershipGrowthPoint[];
}

export type MembershipDistributionCategory =
  | 'ACTIVE'
  | 'EXPIRING_SOON'
  | 'EXPIRED'
  | 'FROZEN';

export type MembershipDetailedCategory =
  | 'ACTIVE'
  | 'TRIAL'
  | 'PENDING_PAYMENT'
  | 'EXPIRING_SOON'
  | 'EXPIRED'
  | 'SUSPENDED'
  | 'FROZEN';

export interface MembershipDistributionSegment {
  category: MembershipDistributionCategory;
  label: string;
  count: number;
  sharePercent: number;
}

export interface MembershipDetailedSegment {
  category: MembershipDetailedCategory;
  label: string;
  count: number;
  sharePercent: number;
}

export interface MembershipDistributionAnalytics {
  totalMembers: number;
  segments: MembershipDistributionSegment[];
  detailedSegments?: MembershipDetailedSegment[];
}

export type PaymentOverviewCategory =
  | 'PAID'
  | 'PARTIAL'
  | 'PENDING'
  | 'OVERDUE';

export interface PaymentOverviewBucket {
  category: PaymentOverviewCategory;
  label: string;
  count: number;
  totalBilledMinor: number;
  collectedMinor: number;
  outstandingMinor: number;
}

export interface PaymentOverviewAnalytics {
  startDate: string;
  endDate: string;
  totalInvoices: number;
  totalBilledMinor: number;
  totalCollectedMinor: number;
  totalOutstandingMinor: number;
  collectionRatePercent: number;
  failedPaymentCount: number;
  pendingPaymentCount: number;
  buckets: PaymentOverviewBucket[];
}

export interface AttendancePerformanceDayBucket {
  dayIndex: number; // 0 = Mon .. 6 = Sun
  label: string;
  fullLabel: string;
  checkIns: number;
  uniqueMembers: number;
  averagePerOccurrence: number;
}

export interface AttendancePerformanceAnalytics {
  startDate: string;
  endDate: string;
  dayCount: number;
  totalCheckIns: number;
  averageDailyCheckIns: number;
  peakDays: string[];
  peakDayCount: number;
  activeEngagedMembers: number;
  inactiveMembersCount: number;
  neverAttendedCount: number;
  totalActivePool: number;
  dayOfWeek: AttendancePerformanceDayBucket[];
}

export interface GymDashboardAnalyticsBundle {
  revenueTrend: RevenueTrendAnalytics;
  attendanceTrend: AttendanceTrendAnalytics;
  attendanceTrend14d?: AttendanceTrendAnalytics;
  membershipGrowth: MembershipGrowthAnalytics;
  membershipDistribution: MembershipDistributionAnalytics;
  paymentOverview: PaymentOverviewAnalytics;
  attendancePerformance?: AttendancePerformanceAnalytics;
}

const SHORT_MONTHS = [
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

const VALID_PRESETS = new Set<DashboardDateRangePreset>([
  '7d',
  '14d',
  '30d',
  '3m',
  '6m',
  '12m',
  'custom',
]);

const VALID_GRANULARITIES = new Set<AnalyticsGranularity>([
  'daily',
  'weekly',
  'monthly',
]);

export function parseDateRangePreset(
  raw: unknown,
  fallback: DashboardDateRangePreset = '30d'
): DashboardDateRangePreset {
  if (
    typeof raw === 'string' &&
    VALID_PRESETS.has(raw as DashboardDateRangePreset)
  ) {
    return raw as DashboardDateRangePreset;
  }
  return fallback;
}

export function parseAnalyticsGranularity(
  raw: unknown
): AnalyticsGranularity | null {
  if (
    typeof raw === 'string' &&
    VALID_GRANULARITIES.has(raw as AnalyticsGranularity)
  ) {
    return raw as AnalyticsGranularity;
  }
  return null;
}

export function suggestGranularityForDays(
  dayCount: number
): AnalyticsGranularity {
  if (dayCount <= 35) return 'daily';
  if (dayCount <= 125) return 'weekly';
  return 'monthly';
}

/**
 * Resolves a dashboard date range preset or validated custom date range
 * in the gym's local YYYY-MM-DD calendar.
 */
export function resolveDashboardDateRange(params: {
  preset?: DashboardDateRangePreset;
  startDate?: string;
  endDate?: string;
  todayIso: string;
}): { ok: true; range: ResolvedDateRange } | { ok: false; error: string } {
  const preset = params.preset ?? '30d';
  const todayIso = params.todayIso;

  let startDate: string;
  let endDate: string = todayIso;

  if (preset === 'custom') {
    const rawStart = (params.startDate ?? '').trim();
    const rawEnd = (params.endDate ?? '').trim();
    if (!isValidIsoDate(rawStart) || !isValidIsoDate(rawEnd)) {
      return {
        ok: false,
        error: 'Custom date range requires valid YYYY-MM-DD start and end dates.',
      };
    }
    if (rawStart > rawEnd) {
      return {
        ok: false,
        error: 'Start date cannot be after end date.',
      };
    }
    const span = diffCalendarDays(rawStart, rawEnd) + 1;
    if (span > 731) {
      return {
        ok: false,
        error: 'Custom date range cannot exceed 24 months.',
      };
    }
    startDate = rawStart;
    endDate = rawEnd;
  } else if (preset === '7d') {
    startDate = addCalendarDays(todayIso, -6);
  } else if (preset === '14d') {
    startDate = addCalendarDays(todayIso, -13);
  } else if (preset === '30d') {
    startDate = addCalendarDays(todayIso, -29);
  } else if (preset === '3m') {
    startDate = addCalendarDays(addCalendarMonths(todayIso, -3), 1);
  } else if (preset === '6m') {
    startDate = addCalendarDays(addCalendarMonths(todayIso, -6), 1);
  } else {
    // 12m
    startDate = addCalendarDays(addCalendarMonths(todayIso, -12), 1);
  }

  const dayCount = Math.max(1, diffCalendarDays(startDate, endDate) + 1);
  return {
    ok: true,
    range: {
      preset,
      startDate,
      endDate,
      dayCount,
      defaultGranularity: suggestGranularityForDays(dayCount),
    },
  };
}

function formatShortDay(dateIso: string): string {
  const [, m, d] = dateIso.split('-').map(Number);
  return `${d} ${SHORT_MONTHS[m - 1]}`;
}

function formatShortMonth(ym: string): string {
  const [y, m] = ym.split('-').map(Number);
  return `${SHORT_MONTHS[m - 1]} '${String(y).slice(-2)}`;
}

/**
 * Returns the ISO Monday date (YYYY-MM-DD) for the week containing dateIso.
 */
function getMondayOfWeek(dateIso: string): string {
  const [y, m, d] = dateIso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const dow = dt.getUTCDay(); // 0=Sun..6=Sat
  const offsetToMonday = dow === 0 ? -6 : 1 - dow;
  return addCalendarDays(dateIso, offsetToMonday);
}

/**
 * Generates contiguous, non-overlapping daily, weekly, or monthly calendar buckets
 * spanning [startDate, endDate] inclusive.
 */
export function buildTimeBuckets(
  startDate: string,
  endDate: string,
  granularity: AnalyticsGranularity
): TimeBucket[] {
  if (startDate > endDate) return [];

  if (granularity === 'daily') {
    const buckets: TimeBucket[] = [];
    const totalDays = diffCalendarDays(startDate, endDate) + 1;
    for (let i = 0; i < totalDays; i += 1) {
      const dateIso = addCalendarDays(startDate, i);
      buckets.push({
        key: dateIso,
        label: formatShortDay(dateIso),
        startDate: dateIso,
        endDate: dateIso,
      });
    }
    return buckets;
  }

  if (granularity === 'weekly') {
    const buckets: TimeBucket[] = [];
    let weekStart = getMondayOfWeek(startDate);
    while (weekStart <= endDate) {
      const weekEnd = addCalendarDays(weekStart, 6);
      const clampedStart = weekStart < startDate ? startDate : weekStart;
      const clampedEnd = weekEnd > endDate ? endDate : weekEnd;
      buckets.push({
        key: clampedStart,
        label: formatShortDay(clampedStart),
        startDate: clampedStart,
        endDate: clampedEnd,
      });
      weekStart = addCalendarDays(weekStart, 7);
    }
    return buckets;
  }

  // monthly
  const buckets: TimeBucket[] = [];
  let [year, month] = startDate.split('-').map(Number);
  const [endYear, endMonth] = endDate.split('-').map(Number);

  while (year < endYear || (year === endYear && month <= endMonth)) {
    const ym = `${year}-${String(month).padStart(2, '0')}`;
    const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
    const monthStart = `${ym}-01`;
    const monthEnd = `${ym}-${String(lastDay).padStart(2, '0')}`;
    const clampedStart = monthStart < startDate ? startDate : monthStart;
    const clampedEnd = monthEnd > endDate ? endDate : monthEnd;

    buckets.push({
      key: ym,
      label: formatShortMonth(ym),
      startDate: clampedStart,
      endDate: clampedEnd,
    });

    month += 1;
    if (month > 12) {
      month = 1;
      year += 1;
    }
  }

  return buckets;
}

function findBucketIndexForDate(
  buckets: TimeBucket[],
  dateIso: string
): number {
  let lo = 0;
  let hi = buckets.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const b = buckets[mid];
    if (dateIso < b.startDate) {
      hi = mid - 1;
    } else if (dateIso > b.endDate) {
      lo = mid + 1;
    } else {
      return mid;
    }
  }
  return -1;
}

/**
 * Deduplicates payment records by id and non-empty idempotencyKey so the same
 * transaction is never counted twice.
 */
export function deduplicatePayments(
  payments: PaymentRecord[]
): PaymentRecord[] {
  const seenIds = new Set<string>();
  const seenKeys = new Set<string>();
  const unique: PaymentRecord[] = [];

  for (const payment of payments) {
    if (!payment || !payment.id) continue;
    if (seenIds.has(payment.id)) continue;
    const normalizedKey = payment.idempotencyKey?.trim();
    if (normalizedKey && seenKeys.has(normalizedKey)) continue;

    seenIds.add(payment.id);
    if (normalizedKey) seenKeys.add(normalizedKey);
    unique.push(payment);
  }

  return unique;
}

/**
 * Builds daily, weekly, or monthly Revenue Trend analytics from actual payments.
 * - Deduplicates payments by id / idempotencyKey.
 * - Excludes FAILED, PENDING, and CANCELLED transactions from collections.
 * - Tracks refunds separately (allocated by refundDate when available) and
 *   computes exact net collections = gross - refunds.
 */
export function buildRevenueTrendSeries(params: {
  payments: PaymentRecord[];
  startDate: string;
  endDate: string;
  granularity: AnalyticsGranularity;
}): RevenueTrendAnalytics {
  const { startDate, endDate, granularity } = params;
  const buckets = buildTimeBuckets(startDate, endDate, granularity);
  const points: RevenueTrendPoint[] = buckets.map((b) => ({
    ...b,
    grossMinor: 0,
    refundsMinor: 0,
    netMinor: 0,
    paymentCount: 0,
    refundCount: 0,
  }));

  const uniquePayments = deduplicatePayments(params.payments);

  let totalGrossMinor = 0;
  let totalRefundsMinor = 0;
  let totalPaymentCount = 0;
  let totalRefundCount = 0;
  let excludedFailedCount = 0;
  let excludedPendingCount = 0;

  for (const payment of uniquePayments) {
    const paymentInRange =
      isValidIsoDate(payment.paymentDate) &&
      payment.paymentDate >= startDate &&
      payment.paymentDate <= endDate;

    if (payment.status === 'FAILED' || payment.status === 'CANCELLED') {
      if (paymentInRange) excludedFailedCount += 1;
      continue;
    }

    if (payment.status === 'PENDING') {
      if (paymentInRange) excludedPendingCount += 1;
      continue;
    }

    // Gross collected: only SUCCESS and PARTIALLY_REFUNDED/REFUNDED originally collected funds
    // Note: fully REFUNDED payments have their refund subtracted separately so net contribution = 0
    // and gross - refunds === net reconciles identically with calculateGymRevenueMetrics.
    if (
      paymentInRange &&
      (payment.status === 'SUCCESS' ||
        payment.status === 'PARTIALLY_REFUNDED' ||
        payment.status === 'REFUNDED')
    ) {
      const { grossMinor } = getNetPaymentContributionMinor(payment);
      const idx = findBucketIndexForDate(buckets, payment.paymentDate);
      if (idx !== -1 && grossMinor > 0) {
        points[idx].grossMinor += grossMinor;
        points[idx].paymentCount += 1;
        totalGrossMinor += grossMinor;
        totalPaymentCount += 1;
      }
    }

    // Refunds tracked separately on their actual refundDate (or paymentDate fallback)
    if (payment.refundHistory && payment.refundHistory.length > 0) {
      const seenRefundIds = new Set<string>();
      for (const ref of payment.refundHistory) {
        if (ref.id && seenRefundIds.has(ref.id)) continue;
        if (ref.id) seenRefundIds.add(ref.id);
        const refDate = isValidIsoDate(ref.refundDate)
          ? ref.refundDate
          : payment.paymentDate;
        if (refDate >= startDate && refDate <= endDate) {
          const refAmt = Math.max(0, Math.round(ref.amountMinor));
          const idx = findBucketIndexForDate(buckets, refDate);
          if (idx !== -1 && refAmt > 0) {
            points[idx].refundsMinor += refAmt;
            points[idx].refundCount += 1;
            totalRefundsMinor += refAmt;
            totalRefundCount += 1;
          }
        }
      }
    } else if (
      paymentInRange &&
      (payment.status === 'REFUNDED' || payment.status === 'PARTIALLY_REFUNDED')
    ) {
      const refAmt =
        payment.status === 'REFUNDED'
          ? Math.max(
              Math.round(payment.refundAmountMinor),
              Math.round(payment.amountMinor)
            )
          : Math.max(0, Math.round(payment.refundAmountMinor));
      const idx = findBucketIndexForDate(buckets, payment.paymentDate);
      if (idx !== -1 && refAmt > 0) {
        points[idx].refundsMinor += refAmt;
        points[idx].refundCount += 1;
        totalRefundsMinor += refAmt;
        totalRefundCount += 1;
      }
    }
  }

  for (const pt of points) {
    pt.netMinor = pt.grossMinor - pt.refundsMinor;
  }

  return {
    granularity,
    startDate,
    endDate,
    totalGrossMinor,
    totalRefundsMinor,
    totalNetMinor: totalGrossMinor - totalRefundsMinor,
    totalPaymentCount,
    totalRefundCount,
    excludedFailedCount,
    excludedPendingCount,
    points,
  };
}

/**
 * Builds daily, weekly, or monthly Attendance Analytics from actual successful check-ins.
 * - Counts only status === 'SUCCESS' records.
 * - Deduplicates same-member same-day check-ins so repeat scans do not inflate counts.
 */
export function buildAttendanceTrendSeries(params: {
  records: GymAttendanceRecord[];
  startDate: string;
  endDate: string;
  granularity: AnalyticsGranularity;
}): AttendanceTrendAnalytics {
  const { records, startDate, endDate, granularity } = params;
  const buckets = buildTimeBuckets(startDate, endDate, granularity);

  const bucketMemberSets: Array<Set<string>> = buckets.map(() => new Set());
  const points: AttendanceTrendPoint[] = buckets.map((b) => ({
    ...b,
    checkIns: 0,
    uniqueMembers: 0,
  }));

  const seenRecordIds = new Set<string>();
  const seenMemberDayKeys = new Set<string>();
  const overallMembers = new Set<string>();
  let totalCheckIns = 0;

  for (const rec of records) {
    if (!rec || rec.status !== 'SUCCESS') continue;
    if (rec.id && seenRecordIds.has(rec.id)) continue;
    if (rec.id) seenRecordIds.add(rec.id);

    if (
      !isValidIsoDate(rec.checkInDate) ||
      rec.checkInDate < startDate ||
      rec.checkInDate > endDate
    ) {
      continue;
    }

    const memberDayKey = `${rec.memberId}::${rec.checkInDate}`;
    if (seenMemberDayKeys.has(memberDayKey)) continue;
    seenMemberDayKeys.add(memberDayKey);

    const idx = findBucketIndexForDate(buckets, rec.checkInDate);
    if (idx === -1) continue;

    points[idx].checkIns += 1;
    bucketMemberSets[idx].add(rec.memberId);
    overallMembers.add(rec.memberId);
    totalCheckIns += 1;
  }

  let peakBucketLabel: string | null = null;
  let peakBucketCount = 0;

  for (let i = 0; i < points.length; i += 1) {
    points[i].uniqueMembers = bucketMemberSets[i].size;
    if (points[i].checkIns > peakBucketCount) {
      peakBucketCount = points[i].checkIns;
      peakBucketLabel = points[i].label;
    }
  }

  const averagePerBucket =
    points.length > 0 ? Number((totalCheckIns / points.length).toFixed(1)) : 0;

  return {
    granularity,
    startDate,
    endDate,
    totalCheckIns,
    uniqueMembers: overallMembers.size,
    averagePerBucket,
    peakBucketLabel,
    peakBucketCount,
    points,
  };
}

/**
 * Builds Membership Growth comparing new member registrations (by dateOfJoining)
 * against expired memberships (by actual endDate < todayIso) across the date range.
 */
export function buildMembershipGrowthSeries(params: {
  members: GymMemberRecord[];
  memberships: MembershipRecord[];
  startDate: string;
  endDate: string;
  todayIso: string;
  granularity: AnalyticsGranularity;
}): MembershipGrowthAnalytics {
  const { members, memberships, startDate, endDate, todayIso, granularity } =
    params;
  const buckets = buildTimeBuckets(startDate, endDate, granularity);
  const points: MembershipGrowthPoint[] = buckets.map((b) => ({
    ...b,
    newRegistrations: 0,
    expiredMemberships: 0,
    netChange: 0,
  }));

  const seenMemberIds = new Set<string>();
  let totalNewRegistrations = 0;
  for (const member of members) {
    if (!member || !member.id || seenMemberIds.has(member.id)) continue;
    seenMemberIds.add(member.id);

    if (
      isValidIsoDate(member.dateOfJoining) &&
      member.dateOfJoining >= startDate &&
      member.dateOfJoining <= endDate
    ) {
      const idx = findBucketIndexForDate(buckets, member.dateOfJoining);
      if (idx !== -1) {
        points[idx].newRegistrations += 1;
        totalNewRegistrations += 1;
      }
    }
  }

  const seenMembershipIds = new Set<string>();
  let totalExpiredMemberships = 0;
  for (const ms of memberships) {
    if (!ms || !ms.id || seenMembershipIds.has(ms.id)) continue;
    seenMembershipIds.add(ms.id);

    // Count only memberships whose term has actually expired (< todayIso) within the selected range
    if (
      isValidIsoDate(ms.endDate) &&
      ms.endDate < todayIso &&
      ms.endDate >= startDate &&
      ms.endDate <= endDate
    ) {
      const idx = findBucketIndexForDate(buckets, ms.endDate);
      if (idx !== -1) {
        points[idx].expiredMemberships += 1;
        totalExpiredMemberships += 1;
      }
    }
  }

  for (const pt of points) {
    pt.netChange = pt.newRegistrations - pt.expiredMemberships;
  }

  return {
    granularity,
    startDate,
    endDate,
    totalNewRegistrations,
    totalExpiredMemberships,
    netGrowth: totalNewRegistrations - totalExpiredMemberships,
    points,
  };
}

/**
 * Builds mutually exclusive Membership Distribution across Active, Expiring Soon,
 * Expired, and Frozen using the single authoritative lifecycle evaluator.
 * Every non-archived member is counted in exactly ONE category.
 */
export function buildMembershipDistribution(params: {
  members: GymMemberRecord[];
  getCurrentMembership: (memberId: string) => MembershipRecord | null;
  getPaymentActivationState?: (memberId: string) => 'ACTIVATED' | 'PENDING_PAYMENT';
  todayIso: string;
}): MembershipDistributionAnalytics {
  const { members, getCurrentMembership, getPaymentActivationState, todayIso } = params;

  const counts: Record<MembershipDistributionCategory, number> = {
    ACTIVE: 0,
    EXPIRING_SOON: 0,
    EXPIRED: 0,
    FROZEN: 0,
  };

  const detailedCounts: Record<MembershipDetailedCategory, number> = {
    ACTIVE: 0,
    TRIAL: 0,
    PENDING_PAYMENT: 0,
    EXPIRING_SOON: 0,
    EXPIRED: 0,
    SUSPENDED: 0,
    FROZEN: 0,
  };

  const seenMemberIds = new Set<string>();
  let totalMembers = 0;

  for (const member of members) {
    if (!member || member.accountStatus === 'ARCHIVED') continue;
    if (seenMemberIds.has(member.id)) continue;
    seenMemberIds.add(member.id);
    totalMembers += 1;

    const current = getCurrentMembership(member.id);
    const eff = current
      ? current.suspended
        ? 'SUSPENDED'
        : getEffectiveMembershipStatus(current, todayIso)
      : 'NONE';

    const lifecycle = deriveMemberDisplayStatus({
      accountStatus: member.accountStatus,
      effectiveMembershipStatus: eff,
      currentMembership: current,
      todayIso,
      paymentActivationState: getPaymentActivationState
        ? getPaymentActivationState(member.id)
        : current?.paymentActivationStatus,
    });

    if (current?.suspended || eff === 'SUSPENDED') {
      counts.EXPIRED += 1;
      detailedCounts.SUSPENDED += 1;
    } else if (lifecycle.status === 'PENDING_PAYMENT') {
      counts.EXPIRED += 1;
      detailedCounts.PENDING_PAYMENT += 1;
    } else if (lifecycle.status === 'TRIAL') {
      counts.ACTIVE += 1;
      detailedCounts.TRIAL += 1;
    } else if (lifecycle.status === 'ACTIVE') {
      counts.ACTIVE += 1;
      detailedCounts.ACTIVE += 1;
    } else if (lifecycle.status === 'EXPIRING_SOON') {
      counts.EXPIRING_SOON += 1;
      detailedCounts.EXPIRING_SOON += 1;
    } else if (lifecycle.status === 'FROZEN') {
      counts.FROZEN += 1;
      detailedCounts.FROZEN += 1;
    } else {
      // EXPIRED_GRACE, FROZEN_PAYMENT_REQUIRED (auto-frozen after expiry), NO_PLAN, PENDING
      counts.EXPIRED += 1;
      detailedCounts.EXPIRED += 1;
    }
  }

  const ordered: Array<{
    category: MembershipDistributionCategory;
    label: string;
  }> = [
    { category: 'ACTIVE', label: 'Active' },
    { category: 'EXPIRING_SOON', label: 'Expiring soon' },
    { category: 'EXPIRED', label: 'Expired' },
    { category: 'FROZEN', label: 'Frozen' },
  ];

  const segments: MembershipDistributionSegment[] = ordered.map(
    ({ category, label }) => {
      const count = counts[category];
      const sharePercent =
        totalMembers > 0
          ? Number(((count / totalMembers) * 100).toFixed(1))
          : 0;
      return {
        category,
        label,
        count,
        sharePercent,
      };
    }
  );

  const detailedOrdered: Array<{
    category: MembershipDetailedCategory;
    label: string;
  }> = [
    { category: 'ACTIVE', label: 'Active' },
    { category: 'TRIAL', label: 'Trial' },
    { category: 'PENDING_PAYMENT', label: 'Pending Payment' },
    { category: 'EXPIRING_SOON', label: 'Expiring soon' },
    { category: 'EXPIRED', label: 'Expired' },
    { category: 'SUSPENDED', label: 'Suspended' },
    { category: 'FROZEN', label: 'Frozen' },
  ];

  const detailedSegments: MembershipDetailedSegment[] = detailedOrdered.map(
    ({ category, label }) => {
      const count = detailedCounts[category];
      const sharePercent =
        totalMembers > 0
          ? Number(((count / totalMembers) * 100).toFixed(1))
          : 0;
      return {
        category,
        label,
        count,
        sharePercent,
      };
    }
  );

  return {
    totalMembers,
    segments,
    detailedSegments,
  };
}

/**
 * Builds Payment Overview reconciling actual non-voided invoices into
 * Paid, Partial, Pending, and Overdue buckets while strictly separating
 * collected money from outstanding balances.
 */
export function buildPaymentOverview(params: {
  invoices: InvoiceRecord[];
  payments: PaymentRecord[];
  startDate: string;
  endDate: string;
  todayIso: string;
}): PaymentOverviewAnalytics {
  const { invoices, payments, startDate, endDate, todayIso } = params;

  const bucketMap: Record<PaymentOverviewCategory, PaymentOverviewBucket> = {
    PAID: {
      category: 'PAID',
      label: 'Paid',
      count: 0,
      totalBilledMinor: 0,
      collectedMinor: 0,
      outstandingMinor: 0,
    },
    PARTIAL: {
      category: 'PARTIAL',
      label: 'Partial',
      count: 0,
      totalBilledMinor: 0,
      collectedMinor: 0,
      outstandingMinor: 0,
    },
    PENDING: {
      category: 'PENDING',
      label: 'Pending',
      count: 0,
      totalBilledMinor: 0,
      collectedMinor: 0,
      outstandingMinor: 0,
    },
    OVERDUE: {
      category: 'OVERDUE',
      label: 'Overdue',
      count: 0,
      totalBilledMinor: 0,
      collectedMinor: 0,
      outstandingMinor: 0,
    },
  };

  const seenInvoiceIds = new Set<string>();
  let totalInvoices = 0;
  let totalBilledMinor = 0;
  let totalCollectedMinor = 0;
  let totalOutstandingMinor = 0;

  for (const inv of invoices) {
    if (!inv || inv.voided || inv.status === 'VOID') continue;
    if (seenInvoiceIds.has(inv.id)) continue;
    seenInvoiceIds.add(inv.id);

    const inRange =
      isValidIsoDate(inv.invoiceDate) &&
      inv.invoiceDate >= startDate &&
      inv.invoiceDate <= endDate;
    if (!inRange) continue;

    const total = Math.max(0, Math.round(inv.totalMinor));
    const paid = Math.min(total, Math.max(0, Math.round(inv.amountPaidMinor)));
    const due = Math.max(0, Math.round(inv.balanceDueMinor));

    let category: PaymentOverviewCategory;
    if (due <= 0) {
      category = 'PAID';
    } else if (paid > 0) {
      category = 'PARTIAL';
    } else if (isValidIsoDate(inv.dueDate) && inv.dueDate < todayIso) {
      category = 'OVERDUE';
    } else {
      category = 'PENDING';
    }

    const b = bucketMap[category];
    b.count += 1;
    b.totalBilledMinor += total;
    b.collectedMinor += paid;
    b.outstandingMinor += due;

    totalInvoices += 1;
    totalBilledMinor += total;
    totalCollectedMinor += paid;
    totalOutstandingMinor += due;
  }

  const uniquePayments = deduplicatePayments(payments);
  let failedPaymentCount = 0;
  let pendingPaymentCount = 0;
  for (const p of uniquePayments) {
    if (
      !isValidIsoDate(p.paymentDate) ||
      p.paymentDate < startDate ||
      p.paymentDate > endDate
    ) {
      continue;
    }
    if (p.status === 'FAILED' || p.status === 'CANCELLED') {
      failedPaymentCount += 1;
    } else if (p.status === 'PENDING') {
      pendingPaymentCount += 1;
    }
  }

  const collectionRatePercent =
    totalBilledMinor > 0
      ? Number(((totalCollectedMinor / totalBilledMinor) * 100).toFixed(1))
      : 0;

  return {
    startDate,
    endDate,
    totalInvoices,
    totalBilledMinor,
    totalCollectedMinor,
    totalOutstandingMinor,
    collectionRatePercent,
    failedPaymentCount,
    pendingPaymentCount,
    buckets: [
      bucketMap.PAID,
      bucketMap.PARTIAL,
      bucketMap.PENDING,
      bucketMap.OVERDUE,
    ],
  };
}

const WEEKDAY_META: Array<{ label: string; fullLabel: string }> = [
  { label: 'Mon', fullLabel: 'Monday' },
  { label: 'Tue', fullLabel: 'Tuesday' },
  { label: 'Wed', fullLabel: 'Wednesday' },
  { label: 'Thu', fullLabel: 'Thursday' },
  { label: 'Fri', fullLabel: 'Friday' },
  { label: 'Sat', fullLabel: 'Saturday' },
  { label: 'Sun', fullLabel: 'Sunday' },
];

/**
 * Builds Attendance Performance analytics strictly from real check-in records:
 * - Day-of-week distribution (Mon–Sun)
 * - Peak attendance day(s) & average daily check-ins
 * - Active vs Inactive member breakdown (using 7+ day inactivity threshold)
 */
export function buildAttendancePerformance(params: {
  records: GymAttendanceRecord[];
  members: GymMemberRecord[];
  getCurrentMembership: (memberId: string) => MembershipRecord | null;
  getPaymentActivationState?: (memberId: string) => 'ACTIVATED' | 'PENDING_PAYMENT';
  startDate: string;
  endDate: string;
  todayIso: string;
  inactivityThresholdDays?: number;
}): AttendancePerformanceAnalytics {
  const {
    records,
    members,
    getCurrentMembership,
    getPaymentActivationState,
    startDate,
    endDate,
    todayIso,
    inactivityThresholdDays = 7,
  } = params;

  const dayCount = Math.max(1, diffCalendarDays(startDate, endDate) + 1);
  const occurrences = [0, 0, 0, 0, 0, 0, 0];
  for (let i = 0; i < dayCount; i += 1) {
    const iso = addCalendarDays(startDate, i);
    const [y, m, d] = iso.split('-').map(Number);
    const jsDow = new Date(Date.UTC(y, m - 1, d)).getUTCDay(); // 0=Sun..6=Sat
    const monIdx = jsDow === 0 ? 6 : jsDow - 1;
    occurrences[monIdx] += 1;
  }

  const dowCounts = [0, 0, 0, 0, 0, 0, 0];
  const dowMembers: Array<Set<string>> = Array.from({ length: 7 }, () => new Set());
  const seenRecordIds = new Set<string>();
  const seenMemberDayKeys = new Set<string>();
  const lastCheckInByMember = new Map<string, string>();
  let totalCheckIns = 0;

  for (const rec of records) {
    if (!rec || rec.status !== 'SUCCESS') continue;
    if (rec.id && seenRecordIds.has(rec.id)) continue;
    if (rec.id) seenRecordIds.add(rec.id);
    if (!isValidIsoDate(rec.checkInDate)) continue;

    // Track most recent check-in across all history up to todayIso for inactivity
    if (rec.checkInDate <= todayIso) {
      const prev = lastCheckInByMember.get(rec.memberId);
      if (!prev || rec.checkInDate > prev) {
        lastCheckInByMember.set(rec.memberId, rec.checkInDate);
      }
    }

    if (rec.checkInDate < startDate || rec.checkInDate > endDate) continue;

    const memberDayKey = `${rec.memberId}::${rec.checkInDate}`;
    if (seenMemberDayKeys.has(memberDayKey)) continue;
    seenMemberDayKeys.add(memberDayKey);

    const [y, m, d] = rec.checkInDate.split('-').map(Number);
    const jsDow = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
    const monIdx = jsDow === 0 ? 6 : jsDow - 1;
    dowCounts[monIdx] += 1;
    dowMembers[monIdx].add(rec.memberId);
    totalCheckIns += 1;
  }

  const dayOfWeek: AttendancePerformanceDayBucket[] = WEEKDAY_META.map(
    (meta, idx) => ({
      dayIndex: idx,
      label: meta.label,
      fullLabel: meta.fullLabel,
      checkIns: dowCounts[idx],
      uniqueMembers: dowMembers[idx].size,
      averagePerOccurrence:
        occurrences[idx] > 0
          ? Number((dowCounts[idx] / occurrences[idx]).toFixed(1))
          : 0,
    })
  );

  const peakDayCount = Math.max(0, ...dowCounts);
  const peakDays =
    peakDayCount > 0
      ? dayOfWeek
          .filter((d) => d.checkIns === peakDayCount)
          .map((d) => d.fullLabel)
      : [];

  // Active vs Inactive breakdown among active/trial/expiring-soon members
  let totalActivePool = 0;
  let activeEngagedMembers = 0;
  let inactiveMembersCount = 0;
  let neverAttendedCount = 0;

  const seenMembers = new Set<string>();
  for (const member of members) {
    if (!member || member.accountStatus === 'ARCHIVED') continue;
    if (seenMembers.has(member.id)) continue;
    seenMembers.add(member.id);

    const current = getCurrentMembership(member.id);
    const eff = current
      ? current.suspended
        ? 'SUSPENDED'
        : getEffectiveMembershipStatus(current, todayIso)
      : 'NONE';
    const lifecycle = deriveMemberDisplayStatus({
      accountStatus: member.accountStatus,
      effectiveMembershipStatus: eff,
      currentMembership: current,
      todayIso,
      paymentActivationState: getPaymentActivationState
        ? getPaymentActivationState(member.id)
        : current?.paymentActivationStatus,
    });

    if (
      lifecycle.status !== 'ACTIVE' &&
      lifecycle.status !== 'TRIAL' &&
      lifecycle.status !== 'EXPIRING_SOON'
    ) {
      continue;
    }

    totalActivePool += 1;
    const lastDate = lastCheckInByMember.get(member.id) ?? null;
    if (!lastDate) {
      neverAttendedCount += 1;
      inactiveMembersCount += 1;
    } else {
      const daysSince = Math.max(0, diffCalendarDays(lastDate, todayIso));
      if (daysSince >= inactivityThresholdDays) {
        inactiveMembersCount += 1;
      } else {
        activeEngagedMembers += 1;
      }
    }
  }

  return {
    startDate,
    endDate,
    dayCount,
    totalCheckIns,
    averageDailyCheckIns: Number((totalCheckIns / dayCount).toFixed(1)),
    peakDays,
    peakDayCount,
    activeEngagedMembers,
    inactiveMembersCount,
    neverAttendedCount,
    totalActivePool,
    dayOfWeek,
  };
}

