import crypto from 'node:crypto';
import type {
  BirthdayWishSendStatus,
  GymMemberRecord,
  InvoiceRecord,
  MembershipRecord,
  WhatsAppActiveMemberOption,
  WhatsAppBirthdayMemberItem,
  WhatsAppConfigRecord,
  WhatsAppCreditTransaction,
  WhatsAppDeliveryStatus,
  WhatsAppManualMessageType,
  WhatsAppManualRecipientGroup,
  WhatsAppMessageLog,
  WhatsAppNotificationType,
  WhatsAppWalletRecord,
  WhatsAppWalletReconciliation,
} from '../../types/saas.ts';
import { diffCalendarDays, isValidIsoDate } from '../calculations/dateCalculations.ts';
import { getEffectiveMembershipStatus } from '../calculations/membershipCalculations.ts';
import {
  buildDirectWhatsAppLinks,
  buildWhatsAppChatUrl,
  buildWhatsAppWebUrl,
  calculateWhatsAppCreditsRequired,
  DEFAULT_BIRTHDAY_WISH_TEMPLATE,
  DIRECT_WHATSAPP_MESSAGE_TYPES,
  DIRECT_WHATSAPP_TEMPLATES,
  isValidWhatsAppPhone,
  normalizeWhatsAppPhone,
  renderBirthdayWishMessage,
  renderDirectWhatsAppMessage,
  WHATSAPP_CREDITS_PER_MESSAGE,
} from '../../utils/whatsappMessageUtils.ts';

export {
  buildDirectWhatsAppLinks,
  buildWhatsAppChatUrl,
  buildWhatsAppWebUrl,
  calculateWhatsAppCreditsRequired,
  DEFAULT_BIRTHDAY_WISH_TEMPLATE,
  DIRECT_WHATSAPP_MESSAGE_TYPES,
  DIRECT_WHATSAPP_TEMPLATES,
  isValidWhatsAppPhone,
  normalizeWhatsAppPhone,
  renderBirthdayWishMessage,
  renderDirectWhatsAppMessage,
  WHATSAPP_CREDITS_PER_MESSAGE,
};

export interface WhatsAppProviderRuntimeConfig {
  configured: boolean;
  phoneNumberId: string | null;
  businessAccountId: string | null;
  webhookVerifyTokenConfigured: boolean;
  appSecretConfigured: boolean;
  graphApiVersion: string;
}

/**
 * Reads WhatsApp Business Platform configuration strictly from server environment variables.
 * NEVER exposes access tokens or app secrets in return values.
 */
export function getWhatsAppProviderStatus(
  env: NodeJS.ProcessEnv = process.env
): WhatsAppProviderRuntimeConfig {
  const accessToken = (env.WHATSAPP_ACCESS_TOKEN ?? '').trim();
  const phoneNumberId = (env.WHATSAPP_PHONE_NUMBER_ID ?? '').trim();
  const businessAccountId = (env.WHATSAPP_BUSINESS_ACCOUNT_ID ?? '').trim();
  const verifyToken = (env.WHATSAPP_WEBHOOK_VERIFY_TOKEN ?? '').trim();
  const appSecret = (env.WHATSAPP_APP_SECRET ?? '').trim();
  const graphApiVersion = (env.WHATSAPP_GRAPH_API_VERSION ?? 'v21.0').trim() || 'v21.0';

  return {
    configured: Boolean(accessToken && phoneNumberId),
    phoneNumberId: phoneNumberId || null,
    businessAccountId: businessAccountId || null,
    webhookVerifyTokenConfigured: Boolean(verifyToken),
    appSecretConfigured: Boolean(appSecret),
    graphApiVersion,
  };
}

export function createDefaultWhatsAppConfig(
  gymId: string,
  gymName: string,
  timezone = 'Asia/Kolkata',
  nowIso = new Date().toISOString()
): WhatsAppConfigRecord {
  return {
    gymId,
    enabled: true,
    timezone,
    senderDisplayName: gymName,
    lowCreditAlertThreshold: 25,
    schedules: {
      days7Before: true,
      days3Before: true,
      days1Before: true,
      onExpiryDay: true,
      membershipExpired: true,
      paymentDueReminder: true,
      birthdayWishes: false,
      paymentConfirmation: true,
      renewalConfirmation: true,
    },
    templates: {
      EXPIRY_REMINDER_7D: {
        type: 'EXPIRY_REMINDER_7D',
        enabled: true,
        templateName: 'gymflow_membership_expiry_7d',
        languageCode: 'en',
      },
      EXPIRY_REMINDER_3D: {
        type: 'EXPIRY_REMINDER_3D',
        enabled: true,
        templateName: 'gymflow_membership_expiry_3d',
        languageCode: 'en',
      },
      EXPIRY_REMINDER_1D: {
        type: 'EXPIRY_REMINDER_1D',
        enabled: true,
        templateName: 'gymflow_membership_expiry_1d',
        languageCode: 'en',
      },
      EXPIRY_REMINDER_0D: {
        type: 'EXPIRY_REMINDER_0D',
        enabled: true,
        templateName: 'gymflow_membership_expiry_today',
        languageCode: 'en',
      },
      MEMBERSHIP_EXPIRED: {
        type: 'MEMBERSHIP_EXPIRED',
        enabled: true,
        templateName: 'gymflow_membership_expired',
        languageCode: 'en',
      },
      PAYMENT_DUE_REMINDER: {
        type: 'PAYMENT_DUE_REMINDER',
        enabled: true,
        templateName: 'gymflow_payment_due_reminder',
        languageCode: 'en',
      },
      BIRTHDAY_WISH: {
        type: 'BIRTHDAY_WISH',
        enabled: true,
        templateName: 'gymflow_birthday_wish',
        languageCode: 'en',
      },
      PAYMENT_CONFIRMATION: {
        type: 'PAYMENT_CONFIRMATION',
        enabled: true,
        templateName: 'gymflow_payment_confirmation',
        languageCode: 'en',
      },
      RENEWAL_CONFIRMATION: {
        type: 'RENEWAL_CONFIRMATION',
        enabled: true,
        templateName: 'gymflow_renewal_confirmation',
        languageCode: 'en',
      },
      MANUAL_REMINDER: {
        type: 'MANUAL_REMINDER',
        enabled: true,
        templateName: 'gymflow_member_reminder',
        languageCode: 'en',
      },
      MANUAL_ANNOUNCEMENT: {
        type: 'MANUAL_ANNOUNCEMENT',
        enabled: true,
        templateName: 'gymflow_gym_announcement',
        languageCode: 'en',
      },
    },
    updatedAt: nowIso,
  };
}

