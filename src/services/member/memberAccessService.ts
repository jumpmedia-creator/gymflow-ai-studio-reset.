import type {
  GymMemberRecord,
  GymRecord,
  MembershipRecord,
  StaffAccountRecord,
} from '../../types/saas';
import {
  diffCalendarDays,
  isValidIsoDate,
} from '../calculations/dateCalculations.ts';
import { getEffectiveMembershipStatus } from '../calculations/membershipCalculations.ts';
import { EXPIRING_SOON_WARNING_DAYS } from '../calculations/ownerDashboardCalculations.ts';
import {
  formatPhoneDisplay,
  normalizePhoneToE164,
} from '../../utils/phoneUtils.ts';

export type MemberPortalAccessStatus =
  | 'ACTIVE'
  | 'EXPIRING_SOON'
  | 'EXPIRED'
  | 'SUSPENDED'
  | 'FROZEN'
  | 'PENDING'
  | 'PENDING_PAYMENT'
  | 'DELETED'
  | 'NO_PLAN';

export interface MemberPortalAccessSummary {
  accessStatus: MemberPortalAccessStatus;
  canCheckIn: boolean;
  title: string;
  message: string;
  daysRemaining: number;
}

export interface GymFrontDeskContact {
  id: string;
  name: string;
  roleLabel: string;
  phoneDisplay: string;
  phoneE164: string;
  telHref: string;
  whatsappHref: string;
  source: 'HELP_DESK' | 'STAFF' | 'OWNER';
}

export interface GymFrontDeskContactSummary {
  source: 'HELP_DESK' | 'STAFF' | 'OWNER' | 'NONE';
  contacts: GymFrontDeskContact[];
  fallbackMessage: string | null;
}

export interface DateOfBirthValidationResult {
  valid: boolean;
  value: string;
  error?: string;
}

/**
 * Validates an optional date-only YYYY-MM-DD Date of Birth against the gym-local today date.
 * - Empty / omitted values are valid and stored as ''.
 * - Invalid calendar dates (e.g. 2025-02-30) or future dates (> todayIso) are rejected.
 */
export function validateDateOfBirth(
  raw: string | undefined | null,
  todayIso: string
): DateOfBirthValidationResult {
  if (raw === undefined || raw === null) {
    return { valid: true, value: '' };
  }
  const trimmed = String(raw).trim();
  if (!trimmed) {
    return { valid: true, value: '' };
  }
  if (!isValidIsoDate(trimmed)) {
    return {
      valid: false,
      value: '',
      error: 'Please enter a valid date of birth (YYYY-MM-DD).',
    };
  }
  if (trimmed < '1900-01-01') {
    return {
      valid: false,
      value: '',
      error: 'Please enter a valid date of birth.',
    };
  }
  if (isValidIsoDate(todayIso) && trimmed > todayIso) {
    return {
      valid: false,
      value: '',
      error: 'Date of birth cannot be in the future.',
    };
  }
  return { valid: true, value: trimmed };
}

/**
 * Authoritative evaluator for Member Portal access & QR check-in eligibility.
 * Enforces verified payment activation (Pending Payment blocks check-in),
 * valid trial access (expired trials immediately block check-in), and preserves
 * explicitly authorized complimentary / pay-later memberships.
 */
