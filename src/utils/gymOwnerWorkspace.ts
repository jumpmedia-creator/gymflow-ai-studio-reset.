import type {
  AuthSessionUser,
  BillingInterval,
  GymStatus,
  OwnedGymSummary,
  SaaSPlanDefinition,
  SaasSubscription,
} from '../types/saas';
import {
  addCalendarDays,
  diffCalendarDays,
  isValidIsoDate,
} from '../services/calculations/dateCalculations.ts';

export const RENEWAL_ELIGIBILITY_WINDOW_DAYS = 7;

export interface GymLocationLike {
  address?: string | null;
  city?: string | null;
  state?: string | null;
  country?: string | null;
}

/**
 * Formats a concise "City, State" line from available location fields.
 */
export function formatGymCityState(loc: GymLocationLike): string {
  const parts = [loc.city?.trim(), loc.state?.trim()].filter(
    (v): v is string => Boolean(v)
  );
  return parts.join(', ');
}

/**
 * Formats the subtitle displayed directly below the gym name in the Gym Owner header.
 * Uses the street address when present, falling back to available city and state
 * whenever address is incomplete or blank.
 */
export function formatGymHeaderAddress(loc: GymLocationLike): string {
  const address = (loc.address ?? '').trim();
  const cityState = formatGymCityState(loc);
  if (address) {
    if (cityState) {
      const lowerAddr = address.toLowerCase();
      const cityLower = (loc.city ?? '').trim().toLowerCase();
      const stateLower = (loc.state ?? '').trim().toLowerCase();
      const hasCity = !cityLower || lowerAddr.includes(cityLower);
      const hasState = !stateLower || lowerAddr.includes(stateLower);
      if (hasCity && hasState) {
        return address;
      }
      // Address is present but missing city/state — append missing locality concisely
      const missingParts = [
        !hasCity ? loc.city?.trim() : '',
        !hasState ? loc.state?.trim() : '',
      ].filter((v): v is string => Boolean(v));
      return missingParts.length > 0
        ? `${address}, ${missingParts.join(', ')}`
        : address;
    }
    return address;
  }
  if (cityState) return cityState;
  const country = (loc.country ?? '').trim();
  return country || 'Address not set';
}

/**
 * Multi-gym switcher dropdown is shown ONLY when an authenticated Gym Owner
 * owns more than one gym. Single-gym owners see their static gym identity only.
 */
export function shouldShowGymSwitcher(
  role: AuthSessionUser['role'] | undefined,
  ownedGyms: OwnedGymSummary[] | undefined
): boolean {
  return role === 'GYM_OWNER' && Array.isArray(ownedGyms) && ownedGyms.length > 1;
}

export interface RenewalEligibilityInput {
  gymStatus: GymStatus;
  subscriptionStatus: SaasSubscription['status'];
  endDateIso: string;
  todayIso: string;
  outstandingMinor: number;
  hasPendingRenewal: boolean;
  windowDays?: number;
}

export interface RenewalEligibilityResult {
  eligible: boolean;
  reason: string;
  daysUntilExpiry: number | null;
  renewalAvailableFromIso: string | null;
  windowDays: number;
}

/**
 * Authoritative renewal eligibility evaluator used on both backend and UI.
 * Enforces:
 * - Cancelled gyms/subscriptions cannot be renewed directly.
 * - Duplicate pending renewal submissions are blocked until verified.
 * - Active paid subscriptions with no dues can renew only within the pre-expiry window (default 7 days).
 * - Trial, Past Due, Expired, or open-dues subscriptions are eligible to submit renewal payment.
 */
export function evaluateRenewalEligibilityWindow(
  input: RenewalEligibilityInput
): RenewalEligibilityResult {
  const windowDays = input.windowDays ?? RENEWAL_ELIGIBILITY_WINDOW_DAYS;
  const hasValidEnd = isValidIsoDate(input.endDateIso);
  const daysUntilExpiry = hasValidEnd
    ? diffCalendarDays(input.todayIso, input.endDateIso)
    : null;
  const renewalAvailableFromIso = hasValidEnd
    ? addCalendarDays(input.endDateIso, -windowDays)
    : null;

  if (input.gymStatus === 'CANCELLED' || input.subscriptionStatus === 'CANCELLED') {
    return {
      eligible: false,
      reason:
        'This subscription is cancelled and cannot be renewed online. Contact Super Admin for assistance.',
      daysUntilExpiry,
      renewalAvailableFromIso,
      windowDays,
    };
  }

  if (input.hasPendingRenewal) {
    return {
      eligible: false,
      reason:
        'A renewal payment reference is already awaiting Super Admin verification.',
      daysUntilExpiry,
      renewalAvailableFromIso,
      windowDays,
    };
  }

  if (input.subscriptionStatus === 'TRIAL') {
    return {
      eligible: true,
      reason:
        'Your gym is on a free trial. Submit a UPI renewal payment to activate a paid plan after Admin verification.',
      daysUntilExpiry,
      renewalAvailableFromIso,
      windowDays,
    };
  }

  if (input.subscriptionStatus === 'PAST_DUE' || input.outstandingMinor > 0) {
    return {
      eligible: true,
      reason:
        'Payment is due on this subscription. Submit your UPI reference for Admin verification.',
      daysUntilExpiry,
      renewalAvailableFromIso,
      windowDays,
    };
  }

  if (daysUntilExpiry !== null && daysUntilExpiry <= windowDays) {
    const reason =
      daysUntilExpiry < 0
        ? 'Your subscription period has ended. Submit renewal payment for Admin verification.'
        : daysUntilExpiry === 0
          ? 'Your subscription expires today. Renewal is open.'
          : `Renewal is open (${daysUntilExpiry} day${daysUntilExpiry === 1 ? '' : 's'} remaining).`;
    return {
      eligible: true,
      reason,
      daysUntilExpiry,
      renewalAvailableFromIso,
      windowDays,
    };
  }

  return {
    eligible: false,
    reason: renewalAvailableFromIso
      ? `Renewal opens ${windowDays} days before expiry (starting ${renewalAvailableFromIso}).`
      : `Renewal opens within ${windowDays} days of expiry.`,
    daysUntilExpiry,
    renewalAvailableFromIso,
    windowDays,
  };
}

/**
 * Formats authoritative plan member limit label for the Subscription Comparison Table.
 */
export function formatPlanMemberLimitLabel(plan: SaaSPlanDefinition): string {
  if (plan.isCustomEnterprise) {
    return plan.maxActiveMembers === null
      ? 'Configurable'
      : `Up to ${plan.maxActiveMembers.toLocaleString('en-IN')} (Custom)`;
  }
  if (plan.maxActiveMembers === null) {
    return 'Unlimited';
  }
  return `Up to ${plan.maxActiveMembers.toLocaleString('en-IN')}`;
}

export function formatBillingTenureShort(interval: BillingInterval): string {
  switch (interval) {
    case 'YEARLY':
      return 'Annual';
    case 'HALF_YEARLY':
      return 'Half-Yearly';
    case 'QUARTERLY':
      return 'Quarterly';
    case 'MONTHLY':
    default:
      return 'Monthly';
  }
}