export function createDefaultWhatsAppWallet(
  gymId: string,
  nowIso = new Date().toISOString()
): WhatsAppWalletRecord {
  return {
    gymId,
    balanceCredits: 0,
    totalPurchasedCredits: 0,
    totalConsumedCredits: 0,
    lowCreditAlertActive: true,
    updatedAt: nowIso,
  };
}

export function buildWhatsAppIdempotencyKey(params: {
  gymId: string;
  memberId: string;
  membershipId: string | null;
  notificationType: WhatsAppNotificationType;
  targetDateIso: string;
}): string {
  if (params.notificationType === 'BIRTHDAY_WISH') {
    const year = params.targetDateIso.slice(0, 4);
    return `wa:${params.gymId}:${params.memberId}:BIRTHDAY_WISH:${year}`;
  }
  return `wa:${params.gymId}:${params.memberId}:${params.membershipId ?? 'none'}:${params.notificationType}:${params.targetDateIso}`;
}

export function computeMemberOutstandingDueMinor(
  memberId: string,
  invoices: InvoiceRecord[]
): number {
  return invoices
    .filter(
      (inv) =>
        inv.memberId === memberId &&
        inv.status !== 'VOID' &&
        inv.status !== 'PAID' &&
        Math.round(inv.balanceDueMinor) > 0
    )
    .reduce((sum, inv) => sum + Math.max(0, Math.round(inv.balanceDueMinor)), 0);
}

export interface ExpiryReminderCandidate {
  member: GymMemberRecord;
  membership: MembershipRecord;
  notificationType: WhatsAppNotificationType;
  daysUntilExpiry: number;
  idempotencyKey: string;
}

/**
 * Determines which members qualify for automated expiry reminders on `todayIso`.
 */
export function selectExpiryReminderCandidates(params: {
  gymId: string;
  todayIso: string;
  config: WhatsAppConfigRecord;
  members: GymMemberRecord[];
  memberships: MembershipRecord[];
  existingLogs: WhatsAppMessageLog[];
}): ExpiryReminderCandidate[] {
  if (!params.config.enabled) return [];

  const existingKeys = new Set(
    params.existingLogs
      .filter((log) => log.status !== 'FAILED' && log.status !== 'NOT_CONFIGURED')
      .map((log) => log.idempotencyKey)
  );

  const candidates: ExpiryReminderCandidate[] = [];

  for (const member of params.members) {
    if (member.gymId !== params.gymId) continue;
    if (member.accountStatus !== 'ACTIVE') continue;
    if (member.whatsappOptIn === false) continue;
    if (!isValidWhatsAppPhone(member.phone)) continue;

    const membership = params.memberships.find(
      (ms) => ms.id === member.currentMembershipId && ms.gymId === params.gymId
    );
    if (!membership || membership.cancelledAt || membership.suspended) continue;

    const effectiveStatus = getEffectiveMembershipStatus(membership, params.todayIso);
    if (effectiveStatus === 'FROZEN' || effectiveStatus === 'CANCELLED' || effectiveStatus === 'PENDING') {
      continue;
    }

    const daysUntilExpiry = diffCalendarDays(params.todayIso, membership.endDate);
    let notificationType: WhatsAppNotificationType | null = null;

    if (daysUntilExpiry === 7 && params.config.schedules.days7Before) {
      notificationType = 'EXPIRY_REMINDER_7D';
    } else if (daysUntilExpiry === 3 && params.config.schedules.days3Before) {
      notificationType = 'EXPIRY_REMINDER_3D';
    } else if (daysUntilExpiry === 1 && params.config.schedules.days1Before) {
      notificationType = 'EXPIRY_REMINDER_1D';
    } else if (daysUntilExpiry === 0 && params.config.schedules.onExpiryDay) {
      notificationType = 'EXPIRY_REMINDER_0D';
    } else if (daysUntilExpiry === -1 && params.config.schedules.membershipExpired) {
      notificationType = 'MEMBERSHIP_EXPIRED';
    }

    if (!notificationType) continue;
    const templateCfg = params.config.templates[notificationType];
    if (templateCfg && !templateCfg.enabled) continue;

    const idempotencyKey = buildWhatsAppIdempotencyKey({
      gymId: params.gymId,
      memberId: member.id,
      membershipId: membership.id,
      notificationType,
      targetDateIso: params.todayIso,
    });

    if (existingKeys.has(idempotencyKey)) continue;

    candidates.push({
      member,
      membership,
      notificationType,
      daysUntilExpiry,
      idempotencyKey,
    });
  }

  return candidates;
}