export function resolveMemberPortalAccess(params: {
  member: Pick<GymMemberRecord, 'accountStatus'>;
  membership: MembershipRecord | null;
  todayIso: string;
  expiringSoonDays?: number;
  paymentActivationState?: 'ACTIVATED' | 'PENDING_PAYMENT';
}): MemberPortalAccessSummary {
  const {
    member,
    membership,
    todayIso,
    expiringSoonDays = EXPIRING_SOON_WARNING_DAYS,
    paymentActivationState,
  } = params;

  if (member.accountStatus === 'ARCHIVED') {
    return {
      accessStatus: 'DELETED',
      canCheckIn: false,
      title: 'Account Disabled',
      message:
        'Your member account is no longer active. Please contact the front desk of your gym.',
      daysRemaining: 0,
    };
  }

  if (member.accountStatus === 'INACTIVE') {
    return {
      accessStatus: 'SUSPENDED',
      canCheckIn: false,
      title: 'Membership Suspended',
      message:
        'Your membership is currently suspended. Please contact the front desk of your gym for assistance.',
      daysRemaining: 0,
    };
  }

  if (!membership) {
    return {
      accessStatus: 'NO_PLAN',
      canCheckIn: false,
      title: 'No Active Membership',
      message:
        'Renew your membership. Please contact the front desk of your gym.',
      daysRemaining: 0,
    };
  }

  if (membership.suspended) {
    return {
      accessStatus: 'SUSPENDED',
      canCheckIn: false,
      title: 'Membership Suspended',
      message:
        'Your membership is currently suspended. Please contact the front desk of your gym for assistance.',
      daysRemaining: 0,
    };
  }

  const effStatus = getEffectiveMembershipStatus(membership, todayIso);
  const rawDiff = diffCalendarDays(todayIso, membership.endDate);
  const daysRemaining = Math.max(0, rawDiff);

  if (effStatus === 'FROZEN') {
    return {
      accessStatus: 'FROZEN',
      canCheckIn: false,
      title: 'Membership Frozen',
      message:
        'Your membership is currently frozen and check-in is paused. Please contact the front desk of your gym to resume access.',
      daysRemaining,
    };
  }

  if (effStatus === 'EXPIRED' || effStatus === 'CANCELLED' || rawDiff < 0) {
    if (membership.isTrial) {
      return {
        accessStatus: 'EXPIRED',
        canCheckIn: false,
        title: 'Trial Expired',
        message:
          'Your trial period has ended. Please activate a paid membership at the front desk to check in.',
        daysRemaining: 0,
      };
    }
    return {
      accessStatus: 'EXPIRED',
      canCheckIn: false,
      title: 'Membership Expired',
      message:
        'Renew your membership. Please contact the front desk of your gym.',
      daysRemaining: 0,
    };
  }

  const resolvedPaymentState =
    paymentActivationState ?? membership.paymentActivationStatus ?? 'ACTIVATED';
  if (!membership.isTrial && resolvedPaymentState === 'PENDING_PAYMENT') {
    return {
      accessStatus: 'PENDING_PAYMENT',
      canCheckIn: false,
      title: 'Pending Payment',
      message:
        'Your membership is pending payment verification. Please complete payment at the front desk to activate access and QR check-in.',
      daysRemaining: 0,
    };
  }

  if (effStatus === 'PENDING') {
    return {
      accessStatus: 'PENDING',
      canCheckIn: false,
      title: 'Pending Activation',
      message: `Your membership starts on ${membership.startDate}. QR check-in will unlock once your plan becomes active.`,
      daysRemaining,
    };
  }

  if (daysRemaining <= expiringSoonDays) {
    return {
      accessStatus: 'EXPIRING_SOON',
      canCheckIn: true,
      title: 'Expiring Soon',
      message:
        daysRemaining === 0
          ? 'Your membership expires today.'
          : `Your membership expires in ${daysRemaining} day${daysRemaining === 1 ? '' : 's'}.`,
      daysRemaining,
    };
  }

  return {
    accessStatus: 'ACTIVE',
    canCheckIn: true,
    title: 'Membership Active',
    message: 'Your membership is active and ready for QR check-in.',
    daysRemaining,
  };
}

function buildContactEntry(params: {
  id: string;
  name: string;
  roleLabel: string;
  rawPhone: string | undefined | null;
  source: 'HELP_DESK' | 'STAFF' | 'OWNER';
}): GymFrontDeskContact | null {
  const raw = (params.rawPhone ?? '').trim();
  if (!raw) return null;
  const normalized = normalizePhoneToE164(raw);
  if (!normalized.valid) return null;
  const waDigits = normalized.e164.replace(/^\+/, '');
  return {
    id: params.id,
    name:
      params.name.trim() ||
      (params.source === 'HELP_DESK'
        ? 'Gym Help Desk'
        : params.source === 'OWNER'
          ? 'Gym Owner'
          : 'Front Desk Staff'),
    roleLabel:
      params.roleLabel.trim() ||
      (params.source === 'HELP_DESK'
        ? 'Help Desk'
        : params.source === 'OWNER'
          ? 'Gym Owner'
          : 'Gym Staff'),
    phoneDisplay: formatPhoneDisplay(normalized.e164),
    phoneE164: normalized.e164,
    telHref: `tel:${normalized.e164}`,
    whatsappHref: `https://wa.me/${waDigits}`,
    source: params.source,
  };
}

