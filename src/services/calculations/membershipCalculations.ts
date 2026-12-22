import type {
  EffectiveMembershipStatus,
  MembershipFreeze,
  MembershipPlan,
  MembershipRecord,
} from '../../types/saas';
import {
  addCalendarDays,
  addCalendarMonths,
  addCalendarYears,
  diffCalendarDays,
  inclusiveCalendarDays,
  isValidIsoDate,
} from './dateCalculations.ts';

/**
 * Calculates calendar-based membership end date from startDate and plan configuration.
 * Uses calendar arithmetic (never naive +30 or +365 days):
 * - Monthly: Jan 29 -> Feb 28 (or Feb 29 in leap year)
 * - Yearly: Feb 29 -> Feb 28 in non-leap year
 * - Custom days / Trial: start + (days - 1) inclusive
 */
export function calculateMembershipEndDate(
  startDateIso: string,
  durationType: MembershipPlan['durationType'],
  durationValue: number
): string {
  if (!isValidIsoDate(startDateIso)) {
    throw new Error(`Invalid start date: ${startDateIso}`);
  }
  if (!Number.isFinite(durationValue) || durationValue <= 0) {
    throw new Error('Plan duration value must be greater than zero');
  }

  switch (durationType) {
    case 'MONTHLY':
      return addCalendarMonths(startDateIso, durationValue);
    case 'QUARTERLY':
      return addCalendarMonths(startDateIso, 3 * durationValue);
    case 'HALF_YEARLY':
      return addCalendarMonths(startDateIso, 6 * durationValue);
    case 'YEARLY':
      return addCalendarYears(startDateIso, durationValue);
    case 'CUSTOM_DAYS':
    case 'TRIAL':
      return addCalendarDays(startDateIso, Math.max(0, Math.floor(durationValue) - 1));
  }
}

/**
 * Dynamically computes the effective membership status on gymLocalTodayIso.
 * Priority: CANCELLED -> FROZEN (within valid active freeze window) -> PENDING -> EXPIRED -> ACTIVE.
 */
export function getEffectiveMembershipStatus(
  membership: MembershipRecord,
  gymLocalTodayIso: string
): EffectiveMembershipStatus {
  if (membership.cancelledAt) {
    return 'CANCELLED';
  }

  const activeFreeze = membership.freezes.find(
    (f) =>
      f.status === 'ACTIVE' &&
      gymLocalTodayIso >= f.freezeStartDate &&
      gymLocalTodayIso <= f.freezeEndDate
  );
  if (activeFreeze) {
    return 'FROZEN';
  }

  if (gymLocalTodayIso < membership.startDate) {
    return 'PENDING';
  }

  if (gymLocalTodayIso > membership.endDate) {
    return 'EXPIRED';
  }

  return 'ACTIVE';
}

/**
 * Calculates days remaining until membership expiry in gym-local dates.
 * Returns 0 if expired or cancelled.
 */
export function calculateDaysRemaining(
  membership: MembershipRecord,
  gymLocalTodayIso: string
): number {
  const status = getEffectiveMembershipStatus(membership, gymLocalTodayIso);
  if (status === 'EXPIRED' || status === 'CANCELLED') {
    return 0;
  }
  const diff = diffCalendarDays(gymLocalTodayIso, membership.endDate);
  return Math.max(0, diff);
}

export type MembershipCardDisplayStatus =
  | 'ACTIVE'
  | 'ABOUT_TO_EXPIRE'
  | 'EXPIRED'
  | 'FROZEN'
  | 'SUSPENDED'
  | 'INACTIVE'
  | 'CANCELLED'
  | 'PENDING'
  | 'PENDING_PAYMENT';

export interface MembershipCardStatusResult {
  status: MembershipCardDisplayStatus;
  label: string;
  daysRemaining: number;
}

/**
 * Resolves the exact digital membership card badge status using gym-local calendar dates:
 * - Frozen, suspended, inactive, cancelled, pending, and pending-payment states always report their own status
 *   and are NEVER misclassified as ACTIVE or ABOUT TO EXPIRE.
 * - Expired memberships (past endDate) report EXPIRED.
 * - Active memberships with <= 7 days remaining (0..7 inclusive) report ABOUT TO EXPIRE.
 * - Active memberships with > 7 days remaining report ACTIVE.
 */