export interface PaymentDueReminderCandidate {
  member: GymMemberRecord;
  dueAmountMinor: number;
  unpaidInvoiceIds: string[];
  notificationType: 'PAYMENT_DUE_REMINDER';
  idempotencyKey: string;
}

/**
 * Selects gym members with actual unpaid member invoice balances (strictly gym member invoices,
 * NEVER GymFlow SaaS subscription invoices).
 */
export function selectPaymentDueReminderCandidates(params: {
  gymId: string;
  todayIso: string;
  config: WhatsAppConfigRecord;
  members: GymMemberRecord[];
  invoices: InvoiceRecord[];
  existingLogs: WhatsAppMessageLog[];
}): PaymentDueReminderCandidate[] {
  if (!params.config.enabled) return [];
  if (params.config.schedules.paymentDueReminder === false) return [];

  const templateCfg = params.config.templates.PAYMENT_DUE_REMINDER;
  if (templateCfg && !templateCfg.enabled) return [];

  const existingKeys = new Set(
    params.existingLogs
      .filter((log) => log.status !== 'FAILED' && log.status !== 'NOT_CONFIGURED')
      .map((log) => log.idempotencyKey)
  );

  const gymInvoices = params.invoices.filter((inv) => inv.gymId === params.gymId);
  const candidates: PaymentDueReminderCandidate[] = [];

  for (const member of params.members) {
    if (member.gymId !== params.gymId) continue;
    if (member.accountStatus !== 'ACTIVE') continue;
    if (member.whatsappOptIn === false) continue;
    if (!isValidWhatsAppPhone(member.phone)) continue;

    const unpaid = gymInvoices.filter(
      (inv) =>
        inv.memberId === member.id &&
        inv.status !== 'VOID' &&
        inv.status !== 'PAID' &&
        Math.round(inv.balanceDueMinor) > 0
    );
    if (unpaid.length === 0) continue;

    const dueAmountMinor = unpaid.reduce(
      (sum, inv) => sum + Math.max(0, Math.round(inv.balanceDueMinor)),
      0
    );
    if (dueAmountMinor <= 0) continue;

    const idempotencyKey = buildWhatsAppIdempotencyKey({
      gymId: params.gymId,
      memberId: member.id,
      membershipId: member.currentMembershipId,
      notificationType: 'PAYMENT_DUE_REMINDER',
      targetDateIso: params.todayIso,
    });
    if (existingKeys.has(idempotencyKey)) continue;

    candidates.push({
      member,
      dueAmountMinor,
      unpaidInvoiceIds: unpaid.map((i) => i.id),
      notificationType: 'PAYMENT_DUE_REMINDER',
      idempotencyKey,
    });
  }

  return candidates;
}

export interface BirthdayWishCandidate {
  member: GymMemberRecord;
  membership: MembershipRecord;
  notificationType: 'BIRTHDAY_WISH';
  idempotencyKey: string;
}

/**
 * Selects active members whose dateOfBirth month-day matches `todayIso` (Asia/Kolkata),
 * skipping missing/invalid DOBs, inactive/expired members, opted-out members, and anyone
 * already wished in the same calendar year.
 */
export function selectBirthdayWishCandidates(params: {
  gymId: string;
  todayIso: string;
  config: WhatsAppConfigRecord;
  members: GymMemberRecord[];
  memberships: MembershipRecord[];
  existingLogs: WhatsAppMessageLog[];
}): BirthdayWishCandidate[] {
  if (!params.config.enabled) return [];
  if (!params.config.schedules.birthdayWishes) return [];

  const templateCfg = params.config.templates.BIRTHDAY_WISH;
  if (templateCfg && !templateCfg.enabled) return [];

  const todayMonthDay = params.todayIso.slice(5, 10); // MM-DD
  if (!/^\d{2}-\d{2}$/.test(todayMonthDay)) return [];

  const existingKeys = new Set(
    params.existingLogs
      .filter((log) => log.status !== 'FAILED' && log.status !== 'NOT_CONFIGURED')
      .map((log) => log.idempotencyKey)
  );

  const candidates: BirthdayWishCandidate[] = [];

  for (const member of params.members) {
    if (member.gymId !== params.gymId) continue;
    if (member.accountStatus !== 'ACTIVE') continue;
    if (member.whatsappOptIn === false) continue;
    if (!isValidWhatsAppPhone(member.phone)) continue;

    const dob = (member.dateOfBirth ?? '').trim();
    if (!isValidIsoDate(dob) || dob > params.todayIso) continue;
    if (dob.slice(5, 10) !== todayMonthDay) continue;

    const membership = params.memberships.find(
      (ms) => ms.id === member.currentMembershipId && ms.gymId === params.gymId
    );
    if (!membership || membership.cancelledAt || membership.suspended) continue;

    const effectiveStatus = getEffectiveMembershipStatus(membership, params.todayIso);
    if (effectiveStatus !== 'ACTIVE') {
      continue;
    }

    const idempotencyKey = buildWhatsAppIdempotencyKey({
      gymId: params.gymId,
      memberId: member.id,
      membershipId: membership.id,
      notificationType: 'BIRTHDAY_WISH',
      targetDateIso: params.todayIso,
    });
    if (existingKeys.has(idempotencyKey)) continue;

    candidates.push({
      member,
      membership,
      notificationType: 'BIRTHDAY_WISH',
      idempotencyKey,
    });
  }

  return candidates;
}

