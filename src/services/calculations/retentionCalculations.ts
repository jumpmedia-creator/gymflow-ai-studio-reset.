import type { MembershipRecord } from '../../types/saas';
import { addCalendarDays } from './dateCalculations.ts';
import { getEffectiveMembershipStatus } from './membershipCalculations.ts';

export interface RetentionMetrics {
  cohortRetentionRatePercent: number;
  cohortStartCount: number;
  cohortRemainingCount: number;
  renewalRatePercent: number;
  eligibleExpiredCount: number;
  renewedWithinWindowCount: number;
  memberChurnRatePercent: number;
  churnedCount: number;
}

/**
 * Calculates cohort retention, renewal rate (within renewalWindowDays),
 * and member churn rate (cancelled + unrenewed expired memberships).
 * Safely handles zero denominators.
 */
export function calculateRetentionAndChurnMetrics(params: {
  memberships: MembershipRecord[];
  periodStartIso: string;
  periodEndIso: string;
  renewalWindowDays?: number;
}): RetentionMetrics {
  const {
    memberships,
    periodStartIso,
    periodEndIso,
    renewalWindowDays = 30,
  } = params;

  // Cohort: unique members active at periodStartIso
  const cohortMemberIds = new Set<string>();
  for (const ms of memberships) {
    if (getEffectiveMembershipStatus(ms, periodStartIso) === 'ACTIVE') {
      cohortMemberIds.add(ms.memberId);
    }
  }

  // Remaining: cohort members still ACTIVE or FROZEN at periodEndIso
  const remainingMemberIds = new Set<string>();
  for (const ms of memberships) {
    if (!cohortMemberIds.has(ms.memberId)) continue;
    const statusAtEnd = getEffectiveMembershipStatus(ms, periodEndIso);
    if (statusAtEnd === 'ACTIVE' || statusAtEnd === 'FROZEN') {
      remainingMemberIds.add(ms.memberId);
    }
  }

  const cohortStartCount = cohortMemberIds.size;
  const cohortRemainingCount = remainingMemberIds.size;
  const cohortRetentionRatePercent =
    cohortStartCount > 0
      ? Number(((cohortRemainingCount / cohortStartCount) * 100).toFixed(1))
      : 0;

  // Renewal rate: memberships whose endDate fell in [periodStartIso, periodEndIso]
  const renewalByParent = new Map<string, MembershipRecord>();
  for (const ms of memberships) {
    if (ms.renewalOfMembershipId) {
      renewalByParent.set(ms.renewalOfMembershipId, ms);
    }
  }

  const eligibleExpired = memberships.filter(
    (ms) =>
      !ms.cancelledAt &&
      ms.endDate >= periodStartIso &&
      ms.endDate <= periodEndIso
  );

  let renewedWithinWindowCount = 0;
  for (const expiredMs of eligibleExpired) {
    const renewal = renewalByParent.get(expiredMs.id);
    if (renewal) {
      const windowEnd = addCalendarDays(expiredMs.endDate, renewalWindowDays);
      if (renewal.createdDate <= windowEnd) {
        renewedWithinWindowCount += 1;
      }
    }
  }

  const eligibleExpiredCount = eligibleExpired.length;
  const renewalRatePercent =
    eligibleExpiredCount > 0
      ? Number(((renewedWithinWindowCount / eligibleExpiredCount) * 100).toFixed(1))
      : 0;

  // Churn: cohort members lost due to cancellation or expiration without renewal
  const churnedCount = Math.max(0, cohortStartCount - cohortRemainingCount);
  const memberChurnRatePercent =
    cohortStartCount > 0
      ? Number(((churnedCount / cohortStartCount) * 100).toFixed(1))
      : 0;

  return {
    cohortRetentionRatePercent,
    cohortStartCount,
    cohortRemainingCount,
    renewalRatePercent,
    eligibleExpiredCount,
    renewedWithinWindowCount,
    memberChurnRatePercent,
    churnedCount,
  };
}