export function resolveMembershipCardStatus(params: {
  membership: MembershipRecord | null;
  memberAccountStatus?: 'ACTIVE' | 'INACTIVE' | 'ARCHIVED';
  gymLocalTodayIso: string;
  expiringSoonThresholdDays?: number;
  paymentActivationState?: 'ACTIVATED' | 'PENDING_PAYMENT';
}): MembershipCardStatusResult {
  const {
    membership,
    memberAccountStatus = 'ACTIVE',
    gymLocalTodayIso,
    expiringSoonThresholdDays = 7,
    paymentActivationState,
  } = params;

  if (memberAccountStatus === 'INACTIVE' || memberAccountStatus === 'ARCHIVED') {
    return { status: 'INACTIVE', label: 'INACTIVE', daysRemaining: 0 };
  }

  if (!membership) {
    return { status: 'EXPIRED', label: 'EXPIRED', daysRemaining: 0 };
  }

  if (membership.cancelledAt) {
    return { status: 'CANCELLED', label: 'CANCELLED', daysRemaining: 0 };
  }

  if (membership.suspended) {
    return { status: 'SUSPENDED', label: 'SUSPENDED', daysRemaining: 0 };
  }

  const effective = getEffectiveMembershipStatus(membership, gymLocalTodayIso);
  if (effective === 'FROZEN') {
    return {
      status: 'FROZEN',
      label: 'FROZEN',
      daysRemaining: calculateDaysRemaining(membership, gymLocalTodayIso),
    };
  }
  if (effective === 'EXPIRED') {
    return { status: 'EXPIRED', label: 'EXPIRED', daysRemaining: 0 };
  }
  if (effective === 'CANCELLED') {
    return { status: 'CANCELLED', label: 'CANCELLED', daysRemaining: 0 };
  }

  const effectivePaymentState =
    paymentActivationState ?? membership.paymentActivationStatus ?? 'ACTIVATED';
  if (!membership.isTrial && effectivePaymentState === 'PENDING_PAYMENT') {
    return {
      status: 'PENDING_PAYMENT',
      label: 'PENDING PAYMENT',
      daysRemaining: 0,
    };
  }

  if (effective === 'PENDING') {
    return {
      status: 'PENDING',
      label: 'PENDING',
      daysRemaining: calculateDaysRemaining(membership, gymLocalTodayIso),
    };
  }

  const daysRemaining = calculateDaysRemaining(membership, gymLocalTodayIso);
  if (daysRemaining <= expiringSoonThresholdDays) {
    return {
      status: 'ABOUT_TO_EXPIRE',
      label: 'ABOUT TO EXPIRE',
      daysRemaining,
    };
  }

  return {
    status: 'ACTIVE',
    label: 'ACTIVE',
    daysRemaining,
  };
}

export const PRESET_PLAN_ACCESS_FEATURES = [
  '24/7 club entry',
  'Weight training area',
  'Cardio equipment',
  'Conditioning turf',
  'Personal training',
  'Group classes',
  'Locker access',
  'Swimming pool',
] as const;

/**
 * Normalizes configurable plan access features: trims, removes empties,
 * deduplicates case-insensitively while preserving order, and enforces safe bounds.
 */
export function normalizePlanFeatures(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const normalized: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const cleaned = item.replace(/\s+/g, ' ').trim().slice(0, 100);
    if (!cleaned) continue;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    normalized.push(cleaned);
    if (normalized.length >= 25) break;
  }
  return normalized;
}

export interface RenewalCalculationResult {
  startDate: string;
  endDate: string;
  policyApplied:
    | 'AFTER_CURRENT_END'
    | 'IMMEDIATE'
    | 'EXPIRED_TODAY'
    | 'EXPLICIT_DATE'
    | 'FROZEN_AFTER_END'
    | 'FROZEN_UNFREEZE_IMMEDIATE';
}

/**
 * Computes renewal start & end dates following strict business rules:
 * - Case 1 (Active): previous endDate + 1 day (unless immediate renewal chosen)
 * - Case 2 (Expired): today (unless explicit date chosen)
 * - Case 3 (Frozen): requires explicit frozenPolicy ('EXTEND_AFTER_END' | 'UNFREEZE_IMMEDIATE')
 */