/**
 * Evaluates a member's birthday wish send status for the given calendar year
 * strictly scoped to `(gymId, memberId, year)`.
 */
export function resolveMemberBirthdayWishStatus(params: {
  gymId: string;
  memberId: string;
  birthdayYear: string;
  existingLogs: WhatsAppMessageLog[];
}): {
  status: BirthdayWishSendStatus;
  deliveryStatus: WhatsAppDeliveryStatus | null;
  sentAt: string | null;
  providerMessageId: string | null;
  lastError: string | null;
} {
  const yearlyKey = `wa:${params.gymId}:${params.memberId}:BIRTHDAY_WISH:${params.birthdayYear}`;
  const matching = params.existingLogs.filter(
    (log) =>
      log.gymId === params.gymId &&
      log.memberId === params.memberId &&
      log.notificationType === 'BIRTHDAY_WISH' &&
      (log.idempotencyKey === yearlyKey ||
        log.scheduledForDateIso.startsWith(params.birthdayYear))
  );

  const succeeded = matching.find(
    (log) =>
      log.status === 'READ' ||
      log.status === 'DELIVERED' ||
      log.status === 'SENT' ||
      log.status === 'QUEUED'
  );
  if (succeeded) {
    return {
      status: 'SENT',
      deliveryStatus: succeeded.status,
      sentAt: succeeded.updatedAt || succeeded.createdAt,
      providerMessageId: succeeded.providerMessageId,
      lastError: null,
    };
  }

  const latestFailed = matching.find(
    (log) => log.status === 'FAILED' || log.status === 'NOT_CONFIGURED'
  );
  if (latestFailed) {
    return {
      status: 'FAILED',
      deliveryStatus: latestFailed.status,
      sentAt: null,
      providerMessageId: null,
      lastError: latestFailed.errorMessage,
    };
  }

  return {
    status: 'PENDING',
    deliveryStatus: null,
    sentAt: null,
    providerMessageId: null,
    lastError: null,
  };
}

/**
 * Selects all eligible active members for manual WhatsApp selection strictly scoped to `gymId`.
 * Excludes expired, suspended, frozen, cancelled, archived/deleted, opted-out, and invalid-phone members.
 */
export function selectEligibleActiveWhatsAppMembers(params: {
  gymId: string;
  todayIso: string;
  members: GymMemberRecord[];
  memberships: MembershipRecord[];
  existingLogs: WhatsAppMessageLog[];
}): WhatsAppActiveMemberOption[] {
  const todayMonthDay = params.todayIso.slice(5, 10);
  const birthdayYear = params.todayIso.slice(0, 4);
  const membershipById = new Map(
    params.memberships
      .filter((ms) => ms.gymId === params.gymId)
      .map((ms) => [ms.id, ms])
  );

  const result: WhatsAppActiveMemberOption[] = [];
  for (const member of params.members) {
    if (member.gymId !== params.gymId) continue;
    if (member.accountStatus !== 'ACTIVE') continue;
    if (member.whatsappOptIn === false) continue;
    if (!isValidWhatsAppPhone(member.phone)) continue;

    const ms = member.currentMembershipId
      ? membershipById.get(member.currentMembershipId) ?? null
      : null;
    if (!ms || ms.cancelledAt || ms.suspended) continue;

    const effStatus = getEffectiveMembershipStatus(ms, params.todayIso);
    if (effStatus !== 'ACTIVE') continue;

    const dob = (member.dateOfBirth ?? '').trim();
    const hasValidDob = isValidIsoDate(dob) && dob <= params.todayIso;
    const isBirthdayToday =
      hasValidDob &&
      /^\d{2}-\d{2}$/.test(todayMonthDay) &&
      dob.slice(5, 10) === todayMonthDay;

    const bdayState = resolveMemberBirthdayWishStatus({
      gymId: params.gymId,
      memberId: member.id,
      birthdayYear,
      existingLogs: params.existingLogs,
    });

    result.push({
      memberId: member.id,
      memberName: member.name,
      memberCode: member.memberCode,
      phone: member.phone,
      normalizedPhone: normalizeWhatsAppPhone(member.phone),
      planName: ms.planName,
      membershipEndDate: ms.endDate,
      dateOfBirth: hasValidDob ? dob : null,
      isBirthdayToday,
      birthdayWishStatus: bdayState.status,
    });
  }

  result.sort((a, b) => a.memberName.localeCompare(b.memberName));
  return result;
}

/**
 * Selects active members whose saved Date of Birth falls on `todayIso` (in the gym's timezone),
 * strictly scoped to `gymId`, with current-year birthday wish status and messaging eligibility.
 */