/**
 * Resolves front desk contact options strictly scoped to a single gym tenant.
 * 1. Prefers active, non-owner staff linked to `gym.id` with valid phone numbers.
 * 2. Falls back to the gym's linked owner account (or owner staff record / gym contact phone).
 * 3. Returns an explicit no-contact fallback message when no valid phone number exists.
 * Never leaks cross-gym records or unnecessary personal fields (email, permissions, etc.).
 */
export function resolveGymFrontDeskContacts(params: {
  gym: Pick<GymRecord, 'id' | 'name' | 'ownerUserId' | 'settings'>;
  staff: Array<Pick<StaffAccountRecord, 'id' | 'gymId' | 'name' | 'phone' | 'roleTitle' | 'isOwner' | 'status'>>;
  users: Array<{ id: string; name: string; phone?: string; active: boolean }>;
}): GymFrontDeskContactSummary {
  const { gym, staff, users } = params;

  // 0. Include dedicated gym Help Desk number (distinct from owner OTP and staff phones)
  const helpDeskEntry = buildContactEntry({
    id: `helpdesk-${gym.id}`,
    name: `${gym.name} Help Desk`,
    roleLabel: 'Help Desk',
    rawPhone: gym.settings.helpDeskPhone,
    source: 'HELP_DESK',
  });

  // 1. Collect active non-owner staff strictly linked to this gym with valid phone numbers
  const staffContacts: GymFrontDeskContact[] = [];
  const seenPhones = new Set<string>();
  if (helpDeskEntry) {
    seenPhones.add(helpDeskEntry.phoneE164);
  }

  for (const s of staff) {
    if (s.gymId !== gym.id) continue;
    if (s.status !== 'ACTIVE') continue;
    if (s.isOwner) continue;
    const entry = buildContactEntry({
      id: s.id,
      name: s.name,
      roleLabel: s.roleTitle || 'Gym Staff',
      rawPhone: s.phone,
      source: 'STAFF',
    });
    if (!entry || seenPhones.has(entry.phoneE164)) continue;
    seenPhones.add(entry.phoneE164);
    staffContacts.push(entry);
  }

  if (staffContacts.length > 0) {
    return {
      source: 'STAFF',
      contacts: helpDeskEntry ? [helpDeskEntry, ...staffContacts] : staffContacts,
      fallbackMessage: null,
    };
  }

  if (helpDeskEntry) {
    return {
      source: 'HELP_DESK',
      contacts: [helpDeskEntry],
      fallbackMessage: null,
    };
  }

  // 2. Fallback to the gym's linked Owner account
  const ownerUser = users.find((u) => u.id === gym.ownerUserId && u.active) ??
    users.find((u) => u.id === gym.ownerUserId) ??
    null;
  const ownerStaff = staff.find(
    (s) => s.gymId === gym.id && s.isOwner && s.status === 'ACTIVE'
  );

  const ownerEntry =
    buildContactEntry({
      id: ownerUser?.id ?? `owner-${gym.id}`,
      name: ownerUser?.name || ownerStaff?.name || gym.name,
      roleLabel: 'Gym Owner',
      rawPhone: ownerUser?.phone,
      source: 'OWNER',
    }) ??
    buildContactEntry({
      id: ownerStaff?.id ?? `owner-staff-${gym.id}`,
      name: ownerStaff?.name || ownerUser?.name || gym.name,
      roleLabel: 'Gym Owner',
      rawPhone: ownerStaff?.phone,
      source: 'OWNER',
    }) ??
    buildContactEntry({
      id: `gym-desk-${gym.id}`,
      name: ownerUser?.name || gym.name,
      roleLabel: 'Gym Front Desk',
      rawPhone: gym.settings.phone,
      source: 'OWNER',
    });

  if (ownerEntry) {
    return {
      source: 'OWNER',
      contacts: [ownerEntry],
      fallbackMessage: null,
    };
  }

  // 3. No valid staff or owner phone available
  return {
    source: 'NONE',
    contacts: [],
    fallbackMessage:
      'No direct phone contact is listed right now. Please visit or contact your gym directly to renew or reactivate your membership.',
  };
}