export function calculateRenewalDates(params: {
  previousMembership: MembershipRecord | null;
  plan: MembershipPlan;
  gymLocalTodayIso: string;
  immediateRenewal?: boolean;
  explicitStartDate?: string;
  frozenPolicy?: 'EXTEND_AFTER_END' | 'UNFREEZE_IMMEDIATE';
}): RenewalCalculationResult {
  const {
    previousMembership,
    plan,
    gymLocalTodayIso,
    immediateRenewal,
    explicitStartDate,
    frozenPolicy,
  } = params;

  if (explicitStartDate) {
    if (!isValidIsoDate(explicitStartDate)) {
      throw new Error('Explicit renewal start date is invalid');
    }
    return {
      startDate: explicitStartDate,
      endDate: calculateMembershipEndDate(
        explicitStartDate,
        plan.durationType,
        plan.durationValue
      ),
      policyApplied: 'EXPLICIT_DATE',
    };
  }

  if (!previousMembership) {
    return {
      startDate: gymLocalTodayIso,
      endDate: calculateMembershipEndDate(
        gymLocalTodayIso,
        plan.durationType,
        plan.durationValue
      ),
      policyApplied: 'EXPIRED_TODAY',
    };
  }

  const prevStatus = getEffectiveMembershipStatus(
    previousMembership,
    gymLocalTodayIso
  );

  if (prevStatus === 'FROZEN') {
    if (!frozenPolicy) {
      throw new Error(
        'Renewal of a frozen membership requires an explicit freeze policy decision.'
      );
    }
    const startDate =
      frozenPolicy === 'UNFREEZE_IMMEDIATE'
        ? gymLocalTodayIso
        : addCalendarDays(previousMembership.endDate, 1);
    return {
      startDate,
      endDate: calculateMembershipEndDate(
        startDate,
        plan.durationType,
        plan.durationValue
      ),
      policyApplied:
        frozenPolicy === 'UNFREEZE_IMMEDIATE'
          ? 'FROZEN_UNFREEZE_IMMEDIATE'
          : 'FROZEN_AFTER_END',
    };
  }

  if (prevStatus === 'ACTIVE' || prevStatus === 'PENDING') {
    const startDate = immediateRenewal
      ? gymLocalTodayIso
      : addCalendarDays(previousMembership.endDate, 1);
    return {
      startDate,
      endDate: calculateMembershipEndDate(
        startDate,
        plan.durationType,
        plan.durationValue
      ),
      policyApplied: immediateRenewal ? 'IMMEDIATE' : 'AFTER_CURRENT_END',
    };
  }

  // Expired or Cancelled -> starts today
  return {
    startDate: gymLocalTodayIso,
    endDate: calculateMembershipEndDate(
      gymLocalTodayIso,
      plan.durationType,
      plan.durationValue
    ),
    policyApplied: 'EXPIRED_TODAY',
  };
}

export interface FreezeValidationResult {
  valid: boolean;
  error?: string;
  freezeDays: number;
  adjustedEndDate: string;
}

/**
 * Validates and calculates a membership freeze using inclusive calendar days
 * (both freezeStartDate and freezeEndDate are included).
 * Extends endDate by exact freezeDays.
 */
export function validateAndCalculateFreeze(params: {
  membership: MembershipRecord;
  plan: MembershipPlan;
  freezeStartDate: string;
  freezeEndDate: string;
  gymLocalTodayIso: string;
}): FreezeValidationResult {
  const { membership, plan, freezeStartDate, freezeEndDate, gymLocalTodayIso } =
    params;

  if (!plan.freezeAllowed) {
    return {
      valid: false,
      error: 'This membership plan does not allow freezing.',
      freezeDays: 0,
      adjustedEndDate: membership.endDate,
    };
  }

  if (!isValidIsoDate(freezeStartDate) || !isValidIsoDate(freezeEndDate)) {
    return {
      valid: false,
      error: 'Freeze start and end dates must be valid YYYY-MM-DD dates.',
      freezeDays: 0,
      adjustedEndDate: membership.endDate,
    };
  }

  if (freezeEndDate < freezeStartDate) {
    return {
      valid: false,
      error: 'Freeze end date cannot be earlier than freeze start date.',
      freezeDays: 0,
      adjustedEndDate: membership.endDate,
    };
  }

  const currentStatus = getEffectiveMembershipStatus(
    membership,
    gymLocalTodayIso
  );
  if (currentStatus === 'CANCELLED' || currentStatus === 'EXPIRED') {
    return {
      valid: false,
      error: 'Cannot freeze an expired or cancelled membership.',
      freezeDays: 0,
      adjustedEndDate: membership.endDate,
    };
  }

  if (freezeStartDate < membership.startDate || freezeStartDate > membership.endDate) {
    return {
      valid: false,
      error: 'Freeze start date must fall within the membership period.',
      freezeDays: 0,
      adjustedEndDate: membership.endDate,
    };
  }

  const nonCancelledFreezes = membership.freezes.filter(
    (f) => f.status !== 'CANCELLED'
  );
  if (nonCancelledFreezes.length >= plan.freezeLimitCount) {
    return {
      valid: false,
      error: `Freeze limit reached (${plan.freezeLimitCount} freezes allowed for this plan).`,
      freezeDays: 0,
      adjustedEndDate: membership.endDate,
    };
  }

  const freezeDays = inclusiveCalendarDays(freezeStartDate, freezeEndDate);
  const existingFrozenDays = nonCancelledFreezes.reduce(
    (sum, f) => sum + f.freezeDays,
    0
  );
  if (existingFrozenDays + freezeDays > plan.maxFreezeDays) {
    return {
      valid: false,
      error: `Freeze exceeds maximum allowed ${plan.maxFreezeDays} days (${existingFrozenDays} already used).`,
      freezeDays,
      adjustedEndDate: membership.endDate,
    };
  }

  const overlaps = nonCancelledFreezes.some(
    (f) =>
      freezeStartDate <= f.freezeEndDate && freezeEndDate >= f.freezeStartDate
  );
  if (overlaps) {
    return {
      valid: false,
      error: 'Freeze dates overlap with an existing freeze period.',
      freezeDays,
      adjustedEndDate: membership.endDate,
    };
  }

  const adjustedEndDate = addCalendarDays(membership.endDate, freezeDays);
  return {
    valid: true,
    freezeDays,
    adjustedEndDate,
  };
}