export function selectTodayBirthdayMembers(params: {
  gymId: string;
  todayIso: string;
  members: GymMemberRecord[];
  memberships: MembershipRecord[];
  existingLogs: WhatsAppMessageLog[];
  onlyMessagingEligible?: boolean;
}): WhatsAppBirthdayMemberItem[] {
  const todayMonthDay = params.todayIso.slice(5, 10);
  if (!/^\d{2}-\d{2}$/.test(todayMonthDay)) return [];
  const birthdayYear = params.todayIso.slice(0, 4);

  const membershipById = new Map(
    params.memberships
      .filter((ms) => ms.gymId === params.gymId)
      .map((ms) => [ms.id, ms])
  );

  const items: WhatsAppBirthdayMemberItem[] = [];
  for (const member of params.members) {
    if (member.gymId !== params.gymId) continue;
    if (member.accountStatus !== 'ACTIVE') continue;

    const dob = (member.dateOfBirth ?? '').trim();
    if (!isValidIsoDate(dob) || dob > params.todayIso) continue;
    if (dob.slice(5, 10) !== todayMonthDay) continue;

    const ms = member.currentMembershipId
      ? membershipById.get(member.currentMembershipId) ?? null
      : null;
    if (!ms || ms.cancelledAt || ms.suspended) continue;

    const effStatus = getEffectiveMembershipStatus(ms, params.todayIso);
    if (effStatus !== 'ACTIVE') continue;

    const validPhone = isValidWhatsAppPhone(member.phone);
    const optedIn = member.whatsappOptIn !== false;
    const messagingEligible = validPhone && optedIn;
    if (params.onlyMessagingEligible && !messagingEligible) continue;

    const daysRemaining = diffCalendarDays(params.todayIso, ms.endDate);
    const isExpiringSoon = daysRemaining >= 0 && daysRemaining <= 7;

    const bdayState = resolveMemberBirthdayWishStatus({
      gymId: params.gymId,
      memberId: member.id,
      birthdayYear,
      existingLogs: params.existingLogs,
    });

    let ineligibleReason: string | null = null;
    if (!optedIn) ineligibleReason = 'Member opted out of WhatsApp';
    else if (!validPhone) ineligibleReason = 'Invalid or missing phone number';

    items.push({
      memberId: member.id,
      memberName: member.name,
      memberCode: member.memberCode,
      phone: member.phone,
      normalizedPhone: validPhone ? normalizeWhatsAppPhone(member.phone) : null,
      dateOfBirth: dob,
      membershipStatus: isExpiringSoon ? 'EXPIRING_SOON' : 'ACTIVE',
      membershipStatusLabel: isExpiringSoon ? 'Expiring Soon' : 'Active',
      planName: ms.planName,
      membershipEndDate: ms.endDate,
      whatsappOptIn: optedIn,
      messagingEligible,
      ineligibleReason,
      birthdayWishStatus: bdayState.status,
      deliveryStatus: bdayState.deliveryStatus,
      sentAt: bdayState.sentAt,
      providerMessageId: bdayState.providerMessageId,
      lastError: bdayState.lastError,
      birthdayYear,
    });
  }

  items.sort((a, b) => {
    const rank = (s: BirthdayWishSendStatus) =>
      s === 'PENDING' ? 0 : s === 'FAILED' ? 1 : 2;
    return rank(a.birthdayWishStatus) - rank(b.birthdayWishStatus) ||
      a.memberName.localeCompare(b.memberName);
  });

  return items;
}

/**
 * Resolves the union of members matching one or more manual WhatsApp recipient groups,
 * strictly scoped to `gymId` and deduplicated by `member.id`.
 */
export function resolveManualRecipientGroupMembers(params: {
  gymId: string;
  groups: WhatsAppManualRecipientGroup[];
  todayIso: string;
  members: GymMemberRecord[];
  memberships: MembershipRecord[];
  invoices: InvoiceRecord[];
}): GymMemberRecord[] {
  if (params.groups.length === 0) return [];
  const groupSet = new Set(params.groups);
  const gymInvoices = params.invoices.filter((inv) => inv.gymId === params.gymId);
  const membershipById = new Map(
    params.memberships.filter((ms) => ms.gymId === params.gymId).map((ms) => [ms.id, ms])
  );
  const todayMonthDay = params.todayIso.slice(5, 10);

  const matched: GymMemberRecord[] = [];
  const seen = new Set<string>();

  for (const member of params.members) {
    if (member.gymId !== params.gymId) continue;
    if (member.accountStatus === 'ARCHIVED') continue;
    if (seen.has(member.id)) continue;

    const membership = member.currentMembershipId
      ? membershipById.get(member.currentMembershipId) ?? null
      : null;

    let include = false;

    if (groupSet.has('DUE')) {
      const dueMinor = computeMemberOutstandingDueMinor(member.id, gymInvoices);
      if (dueMinor > 0) include = true;
    }

    if (!include && groupSet.has('BIRTHDAY_MEMBERS')) {
      const dob = (member.dateOfBirth ?? '').trim();
      if (
        member.accountStatus === 'ACTIVE' &&
        isValidIsoDate(dob) &&
        dob <= params.todayIso &&
        /^\d{2}-\d{2}$/.test(todayMonthDay) &&
        dob.slice(5, 10) === todayMonthDay &&
        membership &&
        !membership.cancelledAt &&
        !membership.suspended &&
        getEffectiveMembershipStatus(membership, params.todayIso) === 'ACTIVE'
      ) {
        include = true;
      }
    }

    if (!include && membership && !membership.cancelledAt && !membership.suspended) {
      const effStatus = getEffectiveMembershipStatus(membership, params.todayIso);
      const daysUntilExpiry = diffCalendarDays(params.todayIso, membership.endDate);

      if (groupSet.has('EXPIRED') && (effStatus === 'EXPIRED' || daysUntilExpiry < 0)) {
        include = true;
      } else if (groupSet.has('EXPIRING_TODAY') && daysUntilExpiry === 0 && effStatus !== 'FROZEN') {
        include = true;
      } else if (
        groupSet.has('EXPIRING_1_3_DAYS') &&
        daysUntilExpiry >= 1 &&
        daysUntilExpiry <= 3 &&
        effStatus !== 'FROZEN'
      ) {
        include = true;
      } else if (
        groupSet.has('EXPIRING_4_7_DAYS') &&
        daysUntilExpiry >= 4 &&
        daysUntilExpiry <= 7 &&
        effStatus !== 'FROZEN'
      ) {
        include = true;
      } else if (
        groupSet.has('EXPIRING_8_15_DAYS') &&
        daysUntilExpiry >= 8 &&
        daysUntilExpiry <= 15 &&
        effStatus !== 'FROZEN'
      ) {
        include = true;
      }
    }

    if (include) {
      seen.add(member.id);
      matched.push(member);
    }
  }

  return matched;
}

export interface WhatsAppTemplatePreviewContext {
  memberName: string;
  gymName: string;
  planName?: string;
  expiryDate?: string;
  dueAmountFormatted?: string;
  announcementTitle?: string;
  announcementBody?: string;
  customBirthdayMessage?: string;
}

/**
 * Renders a human-readable preview & template parameters for both automated and manual templates.
 */
export function renderWhatsAppTemplatePreview(
  type: WhatsAppNotificationType | WhatsAppManualMessageType,
  ctx: WhatsAppTemplatePreviewContext
): { bodyText: string; parameters: string[] } {
  const memberName = ctx.memberName || 'Member';
  const gymName = ctx.gymName || 'Your Gym';
  const planName = ctx.planName || 'Membership';
  const expiryDate = ctx.expiryDate || 'upcoming renewal date';
  const dueAmount = ctx.dueAmountFormatted || '₹0';
  const title = (ctx.announcementTitle ?? '').trim();
  const body = (ctx.announcementBody ?? '').trim();

  switch (type) {
    case 'EXPIRY_REMINDER_7D':
    case 'EXPIRY_REMINDER_3D':
    case 'EXPIRY_REMINDER_1D':
    case 'EXPIRY_REMINDER_0D':
    case 'EXPIRY_REMINDER':
    case 'MANUAL_REMINDER':
      return {
        bodyText: `Hi ${memberName}, your ${planName} at ${gymName} expires on ${expiryDate}. Renew on time to keep uninterrupted access.`,
        parameters: [memberName, gymName, planName, expiryDate],
      };
    case 'MEMBERSHIP_EXPIRED':
      return {
        bodyText: `Hi ${memberName}, your ${planName} at ${gymName} expired on ${expiryDate}. Visit the front desk or renew today to continue your workouts.`,
        parameters: [memberName, gymName, planName, expiryDate],
      };
    case 'PAYMENT_DUE_REMINDER':
      return {
        bodyText: `Hi ${memberName}, you have an outstanding balance of ${dueAmount} at ${gymName}. Please settle your due at your earliest convenience.`,
        parameters: [memberName, gymName, dueAmount],
      };
    case 'BIRTHDAY_WISH':
      return {
        bodyText: renderBirthdayWishMessage(ctx.customBirthdayMessage, {
          memberName,
          gymName,
        }),
        parameters: [memberName, gymName],
      };
    case 'ANNOUNCEMENT_GYM_OPENING': {
      const headline = title || 'Gym Opening Update';
      const detail = body || 'We are open and ready to welcome you for your workout.';
      return {
        bodyText: `Hi ${memberName}, ${gymName} update — ${headline}: ${detail}`,
        parameters: [memberName, gymName, headline, detail],
      };
    }
    case 'ANNOUNCEMENT_GYM_CLOSING': {
      const headline = title || 'Gym Holiday / Closing Notice';
      const detail = body || 'Please note our updated holiday/closing schedule.';
      return {
        bodyText: `Hi ${memberName}, ${gymName} notice — ${headline}: ${detail}`,
        parameters: [memberName, gymName, headline, detail],
      };
    }
    case 'ANNOUNCEMENT_CUSTOM':
    case 'MANUAL_ANNOUNCEMENT': {
      const headline = title || 'Club Announcement';
      const detail = body || 'Important update from your club team.';
      return {
        bodyText: `Hi ${memberName}, ${gymName} — ${headline}: ${detail}`,
        parameters: [memberName, gymName, headline, detail],
      };
    }
    case 'PAYMENT_CONFIRMATION':
      return {
        bodyText: `Hi ${memberName}, thank you for your payment at ${gymName}. Your receipt has been recorded.`,
        parameters: [memberName, gymName, dueAmount],
      };
    case 'RENEWAL_CONFIRMATION':
      return {
        bodyText: `Hi ${memberName}, your ${planName} at ${gymName} has been renewed through ${expiryDate}.`,
        parameters: [memberName, gymName, planName, expiryDate],
      };
  }
}