/**
 * Unfreezes an active freeze early on gymLocalTodayIso, refunding unused freeze days
 * from the adjusted end date cleanly.
 */
export function calculateUnfreezeAdjustment(
  membership: MembershipRecord,
  freeze: MembershipFreeze,
  gymLocalTodayIso: string
): { usedDays: number; adjustedEndDate: string } {
  const usedDays =
    gymLocalTodayIso < freeze.freezeStartDate
      ? 0
      : Math.min(
          freeze.freezeDays,
          inclusiveCalendarDays(freeze.freezeStartDate, gymLocalTodayIso)
        );
  const unusedDays = Math.max(0, freeze.freezeDays - usedDays);
  return {
    usedDays,
    adjustedEndDate: addCalendarDays(membership.endDate, -unusedDays),
  };
}

export interface ExpirationBuckets {
  startingToday: MembershipRecord[];
  expiringToday: MembershipRecord[];
  expiringIn7Days: MembershipRecord[];
  expiringIn15Days: MembershipRecord[];
  expiringIn30Days: MembershipRecord[];
  expired: MembershipRecord[];
}

/**
 * Classifies memberships into expiration buckets for automation & renewal reports.
 * Excludes already-renewed memberships from upcoming renewal buckets when excludeRenewed = true.
 */
export function classifyMembershipExpirations(
  memberships: MembershipRecord[],
  gymLocalTodayIso: string,
  excludeRenewed = true
): ExpirationBuckets {
  const renewedParentIds = new Set(
    memberships
      .map((m) => m.renewalOfMembershipId)
      .filter((id): id is string => Boolean(id))
  );

  const buckets: ExpirationBuckets = {
    startingToday: [],
    expiringToday: [],
    expiringIn7Days: [],
    expiringIn15Days: [],
    expiringIn30Days: [],
    expired: [],
  };

  for (const m of memberships) {
    const status = getEffectiveMembershipStatus(m, gymLocalTodayIso);
    if (status === 'CANCELLED') continue;

    if (m.startDate === gymLocalTodayIso) {
      buckets.startingToday.push(m);
    }

    if (status === 'EXPIRED') {
      buckets.expired.push(m);
      continue;
    }

    if (excludeRenewed && renewedParentIds.has(m.id)) {
      continue;
    }

    const daysLeft = diffCalendarDays(gymLocalTodayIso, m.endDate);
    if (daysLeft === 0) {
      buckets.expiringToday.push(m);
      buckets.expiringIn7Days.push(m);
      buckets.expiringIn15Days.push(m);
      buckets.expiringIn30Days.push(m);
    } else if (daysLeft > 0 && daysLeft <= 7) {
      buckets.expiringIn7Days.push(m);
      buckets.expiringIn15Days.push(m);
      buckets.expiringIn30Days.push(m);
    } else if (daysLeft > 7 && daysLeft <= 15) {
      buckets.expiringIn15Days.push(m);
      buckets.expiringIn30Days.push(m);
    } else if (daysLeft > 15 && daysLeft <= 30) {
      buckets.expiringIn30Days.push(m);
    }
  }

  return buckets;
}