/**
 * Reconciles a gym's recorded WhatsApp wallet balance against its immutable credit ledger.
 */
export function reconcileWhatsAppWalletFromLedger(
  wallet: WhatsAppWalletRecord,
  transactions: WhatsAppCreditTransaction[]
): WhatsAppWalletReconciliation {
  const gymTxns = transactions.filter((t) => t.gymId === wallet.gymId);
  const ledgerComputedBalance = gymTxns.reduce((sum, tx) => sum + Math.round(tx.creditsDelta), 0);
  const recordedBalance = Math.round(wallet.balanceCredits);
  return {
    recordedBalance,
    ledgerComputedBalance,
    isReconciled: recordedBalance === ledgerComputedBalance,
    ledgerEntryCount: gymTxns.length,
  };
}

const DELIVERY_RANK: Record<WhatsAppDeliveryStatus, number> = {
  NOT_CONFIGURED: 0,
  QUEUED: 1,
  SENT: 2,
  DELIVERED: 3,
  READ: 4,
  FAILED: 5,
  OWNER_CONFIRMED_SENT: 6,
};

/**
 * Enforces monotonic delivery webhook transitions:
 * - Manual OWNER_CONFIRMED_SENT messages are strictly isolated from API webhooks => IGNORE
 * - Same status => DUPLICATE
 * - Forward progress (QUEUED -> SENT -> DELIVERED -> READ) or async failure (QUEUED/SENT -> FAILED) => APPLY
 * - Regressions (READ -> DELIVERED, DELIVERED -> SENT, READ -> FAILED, FAILED -> SENT) => IGNORE
 */
export function evaluateWebhookStatusTransition(
  current: WhatsAppDeliveryStatus,
  incoming: WhatsAppDeliveryStatus
): 'APPLY' | 'DUPLICATE' | 'IGNORE' {
  if (current === 'OWNER_CONFIRMED_SENT' || incoming === 'OWNER_CONFIRMED_SENT') {
    return 'IGNORE';
  }
  if (current === incoming) return 'DUPLICATE';
  if (current === 'FAILED') return 'IGNORE';
  if (incoming === 'FAILED') {
    // Allow async provider failure from QUEUED or SENT (or DELIVERED if carrier bounces before read),
    // but never override an already READ message.
    return current === 'READ' ? 'IGNORE' : 'APPLY';
  }
  return DELIVERY_RANK[incoming] > DELIVERY_RANK[current] ? 'APPLY' : 'IGNORE';
}

export interface WhatsAppSendResult {
  status: WhatsAppDeliveryStatus;
  providerMessageId: string | null;
  errorCode: string | null;
  errorMessage: string | null;
  creditsToDeduct: number;
}

export type WhatsAppFetchLike = (
  input: string,
  init?: {
    method?: string;
    headers?: Record<string, string>;
    body?: string;
  }
) => Promise<{
  ok: boolean;
  status: number;
  json: () => Promise<unknown>;
}>;

/**
 * Sends a template message via Official WhatsApp Business Platform (Meta Cloud API).
 * Honesty guarantee:
 * - If server-side credentials are missing, returns `NOT_CONFIGURED` and NEVER fakes `SENT` or deducts credits.
 * - If wallet balance < 1 credit, returns `FAILED` (`INSUFFICIENT_CREDITS`) and deducts 0 credits.
 * - Credits are deducted ONLY when the WhatsApp Business API accepts the message and returns a message ID.
 */
export async function dispatchWhatsAppTemplateMessage(params: {
  recipientPhone: string;
  templateName: string;
  languageCode: string;
  bodyParameters: string[];
  walletBalanceCredits: number;
  env?: NodeJS.ProcessEnv;
  fetchImpl?: WhatsAppFetchLike;
}): Promise<WhatsAppSendResult> {
  const env = params.env ?? process.env;
  const accessToken = (env.WHATSAPP_ACCESS_TOKEN ?? '').trim();
  const phoneNumberId = (env.WHATSAPP_PHONE_NUMBER_ID ?? '').trim();
  const graphApiVersion = (env.WHATSAPP_GRAPH_API_VERSION ?? 'v21.0').trim() || 'v21.0';

  if (!accessToken || !phoneNumberId) {
    return {
      status: 'NOT_CONFIGURED',
      providerMessageId: null,
      errorCode: 'WHATSAPP_NOT_CONFIGURED',
      errorMessage:
        'WhatsApp Business Platform credentials (WHATSAPP_ACCESS_TOKEN and WHATSAPP_PHONE_NUMBER_ID) are not configured on the server.',
      creditsToDeduct: 0,
    };
  }

  if (params.walletBalanceCredits < WHATSAPP_CREDITS_PER_MESSAGE) {
    return {
      status: 'FAILED',
      providerMessageId: null,
      errorCode: 'INSUFFICIENT_CREDITS',
      errorMessage: `Insufficient WhatsApp credits in this gym wallet. At least ${WHATSAPP_CREDITS_PER_MESSAGE} credits are required per message (available: ${params.walletBalanceCredits}). Purchase a credit pack to resume sending.`,
      creditsToDeduct: 0,
    };
  }

  const normalizedPhone = normalizeWhatsAppPhone(params.recipientPhone);
  if (normalizedPhone.length < 10) {
    return {
      status: 'FAILED',
      providerMessageId: null,
      errorCode: 'INVALID_PHONE',
      errorMessage: 'Recipient phone number is invalid for WhatsApp delivery.',
      creditsToDeduct: 0,
    };
  }

  const endpoint = `https://graph.facebook.com/${graphApiVersion}/${encodeURIComponent(phoneNumberId)}/messages`;
  const payload = {
    messaging_product: 'whatsapp',
    to: normalizedPhone,
    type: 'template',
    template: {
      name: params.templateName,
      language: { code: params.languageCode || 'en' },
      components:
        params.bodyParameters.length > 0
          ? [
              {
                type: 'body',
                parameters: params.bodyParameters.map((text) => ({
                  type: 'text',
                  text,
                })),
              },
            ]
          : [],
    },
  };

  const fetchFn: WhatsAppFetchLike =
    params.fetchImpl ?? (globalThis.fetch as unknown as WhatsAppFetchLike);

  try {
    const response = await fetchFn(endpoint, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    });

    const data = (await response.json().catch(() => ({}))) as {
      messages?: Array<{ id?: string }>;
      error?: { code?: number | string; message?: string };
    };

    if (!response.ok) {
      return {
        status: 'FAILED',
        providerMessageId: null,
        errorCode: String(data.error?.code ?? `HTTP_${response.status}`),
        errorMessage: data.error?.message ?? `WhatsApp API error (HTTP ${response.status}).`,
        creditsToDeduct: 0,
      };
    }

    const providerMessageId = data.messages?.[0]?.id ?? null;
    if (!providerMessageId) {
      return {
        status: 'FAILED',
        providerMessageId: null,
        errorCode: 'MISSING_MESSAGE_ID',
        errorMessage: 'WhatsApp API responded without a provider message ID.',
        creditsToDeduct: 0,
      };
    }

    return {
      status: 'SENT',
      providerMessageId,
      errorCode: null,
      errorMessage: null,
      creditsToDeduct: WHATSAPP_CREDITS_PER_MESSAGE,
    };
  } catch (err) {
    return {
      status: 'FAILED',
      providerMessageId: null,
      errorCode: 'NETWORK_ERROR',
      errorMessage: err instanceof Error ? err.message : 'Network error calling WhatsApp API.',
      creditsToDeduct: 0,
    };
  }
}

/**
 * Verifies Meta WhatsApp Cloud API X-Hub-Signature-256 header using HMAC-SHA256.
 */
export function verifyWhatsAppWebhookSignature(params: {
  rawBody: string | Buffer;
  signatureHeader: string | undefined;
  appSecret: string;
}): boolean {
  if (!params.appSecret || !params.signatureHeader) return false;
  if (!params.signatureHeader.startsWith('sha256=')) return false;

  const providedHex = params.signatureHeader.slice(7).trim();
  const expectedHex = crypto
    .createHmac('sha256', params.appSecret)
    .update(params.rawBody)
    .digest('hex');

  const providedBuf = Buffer.from(providedHex, 'hex');
  const expectedBuf = Buffer.from(expectedHex, 'hex');
  if (providedBuf.length === 0 || providedBuf.length !== expectedBuf.length) {
    return false;
  }
  return crypto.timingSafeEqual(providedBuf, expectedBuf);
}

export interface ParsedWebhookStatusUpdate {
  providerMessageId: string;
  status: WhatsAppDeliveryStatus;
  errorCode: string | null;
  errorMessage: string | null;
}

export function extractWhatsAppWebhookStatuses(payload: unknown): ParsedWebhookStatusUpdate[] {
  const updates: ParsedWebhookStatusUpdate[] = [];
  if (!payload || typeof payload !== 'object') return updates;

  const entries = (payload as { entry?: Array<{ changes?: Array<{ value?: { statuses?: unknown[] } }> }> }).entry;
  if (!Array.isArray(entries)) return updates;

  for (const entry of entries) {
    if (!entry || typeof entry !== 'object' || !Array.isArray(entry.changes)) continue;
    for (const change of entry.changes) {
      const statuses = change?.value?.statuses;
      if (!Array.isArray(statuses)) continue;
      for (const raw of statuses) {
        if (!raw || typeof raw !== 'object') continue;
        const item = raw as {
          id?: string;
          status?: string;
          errors?: Array<{ code?: number | string; title?: string; message?: string }>;
        };
        if (typeof item.id !== 'string' || !item.id.trim() || typeof item.status !== 'string') continue;
        const statusLower = item.status.toLowerCase();
        let mapped: WhatsAppDeliveryStatus | null = null;
        if (statusLower === 'sent') mapped = 'SENT';
        else if (statusLower === 'delivered') mapped = 'DELIVERED';
        else if (statusLower === 'read') mapped = 'READ';
        else if (statusLower === 'failed') mapped = 'FAILED';

        if (!mapped) continue;
        const firstErr = item.errors?.[0];
        updates.push({
          providerMessageId: item.id,
          status: mapped,
          errorCode: firstErr?.code !== undefined ? String(firstErr.code) : null,
          errorMessage: firstErr?.message ?? firstErr?.title ?? null,
        });
      }
    }
  }
  return updates;
}
